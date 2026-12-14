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

import { readdirSync } from "node:fs";

import {
  initStore as initStoreEngine,
  StoreInitRefusal,
  type StoreInitRefusalReason,
} from "../store-engine/index.ts";
import {
  STORE_FORMAT_FILE,
  STORE_IDENTITY_FILE,
  STORE_PARTITIONS,
  type StorePartition,
} from "./constants.ts";
import { nativeStorePath, partitionDir, storesStateDir } from "./store-paths.ts";
import { heldPartitions, StoreIdentityError, StoreOpenError } from "./store-open.ts";
import { isUlid, newUlid } from "./ulid.ts";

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

/**
 * Entries of a partition folder that only a store writes: anything but the
 * format document and dot-prefixed names (temp files, sync tools' markers
 * such as `.stfolder`).
 */
function storeEntries(dir: string): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  return names.filter((name) => name !== STORE_FORMAT_FILE && !name.startsWith("."));
}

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

  let held: Set<StorePartition>;
  let heldId: string | null;
  try {
    ({ held, storeId: heldId } = heldPartitions(root));
  } catch (err) {
    if (err instanceof StoreIdentityError) throw new StoreInitRefusal("corrupt", err.message);
    if (err instanceof StoreOpenError) throw new StoreInitRefusal("mixed", err.message);
    throw err;
  }

  const missing = requested.filter((p) => !held.has(p));
  if (missing.length === 0) {
    throw new StoreInitRefusal(
      "exists",
      `a brain store already exists at ${root} (store id ${heldId}, partitions: ` +
        `${ordered([...held]).join(", ")}); nothing to create`,
    );
  }
  for (const partition of missing) {
    const dir = partitionDir(root, partition);
    const found = storeEntries(dir);
    if (found.length > 0) {
      throw new StoreInitRefusal(
        "partial",
        `${dir} holds store files (${found.slice(0, 3).join(", ")}) but no ` +
          `${STORE_IDENTITY_FILE}: the ${partition} partition's identity is missing. ` +
          "Let sync deliver it from a machine that holds the store, or restore it from a " +
          "backup; init does not guess the store id of existing records",
      );
    }
  }

  if (options.storeId !== undefined && !isUlid(options.storeId)) {
    throw new TypeError(`store id "${options.storeId}" is not a ULID`);
  }

  const result = initStoreEngine(
    { root: nativeStorePath(root), storesStateDir: nativeStorePath(storesStateDir()) },
    {
      ...(options.partitions !== undefined ? { partitions: options.partitions } : {}),
      ...(options.storeId !== undefined ? { storeId: options.storeId } : {}),
      newStoreId: () => newUlid(),
    },
  );
  return { ...result, root };
}
