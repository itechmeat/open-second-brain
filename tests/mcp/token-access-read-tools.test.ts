/**
 * A tool registered as reading keeps no record of a call made with a token
 * that may only read: every one of them, taken from the live registry, is
 * run against a real brain with every recording switch on, and the vault,
 * the brain store and the configuration hold the same bytes before and
 * after. An argument that asks for a record is refused instead.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  appendContinuityRecord,
  listContinuityRecords,
} from "../../src/core/audit/continuity/store.ts";
import { runAsReader, TRANSPORT_REACH, withConfigFile } from "../../src/core/paths/index.ts";
import type { MCPServer } from "../../src/mcp/server.ts";
import { ADVISORY_KEY_VAR, decisionEntries, setKey } from "../helpers/advisory-decision-harness.ts";
import { startFakeSystemOne, type SystemOneRequestLog } from "../helpers/fake-decision-provider.ts";
import { toolOutcome, type McpHarness } from "../helpers/in-process-mcp.ts";
import {
  READER,
  RULE,
  WRITER,
  changed,
  seededBrains,
  send,
  serverOf,
  withUntouchedConfig,
  type Args,
} from "../helpers/token-access-brain.ts";
import {
  REGISTERED_ABSENT as NOTHING_SEEDED,
  REGISTERED_CALLS as CALLS,
} from "../helpers/token-access-calls.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// A brain is built on disk for each test, which a loaded machine makes slow.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const seededBrain = seededBrains();

const toolOf = (name: string): string => name.split(" ")[0]!;

/** The tools of the live registry that are registered as reading. */
const registeredReads = (server: MCPServer): string[] =>
  server.tools.filter((tool) => tool.kind === "read").map((tool) => tool.name);

/** What the calls of `names` changed, and which of them gave no answer. */
async function measure(
  brain: Awaited<ReturnType<typeof seededBrain>>,
  server: MCPServer,
  names: ReadonlyArray<string>,
  identity: typeof READER = READER,
): Promise<{ readonly changes: string[]; readonly failures: string[] }> {
  const changes: string[] = [];
  const failures: string[] = [];
  let before = brain.bytes();
  for (const name of names) {
    const params = { name: toolOf(name), arguments: CALLS[name]!(brain.seeded) };
    const outcome = toolOutcome(await send(server, "tools/call", params, identity));
    const absent = NOTHING_SEEDED.get(name);
    if (absent === undefined ? outcome.isError : !outcome.text.includes(absent)) {
      failures.push(`${name}: ${outcome.text}`);
    }
    const after = brain.bytes();
    for (const path of changed(before, after)) changes.push(`${name}: ${path}`);
    before = after;
  }
  return { changes, failures };
}

describe("the tools registered as reading against a real brain", () => {
  test("every one of the live registry has a call here", async () => {
    const { h } = await seededBrain(true);
    const called = new Set(Object.keys(CALLS).map(toolOf));
    expect([...called].toSorted()).toEqual(registeredReads(h.server).toSorted());
  });

  for (const [layout, files] of [
    ["files of the vault", true],
    ["the brain store", false],
  ] as const) {
    test(`kept in ${layout}: none changes a page, a record or the configuration`, async () => {
      const brain = await seededBrain(files);
      for (const reach of [TRANSPORT_REACH.local, TRANSPORT_REACH.remote]) {
        const found = await withUntouchedConfig(brain.h, () =>
          measure(brain, serverOf(brain.h, reach), Object.keys(CALLS)),
        );
        expect({ reach, ...found }).toEqual({ reach, changes: [], failures: [] });
      }
    }, 120_000);
  }
});

