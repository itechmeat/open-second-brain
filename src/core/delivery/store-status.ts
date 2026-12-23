/**
 * The `store` block of `second_brain_status` and `o2b status --json`
 * (design D12, task 2.11): where the brain store is, the human view's
 * target folder, the device id this machine writes under, whether the
 * dual-write trial is on, how far the search index has caught up with the
 * store, whether a migration is available and what the last topic
 * planning pass found. Both entries use this one assembly (design
 * Decision 2 of the change `decouple-storage-and-diagnostics`, "Digest
 * and status assembly"): storage supplies its facts
 * (`../store/store-status.ts`), and this module combines them with the
 * view location, the search summary, the topic outcome and the migration
 * reports, so storage never imports a feature for them.
 *
 * Read-only and never throwing for a store or config problem: a value
 * that cannot be resolved carries its reason (`{ error }`), so a broken
 * store degrades this block and never the status call that carries it. A
 * caller below local reach reads the topic counts a machine that holds
 * only `shared` would compute, and a search index that cannot be read
 * carries its own reason.
 *
 * Paths are reported as they resolve. The block is part of the status
 * diagnostics, which already name the config file and the index path, and
 * it exists so that no agent needs a path by heart.
 */

import type { SearchConfigOperations, SearchGroupsOf } from "../search/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { isDualWriteEnabled } from "../store/dual-write.ts";
import { migrationAvailability } from "../store/migration-availability.ts";
import { readStoreStatusFacts, type StoreStatusSource } from "../store/store-status.ts";
import { autoMigrationReport, autoMigrationReportJson } from "../store-migration/auto-report.ts";
import { cohortStatusHere } from "../store-migration/cohort-here.ts";
import { relocationSurface } from "../store-migration/relocation-surface.ts";
import { readTopicPlanOutcome, topicPlanOutcomeAtReach } from "../topics/plan-outcome.ts";
import { describeViewTarget } from "./store-location.ts";
import type { OwnerProtection } from "../brain/secrets/owner-protection.ts";
import { MissingOperationError, type PlatformDirsEnv } from "../paths/index.ts";
import { storeMachinePlace } from "../config.ts";
import { resolveConfiguredStoreRoot } from "../store/store-paths.ts";
import { processFacts } from "../runtime/process-identity.ts";
import { machineStateRoot } from "../state/machine-state.ts";

export type { StoreStatusSource };

function errorOf(err: unknown): { error: string } {
  return { error: err instanceof Error ? err.message : String(err) };
}

function indexBlock(
  source: StoreStatusSource,
  opts: StoreStatusOptions,
  configPath: string,
  {
    resolveSearchConfig,
    readStoreIndexSummary,
  }: Pick<SearchGroupsOf<"config" | "storeFiles">, "resolveSearchConfig" | "readStoreIndexSummary">,
): Record<string, unknown> | null {
  if (source.vault === null) return null;
  try {
    const config = resolveSearchConfig({
      vault: source.vault,
      configPath,
      protectToOwner: opts.protectToOwner,
      searchOperations: opts.searchOperations,
      platformDirsEnv: opts.platformDirsEnv,
    });
    const summary = readStoreIndexSummary(config.dbPath);
    return {
      exists: summary.exists,
      records_indexed: summary.recordsIndexed,
      shards_read: summary.shardsRead,
      last_catch_up_at: summary.lastCatchUpAt,
      ...(summary.error !== undefined ? { error: summary.error } : {}),
    };
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return errorOf(err);
  }
}

/**
 * The relocation part of the migration block (`move-into-vault.ts`): the
 * store outside the vault, late writes waiting in the old root, or a
 * marker that cannot be read, with the command that settles it. Null
 * when there is nothing to say.
 */
function relocationBlock(configPath: string | undefined): Record<string, unknown> | null {
  const surface = relocationSurface(storeMachinePlace(resolveConfiguredStoreRoot, configPath));
  if (surface === null) return null;
  return {
    state: surface.code,
    pending: surface.code === "store_outside_vault",
    from: surface.from,
    to: surface.to,
    command: surface.command,
    problem: surface.text,
  };
}

