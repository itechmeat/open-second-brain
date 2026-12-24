/**
 * Where this machine's state lives, decided without settling it (OpenSpec
 * change `decouple-store-and-diagnostics`, Decision 2).
 *
 * `machine-state.ts` explains the three places (the vault, a fresh vault's
 * own folder, the migration's device-local folder) and settles them: it
 * adopts, seeds and restores before it answers. This module holds the one
 * decision both modes share, the names of the folders the decision joins
 * and the read-only answer, so a reader that must write nothing (the state
 * inventory, `o2b state status`, the migration plan) asks here and never
 * loads a settling operation. The migration reads the same folder names
 * from here, so the location this module names and the folders the
 * migration writes cannot drift apart.
 */

import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { join, resolve } from "node:path";

import { pathIsInsideOn } from "../path-safety.ts";
import { noVaultRoot, processDirsEnv } from "../runtime/platform-dirs.ts";
import { StoreFormatError } from "../store-engine/index.ts";
import { STORE_IDENTITY_FILE, STORE_PARTITIONS } from "../store-engine/index.ts";
import { withoutSeenRecording } from "../store/seen-shards.ts";
import { storeOnlyMode, type StoreOnlyMode, type StoreOnlyOptions } from "../store/store-only.ts";
import { heldPartitions } from "../store/store-inspect.ts";
import {
  deviceStateDirFor,
  fileStampNow,
  resolveConfiguredStoreRoot,
  storesStateDir,
} from "../store/store-paths.ts";
import { partitionDir } from "../store-engine/index.ts";

/** The migration's own folder, below a device state directory. */
export const MIGRATION_STATE_DIR = "migration";

/** The device-local copies of the machine state, under {@link MIGRATION_STATE_DIR}. */
export const MIGRATION_LOCAL_DIR = "local";

/** The migration's backups, under {@link MIGRATION_STATE_DIR}. */
export const MIGRATION_BACKUP_DIR = "backup";

/** The copied backup-class files, under {@link MIGRATION_BACKUP_DIR}. */
export const MIGRATION_BACKUP_FILES_DIR = "files";

/**
 * The verified copy of every sync conflict copy the migration kept and did
 * not import, by its vault-relative path, under {@link MIGRATION_BACKUP_DIR}.
 */
export const MIGRATION_SYNC_COPIES_DIR = "sync-conflict-copies";

/** The list of those copies, under {@link MIGRATION_BACKUP_DIR}. */
export const MIGRATION_SYNC_COPIES_LIST = "sync-conflict-copies.json";

/** Folder of the device state holding one folder per fresh (bare) vault. */
export const FRESH_STATE_DIR = "fresh";

/** Hex characters of the vault key that names a fresh vault's folder. */
const VAULT_KEY_CHARS = 16;

/** Where one machine's state lives. */
export interface MachineStateLocation {
  /** True when the state lives in the device-local state, not in the vault. */
  readonly relocated: boolean;
  /**
   * The directory vault-relative state paths are joined to: the vault, or
   * the device-local `migration/local` folder.
   */
  readonly root: string;
}

/**
 * The decision of where the state of one vault lives, with what settling
 * it needs:
 *
 *  - `vault`: an unswitched machine keeps its state in the vault.
 *  - `fresh`: a vault with no `Brain/` tree on a machine that is not
 *    switched keeps it in its own folder of the device state; `vault` is
 *    that vault.
 *  - `local`: a switched machine, or one with no vault, keeps it in the
 *    migration's device-local folder. `vault` is the vault worked on, or
 *    `null` for none.
 */
export type StateLayout =
  | { readonly kind: "vault"; readonly root: string }
  | {
      readonly kind: "fresh";
      readonly root: string;
      readonly storeId: string | null;
      /** What {@link storeId} was read from; absent when no store was. */
      readonly identity?: StoreIdentity;
      readonly vault: string;
    }
  | {
      readonly kind: "local";
      readonly root: string;
      readonly storeId: string | null;
      /** What {@link storeId} was read from; absent when no store was. */
      readonly identity?: StoreIdentity;
      readonly vault: string | null;
    };

/** A store id with the identity file it was read from, as that file was then. */
export interface StoreIdentity {
  readonly id: string;
  readonly file: string;
  readonly stamp: string | null;
}

/** The store last read at each store root. */
const STORES = new Map<string, StoreIdentity>();

/**
 * Whether the store `identity` names is still the one at its root, by one
 * `stat`. An identity file that is gone or cannot be examined (sync
 * rewriting it, a disk not mounted) names no other store, so it stands.
 */
export function storeIdentityStands(identity: StoreIdentity): boolean {
  const now = fileStampNow(identity.file);
  return now === null || now === identity.stamp;
}

/**
 * The store at `root`. Another store can take the place of one a process
 * already read, so a known id is checked against its identity file; while
 * that file changed and names no readable store, the known one stays.
 */
function storeAt(root: string): StoreIdentity | null {
  const known = STORES.get(root) ?? null;
  if (known !== null && storeIdentityStands(known)) return known;
  // Stamped before the reading: a change during it makes the next call read again.
  const files = STORE_PARTITIONS.map((partition) => {
    const file = join(partitionDir(root, partition), STORE_IDENTITY_FILE);
    return { partition, file, stamp: fileStampNow(file) };
  });
  try {
    const { held, storeId } = heldPartitions(root);
    const from = files.find(({ partition }) => held.has(partition));
    if (storeId === null || from === undefined) return known;
    const read: StoreIdentity = { id: storeId, file: from.file, stamp: from.stamp };
    STORES.set(root, read);
    return read;
  } catch (err) {
    // A store of a newer format is not opened, but it names where this machine's state lies.
    if (err instanceof StoreFormatError && err.storeId !== null) {
      const stamp = files.find(({ file }) => file === err.path)?.stamp ?? null;
      const read: StoreIdentity = { id: err.storeId, file: err.path, stamp };
      STORES.set(root, read);
      return read;
    }
    return known;
  }
}

