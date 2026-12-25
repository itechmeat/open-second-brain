import { resolveNamedSecret } from "../../../src/core/brain/secrets/index.ts";
/**
 * Optional pluggable cross-encoder rerank stage
 * (retrieval-precision-quality-loop, card A / t_110867f5).
 *
 * Covers the four acceptance cases from the plan:
 *   1. Disabled (default): input returned unchanged (byte-identical).
 *   2. Enabled + unconfigured: fail closed with a clear typed error.
 *   3. Enabled + endpoint returns scores: top-K re-ordered; a doc the
 *      heuristic ranker placed 3rd but scored highest lands 1st.
 *   4. Enabled + endpoint errors: degrades to the heuristic input (no
 *      throw) and emits exactly one fail-open telemetry event.
 */

import { describe, expect, test } from "bun:test";

import {
  applyCrossEncoderRerank,
  type ApplyCrossEncoderRerankOptions,
  rerankTextLeavesMachine,
  type RerankTelemetryEvent,
} from "../../../src/core/search/rerank/index.ts";
import type { RerankProvider } from "../../../src/core/search/rerank/contract.ts";
import {
  RERANK_FAILURE_CATEGORY,
  RerankEndpointError,
} from "../../../src/core/search/rerank/failure.ts";
import { SearchError } from "../../../src/core/search/types.ts";
import type { BrainSearchResult, ResolvedRerankConfig } from "../../../src/core/search/types.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";

function result(id: number, content: string): BrainSearchResult {
  return Object.freeze({
    documentId: id,
    chunkId: id,
    path: `note-${id}.md`,
    title: `Note ${id}`,
    content,
    startLine: 1,
    endLine: 2,
    score: 1 - id * 0.1,
    keywordScore: 0.5,
    semanticScore: 0.5,
    linkBoost: 0,
    recencyBoost: 0,
    searchType: "hybrid" as const,
    reasons: Object.freeze([`fts5_bm25: 0.500`]),
  });
}

const BASE: ResolvedRerankConfig = Object.freeze({
  enabled: false,
  kind: "openai-compat",
  baseUrl: null,
  model: null,
  envKey: null,
  apiKey: null,
  topK: 20,
  minScore: 0,
});

/** A deterministic stub returning caller-supplied scores by document index. */
function stubProvider(scoresByContent: (content: string, i: number) => number): RerankProvider {
  return {
    name: "stub",
    model: "stub-1",
    async rerank(_query, documents) {
      return documents.map((d, i) => scoresByContent(d, i));
    },
  };
}

