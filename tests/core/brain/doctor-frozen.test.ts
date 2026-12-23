/**
 * The doctor names a frozen vault (who-wrote-what, Task C).
 *
 * A freeze is a standing condition rather than a fault, and it is the
 * condition that explains every other symptom an operator might chase:
 * writes that vanish, a pass that reports nothing, an agent that keeps
 * apologising. So it is a WARNING with an exact next command, never an
 * error and never silence.
 */

import { doctorRulePolicy as testRulePolicy } from "../../helpers/doctor-policy.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { DIAGNOSTIC_SIGNALS } from "../../../src/core/brain/policy/signals/registry.ts";
import { runDoctor } from "../../../src/core/brain/doctor/run.ts";
import {
  frozenVaultCheck,
  VAULT_FREEZE_UNEXAMINED_CODE,
  VAULT_FROZEN_CODE,
} from "../../../src/core/brain/doctor/frozen-check.ts";
import type { DoctorIssue } from "../../../src/core/brain/types.ts";
import { freezeVault, unfreezeVault } from "../../../src/core/brain/policy/freeze.ts";
import { frozenMarkerPath } from "../../../src/core/brain/freeze-marker.ts";
import { resetFreezeMarkerCache } from "../../../src/core/store/freeze-gate.ts";
import { resetVaultIdentityPins } from "../../../src/core/brain/vault-identity.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../helpers/diagnostic-host.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../helpers/platform.ts";

let tmp: string;
let vault: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-doctor-frozen-"));
  vault = join(tmp, "vault");
  for (const d of ["preferences", "retired", "inbox", "processed", "log"]) {
    mkdirSync(join(vault, "Brain", d), { recursive: true });
  }
  writeFileSync(join(vault, "Brain", "_brain.yaml"), "schema_version: 1\n");
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
});

describe("the frozen-vault check", () => {
  test("says nothing about a vault nobody froze", async () => {
    const report = await runDoctor(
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
    expect(report.warnings.filter((i) => i.code === VAULT_FROZEN_CODE)).toHaveLength(0);
  });

  test("warns while the marker stands, naming who froze it and why", async () => {
    freezeVault(vault, {
      agent: "@operator",
      deviceProvider: () => "test-device",
      reason: "migrating",
    });
    const report = await runDoctor(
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
    const found = report.warnings.filter((i) => i.code === VAULT_FROZEN_CODE);
    expect(found).toHaveLength(1);
    expect(found[0]!.severity).toBe("warning");
    expect(found[0]!.message).toContain("@operator");
    expect(found[0]!.message).toContain("migrating");
    expect(found[0]!.path).toBe(frozenMarkerPath(vault));
  });

  test("stops warning once the freeze is lifted", async () => {
    freezeVault(vault, {
      agent: "@operator",
      deviceProvider: () => "test-device",
      reason: "migrating",
    });
    unfreezeVault(vault, { agent: "@operator" });
    const report = await runDoctor(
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
    expect(report.warnings.filter((i) => i.code === VAULT_FROZEN_CODE)).toHaveLength(0);
  });

  test("warns about a marker nobody can parse, which freezes just the same", async () => {
    mkdirSync(join(vault, "Brain", ".state"), { recursive: true });
    writeFileSync(frozenMarkerPath(vault), "{ not json", "utf8");
    const report = await runDoctor(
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
    expect(report.warnings.filter((i) => i.code === VAULT_FROZEN_CODE)).toHaveLength(1);
  });

  /** The finding of the check alone: a folder it cannot enter stops other checks too. */
  function finding() {
    const issues: DoctorIssue[] = [];
    frozenVaultCheck.run({ vault } as never, { issues } as never);
    expect(issues).toHaveLength(1);
    return issues[0]!;
  }

  test.skipIf(CHMOD_CANNOT_DENY)("names the place it may not enter, to make readable", () => {
    const path = frozenMarkerPath(vault);
    mkdirSync(dirname(path), { recursive: true });
    chmodSync(dirname(path), 0o000);
    try {
      const { code, path: at, message } = finding();
      expect([code, at]).toEqual([VAULT_FREEZE_UNEXAMINED_CODE, path]);
      // The refusal of a write names the doctor: its next step is not to unfreeze.
      expect(DIAGNOSTIC_SIGNALS.has(code)).toBe(false);
      expect(message).toMatch(/cannot be examined .*EACCES.*readable/);
    } finally {
      chmodSync(dirname(path), 0o755);
    }
  });

  test.skipIf(IS_WINDOWS)("names unfreeze as the way out of a link loop", () => {
    const path = frozenMarkerPath(vault);
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(path, path);
    const { code, path: at, message } = finding();
    expect([code, at]).toEqual([VAULT_FROZEN_CODE, path]);
    expect(message).toContain("`o2b brain unfreeze` removes the link");
    expect(message).not.toContain("readable for this account");
  });
});

describe("the exit", () => {
  test("the finding carries the one command that lifts it", () => {
    const signal = DIAGNOSTIC_SIGNALS.get(VAULT_FROZEN_CODE);
    expect(signal).toBeDefined();
    expect(signal!.nextCommand).toBe("o2b brain unfreeze");
    // A freeze is an operator's decision; no repair pass may undo one.
    expect(signal!.autoRepairable).toBe(false);
  });
});
