/**
 * Spawn tests for hooks/pulse-session-end.ts, the session-end hook of
 * the pulse board (design D11.2; spec `pulse-session` "The session-end
 * hook appends one end record", spec `pulse-board` "Only a board write
 * appends records"; scenario A12).
 *
 * The end of a main session on the store appends one `pulse-session-end`
 * for the session's project and session stamp, so its block of work lines
 * leaves the board at the next fold while another session's stays. A
 * subagent's end (an `agent_id` in the payload) and a child session's
 * append nothing; a second end record changes nothing visible. The hook
 * never blocks the end and prints nothing: a failure is one line in the
 * device-local hook audit.
 */

import { beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { sessionKey } from "../../src/core/delivery/agent-context/session-identity.ts";
import {
  PULSE_REFRESH_LOCK,
  PULSE_SESSION_END_KIND,
  PULSE_STATE_DIR,
  PULSE_STREAM,
} from "../../src/core/pulse/constants.ts";
import { foldPulse, readPulseRecords } from "../../src/core/pulse/fold.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { clockFilePath } from "../../src/core/store/clock-store.ts";
import type { StoreRecord } from "../../src/core/store/envelope.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../src/core/store/local-lock.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { newUlid } from "../../src/core/store/ulid.ts";
import { renderPulsePage } from "../../src/core/view/pulse-page.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { lingerGuardEnv } from "../helpers/hook-linger.ts";
import { homeEnv } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { TEST_DEVICE_ID } from "../helpers/test-vault.ts";
import { snapshotOn } from "../core/pulse/fixtures/machines.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "hooks",
  "pulse-session-end.ts",
);

const mkTemp = tempDirs();
let parent: string;
let vault: string;
let storeRoot: string;
let alphaDir: string;
let notesDir: string;
let alphaId: string;

beforeEach(() => {
  parent = mkTemp("o2b-hook-pulse-end-");
  vault = join(parent, "vault");
  storeRoot = join(parent, "store");
  alphaDir = join(parent, "work", "alpha");
  notesDir = join(parent, "work", "notes");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(alphaDir, ".git"), { recursive: true });
  mkdirSync(notesDir, { recursive: true });
  mkdirSync(join(parent, "home"), { recursive: true });
  initStore({ root: storeRoot });
  alphaId = newUlid(Date.now());
  append("pulse-project", {
    key: "alpha",
    id: alphaId,
    name: "alpha",
    letters: "al",
    origin: "repository",
  });
  // Two sessions of project alpha each keep a block of work lines.
  sessionLines(alphaId, "ending-session", "agent-1", "Finishing the fold");
  sessionLines(alphaId, "staying-session", "agent-2", "Reviewing the page");
});

function append(kind: string, body: Record<string, unknown>, agent = "seed"): void {
  appendRecord(openStore({ root: storeRoot, device: TEST_DEVICE_ID }), {
    partition: "shared",
    stream: PULSE_STREAM,
    kind,
    agent,
    body: { authority: "agent", ...body },
  });
}

function sessionLines(projectId: string, id: string, agent: string, now: string): void {
  append(
    "pulse-lines-session",
    { project_id: projectId, session: sessionKey(id), now, recent: [], next: [] },
    agent,
  );
}

interface HookRun {
  readonly exit: number;
  readonly stdout: string;
}

async function runHook(
  payload: Record<string, unknown>,
  extraEnv: Record<string, string> = {},
): Promise<HookRun> {
  const proc = Bun.spawn(["bun", "run", HOOK], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env["PATH"] ?? "",
      ...homeEnv(join(parent, "home")),
      OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      VAULT_DIR: vault,
      VAULT_AGENT_NAME: "agent-1",
      OPEN_SECOND_BRAIN_STORE_ROOT: storeRoot,
      O2B_DEVICE_ID: TEST_DEVICE_ID,
      ...lingerGuardEnv(),
      ...extraEnv,
    },
  });
  proc.stdin.write(
    JSON.stringify({ hook_event_name: "SessionEnd", reason: "exit", cwd: alphaDir, ...payload }),
  );
  await proc.stdin.end();
  const [stdout] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { exit: await proc.exited, stdout };
}

