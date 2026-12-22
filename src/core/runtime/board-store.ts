/**
 * The store of the task board, for one configuration: what a command, a
 * tool or a hook hands to the board, which resolves no store itself. The
 * source reads nothing until one of its three questions is asked, and each
 * answers something the others cannot: a look creates and refreshes
 * nothing, a writer is opened and its identity checked, and the root is
 * known when no store can be opened. It imports no file of the board, whose
 * type `BoardStoreSource` it answers by structure.
 */

import { resolveDeviceId } from "../config.ts";
import { storeFor } from "../store/dual-write.ts";
import { assertStoreIdentityForWrite } from "../store/store-identity.ts";
import { inspectStore, NoStoreError, type StoreHandle } from "../store/store-open.ts";
import { deviceStateDirFor, resolveConfiguredStoreRoot } from "../store/store-paths.ts";

/** What {@link boardStoreSource} makes. */
export interface ConfiguredBoardStore {
  readonly look: () => { readonly store: StoreHandle | null } | { readonly error: unknown };
  readonly openWriter: (vault: string | null) => StoreHandle | null;
  readonly root: (vault: string | null) => string;
  readonly configPath: string | undefined;
}

/**
 * A handle built from a read-only inspection of the store `configPath`
 * names, which creates and refreshes nothing; `null` when there is no store
 * or no device id; the store's own error when it exists and cannot be
 * inspected, and the error of a device id that cannot be resolved.
 */
function look(
  configPath: string | undefined,
): { readonly store: StoreHandle | null } | { readonly error: unknown } {
  let store: StoreHandle | null = null;
  try {
    const found = inspectStore(resolveConfiguredStoreRoot(configPath).root);
    if (found === null) return { store: null };
    store = {
      root: found.root,
      storeId: found.storeId,
      device: "",
      deviceStateDir: deviceStateDirFor(found.storeId),
      partitions: found.partitions,
    };
  } catch (error) {
    return { error };
  }
  let device: string;
  try {
    device = resolveDeviceId(configPath);
  } catch (error) {
    // A device identity that cannot be resolved (an unreadable machine
    // config) is its own error, never "no store".
    return { error };
  }
  return { store: device === "" ? null : { ...store, device } };
}

/** The store opened for a write of `vault`, its identity checked, or `null` when there is none. */
function openWriter(vault: string | null, configPath: string | undefined): StoreHandle | null {
  const device = resolveDeviceId(configPath);
  try {
    const store = storeFor(device, { vault, ...(configPath !== undefined ? { configPath } : {}) });
    assertStoreIdentityForWrite(store.root, store.storeId, device);
    return store;
  } catch (err) {
    if (err instanceof NoStoreError) return null;
    throw err;
  }
}

/** The board's store under the configuration at `configPath` (`undefined`: the machine's own). */
export function boardStoreSource(configPath: string | undefined): ConfiguredBoardStore {
  return Object.freeze({
    look: () => look(configPath),
    openWriter: (vault: string | null) => openWriter(vault, configPath),
    root: (vault: string | null) => resolveConfiguredStoreRoot(configPath, vault ?? undefined).root,
    configPath,
  });
}
