/**
 * Two-vault isolation of the decision model (T4): four temporary vaults
 * in one process keep their own records, cost gate, vault opt-out and
 * path-keyed thresholds store memo.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openDecisionModel } from "../../src/core/decision-model/index.ts";
import type {
  DecisionAskRequest,
  DecisionModelContext,
  DecisionModelUse,
} from "../../src/core/decision-model/index.ts";
import { PRIMARY_THRESHOLD_NAME } from "../../src/core/decision-model/questions.ts";
import {
  emitDecisionModelCall,
  listDecisionModelCalls,
} from "../../src/core/decision-model/record.ts";
import {
  decisionThresholdsPath,
  resetThresholdsStoreCache,
  writeThresholdEntry,
} from "../../src/core/decision-model/thresholds.ts";
import { resetTuningMarkCache } from "../../src/core/decision-model/eval/mark.ts";
import { resolveNamedSecret } from "../../src/core/brain/secrets/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { FAKE_DECISION_KEY } from "../helpers/fake-credentials.ts";
import { FakeDecisionProvider, activeDecisionConfig } from "../helpers/fake-decision-provider.ts";

const { openDecisionAsker } = await openDecisionModel().asker();

const KEY_VAR = "O2B_TEST_TWO_VAULTS_KEY";
const ENV = { [KEY_VAR]: FAKE_DECISION_KEY } as NodeJS.ProcessEnv;
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  resetThresholdsStoreCache();
  resetTuningMarkCache();
});

interface Vault {
  readonly root: string;
  readonly vault: string;
  readonly configPath: string;
}

function makeVault(prefix: string): Vault {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  const vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  return { root, vault, configPath: join(root, "config.yaml") };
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

function contextFor(
  vault: Vault,
  config: Record<string, string>,
  provider: FakeDecisionProvider,
): DecisionModelContext {
  return {
    vault: vault.vault,
    secretsVault: null,
    config,
    configPath: vault.configPath,
    env: ENV,
    thresholdsPath: decisionThresholdsPath(vault.configPath),
    markSource: processDirsEnv(),
    protectToOwner: restrictToOwner,
    resolveSecret: resolveNamedSecret,
    provider,
  };
}

function request(use: DecisionModelUse, privateRecord = false): DecisionAskRequest {
  return {
    use,
    operation: "topic-route",
    item: "item",
    privateRecord,
    id: "route_0",
    question: { type: "noul", instructions: "?" },
    state: { text: "state" },
    thresholdName: PRIMARY_THRESHOLD_NAME[use],
    timeLeftMs: 5_000,
  };
}

describe("the decision model across vaults", () => {
  test("four askers keep records, the cost gate, opt-out and thresholds apart", async () => {
    const a = makeVault("o2b-two-a-");
    const b = makeVault("o2b-two-b-");
    const c = makeVault("o2b-two-c-");
    const d = makeVault("o2b-two-d-");
    // A is active and over its own gate through recorded spend.
    emitDecisionModelCall(a.vault, {
      use: "rerank",
      mode: "shadow",
      provider: "compatible",
      model: "fake-model-1",
      calibrated: true,
      questionCount: 1,
      candidateCount: 1,
      usage: { inputTokens: 1 },
      inputPriceUsdPerMtok: 1_000_000,
      latencyMs: 1,
      outcome: "ok",
    });
    const providerA = new FakeDecisionProvider();
    const askerA = openDecisionAsker(
      contextFor(
        a,
        flat("topic_route:shadow", {
          decision_model_daily_cost_gate_usd: "0.5",
          decision_model_input_price_usd_per_mtok: "1000000",
        }),
        providerA,
      ),
    );
    expect(askerA.active).toBe(true);
    expect(await askerA.ask(request("topic_route"))).toMatchObject({
      status: "degraded",
      reason: "cost_gate",
    });
    expect(providerA.requests).toHaveLength(0);

    // B answers, and its records lie only in B.
    const providerB = new FakeDecisionProvider();
    const askerB = openDecisionAsker(contextFor(b, flat("topic_route:shadow"), providerB));
    const replyB = await askerB.ask(request("topic_route"));
    expect(replyB.status).toBe("answered");
    expect(listDecisionModelCalls(b.vault)).toHaveLength(1);

    // C opted out in its own _brain.yaml.
    writeFileSync(
      join(c.vault, "Brain", "_brain.yaml"),
      "schema_version: 1\ndecision_model:\n  enabled: false\n",
      "utf8",
    );
    const providerC = new FakeDecisionProvider();
    const askerC = openDecisionAsker(contextFor(c, flat("topic_route:shadow"), providerC));
    expect(askerC.active).toBe(false);
    expect(await askerC.ask(request("topic_route"))).toEqual({ status: "off", requests: 0 });
    expect(listDecisionModelCalls(c.vault)).toHaveLength(0);

    // D is active with its own budget, the gate A is over: A's recorded
    // spend and B's in-flight reservation each exceed it, so D answers only
    // while both stay keyed by their own vault.
    const slowB = new FakeDecisionProvider({ latencyMs: 80 });
    const askerSlowB = openDecisionAsker(
      contextFor(
        b,
        flat("topic_route:shadow", {
          decision_model_daily_cost_gate_usd: "1000",
          decision_model_input_price_usd_per_mtok: "1000000",
        }),
        slowB,
      ),
    );
    const held = askerSlowB.ask(request("topic_route"));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const providerD = new FakeDecisionProvider();
    const askerD = openDecisionAsker(
      contextFor(
        d,
        flat("topic_route:shadow", {
          decision_model_daily_cost_gate_usd: "0.5",
          decision_model_input_price_usd_per_mtok: "1000000",
        }),
        providerD,
      ),
    );
    expect((await askerD.ask(request("topic_route"))).status).toBe("answered");
    expect((await held).status).toBe("answered");
    expect(listDecisionModelCalls(d.vault)).toHaveLength(1);

    // Path-keyed thresholds memo: B's store tunes one enforce use; D's does not.
    writeThresholdEntry(decisionThresholdsPath(b.configPath), "fake-model-1", "topic_same", {
      values: { same_min: 0.5 },
      source: "set",
    });
    resetThresholdsStoreCache();
    const tunedBProvider = new FakeDecisionProvider();
    const tunedDProvider = new FakeDecisionProvider();
    const askerTunedB = openDecisionAsker(
      contextFor(b, flat("topic_same:enforce"), tunedBProvider),
    );
    const askerUntunedD = openDecisionAsker(
      contextFor(d, flat("topic_same:enforce"), tunedDProvider),
    );
    expect(askerTunedB.modeOf("topic_same")).toBe("enforce");
    expect(askerUntunedD.modeOf("topic_same")).toBe("shadow");
    // Resolving B again keeps enforce; D remains shadow.
    const askerAgainB = openDecisionAsker(
      contextFor(b, flat("topic_same:enforce"), new FakeDecisionProvider()),
    );
    expect(askerAgainB.modeOf("topic_same")).toBe("enforce");
    expect(askerUntunedD.modeOf("topic_same")).toBe("shadow");

    for (const asker of [
      askerA,
      askerB,
      askerC,
      askerSlowB,
      askerD,
      askerTunedB,
      askerUntunedD,
      askerAgainB,
    ]) {
      asker.close();
    }
  });
});