const records = (): ReadonlyArray<StoreRecord> =>
  readPulseRecords(openStore({ root: storeRoot, device: TEST_DEVICE_ID })).records;

const ends = (): StoreRecord[] => records().filter((r) => r.kind === PULSE_SESSION_END_KIND);

/** The work lines of the blocks of group `group` the fold shows now. */
const blocks = (group = "alpha"): Array<string | null> =>
  (foldPulse(records(), { now: Date.now() }).groups.get(group)?.sessions ?? []).map(
    (b) => b.lines.now,
  );

describe("pulse-session-end: a main session", () => {
  test("appends one end record for its project and session; its block leaves, the other stays (A12)", async () => {
    expect(blocks()).toEqual(["Reviewing the page", "Finishing the fold"]);
    const run = await runHook({ session_id: "ending-session" });
    expect(run.exit).toBe(0);
    expect(run.stdout).toBe("");
    expect(ends().map((r) => r.body)).toEqual([
      expect.objectContaining({
        project_id: alphaId,
        session: sessionKey("ending-session"),
        agent: "agent-1",
        authority: "agent",
      }),
    ]);
    expect(blocks()).toEqual(["Reviewing the page"]);
  });

  test("a second end record changes nothing visible", async () => {
    await runHook({ session_id: "ending-session" });
    const machine = { root: storeRoot, device: TEST_DEVICE_ID };
    const once = renderPulsePage(snapshotOn(machine));
    await runHook({ session_id: "ending-session" });
    // The ended session has no block left: its second end appends nothing.
    expect(ends()).toHaveLength(1);
    expect(blocks()).toEqual(["Reviewing the page"]);
    expect(renderPulsePage(snapshotOn(machine))).toBe(once);
  });

  test("a session in a plain folder ends its block of outside projects", async () => {
    sessionLines("outside", "outside-session", "agent-1", "Sorting the notes");
    expect(blocks("outside projects")).toEqual(["Sorting the notes"]);
    await runHook({ session_id: "outside-session", cwd: notesDir });
    expect(ends().map((r) => r.body["project_id"])).toEqual(["outside"]);
    expect(blocks("outside projects")).toEqual([]);
  });

  test("a session that wrote no work lines appends nothing, in a project or in a plain folder", async () => {
    expect((await runHook({ session_id: "silent-session" })).exit).toBe(0);
    expect((await runHook({ session_id: "silent-session", cwd: notesDir })).exit).toBe(0);
    expect(ends()).toEqual([]);
    expect(blocks()).toEqual(["Reviewing the page", "Finishing the fold"]);
  });

  test("a session with no identity appends nothing", async () => {
    const run = await runHook({});
    expect(run.exit).toBe(0);
    expect(ends()).toEqual([]);
  });
});

describe("pulse-session-end: no main session", () => {
  test("a subagent's end appends nothing", async () => {
    const run = await runHook({ session_id: "ending-session", agent_id: "subagent-1" });
    expect(run.exit).toBe(0);
    expect(ends()).toEqual([]);
    expect(blocks()).toEqual(["Reviewing the page", "Finishing the fold"]);
  });

  test("a child session's end appends nothing", async () => {
    const run = await runHook(
      { session_id: "ending-session" },
      { OPEN_SECOND_BRAIN_SESSION_ROLE: "child" },
    );
    expect(run.exit).toBe(0);
    expect(ends()).toEqual([]);
  });
});

