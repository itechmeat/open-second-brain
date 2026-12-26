/**
 * D2 (t_29a63073): symlink-escape doctor lint.
 *
 * A symlink INSIDE Brain/ whose realpath resolves OUTSIDE the vault
 * root is an exfiltration/clobber hazard: a reader following it leaves
 * the vault. The doctor reports it as an error-severity `symlink-escape`
 * issue. It is a lint only - never auto-fixed. A symlink that stays
 * inside the vault is legitimate and must NOT flag, unless it leads into a
 * version control or key folder, where nothing is written: that is a warning.
 */

import { doctorRulePolicy as testRulePolicy } from "../../helpers/doctor-policy.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runDoctor } from "../../../src/core/brain/doctor/run.ts";
import { brainDirs } from "../../../src/core/brain/paths.ts";
import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { atomicWriteFileSync } from "../../../src/core/fs-atomic.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../helpers/diagnostic-host.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

let tmp: string;
let vault: string;
let outside: string;
let configPath: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-symlink-escape-"));
  vault = join(tmp, "vault");
  outside = join(tmp, "outside");
  mkdirSync(vault, { recursive: true });
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "secret.txt"), "exfiltrate me\n", "utf8");
  configPath = join(tmp, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\n`);
  bootstrapBrain(vault, { configPath });
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe("symlink-escape lint", () => {
  test("flags a Brain/ symlink whose realpath resolves outside the vault", () => {
    const link = join(brainDirs(vault).inbox, "escape");
    symlinkSync(outside, link);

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
    const escape = [...result.errors, ...result.warnings].find((i) => i.code === "symlink-escape");
    expect(escape).toBeDefined();
    expect(escape!.severity).toBe("error");
    expect(escape!.path).toBe("Brain/inbox/escape");
  });

  test("warns of a Brain/ symlink that leads into a key folder of the vault", () => {
    mkdirSync(join(vault, ".ssh"));
    // Folders of records and of this machine's own state: the run goes on past both.
    for (const name of ["keys", ".state"]) {
      const link = join(brainDirs(vault).brain, name);
      rmSync(link, { recursive: true, force: true });
      symlinkSync(join(vault, ".ssh"), link, "junction");
    }
    const result = runDoctor(
      vault,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath,
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      configPath,
    );
    const named = result.warnings.filter((i) => i.code === "symlink-escape");
    expect(named.map((i) => i.path).toSorted()).toEqual(["Brain/.state", "Brain/keys"]);
    expect(readdirSync(join(vault, ".ssh"))).toEqual([]);
  });

  test("says nothing of a link that itself lies in a version control folder", () => {
    const hooks = join(brainDirs(vault).brain, ".git", "hooks");
    mkdirSync(hooks, { recursive: true });
    mkdirSync(join(vault, ".git"));
    writeFileSync(join(vault, ".git", "pre-commit"), "");
    symlinkSync(join(vault, ".git", "pre-commit"), join(hooks, "pre-commit"));
    symlinkSync(outside, join(hooks, "outside"), "junction");
    const result = runDoctor(
      vault,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath,
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      configPath,
    );
    const named = [...result.errors, ...result.warnings].filter((i) => i.code === "symlink-escape");
    // One that leaves the vault is still an error.
    expect(named.map((i) => i.path)).toEqual(["Brain/.git/hooks/outside"]);
  });

  test("does NOT flag a Brain/ symlink that stays inside the vault", () => {
    // A link inside Brain/ pointing at another in-vault path is legitimate.
    const targetInside = join(brainDirs(vault).preferences);
    const link = join(brainDirs(vault).inbox, "internal");
    symlinkSync(targetInside, link);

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
    const escape = [...result.errors, ...result.warnings].find((i) => i.code === "symlink-escape");
    expect(escape).toBeUndefined();
  });

  test("a clean vault with no symlinks reports no symlink-escape", () => {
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
    const escape = [...result.errors, ...result.warnings].find((i) => i.code === "symlink-escape");
    expect(escape).toBeUndefined();
  });
});
