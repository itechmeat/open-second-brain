#!/usr/bin/env -S bun
/**
 * SessionStart hook: where the project of this folder stands (change
 * session-start-context, design D1). On by default; `project_resume_enabled`
 * turned off, a child session, an automated run and a deferred prompt memory
 * leave it silent.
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
 * The hook has a budget of its own. A read that is not finished inside it is
 * dropped with its section, so a slow disk costs the block and never the
 * start. Fail-open: it writes nothing, and it exits 0 without output on any
 * failure. The switches are read before any other module is loaded.
 */

import {
  promptMemoryDeferred,
  readDeviceId,
  resolveProjectResumeEnabled,
} from "../src/core/config.ts";
import { automatedRun } from "./lib/automated-run.ts";
import { armHookLockWait } from "./lib/lock-wait.ts";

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
  if (!resolveProjectResumeEnabled() || promptMemoryDeferred()) return;
  if (process.env["OPEN_SECOND_BRAIN_SESSION_ROLE"] === "child") return;
  if (automatedRun(process.env)) return;

  const deadline = Date.now() + budgetMs();
  const [{ armProcessCeiling, resolveHookCeilingMs }, { asHookPayload, readHookInput }] =
    await Promise.all([import("./lib/process-ceiling.ts"), import("./lib/stdin.ts")]);
  const disarm = armProcessCeiling({ ceilingMs: resolveHookCeilingMs() });
  try {
    const payload = asHookPayload(await readHookInput());
    if (payload.hook_event_name !== "SessionStart") return;
    if (!NEW_SESSION.has(String(payload.source ?? "startup"))) return;
    const cwd = typeof payload.cwd === "string" && payload.cwd !== "" ? payload.cwd : null;
    if (cwd === null) return;
    const block = await projectBlock(cwd, payload.session_id, deadline);
    if (block === null) return;
    const { fitHostContextFor } = await import("./lib/host-context-ceiling.ts");
    const additionalContext = fitHostContextFor(payload, block);
    process.stdout.write(
      `${JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } })}\n`,
    );
  } finally {
    disarm();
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
  const place = projectPlaceOf(cwd, vault);
  if (place === null) return null;

  const [
    { openProjectHistory },
    { isStoreOnly },
    { readResumeFacts },
    { sessionKey, sessionStamp },
    { existsSync },
  ] = await Promise.all([
    import("../src/core/project-history/index.ts"),
    import("../src/core/store/store-only.ts"),
    import("./lib/resume-reads.ts"),
    import("../src/core/text/index.ts"),
    import("node:fs"),
  ]);
  const history = await openProjectHistory().groups("repository", "resume");
  const project = place.identity;
  const device = readDeviceId();

  // A linked folder may lie in a repository that is no project's, such as a
  // home folder kept in one: its commits say nothing of this one.
  const checkout = fs.repositoryRoot(cwd)?.checkout ?? null;
  const inRepository = checkout !== null && !refusedFolder(checkout, vault, {});
  const gitUntil = Math.min(deadline, Date.now() + GIT_BUDGET_MS);
  const left = (): { readonly timeoutMs: number } => ({
    timeoutMs: Math.max(0, gitUntil - Date.now()),
  });
  const identity = inRepository ? history.readGitWorkspaceIdentity(cwd, left()) : null;
  const commits = inRepository
    ? history.readNewestCommitSubjects(cwd, { ...left(), limit: COMMITS_SHOWN })
    : [];

  const now = new Date();
  const reads = readResumeFacts({
    from: isStoreOnly({ vault }) ? { kind: "store" } : { kind: "vault", vault: target.vault },
    device: device ?? "",
    now,
    deadline,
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
    checkout: {
      state: history.checkoutStateOf(identity, { project: project.key, device }),
      branch: identity?.branch ?? null,
      commits,
      root: inRepository ? checkout : null,
      branches: () => history.readLocalBranches(cwd, left()),
      holdsCommit: (id) => history.holdsCommit(cwd, id, left()),
      gone: (path) => !existsSync(path),
    },
    ...reads,
  });
}

main().catch(() => {
  // A session start never waits for or fails on what is said about it.
});