describe("what a first use would keep is answered without it", () => {
  test("the vault reference is unresolved with its reason until a call that may write made the secret", async () => {
    const { h } = await seededBrain(true);
    const server = serverOf(h, TRANSPORT_REACH.local);
    const reference = async (identity: typeof READER): Promise<unknown> => {
      const params = { name: "second_brain_status", arguments: {} };
      const outcome = toolOutcome(await send(server, "tools/call", params, identity));
      expect(outcome.isError).toBe(false);
      return (outcome.structured as Args)["vault_path"];
    };
    await withUntouchedConfig(h, async () => {
      expect(await reference(READER)).toEqual({
        error: expect.stringContaining("no installation secret yet"),
      });
      const written = await reference(WRITER);
      expect(written).toMatch(/^vault:\/\/[0-9a-f]{32}$/u);
      expect(await reference(READER)).toBe(written);
    });
  });

  test("the board of a store reads the same on a machine that has no device id yet", async () => {
    const { h } = await seededBrain(false);
    const server = serverOf(h, TRANSPORT_REACH.local);
    const params = { name: "brain_brief", arguments: { view: "today" } };
    const board = async (): Promise<unknown> => {
      const outcome = toolOutcome(await send(server, "tools/call", params, READER));
      expect(outcome.isError).toBe(false);
      return (outcome.structured as Args)["board"];
    };
    const known = await board();
    expect(JSON.stringify(known)).toContain("count widgets");
    await withUntouchedConfig(h, async () => expect(await board()).toEqual(known));
  });

  test("the default attention flow is packed the same as from its page", async () => {
    const { h, seeded } = await seededBrain(true);
    const server = serverOf(h, TRANSPORT_REACH.local);
    const params = {
      name: "brain_context_pack",
      arguments: CALLS["brain_context_pack attention"]!(seeded),
    };
    const flows = async (identity: typeof READER): Promise<unknown> => {
      const pack = toolOutcome(await send(server, "tools/call", params, identity))
        .structured as Args;
      return (pack["items"] as ReadonlyArray<Args>).find(
        (item) => item["id"] === "attention-flows",
      );
    };
    const read = await flows(READER);
    expect(read).toBeDefined();
    expect(await flows(WRITER)).toEqual(read);
    // The list of the flows writes the page.
    const list = {
      name: "brain_analytics",
      arguments: { view: "attention_flows", operation: "list" },
    };
    expect(toolOutcome(await send(server, "tools/call", list, WRITER)).isError).toBe(false);
    expect(existsSync(join(h.vault, "Brain", "attention", "flows", "open-loops.md"))).toBe(true);
    expect(await flows(WRITER)).toEqual(read);
  });
});

/**
 * The product's own records of a call: continuity rows, metrics and the log
 * of asked queries, with the clock and the locks of a store that takes them.
 */
const OWN_RECORDS =
  /: (?:root\/vault\/Brain\/(?:metrics\/|log\/(?:continuity\/|query-demand\.))|state\/stores\/[^/]+\/(?:clock|locks)\/|store\/(?:shared|private)\/ledgers\/(?:continuity|metrics|query-demand)(?:\/|$))/u;

describe("a record a reading tool keeps", () => {
  /** The calls that keep one by themselves or through a setting. */
  const BY_ITSELF = [
    "brain_benchmark",
    "brain_context_pack judged",
    "brain_recall_gate",
    "brain_storage",
  ];

  for (const [layout, files] of [
    ["files of the vault", true],
    ["the brain store", false],
  ] as const) {
    test(`is all that a caller who may write leaves behind, kept in ${layout}`, async () => {
      const brain = await seededBrain(files);
      const server = serverOf(brain.h, TRANSPORT_REACH.local);
      const { changes, failures } = await measure(brain, server, Object.keys(CALLS), WRITER);
      expect(failures).toEqual([]);
      expect(changes.filter((change) => !OWN_RECORDS.test(change))).toEqual([]);
    }, 120_000);
  }

  test("is kept for a token that may write, the calls being the same", async () => {
    const { h, seeded, bytes } = await seededBrain(true);
    const server = serverOf(h, TRANSPORT_REACH.local);
    for (const name of BY_ITSELF) {
      const before = bytes();
      const params = { name: toolOf(name), arguments: CALLS[name]!(seeded) };
      expect(toolOutcome(await send(server, "tools/call", params, WRITER)).isError).toBe(false);
      const own = changed(before, bytes()).filter((path) => !path.includes("/continuity/"));
      // The gate's record is a continuity row, as the latency row of any call is.
      expect([name, own.length > 0]).toEqual([name, name !== "brain_recall_gate"]);
    }
    expect(listContinuityRecords(h.vault, { kind: "gate_telemetry" }).length).toBeGreaterThan(0);
  });

  for (const [tool, argument, base] of [
    ["brain_query", "telemetry", { topic: RULE }],
    ["brain_context_pack", "receipt", { max_tokens: 500 }],
    ["brain_context_pack", "telemetry", { max_tokens: 500 }],
    ["brain_pre_compress_pack", "receipt", { top_k: 5 }],
    ["brain_pre_compress_pack", "telemetry", { top_k: 5 }],
  ] as const) {
    test(`asked for with ${argument} makes ${tool} a writing call, refused by name`, async () => {
      const { h, bytes } = await seededBrain(true);
      const server = serverOf(h, TRANSPORT_REACH.local);
      const params = { name: tool, arguments: { ...base, [argument]: true } };
      const before = bytes();
      const refused = await send(server, "tools/call", params, READER);
      expect<unknown>(refused.error?.data).toEqual({
        code: "token_read_only",
        tool,
        operation: argument,
      });
      expect(changed(before, bytes())).toEqual([]);

      const written = toolOutcome(await send(server, "tools/call", params, WRITER));
      expect(written.isError).toBe(false);
      expect(changed(before, bytes())).not.toEqual([]);
    });
  }
});

