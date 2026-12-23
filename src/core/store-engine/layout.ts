/**
 * The layout of a store and of its device-local state (FORMAT.md,
 * "Layout"): partitions, streams, shard keys, blobs, and where the state
 * directory of one store lies under an explicit stores state directory.
 * Pure path arithmetic; nothing here reads the process or the disk.
 */

import { createHash } from "node:crypto";
import { join, posix } from "node:path";

import {
  LEDGER_STREAM,
  STORE_BLOBS_DIR,
  STORE_PARTITIONS,
  STORE_SHARD_EXT,
  STORE_STREAMS,
} from "../store/constants.ts";
import { isUlid, isValidDeviceId, isWindowsReservedDeviceId } from "./ids.ts";

/**
 * The names of the store format that the engine reads: the format version,
 * the files, folders, partitions and streams of a store, the envelope
 * fields, the limits of a record and the record kinds the store layer
 * defines.
 */
export {
  AUTHORITY_FIELD,
  BLOB_REF_BYTES_KEY,
  BLOB_REF_KEY,
  BLOB_TEMP_PREFIX,
  COMPACTED_KIND,
  DEVICE_RETIRE_KIND,
  ENVELOPE_FIELDS,
  GC_HINT_EVERY,
  LEDGER_STREAM,
  SEEN_SHARDS_FILE,
  STORE_BLOBS_DIR,
  STORE_BLOB_MAX_BYTES,
  STORE_BODY_MAX_DEPTH,
  STORE_CLOCK_DIR,
  STORE_FORMAT_FILE,
  STORE_FORMAT_VERSION,
  STORE_IDENTITY_FILE,
  STORE_LINE_CAP_BYTES,
  STORE_LOCKS_DIR,
  STORE_PARTITIONS,
  STORE_RECORD_KINDS,
  STORE_RELOCATED_FILE,
  STORE_SHARD_EXT,
  STORE_STREAMS,
  STORE_TMP_DIR,
  isKnownStoreFormat,
} from "../store/constants.ts";

/** A partition of a store: `shared` or `private`. */
export type StorePartition = (typeof STORE_PARTITIONS)[number];

/** A stream of a partition. */
export type StoreStream = (typeof STORE_STREAMS)[number];

/** A stream, with the ledger name the `ledgers` stream needs. */
export interface StreamRef {
  readonly stream: StoreStream;
  readonly ledger?: string;
}

/** Ledger names: lowercase words joined by hyphens. */
export const LEDGER_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Months as `YYYY-MM`. */
export const SHARD_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Shard file names: a month, an optional compaction suffix, the extension. */
const SHARD_FILE_RE = new RegExp(
  `^\\d{4}-(0[1-9]|1[0-2])(\\.[a-z0-9][a-z0-9-]{0,39})?\\.${STORE_SHARD_EXT}$`,
);

/** Whether `name` is a shard file name (and not a sync tool's conflict copy). */
export function isShardFileName(name: string): boolean {
  return SHARD_FILE_RE.test(name) && !name.includes(".sync-conflict");
}

/**
 * Whether a device directory named `name` is read on `platform`: a valid
 * device id, and on Windows not a reserved name, which there names a
 * device rather than a directory.
 */
export function isReadableDeviceDir(
  name: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return isValidDeviceId(name) && !(platform === "win32" && isWindowsReservedDeviceId(name));
}

/** Whether `value` names a partition. */
export function isPartition(value: unknown): value is StorePartition {
  return (STORE_PARTITIONS as ReadonlyArray<unknown>).includes(value);
}

/** Directory of one partition. */
export function partitionDir(root: string, partition: StorePartition): string {
  return join(root, partition);
}

/**
 * Why `ref` is no reference to a stream of the store, or `null` when it is
 * one: a known stream, with a ledger name exactly when it is the ledgers
 * stream. The form of the ledger name is not judged here: a reader lists
 * no shard under a name of the wrong form.
 */
export function streamRefProblem(ref: unknown): string | null {
  if (typeof ref !== "object" || ref === null) return "is not an object";
  const { stream, ledger } = ref as Record<string, unknown>;
  if (typeof stream !== "string") return "needs a stream";
  if (!(STORE_STREAMS as ReadonlyArray<string>).includes(stream)) {
    return `names ${JSON.stringify(stream)}, which is not a stream of the store`;
  }
  if (stream === LEDGER_STREAM && typeof ledger !== "string") {
    return `needs a ledger name with the ${LEDGER_STREAM} stream`;
  }
  if (stream !== LEDGER_STREAM && ledger !== undefined) {
    return `takes no ledger name with the ${stream} stream`;
  }
  return null;
}

