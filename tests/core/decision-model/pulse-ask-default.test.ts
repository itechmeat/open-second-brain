import { decisionThresholdsPathFor } from "../../../src/core/decision-model/config.ts";
import { resolveNamedSecret } from "../../../src/core/brain/secrets/index.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The default mode of the `pulse_ask` use (the pulse ask rule, the
 * end-of-turn ask check's decision model): on where a decision model is
 * already enabled, off whenever the operator names the use, and never
 * turning a model on by itself.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  decisionModelModeFor,
  resolveDecisionModelConfig,
} from "../../../src/core/decision-model/config.ts";
import { DECISION_MODEL_USES } from "../../../src/core/decision-model/contract.ts";
import * as thresholds from "../../../src/core/decision-model/thresholds.ts";
import { askVerdictConfig, runAskVerdict } from "../../../src/core/pulse/ask-verdict.ts";
import { PULSE_ASK_MODEL } from "../../helpers/pulse-ask-model.ts";
import { FAKE_DECISION_KEY } from "../../helpers/fake-credentials.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";

const KEY_VAR = "O2B_TEST_PULSE_ASK_DEFAULT_KEY";
const WITH_KEY = { [KEY_VAR]: FAKE_DECISION_KEY } as NodeJS.ProcessEnv;

/** An enabled hosted model whose key is present, with `uses` as given. */
const enabled = (uses?: string): Record<string, string> => ({
  decision_model_enabled: "true",
  decision_model_provider: "typesafe",
  decision_model_env_key: KEY_VAR,
  ...(uses === undefined ? {} : { decision_model_uses: uses }),
});

const mode = (config: Record<string, string>, env: NodeJS.ProcessEnv = WITH_KEY): string =>
  decisionModelModeFor(
    resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env,
        config,
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(process.env, defaultConfigPath()),
      },
      defaultConfigPath(),
    ),
    "pulse_ask",
  );

describe("the default mode of pulse_ask", () => {
  test("where a decision model is enabled and the setting leaves the use out, it is enforce", () => {
    expect(mode(enabled())).toBe("enforce");
    expect(mode(enabled("rerank:shadow"))).toBe("enforce");
  });

  test("it never enables a model by itself", () => {
    // No model enabled, no key: the config is what it is.
    expect(mode(enabled(), {})).toBe("off");
    expect(mode({ ...enabled(), decision_model_enabled: "false" })).toBe("off");
    // And it is no reason for the config to be invalid or to send anything
    // when the model is off.
    const cfg = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: {},
        config: enabled(),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor({}, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(cfg.status).toBe("no_key");
    expect(cfg.errors).toEqual([]);
  });

  test("a mode the operator names is the mode", () => {
    expect(mode(enabled("pulse_ask:off"))).toBe("off");
    expect(mode(enabled("pulse_ask:shadow"))).toBe("shadow");
    expect(mode(enabled("pulse_ask:enforce"))).toBe("enforce");
  });

  test("the default leaves every other use off, and a check names the default as it runs", () => {
    const cfg = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: WITH_KEY,
        config: enabled("rerank:shadow"),
        vault: null,

        resolveSecret: resolveNamedSecret,
        thresholdsPath: decisionThresholdsPathFor(WITH_KEY, defaultConfigPath()),
      },
      defaultConfigPath(),
    );
    expect(cfg.status).toBe("active");
    expect(cfg.configuredUses["pulse_ask"]).toBe("enforce");
    expect(cfg.configuredUses["rerank"]).toBe("shadow");
    for (const use of DECISION_MODEL_USES)
      expect(`${use}: ${decisionModelModeFor(cfg, use)}`).toBe(
        `${use}: ${use === "pulse_ask" ? "enforce" : use === "rerank" ? "shadow" : "off"}`,
      );
  });

  test("an uncalibrated provider gets the default only when it is allowed to enforce", () => {
    const uncalibrated = {
      decision_model_enabled: "true",
      decision_model_provider: "llm-emulation",
      decision_model_base_url: "http://127.0.0.1:9/v1",
      decision_model_id: "fake-chat-1",
      decision_model_env_key: KEY_VAR,
    };
    expect(mode(uncalibrated)).toBe("off");
    expect(mode({ ...uncalibrated, decision_model_allow_uncalibrated: "true" })).toBe("enforce");
  });

  test("its enforce is not held to shadow for want of tuned thresholds", () => {
    // `laya` names no threshold profile: every other use is held to shadow.
    const cfg = resolveDecisionModelConfig(
      {
        protectToOwner: restrictToOwner,
        markSource: processDirsEnv(),
        env: WITH_KEY,
        config: { ...enabled("pulse_ask:enforce,rerank:enforce"), decision_model_provider: "laya" },
        vault: null,
        // No tuning state of the machine running the test: no thresholds
        // file and no measured mark, so `rerank` is untuned here everywhere.
        thresholdsPath: null,
        measuredTunedMark: null,

        resolveSecret: resolveNamedSecret,
      },
      defaultConfigPath(),
    );
    expect(cfg.status).toBe("active");
    expect(cfg.shadowOnlyUses).toEqual(["rerank"]);
    expect(decisionModelModeFor(cfg, "pulse_ask")).toBe("enforce");
  });
});

