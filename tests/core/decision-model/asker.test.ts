/**
 * The decision-model asker through the module door: the closed questions
 * the executor sends, the four reply kinds, the egress refusal, malformed
 * requests, the request count and the close contract.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openDecisionModel } from "../../../src/core/decision-model/index.ts";
import type {
  DecisionAskReply,
  DecisionAskRequest,
  DecisionModelContext,
  DecisionModelUse,
} from "../../../src/core/decision-model/index.ts";
import { listDecisionModelCalls } from "../../../src/core/decision-model/record.ts";
import {
  decisionThresholdsPath,
  resetThresholdsStoreCache,
  writeThresholdEntry,
} from "../../../src/core/decision-model/thresholds.ts";
import { FAKE_DECISION_KEY } from "../../helpers/fake-credentials.ts";
import {
  FakeDecisionProvider,
  startFakeSystemOne,
  type FakeSystemOne,
} from "../../helpers/fake-decision-provider.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { resolveNamedSecret } from "../../../src/core/brain/secrets/index.ts";

const { openDecisionAsker, PRIMARY_THRESHOLD_NAME } = await openDecisionModel().groups(
  "asker",
  "questions",
);

const KEY_VAR = "O2B_TEST_ASKER_KEY";
const ENV = { [KEY_VAR]: FAKE_DECISION_KEY } as NodeJS.ProcessEnv;
const GOLDEN = join(
  import.meta.dir,
  "..",
  "..",
  "fixtures",
  "decision-model",
  "wire",
  "closed-questions.json",
);

interface ClosedGolden {
  readonly items: ReadonlyArray<{
    readonly operation: string;
    readonly request: {
      readonly path: string;
      readonly headers: Record<string, string>;
      readonly body: string;
    };
    readonly record: Record<string, unknown>;
    readonly answer: {
      readonly choice: string;
      readonly confidence: number;
      readonly provider: string;
      readonly model: string;
      readonly threshold: number;
    } | null;
  }>;
}

/** The dream's model seam, copied locally until dream-door adopts the asker's types. */
interface DreamModel {
  readonly ask: (request: DecisionAskRequest) => Promise<DecisionAskReply>;
}

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function tempRoot(prefix: string): { root: string; vault: string; configPath: string } {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  const vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  return { root, vault, configPath: join(root, "config.yaml") };
}

function flatConfig(extra: Record<string, string> = {}): Record<string, string> {
  return {
    decision_model_enabled: "true",
    decision_model_provider: "compatible",
    decision_model_base_url: "https://decisions.example.com/v1",
    decision_model_id: "fake-model-1",
    decision_model_env_key: KEY_VAR,
    decision_model_uses: "topic_route:enforce,topic_same:shadow,human_readable:shadow",
    ...extra,
  };
}

function context(
  dir: { vault: string; configPath: string },
  config: Record<string, string>,
  overrides: Partial<DecisionModelContext> = {},
): DecisionModelContext {
  return {
    vault: dir.vault,
    secretsVault: null,
    config,
    configPath: dir.configPath,
    env: ENV,
    thresholdsPath: decisionThresholdsPath(dir.configPath),
    markSource: processDirsEnv(),
    protectToOwner: restrictToOwner,
    resolveSecret: resolveNamedSecret,
    ...overrides,
  };
}

function requestOf(use: DecisionModelUse, id: string): DecisionAskRequest {
  return {
    use,
    operation: "topic-route",
    item: "<item:topic-route>",
    privateRecord: false,
    id,
    question: { type: "noul", instructions: "Is it?" },
    state: { text: "text" },
    thresholdName: PRIMARY_THRESHOLD_NAME[use],
    timeLeftMs: 5_000,
  };
}

let server: FakeSystemOne;
beforeAll(async () => {
  server = await startFakeSystemOne();
});
afterAll(async () => {
  await server.close();
});

