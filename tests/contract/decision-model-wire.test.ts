/**
 * Decision-model wire goldens: the one request of `contract-suite.test.ts`
 * through each of the four adapters, built through `resolveDecisionModelConfig`,
 * `makeDecisionProvider` and `runDecision` against the loopback fake, and the
 * closed-question case through the dream queue executor, with one item each
 * of `topic-route` at enforce, `topic-same` at shadow and `human-readable` at
 * shadow.
 *
 * The goldens are the bytes of the base: path with its query string, exactly
 * the content-type, content-length and credential headers with the key
 * replaced by a placeholder, the body text, and the parsed reply, plus per
 * closed item the accounting record and the enforce answer value with times
 * and identifiers replaced by fixed placeholders. The normaliser lives in
 * this file and every golden is checked for the forbidden credential, scheme,
 * host and port.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openDecisionModel } from "../../src/core/decision-model/index.ts";
import type { ResolvedDecisionModelConfig } from "../../src/core/decision-model/index.ts";
import type { DecisionRequest } from "../../src/core/decision-model/contract.ts";
import type { DecisionModelAdapter } from "../../src/core/decision-model/presets.ts";
import { listDecisionModelCalls } from "../../src/core/decision-model/record.ts";
import {
  resetThresholdsStoreCache,
  writeThresholdEntry,
} from "../../src/core/decision-model/thresholds.ts";
import { FAKE_DECISION_KEY } from "../helpers/fake-credentials.ts";
import {
  startFakeSystemOne,
  type FakeSystemOne,
  type SystemOneRequestLog,
} from "../helpers/fake-decision-provider.ts";
import { host } from "../helpers/host-inputs.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { closedFixture } from "../core/topics/fixtures/closed-fixture.ts";
import { ask } from "../core/topics/fixtures/closed-run.ts";

const { decisionThresholdsPath, makeDecisionProvider, resolveDecisionModelConfig, runDecision } =
  await openDecisionModel().groups("config", "provider", "run", "thresholds");

const KEY_VAR = "O2B_TEST_WIRE_DECISION_KEY";
const ENV = { [KEY_VAR]: FAKE_DECISION_KEY } as NodeJS.ProcessEnv;
const GOLDEN_DIR = join(import.meta.dir, "..", "fixtures", "decision-model", "wire");
const WRITE_GOLDENS = process.env["O2B_WRITE_WIRE_GOLDENS"] === "1";

/** The request `contract-suite.test.ts` sends: a yes-or-no, a choice and a score. */
const REQUEST: DecisionRequest = {
  use: "rerank",
  state: { query: "q", passages: { P0: "alpha", P1: "beta" } },
  questions: {
    yes: { type: "noul", instructions: "Does `passages.P0` help?" },
    pick: { type: "choice", instructions: "Pick one", criteria: { a: "first", b: null } },
    level: { type: "score", instructions: "How much?", criteria: ["low", "mid", "high"] },
  },
};

interface WireRequest {
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}

interface WireGolden {
  readonly adapter: DecisionModelAdapter;
  readonly requests: ReadonlyArray<WireRequest>;
  readonly reply: unknown;
}

interface Route {
  readonly adapter: DecisionModelAdapter;
  readonly provider: string;
  readonly model: string;
  readonly basePath: string;
  readonly encode: (serverUrl: string) => unknown;
  config(serverUrl: string, configPath: string): ResolvedDecisionModelConfig;
}

const SYSTEMONE_ANSWERS = {
  yes: { type: "noul", noul: 0.9 },
  pick: {
    type: "choice",
    choice: "a",
    probabilities: { a: 0.8, b: 0.2 },
    confidence: 0.6,
  },
  level: {
    type: "score",
    score: 1.1,
    probabilities: { "0": 0.1, "1": 0.7, "2": 0.2 },
    confidence: 0.55,
  },
};

function configFor(
  provider: string,
  model: string,
  baseUrl: string,
  configPath: string,
): ResolvedDecisionModelConfig {
  return resolveDecisionModelConfig(
    {
      ...host(),
      env: ENV,
      config: {
        decision_model_enabled: "true",
        decision_model_provider: provider,
        decision_model_base_url: baseUrl,
        decision_model_id: model,
        decision_model_env_key: KEY_VAR,
        decision_model_uses: "rerank:shadow",
      },
      vault: null,
      thresholdsPath: null,
      measuredTunedMark: null,
    },
    configPath,
  );
}

