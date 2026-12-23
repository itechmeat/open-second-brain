import { decisionThresholdsPathFor } from "../../../src/core/decision-model/config.ts";
import { resolveNamedSecret } from "../../../src/core/brain/secrets/index.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Self-hosted presets (`laya`, `openjev`), per-preset limits and threshold
 * profiles (issue #213, Part 7). Loopback fake server only.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  decisionModelModeFor,
  resolveDecisionModelConfig,
} from "../../../src/core/decision-model/config.ts";
import {
  DECISION_MODEL_USES,
  type DecisionChoiceQuestion,
} from "../../../src/core/decision-model/contract.ts";
import { TOPIC_USES } from "../../../src/core/decision-model/questions-topics.ts";
import {
  buildDecisionModelCheck,
  renderDecisionModelCheck,
} from "../../../src/core/decision-model/diagnostics.ts";
import { ConverseDecisionProvider } from "../../../src/core/decision-model/converse.ts";
import { makeDecisionProvider } from "../../../src/core/decision-model/provider.ts";
import { runDecision } from "../../../src/core/decision-model/run.ts";
import { probeDecisionModel } from "../../../src/core/install/doctor-readiness.ts";
import { DECISION_MODEL_HOSTED_MAX_STATE_TOKENS } from "../../../src/core/decision-model/presets.ts";
import { FAKE_DECISION_KEY } from "../../helpers/fake-credentials.ts";
import {
  answerAll,
  startFakeSystemOne,
  type FakeSystemOne,
} from "../../helpers/fake-decision-provider.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

let server: FakeSystemOne;
beforeAll(async () => {
  server = await startFakeSystemOne();
});
afterAll(async () => {
  await server.close();
});
beforeEach(() => {
  server.requests.length = 0;
});

function preset(name: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    decision_model_enabled: "true",
    decision_model_provider: name,
    decision_model_uses: "rerank:shadow",
    ...extra,
  };
}

/** A configured `converse` gateway: base URL, pinned id and key variable are the operator's. */
function converseConfig(extra: Record<string, string> = {}): Record<string, string> {
  return {
    decision_model_enabled: "true",
    decision_model_provider: "converse",
    decision_model_base_url: "https://gateway.example.com",
    decision_model_id: "gateway-jev-1",
    decision_model_env_key: "O2B_TEST_CONVERSE_KEY",
    decision_model_uses: "rerank:shadow",
    ...extra,
  };
}

function choice(n: number): DecisionChoiceQuestion {
  return {
    type: "choice",
    instructions: "Pick one",
    criteria: Object.fromEntries(Array.from({ length: n }, (_, i) => [`o${i}`, null])),
  };
}

