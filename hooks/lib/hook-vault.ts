/**
 * Vault resolution for the hooks (design D14 item 1, task 2.10).
 *
 * The vault is optional: a machine whose brain is the store runs with no
 * vault at all. Every hook resolves it here, once, and gets `null` both
 * when none is configured and when the machine config cannot be read, so
 * a hook never fails a host turn over vault resolution.
 *
 * A hook whose work needs vault pages returns quietly on `null`, exactly
 * as before, and its output does not change. A hook that audits without a
 * vault uses the store's device-local hook audit (`deviceHookAuditDir` in
 * `hooks/lib/device-audit-dir.ts`, as `view-render` does).
 *
 * {@link resolveHookVault} needs only the config reader. With no vault,
 * {@link resolveHookTarget} also asks whether this machine has a brain
 * store, the one extra read a store-side hook needs before its own work.
 */

import { discoverConfig, resolveVault } from "../../src/core/config.ts";
import { noVaultRoot } from "../../src/core/runtime/platform-dirs.ts";
import { configuredStore } from "../../src/core/store/read/store-entities.ts";
import { inspectStore } from "../../src/core/store/store-inspect.ts";
import { resolveConfiguredStoreRoot } from "../../src/core/store/store-paths.ts";
import type { AnswerQuoteCheckReads } from "../../src/core/runtime/index.ts";
import type { UnreachableVault } from "../../src/core/store/store-only.ts";
import type { ConfigDiscovery } from "../../src/core/types.ts";
import { lookAtDirectory } from "../../src/core/fs/index.ts";
import type {
  PackStampReads,
  ReindexStartInput,
  SearchConfigOperations,
} from "../../src/core/search/index.ts";

type StoreOnlyModule = typeof import("../../src/core/store/store-only.ts");

/**
 * The configured vault, or `null` when there is none, it cannot be
 * resolved, or this machine switched to the brain store and the vault
 * folder is gone or cannot be examined (`servedVault`): such a hook
 * serves the brain from the store, as with no vault.
 */
export function resolveHookVault(): string | null {
  return configuredHookVault().vault;
}

/**
 * The machine config, read once: the vault is resolved from it and the
 * dream day check reads it (`null` when it cannot be read; the vault is
 * then resolved as before, without it).
 */
function loadHookConfig(configPath?: string): ConfigDiscovery | null {
  try {
    return discoverConfig(configPath);
  } catch {
    return null;
  }
}

function configuredHookVault(): ServedHookVault {
  let config: ConfigDiscovery | null = null;
  let failure: ServedHookVault["failure"];
  try {
    config = discoverConfig();
  } catch (error) {
    failure = { error };
  }
  let vault: string | null;
  try {
    vault = config === null ? resolveVault() : resolveVault(config.path, { discovery: config });
  } catch (error) {
    return { vault: null, unreachable: null, config, failure: failure ?? { error } };
  }
  return { ...servedHookVault(vault), config, ...(failure === undefined ? {} : { failure }) };
}

/** How the resolved `vault` is served: its folder may be gone, or not to be examined. */
function servedHookVault(
  vault: string | null,
): Pick<ServedHookVault, "vault" | "unreachable" | "missing"> {
  if (vault === null || vault.trim() === "") return { vault: null, unreachable: null };
  // The common case costs one look and loads nothing more: a hook runs on
  // every tool call, and the store-only module pulls in the lock modules.
  if (lookAtDirectory(vault) === "present") return { vault, unreachable: null };
  try {
    const storeOnly = require("../../src/core/store/store-only.ts") as StoreOnlyModule;
    const served = storeOnly.servedVault(vault);
    const missing = storeOnly.configuredVaultMissing(vault);
    return {
      vault: served.vault,
      unreachable: served.unreachable,
      ...(missing !== null ? { missing: { vault: missing.vault, notice: missing.notice } } : {}),
    };
  } catch {
    return { vault, unreachable: null };
  }
}