/** The normaliser: path with query, the three captured headers, body text and reply. */
function normalise(
  adapter: DecisionModelAdapter,
  requests: ReadonlyArray<{ path: string; headers: Record<string, string>; bodyText: string }>,
  reply: unknown,
): WireGolden {
  const kept = ["content-type", "content-length", "authorization"] as const;
  return {
    adapter,
    requests: requests.map((request) => {
      const headers: Record<string, string> = {};
      for (const name of kept) {
        const value = request.headers[name];
        if (value === undefined) continue;
        headers[name] =
          name === "authorization" ? value.replaceAll(FAKE_DECISION_KEY, "<credential>") : value;
      }
      return { path: request.path, headers, body: request.bodyText };
    }),
    reply,
  };
}

let server: FakeSystemOne;
const mkTemp = tempDirs();
beforeAll(async () => {
  server = await startFakeSystemOne();
  mkdirSync(GOLDEN_DIR, { recursive: true });
});
afterAll(async () => {
  await server.close();
});
beforeEach(() => {
  server.requests.length = 0;
});

function routes(): ReadonlyArray<Route> {
  return [
    {
      adapter: "systemone",
      provider: "compatible",
      model: "fake-model-1",
      basePath: "",
      encode: () => ({
        model: "fake-model-1.0",
        answers: SYSTEMONE_ANSWERS,
        usage: { input_tokens: 40, output_tokens: 3 },
      }),
      config: (url, path) => configFor("compatible", "fake-model-1", url, path),
    },
    {
      adapter: "vercel-evaluate",
      provider: "vercel-evaluate",
      model: "typesafe-ai/jev",
      basePath: "",
      encode: () => ({
        model: "typesafe-ai/jev",
        answers: {
          yes: { type: "boolean", probability: 0.9 },
          pick: SYSTEMONE_ANSWERS.pick,
          level: SYSTEMONE_ANSWERS.level,
        },
        usage: { inputTokens: 40, outputTokens: 3 },
      }),
      config: (url, path) => configFor("vercel-evaluate", "typesafe-ai/jev", url, path),
    },
    {
      adapter: "llm-emulation",
      provider: "llm-emulation",
      model: "fake-chat-1",
      basePath: "/v1",
      encode: () => ({
        model: "fake-chat-1-2026",
        choices: [
          {
            message: {
              role: "assistant",
              content: JSON.stringify({
                yes: { p: 0.9 },
                pick: { probabilities: { a: 0.8, b: 0.2 } },
                level: { probabilities: { "0": 0.1, "1": 0.7, "2": 0.2 } },
              }),
            },
          },
        ],
        usage: { prompt_tokens: 40, completion_tokens: 3 },
      }),
      config: (url, path) => configFor("llm-emulation", "fake-chat-1", `${url}/v1`, path),
    },
    {
      adapter: "converse",
      provider: "converse",
      model: "gateway-jev-1",
      basePath: "",
      encode: () => ({
        output: {
          message: {
            role: "assistant",
            content: [
              {
                text: JSON.stringify({
                  yes: { type: "noul", noul: 0.9 },
                  pick: {
                    type: "choice",
                    choice: "a",
                    probabilities: { a: 0.8, b: 0.2 },
                  },
                  level: {
                    type: "score",
                    score: 1.1,
                    probabilities: { "0": 0.1, "1": 0.7, "2": 0.2 },
                  },
                }),
              },
            ],
          },
        },
        stopReason: "end_turn",
        usage: { inputTokens: 40, outputTokens: 3 },
      }),
      config: (url, path) => configFor("converse", "gateway-jev-1", url, path),
    },
  ];
}

function goldenPath(adapter: DecisionModelAdapter): string {
  return join(GOLDEN_DIR, `${adapter}.json`);
}

const CLOSED_GOLDEN = join(GOLDEN_DIR, "closed-questions.json");

const CLOSED_OPERATIONS = ["topic-route", "topic-same", "human-readable"] as const;
type ClosedOperation = (typeof CLOSED_OPERATIONS)[number];

function headersOf(request: SystemOneRequestLog): Record<string, string> {
  const kept = ["content-type", "content-length", "authorization"] as const;
  const headers: Record<string, string> = {};
  for (const name of kept) {
    const value = request.headers[name];
    if (value === undefined) continue;
    headers[name] =
      name === "authorization" ? value.replaceAll(FAKE_DECISION_KEY, "<credential>") : value;
  }
  return headers;
}

function operationOfRequest(request: SystemOneRequestLog): ClosedOperation {
  const body = JSON.parse(request.bodyText) as {
    questions?: Record<string, unknown>;
  };
  const ids = Object.keys(body.questions ?? {});
  if (ids.length !== 1) throw new Error("closed question request has more than one question");
  const id = ids[0]!;
  if (id.startsWith("route_")) return "topic-route";
  if (id.startsWith("pair_")) return "topic-same";
  if (id.startsWith("history_")) return "human-readable";
  throw new Error(`unexpected closed question id ${id}`);
}

