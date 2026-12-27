/**
 * The command line's composers of what the store migration takes from its
 * callers: the host record of a migration, and the operations of a
 * rollback and a removal. Hooks and tests build the same
 * records. Each is complete before the operation it is for begins, so no
 * module is loaded while a migration writes.
 */

import { claimDreamOwner } from "../core/dream/owner/owner.ts";
import { openTopics } from "../core/topics/index.ts";
import { openView } from "../core/view/index.ts";
import { runSelfHealUpgrade } from "../core/maintenance/self-heal-upgrade.ts";
import { openRules } from "../core/rules/index.ts";
import { readProceduralState } from "../core/surface/procedural-graph.ts";
import type {
  MigrationSite,
  RemovalOperations,
  RollbackOperations,
  SettingsImport,
  StoreMigrationHost,
} from "../core/store-migration/index.ts";
import { ownerCopies } from "./helpers.ts";
import { storeMachinePlace } from "../core/config.ts";
import { resolveConfiguredStoreRoot } from "../core/store/store-paths.ts";
import { processFacts, loadDeviceConfig, loadPermissionWarnings } from "../core/runtime/index.ts";
import { machineStateRoot } from "../core/state/machine-state.ts";

/** This machine and this process, as the store migration takes them (`configPath`: the machine config). */
export function storeMigrationSite(configPath?: string): MigrationSite {
  return {
    ...storeMachinePlace(resolveConfiguredStoreRoot, configPath),
    ...processFacts(),
    stateRoot: machineStateRoot,
  };
}

/** What a rollback takes from its caller. */
export async function rollbackOperations(): Promise<RollbackOperations> {
  const { handBackDeviceTokens, removeDeviceTokens } = await loadDeviceConfig();
  return {
    ...(await ownerCopies()),
    preferenceText: await openRules().preferenceText(),
    handBackDeviceTokens,
    removeDeviceTokens,
  };
}

/**
 * Add `line` to the configuration of this machine as the migration adds its
 * settings, every other line kept as it is; answers the file and whether the
 * line was added. A file that sets its key already stays as it is. Two calls
 * at the same time work on the file one after the other.
 */
export async function addMachineConfigLine(
  line: string,
  configPath: string,
): Promise<{ path: string; added: boolean }> {
  const { writeDeviceSettings } = await loadDeviceConfig();
  const { withNoteLock } = await import("../core/store/local-lock.ts");
  const { path, written } = withNoteLock(configPath, () =>
    writeDeviceSettings([{ line }], configPath),
  );
  return { path, added: written.length > 0 };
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

/** The creation of a store and the settings file of a new vault, from the install door. */
async function installParts() {
  const { openInstall } = await import("../core/install/index.ts");
  return openInstall().groups("store", "configTemplate");
}

/** The record every host and entry route hands the migration. */
export async function storeMigrationHost(): Promise<StoreMigrationHost> {
  const { permissionWarningSinkFor } = await loadPermissionWarnings();
  const { placeDeviceTokens, writeDeviceSettings } = await loadDeviceConfig();
  const [
    copies,
    settings,
    preferenceText,
    { ensureBrainStore, DEFAULT_BRAIN_CONFIG_YAML },
    { claimViewWriter },
    role,
    tokenPaths,
    { loadBrainConfig },
  ] = await Promise.all([
    ownerCopies(),
    settingsImport(),
    openRules().preferenceText(),
    installParts(),
    openView().writer(),
    openTopics().viewWriter(),
    import("../core/brain/secrets/index.ts"),
    import("../core/brain/policy/index.ts").then(({ openPolicy }) =>
      openPolicy({ vault: null, configPath: "" }).settingReads(),
    ),
  ]);
  return {
    ...copies,
    settings,
    preferenceText,
    writeDeviceSettings,
    placeDeviceTokens: (vault, configPath, migrationDir) =>
      placeDeviceTokens(vault, configPath, migrationDir, tokenPaths),
    permissionWarningSink: permissionWarningSinkFor,
    createStore: (options) => {
      ensureBrainStore({ ...options, claimViewWriter, viewWriterRole: role });
    },
    runUpgrade: (vault, options) =>
      runSelfHealUpgrade(vault, { ...options, loadBrainConfig, DEFAULT_BRAIN_CONFIG_YAML }),
    claimViewWriter: (store, options) => claimViewWriter(store, { ...options, role }),
    readViewWriter: (store) => role.readViewWriter(store),
    // The claim takes no operation from a caller, so its check has nothing to miss.
    claimDreamOwner: (store, agent, { check, ...options }) =>
      check === true ? null : claimDreamOwner(store, agent, options),
  };
}