/** What the hook learned about the vault: where it is, and what is wrong with it. */
interface ServedHookVault {
  readonly vault: string | null;
  readonly unreachable: UnreachableVault | null;
  /** The machine config the vault was resolved from (`null`: unreadable). */
  readonly config: ConfigDiscovery | null;
  /** Why the machine config could not be read, or the vault not be resolved. */
  readonly failure?: { readonly error: unknown };
  /** The configured vault's folder is not there, on a machine that has not switched. */
  readonly missing?: { readonly vault: string; readonly notice: string };
}

/** Where a hook does its work: a vault, or the brain store with none. */
export interface HookTarget {
  /**
   * The vault, or with none the no-vault stand-in path (`noVaultRoot`):
   * every store-only branch runs on it and no file is created under it.
   */
  readonly vault: string;
  /** Whether a vault is configured: the vault part of a hook runs only then. */
  readonly hasVault: boolean;
  /** Set when a switched machine's vault cannot be reached: what a hook could not read, and why. */
  readonly unreachable?: UnreachableVault;
  /**
   * Set when the configured vault's folder is not there, on a machine that
   * has NOT switched: the brain is not a fresh installation, and the hook
   * says so in its runtime notices.
   */
  readonly missing?: { readonly vault: string; readonly notice: string };
  /** The machine config the target was resolved from (`null`: unreadable). */
  readonly config: ConfigDiscovery | null;
}

/**
 * The hook's target (design D14, task 2.10): the configured vault; with no
 * vault the brain store, when this machine has one, so the hook does the
 * store-side part of its job and skips the vault part; `null` when there is
 * neither, and the hook returns quietly. A switched machine whose vault
 * cannot be reached is served from the store, and the target names why.
 */
export function resolveHookTarget(): HookTarget | null {
  return targetOf(configuredHookVault(), () => configuredStore() !== null);
}

/** The target `served` comes to on a machine that has a store when `holdsStore` says so. */
function targetOf(served: ServedHookVault, holdsStore: () => boolean): HookTarget | null {
  const { vault, unreachable, missing, config } = served;
  if (vault !== null) {
    return { vault, hasVault: true, config, ...(missing !== undefined ? { missing } : {}) };
  }
  if (!holdsStore()) return null;
  return {
    vault: noVaultRoot(),
    hasVault: false,
    config,
    ...(unreachable !== null ? { unreachable } : {}),
  };
}

/**
 * {@link resolveHookTarget} for an event that can wait: `null` only on a
 * machine with neither a vault nor a store. Throws the reason when that
 * cannot be told: the machine config or the store cannot be read, the vault
 * cannot be resolved, or it is out of reach and no store stands in for it.
 */
export function targetOfWaitingEvent(): HookTarget | null {
  const served = configuredHookVault();
  if (served.failure !== undefined) throw served.failure.error;
  const target = targetOf(served, () => inspectStore(resolveConfiguredStoreRoot().root) !== null);
  if (target === null && served.unreachable !== null) throw served.unreachable.error;
  return target;
}

/**
 * The vault whose opt-out decides whether a hook may send text to a
 * decision model (`decision_model_disabled` in the vault's brain config).
 * A configured vault that cannot be examined is not a vaultless machine:
 * its opt-out cannot be read, so nothing may leave for it.
 */
export interface HookModelVault {
  /** The vault, when one is configured and can be examined; null with none. */
  readonly vault: string | null;
  /**
   * False when a vault is configured, or may be, and cannot be examined:
   * the machine config cannot be read, the vault cannot be resolved, or
   * its folder is gone or cannot be looked at (a switched machine's
   * unreachable vault included). Nothing is then sent to a model.
   */
  readonly examinable: boolean;
}

/**
 * The vault a hook's model egress answers to ({@link HookModelVault}), by
 * the machine config, or by the one at `configPath`. Never throws.
 */
export function resolveHookModelVault(configPath?: string): HookModelVault {
  const config = loadHookConfig(configPath);
  if (config === null) return { vault: null, examinable: false };
  let vault: string | null;
  try {
    vault = resolveVault(config.path, { discovery: config });
  } catch {
    return { vault: null, examinable: false };
  }
  if (vault === null || vault.trim() === "") return { vault: null, examinable: true };
  return lookAtDirectory(vault) === "present"
    ? { vault, examinable: true }
    : { vault: null, examinable: false };
}