describe("the asker through the door", () => {
  test("the three closed requests, records and enforce answer match the goldens", async () => {
    const golden = JSON.parse(readFileSync(GOLDEN, "utf8")) as ClosedGolden;
    for (const item of golden.items) {
      server.requests.length = 0;
      const dir = tempRoot("o2b-asker-golden-");
      writeThresholdEntry(decisionThresholdsPath(dir.configPath), "fake-model-1", "topic_route", {
        values: { route_min: 0.73 },
        source: "set",
      });
      resetThresholdsStoreCache();
      server.setReply((req) => {
        const questions = req.body["questions"] as Record<
          string,
          { readonly type: string; readonly criteria?: Record<string, unknown> }
        >;
        const answers: Record<string, unknown> = {};
        for (const [id, q] of Object.entries(questions)) {
          if (q.type === "choice") {
            const options = Object.keys(q.criteria ?? {});
            const choice = id.startsWith("route_") ? "T0" : "same";
            const rest = options.filter((o) => o !== choice);
            const share = rest.length === 0 ? 0 : (1 - 0.85) / rest.length;
            const probabilities: Record<string, number> = {};
            for (const o of options) probabilities[o] = o === choice ? 0.85 : share;
            answers[id] = { type: "choice", choice, probabilities };
          } else {
            answers[id] = { type: "noul", noul: 0.8 };
          }
        }
        return {
          json: { model: "fake-model-1.0", answers, usage: { input_tokens: 40, output_tokens: 3 } },
        };
      });
      const body = JSON.parse(item.request.body) as {
        state: DecisionAskRequest["state"];
        questions: Record<string, DecisionAskRequest["question"]>;
      };
      const id = Object.keys(body.questions)[0]!;
      const use = item.operation.replaceAll("-", "_") as DecisionModelUse;
      const ctx = context(dir, flatConfig({ decision_model_base_url: server.url }), {
        env: { ...ENV, OPEN_SECOND_BRAIN_CONFIG: dir.configPath },
      });
      const asker = openDecisionAsker(ctx);
      const model: DreamModel = asker;
      expect(typeof model.ask).toBe("function");
      const reply = await asker.ask({
        use,
        operation: item.operation,
        item: `<item:${item.operation}>`,
        privateRecord: false,
        id,
        question: body.questions[id]!,
        state: body.state,
        thresholdName: PRIMARY_THRESHOLD_NAME[use],
        timeLeftMs: 5_000,
      });
      expect(reply.status).toBe("answered");
      if (reply.status !== "answered") return;
      expect(reply.requests).toBe(1);
      expect(server.requests).toHaveLength(1);
      const request = server.requests[0]!;
      const kept = ["content-type", "content-length", "authorization"] as const;
      const headers: Record<string, string> = {};
      for (const name of kept) {
        const value = request.headers[name];
        if (value !== undefined) {
          headers[name] =
            name === "authorization" ? value.replaceAll(FAKE_DECISION_KEY, "<credential>") : value;
        }
      }
      expect({ path: request.path, headers, body: request.bodyText }).toEqual(item.request);
      const calls = listDecisionModelCalls(dir.vault);
      expect(calls).toHaveLength(1);
      const record = structuredClone(calls[0]!) as unknown as {
        id: string;
        createdAt: string;
        payload: Record<string, unknown>;
      };
      record.id = "<record-id>";
      record.createdAt = "<created-at>";
      record.payload["latency_ms"] = "<latency-ms>";
      expect(record).toEqual(item.record as unknown as typeof record);
      if (item.answer !== null) {
        expect({
          provider: reply.provider,
          model: reply.model,
          threshold: reply.threshold,
          mode: reply.mode,
        }).toEqual({
          provider: item.answer.provider,
          model: item.answer.model,
          threshold: item.answer.threshold,
          mode: "enforce",
        });
      }
      asker.close();
    }
  });

  test("an inactive configuration answers off and sends nothing", async () => {
    const dir = tempRoot("o2b-asker-off-");
    const provider = new FakeDecisionProvider();
    const asker = openDecisionAsker(
      context(dir, { decision_model_enabled: "false" }, { provider }),
    );
    const model: DreamModel = asker;
    expect(asker.active).toBe(false);
    expect(asker.modeOf("topic_route")).toBe("off");
    expect(await model.ask(requestOf("topic_route", "route_0"))).toEqual({
      status: "off",
      requests: 0,
    });
    expect(provider.requests).toHaveLength(0);
    expect(listDecisionModelCalls(dir.vault)).toHaveLength(0);
    asker.close();
  });

  test("a private record the use may not share answers degraded with egress_refused", async () => {
    const dir = tempRoot("o2b-asker-private-");
    const provider = new FakeDecisionProvider();
    const asker = openDecisionAsker(
      context(dir, flatConfig({ decision_model_uses: "topic_route:shadow" }), { provider }),
    );
    const reply = await asker.ask({ ...requestOf("topic_route", "route_0"), privateRecord: true });
    expect(reply).toEqual({ status: "degraded", reason: "egress_refused", requests: 0 });
    expect(provider.requests).toHaveLength(0);
    expect(listDecisionModelCalls(dir.vault)).toHaveLength(0);
    asker.close();
  });

  test("a private record is not asked of a model on this machine behind a proxy", async () => {
    const dir = tempRoot("o2b-asker-proxied-");
    const provider = new FakeDecisionProvider({ answer: () => 0.9 });
    const local = flatConfig({ decision_model_base_url: "http://127.0.0.1:9/v1" });
    const request = { ...requestOf("topic_route", "route_0"), privateRecord: true };
    for (const [env, asked] of [
      [ENV, true],
      [{ ...ENV, HTTP_PROXY: "http://proxy.example:3128" }, false],
    ] as const) {
      provider.requests.length = 0;
      const asker = openDecisionAsker(context(dir, local, { provider, env }));
      expect(asker.mayShare("topic_route", true)).toBe(asked);
      expect((await asker.ask(request)).requests).toBe(asked ? 1 : 0);
      expect(provider.requests).toHaveLength(asked ? 1 : 0);
      asker.close();
    }
  });

  test("a malformed request throws TypeError naming the field with nothing sent", async () => {
    const dir = tempRoot("o2b-asker-bad-");
    const provider = new FakeDecisionProvider();
    const asker = openDecisionAsker(context(dir, flatConfig(), { provider }));
    await expect(
      asker.ask({
        ...requestOf("topic_route", "route_0"),
        privateRecord: undefined,
      } as unknown as DecisionAskRequest),
    ).rejects.toThrow(/privateRecord/);
    await expect(
      asker.ask({
        ...requestOf("topic_route", "route_0"),
        timeLeftMs: undefined,
      } as unknown as DecisionAskRequest),
    ).rejects.toThrow(/timeLeftMs/);
    await expect(
      asker.ask({
        ...requestOf("topic_route", "route_0"),
        use: "not_a_use",
      } as unknown as DecisionAskRequest),
    ).rejects.toThrow("ask requires use to be a decision-model use");
    await expect(asker.ask({ ...requestOf("topic_route", "route_0"), id: "" })).rejects.toThrow(
      "ask requires id to be a non-empty string",
    );
    expect(provider.requests).toHaveLength(0);
    expect(listDecisionModelCalls(dir.vault)).toHaveLength(0);
    asker.close();
  });

  test("the provider reply carries the requests count, and close is idempotent", async () => {
    const dir = tempRoot("o2b-asker-provider-");
    const provider = new FakeDecisionProvider();
    const asker = openDecisionAsker(context(dir, flatConfig(), { provider }));
    const reply = await asker.ask(requestOf("topic_route", "route_0"));
    expect(reply.status).toBe("answered");
    expect(reply.requests).toBe(1);
    expect(provider.requests).toHaveLength(1);
    expect(asker.mayStart(Date.now(), Date.now() + 5_000)).toBe(true);
    expect(asker.mayShare("topic_route", false)).toBe(true);
    asker.close();
    asker.close();
    expect(() => asker.active).toThrow(/closed/);
    await expect(asker.ask(requestOf("topic_route", "route_0"))).rejects.toThrow(/closed/);
  });
});