/**
 * The one record a call for a token that may only read does add, apart
 * from the caches: the ledger of paid decision model calls. The daily limit
 * is counted from it, so a paid call left out would let the spending pass
 * the limit unseen.
 */
const KEPT_LEDGER = "decision_model_call";

/** Turns the paid model of `model` on for the skill choice in the configuration of `h`. */
function useModel(h: McpHarness, model: Parameters<typeof decisionEntries>[0]): void {
  const entries = {
    ...decisionEntries(model, "skills:enforce"),
    decision_model_allow_insecure_http: "true",
  };
  for (const [key, value] of Object.entries(entries)) {
    appendFileSync(h.configPath, `${key}: ${JSON.stringify(value)}\n`);
  }
}

/** Picks the first skill offered and finds that every finalist applies. */
function pickSkill(req: SystemOneRequestLog) {
  const questions = req.body["questions"] as Record<string, { type: string; criteria: object }>;
  const answers = Object.fromEntries(
    Object.entries(questions).map(([id, question]) => {
      if (question.type === "noul") return [id, { type: "noul", noul: 0.9 }];
      const choice = Object.keys(question.criteria)[0]!;
      return [id, { type: "choice", choice, probabilities: { [choice]: 1 } }];
    }),
  );
  return { json: { model: "fake-model-1.0", answers, usage: { input_tokens: 50 } } };
}

test("a paid decision model call is entered in its ledger, and nothing else is recorded", async () => {
  const { h, seeded, bytes } = await seededBrain(true);
  const model = await startFakeSystemOne();
  const saved = process.env[ADVISORY_KEY_VAR];
  try {
    model.setReply(pickSkill);
    setKey(true);
    useModel(h, model);
    const server = serverOf(h, TRANSPORT_REACH.local);
    const params = { name: "skills_attach", arguments: CALLS["skills_attach"]!(seeded) };
    const kindsAdded = async (identity: typeof READER): Promise<string[]> => {
      const held = new Set(listContinuityRecords(h.vault, {}).map((record) => record.id));
      const outcome = toolOutcome(await send(server, "tools/call", params, identity));
      expect((outcome.structured as Args)["decision_model"]).toMatchObject({ applied: true });
      const added = listContinuityRecords(h.vault, {}).filter((record) => !held.has(record.id));
      return [...new Set(added.map((record) => record.kind))].toSorted();
    };
    const before = bytes();
    expect(await kindsAdded(READER)).toEqual([KEPT_LEDGER]);
    expect(changed(before, bytes()).filter((path) => !path.includes("/log/continuity/"))).toEqual(
      [],
    );
    // For a token that may write the saving is recorded beside it.
    expect(await kindsAdded(WRITER)).toContain("token_impact");
  } finally {
    if (saved === undefined) setKey(false);
    else process.env[ADVISORY_KEY_VAR] = saved;
    await model.close();
  }
});

test("a paid call is entered in the store of a machine that has no device id yet", async () => {
  const { h, seeded } = await seededBrain(false);
  const model = await startFakeSystemOne();
  const saved = process.env[ADVISORY_KEY_VAR];
  try {
    model.setReply(pickSkill);
    setKey(true);
    useModel(h, model);
    await withUntouchedConfig(h, async () => {
      const server = serverOf(h, TRANSPORT_REACH.local);
      const params = { name: "skills_attach", arguments: CALLS["skills_attach"]!(seeded) };
      const outcome = toolOutcome(await send(server, "tools/call", params, READER));
      expect((outcome.structured as Args)["decision_model"]).toMatchObject({ applied: true });
      const kinds = withConfigFile(h.configPath, () => listContinuityRecords(h.vault, {})).map(
        (record) => record.kind,
      );
      // The choice of a skill and the check of the finalist.
      expect(kinds.filter((kind) => kind === KEPT_LEDGER)).toHaveLength(2);
    });
  } finally {
    if (saved === undefined) setKey(false);
    else process.env[ADVISORY_KEY_VAR] = saved;
    await model.close();
  }
});

test("no other record of a request that may only read makes a device id", async () => {
  const { h } = await seededBrain(false);
  await withUntouchedConfig(h, async () => {
    const before = readFileSync(h.configPath, "utf8");
    const append = () =>
      appendContinuityRecord(h.vault, {
        kind: "mcp_route_latency",
        createdAt: "2026-12-20T10:00:00.000Z",
        sourceRefs: [],
        payload: { tool: "brain_search" },
      });
    expect(() => withConfigFile(h.configPath, () => runAsReader(true, append))).toThrow(
      "no device id",
    );
    expect(readFileSync(h.configPath, "utf8")).toBe(before);
  });
});