/**
 * The reindex-start input of a search a hook runs
 * (`ReindexStartInput`): the background build a search that finds no
 * index starts. Each member loads the module that implements it when
 * it is first called, so a search that never reaches the background
 * build loads none of them.
 */
export function reindexStartInput(): ReindexStartInput {
  return {
    startReindex: async (vault, configPath, dbPath, errors) => {
      const { startSelfHealReindex } = await import("../../src/core/maintenance/ensure-current.ts");
      const { isWriterLockHeld } = await (
        await import("../../src/core/search/index.ts")
      )
        .openSearch()
        .maintenance();
      startSelfHealReindex(vault, configPath, dbPath, errors, { isWriterLockHeld });
    },
    defaultConfigPath: async () => {
      const { defaultConfigPath } = await import("../../src/core/config.ts");
      return defaultConfigPath();
    },
    resolveChildConfig: async (request) => {
      const { resolveSearchConfig } = await (
        await import("../../src/core/search/index.ts")
      )
        .openSearch()
        .config();
      return resolveSearchConfig({
        vault: request.vault,
        configPath: request.configPath,
        protectToOwner: request.protectToOwner,
        platformDirsEnv: request.platformDirsEnv,
        searchOperations: request.searchOperations,
      });
    },
    spawnFreshen: async (args) => {
      const { spawnFreshenChild } = await import("../../src/core/maintenance/o2b-command.ts");
      spawnFreshenChild(args);
    },
  };
}

/** The setting and rule page reads the provenance stamp of a context pack runs. */
export async function packStampOperations(): Promise<PackStampReads> {
  const { openPolicy } = await import("../../src/core/brain/policy/index.ts");
  const policy = await openPolicy({ vault: null, configPath: "unused" }).groups("settingReads");
  const rules = await (
    await import("../../src/core/rules/index.ts")
  )
    .openRules()
    .groups("recordReads");
  return { ...policy, listPreferenceFiles: rules.listPreferenceFiles };
}

/** The two reads of the settings in a store that the modes of the quote check take. */
export async function quoteCheckReads(): Promise<AnswerQuoteCheckReads> {
  const { openPolicy } = await import("../../src/core/brain/policy/index.ts");
  return openPolicy({ vault: null, configPath: "unused" }).groups("settingReads");
}

/**
 * What a resolution of the search configuration at `configPath` takes from
 * its caller. The custody and the decision model are loaded only when that
 * configuration asks for them. The policy handle stays open: the resolved
 * configuration carries its members.
 */
export async function searchConfigOperations(configPath: string): Promise<SearchConfigOperations> {
  const { searchConfigNeeds } = await (
    await import("../../src/core/search/index.ts")
  )
    .openSearch()
    .config();
  const { readDeviceId } = await import("../../src/core/config.ts");
  const { openPolicy } = await import("../../src/core/brain/policy/index.ts");
  const policy = await openPolicy({ vault: null, configPath: "unused" }).groups("scope");
  const needs = searchConfigNeeds(configPath);
  let operations: SearchConfigOperations = {
    readDeviceId,
    resolveVaultScope: policy.resolveVaultScopeAt,
  };
  if (needs.custody) {
    const secrets = await import("../../src/core/brain/secrets/index.ts");
    operations = {
      ...operations,
      resolveMergedValue: secrets.resolveMergedValue,
      resolveNamedSecret: secrets.resolveNamedSecret,
    };
  }
  if (needs.decision) {
    const decision = await (
      await import("../../src/core/decision-model/index.ts")
    )
      .openDecisionModel()
      .groups("config");
    operations = {
      ...operations,
      decisionModelModeFor: decision.decisionModelModeFor,
      decisionThresholdsPathFor: decision.decisionThresholdsPathFor,
      resolveDecisionModelConfig: decision.resolveDecisionModelConfig,
    };
  }
  return operations;
}
