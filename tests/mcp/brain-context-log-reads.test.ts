/**
 * What one `brain_context` call costs in log reads on a store-only machine
 * (capability `hook-waiting-cost`): its two readers, the maintenance flag
 * and the list of most applied rules, share one reading of the store log.
 *
 * The other half is what sharing must not do. The answer stays the one two
 * separate readings give, nothing on disk is trusted by a later call, and
 * no call is answered from what another one read: a line changed between
 * two calls, or appended while two calls run beside each other, is seen.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { logReadStats } from "../../src/core/audit/log-days.ts";
import { appendLogEvent } from "../../src/core/brain/log.ts";
import {
  BRAIN_LOG_EVENT_KIND,
  TRANSPORT_REACH,
  type TransportReach,
} from "../../src/core/paths/index.ts";
import { JSONRPC_VERSION, type RequestIdentity } from "../../src/core/serving/index.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { withOperationPrivacy } from "../../src/core/store/operation-scope.ts";
import { verifiedPrefixStats } from "../../src/core/store/verified-prefixes.ts";
import { MCPServer } from "../../src/mcp/index.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { logShardsOf } from "../core/store/fixtures/log-shards.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { treeEntries } from "../helpers/vault-digest.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// Every test builds a machine and starts a server; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const DAY_MS = 86_400_000;
/** A token that may only read. */
const READER: RequestIdentity = { agent: "ada", via: "token", readOnly: true };

/** Torn down in reverse, so each one restores the environment it found. */
const envs: StoreEnv[] = [];
afterEach(() => {
  for (const env of envs.splice(0).toReversed()) env.cleanup();
});

/** The instant `days` before now (a negative number is ahead of it). */
function ago(days: number): string {
  return new Date(Date.now() - days * DAY_MS).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** A store-only machine with two confirmed rules, `alpha` and `beta`. */
async function machine(): Promise<StoreEnv> {
  const env = makeStoreEnv("o2b-context-log-reads-", { legacyTree: false, dualWrite: false });
  envs.push(env);
  switchDevice(env.storeRoot);
  const server = new MCPServer(
    { vault: env.vault, configPath: env.configPath },
    { reach: TRANSPORT_REACH.local },
  );
  for (const topic of ["alpha", "beta"]) {
    await server.callTool("brain_feedback", {
      topic,
      signal: "positive",
      force_confirmed: true,
      principle: `Keep the ${topic} rule.`,
      about: "person",
      facet: "tone",
    });
  }
  return env;
}

function note(env: StoreEnv, days: number, text: string): void {
  appendLogEvent(env.vault, {
    timestamp: ago(days),
    eventType: BRAIN_LOG_EVENT_KIND.note,
    body: { text },
  });
}

function applied(env: StoreEnv, days: number, topic: string): void {
  appendLogEvent(env.vault, {
    timestamp: ago(days),
    eventType: BRAIN_LOG_EVENT_KIND.applyEvidence,
    body: { preference: `[[pref-${topic}]]`, artifact: "[[notes/a]]", result: "applied" },
  });
}

function dreamed(env: StoreEnv, days: number): void {
  appendLogEvent(env.vault, {
    timestamp: ago(days),
    eventType: BRAIN_LOG_EVENT_KIND.dream,
    body: { run_id: "run-1" },
  });
}

interface Answer {
  readonly content: string;
  readonly maintenance_overdue: boolean | null;
  readonly counts: { readonly most_applied_30d: number };
  readonly error?: string;
}

interface Who {
  readonly reach?: TransportReach;
  readonly identity?: RequestIdentity;
}

function serve(env: StoreEnv, who: Who = {}): () => Promise<Answer> {
  const server = new MCPServer(
    { vault: env.vault, configPath: env.configPath },
    { reach: who.reach ?? TRANSPORT_REACH.local },
  );
  return async () => {
    const answer = (await server.handleRequest(
      {
        jsonrpc: JSONRPC_VERSION,
        id: 1,
        method: "tools/call",
        params: { name: "brain_context", arguments: {} },
      },
      who.identity,
    )) as { result?: { structuredContent?: Answer }; error?: unknown };
    expect(answer.error).toBeUndefined();
    return answer.result!.structuredContent!;
  };
}

/** The lines of the most applied rules, as the answer shows them. */
function mostApplied(answer: Answer): string[] {
  const section = answer.content.split(/^## Most-applied/m)[1]?.split(/^## /m)[0] ?? "";
  return [...section.matchAll(/pref-(\w+).*?(\d+)/g)].map((m) => `${m[1]} ${m[2]}`);
}

/** What `fn` read: the whole reads of the log, and how often each log line was parsed. */
async function reading<T>(
  fn: () => Promise<T>,
): Promise<{ value: T; reads: number; parsed: ReadonlyMap<string, number> }> {
  const before = logReadStats().storeReads;
  const parse = JSON.parse;
  const parsed = new Map<string, number>();
  JSON.parse = (text: string, reviver?: (key: string, value: unknown) => unknown) => {
    const line = String(text);
    const id = line.includes('"kind":"log-event"') ? /"id":"([^"]+)"/.exec(line)?.[1] : undefined;
    if (id !== undefined) parsed.set(id, (parsed.get(id) ?? 0) + 1);
    return parse(text, reviver) as unknown;
  };
  try {
    const value = await fn();
    return { value, reads: logReadStats().storeReads - before, parsed };
  } finally {
    JSON.parse = parse;
  }
}

