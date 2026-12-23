/**
 * Unit J - the doctor must not report a `Brain`-less root as clean.
 *
 * The diagnostic that should catch a mis-resolved vault actively masked
 * it: an absent `Brain/` returned `{errors: [], trust_verdict: "clean"}`,
 * so the one command an operator runs to check the store said the wrong
 * root was fine.
 */

import { doctorRulePolicy as testRulePolicy } from "../../helpers/doctor-policy.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runDoctor } from "../../../src/core/brain/doctor/run.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../../src/core/serving/diagnostic-host.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-doctor-brain-root-"));
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

describe("runDoctor on a root with no Brain layer", () => {
  test("names the condition instead of reporting clean", () => {
    const result = runDoctor(
      vault,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(result.trust_verdict).not.toBe("clean");
    expect(result.warnings.map((w) => w.code)).toContain("brain-root-absent");
    const warning = result.warnings.find((w) => w.code === "brain-root-absent")!;
    expect(warning.path).toBe(join(vault, "Brain"));
    expect(result.uncertain?.map((u) => u.code)).toContain("brain-root-absent");
  });

  test("still never throws", () => {
    expect(() =>
      runDoctor(
        vault,
        {
          searchOperations,
          policy: testRulePolicy,
          protectToOwner: restrictToOwner,
          platformDirsEnv: processDirsEnv(),
          readIndexStamp: attestationIndexStamp,
          host: diagnosticHost,
          configPath: defaultConfigPath(),
          env: process.env,
          readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        },
        defaultConfigPath(),
      ),
    ).not.toThrow();
  });

  test("a root that does have a Brain layer is unaffected", () => {
    mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
    mkdirSync(join(vault, "Brain", "inbox"), { recursive: true });
    mkdirSync(join(vault, "Brain", "retired"), { recursive: true });
    const result = runDoctor(
      vault,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(result.warnings.map((w) => w.code)).not.toContain("brain-root-absent");
  });
});