describe("pulse-session-end: failing open", () => {
  test("an unreadable store never blocks the end and writes one hook audit line", async () => {
    // A first run writes the board's device-local folder; then it is replaced by a file.
    await runHook({ session_id: "staying-session", cwd: notesDir });
    const snapshot = findUnder(join(parent, "home"), join("pulse", "board.json"));
    if (snapshot === null) throw new Error("no snapshot was written");
    const boardDir = dirname(snapshot);
    rmSync(boardDir, { recursive: true, force: true });
    writeFileSync(boardDir, "not a folder");
    const run = await runHook({ session_id: "ending-session" });
    expect(run.exit).toBe(0);
    expect(run.stdout).toBe("");
    const audit = join(dirname(boardDir), "hook-audit");
    const lines = readdirSync(audit)
      .flatMap((f) => readFileSync(join(audit, f), "utf8").split("\n"))
      .filter((l) => l.includes('"pulse-session-end"'));
    expect(lines).toHaveLength(1);
  });

  // The hook waits for a store lock no longer than the hooks' lock budget
  // (250 ms), so the end of a session is never delayed by a busy machine:
  // the Codex mirror kills a session-end hook after three seconds.
  test("a held device clock lock: it gives up within the budget, audits, and the block goes by the four-hour rule", async () => {
    // The device-local state of the store as the hook's process sees it.
    const home = join(parent, "home");
    const hookStore = openStore({
      root: storeRoot,
      device: TEST_DEVICE_ID,
      dirs: { platform: process.platform, home, env: homeEnv(home) },
    });
    const lock = clockFilePath(hookStore.deviceStateDir, TEST_DEVICE_ID);
    mkdirSync(dirname(lock), { recursive: true });
    const release = acquireDirLock(lock, {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs: 0,
      label: "store lock",
      remedy: "-",
    });
    let run: HookRun;
    let took: number;
    try {
      const started = Date.now();
      run = await runHook({ session_id: "ending-session" });
      took = Date.now() - started;
    } finally {
      release();
    }
    expect(took).toBeLessThan(2_000);
    expect(run.exit).toBe(0);
    expect(run.stdout).toBe("");
    expect(ends()).toEqual([]);
    const audit = join(hookStore.deviceStateDir, "hook-audit");
    const lines = readdirSync(audit)
      .flatMap((f) => readFileSync(join(audit, f), "utf8").split("\n"))
      .filter((l) => l.includes('"pulse-session-end"'));
    expect(lines).toHaveLength(1);
    // The block stays until four hours after its session's last write.
    expect(blocks()).toEqual(["Reviewing the page", "Finishing the fold"]);
    const later = foldPulse(records(), { now: Date.now() + 4 * 60 * 60 * 1000 + 60_000 });
    expect(later.groups.get("alpha")?.sessions ?? []).toEqual([]);
  });

  // Review of step S5: past the budget with no snapshot on disk, a hook
  // never folds the whole stream to find the session's project.
  test("a held refresh lock with no snapshot on disk: no fold, nothing appended, one audit line", async () => {
    const home = join(parent, "home");
    const hookStore = openStore({
      root: storeRoot,
      device: TEST_DEVICE_ID,
      dirs: { platform: process.platform, home, env: homeEnv(home) },
    });
    const lock = join(hookStore.deviceStateDir, PULSE_STATE_DIR, PULSE_REFRESH_LOCK);
    mkdirSync(dirname(lock), { recursive: true });
    const release = acquireDirLock(lock, {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs: 0,
      label: "store lock",
      remedy: "-",
    });
    let run: HookRun;
    try {
      run = await runHook({ session_id: "ending-session" });
    } finally {
      release();
    }
    expect(run.exit).toBe(0);
    expect(run.stdout).toBe("");
    expect(ends()).toEqual([]);
    expect(findUnder(home, join("pulse", "board.json"))).toBeNull();
    const audit = join(hookStore.deviceStateDir, "hook-audit");
    const lines = readdirSync(audit)
      .flatMap((f) => readFileSync(join(audit, f), "utf8").split("\n"))
      .filter((l) => l.includes('"pulse-session-end"'));
    expect(lines).toHaveLength(1);
  });

  test("a machine without a store prints nothing", async () => {
    rmSync(storeRoot, { recursive: true, force: true });
    const run = await runHook({ session_id: "ending-session" });
    expect(run.exit).toBe(0);
    expect(run.stdout).toBe("");
  });
});

/** The first path under `dir` whose tail is `tail`, or null. */
function findUnder(dir: string, tail: string): string | null {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (path.endsWith(tail)) return path;
    if (entry.isDirectory()) {
      const found = findUnder(path, tail);
      if (found !== null) return found;
    }
  }
  return null;
}
