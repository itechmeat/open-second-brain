/**
 * A shard of the private partition that cannot be read leaves no trace
 * below local reach: the tools that run the checks give the same whole
 * answer before and after a record or its blob is lost, whatever stream
 * the shard belongs to. At local reach the damage is named.
 */

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { type AppendInput, appendRecord } from "../../src/core/store/appender.ts";
import type { StoreStream } from "../../src/core/store-engine/index.ts";
import { lanePlaceOf } from "../../src/core/store/lane-paths.ts";
import { LANE_ENTRY_KIND } from "../../src/core/store/lane-records.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import {
  type DreamReplayFixture,
  makeDreamReplayFixture,
} from "../helpers/dream-replay-fixtures.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// Each case runs the doctor several times; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let fx: DreamReplayFixture | null = null;
afterEach(() => {
  fx?.cleanup();
  fx = null;
});

const STREAMS: ReadonlyArray<StoreStream> = [
  "events",
  "log",
  "ledgers",
  "topics",
  "dream-work",
  "dream-replay",
  "board",
];

const TOOLS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ["brain_doctor", {}],
  ["brain_doctor", { strict: true }],
  ["brain_doctor", { repair: true }],
  ["vault_health", {}],
  ["brain_health", {}],
  ["brain_status", {}],
  ["brain_brief", { view: "operator" }],
  ["brain_trigger", { operation: "scan" }],
  ["brain_dream_owner", {}],
  ["brain_attestations", { operation: "list" }],
  ["brain_context", {}],
];

/** An observation in `shared` whose session no record knows. */
function appendOrphan(f: DreamReplayFixture): void {
  const id = "sig-orphan";
  appendRecord(openStore({ root: f.storeRoot, device: "dev-a" }), {
    partition: "shared",
    stream: "events",
    kind: "signal",
    agent: "o2b",
    body: {
      id,
      path: `Brain/inbox/${id}.md`,
      frontmatter: {
        kind: "brain-signal",
        id,
        created_at: `${new Date().toISOString().slice(0, 19)}Z`,
        topic: "t",
        tags: [],
        signal: "positive",
        agent: "tester",
        principle: "Do t.",
        session_ref: "session:sess-gone#turn-1",
      },
      raw: "small",
      staged: false,
    },
  } as AppendInput);
}

function appendStandingRules(f: DreamReplayFixture): void {
  appendRecord(openStore({ root: f.storeRoot, device: "dev-a" }), {
    partition: "shared",
    stream: "events",
    kind: LANE_ENTRY_KIND,
    agent: "o2b",
    body: {
      authority: "human",
      ...lanePlaceOf("standing-rules.md")!,
      fields: {},
      text: "Never force-push to main.\n",
    },
  } as AppendInput);
}

function append(f: DreamReplayFixture, stream: StoreStream, n: number, big = false): void {
  const id = `sig-${stream}-${n}`;
  appendRecord(openStore({ root: f.storeRoot, device: "dev-a" }), {
    partition: "private",
    stream,
    ...(stream === "ledgers" ? { ledger: "continuity" } : {}),
    kind: stream === "events" ? "signal" : "probe",
    agent: "o2b",
    body: {
      id,
      path: `Brain/inbox/${id}.md`,
      frontmatter: { kind: "brain-signal", id, created_at: "2026-04-01T09:00:00Z", topic: "t" },
      raw: big ? "z".repeat(20_000) : "small",
      staged: false,
    },
  } as AppendInput);
}

function shardsUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return shardsUnder(path);
    return entry.name.endsWith(".jsonl") ? [path] : [];
  });
}

const privateShards = (f: DreamReplayFixture): string[] =>
  STREAMS.flatMap((stream) => shardsUnder(join(f.storeRoot, "private", stream)));

const DAMAGE: Readonly<Record<string, (f: DreamReplayFixture) => void>> = {
  "a body whose blob has not arrived": (f) => {
    for (const stream of STREAMS) append(f, stream, 3, true);
    renameSync(join(f.storeRoot, "private", "blobs"), join(f.parent, "blobs-aside"));
  },
  "a damaged line": (f) => {
    for (const shard of privateShards(f)) {
      const lines = readFileSync(shard, "utf8").split("\n");
      writeFileSync(shard, ["{damaged", ...lines.slice(1)].join("\n"));
    }
  },
  "a shard that may not be read": (f) => {
    for (const shard of privateShards(f)) chmodSync(shard, 0);
  },
  "a shard that is gone": (f) => {
    for (const shard of privateShards(f)) rmSync(shard);
  },
};

