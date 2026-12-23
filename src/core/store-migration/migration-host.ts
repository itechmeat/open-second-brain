/**
 * The host operations the store migration needs from its callers: store
 * creation, the automatic managed-file upgrade, the view writer role and
 * the dream owner claim. None of them may be reached from the portable
 * migration module directly; the caller (host or entry code) builds this
 * record and every portable call refuses explicitly before a write when
 * it is absent.
 */

import {
  requireOwnerCopies,
  requirePreferenceBodies,
  type OwnerCopies,
  type PreferenceBodies,
} from "./destinations.ts";
import { MissingOperationError, requireMembers } from "../paths/index.ts";
import type { PolicyGroupsOf } from "../brain/policy/index.ts";
import type { ClaimsSchemaPackGroup } from "../claims/index.ts";
import type { StoreHandle } from "../store/store-open.ts";
import type { SelfHealUpgradeOutcome } from "./upgrade-state.ts";
import type { MigrationSite } from "./place.ts";

/** The outcome of a view writer claim or read, as the migration names it. */
export type MigrationViewWriterClaim =
  | { readonly claimed: true }
  | { readonly claimed: false; readonly writer: string | null };

export interface StoreMigrationHost extends OwnerCopies {
  /** What the settings import reads of policy and claims. */
  readonly settings: SettingsImport;
  /** For the preference pages it imports. */
  readonly preferenceText: PreferenceBodies;
  /** Write the device settings of `_brain.yaml` to the machine config, and place its token map. */
  readonly writeDeviceSettings: (
    lines: ReadonlyArray<{ readonly line: string }>,
    configPath: string | undefined,
  ) => DeviceConfigWrite;
  readonly placeDeviceTokens: (
    vault: string,
    configPath: string,
    migrationDir: string,
  ) => DeviceTokenPlacement;
  /** Where a refused permissions document is reported. */
  readonly permissionWarningSink: (
    vault: string,
    configPath: string | undefined,
  ) => Parameters<SettingsImport["legacyPermissionsConflict"]>[2];
  /** Create the configured brain store unless it exists (`ensureBrainStore`). */
  createStore(options: { readonly configPath?: string }): void;
  /** Run the automatic managed-file upgrade worker for one vault. */
  runUpgrade(
    vault: string,
    options: { readonly now: Date; readonly configPath?: string },
  ): {
    readonly outcome: SelfHealUpgradeOutcome;
    /** Vault-relative paths rewritten. */
    readonly filesUpdated: ReadonlyArray<string>;
    /** The failure; null unless the outcome is one. */
    readonly error: string | null;
  };
  /** Claim the view writer role on a created or migrated store. */
  claimViewWriter(
    store: StoreHandle,
    options: { readonly agent: string },
  ): MigrationViewWriterClaim;
  /** Read the view writer role of a store. */
  readViewWriter(store: StoreHandle): { readonly writer: string | null };
  /**
   * Claim the dream owner role on the first machine that migrates. With
   * `check` it claims and writes nothing: it only refuses by name when it
   * misses an operation of its own, before a run begins.
   */
  claimDreamOwner(
    store: StoreHandle,
    agent: string,
    options: { readonly writer: string; readonly authority: "human"; readonly check?: true },
  ): unknown;
}

/** What the import of `_brain.yaml` and `_permissions.yaml` takes from policy and claims. */
export interface SettingsImport
  extends
    PolicyGroupsOf<"settingsImport">,
    Pick<ClaimsSchemaPackGroup, "STORE_SCHEMA_PACK_SOURCE" | "schemaRecordAttestation"> {}

const SETTINGS_IMPORT_MEMBERS = [
  "DEFAULT_BRAIN_CONFIG",
  "PERMISSIONS_DOCUMENT_REL",
  "PERMISSIONS_DOCUMENT_SETTING",
  "brainConfigKey",
  "brainKeyHome",
  "legacyPermissionsConflict",
  "storedPermissionsText",
  "STORE_SCHEMA_PACK_SOURCE",
  "schemaRecordAttestation",
] as const satisfies ReadonlyArray<keyof SettingsImport>;

/** The token map of the vault, as a rollback names it. */
export interface VaultTokenMap {
  /** The file in the vault, never the copy in this machine's state. */
  readonly path: string;
  /** The hash of the version the rollback's restore put back, or null. */
  readonly restored: string | null;
}

/** What the migration did with the device keys of `_brain.yaml`. */
export interface DeviceConfigWrite {
  /** The machine config the keys went to. */
  readonly path: string;
  /** Config lines appended. */
  readonly written: ReadonlyArray<string>;
  /** Config keys the machine config already set, left as they were. */
  readonly kept: ReadonlyArray<string>;
}

