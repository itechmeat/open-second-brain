/**
 * The one entry point of `o2b brain migrate-store` without `--dry-run`:
 * it picks what this machine has to do (tasks 2.3 and 2.4).
 *
 *  - `transition`: this device already switched. It imports the late
 *    writes machines still on an old release left in the legacy tree, and
 *    names those machines (`transition.ts`). A vault configured after the
 *    switch also brings its operator settings, and is bound to the store
 *    once nothing of it was left behind. A rollback that began and did not
 *    clear the switch ends here, as the migration ends one.
 *    A vault with no `Brain/` folder, or nothing to migrate in it: this
 *    machine is switched without a run and takes this way too (`connected`).
 *  - `first` / `later`: the migration (`migrate.ts`); a later machine
 *    first waits for the first machine's cut.
 *  - `waiting`: a later machine whose store does not hold that cut yet.
 *    Nothing was written; the report names what it waits for.
 *
 * The `--remove-legacy` and `--rollback` forms (tasks 2.5 and 2.6) have
 * their own entry points, `removal-outcome.ts` and `rollback-outcome.ts`,
 * so neither loads the import.
 */

import { readMigrationGateState } from "../migration-gate.ts";
import { deviceSwitchedHere } from "../store/store-only.ts";
import { knownVaultId } from "./backup.ts";
import {
  bindVaultToStore,
  confirmDeviceNumber,
  vaultBindingStatus,
} from "../vault-adapter/vault-binding.ts";
import { importBrainSettings, type BrainSettingsImport } from "./brain-settings.ts";
import { clearRollbackRecord, migrationDir, unseenHeldShards } from "./journal.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { ROLLBACK_RUN_PREFIX } from "./gate-state.ts";
import {
  describeWait,
  MigrationWaitingError,
  waitAdvice,
  type CutWait,
} from "./migration-records.ts";
import {
  finishInterruptedSwitch,
  MigrationSwitchedError,
  refuseMissingVault,
  runMigration,
  switchWithoutRun,
  type MigrationOptions,
  type MigrationResult,
} from "./migrate.ts";
import {
  requireMigrationHost,
  requireMigrationSite,
  type DeviceConfigWrite,
} from "./migration-host.ts";

export { MigrationSwitchedError } from "./migrate.ts";
import { importLateLegacyWrites, lateImportWait, type TransitionResult } from "./transition.ts";
import { cohortStatus, legacyEvidenceInput, type DeviceEvidenceDate } from "./cohort-status.ts";
import { openMigrationStore } from "./open-store.ts";
import type { StatePlace } from "./place.ts";

/**
 * What the transition did with a vault configured after this machine
 * switched (not the bound one): its operator settings, and whether its
 * deny rules conflict with the stored permissions document.
 */
export interface TransitionSettings {
  /** `_brain.yaml` and `_permissions.yaml` imported (null for the bound vault). */
  readonly settings: BrainSettingsImport | null;
  readonly device_config: DeviceConfigWrite | null;
  /**
   * The vault's `_permissions.yaml` holds deny rules the stored document
   * does not: the store's document stays, and the vault is not bound.
   */
  readonly permissions_conflict: boolean;
  /** Whether the vault is the one bound to the store after this run. */
  readonly bound: boolean;
  /**
   * The cohort as `cohort-status.ts` judges it, the one judgement the
   * doctor, the status block and the removal report: `legacy_devices`
   * holds only the PENDING devices (the transition's own list minus the
   * devices retired by silence), with their last evidence here, beside
   * the devices that switched and those retired by silence.
   */
  readonly pending_evidence: ReadonlyArray<DeviceEvidenceDate>;
  readonly switched: ReadonlyArray<string>;
  /** Cohort devices retired by hand (a human `device-retire` record). */
  readonly retired: ReadonlyArray<string>;
  readonly retired_by_silence: ReadonlyArray<DeviceEvidenceDate>;
  readonly silence_threshold_days: number;
  readonly as_of: string | null;
  /**
   * Held store shards whose records this machine could not all see
   * (`<partition>/<rel>`): a record of the vault's items may be in one,
   * so the vault is not bound while any is listed.
   */
  readonly unseen_shards: ReadonlyArray<string>;
}

