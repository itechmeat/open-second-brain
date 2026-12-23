/**
 * The command line's composers of what the store migration takes from its
 * callers: the host record of a migration, and the operations of a
 * rollback and a removal. Hooks and tests build the same
 * records. Each is complete before the operation it is for begins, so no
 * module is loaded while a migration writes.
 */

import { ensureBrainStore } from "../core/install/init-store.ts";
import { claimDreamOwner } from "../core/dream/owner/owner.ts";
import { claimViewWriter, readViewWriter } from "../core/view/writer.ts";
import { runSelfHealUpgrade } from "../core/maintenance/self-heal-upgrade.ts";
import {
  handBackDeviceTokens,
  placeDeviceTokens,
  removeDeviceTokens,
  writeDeviceSettings,
} from "../core/runtime/device-config.ts";
import { permissionWarningSinkFor } from "../core/runtime/permission-warnings.ts";
import { openRules } from "../core/rules/index.ts";
import { readProceduralState } from "../core/surface/procedural-graph.ts";
import type {
  RemovalOperations,
  RollbackOperations,
  SettingsImport,
  StoreMigrationHost,
} from "../core/store-migration/migration-host.ts";
import { ownerCopies } from "./helpers.ts";
import { machinePlace } from "../core/config.ts";
import { resolveConfiguredStoreRoot } from "../core/store/store-paths.ts";
import { processFacts } from "../core/runtime/process-identity.ts";
import { machineStateRoot } from "../core/state/machine-state.ts";
import type { MigrationSite } from "../core/store-migration/place.ts";

/** This machine and this process, as the store migration takes them (`configPath`: the machine config). */
export function storeMigrationSite(configPath?: string): MigrationSite {
  return {
    ...machinePlace(resolveConfiguredStoreRoot, configPath),
    ...processFacts(),
    stateRoot: machineStateRoot,
  };
}

/** What a rollback takes from its caller. */
export async function rollbackOperations(): Promise<RollbackOperations> {
  return {
    ...(await ownerCopies()),
    preferenceText: await openRules().preferenceText(),
    handBackDeviceTokens,
    removeDeviceTokens,
  };
}

/** What a removal of the legacy tree takes from its caller. */
export async function removalOperations(): Promise<RemovalOperations> {
  return {
    ...(await ownerCopies()),
    preferenceText: await openRules().preferenceText(),
    readProceduralState,
  };
}

/** What the import of the vault's settings files reads of policy and claims. */
async function settingsImport(): Promise<SettingsImport> {
  const [{ openPolicy }, { openClaims }] = await Promise.all([
    import("../core/brain/policy/index.ts"),
    import("../core/claims/index.ts"),
  ]);
  const [policy, { STORE_SCHEMA_PACK_SOURCE, schemaRecordAttestation }] = await Promise.all([
    openPolicy({ vault: null, configPath: "" }).settingsImport(),
    openClaims().schemaPack(),
  ]);
  return { ...policy, STORE_SCHEMA_PACK_SOURCE, schemaRecordAttestation };
}

/** The record every host and entry route hands the migration. */
export async function storeMigrationHost(): Promise<StoreMigrationHost> {
  const [copies, settings, preferenceText] = await Promise.all([
    ownerCopies(),
    settingsImport(),
    openRules().preferenceText(),
  ]);
  return {
    ...copies,
    settings,
    preferenceText,
    writeDeviceSettings,
    placeDeviceTokens,
    permissionWarningSink: permissionWarningSinkFor,
    createStore: (options) => {
      ensureBrainStore({ ...options, claimViewWriter });
    },
    runUpgrade: (vault, options) => runSelfHealUpgrade(vault, options),
    claimViewWriter: (store, options) => claimViewWriter(store, options),
    readViewWriter: (store) => readViewWriter(store),
    // The claim takes no operation from a caller, so its check has nothing to miss.
    claimDreamOwner: (store, agent, { check, ...options }) =>
      check === true ? null : claimDreamOwner(store, agent, options),
  };
}
