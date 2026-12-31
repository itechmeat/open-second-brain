#!/usr/bin/env -S bun
/**
 * SessionStart hook: where the project of this folder stands (change
 * session-start-context, design D1). On by default; `project_resume_enabled`
 * turns the block off, and a child session, an automated run and a deferred
 * prompt memory leave the hook silent.
 *
 * A session that starts or is cleared gets one fenced block of at most 1200
 * characters: the project and branch, the newest handoff or digest of
 * earlier work with what has changed in the checkout since, or the last
 * notes of a session that left neither, and the newest commit subjects. A
 * resumed session and one after a compaction still hold their own history
 * and get none. What is said is chosen and rendered by the `resume` group of
 * `core/project-history`; this file reads: git first, then the newest part
 * of the log, the handoffs and the digests (`lib/resume-reads.ts`).
 *
 * A session that ended a moment ago may not be captured yet. Its end is then
 * taken from the queue of the session capture hook, and only where handoff
 * notes are on (`session_handoff`) does the start wait for the note, half a
 * second at most (`lib/waiting-ends.ts`).
 *
 * With `write_approval.report_settled` on, every start but one after a
 * compaction also says, before the block, what became of the writes this
 * agent staged for review (design D7, `lib/settled-writes.ts`). Taking such a
 * report is the one thing the hook writes: it moves and deletes the small
 * files the staging left in this device's state folder.
 *
 * The hook has a budget of its own. A read that is not finished inside it is
 * dropped with its section, so a slow disk costs the block and never the
 * start. Fail-open: it exits 0 without output on any failure. The switches
 * are read before any other module is loaded.
 */

import {
  callerLinkConfigPaths,
  promptMemoryDeferred,
  readDeviceId,
  resolveProjectResumeEnabled,
  resolveSessionHandoff,
  resolveWriteApprovalReportSettled,
} from "../src/core/config.ts";
import { automatedRun } from "../src/core/text/index.ts";
import { armHookLockWait } from "./lib/lock-wait.ts";
import type { HookPayloadBase } from "./lib/stdin.ts";

/** How long the hook may read, in milliseconds. */
const RESUME_BUDGET_MS = 1200;
/** Sets another budget: for a slow disk, and for a test that must not depend on one. */
const RESUME_BUDGET_ENV = "OPEN_SECOND_BRAIN_PROJECT_RESUME_BUDGET_MS";
/** The part of the budget git may take. */
const GIT_BUDGET_MS = 500;
const COMMITS_SHOWN = 5;

/** The start events after which a session knows nothing of the work yet. */
const NEW_SESSION: ReadonlySet<string> = new Set(["startup", "clear"]);

function budgetMs(): number {
  const set = Number(process.env[RESUME_BUDGET_ENV]?.trim() || Number.NaN);
  return Number.isFinite(set) && set > 0 ? set : RESUME_BUDGET_MS;
}

async function main(): Promise<void> {
  armHookLockWait();
  const project = resolveProjectResumeEnabled();
  const settled = resolveWriteApprovalReportSettled();
  if ((!project && !settled) || promptMemoryDeferred()) return;
  if (process.env["OPEN_SECOND_BRAIN_SESSION_ROLE"] === "child") return;
  if (automatedRun(process.env)) return;

  const deadline = Date.now() + budgetMs();
  const [{ armProcessCeiling, resolveHookCeilingMs }, { asHookPayload, readHookInput }] =
    await Promise.all([import("./lib/process-ceiling.ts"), import("./lib/stdin.ts")]);
  const disarm = armProcessCeiling({ ceilingMs: resolveHookCeilingMs() });
  try {
    const payload = asHookPayload(await readHookInput());
    if (payload.hook_event_name !== "SessionStart" || payload.source === "compact") return;
    // An event inside a subagent: the lane speaks to the main session.
    if (typeof payload.agent_id === "string" && payload.agent_id.length > 0) return;
    const cwd = typeof payload.cwd === "string" && payload.cwd !== "" ? payload.cwd : null;
    const fresh = NEW_SESSION.has(String(payload.source ?? "startup"));
    const block =
      project && fresh && cwd !== null
        ? await projectBlock(cwd, payload.session_id, deadline).catch(() => null)
        : null;
    // Last before the output: what this start takes, no other start says.
    const report = settled ? await settledWrites(payload).catch(() => null) : null;
    const text = [report?.text, block].filter((part) => typeof part === "string").join("\n");
    if (text === "") return;
    const { fitHostContextFor } = await import("./lib/host-context-ceiling.ts");
    const additionalContext = fitHostContextFor(payload, text);
    const output = `${JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } })}\n`;
    if (await written(output)) report?.told();
  } finally {
    disarm();
  }
}

async function settledWrites(payload: HookPayloadBase) {
  return (await import("./lib/settled-writes.ts")).takeSettledWrites(payload);
}

/** Whether the host took all of `output`. */
function written(output: string): Promise<boolean> {
  return new Promise((done) => {
    process.stdout.write(output, (err) => done(err === undefined || err === null));
  });
}