function replaceText(
  value: unknown,
  replacements: ReadonlyArray<readonly [string, string]>,
): unknown {
  if (typeof value === "string") {
    let out = value;
    for (const [from, to] of replacements) out = out.replaceAll(from, to);
    return out;
  }
  if (Array.isArray(value)) return value.map((entry) => replaceText(entry, replacements));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        replaceText(entry, replacements),
      ]),
    );
  }
  return value;
}

/**
 * The closed-question golden: one request, accounting record and enforced
 * answer value per item, with times, identifiers and the chosen topic id
 * replaced by fixed placeholders.
 */
function closedGolden(
  requests: ReadonlyArray<SystemOneRequestLog>,
  records: ReadonlyArray<ReturnType<typeof listDecisionModelCalls>[number]>,
  items: ReadonlyArray<{
    readonly id: string;
    readonly body: { readonly operation: string };
    readonly answer?: { readonly value?: unknown } | null;
  }>,
  topics: ReadonlyArray<string>,
): {
  readonly items: ReadonlyArray<{
    readonly operation: ClosedOperation;
    readonly request: WireRequest;
    readonly record: unknown;
    readonly answer: unknown;
  }>;
} {
  const topicReplacements: Array<readonly [string, string]> = topics.map((id, index) => [
    id,
    `<topic:${index}>`,
  ]);
  const out = CLOSED_OPERATIONS.map((operation) => {
    const request = requests.find((entry) => operationOfRequest(entry) === operation);
    const item = items.find((entry) => entry.body.operation === operation);
    const record = records.find((entry) => entry.payload["operation"] === operation);
    if (request === undefined || item === undefined || record === undefined) {
      throw new Error(`missing closed-question capture for ${operation}`);
    }
    const itemPlaceholder = `<item:${operation}>`;
    const normalised = JSON.parse(JSON.stringify(record)) as {
      id: string;
      createdAt: string;
      payload: Record<string, unknown>;
    };
    normalised.id = "<record-id>";
    normalised.createdAt = "<created-at>";
    normalised.payload["item"] = itemPlaceholder;
    if ("latency_ms" in normalised.payload) normalised.payload["latency_ms"] = "<latency-ms>";
    return {
      operation,
      request: {
        path: request.path,
        headers: headersOf(request),
        body: request.bodyText,
      },
      record: normalised,
      answer:
        item.answer?.value === undefined ? null : replaceText(item.answer.value, topicReplacements),
    };
  });
  return { items: out };
}

