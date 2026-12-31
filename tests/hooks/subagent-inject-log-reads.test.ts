/**
 * The subagent start on a store-only machine reads the store log once and
 * trusts what this machine verified of the store before
 * (`src/core/store/verified-prefixes.ts`), as the session start does
 * (`active-inject-log-reads.test.ts`), with the text an untrusted reading
 * gives.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { appendLogEvent } from "../../src/core/brain/log.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../src/core/paths/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { switchDevice } from "../core/brain/fixtures/memory-twins.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const { appendApplyEvidence, writePreference } = await openRules().groups(
  "evidence",
  "preferences",
);

const HOOK = resolve(import.meta.dir, "..", "..", "hooks", "subagent-inject.ts");
const PRELOAD = join(import.meta.dir, "fixtures", "record-log-reads-preload.ts");

let env: StoreEnv;
afterEach(() => {
  env.cleanup();
});

interface Start {
  readonly text: string;
  readonly storeReads: number;
  readonly trustedLines: number;
  readonly verifiedLines: number;
}

let runs = 0;

async function startSubagent(): Promise<Start> {
  runs += 1;
  const record = join(env.parent, `log-reads-${runs}.json`);
  const proc = Bun.spawn(["bun", "--preload", PRELOAD, HOOK], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      RECORD_LOG_READS_TO: record,
    },
  });
  proc.stdin.write(
    JSON.stringify({
      hook_event_name: "SubagentStart",
      session_id: "subagent-log-reads",
      agent_id: `agent-${runs}`,
      cwd: env.parent,
    }),
  );
  await proc.stdin.end();
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  expect({ exit: await proc.exited, stderr }).toEqual({ exit: 0, stderr: "" });
  const { log, prefixes } = JSON.parse(readFileSync(record, "utf8")) as {
    log: { storeReads: number };
    prefixes: { trustedLines: number; verifiedLines: number };
  };
  return { text: stdout, storeReads: log.storeReads, ...prefixes };
}

/** What this machine remembers of the bytes it verified. */
function memoryFiles(): string[] {
  const state = join(env.parent, "state");
  return [...new Bun.Glob("**/verified-prefixes*").scanSync({ cwd: state })].map((name) =>
    join(state, name),
  );
}

function storeWithEvidence(): void {
  env = makeStoreEnv("o2b-subagent-log-reads-", { dualWrite: false });
  switchDevice(env);
  for (const slug of ["alpha", "beta"]) {
    writePreference(
      env.vault,
      {
        slug,
        topic: slug,
        principle: `principle ${slug}`,
        created_at: "2026-11-01T00:00:00Z",
        unconfirmed_until: "2026-11-08T00:00:00Z",
        status: "confirmed",
        evidenced_by: [],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        authority: "agent",
        configPath: defaultConfigPath(),
      },
    );
    appendApplyEvidence(
      env.vault,
      { pref_id: `pref-${slug}`, artifact: "[[notes/a]]", agent: "claude", result: "applied" },
      { platformDirsEnv: processDirsEnv() },
    );
  }
  for (let index = 0; index < 5; index += 1) {
    appendLogEvent(env.vault, {
      eventType: BRAIN_LOG_EVENT_KIND.note,
      body: { agent: "claude", text: `a note ${index}` },
      timestamp: "2026-11-04T08:00:00Z",
    });
  }
}

describe("subagent-inject on a store-only machine", () => {
  test("reads the store log once per subagent start", async () => {
    storeWithEvidence();
    const start = await startSubagent();
    expect(start.text).toContain("principle alpha");
    expect(start.storeReads).toBe(1);
  });

  test("a later start trusts the verified store and gives the text of an untrusted one", async () => {
    storeWithEvidence();
    const first = await startSubagent();
    const trusted = await startSubagent();
    expect(trusted.storeReads).toBe(1);
    expect(trusted.trustedLines).toBeGreaterThan(0);
    expect(trusted.verifiedLines).toBe(0);
    const memory = memoryFiles();
    expect(memory.length).toBeGreaterThan(0);
    for (const file of memory) rmSync(file);
    const untrusted = await startSubagent();
    expect(untrusted.verifiedLines).toBe(first.verifiedLines);
    expect(untrusted.verifiedLines).toBeGreaterThan(0);
    expect([trusted.text, untrusted.text]).toEqual([first.text, first.text]);
  });

  test("a changed old line is found, as in an untrusted reading", async () => {
    storeWithEvidence();
    const before = await startSubagent();
    const shared = join(env.storeRoot, "shared", "events");
    const [name] = [...new Bun.Glob("**/*.jsonl").scanSync({ cwd: shared })];
    const shard = join(shared, name!);
    const text = readFileSync(shard, "utf8");
    // The same size, and the record no longer matches its own hash.
    writeFileSync(shard, text.replace("principle alpha", "principle omega"));
    const trusting = await startSubagent();
    for (const file of memoryFiles()) rmSync(file);
    const untrusted = await startSubagent();
    expect(trusting.text).toBe(untrusted.text);
    expect(trusting.text).not.toBe(before.text);
    expect(trusting.text).not.toContain("principle omega");
  });
});
