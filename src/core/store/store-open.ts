/**
 * Open an existing brain store, and describe it as a {@link StoreHandle}
 * the appender and reader work through.
 *
 * A partition is held on this machine when its folder carries the store
 * identity file (`store.json`, `{ "store_id": <ulid>, "format": 1 }`).
 * Opening never creates a store or a partition: a store is created only by
 * `o2b store init` (`store-init.ts`). A root that holds no partition is
 * refused with {@link NoStoreError}, so a writer on a second machine whose
 * sync has not delivered the store yet cannot mint a store id of its own.
 * The format document of the root and of every held partition is
 * refreshed (never downgraded).
 *
 * Partitions of two different stores under one root are refused by name.
 * In a vault's reserved store folder, a store root or partition folder that
 * is a link (or a junction) is refused with {@link LinkedVaultStoreFolderError}
 * (`safe-fs.ts`, {@link vaultStoreFolders}).
 *
 * The held partitions are sticky per machine (`held-ledger.ts`): the
 * writing open records them, and a partition this machine has held whose
 * identity file is now missing makes both opens refuse with
 * {@link HeldPartitionLostError}, so a protection reader fails closed
 * instead of reading a shared-only store.
 */

import { dirname } from "node:path";

import { processDirsEnv, type PlatformDirsEnv } from "../platform-dirs.ts";
import { isUsableLocalDeviceId } from "../config.ts";
import { lostHeldPartitions } from "./held-ledger.ts";
import { heldPartitions } from "./store-inspect.ts";
import type { StoreHandle } from "./store-handle.ts";
import { nativeStorePath, storesStateDir } from "./store-paths.ts";
import { newUlid } from "./ulid.ts";
import { adoptEngineHandle, engineHandleEntry, storeWriteAdmission } from "./appender.ts";
import { legacyStoreResources } from "./clock-floor.ts";
import { withLocalLock } from "./local-lock.ts";
import { processLockHeld } from "./process-lock.ts";
import { waitForRelocation } from "./relocation-marker.ts";
import {
  HeldPartitionLostError,
  openStore as openStoreEngine,
  LinkedVaultStoreFolderError,
  NoStoreError,
  RelocatedStoreUnavailableError,
  StoreIdentityError,
  StoreOpenError,
  type StoreInspection,
} from "../store-engine/index.ts";

/** The store engine's error classes, re-exported by name so both interfaces share one constructor. */
export {
  HeldPartitionLostError,
  LinkedVaultStoreFolderError,
  NoStoreError,
  RelocatedStoreUnavailableError,
  StoreIdentityError,
  StoreOpenError,
};
export type { StoreInspection };
export type { StoreHandle } from "./store-handle.ts";
export { heldPartitions, inspectStore, readStoreId } from "./store-inspect.ts";

export interface OpenStoreOptions {
  readonly root: string;
  readonly device: string;
  /** Platform source for the device-local directory (default: this process). */
  readonly dirs?: PlatformDirsEnv;
}

/**
 * {@link heldPartitions}, refused with {@link HeldPartitionLostError} when a
 * partition this machine has held no longer shows its identity file. The
 * open's rule, and the move's (`store-relocation.ts`): a store missing a
 * partition it held is neither opened nor moved.
 */
export function heldPartitionsChecked(root: string): ReturnType<typeof heldPartitions> {
  const found = heldPartitions(root);
  const lost = lostHeldPartitions(root, found.held);
  if (lost.length > 0) throw new HeldPartitionLostError(root, lost);
  return found;
}

/**
 * Open the store at `options.root` through the engine; throws
 * {@link NoStoreError} when it holds none. The returned descriptor is
 * the legacy shape; the engine handle behind it is adopted by the
 * appender adapter, so appends through the descriptor write through
 * that handle with this process's default resources.
 */
export function openStore(options: OpenStoreOptions): StoreHandle {
  if (!isUsableLocalDeviceId(options.device)) {
    throw new StoreOpenError(
      `the brain store needs a device id, got "${options.device}"; set device_id in the machine ` +
        `config or O2B_DEVICE_ID to lowercase letters, digits and hyphens`,
    );
  }
  const dirs = options.dirs ?? processDirsEnv();
  const descriptor: { -readonly [K in keyof StoreHandle]: StoreHandle[K] } = {
    root: options.root,
    storeId: "",
    device: options.device,
    deviceStateDir: "",
    partitions: new Set(),
  };
  const entry = engineHandleEntry(descriptor);
  const handle = openStoreEngine({
    root: nativeStorePath(options.root),
    storesStateDir: nativeStorePath(storesStateDir(dirs)),
    resources: legacyStoreResources(),
    now: () => entry.now(),
    prefixTrust: "off",
    device: options.device,
    withLock: (target, fn, budgetMs) => withLocalLock(target, fn, budgetMs),
    processLockHeld: (target) => processLockHeld(target),
    awaitProcessLock: (target) => waitForRelocation(dirname(target)),
    processId: process.pid,
    ...storeWriteAdmission(),
    nextRecordId: (physicalMs) => newUlid(physicalMs),
    onShardAppended: () => entry.afterShard?.(),
  });
  descriptor.storeId = handle.storeId;
  // The descriptor names the root it was found at, as the legacy open did:
  // the root handed in when no relocation was followed, else the final one.
  descriptor.root = handle.root === nativeStorePath(options.root) ? options.root : handle.root;
  descriptor.deviceStateDir = handle.deviceStateDir;
  descriptor.partitions = handle.partitions;
  adoptEngineHandle(descriptor, handle);
  return descriptor;
}
