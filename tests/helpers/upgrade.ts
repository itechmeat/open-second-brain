/**
 * The managed-file upgrade with the read of the settings its callers hand it,
 * from the policy door as every entry takes it.
 */

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import * as selfHeal from "../../src/core/maintenance/self-heal-upgrade.ts";
import * as upgrade from "../../src/core/maintenance/upgrade.ts";

const { loadBrainConfig } = await openPolicy({ vault: null, configPath: "unused" }).settingReads();
const reads: upgrade.UpgradeReads = { loadBrainConfig };

export const planUpgrade = (vault: string, configPath?: string): upgrade.UpgradePlan =>
  upgrade.planUpgrade(vault, configPath, reads);

export const applyUpgrade = (
  vault: string,
  options: upgrade.ApplyUpgradeOptions,
): upgrade.UpgradeApplyResult => upgrade.applyUpgrade(vault, { ...reads, ...options });

export const runSelfHealUpgrade = (
  vault: string,
  options: Omit<selfHeal.RunSelfHealUpgradeOptions, "loadBrainConfig"> = {},
): selfHeal.SelfHealUpgradeRun => selfHeal.runSelfHealUpgrade(vault, { ...reads, ...options });