/**
 * Whether a migration is available (`migration-availability.ts`, the same
 * answer the doctor gives): the legacy tree is in the vault and this
 * device has not recorded its switch, with the commands to run next.
 */
function migrationBlock(source: StoreStatusSource, configPath: string): Record<string, unknown> {
  const m = migrationAvailability({
    vault: source.vault,
    configPath,
  });
  return {
    available: m.available,
    legacy_tree_present: m.legacyTreePresent,
    store_exists: m.storeExists,
    switched: m.switched,
    next_commands: m.nextCommands,
    // The automatic migration's state and what the next start does about
    // it (change auto-store-migration), from the same probe.
    automatic:
      source.vault === null
        ? null
        : autoMigrationReportJson(
            autoMigrationReport({
              vault: source.vault,
              at: {
                ...storeMachinePlace(resolveConfiguredStoreRoot, configPath),
                ...processFacts(),
                stateRoot: machineStateRoot,
              },
              availability: m,
            }),
          ),
    // Each cohort device as switched, pending or retired by silence (change
    // stale-device-retirement): null unless this machine switched and the
    // vault still holds the legacy tree.
    cohort: cohortStatusHere(
      source.vault,
      storeMachinePlace(resolveConfiguredStoreRoot, source.configPath ?? undefined),
      new Date(),
    ),
    // The store's move into the vault (patch 2.0.1): a store outside the
    // vault, or late writes waiting, with the command a person runs.
    relocation: relocationBlock(source.configPath ?? undefined),
    ...(m.error !== null ? { error: m.error } : {}),
  };
}

/**
 * What this machine's last topic planning pass found (`topics/plan-outcome.ts`);
 * `null` before the first pass on this machine. A caller
 * below local reach (`privateWithheld`, `caller-reach.ts`) reads the
 * counts a machine that holds only `shared` would compute.
 */
function topicsBlock(
  source: StoreStatusSource,
  device: string | null,
  platformDirsEnv: PlatformDirsEnv,
): Record<string, unknown> | null {
  const outcome = topicPlanOutcomeAtReach(
    readTopicPlanOutcome(source.configPath ?? undefined, { device, platformDirsEnv }),
    privateWithheld(),
  );
  if (outcome === null) return null;
  return {
    last_plan_at: outcome.at,
    created: outcome.created,
    unassigned: outcome.unassigned,
    without_project: outcome.withoutProject,
  };
}

/** Build the snake_case `store` status block. */
export interface StoreStatusOptions {
  readonly protectToOwner: OwnerProtection;
  /** What a resolution of the search configuration takes from its caller. */
  readonly searchOperations: SearchConfigOperations;
  readonly platformDirsEnv: PlatformDirsEnv;
}

export function buildStoreStatusBlock(
  source: StoreStatusSource,
  opts: StoreStatusOptions,
  configPath: string,
  {
    resolveSearchConfig,
    readStoreIndexSummary,
  }: Pick<SearchGroupsOf<"config" | "storeFiles">, "resolveSearchConfig" | "readStoreIndexSummary">,
): Record<string, unknown> {
  const facts = readStoreStatusFacts(source);
  if (!("location" in facts)) return { error: facts.error };
  const { location } = facts;
  return {
    root: location.root,
    initialized: location.initialized,
    store_id: location.storeId,
    partitions: location.partitions,
    partitions_held: location.partitions.filter((p) => p.held).map((p) => p.name),
    device_state_dir: location.deviceStateDir,
    view_target: describeViewTarget(facts.source, location.root.path),
    device_id: facts.deviceId,
    dual_write_enabled: isDualWriteEnabled(source.configPath ?? undefined),
    index: indexBlock(source, opts, configPath, { resolveSearchConfig, readStoreIndexSummary }),
    migration: migrationBlock(source, configPath),
    // A device id that cannot be read has its own entry above; the counts
    // are absent then, as on a machine without one.
    topics: topicsBlock(
      source,
      typeof facts.deviceId === "string" ? facts.deviceId : null,
      opts.platformDirsEnv,
    ),
    error: location.error,
  };
}