/**
 * The session ends that wait in the capture outbox `dir`, after the wait for
 * a handoff note where such notes are on. The usual start lists one folder
 * and loads nothing for it. An outbox that cannot be read holds none here.
 */
async function waitingEndsIn(dir: string, list: (path: string) => string[]) {
  const began = Date.now();
  try {
    if (!list(dir).some((name) => name.includes("-end-"))) return { found: [], waitedMs: 0 };
    const { handoffWritten, waitingEnds } = await import("./lib/waiting-ends.ts");
    if (resolveSessionHandoff()) await handoffWritten(dir);
    return { found: waitingEnds(dir), waitedMs: Date.now() - began };
  } catch {
    return { found: [], waitedMs: Date.now() - began };
  }
}

/** The block for a session of id `hostSessionId` that starts in `cwd`. */
async function projectBlock(
  cwd: string,
  hostSessionId: unknown,
  deadline: number,
): Promise<string | null> {
  const [{ resolveHookTarget }, { projectPlaceOf, refusedFolder }, fs] = await Promise.all([
    import("./lib/hook-vault.ts"),
    import("../src/core/brain/project-identity.ts"),
    import("../src/core/fs/index.ts"),
  ]);
  const target = resolveHookTarget();
  if (target === null) return null;
  const vault = target.hasVault ? target.vault : null;
  const place = projectPlaceOf(cwd, vault, { configPaths: callerLinkConfigPaths() });
  if (place === null) return null;

  const [
    { openProjectHistory },
    { isStoreOnly },
    { isInVault, readResumeFacts },
    { sessionKey, sessionStamp },
    { existsSync, readdirSync, realpathSync },
    { join, relative, sep },
    { storesStateDir },
    { CAPTURE_OUTBOX_DIR },
  ] = await Promise.all([
    import("../src/core/project-history/index.ts"),
    import("../src/core/store/store-only.ts"),
    import("./lib/resume-reads.ts"),
    import("../src/core/text/index.ts"),
    import("node:fs"),
    import("node:path"),
    import("../src/core/store/store-paths.ts"),
    import("../src/core/store/constants.ts"),
  ]);
  const history = await openProjectHistory().groups("repository", "resume");
  const project = place.identity;
  const device = readDeviceId();

  // A linked folder may lie in a repository that is no project's, such as a
  // home folder kept in one: its commits say nothing of this one.
  const checkout = fs.repositoryRoot(cwd)?.checkout ?? null;
  const inRepository = checkout !== null && !refusedFolder(checkout, vault, {});
  const gitUntil = Math.min(deadline, Date.now() + GIT_BUDGET_MS);
  const until = (end: number): { readonly timeoutMs: number } => ({
    timeoutMs: Math.max(0, end - Date.now()),
  });
  const left = () => until(gitUntil);
  // What a record is compared with is asked once the reads are done, out of
  // what they left of the budget.
  const late = () => until(Math.min(deadline + ends.waitedMs, Date.now() + GIT_BUDGET_MS));
  const identity = inRepository ? history.readGitWorkspaceIdentity(cwd, left()) : null;
  // A project linked below the top of the checkout may have neighbours in it:
  // only commits that touch its own folder are its own.
  const folder =
    checkout === null
      ? ""
      : relative(realpathSync.native(checkout), place.root).replaceAll(sep, "/");
  const linkedBelow = folder !== "" && !/^(?:\.\.(?:\/|$)|\/|[A-Za-z]:)/.test(folder);
  const commits = inRepository
    ? history.readNewestCommitSubjects(cwd, {
        ...left(),
        limit: COMMITS_SHOWN,
        ...(linkedBelow ? { folder } : {}),
      })
    : [];

  const outbox = join(storesStateDir(), CAPTURE_OUTBOX_DIR);
  const ends = await waitingEndsIn(outbox, readdirSync);
  const now = new Date();
  const reads = readResumeFacts({
    from: isStoreOnly({ vault })
      ? { kind: "store", vault }
      : { kind: "vault", vault: target.vault },
    device: device ?? "",
    project: project.key,
    now,
    // The wait for a handoff note takes nothing from the reads.
    deadline: deadline + ends.waitedMs,
    parse: history,
  });
  const self =
    typeof hostSessionId === "string" && hostSessionId !== ""
      ? [sessionKey(hostSessionId), sessionStamp({ env: process.env, hostSessionId })]
      : [sessionStamp({ env: process.env, hostSessionId: null })];
  return history.resumeBlock({
    project: { key: project.key, name: project.name },
    self: self.filter((stamp) => stamp !== null),
    now,
    waitingEnds: ends.found,
    checkout: {
      state: history.checkoutStateOf(identity, { project: project.key, device }),
      branch: identity?.branch ?? null,
      commits,
      root: inRepository ? checkout : null,
      branches: () => history.readLocalBranches(cwd, late()),
      holdsCommit: (id) => history.holdsCommit(cwd, id, late()),
      // Whether a page of the vault that is gone was private cannot be told.
      gone: (path) => !existsSync(path) && !isInVault(target.vault, path),
    },
    ...reads,
  });
}

main().catch(() => {
  // A session start never waits for or fails on what is said about it.
});
