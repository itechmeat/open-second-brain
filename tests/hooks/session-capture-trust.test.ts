/**
 * `session-capture` and `answer-quote-check` trust the verified-prefix
 * memory (`src/core/store/verified-prefixes.ts`), as `active-inject` and
 * `view-render` do: run twice on the same store, the first run verifies
 * the lines it reads and the second skips the envelope check of the lines
 * proven unchanged, with the same stdout, stderr and exit code.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  appendContinuityRecord,
  listContinuityRecords,
} from "../../src/core/audit/continuity/store.ts";
import { switchDevice } from "../core/brain/fixtures/memory-twins.ts";
import { recordRecallInjected } from "../../hooks/lib/injection-ledger.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HERE = dirname(fileURLToPath(import.meta.url));
const CAPTURE = resolve(HERE, "..", "..", "hooks", "session-capture.ts");
const QUOTE_CHECK = resolve(HERE, "..", "..", "hooks", "answer-quote-check.ts");
const PRELOAD_LOG_READS = join(HERE, "fixtures", "record-log-reads-preload.ts");
// No detached worker outlives the test.
const PRELOAD_SPAWNS = join(HERE, "fixtures", "record-spawns-preload.ts");

interface Counters {
  readonly prefixes: {
    readonly trustedLines: number;
    readonly verifiedLines: number;
  } | null;
}

interface Run {
  readonly stdout: string;
  readonly stderr: string;
  readonly exit: number;
  readonly counters: Counters;
}

let env: StoreEnv | undefined;
let runs = 0;

beforeEach(() => {
  runs = 0;
});

afterEach(() => {
  env?.cleanup();
  env = undefined;
});

async function runHook(
  hook: string,
  payload: unknown,
  extraEnv: Record<string, string> = {},
  args: ReadonlyArray<string> = [],
): Promise<Run> {
  runs += 1;
  const e = env!;
  const record = join(e.parent, `log-reads-${runs}.json`);
  const proc = Bun.spawn(
    ["bun", "--preload", PRELOAD_SPAWNS, "--preload", PRELOAD_LOG_READS, hook, ...args],
    {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
        RECORD_LOG_READS_TO: record,
        RECORD_SPAWNS_TO: join(e.parent, `spawns-${runs}.log`),
        ...extraEnv,
      },
    },
  );
  proc.stdin.write(JSON.stringify(payload));
  await proc.stdin.end();
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const exit = await proc.exited;
  return { stdout, stderr, exit, counters: JSON.parse(readFileSync(record, "utf8")) as Counters };
}

function silent(run: Run): void {
  expect({ stdout: run.stdout, stderr: run.stderr, exit: run.exit }).toEqual({
    stdout: "",
    stderr: "",
    exit: 0,
  });
}

/**
 * A store-only machine (the device is switched, so every write lands in
 * the store) whose continuity store holds records a later read verifies.
 */
function storeEnvWithContinuityRecords(prefix: string): StoreEnv {
  const e = makeStoreEnv(prefix, { dualWrite: false });
  // Held before anything else can throw, so afterEach removes it.
  env = e;
  switchDevice(e);
  for (const index of [1, 2, 3]) {
    appendContinuityRecord(e.vault, {
      kind: "reply_presence",
      createdAt: `2026-11-0${index}T00:00:00Z`,
      payload: { session_id: `seed-${index}`, checked: index, per_note: [] },
    });
  }
  return e;
}

/** The reply-presence records the quote check wrote for `sessionId`. */
function presenceRecordsOf(sessionId: string): number {
  return listContinuityRecords(env!.vault, { kind: "reply_presence" }).filter(
    (record) => (record.payload as { session_id?: unknown }).session_id === sessionId,
  ).length;
}

function promptPayload(sessionId: string, prompt: string): Record<string, unknown> {
  return { hook_event_name: "UserPromptSubmit", session_id: sessionId, prompt, cwd: env!.vault };
}