/** JSON text in the repository formatter's layout, so the golden stays formatter-clean. */
function layout(value: unknown, indent: string): string {
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const inner = `${indent}  `;
    const oneLine = `[${value.map((item) => layout(item, inner)).join(", ")}]`;
    if (indent.length + oneLine.length <= 100) return oneLine;
    return `[\n${value.map((item) => inner + layout(item, inner)).join(",\n")}\n${indent}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    const inner = `${indent}  `;
    return `{\n${entries
      .map(([key, item]) => `${inner}${JSON.stringify(key)}: ${layout(item, inner)}`)
      .join(",\n")}\n${indent}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function pretty(value: unknown): string {
  return `${layout(value, "")}\n`;
}

function closedServerReply(req: SystemOneRequestLog) {
  const questions = req.body["questions"] as Record<
    string,
    { readonly type: string; readonly criteria?: Record<string, unknown> }
  >;
  const answers: Record<string, unknown> = {};
  for (const [id, question] of Object.entries(questions)) {
    if (question.type === "choice") {
      const options = Object.keys(question.criteria ?? {});
      const choice = id.startsWith("route_") ? "T0" : "same";
      const rest = options.filter((option) => option !== choice);
      const share = rest.length === 0 ? 0 : (1 - 0.85) / rest.length;
      const probabilities: Record<string, number> = {};
      for (const option of options) probabilities[option] = option === choice ? 0.85 : share;
      answers[id] = { type: "choice", choice, probabilities };
    } else {
      answers[id] = { type: "noul", noul: 0.8 };
    }
  }
  return {
    json: {
      model: "fake-model-1.0",
      answers,
      usage: { input_tokens: 40, output_tokens: 3 },
    },
  };
}

describe("decision-model wire goldens", () => {
  for (const route of routes()) {
    test(`${route.adapter}: request and parsed reply match the recorded golden`, async () => {
      const configPath = join(mkTemp("o2b-dm-wire-"), "config.yaml");
      const cfg = route.config(server.url, configPath);
      expect(cfg.status).toBe("active");
      expect(cfg.adapter).toBe(route.adapter);
      server.setReply(() => ({ json: route.encode(server.url) }));

      const result = await runDecision(
        "rerank",
        () => ({ kind: "ok" as const, state: REQUEST.state, candidateCount: 1, context: null }),
        () => REQUEST.questions,
        {
          protectToOwner: host().protectToOwner,
          config: cfg,
          env: ENV,
          resolveSecret: host().resolveSecret,
          secretsVault: null,
        },
      );
      expect(result.status).toBe("ok");
      const provider = makeDecisionProvider(cfg, ENV, host().protectToOwner, host().resolveSecret);
      expect(provider).not.toBeNull();
      expect(provider!.name).toBe(route.provider);
      expect(server.requests).toHaveLength(1);
      const golden = normalise(
        route.adapter,
        server.requests,
        result.status === "ok" ? result.response : null,
      );
      const text = `${JSON.stringify(golden, null, 2)}\n`;
      const file = goldenPath(route.adapter);
      if (WRITE_GOLDENS) writeFileSync(file, text, "utf8");
      expect(readFileSync(file, "utf8")).toBe(text);
    });
  }

  test("closed questions: executor requests, records and enforce answer match the golden", async () => {
    const fixture = closedFixture();
    try {
      const topics = [
        fixture.seedTopic("Shard compaction keeps monthly shard files small"),
        fixture.seedTopic("Shard compaction quarterly shard files kept small"),
      ];
      fixture.signal("Shard compaction monthly files were tuned today");
      const note = fixture.note("Refactor of the shard writer landed cleanly");
      fixture.seedItem(topics[0]!, "log-entry", {
        item: note,
        text: "Refactor of the shard writer landed cleanly",
        class: "note",
      });
      fixture.holdRecord(topics[0]!, note);
      writeThresholdEntry(
        decisionThresholdsPath(fixture.configPath),
        "fake-model-1",
        "topic_route",
        {
          values: { route_min: 0.73 },
          source: "set",
        },
      );
      resetThresholdsStoreCache();
      server.setReply(closedServerReply);
      const result = await ask(
        fixture,
        "topic_route:enforce,topic_same:shadow,human_readable:shadow",
        undefined,
        {
          OPEN_SECOND_BRAIN_DECISION_MODEL_ID: "fake-model-1",
          OPEN_SECOND_BRAIN_DECISION_MODEL_BASE_URL: server.url,
        },
      );
      expect(result).toMatchObject({
        status: "ran",
        answered: 1,
        shadow: 2,
        refused: 0,
        failed: 0,
        stopped: "empty",
      });
      const items = fixture.items();
      expect(items.map((item) => item.body.operation).toSorted()).toEqual([
        "human-readable",
        "topic-route",
        "topic-same",
      ]);
      expect(server.requests).toHaveLength(3);
      const records = listDecisionModelCalls(fixture.vault);
      expect(records.map((record) => record.payload["operation"]).toSorted()).toEqual([
        "human-readable",
        "topic-route",
        "topic-same",
      ]);
      const modes = Object.fromEntries(
        records.map((record) => [record.payload["operation"], record.payload["mode"]]),
      );
      expect(modes).toEqual({
        "topic-route": "enforce",
        "topic-same": "shadow",
        "human-readable": "shadow",
      });
      const routeItem = items.find((item) => item.body.operation === "topic-route");
      expect(routeItem?.answer?.value).toMatchObject({
        provider: "compatible",
        model: "fake-model-1.0",
        threshold: 0.73,
      });
      const golden = closedGolden(server.requests, records, items, topics);
      const text = pretty(golden);
      if (WRITE_GOLDENS) writeFileSync(CLOSED_GOLDEN, text, "utf8");
      expect(readFileSync(CLOSED_GOLDEN, "utf8")).toBe(text);
    } finally {
      fixture.cleanup();
    }
  });

  test("no golden holds the key, a scheme, the loopback host or the fake's port", () => {
    // The port counts only as a whole number: the goldens hold hex digests
    // whose digit runs may contain any five-digit port as a substring.
    const port = new RegExp(`(?<![0-9a-fA-F])${new URL(server.url).port}(?![0-9a-fA-F])`, "u");
    const goldens = readdirSync(GOLDEN_DIR)
      .filter((name) => name.endsWith(".json"))
      .toSorted();
    for (const name of goldens) {
      const text = readFileSync(join(GOLDEN_DIR, name), "utf8");
      expect(text).not.toContain(FAKE_DECISION_KEY);
      expect(text).not.toContain("://");
      expect(text).not.toContain("127.0.0.1");
      expect(text).not.toMatch(port);
    }
  });
});
