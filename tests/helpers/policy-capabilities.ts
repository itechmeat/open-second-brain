/**
 * The capabilities of the policy door that claims takes from its caller,
 * for tests: taken once from the binding and settings groups of one policy
 * handle, which stays open for the test process.
 */

import { openPolicy } from "../../src/core/brain/policy/index.ts";

const policy = openPolicy({ vault: null, configPath: "unused" });
const binding = await policy.binding();
const settings = await policy.settings();

/** The caller-named write check of the policy door (`governCallerNamedWritePath`). */
export const governWritePath = binding.governCallerNamedWritePath;

/** The settings read of the policy door (`loadBrainConfig`). */
export const loadBrainConfig = settings.loadBrainConfig;

/** The shared settings batch write of the policy door (`writeSharedSettingEntries`). */
export const writeSharedSettingEntries = settings.writeSharedSettingEntries;

/**
 * The ambient guardrails of a vault as the router takes them, read through
 * the policy door the way the session capture and the import read them.
 */
export function ambientGuardrails(
  vault: string,
  configPath: string,
): { readonly ambientWriteback: boolean; readonly ambientTtlDays: number } {
  const g = settings.loadGuardrailsConfigSafe(vault, configPath);
  return { ambientWriteback: g.ambient_writeback, ambientTtlDays: g.ambient_ttl_days };
}

/**
 * The unconfirmed window of a vault as a derived fact takes it: the
 * configured days, or the default when the settings cannot be read.
 */
export function unconfirmedWindowDays(vault: string, configPath: string): number {
  try {
    return settings.loadBrainConfig(vault, configPath).dream.unconfirmed_window_days;
  } catch {
    return settings.DEFAULT_BRAIN_CONFIG.dream.unconfirmed_window_days;
  }
}
