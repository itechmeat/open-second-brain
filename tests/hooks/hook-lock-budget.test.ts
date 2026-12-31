/**
 * Every lock wait of one hook run shares one small budget
 * (`hooks/lib/lock-wait.ts`): a store lock another live process holds costs
 * a hook that budget once, not the store's five-second wait on every write.
 * The prompt hook writes three records in a row; with the device clock
 * held it used to wait five seconds for each, far past the host's
 * ten-second limit. It now ends within its budget, exits 0 with its usual
 * (empty) output, and the writes it skipped are counted the way every
 * skipped hook write is (`store-write.ts`). Every hook arms the budget.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { HOOK_LOCK_WAIT_MS } from "../../hooks/lib/lock-wait.ts";
import { clockFilePath } from "../../src/core/store/clock-store.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS } from "../../src/core/store/local-lock.ts";
import { readPartition } from "../../src/core/store/state-digest.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { readStoreWriteStatus, storeWriteStatusPath } from "../../src/core/store/store-write.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { lingerGuardEnv } from "../helpers/hook-linger.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOKS = join(import.meta.dir, "..", "..", "hooks");
const DEVICE = "dev-a";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

/** The test process's environment without the product flags a developer shell may export. */
function hookEnv(): Record<string, string> {
  const keep = new Set(["OPEN_SECOND_BRAIN_CONFIG", "OPEN_SECOND_BRAIN_STORE_ROOT"]);
  return {
    ...Object.fromEntries(
      Object.entries(process.env as Record<string, string>).filter(
        ([key]) => !key.startsWith("OPEN_SECOND_BRAIN_") || keep.has(key),
      ),
    ),
    OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
    // The capture and its anticipatory refresh run inline: no worker
    // outlives the test, and every write is the hook's own.
    OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "0",
    ...lingerGuardEnv(),
  };
}

interface Run {
  readonly exit: number;
  readonly stdout: string;
  readonly ms: number;
}

async function runCapture(
  session: string,
  cwd: string,
  prompt = "a plain prompt with nothing to capture",
): Promise<Run> {
  const started = Date.now();
  const proc = Bun.spawn(["bun", "run", join(HOOKS, "session-capture.ts")], {
    cwd,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: hookEnv(),
  });
  proc.stdin.write(
    JSON.stringify({
      hook_event_name: "UserPromptSubmit",
      session_id: session,
      cwd,
      prompt,
    }),
  );
  await proc.stdin.end();
  const [stdout] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const exit = await proc.exited;
  return { exit, stdout, ms: Date.now() - started };
}

describe("a hook against a store lock another live process holds", () => {
  test("the prompt hook ends within its lock budget, with exit 0 and its usual output, and counts what it skipped", async () => {
    env = makeStoreEnv("o2b-hook-lock-budget-", { legacyTree: false, configureVault: false });
    mkdirSync(join(env.parent, "home"), { recursive: true });
    const cwd = join(env.parent, "work");
    mkdirSync(cwd, { recursive: true });

    // The same run with every lock free: what the hook costs on this machine.
    const free = await runCapture("free-session", cwd);
    expect(free.exit).toBe(0);
    expect(readStoreWriteStatus(storeWriteStatusPath()).failures).toBe(0);

    // This test process holds the device clock lock every store write
    // takes first, as a live writer would, for the whole hook run.
    const clock = clockFilePath(
      openStore({ root: env.storeRoot, device: DEVICE }).deviceStateDir,
      DEVICE,
    );
    mkdirSync(dirname(clock), { recursive: true });
    const release = acquireDirLock(clock, {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs: 0,
      label: "store lock",
      remedy: "-",
    });
    let held: Run;
    try {
      held = await runCapture("held-session", cwd);
    } finally {
      release();
    }
    expect(held.exit).toBe(0);
    expect(held.stdout).toBe("");
    // The lock costs the run its budget once (and the small reserve that
    // records the skipped writes), not five seconds per write.
    expect(held.ms - free.ms).toBeLessThan(HOOK_LOCK_WAIT_MS + 1_500);
    const status = readStoreWriteStatus(storeWriteStatusPath());
    expect(status.failures).toBeGreaterThanOrEqual(1);
    expect(status.last_error).toContain("store lock busy");
    expect(status.last_error).toContain(clock);
  });
});

describe("a prompt whose signals cannot be written", () => {
  test("a marker and a fact refused on the held lock are counted, and the capture goes on to its log and audit", async () => {
    env = makeStoreEnv("o2b-hook-lock-marker-", { legacyTree: false, configureVault: false });
    mkdirSync(join(env.parent, "home"), { recursive: true });
    const cwd = join(env.parent, "work");
    mkdirSync(cwd, { recursive: true });
    const clock = clockFilePath(
      openStore({ root: env.storeRoot, device: DEVICE }).deviceStateDir,
      DEVICE,
    );
    mkdirSync(dirname(clock), { recursive: true });
    const release = acquireDirLock(clock, {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs: 0,
      label: "store lock",
      remedy: "-",
    });
    let held: Run;
    try {
      held = await runCapture(
        "marker-session",
        cwd,
        "see https://example.com/some/page\n@o2b feedback positive topic=held principle=refused-marker-write",
      );
    } finally {
      release();
    }
    expect(held.exit).toBe(0);
    expect(held.stdout).toBe("");
    // The marker's signal, the fact's signal, the lifecycle log line and
    // the audit row: each refused, each counted.
    const status = readStoreWriteStatus(storeWriteStatusPath());
    expect(status.failures).toBeGreaterThanOrEqual(4);
    expect(status.last_error).toContain("store lock busy");
    const records = (["shared", "private"] as const)
      .flatMap((p) => readPartition(join(env!.storeRoot, p)))
      .flatMap((shard) => shard.all);
    expect(records.filter((r) => r.kind === "signal")).toEqual([]);
  });
});

describe("the hooks' shared lock budget", () => {
  test("every hook arms it before its work", () => {
    const hooks = readdirSync(HOOKS).filter((name) => name.endsWith(".ts"));
    expect(hooks.length).toBeGreaterThan(20);
    const arms = (path: string): boolean =>
      /\barmHookLockWait\(/.test(readFileSync(join(HOOKS, path), "utf8"));
    // The one hook whose whole work is a file it loads on demand, and which waits for no lock itself.
    const unarmed = hooks.filter(
      (name) => !arms(name === "subagent-inject.ts" ? "lib/subagent-delivery.ts" : name),
    );
    expect(unarmed).toEqual([]);
  });
});
