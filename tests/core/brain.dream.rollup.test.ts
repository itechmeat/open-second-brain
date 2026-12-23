import { defaultConfigPath, readDeviceId } from "../../src/core/config.ts";
/**
 * Count-triggered fact rollup ladder in the dream synthesize phase
 * (S3, t_c5263e27): below threshold the dream output stays byte-identical
 * (no ledger, no rollup in the report or log); at threshold one rollup
 * envelope fires, the counter reset lands in the report, and a rerun does
 * not re-fire.
 */

import { testRulePolicy } from "../helpers/rule-policy.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { dream } from "../helpers/dream.ts";
import { writePreference } from "../../src/core/rules/preference.ts";
import { writeSignal } from "../../src/core/rules/signal.ts";
import { bootstrapBrain } from "../../src/core/install/init.ts";
import { brainConfigPath } from "../../src/core/brain/paths.ts";
import { rollupLedgerPath } from "../../src/core/state/machine-state-paths.ts";
import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import { useUnshardedLegacyLog } from "../helpers/device-id.ts";

// The legacy day log and ledgers are read under their un-sharded names.
useUnshardedLegacyLog();

let vault: string;
let configHome: string;
let configPath: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-rollup-vault-"));
  configHome = mkdtempSync(join(tmpdir(), "o2b-rollup-cfg-"));
  configPath = join(configHome, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\n`);
  bootstrapBrain(vault, { configPath });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  rmSync(configHome, { recursive: true, force: true });
});

function seedPref(slug: string): void {
  writePreference(
    vault,
    {
      slug,
      topic: slug,
      principle: `Rule ${slug}`,
      created_at: "2026-04-01T00:00:00Z",
      unconfirmed_until: "2026-04-15T00:00:00Z",
      status: "confirmed",
      evidenced_by: [],
      confirmed_at: "2026-04-05T00:00:00Z",
      applied_count: 3,
      violated_count: 0,
      last_evidence_at: "2026-05-10T00:00:00Z",
      confidence: "medium",
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
}

function setRollupThreshold(fact: number): void {
  // Append a rollup block to the vault's _brain.yaml so loadBrainConfig
  // picks up the override.
  const path = brainConfigPath(vault);
  const base = readFileSync(path, "utf8");
  atomicWriteFileSync(path, `${base}\nrollup:\n  fact_threshold: ${fact}\n`);
}

test("below threshold the dream output carries no rollup and writes no ledger", () => {
  // A couple of facts, far below the default threshold.
  seedPref("alpha");
  seedPref("beta");
  // A signal cluster to force an ordinary changed run.
  for (const n of ["s1", "s2", "s3"]) {
    writeSignal(
      vault,
      {
        topic: "capture-style",
        signal: "positive",
        agent: "claude",
        principle: "Prefer terse capture",
        created_at: "2026-05-14T10:00:00Z",
        date: "2026-05-14",
        slug: n,
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
  }
  const res = dream(vault, {
    platformDirsEnv: processDirsEnv(),
    now: new Date("2026-05-14T20:00:00Z"),
    configPath: defaultConfigPath(),
  });
  expect(res.changed).toBe(true);
  expect(res.rollups).toHaveLength(0);
  expect(existsSync(rollupLedgerPath(vault))).toBe(false);
  // The dream summary event carries no rollups key.
  const log = readFileSync(join(vault, "Brain", "log", "2026-05-14.md"), "utf8");
  expect(log).not.toContain("rollups");
});

test("a no-op run stays a no-op with the ladder wired in", () => {
  const res = dream(vault, {
    platformDirsEnv: processDirsEnv(),
    now: new Date("2026-05-14T20:00:00Z"),
    configPath: defaultConfigPath(),
  });
  expect(res.changed).toBe(false);
  expect(res.rollups).toHaveLength(0);
  expect(existsSync(rollupLedgerPath(vault))).toBe(false);
});

test("a colliding-second rerun rebuilds the rollup so target_path matches the corrected run id", () => {
  setRollupThreshold(2);
  seedPref("alpha");
  seedPref("beta");
  const now = new Date("2026-05-14T20:00:00Z");
  const first = dream(vault, {
    platformDirsEnv: processDirsEnv(),
    now,
    configPath: defaultConfigPath(),
  });
  expect(first.rollups).toHaveLength(1);
  expect(first.rollups[0]!.envelope.target_path).toContain(first.run_id);

  // Two more facts push the fact rung over threshold again, and the SECOND run
  // uses the identical `now`, so its run id collides and is corrected.
  seedPref("gamma");
  seedPref("delta");
  const second = dream(vault, {
    platformDirsEnv: processDirsEnv(),
    now,
    configPath: defaultConfigPath(),
  });

  expect(second.run_id).toBe(`${first.run_id}-2`);
  expect(second.rollups).toHaveLength(1);
  // The envelope target_path must embed the corrected run id, not the
  // pre-collision one it was first built with.
  expect(second.rollups[0]!.envelope.target_path).toContain(second.run_id);
  expect(second.rollups[0]!.envelope.target_path).toBe(
    `Brain/rollups/rollup-rollup-${second.run_id}.md`,
  );
});

test("reaching the threshold fires one rollup envelope and records the reset", () => {
  setRollupThreshold(2);
  seedPref("alpha");
  seedPref("beta");
  const res = dream(vault, {
    platformDirsEnv: processDirsEnv(),
    now: new Date("2026-05-14T20:00:00Z"),
    configPath: defaultConfigPath(),
  });
  expect(res.changed).toBe(true);
  expect(res.rollups).toHaveLength(1);
  const entry = res.rollups[0]!;
  expect(entry.tier).toBe("fact");
  expect(entry.produces).toBe("rollup");
  expect(entry.toCount).toBe(2);
  expect(entry.envelope.status).toBe("needs-llm-step");
  // Counter ledger persisted and the reset recorded in the log.
  expect(existsSync(rollupLedgerPath(vault))).toBe(true);
  const log = readFileSync(join(vault, "Brain", "log", "2026-05-14.md"), "utf8");
  expect(log).toContain("rollups");

  // Rerun: the counter is consumed, so the rollup does not re-fire.
  const again = dream(vault, {
    platformDirsEnv: processDirsEnv(),
    now: new Date("2026-05-15T20:00:00Z"),
    configPath: defaultConfigPath(),
  });
  expect(again.rollups).toHaveLength(0);
});
