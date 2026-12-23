/**
 * The six promises of the decision-model contract page, exercised through
 * the door of `core/decision-model`: off sends nothing; only what the
 * guard allows leaves; one record per request and the cost gate; the
 * chain validates and fails over only on network or timeout; enforce
 * needs a tuned model; vaults stay apart.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openDecisionModel } from "../../src/core/decision-model/index.ts";
import type {
  DecisionAskRequest,
  DecisionModelContext,
  DecisionModelUse,
  ResolvedDecisionModelConfig,
} from "../../src/core/decision-model/index.ts";
import { resetThresholdsStoreCache } from "../../src/core/decision-model/thresholds.ts";
import { listDecisionModelCalls } from "../../src/core/decision-model/record.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
import { resolveNamedSecret } from "../../src/core/brain/secrets/index.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import {
  FakeDecisionProvider,
  activeDecisionConfig,
  startFakeSystemOne,
} from "../helpers/fake-decision-provider.ts";
import { FAKE_DECISION_KEY } from "../helpers/fake-credentials.ts";

const {
  PRIMARY_THRESHOLD_NAME,
  decisionModelModeFor,
  decisionThresholdsPath,
  openDecisionAsker,
  resolveDecisionModelConfig,
  runDecision,
  writeThresholdEntry,
} = await openDecisionModel().groups("asker", "config", "questions", "run", "thresholds");

const KEY_VAR = "O2B_TEST_PROMISES_KEY";
const ENV = { [KEY_VAR]: FAKE_DECISION_KEY } as NodeJS.ProcessEnv;
const roots: string[] = [];
function tempVault(prefix: string): { root: string; vault: string; configPath: string } {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  const vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  return { root, vault, configPath: join(root, "config.yaml") };
}
function cleanup(): void {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  resetThresholdsStoreCache();
}
function flat(uses: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    decision_model_enabled: "true",
    decision_model_provider: "compatible",
    decision_model_base_url: "https://decisions.example.com/v1",
    decision_model_id: "fake-model-1",
    decision_model_env_key: KEY_VAR,
    decision_model_uses: uses,
    ...extra,
  };
}
function ctxFor(
  dir: { vault: string; configPath: string },
  config: Record<string, string>,
  provider?: FakeDecisionProvider,
  env: NodeJS.ProcessEnv = ENV,
): DecisionModelContext {
  return {
    vault: dir.vault,
    secretsVault: null,
    config,
    configPath: dir.configPath,
    env,
    thresholdsPath: decisionThresholdsPath(dir.configPath),
    markSource: processDirsEnv(),
    protectToOwner: restrictToOwner,
    resolveSecret: resolveNamedSecret,
    ...(provider !== undefined ? { provider } : {}),
  };
}
function askRequest(use: DecisionModelUse, id = "route_0"): DecisionAskRequest {
  return {
    use,
    operation: "topic-route",
    item: "item",
    privateRecord: false,
    id,
    question: { type: "noul", instructions: "?" },
    state: { text: "state" },
    thresholdName: PRIMARY_THRESHOLD_NAME[use],
    timeLeftMs: 5_000,
  };
}

describe("promise 1: off sends nothing", () => {
  test("no active configuration builds no state, sends no request and records nothing", async () => {
    try {
      const dir = tempVault("o2b-promise1-");
      const provider = new FakeDecisionProvider();
      const asker = openDecisionAsker(ctxFor(dir, { decision_model_enabled: "false" }, provider));
      expect(asker.active).toBe(false);
      expect(asker.modeOf("topic_route")).toBe("off");
      expect(await asker.ask(askRequest("topic_route"))).toEqual({ status: "off", requests: 0 });
      expect(provider.requests).toHaveLength(0);
      expect(listDecisionModelCalls(dir.vault)).toHaveLength(0);
      asker.close();
    } finally {
      cleanup();
    }
  });

  test("a use set to off sends nothing even under an active configuration", async () => {
    try {
      const dir = tempVault("o2b-promise1-use-");
      const provider = new FakeDecisionProvider();
      const cfg = activeDecisionConfig({
        vault: dir.vault,
        uses: { ...activeDecisionConfig().uses, rerank: "off" },
      });
      const result = await runDecision(
        "rerank",
        () => ({ kind: "ok", state: { text: "state" }, candidateCount: 1, context: null }),
        () => ({ q: { type: "noul", instructions: "?" } }),
        {
          protectToOwner: restrictToOwner,
          config: cfg,
          provider,
          env: ENV,
          resolveSecret: resolveNamedSecret,
        },
      );
      expect(result.status).toBe("off");
      expect(provider.requests).toHaveLength(0);
      expect(listDecisionModelCalls(dir.vault)).toHaveLength(0);
    } finally {
      cleanup();
    }
  });
});

describe("promise 2: only what the guard allows leaves", () => {
  test("the asker refuses a private record before any state is built", async () => {
    try {
      const dir = tempVault("o2b-promise2-");
      const provider = new FakeDecisionProvider();
      const asker = openDecisionAsker(ctxFor(dir, flat("topic_route:shadow"), provider));
      const reply = await asker.ask({ ...askRequest("topic_route"), privateRecord: true });
      expect(reply).toEqual({ status: "degraded", reason: "egress_refused", requests: 0 });
      expect(provider.requests).toHaveLength(0);
      expect(listDecisionModelCalls(dir.vault)).toHaveLength(0);
      asker.close();
    } finally {
      cleanup();
    }
  });

  test("the key stays out of the configuration object and a record stores no text", async () => {
    try {
      const dir = tempVault("o2b-promise2-key-");
      const provider = new FakeDecisionProvider();
      const cfg = resolveDecisionModelConfig(
        {
          protectToOwner: restrictToOwner,
          markSource: processDirsEnv(),
          env: ENV,
          config: flat("rerank:shadow"),
          vault: dir.vault,
          thresholdsPath: decisionThresholdsPath(dir.configPath),
          resolveSecret: resolveNamedSecret,
        },
        dir.configPath,
      );
      expect(JSON.stringify(cfg)).not.toContain(FAKE_DECISION_KEY);
      const result = await runDecision(
        "rerank",
        () => ({
          kind: "ok",
          state: { text: "SECRET_STATE_TEXT" },
          candidateCount: 1,
          context: null,
        }),
        () => ({ q: { type: "noul", instructions: "?" } }),
        {
          protectToOwner: restrictToOwner,
          config: cfg,
          provider,
          env: ENV,
          resolveSecret: resolveNamedSecret,
        },
      );
      expect(result.status).toBe("ok");
      const records = listDecisionModelCalls(dir.vault);
      expect(records).toHaveLength(1);
      expect(JSON.stringify(records[0])).not.toContain("SECRET_STATE_TEXT");
      expect(JSON.stringify(records[0])).not.toContain(FAKE_DECISION_KEY);
    } finally {
      cleanup();
    }
  });
});

describe("promise 3: one record per request and a daily cost gate", () => {
  test("a request writes one identifiers-and-numbers record and the gate stops the next", async () => {
    try {
      const dir = tempVault("o2b-promise3-");
      const provider = new FakeDecisionProvider();
      const cfg = activeDecisionConfig({
        vault: dir.vault,
        dailyCostGateUsd: 0.000001,
        inputPriceUsdPerMtok: 1_000_000,
      });
      const opts = {
        protectToOwner: restrictToOwner,
        config: cfg,
        provider,
        env: ENV,
        resolveSecret: resolveNamedSecret,
      };
      const build = () => ({
        kind: "ok" as const,
        state: { text: "state" },
        candidateCount: 1,
        context: null,
      });
      const questions = () => ({ q: { type: "noul" as const, instructions: "?" } });
      const first = await runDecision("rerank", build, questions, opts);
      expect(first.status).toBe("ok");
      expect(listDecisionModelCalls(dir.vault)).toHaveLength(1);
      const second = await runDecision("rerank", build, questions, opts);
      expect(second).toMatchObject({ status: "degraded", reason: "cost_gate" });
      expect(provider.requests).toHaveLength(1);
    } finally {
      cleanup();
    }
  });
});

describe("promise 4: the chain validates and fails over only on network or timeout", () => {
  test("a timeout reply is reported by the asker with the requests it made", async () => {
    try {
      const dir = tempVault("o2b-promise4-");
      const provider = new FakeDecisionProvider({ fail: "timeout" });
      const asker = openDecisionAsker(ctxFor(dir, flat("topic_route:shadow"), provider));
      const reply = await asker.ask(askRequest("topic_route"));
      expect(reply).toMatchObject({ status: "degraded", reason: "timeout", requests: 1 });
      expect(provider.requests).toHaveLength(1);
      asker.close();
    } finally {
      cleanup();
    }
  });

  test("an invalid reply degrades without a second request", async () => {
    try {
      const dir = tempVault("o2b-promise4-invalid-");
      const provider = new FakeDecisionProvider({ fail: "invalid_reply" });
      const cfg = activeDecisionConfig({
        vault: dir.vault,
        uses: { ...activeDecisionConfig().uses, rerank: "shadow" },
      });
      const result = await runDecision(
        "rerank",
        () => ({ kind: "ok", state: { text: "state" }, candidateCount: 1, context: null }),
        () => ({ q: { type: "noul", instructions: "?" } }),
        {
          protectToOwner: restrictToOwner,
          config: cfg,
          provider,
          env: ENV,
          resolveSecret: resolveNamedSecret,
        },
      );
      expect(result).toMatchObject({ status: "degraded", reason: "invalid_reply" });
      expect(provider.requests).toHaveLength(1);
    } finally {
      cleanup();
    }
  });
  test("an invalid reply from the first entry of a chain is not failed over", async () => {
    const invalid = await startFakeSystemOne();
    const next = await startFakeSystemOne();
    // A reply with no answers object fails validation: an invalid reply.
    invalid.setReply(() => ({ json: { model: "fake-model-1.0" } }));
    try {
      const dir = tempVault("o2b-promise4-chain-");
      const cfg = resolveDecisionModelConfig(
        {
          protectToOwner: restrictToOwner,
          markSource: processDirsEnv(),
          env: ENV,
          config: {
            ...flat("rerank:shadow", { decision_model_base_url: invalid.url }),
            decision_model_providers: "compatible,typesafe",
            decision_model_providers_typesafe_base_url: next.url,
            decision_model_providers_typesafe_id: "fake-model-1.0",
            decision_model_providers_typesafe_env_key: KEY_VAR,
          },
          vault: dir.vault,
          resolveSecret: resolveNamedSecret,
          thresholdsPath: decisionThresholdsPath(dir.configPath),
        },
        dir.configPath,
      );
      expect(cfg.providers?.map((p) => p.name)).toEqual(["compatible", "typesafe"]);
      const result = await runDecision(
        "rerank",
        () => ({ kind: "ok", state: { text: "state" }, candidateCount: 1, context: null }),
        () => ({ q: { type: "noul", instructions: "?" } }),
        {
          protectToOwner: restrictToOwner,
          config: cfg,
          env: ENV,
          resolveSecret: resolveNamedSecret,
        },
      );
      expect(result).toMatchObject({ status: "degraded", reason: "invalid_reply" });
      expect(invalid.requests).toHaveLength(1);
      expect(next.requests).toHaveLength(0);
    } finally {
      await invalid.close();
      await next.close();
      cleanup();
    }
  });
});

describe("promise 5: enforce needs a tuned answering model", () => {
  test("an untuned enforce use runs as shadow and a stored threshold tunes it", () => {
    try {
      const dir = tempVault("o2b-promise5-");
      const cfg = flat("event_kind:enforce");
      const untuned = resolveDecisionModelConfig(
        {
          protectToOwner: restrictToOwner,
          markSource: processDirsEnv(),
          env: ENV,
          config: cfg,
          vault: dir.vault,
          thresholdsPath: decisionThresholdsPath(dir.configPath),
          resolveSecret: resolveNamedSecret,
        },
        dir.configPath,
      );
      expect(untuned.status).toBe("active");
      expect(decisionModelModeFor(untuned, "event_kind")).toBe("shadow");
      writeThresholdEntry(decisionThresholdsPath(dir.configPath), "fake-model-1", "event_kind", {
        values: { kind_min: 0.5 },
        source: "set",
      });
      resetThresholdsStoreCache();
      const tuned = resolveDecisionModelConfig(
        {
          protectToOwner: restrictToOwner,
          markSource: processDirsEnv(),
          env: ENV,
          config: cfg,
          vault: dir.vault,
          thresholdsPath: decisionThresholdsPath(dir.configPath),
          resolveSecret: resolveNamedSecret,
        },
        dir.configPath,
      );
      expect(decisionModelModeFor(tuned, "event_kind")).toBe("enforce");
    } finally {
      cleanup();
    }
  });
});

describe("promise 6: vaults do not affect each other", () => {
  test("records and the cost gate stay within one vault", async () => {
    try {
      const a = tempVault("o2b-promise6-a-");
      const b = tempVault("o2b-promise6-b-");
      const provider = new FakeDecisionProvider();
      // The gate of promise 3: one request spends past it, so A's spend
      // would stop B if the two vaults shared one ledger.
      const gate = { dailyCostGateUsd: 0.000001, inputPriceUsdPerMtok: 1_000_000 };
      const cfgA = activeDecisionConfig({
        vault: a.vault,
        uses: { ...activeDecisionConfig().uses, rerank: "shadow" },
        ...gate,
      });
      const cfgB = activeDecisionConfig({
        vault: b.vault,
        uses: { ...activeDecisionConfig().uses, rerank: "shadow" },
        ...gate,
      });
      const opts = (config: ResolvedDecisionModelConfig) => ({
        protectToOwner: restrictToOwner,
        config,
        provider,
        env: ENV,
        resolveSecret: resolveNamedSecret,
      });
      const build = () => ({
        kind: "ok" as const,
        state: { text: "state" },
        candidateCount: 1,
        context: null,
      });
      const questions = () => ({ q: { type: "noul" as const, instructions: "?" } });
      expect((await runDecision("rerank", build, questions, opts(cfgA))).status).toBe("ok");
      expect((await runDecision("rerank", build, questions, opts(cfgB))).status).toBe("ok");
      expect(listDecisionModelCalls(a.vault)).toHaveLength(1);
      expect(listDecisionModelCalls(b.vault)).toHaveLength(1);
    } finally {
      cleanup();
    }
  });
});