describe("self-hosted presets", () => {
  test("laya and openjev default to loopback and run without any key", () => {
    for (const [name, url, model] of [
      ["laya", "http://127.0.0.1:8000", "english"],
      ["openjev", "http://127.0.0.1:3000", "openjev"],
    ] as const) {
      const cfg = resolveDecisionModelConfig(
        {
          protectToOwner: restrictToOwner,
          markSource: processDirsEnv(),
          env: {},
          config: preset(name),
          vault: null,

          resolveSecret: resolveNamedSecret,
          thresholdsPath: decisionThresholdsPathFor({}, defaultConfigPath()),
        },
        defaultConfigPath(),
      );
      expect(`${name}: ${cfg.status}`).toBe(`${name}: active`);
      expect(cfg.baseUrl).toBe(url);
      expect(cfg.model).toBe(model);
      expect(cfg.envKey).toBeNull();
      expect(cfg.keyRequired).toBe(false);
      expect(makeDecisionProvider(cfg, {}, restrictToOwner, resolveNamedSecret)).not.toBeNull();
    }
  });

  test("a self-hosted preset pointed off the machine needs a key again", () => {
    const cfg = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: {},
        config: preset("laya", {
          decision_model_base_url: "https://laya.example.com",
          decision_model_env_key: "O2B_TEST_LAYA_KEY",
        }),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor({}, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(cfg.status).toBe("no_key");
    expect(makeDecisionProvider(cfg, {}, restrictToOwner, resolveNamedSecret)).toBeNull();
  });

  test("compatible keeps needing a named key, even on loopback", () => {
    const cfg = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: {},
        config: preset("compatible", {
          decision_model_base_url: "http://127.0.0.1:8080",
          decision_model_id: "local-model",
        }),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor({}, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(cfg.status).toBe("no_key");
  });

  test("small state defaults, raisable to the server's ceiling and clamped there", () => {
    const laya = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: {},
        config: preset("laya"),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor({}, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(laya.maxStateTokens).toBe(2000);
    const openjev = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: {},
        config: preset("openjev"),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor({}, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(openjev.maxStateTokens).toBe(4000);
    const raised = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: {},
        config: preset("laya", { decision_model_max_state_tokens: "6000" }),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor({}, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(raised.maxStateTokens).toBe(6000);
    const clamped = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: {},
        config: preset("laya", { decision_model_max_state_tokens: "50000" }),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor({}, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(clamped.maxStateTokens).toBe(8192);
  });

  test("keyless requests carry no authorization header; a set key is sent", async () => {
    const run = async (env: Record<string, string>, extra: Record<string, string>) => {
      server.setReply((req) => ({ json: answerAll(req, () => 0.5) }));
      const cfg = resolveDecisionModelConfig(
        {
          protectToOwner: restrictToOwner,
          markSource: processDirsEnv(),
          env,
          config: preset("openjev", { decision_model_base_url: server.url, ...extra }),
          vault: null,

          resolveSecret: resolveNamedSecret,
          thresholdsPath: decisionThresholdsPathFor(process.env, defaultConfigPath()),
        },
        defaultConfigPath(),
      );
      await makeDecisionProvider(cfg, env, restrictToOwner, resolveNamedSecret)!.decide(
        { use: "rerank", state: "s", questions: { q: { type: "noul", instructions: "q?" } } },
        { timeoutMs: 2000 },
      );
    };
    await run({}, {});
    expect(server.requests[0]!.headers["authorization"]).toBeUndefined();
    await run(
      { O2B_TEST_OPENJEV_KEY: FAKE_DECISION_KEY },
      { decision_model_env_key: "O2B_TEST_OPENJEV_KEY" },
    );
    expect(server.requests[1]!.headers["authorization"]).toBe(`Bearer ${FAKE_DECISION_KEY}`);
  });

  test("openjev: 52 options are sent, 53 degrade with budget before sending", async () => {
    const cfg = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: {},
        config: preset("openjev", { decision_model_base_url: server.url }),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor({}, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(cfg.maxChoiceOptions).toBe(52);
    const attempt = (n: number) =>
      runDecision(
        "rerank",
        () => ({ kind: "ok", state: "s", candidateCount: n, context: null }),
        () => ({ pick: choice(n) }),
        {
          protectToOwner: restrictToOwner,
          config: cfg,
          env: {},
          resolveSecret: resolveNamedSecret,
        },
      );
    server.setReply(() => ({
      json: {
        answers: { pick: { type: "choice", choice: "o0", probabilities: { o0: 1 } } },
        usage: {},
      },
    }));
    const over = await attempt(53);
    expect(over).toMatchObject({ status: "degraded", reason: "budget" });
    expect(server.requests).toHaveLength(0);
    const fits = await attempt(52);
    expect(fits.status).toBe("ok");
    expect(server.requests).toHaveLength(1);
  });
});

describe("threshold profiles", () => {
  test("the Jev baseline enforces the eight original uses; the topic uses need tuning", () => {
    const allEnforce = DECISION_MODEL_USES.map((u) => `${u}:enforce`).join(",");
    const jev = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: { O2B_TEST_TS_KEY: FAKE_DECISION_KEY },
        config: preset("typesafe", {
          decision_model_env_key: "O2B_TEST_TS_KEY",
          decision_model_uses: allEnforce,
        }),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(
          { O2B_TEST_TS_KEY: FAKE_DECISION_KEY },
          defaultConfigPath(),
        ),
      },
      defaultConfigPath(),
    );
    // The baseline was measured on the eight original uses only; the nine
    // topic and agent-context uses run shadow until they are tuned.
    const shadowOnly = DECISION_MODEL_USES.filter(
      (u) => decisionModelModeFor(jev, u) !== "enforce",
    );
    expect(shadowOnly).toEqual([...TOPIC_USES]);
  });

  test("enforce on a profile without tuned thresholds runs as shadow", () => {
    const cfg = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: {},
        config: preset("laya", { decision_model_uses: "rerank:enforce,skills:shadow" }),
        vault: null,
        thresholdsPath: null,

        resolveSecret: resolveNamedSecret,
      },
      defaultConfigPath(),
    );
    expect(cfg.status).toBe("active");
    expect(cfg.errors).toEqual([]);
    expect(cfg.configuredUses.rerank).toBe("enforce");
    expect(decisionModelModeFor(cfg, "rerank")).toBe("shadow");
    expect(decisionModelModeFor(cfg, "skills")).toBe("shadow");
    expect(cfg.shadowOnlyUses).toEqual(["rerank"]);
  });

  test("compatible has no profile unless the operator names the family it serves", () => {
    const env = { O2B_TEST_COMPAT_KEY: FAKE_DECISION_KEY } as NodeJS.ProcessEnv;
    const base = preset("compatible", {
      decision_model_base_url: "http://127.0.0.1:8080",
      decision_model_id: "local-model",
      decision_model_env_key: "O2B_TEST_COMPAT_KEY",
      decision_model_uses: "rerank:enforce",
    });
    const unknown = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env,
        config: base,
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(process.env, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(unknown.thresholdProfile).toBeNull();
    expect(decisionModelModeFor(unknown, "rerank")).toBe("shadow");
    const jev = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env,
        config: { ...base, decision_model_threshold_profile: "jev-1.13" },
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(process.env, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(decisionModelModeFor(jev, "rerank")).toBe("enforce");
    const bad = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env,
        config: { ...base, decision_model_threshold_profile: "jev-9" },
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(process.env, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(bad.status).toBe("invalid");
    expect(bad.errors.join("\n")).toContain("decision_model_threshold_profile");
  });

  test("another preset cannot borrow a profile to enforce", () => {
    const cfg = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: {},
        config: preset("laya", {
          decision_model_uses: "rerank:enforce",
          decision_model_threshold_profile: "jev-1.13",
        }),
        vault: null,
        thresholdsPath: null,

        resolveSecret: resolveNamedSecret,
      },
      defaultConfigPath(),
    );
    expect(cfg.thresholdProfile).toBe("laya");
    expect(decisionModelModeFor(cfg, "rerank")).toBe("shadow");
    expect(cfg.notes.join("\n")).toContain("decision_model_threshold_profile");
  });
});

describe("check and doctor for the new presets", () => {
  test("check warns once that enforce runs as shadow; the hot path never does", async () => {
    const report = await buildDecisionModelCheck(
      {
        markSource: processDirsEnv(),
        protectToOwner: restrictToOwner,
        config: preset("laya", { decision_model_uses: "rerank:enforce" }),
        vault: null,
        env: {},

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor({}, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(report.status).toBe("active");
    expect(report.shadow_only_uses).toEqual(["rerank"]);
    expect(report.key_required).toBe(false);
    const text = renderDecisionModelCheck(report);
    expect(text.match(/enforce runs as shadow/g)).toHaveLength(1);
    expect(text).toContain("threshold profile: laya");
    expect(text).toContain("optional on this loopback server");
    expect(text).not.toContain("licence:");
  });

  test("check prints the licence note for openjev only", async () => {
    const report = await buildDecisionModelCheck(
      {
        markSource: processDirsEnv(),
        protectToOwner: restrictToOwner,
        config: preset("openjev"),
        vault: null,
        env: {},

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor({}, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(report.licence_note).toContain("CC-BY-NC-4.0");
    expect(renderDecisionModelCheck(report)).toContain("licence: the OpenJev weights");
    expect(report.max_choice_options).toBe(52);
  });

  test("check flags an uncalibrated provider", async () => {
    const report = await buildDecisionModelCheck(
      {
        markSource: processDirsEnv(),
        protectToOwner: restrictToOwner,
        config: preset("llm-emulation", {
          decision_model_base_url: "https://api.example.com/v1",
          decision_model_id: "chat-1",
          decision_model_env_key: "O2B_TEST_EMU_KEY",
        }),
        vault: null,
        env: { O2B_TEST_EMU_KEY: FAKE_DECISION_KEY },

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(
          { O2B_TEST_EMU_KEY: FAKE_DECISION_KEY },
          defaultConfigPath(),
        ),
      },
      defaultConfigPath(),
    );
    expect(report.calibrated).toBe(false);
    expect(renderDecisionModelCheck(report)).toContain("uncalibrated");
    expect(JSON.stringify(report)).not.toContain(FAKE_DECISION_KEY);
  });

  test("check warns that an unpriced llm-emulation under-counts the daily cost gate", async () => {
    const report = await buildDecisionModelCheck(
      {
        markSource: processDirsEnv(),
        protectToOwner: restrictToOwner,
        config: preset("llm-emulation", {
          decision_model_base_url: "https://api.example.com/v1",
          decision_model_id: "chat-1",
          decision_model_env_key: "O2B_TEST_EMU_KEY",
        }),
        vault: null,
        env: { O2B_TEST_EMU_KEY: FAKE_DECISION_KEY },

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(
          { O2B_TEST_EMU_KEY: FAKE_DECISION_KEY },
          defaultConfigPath(),
        ),
      },
      defaultConfigPath(),
    );
    expect(report.warnings.join("\n")).toContain("no prices are set for llm-emulation");
    // Priced, the unpriced-route warning goes.
    const priced = await buildDecisionModelCheck(
      {
        markSource: processDirsEnv(),
        protectToOwner: restrictToOwner,
        config: preset("llm-emulation", {
          decision_model_base_url: "https://api.example.com/v1",
          decision_model_id: "chat-1",
          decision_model_env_key: "O2B_TEST_EMU_KEY",
          decision_model_input_price_usd_per_mtok: "1",
          decision_model_output_price_usd_per_mtok: "4",
        }),
        vault: null,
        env: { O2B_TEST_EMU_KEY: FAKE_DECISION_KEY },

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(
          { O2B_TEST_EMU_KEY: FAKE_DECISION_KEY },
          defaultConfigPath(),
        ),
      },
      defaultConfigPath(),
    );
    expect(priced.warnings.join("\n")).not.toContain("no prices are set for llm-emulation");
  });

  test("doctor passes a keyless loopback server without claiming a key", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "o2b-dm-doctor-"));
    try {
      const configPath = join(tmp, "config.yaml");
      writeFileSync(
        configPath,
        Object.entries(preset("laya"))
          .map(([k, v]) => `${k}: "${v}"`)
          .join("\n") + "\n",
      );
      const verdict = await probeDecisionModel({
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        vault: tmp,
        config: configPath,
        env: {},
        configPath: defaultConfigPath(),
      });
      expect(verdict.status).toBe("pass");
      expect(verdict.detail).toContain("no key needed");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("the converse preset", () => {
  const ENV = { O2B_TEST_CONVERSE_KEY: FAKE_DECISION_KEY } as NodeJS.ProcessEnv;

  test("resolves end-to-end to the converse adapter with its own profile", () => {
    const cfg = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: ENV,
        config: converseConfig(),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(ENV, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(cfg.status).toBe("active");
    expect(cfg.errors).toEqual([]);
    expect(cfg.adapter).toBe("converse");
    // A generative model behind the gateway writes its own probabilities,
    // so the route is uncalibrated exactly like llm-emulation.
    expect(cfg.calibrated).toBe(false);
    expect(cfg.thresholdProfile).toBe("converse");
    expect(cfg.envKey).toBe("O2B_TEST_CONVERSE_KEY");
    const provider = makeDecisionProvider(cfg, ENV, restrictToOwner, resolveNamedSecret);
    expect(provider).toBeInstanceOf(ConverseDecisionProvider);
    expect(provider!.calibrated).toBe(false);
  });

  test("enforce is refused without allow_uncalibrated, and stays shadow once allowed", () => {
    const enforcing = converseConfig({ decision_model_uses: "rerank:enforce" });
    const refused = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: ENV,
        config: enforcing,
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(ENV, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(refused.status).toBe("invalid");
    expect(refused.errors.join("\n")).toContain("decision_model_allow_uncalibrated");
    const allowed = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: ENV,
        config: converseConfig({
          decision_model_uses: "rerank:enforce",
          decision_model_allow_uncalibrated: "true",
        }),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(ENV, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(allowed.status).toBe("active");
    // No use is tuned for the converse profile yet: enforce runs as shadow.
    expect(decisionModelModeFor(allowed, "rerank")).toBe("shadow");
    expect(allowed.shadowOnlyUses).toEqual(["rerank"]);
  });

  test("a key is required everywhere; the gateway is bearer-authenticated", () => {
    const local = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: {},
        config: converseConfig({ decision_model_base_url: "http://127.0.0.1:9000" }),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor({}, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(local.status).toBe("no_key");
    expect(local.keyRequired).toBe(true);
    expect(makeDecisionProvider(local, {}, restrictToOwner, resolveNamedSecret)).toBeNull();
  });

  test("state clamps to the preset ceiling", () => {
    const clamped = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: ENV,
        config: converseConfig({ decision_model_max_state_tokens: "50000" }),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(ENV, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(clamped.maxStateTokens).toBe(DECISION_MODEL_HOSTED_MAX_STATE_TOKENS);
    expect(clamped.notes.join("\n")).toContain("clamped");
  });

  test("it cannot borrow another family's profile to enforce", () => {
    const cfg = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: ENV,
        config: converseConfig({
          decision_model_uses: "rerank:enforce",
          decision_model_allow_uncalibrated: "true",
          decision_model_threshold_profile: "jev-1.13",
        }),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(ENV, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(cfg.thresholdProfile).toBe("converse");
    expect(cfg.notes.join("\n")).toContain("decision_model_threshold_profile");
    // No use is tuned for the converse profile yet: enforce runs as shadow.
    expect(decisionModelModeFor(cfg, "rerank")).toBe("shadow");
    expect(cfg.shadowOnlyUses).toEqual(["rerank"]);
  });

  test("check lists the adapter and the profile and never the key value", async () => {
    const report = await buildDecisionModelCheck(
      {
        markSource: processDirsEnv(),
        protectToOwner: restrictToOwner,
        config: converseConfig(),
        vault: null,
        env: ENV,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(ENV, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(report.status).toBe("active");
    expect(report.adapter).toBe("converse");
    expect(report.calibrated).toBe(false);
    expect(report.threshold_profile).toBe("converse");
    expect(report.key_required).toBe(true);
    const text = renderDecisionModelCheck(report);
    expect(text).toContain("adapter converse, uncalibrated");
    expect(text).toContain("threshold profile: converse");
    expect(JSON.stringify(report)).not.toContain(FAKE_DECISION_KEY);
  });

  test("check warns that the unpriced converse route is invisible to the daily cost gate", async () => {
    const report = await buildDecisionModelCheck(
      {
        markSource: processDirsEnv(),
        protectToOwner: restrictToOwner,
        config: converseConfig(),
        vault: null,
        env: ENV,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(ENV, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(report.warnings.join("\n")).toContain("counts none of converse's calls");
    expect(report.warnings.join("\n")).toContain("decision_model_output_price_usd_per_mtok");
    // An input price alone still leaves the chat route's cost unknown:
    // the warning holds until the output price joins it.
    const inputOnly = await buildDecisionModelCheck(
      {
        markSource: processDirsEnv(),
        protectToOwner: restrictToOwner,
        config: converseConfig({ decision_model_input_price_usd_per_mtok: "0.05" }),
        vault: null,
        env: ENV,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(ENV, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(inputOnly.warnings.join("\n")).toContain("counts none of converse's calls");
    // Priced on both, the warning goes.
    const priced = await buildDecisionModelCheck(
      {
        markSource: processDirsEnv(),
        protectToOwner: restrictToOwner,
        config: converseConfig({
          decision_model_input_price_usd_per_mtok: "0.05",
          decision_model_output_price_usd_per_mtok: "0.2",
        }),
        vault: null,
        env: ENV,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(ENV, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(priced.warnings.join("\n")).not.toContain("counts none of converse's calls");
  });

  test("doctor resolves the preset and names the key variable it waits for", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "o2b-dm-doctor-converse-"));
    try {
      const configPath = join(tmp, "config.yaml");
      writeFileSync(
        configPath,
        Object.entries(converseConfig())
          .map(([k, v]) => `${k}: "${v}"`)
          .join("\n") + "\n",
      );
      const verdict = await probeDecisionModel({
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        vault: tmp,
        config: configPath,
        env: {},
        configPath: defaultConfigPath(),
      });
      expect(verdict.status).toBe("skipped");
      expect(verdict.detail).toContain("O2B_TEST_CONVERSE_KEY");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