function streamSegments(ref: StreamRef): string[] {
  if (ref.stream === LEDGER_STREAM) {
    if (ref.ledger === undefined || !LEDGER_NAME_RE.test(ref.ledger)) {
      throw new Error(`the ${LEDGER_STREAM} stream needs a ledger name matching ${LEDGER_NAME_RE}`);
    }
    return [ref.stream, ref.ledger];
  }
  if (ref.ledger !== undefined) throw new Error(`stream ${ref.stream} takes no ledger name`);
  return [ref.stream];
}

/**
 * The shard path relative to its partition, always with `/` separators:
 * the form records (the `compacted` marker) use to name a shard.
 */
export function shardRelPath(ref: StreamRef, device: string, month: string): string {
  if (!isValidDeviceId(device)) throw new Error(`"${device}" is not a valid device id`);
  if (!SHARD_MONTH_RE.test(month)) throw new Error(`"${month}" is not a YYYY-MM month`);
  return posix.join(...streamSegments(ref), device, `${month}.${STORE_SHARD_EXT}`);
}

/**
 * Whether `rel` is a partition-relative shard key a reader may be handed:
 * `<stream>[/<ledger>]/<device>/<YYYY-MM>[.<suffix>].jsonl` with `/`
 * separators, a known stream, a ledger name only under the ledgers
 * stream, a readable device folder and a shard file name. An absolute or
 * parent-relative selector never matches.
 */
export function isShardKey(rel: string): boolean {
  if (typeof rel !== "string" || rel.includes("\\")) return false;
  const parts = rel.split("/");
  const stream = parts[0];
  if (!(STORE_STREAMS as ReadonlyArray<string>).includes(stream ?? "")) return false;
  const expected = stream === LEDGER_STREAM ? 4 : 3;
  if (parts.length !== expected) return false;
  if (stream === LEDGER_STREAM && !LEDGER_NAME_RE.test(parts[1]!)) return false;
  return isReadableDeviceDir(parts[expected - 2]!) && isShardFileName(parts[expected - 1]!);
}

const SHA256_RE = /^[0-9a-f]{64}$/;

/** Blob path inside a partition: `blobs/<sha[0:2]>/<sha>`. */
export function blobPath(partitionRoot: string, sha: string): string {
  if (!SHA256_RE.test(sha)) throw new Error(`"${sha}" is not a sha256 hex digest`);
  return join(partitionRoot, STORE_BLOBS_DIR, sha.slice(0, 2), sha);
}

/** The device-local state directory of store `storeId` under `storesStateDir`. */
export function deviceStateDirOf(storesStateDir: string, storeId: string): string {
  if (!isUlid(storeId)) throw new Error(`store id "${storeId}" is not a ULID`);
  return join(storesStateDir, storeId);
}

/** Folder of the per-machine held-partition markers, one file per root and partition. */
export const HELD_LEDGER_DIR = "held-partitions";

/** Folder of the per-root shard quarantine ledgers. */
export const SHARD_QUARANTINE_DIR = "shard-quarantine";

/** The sha256 hex of a resolved store root: the key device-local state uses for it. */
export function rootKey(resolvedRoot: string): string {
  return createHash("sha256").update(resolvedRoot).digest("hex");
}

/** The held-partition marker of `partition` of the store at `resolvedRoot`. */
export function heldMarkerPath(
  storesStateDir: string,
  resolvedRoot: string,
  partition: StorePartition,
): string {
  return join(
    storesStateDir,
    HELD_LEDGER_DIR,
    `${rootKey(resolvedRoot).slice(0, 32)}.${partition}`,
  );
}

/** The quarantine ledger of the store at `resolvedRoot`. */
export function quarantineLedgerPath(storesStateDir: string, resolvedRoot: string): string {
  return join(storesStateDir, SHARD_QUARANTINE_DIR, `${rootKey(resolvedRoot).slice(0, 32)}.json`);
}

/** File name of the verified-prefix memory, before the store-root key. */
const PREFIX_MEMORY_FILE = "verified-prefixes";

/** The verified-prefix memory of the store `storeId` at `resolvedRoot`. */
export function prefixMemoryPath(
  storesStateDir: string,
  storeId: string,
  resolvedRoot: string,
): string {
  return join(
    deviceStateDirOf(storesStateDir, storeId),
    `${PREFIX_MEMORY_FILE}-${rootKey(resolvedRoot).slice(0, 16)}.json`,
  );
}
