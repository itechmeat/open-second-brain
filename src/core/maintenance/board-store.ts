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
import { DEVICE_ID_ENV, readerRequestRuns } from "../paths/index.ts";
import { callerEnv } from "../runtime/index.ts";
import { storeFor } from "../store/dual-write.ts";
import { assertStoreIdentityForWrite } from "../store/store-identity.ts";
import { inspectStore, type StoreHandle } from "../store/store-open.ts";
import { NoStoreError } from "../store-engine/index.ts";
import { deviceStateDirFor, resolveConfiguredStoreRoot } from "../store/store-paths.ts";
import type { TopicsGroupsOf } from "../topics/index.ts";

/** What {@link boardStoreSource} makes. */
export interface ConfiguredBoardStore {
  readonly look: () => { readonly store: StoreHandle | null } | { readonly error: unknown };
  readonly openWriter: (vault: string | null) => StoreHandle | null;
  readonly root: (vault: string | null) => string;
  readonly configPath: string | undefined;
  /** The fold of the topics, which the board reads in synchronous calls. */
  readonly foldTopics: TopicsGroupsOf<"fold">["foldTopics"];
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
  // The empty id switches the board off, but for a request that may only read
  // it can also say that none was made yet: the topics are read without one,
  // and there is no board shard of this device to miss.
  const off = device === "" && (callerEnv()[DEVICE_ID_ENV] === "" || !readerRequestRuns());
  return { store: off ? null : { ...store, device } };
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

/**
 * The read-only look alone, for a caller that needs no topic: it loads
 * nothing of them.
 */
export function boardStoreLook(configPath: string | undefined): Pick<ConfiguredBoardStore, "look"> {
  return Object.freeze({ look: () => look(configPath) });
}

/**
 * The board's store under the configuration at `configPath` (`undefined`:
 * the machine's own), with the fold of the topics loaded.
 */
export async function boardStoreSource(
  configPath: string | undefined,
): Promise<ConfiguredBoardStore> {
  const { openTopics } = await import("../topics/index.ts");
  const topics = await openTopics().fold();
  return boardStoreWith(configPath, { foldTopics: topics.foldTopics });
}

/** The same for a caller that holds the fold of the topics already. */
export function boardStoreWith(
  configPath: string | undefined,
  { foldTopics }: Pick<ConfiguredBoardStore, "foldTopics">,
): ConfiguredBoardStore {
  return Object.freeze({
    look: () => look(configPath),
    openWriter: (vault: string | null) => openWriter(vault, configPath),
    root: (vault: string | null) => resolveConfiguredStoreRoot(configPath, vault ?? undefined).root,
    configPath,
    foldTopics,
  });
}
