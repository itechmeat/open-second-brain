/**
 * A read-only description of where the brain store lives on this machine
 * (design D12, task 2.11): the store root, each partition and the
 * device-local state directory, with the setting that put each there and
 * whether each exists. These are the storage facts; the report `o2b store
 * path` prints and `second_brain_status` carries adds the human view's
 * target folder and is assembled in `../delivery/store-location.ts`
 * (design Decision 2 of the change `decouple-storage-and-diagnostics`). `o2b store path` prints it and `second_brain_status`
 * carries it, so no skill or agent has to know a path by heart.
 *
 * Nothing here creates, refreshes or repairs anything. A store that does
 * not exist yet is described with the paths it would use; a store that
 * cannot be read (a root inside the vault, a corrupt identity file,
 * partitions of two stores) is described as far as possible and carries
 * the reason in {@link StoreLocationReport.error}.
 */

import { statSync } from "node:fs";
import { homedir } from "node:os";

import { defaultConfigPath, discoverConfig, resolveVault } from "../config.ts";

import { STORE_PARTITIONS, type StorePartition } from "../store-engine/index.ts";
import { heldPartitions, readStoreId } from "./store-open.ts";
import { relocationOf, relocationUnavailableReason } from "./relocation-target.ts";
import {
  deviceStateDirFor,
  resolveStoreRoot,
  storesStateDir,
  StoreRootInsideVaultError,
  type StoreRootOrigin,
  type StoreRootSource,
} from "./store-paths.ts";
import { partitionDir } from "../store-engine/index.ts";

/** The environment variable that moves every state directory, the store's included. */
const STATE_HOME_ENV = "XDG_STATE_HOME";

export interface StorePartitionLocation {
  readonly name: StorePartition;
  readonly path: string;
  /** The partition carries the store identity file, so this machine holds it. */
  readonly held: boolean;
  readonly exists: boolean;
}

export interface DeviceStateLocation {
  /**
   * `store`: the directory of this store. `all-stores`: no store id is
   * known yet, so the directory that will hold the store's own is named.
   */
  readonly scope: "store" | "all-stores";
  readonly path: string;
  /** The state directory is moved only by the environment, never by the machine config. */
  readonly origin: Exclude<StoreRootOrigin, "config">;
  readonly exists: boolean;
}

/** Where the store lives, as storage knows it. */
export interface StoreLocationFacts {
  readonly root: {
    readonly path: string;
    readonly origin: StoreRootOrigin;
    readonly exists: boolean;
  };
  /** At least one partition holds a valid identity and all agree on it. */
  readonly initialized: boolean;
  readonly storeId: string | null;
  readonly partitions: ReadonlyArray<StorePartitionLocation>;
  readonly deviceStateDir: DeviceStateLocation;
  /** Why the store cannot be used as it is, or `null`. */
  readonly error: string | null;
}

/** Whether `path` is a directory; `false` for anything that cannot be read. */
export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Whether a single partition holds a readable identity; a corrupt one does not count. */
function holdsIdentity(dir: string): boolean {
  try {
    return readStoreId(dir) !== null;
  } catch {
    return false;
  }
}

/** Describe the store `source` resolves to. Never throws for a store problem; see the module header. */
export function storeLocationFacts(source: StoreRootSource): StoreLocationFacts {
  let root: { path: string; origin: StoreRootOrigin };
  let error: string | null = null;
  try {
    const resolved = resolveStoreRoot(source);
    root = { path: resolved.root, origin: resolved.origin };
  } catch (err) {
    if (!(err instanceof StoreRootInsideVaultError)) throw err;
    root = { path: err.root, origin: err.origin };
    error = err.message;
  }

  let storeId: string | null = null;
  if (error === null) {
    try {
      storeId = heldPartitions(root.path).storeId;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
  }
  // A moved root whose destination does not hold the store, or whose
  // relocation marker cannot be read: the store opens at neither root, and
  // the report says so rather than show the old root as the store. One
  // whose destination holds it (a `store_root` that names the recovery
  // copy, followed to the vault folder as the open follows it) is reported
  // at the root the store is opened at, with the partitions held there.
  let held: ReadonlySet<StorePartition> | null = null;
  if (error === null && storeId !== null) {
    const moved = relocationOf(root.path, storeId);
    if (moved.kind === "unavailable" || moved.kind === "unreadable") {
      error = relocationUnavailableReason(root.path, moved);
    } else if (moved.kind === "moved" && moved.to !== root.path) {
      // The open's own rule at the destination (`heldPartitions`), so the
      // report refuses what the open refuses there, a linked folder too.
      try {
        const there = heldPartitions(moved.to);
        if (there.storeId === storeId) {
          root = { ...root, path: moved.to };
          held = there.held;
        } else {
          error = relocationUnavailableReason(root.path, {
            kind: "unavailable",
            to: moved.to,
            found:
              there.storeId === null ? "no brain store" : `another brain store (${there.storeId})`,
          });
        }
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
    }
  }

  const partitions = STORE_PARTITIONS.map((name): StorePartitionLocation => {
    const path = partitionDir(root.path, name);
    return {
      name,
      path,
      held: error === null && (held !== null ? held.has(name) : holdsIdentity(path)),
      exists: isDirectory(path),
    };
  });

  // The test `stateBaseDir` uses to pick the path: set and non-empty.
  const stateHome = source.env[STATE_HOME_ENV];
  const stateOrigin = stateHome !== undefined && stateHome.length > 0 ? "env" : "default";
  const statePath = storeId === null ? storesStateDir(source) : deviceStateDirFor(storeId, source);
  return {
    root: { ...root, exists: isDirectory(root.path) },
    initialized: storeId !== null,
    storeId,
    partitions,
    deviceStateDir: {
      scope: storeId === null ? "all-stores" : "store",
      path: statePath,
      origin: stateOrigin,
      exists: isDirectory(statePath),
    },
    error,
  };
}

/**
 * The inputs {@link storeLocationFacts} reads for this process: the
 * environment, the machine config at `configPath` (default: the resolved
 * config path) and the vault the caller looks at (`null`: none; absent:
 * the configured one), the same inputs `resolveConfiguredStoreRoot`
 * reads.
 */
export function configuredStoreRootSource(
  configPath?: string,
  vault?: string | null,
): StoreRootSource {
  const path = configPath ?? defaultConfigPath();
  return {
    platform: process.platform,
    home: homedir(),
    env: process.env,
    config: discoverConfig(path).data,
    configPath: path,
    // The vault the caller looks at (`null`: none), else the configured one.
    vault: vault !== undefined ? vault : resolveVault(path),
  };
}

/** {@link storeLocationFacts} for this process ({@link configuredStoreRootSource}). */
export function configuredStoreLocationFacts(
  configPath?: string,
  vault?: string | null,
): StoreLocationFacts {
  return storeLocationFacts(configuredStoreRootSource(configPath, vault));
}
