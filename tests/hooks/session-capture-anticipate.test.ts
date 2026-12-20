import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * In hook mode `session-capture` hands the anticipatory cache refresh to
 * its detached worker (`--anticipate`): an ordinary prompt leaves a
 * request in the queue and starts one worker, with no cache file until
 * the worker runs; `OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER=0` keeps the
 * refresh inline. The hook's stdout, stderr and exit code are the same
 * either way.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { anticipatoryCachePath } from "../../src/core/delivery/anticipatory-cache.ts";
import { anticipatoryQueueDir } from "../../src/core/delivery/anticipatory-queue.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HERE = dirname(fileURLToPath(import.meta.url));
const HOOK = resolve(HERE, "..", "..", "hooks", "session-capture.ts");
// Every worker the hook starts is recorded, never run, so none outlives the test.
const PRELOAD_SPAWNS = join(HERE, "fixtures", "record-spawns-preload.ts");
/** The capture runs for real, then throws after it enqueued the request. */
const PRELOAD_THROW_AFTER_CAPTURE = join(HERE, "fixtures", "throw-after-capture-preload.ts");
/** No worker can be started: the hook drains the queue itself. */
const PRELOAD_FAIL_SPAWN = join(HERE, "fixtures", "fail-spawn-preload.ts");

const SESSION = "capture-anticipate-1";

let env: StoreEnv | undefined;
let runs = 0;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

function prompt(): Record<string, unknown> {
  return {
    hook_event_name: "UserPromptSubmit",
    session_id: SESSION,
    prompt: "an ordinary prompt with no marker",
    cwd: env!.vault,
  };
}

interface Run {
  readonly stdout: string;
  readonly stderr: string;
  readonly exit: number;
  /** Every worker argv the run started, one per line of the record. */
  readonly spawns: ReadonlyArray<ReadonlyArray<string>>;
}

async function runHook(
  payload: unknown,
  options: {
    readonly env?: Record<string, string>;
    readonly args?: ReadonlyArray<string>;
    /** Preloads beside the spawn record (default none). */
    readonly preloads?: ReadonlyArray<string>;
  } = {},
): Promise<Run> {
  runs += 1;
  const spawns = join(env!.parent, `spawns-${runs}.log`);
  const preloads = [PRELOAD_SPAWNS, ...(options.preloads ?? [])].flatMap((p) => ["--preload", p]);
  const proc = Bun.spawn(["bun", ...preloads, HOOK, ...(options.args ?? [])], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      RECORD_SPAWNS_TO: spawns,
      ...options.env,
    },
  });
  if (payload !== null) proc.stdin.write(JSON.stringify(payload));
  await proc.stdin.end();
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const exit = await proc.exited;
  return {
    stdout,
    stderr,
    exit,
    spawns: existsSync(spawns)
      ? readFileSync(spawns, "utf8")
          .split("\n")
          .filter((line) => line.length > 0)
          .map((line) => JSON.parse(line) as string[])
      : [],
  };
}

/** The session's cache file: with no lineage observation the session is its own root. */
function cacheFile(): string {
  return anticipatoryCachePath(env!.vault, defaultConfigPath(), SESSION);
}

function queueNames(): string[] {
  const dir = anticipatoryQueueDir(env!.vault);
  return existsSync(dir) ? readdirSync(dir) : [];
}

function silent(run: Run): void {
  expect({ stdout: run.stdout, stderr: run.stderr, exit: run.exit }).toEqual({
    stdout: "",
    stderr: "",
    exit: 0,
  });
}

describe("session-capture hands the anticipatory refresh to its worker", () => {
  test("an ordinary prompt enqueues the refresh and starts one --anticipate worker", async () => {
    env = makeStoreEnv("o2b-capture-anticipate-");
    const hook = await runHook(prompt());
    silent(hook);
    expect(hook.spawns).toHaveLength(1);
    expect(hook.spawns[0]).toContain("--anticipate");
    expect(queueNames().filter((name) => name.endsWith(".json"))).toHaveLength(1);
    expect(existsSync(cacheFile())).toBe(false);

    // The worker, as the hook started it: the cache lands and the queue empties.
    const worker = await runHook(null, { args: ["--anticipate"] });
    silent(worker);
    expect(existsSync(cacheFile())).toBe(true);
    expect(queueNames()).toEqual([]);
  });

  // The request is on disk from the moment the capture enqueued it: a
  // capture that fails on a later line must not leave it waiting for the
  // next hook.
  test("a capture that throws after the enqueue still starts the worker", async () => {
    env = makeStoreEnv("o2b-capture-anticipate-throw-");
    const hook = await runHook(prompt(), { preloads: [PRELOAD_THROW_AFTER_CAPTURE] });
    silent(hook);
    expect(hook.spawns).toHaveLength(1);
    expect(hook.spawns[0]).toContain("--anticipate");
    expect(queueNames().filter((name) => name.endsWith(".json"))).toHaveLength(1);
    expect(existsSync(cacheFile())).toBe(false);
  });

  test("when no worker can be started the hook drains the queue itself", async () => {
    env = makeStoreEnv("o2b-capture-anticipate-fallback-");
    const hook = await runHook(prompt(), { preloads: [PRELOAD_FAIL_SPAWN] });
    silent(hook);
    expect(hook.spawns).toEqual([]);
    expect(existsSync(cacheFile())).toBe(true);
    expect(queueNames()).toEqual([]);
  });

  // The fallback drain runs under the hook's own ceiling: with a ceiling
  // shorter than the drain's margin it takes nothing, and the request
  // waits for the next hook's worker rather than the host's time limit.
  test("the fallback drain stays inside the hook's ceiling", async () => {
    env = makeStoreEnv("o2b-capture-anticipate-fallback-deadline-");
    const hook = await runHook(prompt(), {
      preloads: [PRELOAD_FAIL_SPAWN],
      env: { OPEN_SECOND_BRAIN_HOOK_CEILING_MS: "1000" },
    });
    silent(hook);
    expect(existsSync(cacheFile())).toBe(false);
    expect(queueNames().filter((name) => name.endsWith(".json"))).toHaveLength(1);
  });

  test("OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER=0 keeps the refresh inline", async () => {
    env = makeStoreEnv("o2b-capture-anticipate-inline-");
    const hook = await runHook(prompt(), {
      env: { OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "0" },
    });
    silent(hook);
    expect(hook.spawns).toEqual([]);
    expect(existsSync(cacheFile())).toBe(true);
    expect(queueNames()).toEqual([]);
  });
});