/** The configured store, or `null` while none exists. */
function configuredStore(configPath?: string): StoreIdentity | null {
  try {
    return storeAt(resolveConfiguredStoreRoot(configPath).root);
  } catch {
    return null;
  }
}

/** The id of the configured store, or `null` while none exists. */
export function configuredStoreId(configPath?: string): string | null {
  return configuredStore(configPath)?.id ?? null;
}

/** `<device state>`: the store's own state directory, or that of all stores. */
export function deviceStateDir(storeId: string | null): string {
  const source = processDirsEnv();
  return storeId === null ? storesStateDir(source) : deviceStateDirFor(storeId, source);
}

/** `<device state>/migration/local` of `storeId`'s device state. */
export function migrationLocalRoot(storeId: string | null): string {
  return join(deviceStateDir(storeId), MIGRATION_STATE_DIR, MIGRATION_LOCAL_DIR);
}

/**
 * The device-local folder that holds this machine's state once it is
 * switched: `<device state>/migration/local`.
 */
export function deviceLocalStateRoot(configPath?: string): string {
  return migrationLocalRoot(configuredStoreId(configPath));
}

/**
 * The key that names a vault's device-local folders (a fresh vault's
 * state, the automatic store migration's state): a digest of its resolved
 * path.
 */
export function vaultKey(vault: string): string {
  return createHash("sha256").update(resolve(vault)).digest("hex").slice(0, VAULT_KEY_CHARS);
}

/** The real path of `path` (links and junctions resolved), or `path` when it cannot be resolved. */
export function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Whether two vault paths name the same folder, by the platform's own
 * rules: case-insensitive on Windows, exact elsewhere, and on the host with
 * links and junctions resolved.
 */
export function sameVaultPath(
  a: string,
  b: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const rules = platform === "win32" ? "win32" : "posix";
  const host = platform === process.platform;
  const left = host ? realOrSelf(a) : a;
  const right = host ? realOrSelf(b) : b;
  return pathIsInsideOn(rules, left, right) && pathIsInsideOn(rules, right, left);
}

/** `fresh/<vault key>` of `vault`, below a device state directory. */
export function freshVaultRel(vault: string): string {
  return join(FRESH_STATE_DIR, vaultKey(vault));
}

/**
 * The device-local folder that holds the state of a vault with no `Brain/`
 * tree on a machine that is not switched: `<device state>/fresh/<key>`.
 */
export function freshVaultStateRoot(vault: string, configPath?: string): string {
  return join(deviceStateDir(configuredStoreId(configPath)), freshVaultRel(vault));
}

/**
 * Where the state of `vault` lives, by the one rule the writers follow
 * (`isStoreOnly`): a store-only machine keeps no state in the vault, a
 * vault with no `Brain/` tree included. `options` passes to the store-only
 * check, so a reader that must write nothing can ask it not to record a
 * newly observed switch.
 */
export function stateLayout(
  vault: string | null,
  configPath: string | undefined,
  options: StoreOnlyOptions = {},
): StateLayout {
  // The no-vault stand-in path (`noVaultRoot`) is no vault.
  const hasVault = vault !== null && vault.trim() !== "" && vault !== noVaultRoot();
  if (hasVault) {
    const mode: StoreOnlyMode = storeOnlyMode(
      { vault, ...(configPath !== undefined ? { configPath } : {}) },
      options,
    );
    if (!mode.storeOnly) return { kind: "vault", root: vault };
    if (mode.reason === "no-legacy-tree") {
      const { storeId, ...store } = layoutStore(configPath);
      const root = join(deviceStateDir(storeId), freshVaultRel(vault));
      return { kind: "fresh", root, storeId, ...store, vault };
    }
  }
  const { storeId, ...store } = layoutStore(configPath);
  return {
    kind: "local",
    root: migrationLocalRoot(storeId),
    storeId,
    ...store,
    vault: hasVault ? vault : null,
  };
}

/** The configured store in the fields a {@link StateLayout} carries. */
function layoutStore(configPath: string | undefined): {
  readonly storeId: string | null;
  readonly identity?: StoreIdentity;
} {
  const identity = configuredStore(configPath);
  return identity === null ? { storeId: null } : { storeId: identity.id, identity };
}

/** The location a {@link StateLayout} names. */
export function locationOf(layout: StateLayout): MachineStateLocation {
  return { relocated: layout.kind !== "vault", root: layout.root };
}

/**
 * Where the machine state of `vault` lives, without settling it: no
 * folder is adopted, seeded or restored, no switch is recorded and no
 * shard is recorded as seen. For read-only callers (the state inventory,
 * `o2b state status`, the migration plan) that must write nothing.
 */
export function peekMachineStateLocation(
  vault: string | null,
  configPath?: string,
): MachineStateLocation {
  return locationOf(peekStateLayout(vault, configPath));
}

/**
 * The layout decision of `vault` without settling it (see
 * {@link peekMachineStateLocation}): for a caller that also needs to
 * know what the settling lookup would move, without moving it.
 */
export function peekStateLayout(vault: string | null, configPath?: string): StateLayout {
  return withoutSeenRecording(() => stateLayout(vault, configPath, { persistSwitch: false }));
}

/** Forget the store ids this process read. For tests that recreate stores. */
export function forgetStateLayoutCache(): void {
  STORES.clear();
}
