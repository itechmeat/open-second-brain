/**
 * Create a brain store (`o2b store init`): the only code path that mints
 * a store id or writes an identity file.
 *
 * Writers never create a store. A store is created once, on one machine,
 * by an explicit command; every other machine receives its partitions
 * through sync. That rules out the race in which a second machine whose
 * sync has not delivered `shared/store.json` yet would mint a store id of
 * its own.
 *
 * The creation itself lives in the store engine (`src/core/store-engine/`)
 * and is reached through this file's old signature. The refusals keep
 * their legacy order here: an existing store, a partial partition and a
 * malformed supplied id are judged before the engine draws its
 * candidate, so a caller that sees `exists` for a bad id sees the same
 * answer it always did.
 */

import {
  initPreflight,
  initStore as initStoreEngine,
  isUlid,
  StoreInitRefusal,
  type StoreInitRefusalReason,
} from "../store-engine/index.ts";
import { STORE_PARTITIONS, type StorePartition } from "../store-engine/index.ts";
import { nativeStorePath, storesStateDir, type StateDirs } from "./store-paths.ts";
import { newUlid } from "./ulid.ts";

/** The store engine's error class, re-exported by name so both interfaces share one constructor. */
export { StoreInitRefusal };
export type { StoreInitRefusalReason };

export interface InitStoreOptions {
  readonly root: string;
  /** Partitions this machine holds (default: all of them). */
  readonly partitions?: ReadonlyArray<StorePartition>;
  /**
   * The id a new store takes (default: a fresh ULID). Ignored when a
   * partition already names the store.
   */
  readonly storeId?: string;
  /** The state folders of the machine (default: this process's). */
  readonly dirs?: StateDirs;
}

export interface InitStoreResult {
  /** `created`: a new store id; `completed`: missing partitions added to a held store. */
  readonly status: "created" | "completed";
  readonly root: string;
  readonly storeId: string;
  /** Partitions whose identity file this run wrote. */
  readonly created: ReadonlyArray<StorePartition>;
  /** Partitions held after this run. */
  readonly partitions: ReadonlyArray<StorePartition>;
}

/**
 * Why init refused: the store `exists`; a partition is `partial` (store
 * files without an identity file); the partitions are `mixed` (two store
 * ids); an identity file is `corrupt` (it holds no valid store id).
 */

function ordered(partitions: ReadonlyArray<StorePartition>): StorePartition[] {
  return STORE_PARTITIONS.filter((p) => partitions.includes(p));
}

/** Create the store at `options.root`, or complete a half-created one. */
export function initStore(options: InitStoreOptions): InitStoreResult {
  const { root } = options;
  const requested = ordered(options.partitions ?? STORE_PARTITIONS);
  if (requested.length === 0) {
    throw new TypeError("store init needs at least one partition");
  }

  // The shared refusals (exists, partial, mixed, corrupt), judged here
  // before the supplied id, exactly as the legacy init judged them: a
  // caller that saw `exists` for a bad id sees the same answer.
  const preflight = initPreflight(nativeStorePath(root), requested);

  if (options.storeId !== undefined && !isUlid(options.storeId)) {
    throw new TypeError(`store id "${options.storeId}" is not a ULID`);
  }

  // A completion already knows the store id it completes, so no id is
  // drawn for it (the legacy init drew one only for a new store); the held
  // id prevails over a supplied one either way.
  const storeId = preflight.storeId ?? options.storeId;
  const result = initStoreEngine(
    { root: nativeStorePath(root), storesStateDir: nativeStorePath(storesStateDir(options.dirs)) },
    {
      ...(options.partitions !== undefined ? { partitions: options.partitions } : {}),
      ...(storeId !== undefined ? { storeId } : {}),
      newStoreId: () => newUlid(),
    },
  );
  return { ...result, root };
}
