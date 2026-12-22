/**
 * Create a store (`o2b store init`): the only code path that mints a
 * store id or writes an identity file. Writers never create a store.
 *
 * The location is checked lexically and the candidate id is drawn and
 * validated before any disk access; a held id or the winner of the
 * exclusive create always prevails over the candidate. Completion adds
 * the missing partitions with the held id. Refusals name their reason:
 * the store `exists`, a partition is `partial` (store files without an
 * identity file), the partitions are `mixed` (two store ids), or an
 * identity file is `corrupt`.
 */

import { closeSync, fsyncSync, openSync, readdirSync } from "node:fs";
import { join } from "node:path";

import {
  STORE_FORMAT_FILE,
  STORE_FORMAT_VERSION,
  STORE_IDENTITY_FILE,
  STORE_PARTITIONS,
} from "../store/constants.ts";
import { sleepSyncMs } from "./atomic.ts";
import { createFileOnce } from "./blob-write.ts";
import {
  StoreFormatError,
  StoreIdentityError,
  StoreInitRefusal,
  StoreOpenError,
} from "./errors.ts";
import { refreshFormatDoc } from "./format.ts";
import { heldPartitions, readStoreId, recordHeldPartitions } from "./identity.ts";
import { isUlid } from "./ids.ts";
import { partitionDir, type StorePartition } from "./layout.ts";
import { assertLocation } from "./open.ts";
import type { InitStoreOptions, InitStoreResult, StoreLocation } from "./types.ts";

/** Entries of a partition folder that only a store writes (anything but the format document and dot names). */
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

/** Flush a file and, best effort, its folder entry. */
function flush(path: string, dir: string): void {
  const fd = openSync(path, "r+");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    const dirFd = openSync(dir, "r");
    try {
      fsyncSync(dirFd);
    } finally {
      closeSync(dirFd);
    }
  } catch {
    // Windows cannot open a directory for fsync; NTFS journals the entry.
  }
}

/** How long the id of an identity file another init is still writing is waited for. */
const IDENTITY_READ_ATTEMPTS = 10;
const IDENTITY_READ_SLEEP_MS = 20;

/** The id in an identity file another process created (read again briefly before it counts as corrupt). */
function readWinnerId(dir: string): string {
  const path = join(dir, STORE_IDENTITY_FILE);
  for (let attempt = 1; ; attempt += 1) {
    try {
      const id = readStoreId(dir);
      if (id !== null) return id;
      if (attempt >= IDENTITY_READ_ATTEMPTS) {
        throw new StoreOpenError(`${path} vanished while init ran`);
      }
    } catch (err) {
      if (!(err instanceof StoreIdentityError)) throw err;
      if (attempt >= IDENTITY_READ_ATTEMPTS) {
        throw new StoreInitRefusal(
          "corrupt",
          `${path} was created by another store init but still holds no store id ` +
            `(${err.message}); that init may have stopped before writing it. If no init is ` +
            "running, remove the file and run `o2b store init` again",
        );
      }
    }
    sleepSyncMs(IDENTITY_READ_SLEEP_MS);
  }
}

/**
 * Create `dir`'s identity file for `storeId`. Returns the id the file
 * holds afterwards and whether this call wrote it. The temp file goes
 * into the store root, which is never synced, so a crash cannot leave it
 * in a partition folder that sync copies to other machines.
 */
function createIdentity(
  root: string,
  dir: string,
  storeId: string,
  processId: number,
): { readonly id: string; readonly won: boolean } {
  const path = join(dir, STORE_IDENTITY_FILE);
  const text = `${JSON.stringify({ store_id: storeId, format: STORE_FORMAT_VERSION })}\n`;
  const won = createFileOnce(path, Buffer.from(text, "utf8"), { tempDir: root, processId });
  if (!won) return { id: readWinnerId(dir), won };
  flush(path, dir);
  return { id: storeId, won };
}

function ordered(partitions: ReadonlyArray<StorePartition>): StorePartition[] {
  return STORE_PARTITIONS.filter((p) => partitions.includes(p));
}

/**
 * The refusals of an init, judged below candidate selection and shared
 * with the legacy open of this file's predecessor
 * (`src/core/store/store-init.ts`): a corrupt or mixed store, an
 * existing store holding every requested partition, and a requested
 * partition that holds store files without an identity file. Returns
 * the held partitions and the id they name when none of them refuses.
 */
export function initPreflight(
  root: string,
  requested: ReadonlyArray<StorePartition>,
): { readonly held: ReadonlySet<StorePartition>; readonly storeId: string | null } {
  let held: Set<StorePartition>;
  let heldId: string | null;
  try {
    ({ held, storeId: heldId } = heldPartitions(root));
  } catch (err) {
    if (err instanceof StoreIdentityError || err instanceof StoreFormatError) {
      throw new StoreInitRefusal("corrupt", err.message);
    }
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
  return { held, storeId: heldId };
}

/**
 * Create the store at `location`, or complete a half-created one.
 * `options.newStoreId` is called once and validated before any disk
 * access; a held id always prevails over its candidate.
 */
export function initStore(location: StoreLocation, options: InitStoreOptions): InitStoreResult {
  assertLocation(location);
  const { root, storesStateDir } = location;
  const requested = ordered(options.partitions ?? STORE_PARTITIONS);
  if (requested.length === 0) {
    throw new TypeError("store init needs at least one partition");
  }
  if (typeof options.newStoreId !== "function") {
    throw new TypeError("newStoreId must be a function");
  }
  const candidate = options.storeId ?? options.newStoreId();
  if (!isUlid(candidate)) {
    throw new TypeError(`store id "${String(candidate)}" is not a ULID`);
  }
  // Init holds no lock and consults no process: temporary names carry a
  // fresh random part (processId 0 below names none).
  const processId = 0;

  const { held, storeId: heldId } = initPreflight(root, requested);
  const missing = requested.filter((p) => !held.has(p));

  let storeId = heldId ?? candidate;
  const created: StorePartition[] = [];
  for (const partition of missing) {
    let identity: { readonly id: string; readonly won: boolean };
    try {
      identity = createIdentity(root, partitionDir(root, partition), storeId, processId);
    } catch (err) {
      if (err instanceof StoreIdentityError || err instanceof StoreFormatError) {
        throw new StoreInitRefusal("corrupt", err.message);
      }
      throw err;
    }
    const { id: winner, won } = identity;
    if (won) created.push(partition);
    if (heldId === null && partition === missing[0]) storeId = winner;
    else if (winner !== storeId) {
      throw new StoreInitRefusal(
        "mixed",
        `${partitionDir(root, partition)} was given store id ${winner} while init ran, ` +
          `but the store id is ${storeId}; keep one store per root`,
      );
    }
  }

  refreshFormatDoc(root);
  for (const partition of requested) refreshFormatDoc(partitionDir(root, partition));

  const after = heldPartitions(root);
  const absent = requested.filter((p) => !after.held.has(p));
  if (after.storeId !== storeId || absent.length > 0) {
    throw new StoreOpenError(
      `store init at ${root} did not leave the expected store (id ${storeId}, missing: ` +
        `${absent.join(", ") || "none"}); run it again`,
    );
  }
  recordHeldPartitions(storesStateDir, root, after.held);
  return {
    status: heldId === null && created.includes(missing[0]!) ? "created" : "completed",
    root,
    storeId,
    created,
    partitions: ordered([...after.held]),
  };
}