describe("applyCrossEncoderRerank", () => {
  test("disabled (default) returns the exact input reference unchanged", async () => {
    const input = Object.freeze([result(1, "a"), result(2, "b"), result(3, "c")]);
    const out = await applyCrossEncoderRerank(input, "q", BASE, {
      protectToOwner: restrictToOwner,
      resolveVisibility: () => [],
      resolvePrivateRegions: () => [],
      env: process.env,
      resolveSecret: resolveNamedSecret,
    });
    // Same reference: no allocation, byte-identical ordering.
    expect(out).toBe(input);
  });

  test("enabled but unconfigured fails closed with a clear typed error", async () => {
    const cfg = Object.freeze({ ...BASE, enabled: true });
    let thrown: unknown;
    try {
      await applyCrossEncoderRerank([result(1, "a")], "q", cfg, {
        protectToOwner: restrictToOwner,
        resolveVisibility: () => [],
        resolvePrivateRegions: () => [],
        env: {},
        resolveSecret: resolveNamedSecret,
      });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(SearchError);
    expect((thrown as SearchError).message).toMatch(/search_rerank_base_url is required/);
  });

  test("enabled + scores: the highest-scored doc lands first", async () => {
    const cfg = Object.freeze({
      ...BASE,
      enabled: true,
      baseUrl: "https://x/v1",
      model: "rerank-1",
      apiKey: "k",
    });
    const input = [result(1, "first"), result(2, "second"), result(3, "third")];
    // The heuristic order is [1, 2, 3]; the cross-encoder scores doc #3
    // (originally 3rd) highest, so it must land 1st.
    const provider = stubProvider((content) =>
      content === "third" ? 0.99 : content === "first" ? 0.5 : 0.1,
    );
    const out = await applyCrossEncoderRerank(input, "q", cfg, {
      protectToOwner: restrictToOwner,
      resolveVisibility: () => [],
      resolvePrivateRegions: () => [],
      provider,
      env: process.env,
      resolveSecret: resolveNamedSecret,
    });
    expect(out.map((r) => r.documentId)).toEqual([3, 1, 2]);
    // Every reranked hit gains the explainability reason.
    expect(out[0]!.reasons.some((r) => r.startsWith("cross_encoder: "))).toBe(true);
  });

  test("enabled + endpoint error: degrades to input and emits one telemetry event", async () => {
    const cfg = Object.freeze({
      ...BASE,
      enabled: true,
      baseUrl: "https://x/v1",
      model: "rerank-1",
      apiKey: "k",
    });
    const input = [result(1, "a"), result(2, "b")];
    const provider: RerankProvider = {
      name: "boom",
      model: "boom-1",
      async rerank() {
        throw new RerankEndpointError("rerank HTTP 503: unavailable", {
          category: RERANK_FAILURE_CATEGORY.transient,
          status: 503,
        });
      },
    };
    const events: RerankTelemetryEvent[] = [];
    const out = await applyCrossEncoderRerank(input, "q", cfg, {
      protectToOwner: restrictToOwner,
      resolveVisibility: () => [],
      resolvePrivateRegions: () => [],
      provider,
      onTelemetry: (e) => events.push(e),
      env: process.env,
      resolveSecret: resolveNamedSecret,
    });
    expect(out.map((r) => r.documentId)).toEqual([1, 2]); // unchanged order
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      status: "error",
      category: "transient",
      reason: "rerank HTTP 503: unavailable",
      candidateCount: 2,
    });
  });

  test("minScore floor: a below-floor doc sinks below qualifying ones but is kept", async () => {
    const cfg = Object.freeze({
      ...BASE,
      enabled: true,
      baseUrl: "https://x/v1",
      model: "rerank-1",
      apiKey: "k",
      minScore: 0.3,
    });
    const input = [result(1, "a"), result(2, "b"), result(3, "c")];
    // doc #1 below floor, #2 and #3 above; #3 highest.
    const provider = stubProvider((content) =>
      content === "a" ? 0.1 : content === "b" ? 0.4 : 0.9,
    );
    const out = await applyCrossEncoderRerank(input, "q", cfg, {
      protectToOwner: restrictToOwner,
      resolveVisibility: () => [],
      resolvePrivateRegions: () => [],
      provider,
      env: process.env,
      resolveSecret: resolveNamedSecret,
    });
    // qualifying sorted desc: [3, 2], then below-floor in original order: [1].
    expect(out.map((r) => r.documentId)).toEqual([3, 2, 1]);
  });

  test("only the top-K are re-scored; the tail keeps its order and text", async () => {
    const cfg = Object.freeze({
      ...BASE,
      enabled: true,
      baseUrl: "https://x/v1",
      model: "rerank-1",
      apiKey: "k",
      topK: 2,
    });
    const input = [result(1, "a"), result(2, "b"), result(3, "c"), result(4, "d")];
    // Reverse the top-2 by score; docs 3,4 are the untouched tail.
    const seenDocs: string[][] = [];
    const provider: RerankProvider = {
      name: "stub",
      model: "stub-1",
      async rerank(_q, documents) {
        seenDocs.push([...documents]);
        return documents.map((_d, i) => (i === 0 ? 0.1 : 0.9));
      },
    };
    const out = await applyCrossEncoderRerank(input, "q", cfg, {
      protectToOwner: restrictToOwner,
      resolveVisibility: () => [],
      resolvePrivateRegions: () => [],
      provider,
      env: process.env,
      resolveSecret: resolveNamedSecret,
    });
    expect(seenDocs[0]).toEqual(["a", "b"]); // only top-K handed to the model
    expect(out.map((r) => r.documentId)).toEqual([2, 1, 3, 4]);
    // Tail entries are untouched (no cross_encoder reason).
    expect(out[2]!.reasons.some((r) => r.startsWith("cross_encoder: "))).toBe(false);
  });

  test("empty input is a no-op even when enabled+configured", async () => {
    const cfg = Object.freeze({
      ...BASE,
      enabled: true,
      baseUrl: "https://x/v1",
      model: "rerank-1",
      apiKey: "k",
    });
    const out = await applyCrossEncoderRerank([], "q", cfg, {
      protectToOwner: restrictToOwner,
      resolveVisibility: () => [],
      resolvePrivateRegions: () => [],
      provider: stubProvider(() => 1),
      env: process.env,
      resolveSecret: resolveNamedSecret,
    });
    expect(out).toEqual([]);
  });
});

