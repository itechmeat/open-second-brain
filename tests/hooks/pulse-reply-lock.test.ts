/**
 * The reply hook while a check of the watch service holds the board's
 * refresh lock (design D10.4; spec `pulse-watch` "A partial sync keeps
 * the last complete page", scenario "A hook during a check"; task 3.5):
 * the hook waits for the lock no longer than `PULSE_HOOK_LOCK_BUDGET_MS`
 * and answers from the snapshot on disk. The lock is held here as a check
 * holds it, on the lock file of the board's device-local folder, while a
 * change waits to be folded; the store's own lock wait is set far longer,
 * so a hook that waited for it would hold the test for a minute.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import {
  PULSE_HOOK_LOCK_BUDGET_MS,
  PULSE_REFRESH_LOCK,
  PULSE_STATE_DIR,
  PULSE_STREAM,
} from "../../src/core/pulse/constants.ts";
import { readPulseSnapshot, refreshPulse } from "../../src/core/pulse/snapshot.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { withLocalLock } from "../../src/core/store/local-lock.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { newUlid } from "../../src/core/store/ulid.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { lingerGuardEnv } from "../helpers/hook-linger.ts";
import { homeEnv } from "../helpers/platform.ts";
import { waitForSelfHealChildren } from "../helpers/self-heal-children.ts";
import { TEST_DEVICE_ID } from "../helpers/test-vault.ts";
import type { TestStore } from "../helpers/test-store.ts";
import { machines, raiseOn } from "../core/pulse/fixtures/machines.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = resolve(import.meta.dir, "..", "..", "hooks", "pulse-reply.ts");

/** The store's lock wait the hook would spend without its budget. */
const LONG_LOCK_WAIT_MS = 60_000;

let parent: string;
let vault: string;
let storeRoot: string;
let alphaDir: string;
const stores: TestStore[] = [];

beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), "o2b-hook-pulse-lock-"));
  vault = join(parent, "vault");
  storeRoot = join(parent, "store");
  alphaDir = join(parent, "work", "alpha");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(alphaDir, ".git"), { recursive: true });
  mkdirSync(join(parent, "home"), { recursive: true });
  initStore({ root: storeRoot });
});

afterEach(async () => {
  await waitForSelfHealChildren(vault);
  rmSync(parent, { recursive: true, force: true });
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

/** Append one record of the board to the store at `root`, as `device`. */
function append(root: string, device: string, kind: string, body: Record<string, unknown>): void {
  appendRecord(openStore({ root, device }), {
    partition: "shared",
    stream: PULSE_STREAM,
    kind,
    agent: "seed",
    body: { authority: "agent", ...body },
  });
}

/** One open 2.2.0 question numbered `n` of slot 1 (claimed by `claim`) in project `alpha`. */
function item(root: string, device: string, claim: string, n: number, summary: string): void {
  append(root, device, "pulse-item", {
    ref: newUlid(Date.now()),
    claim,
    n,
    project: "alpha",
    kind: "question",
    summary,
    details: null,
    waiting: "blocked",
    meanwhile: null,
    deadline: null,
    key: null,
    session: null,
  });
}

/** Slot 1 claimed on the store at `root`; the claim's ref. */
function claimSlot(root: string, device: string): string {
  const ref = newUlid(Date.now());
  append(root, device, "pulse-slot", { ref, slot: 1, replaces: null });
  return ref;
}

/** The reply hook run synchronously on `prompt`; its exit, output and wall time. */
function runHookSync(prompt: string) {
  const startedAt = performance.now();
  const r = Bun.spawnSync({
    cmd: [process.execPath, "run", HOOK],
    stdin: Buffer.from(
      JSON.stringify({
        hook_event_name: "UserPromptSubmit",
        session_id: "pulse-lock-session",
        cwd: alphaDir,
        prompt,
      }),
    ),
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env["PATH"] ?? "",
      ...homeEnv(join(parent, "home")),
      OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      VAULT_DIR: vault,
      OPEN_SECOND_BRAIN_STORE_ROOT: storeRoot,
      O2B_DEVICE_ID: TEST_DEVICE_ID,
      OPEN_SECOND_BRAIN_LOCK_WAIT_MS: String(LONG_LOCK_WAIT_MS),
      ...lingerGuardEnv(),
    },
  });
  return {
    exit: r.exitCode,
    stdout: r.stdout.toString(),
    ms: performance.now() - startedAt,
  };
}

/** The board's device-local folder of the hook's machine, found by its snapshot. */
function pulseStateDir(): string {
  const find = (dir: string): string | null => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === PULSE_STATE_DIR && readdirSync(path).includes("board.json")) return path;
        const found = find(path);
        if (found !== null) return found;
      }
    }
    return null;
  };
  const dir = find(join(parent, "home"));
  if (dir === null) throw new Error("the hook wrote no snapshot");
  return dir;
}

const injected = (stdout: string): string =>
  (JSON.parse(stdout) as { hookSpecificOutput: { additionalContext: string } }).hookSpecificOutput
    .additionalContext;

describe("the reply hook while the refresh lock is held", () => {
  test("answers from the snapshot on disk instead of waiting for the lock", () => {
    const claim = claimSlot(storeRoot, TEST_DEVICE_ID);
    item(storeRoot, TEST_DEVICE_ID, claim, 12, "Use the first or the second option");
    expect(runHookSync("first prompt").exit).toBe(0);
    const lock = join(pulseStateDir(), PULSE_REFRESH_LOCK);
    // A change the next refresh would fold, while the lock is held as a check holds it.
    item(storeRoot, TEST_DEVICE_ID, claim, 13, "A question the snapshot does not hold yet");
    const run = withLocalLock(lock, () => runHookSync("=12 the second one"));
    expect(run.exit).toBe(0);
    expect(injected(run.stdout)).toContain("Use the first or the second option");
    expect(run.ms).toBeLessThan(LONG_LOCK_WAIT_MS / 4);
    const snapshot = Bun.file(join(dirname(lock), "board.json"));
    expect(snapshot.size).toBeGreaterThan(0);
  });
});

describe("the refresh with the hooks' budget while the refresh lock is held", () => {
  test("returns the snapshot on disk within the budget", () => {
    const [m] = machines(stores, "dev-a");
    const caller = {
      project: repoProject("alpha"),
      agent: "agent-one",
      session: "pulse-lock-session",
      authority: "agent" as const,
    };
    const store = openStore({ root: m!.root, device: m!.device });
    raiseOn(m!, caller, "On the board before the check");
    refreshPulse(store, { view: PULSE_VIEW_OPERATIONS, now: Date.now });
    // A change the next refresh would fold, appended as a synced shard brings it.
    item(m!.root, m!.device, claimSlot(m!.root, m!.device), 7, "Folded by the check");
    const disk = readPulseSnapshot(store);
    expect(disk).not.toBeNull();
    const lock = join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_REFRESH_LOCK);
    const { result, ms } = withLocalLock(lock, () => {
      const startedAt = performance.now();
      const r = refreshPulse(store, {
        view: PULSE_VIEW_OPERATIONS,
        now: Date.now,
        budgetMs: PULSE_HOOK_LOCK_BUDGET_MS,
      });
      return { result: r, ms: performance.now() - startedAt };
    });
    expect(result.rebuilt).toBe(false);
    expect(result.snapshot).toEqual(disk!);
    // It waited for the lock, and no longer than its budget.
    expect(ms).toBeGreaterThanOrEqual(PULSE_HOOK_LOCK_BUDGET_MS - 50);
    expect(ms).toBeLessThan(PULSE_HOOK_LOCK_BUDGET_MS + 250);
  });
});
