/**
 * The capabilities of the policy door that claims and later modules take
 * from their caller, for tests: taken once from the groups of one policy
 * handle, which stays open for the test process.
 */

import { openPolicy } from "../../src/core/brain/policy/index.ts";
import type { BridgeAcceptPort } from "../../src/core/brain/link-graph/bridge-discovery.ts";
import type { LinkGraphSettingsPort } from "../../src/core/brain/link-graph/moc-audit.ts";

const policy = openPolicy({ vault: null, configPath: "unused" });
const binding = await policy.binding();
const settings = await policy.settings();
const scope = await policy.scope();
const protection = await policy.protection();

/** The caller-named write check of the policy door (`governCallerNamedWritePath`). */
export const governWritePath = binding.governCallerNamedWritePath;

/** The settings read of the policy door (`loadBrainConfig`). */
export const loadBrainConfig = settings.loadBrainConfig;

/** The shared settings batch write of the policy door (`writeSharedSettingEntries`). */
export const writeSharedSettingEntries = settings.writeSharedSettingEntries;

/** The safe notes block read of the policy door (`loadNotesConfigSafe`). */
export const loadNotesConfigSafe = settings.loadNotesConfigSafe;

/** The health block defaults of the policy door (`BRAIN_HEALTH_DEFAULTS`). */
export const BRAIN_HEALTH_DEFAULTS = settings.BRAIN_HEALTH_DEFAULTS;

/** The settings failure class of the policy door (`BrainConfigError`). */
export const BrainConfigError = settings.BrainConfigError;

/** The review lanes of the policy door (`REVIEW_LANE`). */
export const REVIEW_LANE = settings.REVIEW_LANE;

/** The link graph block resolution of the policy door (`resolveLinkGraph`). */
export const resolveLinkGraph = settings.resolveLinkGraph;

/** The link graph block defaults of the policy door (`BRAIN_LINK_GRAPH_DEFAULTS`). */
export const BRAIN_LINK_GRAPH_DEFAULTS = settings.BRAIN_LINK_GRAPH_DEFAULTS;

/** The scope match of the policy door (`matchScope`). */
export const matchScope = scope.matchScope;

/** The scope descent check of the policy door (`mayDescend`). */
export const mayDescend = scope.mayDescend;

/** The path prefix cover check of the policy door (`pathCovers`). */
export const pathCovers = scope.pathCovers;

/** The write binding check of the policy door (`checkWriteBinding`). */
export const checkWriteBinding = binding.checkWriteBinding;

/** The governed path refusal of the policy door (`GovernedPathWriteRefusedError`). */
export const GovernedPathWriteRefusedError = binding.GovernedPathWriteRefusedError;

/** The context snippet guard of the policy door (`guardBrainContextSnippet`). */
export const guardBrainContextSnippet = protection.guardBrainContextSnippet;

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

/** The settings members the link graph hub thresholds read (`LinkGraphSettingsPort`). */
export const linkGraphSettings: LinkGraphSettingsPort = Object.freeze({
  loadBrainConfig: settings.loadBrainConfig,
  resolveLinkGraph: settings.resolveLinkGraph,
  BRAIN_LINK_GRAPH_DEFAULTS: settings.BRAIN_LINK_GRAPH_DEFAULTS,
  DEFAULT_BRAIN_CONFIG: settings.DEFAULT_BRAIN_CONFIG,
});

/**
 * What a bridge accept takes from its caller, composed the way the accept
 * handlers compose it: the scope members of a policy handle opened for the
 * vault and the claims operations. Take one per accept: the handle's run
 * memo keeps the settings it read.
 */
export async function bridgeAcceptContext(
  vault: string,
  configPath: string,
): Promise<BridgeAcceptPort> {
  const claims = await (
    await import("../../src/core/claims/index.ts")
  )
    .openClaims()
    .groups("entityScope", "schemaPack");
  const vaultScope = await openPolicy({ vault, configPath }).scope();
  return {
    matchScope: vaultScope.matchScope,
    resolveScopeRules: () => vaultScope.resolveVaultScope().rules,
    linkConstraintAllows: claims.linkConstraintAllows,
    vaultPageInStatusScope: claims.vaultPageInStatusScope,
    ENTITY_STATUS_SCOPE: claims.ENTITY_STATUS_SCOPE,
  };
}