export type MigrateStoreOutcome =
  | ({ readonly mode: "migration" } & MigrationResult)
  | ({
      readonly mode: "transition";
      readonly ok: boolean;
      readonly device: string;
      /** This run switched the machine: the vault had nothing to migrate. */
      readonly connected?: true;
    } & TransitionResult &
      TransitionSettings)
  | {
      readonly mode: "waiting";
      readonly ok: false;
      readonly device: string;
      /**
       * This run connected the machine to the store, finished a switch that was
       * interrupted, or imported the vault's settings, before it had to wait: no
       * memory was imported.
       */
      readonly began?: true;
      readonly wait: CutWait;
      /** What it waits for, in one sentence. */
      readonly reason: string;
      /** What to do when that does not come by itself. */
      readonly advice: string;
    };

/** The answer of a machine that waits; nothing was written, unless the run `began`. */
function waiting(store: StoreHandle, wait: CutWait, began = false): MigrateStoreOutcome {
  return {
    mode: "waiting",
    ok: false,
    device: store.device,
    ...(began ? { began } : {}),
    wait,
    reason: describeWait(wait),
    advice: waitAdvice(wait, store.storeId),
  };
}

export function migrateStore(vault: string, options: MigrationOptions): MigrateStoreOutcome {
  // Refused before the store is opened: opening it may already write.
  const host = requireMigrationHost(options.host);
  requireMigrationSite(options.at, "the store migration");
  if (options.automatic !== true) refuseMissingVault(vault);
  const store = openMigrationStore(vault, options.at);
  const agent = options.agent ?? options.at.agent();
  // With nothing to migrate this machine is only connected to the store, and
  // the transition below reports the rest.
  const connected =
    options.automatic !== true &&
    !deviceSwitchedHere(store, store.device) &&
    switchWithoutRun(vault, options, store, agent, host);
  if (connected || deviceSwitchedHere(store, store.device)) {
    // The transition below is the operator's: the automatic worker that
    // finds the device switched under it (another vault's migration ran
    // first) does nothing here. A switched machine's own leftovers are the
    // worker's switched branch, and new legacy records of machines still on
    // the legacy layout are the automatic transition import's.
    if (options.automatic === true) throw new MigrationSwitchedError(store.device);
    // A run killed after its switch record still has to bind the vault it
    // migrated, claim the view writer and open the gate. Another vault
    // configured since is not bound by it: it takes the checks below.
    const finished = finishInterruptedSwitch(vault, options.at, store, agent, host);
    // Before the settings: a vault whose items this import cannot tell apart
    // from imported ones yet brings nothing at all.
    const wait = lateImportWait(vault, store);
    if (wait !== null) return waiting(store, wait, connected || finished);
    const bindingOptions = { configPath: options.at.configPath, dirs: options.at.dirs };
    const binding = vaultBindingStatus(vault, bindingOptions);
    const alreadyBound = binding.state === "match";
    // A vault configured after this machine switched brings its operator
    // settings, as a migration does (design D14 item 3): `_brain.yaml` and
    // `_permissions.yaml` at human authority (the operator runs this
    // command), never over a value the store already holds. The settings
    // go in first, so a deny rule is in force before any record of the
    // vault is. The bound vault's settings were imported by its migration;
    // its files went stale at the switch and are not read again.
    let settings: BrainSettingsImport | null = null;
    let deviceConfig: DeviceConfigWrite | null = null;
    let permissionsConflict = false;
    if (!alreadyBound) {
      settings = importBrainSettings(vault, store, agent, host.settings);
      deviceConfig = host.writeDeviceSettings(settings.device, options.at.configPath);
      // Deny rules the stored document does not hold: two operator
      // policies are not merged by guesswork; the vault stays unbound
      // (its migration offered) and doctor names the file
      // (`permissions-legacy-only`) until the operator reconciles them.
      permissionsConflict = host.settings.legacyPermissionsConflict(
        vault,
        host.settings.storedPermissionsText(options.at.configPath),
        host.permissionWarningSink(vault, options.at.configPath),
      );
    }
    const vaultId = knownVaultId(vault, store);
    // The import records the automatic import's watermark at its final
    // pass, so that import starts from a point whose content is in the
    // store (`transition-watermark.ts`).
    let result: TransitionResult;
    try {
      result = importLateLegacyWrites(vault, options.at, store, agent, vaultId, {
        preferenceText: host.preferenceText,
        recordWatermark: true,
        named: true,
        ...(options.hooks !== undefined ? { hooks: options.hooks } : {}),
        ...(options.spillAt !== undefined ? { spillAt: options.spillAt } : {}),
      });
    } catch (error) {
      // Sync brought the reason to wait after the look above.
      if (error instanceof MigrationWaitingError) {
        return waiting(store, error.wait, connected || finished || settings !== null);
      }
      throw error;
    }
    // Everything of the vault is in the store only when the import settled
    // and held nothing back for a partition this machine lacks, as the
    // migration's verification demands. Only then does a vault configured
    // after the switch become the bound one (its migration no longer
    // offered); a held-back item keeps it offered, and the next run
    // imports the item once the partition is here.
    // The journal may count an item as imported whose record sits in a
    // shard this machine cannot see: the binding waits until every held
    // shard reads in full, as the removal and the rollback do.
    const unseen = unseenHeldShards(store);
    const unseenShards = [...unseen.unreadable, ...unseen.partial].toSorted();
    const complete =
      result.converged &&
      result.held_back === 0 &&
      result.waiting_for_store === undefined &&
      unseenShards.length === 0;
    let bound = alreadyBound;
    if (binding.state === "match") {
      // Its disk may have got another number, and the payload gc asks for the one of today.
      confirmDeviceNumber(vault, binding.binding, options.at.dirs);
    } else if (complete && !permissionsConflict) {
      bindVaultToStore(vault, { store, dirs: options.at.dirs });
      bound = true;
    }
    // A rollback that began here and did not clear the switch ends here,
    // as it does in a migration (`runMigration`): the operator chose the
    // store again. Without this its record would refuse every automatic
    // step and name only `--rollback`, which undoes this choice. Only this
    // operator's command does it; the automatic worker refused above. A
    // rollback that holds the gate, or may (a gate that cannot be read),
    // is left alone: this command does not open its gate, and only its
    // own command finishes it.
    if (!rollbackMayHoldGate(options.at)) clearRollbackRecord(migrationDir(store));
    // The devices still on the legacy layout, judged as every other surface
    // judges them: a device retired by silence is not pending.
    const cohort = cohortStatus(store, {
      legacy: result.legacy_devices,
      ...legacyEvidenceInput(vault),
      now: new Date(),
    });
    return {
      mode: "transition",
      ok: complete && !permissionsConflict,
      device: store.device,
      ...(connected ? { connected } : {}),
      ...result,
      legacy_devices: cohort.pending.map((d) => d.device),
      pending_evidence: cohort.pending,
      switched: cohort.switched,
      retired: cohort.retired,
      retired_by_silence: cohort.retired_by_silence,
      silence_threshold_days: cohort.threshold_days,
      as_of: cohort.as_of,
      settings,
      device_config: deviceConfig,
      permissions_conflict: permissionsConflict,
      bound,
      unseen_shards: unseenShards,
    };
  }
  try {
    return { mode: "migration", ...runMigration(vault, options) };
  } catch (error) {
    if (error instanceof MigrationWaitingError) {
      return waiting(store, error.wait);
    }
    throw error;
  }
}

/** Whether a rollback holds this machine's migration gate, or may: a gate that cannot be read. */
function rollbackMayHoldGate(at: StatePlace): boolean {
  const gate = readMigrationGateState(at.dirs);
  if (gate.kind === "unreadable") return true;
  return gate.kind === "held" && gate.gate.run_id.startsWith(ROLLBACK_RUN_PREFIX);
}