async function answers(
  f: DreamReplayFixture,
  vault: string | null,
  local = false,
): Promise<ReadonlyArray<string>> {
  const server = new MCPServer(
    { vault, configPath: f.configPath } as never,
    (local ? { reach: TRANSPORT_REACH.local } : {}) as never,
  );
  const out: string[] = [];
  for (const [name, args] of TOOLS) {
    const response = (await server.handleRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    } as never)) as { result?: { structuredContent?: unknown } };
    const text = JSON.stringify(response.result?.structuredContent ?? response, null, 1);
    out.push(
      `${name} ${JSON.stringify(args)}\n${text.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "TIME")}`,
    );
  }
  return out;
}

describe("a private shard that cannot be read is told of at local reach alone", () => {
  for (const [title, damage] of Object.entries(DAMAGE)) {
    const cannotDeny = title === "a shard that may not be read" && CHMOD_CANNOT_DENY;
    for (const vaultless of [false, true]) {
      test.skipIf(cannotDeny)(
        `${title}, ${vaultless ? "no vault" : "a vault"}`,
        async () => {
          fx = makeDreamReplayFixture();
          for (const stream of STREAMS) for (const n of [1, 2]) append(fx, stream, n);
          const vault = vaultless ? null : fx.vault;
          if (vaultless) writeFileSync(fx.configPath, "");
          // The first round settles what a first look at a brain records.
          await answers(fx, vault);
          const before = await answers(fx, vault);
          damage(fx);
          const after = await answers(fx, vault);
          for (const [index, answer] of after.entries()) expect(answer).toBe(before[index]!);
          expect((await answers(fx, vault, true))[0]).toMatch(
            /private(?:\/|\\+)(events|log)(?:\/|\\+)/,
          );
        },
        60_000,
      );
    }
  }
});

test("an observation whose session is gone is told of at local reach alone, damage or not", async () => {
  fx = makeDreamReplayFixture();
  append(fx, "events", 1);
  appendOrphan(fx);
  const doctor = async (local = false) => (await answers(fx!, fx!.vault, local))[0];
  expect(await doctor(true)).toContain("orphan-session-ref");
  expect(await doctor()).not.toContain("orphan-session");
  for (const shard of privateShards(fx)) rmSync(shard);
  expect(await doctor()).not.toContain("orphan-session");
});

test("standing rules the shared partition holds fail to read without a cause while a private shard is gone", async () => {
  fx = makeDreamReplayFixture();
  append(fx, "events", 1);
  appendStandingRules(fx);
  const { configPath, vault } = fx;
  const context = async (local = false): Promise<string> => {
    const server = new MCPServer(
      { vault, configPath },
      local ? { reach: TRANSPORT_REACH.local } : {},
    );
    return JSON.stringify(await server.callTool("brain_context", {}));
  };
  expect(await context()).toContain("Never force-push");
  for (const shard of privateShards(fx)) rmSync(shard);
  const remote = await context();
  expect(remote).toContain("UNAVAILABLE: Brain/standing-rules.md");
  expect(remote).not.toMatch(/brain store|private/);
  expect(await context(true)).toContain("Never force-push");
});

test.skipIf(CHMOD_CANNOT_DENY)(
  "a write that fails on a private shard names no file of it below local reach",
  async () => {
    fx = makeDreamReplayFixture();
    const { configPath, vault } = fx;
    const run = (local = false): Promise<string> =>
      new MCPServer({ vault, configPath }, local ? { reach: TRANSPORT_REACH.local } : {})
        .callTool("brain_watchdog", {})
        .then(
          (answer) => JSON.stringify(answer),
          (error: Error) => error.message,
        );
    append(fx, "ledgers", 1);
    await run();
    for (const shard of privateShards(fx)) chmodSync(shard, 0);
    const remote = await run();
    expect(remote).toContain("the brain store write failed. Run `o2b brain doctor`");
    expect(remote).not.toMatch(/private|ledger|dev-a|jsonl/);
    expect(await run(true)).toContain("private/ledgers/");
  },
);
