/**
 * Host inputs of the decision model: required at the type level, checked
 * before any request or write at run time, and supplied by the caller in
 * the composition paths an enforcement needs.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openDecisionModel } from "../../../src/core/decision-model/index.ts";
import type {
  AdvisoryDecisionOptions,
  DecisionModelContext,
} from "../../../src/core/decision-model/index.ts";
import type { ResolveDecisionModelOptions } from "../../../src/core/decision-model/config.ts";
import type { DecisionModelCheckOptions as CheckOptions } from "../../../src/core/decision-model/diagnostics.ts";
import type { DecisionEvalRunOptions } from "../../../src/core/decision-model/eval/grade.ts";
import type { PairVerdictRunOptions } from "../../../src/core/decision-model/pair-verdict.ts";
import type { RunDecisionOptions } from "../../../src/core/decision-model/run.ts";
import {
  decisionThresholdsPath,
  resetThresholdsStoreCache,
  writeThresholdEntry,
} from "../../../src/core/decision-model/thresholds.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { resolveNamedSecret } from "../../../src/core/brain/secrets/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { askVerdictConfig } from "../../../src/core/pulse/ask-verdict.ts";
import { PULSE_ASK_MODEL } from "../../helpers/pulse-ask-model.ts";
import { resolveExtractPrefilterConfig } from "../../../src/core/rules/extract-signals-prefilter.ts";
import { resolveSearchConfig } from "../../../src/core/search/search-config.ts";
import { listDecisionModelCalls } from "../../../src/core/decision-model/record.ts";
import {
  FakeDecisionProvider,
  activeDecisionConfig,
  startFakeSystemOne,
} from "../../helpers/fake-decision-provider.ts";
import { FAKE_DECISION_KEY } from "../../helpers/fake-credentials.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

const {
  advisoryDecisionConfig,
  buildDecisionModelCheck,
  decisionModelModeFor,
  makeDecisionProvider,
  openDecisionAsker,
  resolveDecisionModelConfig,
  runDecision,
  runDecisionModelEval,
  runPairVerdicts,
} = await openDecisionModel().groups(
  "advisory",
  "asker",
  "config",
  "diagnostics",
  "evaluation",
  "provider",
  "run",
  "verdicts",
);

const KEY_VAR = "O2B_TEST_HOST_KEY";
const ENV = { [KEY_VAR]: FAKE_DECISION_KEY } as NodeJS.ProcessEnv;

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  mkdirSync(join(dir, "vault", "Brain"), { recursive: true });
  return dir;
}

function fullResolveOptions(configPath: string): ResolveDecisionModelOptions {
  return {
    protectToOwner: restrictToOwner,
    markSource: processDirsEnv(),
    env: ENV,
    config: {},
    vault: null,
    resolveSecret: resolveNamedSecret,
    thresholdsPath: decisionThresholdsPath(configPath),
  };
}

function fullCheckOptions(configPath: string): CheckOptions {
  return {
    protectToOwner: restrictToOwner,
    env: ENV,
    resolveSecret: resolveNamedSecret,
    config: {},
    vault: null,
    markSource: processDirsEnv(),
    thresholdsPath: decisionThresholdsPath(configPath),
  };
}

function fullAdvisory(configPath: string): AdvisoryDecisionOptions {
  return {
    protectToOwner: restrictToOwner,
    markSource: processDirsEnv(),
    configPath,
    env: ENV,
    resolveSecret: resolveNamedSecret,
    thresholdsPath: decisionThresholdsPath(configPath),
  };
}

function fullContext(configPath: string, vault: string): DecisionModelContext {
  return {
    vault,
    secretsVault: null,
    config: {},
    configPath,
    env: ENV,
    thresholdsPath: decisionThresholdsPath(configPath),
    markSource: processDirsEnv(),
    protectToOwner: restrictToOwner,
    resolveSecret: resolveNamedSecret,
  };
}

/** Compile-time omissions; never called at run time. */
function compileOnly(): void {
  const configPath = "config.yaml";
  // @ts-expect-error env is required
  resolveDecisionModelConfig({ ...fullResolveOptions(configPath), env: undefined }, configPath);
  resolveDecisionModelConfig(
    // @ts-expect-error thresholdsPath is required
    { ...fullResolveOptions(configPath), thresholdsPath: undefined },
    configPath,
  );
  resolveDecisionModelConfig(
    // @ts-expect-error markSource is required
    { ...fullResolveOptions(configPath), markSource: undefined },
    configPath,
  );
  resolveDecisionModelConfig(
    // @ts-expect-error resolveSecret is required
    { ...fullResolveOptions(configPath), resolveSecret: undefined },
    configPath,
  );

  // @ts-expect-error env is required
  void buildDecisionModelCheck({ ...fullCheckOptions(configPath), env: undefined }, configPath);
  void buildDecisionModelCheck(
    // @ts-expect-error thresholdsPath is required
    { ...fullCheckOptions(configPath), thresholdsPath: undefined },
    configPath,
  );
  void buildDecisionModelCheck(
    // @ts-expect-error markSource is required
    { ...fullCheckOptions(configPath), markSource: undefined },
    configPath,
  );
  void buildDecisionModelCheck(
    // @ts-expect-error resolveSecret is required
    { ...fullCheckOptions(configPath), resolveSecret: undefined },
    configPath,
  );

  // @ts-expect-error env is required
  advisoryDecisionConfig("/vault", { ...fullAdvisory(configPath), env: undefined }, configPath);
  advisoryDecisionConfig(
    "/vault",
    // @ts-expect-error thresholdsPath is required
    { ...fullAdvisory(configPath), thresholdsPath: undefined },
    configPath,
  );
  advisoryDecisionConfig(
    "/vault",
    // @ts-expect-error markSource is required
    { ...fullAdvisory(configPath), markSource: undefined },
    configPath,
  );
  advisoryDecisionConfig(
    "/vault",
    // @ts-expect-error resolveSecret is required
    { ...fullAdvisory(configPath), resolveSecret: undefined },
    configPath,
  );

  // @ts-expect-error env is required
  openDecisionAsker({ ...fullContext(configPath, "/vault"), env: undefined });
  // @ts-expect-error secretsVault is required
  openDecisionAsker({ ...fullContext(configPath, "/vault"), secretsVault: undefined });
  // @ts-expect-error thresholdsPath is required
  openDecisionAsker({ ...fullContext(configPath, "/vault"), thresholdsPath: undefined });
  // @ts-expect-error markSource is required
  openDecisionAsker({ ...fullContext(configPath, "/vault"), markSource: undefined });
  // @ts-expect-error resolveSecret is required
  openDecisionAsker({ ...fullContext(configPath, "/vault"), resolveSecret: undefined });

  const cfg = activeDecisionConfig();
  void runDecision(
    "rerank",
    () => ({ kind: "empty" }),
    () => ({}),
    // @ts-expect-error env is required
    { protectToOwner: restrictToOwner, config: cfg, resolveSecret: resolveNamedSecret },
  );
  void runDecision(
    "rerank",
    () => ({ kind: "empty" }),
    () => ({}),
    // @ts-expect-error resolveSecret is required
    { protectToOwner: restrictToOwner, config: cfg, env: ENV },
  );
  // @ts-expect-error env is required
  const runOpts: RunDecisionOptions<never> = {
    protectToOwner: restrictToOwner,
    config: cfg,
    resolveSecret: resolveNamedSecret,
  };
  // @ts-expect-error env is required
  const pairOpts: PairVerdictRunOptions = {
    protectToOwner: restrictToOwner,
    config: cfg,
    resolveSecret: resolveNamedSecret,
  };
  // @ts-expect-error env is required
  const evalOpts: DecisionEvalRunOptions = {
    protectToOwner: restrictToOwner,
    recallInjectFilterOutcome: () => ({ abstain: false, keep: [] }),
    config: cfg,
    resolveSecret: resolveNamedSecret,
  };
  // @ts-expect-error env is required
  const checkOpts: CheckOptions = { ...fullCheckOptions(configPath), env: undefined };
  void runOpts;
  void pairOpts;
  void evalOpts;
  void checkOpts;
}

