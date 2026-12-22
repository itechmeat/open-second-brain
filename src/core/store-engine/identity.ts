/**
 * Store identity as an open reads it (FORMAT.md, "Layout"): a partition is
 * held while its folder carries the identity file, every held partition
 * names the same store id, and a partition this machine once held whose
 * identity file is gone makes the store unopenable (fail closed). The
 * held-partition markers are read from the explicit stores state
 * directory, never from the process.
 */

import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { STORE_FORMAT_VERSION, STORE_IDENTITY_FILE, STORE_PARTITIONS } from "../store/constants.ts";
import {
  LinkedVaultStoreFolderError,
  StoreFormatError,
  StoreIdentityError,
  StoreOpenError,
} from "./errors.ts";
import { isUlid } from "./ids.ts";
import { publishText } from "./atomic.ts";
import { heldMarkerPath, partitionDir, type StorePartition } from "./layout.ts";
import { firstLinkedFolder, vaultStoreFolders } from "./safe-fs.ts";

/**
 * The store id in a partition's identity file; `null` when the partition is
 * not held. A format this release does not know is refused here, so no
 * open, append or init goes past it; a file without the field is of the
 * present format.
 */
export function readStoreId(dir: string): string | null {
  let text: string;
  try {
    text = readFileSync(join(dir, STORE_IDENTITY_FILE), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new StoreIdentityError(`${join(dir, STORE_IDENTITY_FILE)} is not valid JSON`);
  }
  const format =
    typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "format") : undefined;
  if (format !== undefined && !(typeof format === "number" && format <= STORE_FORMAT_VERSION)) {
    throw new StoreFormatError(join(dir, STORE_IDENTITY_FILE), format);
  }
  // Valid JSON that is no object (`null`, a number) carries no store id either.
  const id = typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, "store_id") : null;
  if (!isUlid(id)) {
    throw new StoreIdentityError(`${join(dir, STORE_IDENTITY_FILE)} carries no valid store_id`);
  }
  return id;
}

/**
 * The partitions under `root` that carry an identity file, and the one
 * store id they share. Throws when they belong to different stores, when
 * `root` is no directory, and when a reserved vault store folder is a link.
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
  // POSIX answers the partition reads below with ENOTDIR for a root that is
  // a file, Windows with ENOENT, which would read as "no store yet".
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
 * Record that this machine holds `partitions` of the store at `root`, in
 * the explicit stores state directory. Never throws: the markers only
 * make a lost identity file fail closed, and the next open records again.
 */
export function recordHeldPartitions(
  storesStateDir: string,
  root: string,
  partitions: Iterable<StorePartition>,
): void {
  const resolved = resolve(root);
  for (const partition of partitions) {
    const marker = heldMarkerPath(storesStateDir, resolved, partition);
    if (existsSync(marker)) continue;
    try {
      mkdirSync(dirname(marker), { recursive: true });
      publishText(marker, `${resolved}\n`);
    } catch {
      // The next open records again.
    }
  }
}

/**
 * The partitions this machine has held at `root`, by the markers under
 * `storesStateDir`, that `held` lacks, in partition order. Empty when the
 * store shows every partition, without reading the markers.
 */
export function lostHeldPartitions(
  storesStateDir: string,
  root: string,
  held: ReadonlySet<StorePartition>,
): StorePartition[] {
  if (STORE_PARTITIONS.every((p) => held.has(p))) return [];
  const resolved = resolve(root);
  return STORE_PARTITIONS.filter(
    (p) => !held.has(p) && existsSync(heldMarkerPath(storesStateDir, resolved, p)),
  );
}