const once = (parsed: ReadonlyMap<string, number>): number[] => [...new Set(parsed.values())];

describe("one brain_context call on a store-only machine", () => {
  for (const [label, who] of [
    ["a local caller", {}],
    ["a remote caller", { reach: TRANSPORT_REACH.remote }],
    ["a local token that may only read", { identity: READER }],
    ["a remote token that may only read", { reach: TRANSPORT_REACH.remote, identity: READER }],
  ] as ReadonlyArray<readonly [string, Who]>) {
    test(`reads the log once for ${label}`, async () => {
      const env = await machine();
      for (let i = 0; i < 5; i += 1) note(env, i, `note ${i}`);
      applied(env, 1, "alpha");
      applied(env, 2, "alpha");
      applied(env, 0, "beta");
      const { value, reads, parsed } = await reading(serve(env, who));
      expect(value.error).toBeUndefined();
      expect(value.maintenance_overdue).toBe(true);
      expect(mostApplied(value)).toEqual(["alpha 2", "beta 1"]);
      expect(reads).toBe(1);
      expect(parsed.size).toBeGreaterThanOrEqual(8);
      expect(once(parsed)).toEqual([1]);
    });
  }

  test("verifies no line of the store twice", async () => {
    const env = await machine();
    for (let i = 0; i < 5; i += 1) applied(env, i, "alpha");
    const call = serve(env);
    await call();
    const lines = [...treeEntries(env.storeRoot).keys()]
      .filter((path) => path.endsWith(".jsonl"))
      .map((path) => readFileSync(join(env.storeRoot, path), "utf8").split("\n").length - 1)
      .reduce((sum, n) => sum + n, 0);
    const before = verifiedPrefixStats();
    await call();
    const after = verifiedPrefixStats();
    // The rules are read more than once in a call: later reads trust what the first one verified.
    expect(after.trustedLines - before.trustedLines).toBeGreaterThan(0);
    expect(after.verifiedLines - before.verifiedLines).toBeLessThanOrEqual(lines);
  });

  test("answers a dream of today as no debt, and a note of tomorrow as the newest day", async () => {
    const env = await machine();
    const call = serve(env);
    applied(env, 0, "alpha");
    dreamed(env, 0);
    expect((await call()).maintenance_overdue).toBe(false);
    // A device whose clock runs ahead files its event under tomorrow.
    note(env, -1, "ahead");
    const ahead = await call();
    expect(ahead.maintenance_overdue).toBe(true);
    expect(mostApplied(ahead)).toEqual(["alpha 1"]);
  });

  test("an event dated far ahead is no recent day to the flag", async () => {
    const env = await machine();
    dreamed(env, 0);
    note(env, -40, "far ahead");
    expect((await serve(env)()).maintenance_overdue).toBe(false);
  });

  test("reads no day twice when the log holds nothing of the last weeks", async () => {
    const env = await machine();
    // The setup logs its rules today; this log starts empty.
    for (const shard of [
      ...logShardsOf(env.storeRoot, "shared"),
      ...logShardsOf(env.storeRoot, "private"),
    ]) {
      writeFileSync(shard, "");
    }
    note(env, 200, "old");
    applied(env, 199, "alpha");
    dreamed(env, 198);
    const { value, parsed } = await reading(serve(env));
    expect(value.error).toBeUndefined();
    expect(value.maintenance_overdue).toBe(false);
    expect(mostApplied(value)).toEqual([]);
    expect(parsed.size).toBe(3);
    expect(once(parsed)).toEqual([1]);
  });

  test("a longer window of the most applied rules reads the older days, and no day twice", async () => {
    const env = await machine();
    const server = new MCPServer(
      { vault: env.vault, configPath: env.configPath },
      { reach: TRANSPORT_REACH.local },
    );
    const name = "active.most_applied_window_days";
    await server.callTool("brain_settings", { action: "set", name, value: 90 });
    note(env, 0, "now");
    applied(env, 5, "alpha");
    applied(env, 60, "alpha");
    applied(env, 75, "beta");
    applied(env, 200, "beta");
    const { value, parsed } = await reading(serve(env));
    expect(value.error).toBeUndefined();
    expect(mostApplied(value)).toEqual(["alpha 2", "beta 1"]);
    expect(value.maintenance_overdue).toBe(true);
    expect(once(parsed)).toEqual([1]);
  });

  test("a private event counts for a local caller and is not there for a remote one", async () => {
    const env = await machine();
    applied(env, 1, "alpha");
    withOperationPrivacy(true, () => applied(env, 1, "alpha"));
    withOperationPrivacy(true, () => dreamed(env, 0));
    note(env, 0, "shared");
    const local = await serve(env)();
    expect(mostApplied(local)).toEqual(["alpha 2"]);
    expect(local.maintenance_overdue).toBe(false);
    const remote = await serve(env, { reach: TRANSPORT_REACH.remote })();
    expect(mostApplied(remote)).toEqual(["alpha 1"]);
    expect(remote.maintenance_overdue).toBe(true);
  });
});