const noop = () => {};
void compileOnly;
void noop;

describe("host inputs", () => {
  test("missing inputs throw TypeError naming env before any request or record", async () => {
    const dir = tempDir("o2b-host-missing-");
    const configPath = join(dir, "config.yaml");
    const vault = join(dir, "vault");
    const fake = new FakeDecisionProvider();
    try {
      const cases: Array<[string, () => unknown]> = [
        [
          "resolveDecisionModelConfig",
          () =>
            resolveDecisionModelConfig(
              {
                ...fullResolveOptions(configPath),
                env: undefined,
              } as unknown as ResolveDecisionModelOptions,
              configPath,
            ),
        ],
        [
          "buildDecisionModelCheck",
          () =>
            buildDecisionModelCheck(
              { ...fullCheckOptions(configPath), env: undefined } as unknown as CheckOptions,
              configPath,
            ),
        ],
        [
          "makeDecisionProvider",
          () =>
            makeDecisionProvider(
              activeDecisionConfig(),
              undefined as unknown as NodeJS.ProcessEnv,
              restrictToOwner,
              resolveNamedSecret,
            ),
        ],
        [
          "runDecision",
          () =>
            runDecision(
              "rerank",
              () => ({ kind: "empty" }),
              () => ({}),
              {
                protectToOwner: restrictToOwner,
                config: activeDecisionConfig({ vault }),
                provider: fake,
                resolveSecret: resolveNamedSecret,
              } as unknown as RunDecisionOptions<never>,
            ),
        ],
        [
          "advisoryDecisionConfig",
          () =>
            advisoryDecisionConfig(
              vault,
              { ...fullAdvisory(configPath), env: undefined } as unknown as AdvisoryDecisionOptions,
              configPath,
            ),
        ],
        [
          "runPairVerdicts",
          () =>
            runPairVerdicts(
              [],
              {
                use: "dedup",
                pairKind: "preference",
                options: ["same", "different"],
                clipChars: 100,
                question: () => ({
                  type: "choice",
                  instructions: "?",
                  criteria: { same: "a", different: null },
                }),
              },
              {
                protectToOwner: restrictToOwner,
                config: activeDecisionConfig({ vault }),
                provider: fake,
                resolveSecret: resolveNamedSecret,
              } as unknown as PairVerdictRunOptions,
            ),
        ],
        [
          "runDecisionModelEval",
          () =>
            runDecisionModelEval("rerank", {
              protectToOwner: restrictToOwner,
              recallInjectFilterOutcome: () => ({ abstain: false, keep: [] }),
              config: activeDecisionConfig({ vault }),
              provider: fake,
              resolveSecret: resolveNamedSecret,
            } as unknown as DecisionEvalRunOptions),
        ],
        [
          "openDecisionAsker",
          () =>
            openDecisionAsker({
              ...fullContext(configPath, vault),
              provider: fake,
              env: undefined,
            } as unknown as DecisionModelContext),
        ],
        [
          "resolveExtractPrefilterConfig",
          () =>
            resolveExtractPrefilterConfig(
              vault,
              configPath,
              restrictToOwner,
              processDirsEnv(),
              undefined as unknown as NodeJS.ProcessEnv,
              null,
              resolveNamedSecret,
              { decisionModelModeFor, resolveDecisionModelConfig },
            ),
        ],
        [
          "askVerdictConfig",
          () =>
            askVerdictConfig(
              PULSE_ASK_MODEL,
              configPath,
              vault,
              restrictToOwner,
              processDirsEnv(),
              undefined as unknown as NodeJS.ProcessEnv,
              resolveNamedSecret,
            ),
        ],
      ];
      for (const [name, run] of cases) {
        let raised: unknown;
        try {
          await run();
        } catch (err) {
          raised = err;
        }
        // Each entry point checks its own input first: the error names it
        // and the missing input, not a callee it would reach later.
        expect([
          name,
          raised instanceof TypeError,
          (raised as Error | undefined)?.message.startsWith(`${name} requires env`),
        ]).toEqual([name, true, true]);
      }
      expect(fake.requests).toHaveLength(0);
      expect(listDecisionModelCalls(vault)).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("advisory, search and rules paths resolve enforce from a stored threshold beside the configuration", async () => {
    const dir = tempDir("o2b-host-enforce-");
    const configPath = join(dir, "config.yaml");
    const vault = join(dir, "vault");
    const model = "untuned-model";
    writeFileSync(
      configPath,
      [
        'decision_model_enabled: "true"',
        'decision_model_provider: "compatible"',
        'decision_model_base_url: "http://127.0.0.1:9"',
        `decision_model_id: "${model}"`,
        `decision_model_env_key: "${KEY_VAR}"`,
        'decision_model_uses: "rerank:enforce,extract_prefilter:enforce"',
        'search_rerank_enabled: "true"',
        'search_rerank_kind: "decision-model"',
      ].join("\n") + "\n",
    );
    writeThresholdEntry(decisionThresholdsPath(configPath), model, "rerank", {
      values: { injection_flag_min: 0.5 },
      source: "set",
    });
    writeThresholdEntry(decisionThresholdsPath(configPath), model, "extract_prefilter", {
      values: { drop_below: 0.5 },
      source: "set",
    });
    resetThresholdsStoreCache();
    // The advisory and rules paths take the store path from their inputs
    // alone: the environment they receive names no configuration file, and
    // the process names its own until the search call below.
    const env = ENV;
    const savedConfig = process.env["OPEN_SECOND_BRAIN_CONFIG"];
    try {
      const advisory = advisoryDecisionConfig(
        vault,
        { ...fullAdvisory(configPath), env },
        configPath,
      );
      expect(advisory).not.toBeNull();
      expect(decisionModelModeFor(advisory, "rerank")).toBe("enforce");

      const rules = resolveExtractPrefilterConfig(
        vault,
        configPath,
        restrictToOwner,
        processDirsEnv(),
        env,
        decisionThresholdsPath(configPath),
        resolveNamedSecret,
        { decisionModelModeFor, resolveDecisionModelConfig },
      );
      expect(rules).not.toBeNull();
      expect(decisionModelModeFor(rules, "extract_prefilter")).toBe("enforce");

      // Search still reads the process environment (design, deferral 9).
      process.env["OPEN_SECOND_BRAIN_CONFIG"] = configPath;
      process.env[KEY_VAR] = FAKE_DECISION_KEY;
      const search = resolveSearchConfig({
        searchOperations,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        vault,
        configPath,
      });
      expect(search.rerank.decisionModel).toBeDefined();
      expect(decisionModelModeFor(search.rerank.decisionModel, "rerank")).toBe("enforce");
    } finally {
      if (savedConfig === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
      else process.env["OPEN_SECOND_BRAIN_CONFIG"] = savedConfig;
      delete process.env[KEY_VAR];
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a server response never reaches a call missing env", async () => {
    const dir = tempDir("o2b-host-server-");
    const configPath = join(dir, "config.yaml");
    const vault = join(dir, "vault");
    const server = await startFakeSystemOne();
    try {
      writeFileSync(
        configPath,
        [
          'decision_model_enabled: "true"',
          'decision_model_provider: "compatible"',
          `decision_model_base_url: "${server.url}"`,
          'decision_model_id: "fake-model-1"',
          `decision_model_env_key: "${KEY_VAR}"`,
          'decision_model_uses: "rerank:shadow"',
        ].join("\n") + "\n",
      );
      const cfg = resolveDecisionModelConfig(
        {
          ...fullResolveOptions(configPath),
          config: {
            decision_model_enabled: "true",
            decision_model_provider: "compatible",
            decision_model_base_url: server.url,
            decision_model_id: "fake-model-1",
            decision_model_env_key: KEY_VAR,
            decision_model_uses: "rerank:shadow",
          },
          env: ENV,
          vault,
        },
        configPath,
      );
      expect(cfg.status).toBe("active");
      // The run against the live server, with env left out: it throws by
      // name before the server sees a request or the vault a record.
      let raised: unknown;
      try {
        await runDecision(
          "rerank",
          () => ({ kind: "ok", state: { text: "state" }, candidateCount: 1, context: null }),
          () => ({ q: { type: "noul", instructions: "?" } }),
          {
            protectToOwner: restrictToOwner,
            config: cfg,
            resolveSecret: resolveNamedSecret,
          } as unknown as RunDecisionOptions<null>,
        );
      } catch (err) {
        raised = err;
      }
      expect(raised).toBeInstanceOf(TypeError);
      expect((raised as Error).message).toStartWith("runDecision requires env");
      expect(server.requests).toHaveLength(0);
      expect(listDecisionModelCalls(vault)).toHaveLength(0);
    } finally {
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
