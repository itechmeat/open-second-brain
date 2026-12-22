/**
 * Looking at a store without opening it for writing: the store id of
 * one partition, the partitions a root holds under one id, and the
 * inspection a read-only caller (the doctor, the store-only check)
 * asks for. It lives apart from the legacy open so that the state
 * layout, which asks these questions while settling, need no edge to
 * the open or its writer.
 */

import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  inspectStore as inspectEngineStore,
  LinkedVaultStoreFolderError,
  StoreIdentityError,
  StoreOpenError,
  type StoreInspection,
} from "../store-engine/index.ts";
import {
  STORE_FORMAT_VERSION,
  STORE_IDENTITY_FILE,
  STORE_PARTITIONS,
  type StorePartition,
} from "./constants.ts";
import { firstLinkedFolder, vaultStoreFolders } from "./safe-fs.ts";
import { nativeStorePath, partitionDir, storesStateDir } from "./store-paths.ts";
import { isUlid } from "./ulid.ts";

/**
 * The store id in a partition's identity file; `null` when the partition is
 * not held. A format this release does not know is refused, as the engine
 * refuses it (`store-engine/identity.ts`).
 */
export function readStoreId(dir: string): string | null {
  let text: string;
  try {
    text = readFileSync(join(dir, STORE_IDENTITY_FILE), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  let parsed: { store_id?: unknown; format?: unknown };
  try {
    parsed = JSON.parse(text) as { store_id?: unknown; format?: unknown };
  } catch {
    throw new StoreIdentityError(`${join(dir, STORE_IDENTITY_FILE)} is not valid JSON`);
  }
  const { format } = parsed;
  if (format !== undefined && !(typeof format === "number" && format <= STORE_FORMAT_VERSION)) {
    throw new StoreOpenError(
      `${join(dir, STORE_IDENTITY_FILE)} names store format ${JSON.stringify(format)}, which this ` +
        `release does not know (it knows format ${STORE_FORMAT_VERSION}), so the store is not ` +
        "opened and nothing was written to it; update Open Second Brain on this machine",
    );
  }
  if (!isUlid(parsed.store_id)) {
    throw new StoreIdentityError(`${join(dir, STORE_IDENTITY_FILE)} carries no valid store_id`);
  }
  return parsed.store_id;
}

/**
 * The partitions under `root` that carry an identity file, and the one
 * store id they share. Throws {@link StoreOpenError} when they belong to
 * different stores, and {@link LinkedVaultStoreFolderError} when `root` is a
 * vault's reserved store folder and it or a partition folder is a link.
 * The one rule of which partitions count as held, for the read-only open,
 * the writing open and `store init`.
 */
export function heldPartitions(root: string): {
  held: Set<StorePartition>;
  storeId: string | null;
} {
  const linked = firstLinkedFolder(
    vaultStoreFolders(
      root,
      STORE_PARTITIONS.map((partition) => partitionDir(root, partition)),
    ),
  );
  if (linked !== null) throw new LinkedVaultStoreFolderError(linked);
  // A root that exists but is not a directory holds no store and never
  // will. Said here, because the partition reads below cannot: POSIX
  // answers them with ENOTDIR, but Windows answers ENOENT, which would
  // read as "no store yet, run init".
  if (statSync(root, { throwIfNoEntry: false })?.isDirectory() === false) {
    throw new StoreOpenError(
      `the brain store root ${root} is not a directory; move the file away or point ` +
        "the store root at a directory",
    );
  }
  const ids = new Map<StorePartition, string>();
  for (const partition of STORE_PARTITIONS) {
    const id = readStoreId(partitionDir(root, partition));
    if (id !== null) ids.set(partition, id);
  }
  if (new Set(ids.values()).size > 1) {
    throw new StoreOpenError(
      `the partitions under ${root} belong to different stores (${[...ids]
        .map(([p, id]) => `${p}: ${id}`)
        .join(", ")}); keep one store per root`,
    );
  }
  const first = ids.values().next();
  return { held: new Set(ids.keys()), storeId: first.done === true ? null : first.value };
}

/**
 * Look at the store at `root` without creating or refreshing anything:
 * `null` when no partition holds an identity file. Throws
 * {@link StoreOpenError} when the partitions belong to different stores,
 * or a partition this machine has held lost its identity file. For
 * read-only callers (doctor); writers use the writable open. The store
 * engine inspects, with this process's stores state directory.
 */
export function inspectStore(root: string): StoreInspection | null {
  return inspectEngineStore({
    root: nativeStorePath(root),
    storesStateDir: nativeStorePath(storesStateDir()),
  });
}