/** What may leave this machine is asked of the page, at every reach alike. */
const SENT_CONFIG: ResolvedRerankConfig = Object.freeze({
  ...BASE,
  enabled: true,
  baseUrl: "https://x/v1",
  model: "rerank-1",
  apiKey: "k",
});

describe("what the openai-compat kind sends", () => {
  /** The texts sent, and the order that came back; a later text scores higher. */
  async function run(
    results: ReadonlyArray<BrainSearchResult>,
    rules: Pick<ApplyCrossEncoderRerankOptions, "resolveVisibility" | "resolvePrivateRegions">,
  ): Promise<{ sent: string[][]; order: number[]; out: ReadonlyArray<BrainSearchResult> }> {
    const sent: string[][] = [];
    const out = await applyCrossEncoderRerank(results, "q", SENT_CONFIG, {
      protectToOwner: restrictToOwner,
      env: {},
      resolveSecret: resolveNamedSecret,
      provider: {
        name: "stub",
        model: "stub",
        rerank: async (_query, documents) => {
          sent.push([...documents]);
          return documents.map((_text, i) => i);
        },
      },
      ...rules,
    });
    return { sent, order: out.map((r) => r.documentId), out };
  }

  test("a page that may not leave, or cannot be told, is not sent and keeps its place", async () => {
    const results = [result(0, "a"), result(1, "b"), result(2, "c"), result(3, "d")];
    const { sent, order, out } = await run(results, {
      resolveVisibility: (path) =>
        path === "note-1.md" ? ["private"] : path === "note-2.md" ? null : [],
      resolvePrivateRegions: () => [],
    });
    expect(sent).toEqual([["a", "d"]]);
    expect(order).toEqual([3, 1, 2, 0]);
    expect(out[1]).toBe(results[1]!);
  });

  test("a private region is taken out, and a part of one withholds the text", async () => {
    const region = "<private>\nzzfirst line\nzzsecond line\n</private>";
    const results = [
      result(0, `open ${region} text`),
      result(1, "zzsecond line"),
      result(2, "zzend</private> tail"),
      result(3, "unread"),
      result(4, "plain"),
    ];
    const { sent } = await run(results, {
      resolveVisibility: () => [],
      resolvePrivateRegions: (path) => (path === "note-3.md" ? null : [region]),
    });
    expect(sent).toEqual([["open ***PRIVATE*** text", "plain"]]);
  });

  test("nothing is sent when no page may leave or no rule was given", async () => {
    const results = [result(0, "a"), result(1, "b")];
    for (const rules of [
      {},
      { resolveVisibility: () => [] },
      { resolveVisibility: () => ["private"], resolvePrivateRegions: () => [] },
    ]) {
      const { sent, out } = await run(results, rules);
      expect(sent).toEqual([]);
      expect(out).toBe(results);
    }
  });
});

test("a candidate leaves the machine when one endpoint of the reranker is another machine", () => {
  const local = { baseUrl: "http://127.0.0.1:9/v1" };
  const hosted = { baseUrl: "https://rerank.invalid/v1" };
  const model = (decisionModel: unknown) => ({ kind: "decision-model", decisionModel });
  for (const [config, leaves] of [
    [{ kind: "local", baseUrl: null }, false],
    [{ kind: "openai-compat", ...local }, false],
    [{ kind: "openai-compat", ...hosted }, true],
    [model(local), false],
    [model(hosted), true],
    [model({ ...hosted, providers: [local, local] }), false],
    [model({ ...local, providers: [local, hosted] }), true],
    [model({ ...local, providers: [hosted, local] }), true],
    [model(null), true],
  ] as const) {
    expect(rerankTextLeavesMachine(config as unknown as ResolvedRerankConfig, {})).toBe(leaves);
  }
});
