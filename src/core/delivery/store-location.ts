/**
 * The report of where the brain store lives on this machine (design D12,
 * task 2.11) that `o2b store path` prints and `second_brain_status`
 * carries: the storage facts of `../store/store-location.ts` (the store
 * root, each partition, the device-local state directory) and the human
 * view's target folder, with the setting that put each there and whether
 * each exists. Assembled here, above storage, for both entries (design
 * Decision 2 of the change `decouple-storage-and-diagnostics`, "Digest
 * and status assembly"), so storage never imports the view.
 *
 * Nothing here creates, refreshes or repairs anything; a store that
 * cannot be read is described as far as possible and carries the reason
 * in {@link StoreLocationReport.error}.
 */

import {
  configuredStoreRootSource,
  isDirectory,
  storeLocationFacts,
  type DeviceStateLocation,
  type StoreLocationFacts,
  type StorePartitionLocation,
} from "../store/store-location.ts";
import type { StoreRootSource } from "../store/store-paths.ts";
import { resolveViewTargetFrom, ViewTargetError } from "../view/target.ts";

export type { DeviceStateLocation, StorePartitionLocation };

export interface ViewTargetLocation {
  /** The folder the human view is rendered into, or `null` when none is configured. */
  readonly path: string | null;
  /** `none`: neither the environment nor the machine config names a folder. */
  readonly origin: "env" | "config" | "default" | "none";
  readonly exists: boolean;
  /** Why the view writer cannot use the folder (it lies inside the store), or `null`. */
  readonly error: string | null;
}

export interface StoreLocationReport extends StoreLocationFacts {
  readonly viewTarget: ViewTargetLocation;
}

/** The human view's target folder for the store at `storeRoot`. */
export function describeViewTarget(source: StoreRootSource, storeRoot: string): ViewTargetLocation {
  try {
    const target = resolveViewTargetFrom(source, storeRoot, source.vault);
    if (target === null) return { path: null, origin: "none", exists: false, error: null };
    return {
      path: target.dir,
      origin: target.origin,
      exists: isDirectory(target.dir),
      error: null,
    };
  } catch (err) {
    if (!(err instanceof ViewTargetError)) throw err;
    return { ...err.target, exists: isDirectory(err.target.path), error: err.message };
  }
}

/** Describe the store `source` resolves to. Never throws for a store problem; see the module header. */
export function describeStoreLocation(source: StoreRootSource): StoreLocationReport {
  const facts = storeLocationFacts(source);
  return {
    root: facts.root,
    initialized: facts.initialized,
    storeId: facts.storeId,
    partitions: facts.partitions,
    deviceStateDir: facts.deviceStateDir,
    viewTarget: describeViewTarget(source, facts.root.path),
    error: facts.error,
  };
}

/**
 * {@link describeStoreLocation} for this process: the environment, the
 * machine config at `configPath` (default: the resolved config path) and
 * the configured vault, the same inputs `resolveConfiguredStoreRoot` reads.
 */
export function describeConfiguredStoreLocation(
  configPath?: string,
  vault?: string | null,
): StoreLocationReport {
  return describeStoreLocation(configuredStoreRootSource(configPath, vault));
}
