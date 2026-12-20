import { decisionThresholdsPathFor } from "../../../src/core/decision-model/config.ts";
import { resolveNamedSecret } from "../../../src/core/brain/secrets/index.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Threshold profiles hold for every use, not only rerank: `enforce` on a
 * profile without tuned thresholds (`laya`, `openjev`, `llm-emulation`)
 * runs as `shadow` for each use, `runDecision` reports and records
 * `shadow`, and `check` lists every use with its configured mode and
 * names each shadow-only one.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  decisionModelModeFor,
  resolveDecisionModelConfig,
} from "../../../src/core/decision-model/config.ts";
import {
  DECISION_MODEL_USES,
  FIXED_THRESHOLD_USES,
} from "../../../src/core/decision-model/contract.ts";
import {
  buildDecisionModelCheck,
  renderDecisionModelCheck,
} from "../../../src/core/decision-model/diagnostics.ts";
import { listDecisionModelCalls } from "../../../src/core/decision-model/record.ts";
import { runDecision } from "../../../src/core/decision-model/run.ts";
import { FAKE_DECISION_KEY } from "../../helpers/fake-credentials.ts";
import { FakeDecisionProvider } from "../../helpers/fake-decision-provider.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";

const ALL_ENFORCE = DECISION_MODEL_USES.map((use) => `${use}:enforce`).join(",");
const KEY_VAR = "O2B_TEST_PROFILES_ALL_USES_KEY";

const PROFILES: Record<string, Record<string, string>> = {
  laya: { decision_model_provider: "laya" },
  openjev: { decision_model_provider: "openjev" },
  "llm-emulation": {
    decision_model_provider: "llm-emulation",
    decision_model_base_url: "http://127.0.0.1:9/v1",
    decision_model_id: "fake-chat-1",
    decision_model_env_key: KEY_VAR,
    decision_model_allow_uncalibrated: "true",
  },
};

let tmp: string;
let vault: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-dm-profiles-"));
  vault = join(tmp, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function config(profile: string): Record<string, string> {
  return {
    decision_model_enabled: "true",
    decision_model_uses: ALL_ENFORCE,
    ...PROFILES[profile],
  };
}

const ENV = { [KEY_VAR]: FAKE_DECISION_KEY };

/** The one use whose fixed threshold is never held for want of a tuned one. */
const HELD = DECISION_MODEL_USES.filter(
  (use) => !(FIXED_THRESHOLD_USES as ReadonlyArray<string>).includes(use),
);

describe("enforce on an untuned threshold profile runs as shadow for every use", () => {
  for (const profile of Object.keys(PROFILES)) {
    test(profile, async () => {
      const cfg = resolveDecisionModelConfig(
        {
          protectToOwner: restrictToOwner,
          markSource: processDirsEnv(),
          env: ENV,
          config: config(profile),
          vault,
          thresholdsPath: null,

          resolveSecret: resolveNamedSecret,
        },
        defaultConfigPath(),
      );
      expect(cfg.status).toBe("active");
      expect(cfg.thresholdProfile).toBe(profile);
      // `pulse_ask` keeps its enforce: its one threshold is fixed, not tuned.
      expect(cfg.shadowOnlyUses).toEqual(HELD);

      for (const use of DECISION_MODEL_USES) {
        expect(`${use}: ${cfg.configuredUses[use]}`).toBe(`${use}: enforce`);
        expect(`${use}: ${decisionModelModeFor(cfg, use)}`).toBe(
          `${use}: ${(FIXED_THRESHOLD_USES as ReadonlyArray<string>).includes(use) ? "enforce" : "shadow"}`,
        );
        const result = await runDecision(
          use,
          () => ({
            kind: "ok",
            state: { items: { I0: "text" } },
            candidateCount: 1,
            context: null,
          }),
          () => ({ q_0: { type: "noul", instructions: "Is it?" } }),
          {
            protectToOwner: restrictToOwner,
            config: cfg,
            provider: new FakeDecisionProvider(),
            env: process.env,
            resolveSecret: resolveNamedSecret,
          },
        );
        expect(`${use}: ${result.status}`).toBe(`${use}: ok`);
        expect(result.status === "ok" ? `${use}: ${result.mode}` : "").toBe(
          `${use}: ${(FIXED_THRESHOLD_USES as ReadonlyArray<string>).includes(use) ? "enforce" : "shadow"}`,
        );
      }
      const records = listDecisionModelCalls(vault);
      expect(records.map((r) => String(r.payload["use"])).toSorted()).toEqual(
        [...DECISION_MODEL_USES].toSorted(),
      );
      // One record carries the fixed-threshold use's enforce, the rest shadow.
      expect(records.filter((r) => r.payload["mode"] === "enforce")).toHaveLength(
        FIXED_THRESHOLD_USES.length,
      );
    });
  }

  test("check lists every use and names each shadow-only one", async () => {
    const report = await buildDecisionModelCheck(
      {
        markSource: processDirsEnv(),
        protectToOwner: restrictToOwner,
        config: config("laya"),
        vault,
        env: ENV,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(ENV, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(report.shadow_only_uses).toEqual(HELD);
    const text = renderDecisionModelCheck(report);
    const usesLine = text.split("\n").find((line) => line.startsWith("  uses: ")) ?? "";
    expect(usesLine).toBe(`  uses: ${DECISION_MODEL_USES.map((u) => `${u}:enforce`).join(", ")}`);
    const warning = text.split("\n").find((line) => line.includes("enforce runs as shadow")) ?? "";
    for (const use of HELD) expect(warning).toContain(use);
  });
});
