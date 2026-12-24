/**
 * What maintenance promises about the vault it keeps current, through its
 * door. The remaining promises are held elsewhere and are not repeated here:
 *
 * - bringing a vault current never throws for a step that fails and does not
 *   wait for one: `tests/core/maintenance/ensure-current.test.ts` and
 *   `tests/core/maintenance/ensure-current-auto-migrate.test.ts`;
 * - at most one upgrade worker runs for a vault, a repeated failure doubles
 *   the cooldown, and an explicit upgrade clears it:
 *   `tests/core/maintenance/self-heal-upgrade.test.ts`;
 * - an explicit upgrade stops at a frozen vault before its snapshot:
 *   `tests/core/install/write-guards.test.ts`;
 * - an operation left out is refused by name:
 *   `tests/contract/host-missing-operation.test.ts`.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { brainConfigPath } from "../../src/core/brain/paths.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { openMaintenance } from "../../src/core/maintenance/index.ts";
import {
  holdMigrationGate,
  MigrationInProgressError,
  releaseMigrationGate,
} from "../../src/core/migration-gate.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { markerOperation, migrationSite } from "../helpers/store-migration-site.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";

const maintenance = openMaintenance();
const { applyUpgrade, BrainUpgradeError, planUpgrade } = await maintenance.upgrade();
const { bootstrapBrain } = await openInstall().brain();
const state = await maintenance.upgradeState();
const { loadBrainConfig } = await openPolicy({ vault: null, configPath: "unused" }).settingReads();
const reads = { loadBrainConfig, ...(await openInstall().configTemplate()) };

let env: StoreEnv;

beforeEach(() => {
  env = makeStoreEnv("o2b-maintenance-promise-");
});

afterEach(() => env.cleanup());

const upgrade = () => applyUpgrade(env.vault, { configPath: env.configPath, ...reads });

test("an upgrade keeps every line of the user's settings, comments included, in its order", () => {
  const own = [
    "# my own notes on this vault",
    "schema_version: 1",
    "",
    "snapshots:",
    "  # keep more than the default",
    "  retention_count: 77",
    "",
    "dream:",
    "  candidate_threshold: 5 # tuned by hand",
    "",
  ];
  writeFileSync(brainConfigPath(env.vault), own.join("\n"));
  expect(upgrade().files_updated).toContain("Brain/_brain.yaml");
  const after = readFileSync(brainConfigPath(env.vault), "utf8").split("\n");
  let from = 0;
  for (const line of own.filter((text) => text !== "")) {
    const at = after.indexOf(line, from);
    expect([line, at >= from]).toEqual([line, true]);
    from = at + 1;
  }
  // Something was added, so the lines were kept through a real merge.
  expect(after.length).toBeGreaterThan(own.length);
  expect(planUpgrade(env.vault, env.configPath, reads).pending).toBe(0);
});

test("an upgrade writes nothing over settings that do not parse", () => {
  writeFileSync(brainConfigPath(env.vault), "schema_version: [1\n");
  const before = treeSnapshot(env.vault);
  // The plan refuses it itself, before the snapshot of the write reads the settings again.
  expect(planUpgrade(env.vault, env.configPath, reads).errors).toBe(1);
  expect(upgrade).toThrow(BrainUpgradeError);
  expect(treeSnapshot(env.vault)).toEqual(before);
});

test("an upgrade writes nothing while a migration holds the vault", () => {
  writeFileSync(brainConfigPath(env.vault), "schema_version: 1\n");
  holdMigrationGate(env.vault, "run");
  try {
    const before = treeSnapshot(env.vault);
    expect(upgrade).toThrow(MigrationInProgressError);
    expect(treeSnapshot(env.vault)).toEqual(before);
  } finally {
    releaseMigrationGate(env.vault, "run");
  }
});

test("a failure recorded for one vault holds nothing off in another", () => {
  const other = join(env.parent, "other");
  mkdirSync(other);
  bootstrapBrain(other, { configPath: env.configPath, ...markerOperation(env.configPath) });
  const failureOf = (vault: string) => state.readSelfHealUpgradeFailure(vault, migrationSite());
  const now = new Date("2026-09-28T10:00:00.000Z");
  state.recordSelfHealUpgradeFailure(env.vault, "no space", ["Brain/_BRAIN.md"], now);
  const failure = failureOf(env.vault);
  expect(failure?.error).toBe("no space");
  expect(failureOf(other)).toBeNull();
  state.recordSelfHealUpgradeFailure(other, "no access", [], now);
  expect(failureOf(other)?.consecutiveFailures).toBe(1);
  state.clearSelfHealUpgradeFailure(other);
  expect(failureOf(env.vault)).toEqual(failure);
});