describe("nothing outlives the call", () => {
  test("a call writes no file another call trusts", async () => {
    const env = await machine();
    for (let i = 0; i < 5; i += 1) applied(env, i, "alpha");
    const call = serve(env);
    const first = await call();
    const files = treeEntries(env.parent);
    expect(await call()).toEqual(first);
    expect(treeEntries(env.parent)).toEqual(files);
    expect([...files.keys()].filter((path) => path.includes("verified-prefixes"))).toEqual([]);
  });

  test("a line changed between two calls is seen by the second", async () => {
    const env = await machine();
    applied(env, 1, "alpha");
    applied(env, 1, "alpha");
    note(env, 0, "last");
    const call = serve(env);
    expect(mostApplied(await call())).toEqual(["alpha 2"]);
    // The same length and the same times: only the bytes tell.
    const shard = [
      ...logShardsOf(env.storeRoot, "shared"),
      ...logShardsOf(env.storeRoot, "private"),
    ].find((path) => readFileSync(path, "utf8").includes('"result":"applied"'))!;
    const { atime, mtime, size } = statSync(shard);
    writeFileSync(
      shard,
      readFileSync(shard, "utf8").replace('"result":"applied"', '"result":"skipped"'),
    );
    utimesSync(shard, atime, mtime);
    expect(statSync(shard).size).toBe(size);
    expect(mostApplied(await call())).toEqual(["alpha 1"]);
  });

  test("a call that begins while another runs sees what was appended since", async () => {
    const env = await machine();
    applied(env, 1, "alpha");
    const call = serve(env);
    // Each call begins while the one before it waits at one of its awaits.
    const running = [call()];
    for (let i = 0; i < 4; i += 1) {
      await Promise.resolve();
      applied(env, 0, "alpha");
      running.push(call());
      expect(mostApplied(await running.at(-1)!)).toEqual([`alpha ${i + 2}`]);
    }
    for (const answer of await Promise.all(running)) expect(answer.error).toBeUndefined();
  });

  test("two servers on two stores never share a reading", async () => {
    const one = await machine();
    applied(one, 1, "alpha");
    const two = await machine();
    applied(two, 1, "beta");
    note(two, 0, "two");
    expect(mostApplied(await serve(two)())).toEqual(["beta 1"]);
    process.env[STORE_ROOT_ENV] = one.storeRoot;
    process.env["XDG_STATE_HOME"] = join(one.parent, "state");
    expect(mostApplied(await serve(one)())).toEqual(["alpha 1"]);
  });
});