describe("the cost of the default", () => {
  test("an install whose only enforce is the default of pulse_ask reads no thresholds store", () => {
    const read = spyOn(thresholds, "readThresholdsStore");
    try {
      const cfg = resolveDecisionModelConfig(
        {
          protectToOwner: restrictToOwner,
          markSource: processDirsEnv(),
          env: WITH_KEY,
          config: enabled(),
          vault: null,

          resolveSecret: resolveNamedSecret,
          thresholdsPath: decisionThresholdsPathFor(WITH_KEY, defaultConfigPath()),
        },
        defaultConfigPath(),
      );
      expect(decisionModelModeFor(cfg, "pulse_ask")).toBe("enforce");
      expect(read).not.toHaveBeenCalled();
      // A use the operator sets to enforce still reads it.
      resolveDecisionModelConfig(
        {
          protectToOwner: restrictToOwner,
          markSource: processDirsEnv(),
          env: WITH_KEY,
          config: enabled("rerank:enforce"),
          vault: null,

          resolveSecret: resolveNamedSecret,
          thresholdsPath: decisionThresholdsPathFor(WITH_KEY, defaultConfigPath()),
        },
        defaultConfigPath(),
      );
      expect(read).toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
  });
});

describe("the thresholds store the use reads", () => {
  test("an explicit config reads the store beside it, not the default one", () => {
    const dir = mkdtempSync(join(tmpdir(), "o2b-ask-thresholds-path-"));
    try {
      const config = join(dir, "machine-config.yaml");
      writeFileSync(
        config,
        `decision_model_enabled: "true"\ndecision_model_provider: "typesafe"\ndecision_model_env_key: ${KEY_VAR}\n`,
      );
      const cfg = askVerdictConfig(
        PULSE_ASK_MODEL,
        config,
        null,
        restrictToOwner,
        processDirsEnv(),
        WITH_KEY,
        resolveNamedSecret,
      );
      expect(cfg?.thresholdsPath).toBe(thresholds.decisionThresholdsPath(config));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a key reference whose custody read fails leaves the use off instead of throwing", () => {
    const dir = mkdtempSync(join(tmpdir(), "o2b-ask-custody-failure-"));
    try {
      const config = join(dir, "machine-config.yaml");
      writeFileSync(
        config,
        `decision_model_enabled: "true"\ndecision_model_provider: "typesafe"\ndecision_model_env_key: ${KEY_VAR}\n`,
      );
      const failingRead = (): string => {
        throw new Error("custody read failed");
      };
      const cfg = askVerdictConfig(
        PULSE_ASK_MODEL,
        config,
        join(dir, "vault"),
        restrictToOwner,
        processDirsEnv(),
        { [KEY_VAR]: "$secret:decision-key" },
        failingRead,
      );
      expect(cfg).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an operation the caller left out is refused by name, before anything is read", async () => {
    const reads: string[] = [];
    const discoverConfig = (path: string): never => {
      reads.push(path);
      throw new Error("read");
    };
    for (const member of ["resolveDecisionModelConfig", "decisionThresholdsPath"] as const) {
      expect(() =>
        askVerdictConfig(
          { ...PULSE_ASK_MODEL, discoverConfig, [member]: undefined } as never,
          "unused",
          null,
          restrictToOwner,
          processDirsEnv(),
          {},
          resolveNamedSecret,
        ),
      ).toThrow(`askVerdictConfig requires ${member} from the caller`);
    }
    expect(reads).toEqual([]);
    for (const member of ["runDecision", "appliedThreshold", "PULSE_ASK_LIMITS"] as const) {
      await expect(
        runAskVerdict({ ...PULSE_ASK_MODEL, [member]: undefined } as never, null, {} as never),
      ).rejects.toThrow(`runAskVerdict requires ${member} from the caller`);
    }
  });

  // A FIFO at the store's place would hold a synchronous read, and the
  // hook's budget timer with it: the read runs in a child, killed if it waits.
  test.skipIf(process.platform === "win32" || Bun.which("mkfifo") === null)(
    "a FIFO at the store's place is not read: the built-in thresholds apply",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "o2b-ask-thresholds-fifo-"));
      try {
        mkdirSync(dir, { recursive: true });
        const fifo = join(dir, "decision-thresholds.json");
        expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
        const module = resolve(import.meta.dir, "../../../src/core/decision-model/thresholds.ts");
        const child = spawnSync(
          process.execPath,
          [
            "-e",
            `const t = await import(${JSON.stringify(module)}); ` +
              `console.log(JSON.stringify(t.readThresholdsStore(${JSON.stringify(fifo)})));`,
          ],
          { encoding: "utf8", timeout: 15_000 },
        );
        expect(child.signal).toBeNull();
        expect(JSON.parse(child.stdout)).toEqual({ version: 1, models: {}, vaults: {} });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    20_000,
  );
});