/** Where the machine's copy of the vault's token map went. */
export type DeviceTokenPlacement =
  | { readonly status: "none" }
  | {
      readonly status: "copied" | "same" | "kept";
      readonly path: string;
      /** Where a device copy that could not be parsed was moved, when there was one. */
      readonly set_aside?: string;
    };

/** What a rollback takes from its caller: the copies, and the way back of the device token map. */
export interface RollbackOperations extends OwnerCopies {
  /** For the pages it writes back or imports. */
  readonly preferenceText: PreferenceBodies;
  /** Give the vault's token map the content of the device copy while the device is still switched. */
  readonly handBackDeviceTokens: (migrationDir: string, map: VaultTokenMap) => void;
  /** Undo the placement of the token map; the path of a copy set aside, or null. */
  readonly removeDeviceTokens: (migrationDir: string, map: VaultTokenMap) => string | null;
}

/** What a removal takes from its caller: the copies, and the adoption of the procedural state. */
export interface RemovalOperations extends OwnerCopies {
  /** For the pages it writes back or imports. */
  readonly preferenceText: PreferenceBodies;
  /**
   * Read one procedural file of this machine, adopting the store's copy on
   * the first read. The legacy file itself, below the vault, is only read.
   */
  readonly readProceduralState: (vault: string, path: string) => string | null;
}

/** `operations`, or a refusal by name before any read or write. */
export function requireRollbackOperations(operations: RollbackOperations | undefined): void {
  requireOwnerCopies(operations);
  requirePreferenceBodies(operations?.preferenceText, "the rollback");
  requireMembers(operations, ["handBackDeviceTokens", "removeDeviceTokens"], "the rollback");
}

/** `operations`, or a refusal by name before any read or write. */
export function requireRemovalOperations(operations: RemovalOperations | undefined): void {
  requireOwnerCopies(operations);
  requirePreferenceBodies(operations?.preferenceText, "the removal of the legacy tree");
  requireMembers(operations, ["readProceduralState"], "the removal of the legacy tree");
}

/** The rollback operations of `from`, without what else it holds. */
export function rollbackOperationsOf(from: RollbackOperations): RollbackOperations {
  const { protectToOwner, copyOwnerOnly, ensureOwnerOnlyRoot } = from;
  const { preferenceText, handBackDeviceTokens, removeDeviceTokens } = from;
  return {
    protectToOwner,
    copyOwnerOnly,
    ensureOwnerOnlyRoot,
    preferenceText,
    handBackDeviceTokens,
    removeDeviceTokens,
  };
}

/** The removal operations of `from`, without what else it holds. */
export function removalOperationsOf(from: RemovalOperations): RemovalOperations {
  const { protectToOwner, copyOwnerOnly, ensureOwnerOnlyRoot, readProceduralState } = from;
  const { preferenceText } = from;
  return {
    protectToOwner,
    copyOwnerOnly,
    ensureOwnerOnlyRoot,
    preferenceText,
    readProceduralState,
  };
}

/** `settings`, or a refusal by name before any read or write. */
export function requireSettingsImport(settings: SettingsImport | undefined): SettingsImport {
  requireMembers(settings, SETTINGS_IMPORT_MEMBERS, "the settings import");
  return settings!;
}

/** Raised before any write when a portable migration operation got no host record. */
export class StoreMigrationHostMissingError extends MissingOperationError {
  override readonly name = "StoreMigrationHostMissingError";
  constructor() {
    super("the store migration requires its host operations");
  }
}

/**
 * `host`, or an explicit refusal when the caller passed none or a record
 * that lacks a member.
 */
export function requireMigrationHost(host: StoreMigrationHost | undefined): StoreMigrationHost {
  if (host === undefined) throw new StoreMigrationHostMissingError();
  requireOwnerCopies(host);
  requireSettingsImport(host.settings);
  requirePreferenceBodies(host.preferenceText, "the store migration");
  requireMembers(
    host,
    [
      "placeDeviceTokens",
      "writeDeviceSettings",
      "permissionWarningSink",
      "createStore",
      "runUpgrade",
      "claimViewWriter",
      "readViewWriter",
      "claimDreamOwner",
    ],
    "the store migration",
  );
  return host;
}

const SITE_MEMBERS = [
  "dirs",
  "configPath",
  "vault",
  "device",
  "recordedDevice",
  "agent",
  "storeLocation",
  "autoMigration",
  "autoLegacyRemoval",
  "stateRoot",
  "pid",
  "hostName",
  "processAlive",
  "processStartIdentity",
  "releaseAtExit",
] as const satisfies ReadonlyArray<keyof MigrationSite>;

/** Refuse, before any read or write, a run whose caller left out a part of the machine or the process. */
export function requireMigrationSite(at: MigrationSite | undefined, consumer: string): void {
  requireMembers(at, SITE_MEMBERS, consumer);
}