/** The prompt handed over by the hook, and the worker it would have started, which reads the store. */
async function capture(prompt: string): Promise<Run> {
  silent(await runHook(CAPTURE, promptPayload("capture-trust", prompt)));
  return runHook(CAPTURE, null, {}, ["--worker"]);
}

describe("session-capture trusts the verified-prefix memory", () => {
  test("the second run on a store trusts the lines the first verified, silently", async () => {
    storeEnvWithContinuityRecords("o2b-capture-trust-");
    const first = await capture("an ordinary prompt");
    silent(first);
    expect(first.counters.prefixes?.verifiedLines ?? 0).toBeGreaterThan(0);

    const second = await capture("another ordinary prompt");
    silent(second);
    expect(second.counters.prefixes?.trustedLines ?? 0).toBeGreaterThan(0);
  });
});

describe("answer-quote-check trusts the verified-prefix memory", () => {
  const session = "quote-trust-1";

  /**
   * The payload of a Stop turn with one unverified span: the hook writes
   * the reply-presence record and annotates (no `quote_check` block, so
   * every phase runs in the default `shadow` mode).
   */
  function stopPayload(): Record<string, unknown> {
    // No `quote_check` block: every phase runs in the default `shadow`
    // mode, which annotates. The cited note sits outside `Brain/`: on a
    // switched machine a `Brain/` page is a stale legacy copy, never evidence.
    const e = env!;
    mkdirSync(join(e.vault, "notes"), { recursive: true });
    writeFileSync(join(e.vault, "notes", "restaking.md"), "Restaking reuses staked capital.\n");
    // The session's recall ledger, the shape of the recall keys the hook
    // parses (`tests/hooks/answer-quote-check.test.ts`): with no injected
    // note the hook builds no write candidate and appends no record.
    expect(recordRecallInjected(e.vault, session, ["local:notes/restaking.md#L1-L1"])).toBe(true);
    const transcript = join(e.parent, "transcript.jsonl");
    writeFileSync(
      transcript,
      [
        JSON.stringify({
          type: "user",
          message: { role: "user", content: [{ type: "text", text: "what does the note say?" }] },
        }),
        JSON.stringify({
          type: "assistant",
          message: {
            role: "assistant",
            content: [
              {
                type: "text",
                text: 'The note states "reuses pooled capital" plainly (notes/restaking.md).',
              },
            ],
          },
        }),
      ].join("\n") + "\n",
    );
    return {
      hook_event_name: "Stop",
      transcript_path: transcript,
      session_id: session,
      cwd: e.vault,
      stop_hook_active: false,
    };
  }

  test("the second run on a store trusts the lines the first verified, with the same output", async () => {
    storeEnvWithContinuityRecords("o2b-quote-trust-");
    const hookEnv = {
      OPEN_SECOND_BRAIN_RECALL_INJECT_ENABLED: "true",
      // The hook that writes its record itself; a worker does it otherwise.
      OPEN_SECOND_BRAIN_SESSION_CAPTURE_DEFER: "0",
    };
    const first = await runHook(QUOTE_CHECK, stopPayload(), hookEnv);
    expect(first.exit).toBe(0);
    expect(first.stderr).toBe("");
    expect(first.stdout).not.toBe("");
    // The hook appended its own record for this session: the three the
    // fixture seeded are other sessions'.
    expect(presenceRecordsOf(session)).toBe(1);
    expect(listContinuityRecords(env!.vault, { kind: "reply_presence" })).toHaveLength(4);
    expect(first.counters.prefixes?.verifiedLines ?? 0).toBeGreaterThan(0);

    const second = await runHook(QUOTE_CHECK, stopPayload(), hookEnv);
    expect({ stdout: second.stdout, stderr: second.stderr, exit: second.exit }).toEqual({
      stdout: first.stdout,
      stderr: first.stderr,
      exit: first.exit,
    });
    expect(second.counters.prefixes?.trustedLines ?? 0).toBeGreaterThan(0);
  });
});
