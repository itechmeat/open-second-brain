/**
 * The shard reader of the brain store (design D3, task 1.5).
 *
 * Reads one shard from a byte offset (the index resumes from the offset
 * it stored), parses and verifies every line, and returns the records with
 * the diagnostics a doctor reports:
 *
 *  - An incomplete last line (no newline yet) or a last line that fails
 *    verification is NOT consumed: `nextOffset` stops before it, so the
 *    next read retries it once the sync tool has delivered the rest. It is
 *    never treated as deleted, and it is reported only as a pending tail.
 *  - A middle line that fails verification is skipped and reported.
 *  - A record with an unknown format version is skipped and reported.
 *  - A `compacted` record is returned like any other and its shard lists
 *    are collected, so a caller can tell a replaced shard from a missing one.
 *  - A record whose body is a blob reference gets its body from the blob
 *    when the blob is present and verifies; otherwise the record is
 *    returned with its body pending, to be filled in on a later read. A
 *    blob that verifies but does not hold the record's body (not a JSON
 *    object, not canonical, a different length than the reference says)
 *    can never change, since its name fixes its content: the record is
 *    skipped and reported as a corrupt line.
 *  - A record whose `device` is not the device directory its shard sits
 *    in is skipped and reported as a corrupt line: only that device
 *    writes there.
 *
 * The shard is read in bounded chunks, never whole. A run of bytes longer
 * than the line-size cap without a newline can never be a record (the
 * writer refuses such a line), so it is reported as a corrupt line and
 * consumed, never held back as a pending tail.
 *
 * The scan itself lives in the store engine (`src/core/store-engine/`),
 * which reads exactly the path it is given and changes no state. This file
 * keeps the old signatures as adapters over the engine's path reads: they
 * pass this process's stores state directory and the legacy prefix trust
 * (`verified-prefixes.ts`), and raise the clock floor of the store the
 * shard belongs to before each record is handed on (`clock-floor.ts`), as
 * a read here always did.
 */

import { dirname } from "node:path";

import {
  compareHlc,
  noteObservedClock as noteEngineFloor,
  parseHlc,
  readShardFile,
  scanShardFile,
  type Compaction,
  type Hlc,
  type ReadRecord,
  type RecordBody,
  type ShardDiagnostic,
  type ShardFileOptions,
  type ShardRead,
  type ShardScan,
} from "../store-engine/index.ts";
import { BLOB_REF_KEY } from "../store-engine/index.ts";
import { readBlob } from "./blobs.ts";
import { legacyFloorStore, legacyStoreResources, noteRootClock } from "./clock-floor.ts";
import { BODY_TOO_DEEP_REASON, bodyChecksum, bodyTooDeep } from "./envelope.ts";
import { nativeStorePath, storesStateDir, type StateDirs } from "./store-paths.ts";
import { legacyPrefixTrust } from "./verified-prefixes.ts";

export type {
  BodyState,
  Compaction,
  ReadRecord,
  ShardDiagnostic,
  ShardDiagnosticKind,
  ShardRead,
  ShardScan,
} from "../store-engine/index.ts";

export interface ReadShardOptions {
  /** Byte offset to start from (default 0); must be the start of a line. */
  readonly offset?: number;
  /**
   * The shard's partition directory, to resolve blob references (without it
   * blob bodies stay pending) and to refuse a shard reached through a linked
   * folder below it.
   */
  readonly partitionRoot?: string;
  /**
   * A byte limit: nothing at or after it is read, as if the shard ended
   * there (a boundary a caller recorded, `read/shards-from.ts`). A line
   * that ends exactly at the limit is read; one that crosses it is not.
   * A shard shorter than the limit is read to its end.
   */
  readonly until?: number;
  /** The state folders the quarantine and the clock floor lie in (default: this process's). */
  readonly dirs?: StateDirs | undefined;
  readonly passOver?: PassOver;
}

/**
 * The clock of a line the caller would drop unseen, or `null` to have the
 * line parsed. Asked by {@link scanShard} for the lines of a verified
 * prefix alone; the clock it answers raises the receive floor as if the
 * record had been read (the engine's `PassOverLine` says which lines may
 * be answered for).
 */
export type PassOver = (text: string, shardDevice: string | null) => string | null;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Outcome of {@link readBlobBody}. */
export type BlobBodyRead =
  | { readonly status: "ok"; readonly body: RecordBody }
  /** Absent, or not (yet) hashing to its name: a sync tool may still deliver it. */
  | { readonly status: "pending" }
  /** Hashes to its name but is not the record's body; it can never change. */
  | { readonly status: "invalid"; readonly reason: string };

/**
 * The body a blob reference points at: blob `sum` in the partition at
 * `partitionRoot`, parsed and checked to be the canonical JSON of a plain
 * object whose checksum is `sum`. `bytes`, when given, is the length the
 * reference promises. Never throws for what the blob holds.
 */
export function readBlobBody(partitionRoot: string, sum: string, bytes?: number): BlobBodyRead {
  const blob = readBlob(partitionRoot, sum, bytes);
  if (blob.status !== "ok") return { status: "pending" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(blob.text);
  } catch {
    return { status: "invalid", reason: `blob ${sum} is not valid JSON` };
  }
  if (!isPlainObject(parsed) || BLOB_REF_KEY in parsed) {
    return { status: "invalid", reason: `blob ${sum} does not hold a record body (a JSON object)` };
  }
  // Before the checksum: its canonical JSON walks the body recursively.
  if (bodyTooDeep(parsed))
    return { status: "invalid", reason: `blob ${sum}: ${BODY_TOO_DEEP_REASON}` };
  if (bodyChecksum(parsed) !== sum) {
    return { status: "invalid", reason: `blob ${sum} does not hold the canonical JSON of a body` };
  }
  return { status: "ok", body: parsed };
}

/** The engine's path-read options for a legacy read. */
function fileOptions(options: ReadShardOptions): ShardFileOptions {
  const trust = legacyPrefixTrust();
  return {
    ...(options.offset !== undefined ? { offset: options.offset } : {}),
    ...(options.until !== undefined ? { until: options.until } : {}),
    ...(options.partitionRoot !== undefined
      ? { partitionRoot: nativeStorePath(options.partitionRoot) }
      : {}),
    storesStateDir: nativeStorePath(storesStateDir(options.dirs)),
    ...(trust !== undefined ? { trust } : {}),
  };
}

/**
 * The receive rule of one scan, called with the stamp of each record
 * before the record is handed on: the newest stamp read so far raises the
 * floor of the store the partition belongs to, so a write the caller makes
 * for the record (or after a throw) orders after it. Without a partition
 * there is no store to raise.
 */
function receiver({ partitionRoot, dirs }: ReadShardOptions): (hlc: string) => void {
  if (partitionRoot === undefined) return () => {};
  const root = dirname(nativeStorePath(partitionRoot));
  let store: ReturnType<typeof legacyFloorStore> = null;
  let newest: Hlc | null = null;
  return (hlc) => {
    const clock = parseHlc(hlc);
    const newer = clock !== null && (newest === null || compareHlc(clock, newest) > 0);
    if (newer) {
      newest = clock;
      noteRootClock(root, clock);
    }
    if (store === null && newest !== null) {
      // Looked up until the root names one store id, so a record read after
      // its identity appears raises that store's floor before it is handed on.
      store = legacyFloorStore(root, dirs);
      if (store !== null) noteEngineFloor(legacyStoreResources(), store, newest);
    } else if (newer && store !== null) noteEngineFloor(legacyStoreResources(), store, clock);
  };
}

/**
 * Receive the clock `hlc` of a record that this machine read before and a
 * memory answers for now (`prefix-yield.ts`), as if its line had been read.
 */
export function noteReadClock(options: ReadShardOptions, hlc: string): void {
  receiver(options)(hlc);
}

/**
 * What a function of a reader's caller threw, on its way out of a shard
 * scan. A reader names a shard as unreadable for any failure of a scan;
 * a caller's error says nothing about the shard, so it is carried past
 * that and thrown as it was ({@link rethrowCaller}).
 */
class CallerThrow {
  constructor(readonly cause: unknown) {}
}

/** Run a function of the caller inside a scan; pair it with {@link rethrowCaller}. */
export function fromCaller<T>(fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    throw new CallerThrow(err);
  }
}

/** Throw what the caller's function threw, when `err` carries it; return for a fault of the shard. */
export function rethrowCaller(err: unknown): void {
  if (err instanceof CallerThrow) throw err.cause;
}

/** Read and verify the shard at `path` from `options.offset`. */
export function readShard(path: string, options: ReadShardOptions = {}): ShardRead {
  if (options.partitionRoot === undefined)
    return readShardFile(nativeStorePath(path), fileOptions(options));
  const records: ReadRecord[] = [];
  const scan = scanShard(path, options, (record) => {
    records.push(record);
  });
  return {
    records,
    diagnostics: scan.diagnostics,
    compactions: scan.compactions,
    nextOffset: scan.nextOffset,
    pendingTailBytes: scan.pendingTailBytes,
    size: scan.size,
  };
}

/**
 * {@link readShard} one record at a time: `onRecord` gets each verified
 * record, in file order, as its line is read, and the read keeps none of
 * them. A caller that needs only part of each record (its id and
 * checksum, its mark) never holds the whole shard: a store's busiest
 * shard can hold every record a migration imported.
 */
export function scanShard(
  path: string,
  options: ReadShardOptions,
  onRecord: (record: ReadRecord) => void,
): ShardScan {
  const receive = receiver(options);
  const { passOver } = options;
  return scanShardFile(
    nativeStorePath(path),
    {
      ...fileOptions(options),
      ...(passOver !== undefined
        ? {
            passOver: (text, shardDevice) => {
              const hlc = passOver(text, shardDevice);
              if (hlc === null) return false;
              receive(hlc);
              return true;
            },
          }
        : {}),
    },
    (record) => {
      receive(record.record.hlc);
      onRecord(record);
    },
  );
}

/**
 * Why a read of a whole shard misses records it holds, or `null` when it
 * saw every record: a record whose body is a blob that has not arrived, a
 * bad line in the middle (anything but a write torn by a crash), a record
 * of a newer format, a shard that is no regular file. The held-back last
 * line is not a gap: it is an append still arriving (FORMAT.md,
 * "Reading"), and no machine has read it as a record yet. A reader whose
 * answer decides a protection treats a shard with a gap as unseen.
 */
export function shardReadGap(read: ShardRead): string | null {
  return gapText(
    read.records.filter((r) => r.bodyState === "pending" && r.quarantined !== true).length,
    read.diagnostics,
  );
}

/** {@link shardReadGap} of a streamed read ({@link scanShard}). */
export function shardScanGap(scan: ShardScan): string | null {
  return gapText(scan.pending, scan.diagnostics);
}

function gapText(pending: number, diagnostics: ReadonlyArray<ShardDiagnostic>): string | null {
  const reasons: string[] = [];
  if (pending > 0) {
    reasons.push(
      pending === 1
        ? "a record whose body is a blob that has not arrived yet"
        : `${pending} records whose bodies are blobs that have not arrived yet`,
    );
  }
  for (const d of diagnostics) {
    if (d.torn === true || d.quarantined === true) continue;
    reasons.push(`${d.kind} at byte ${d.offset}: ${d.reason}`);
  }
  return reasons.length === 0 ? null : reasons.join("; ");
}

/**
 * The partition-relative paths of every shard the given compactions
 * replaced. A known shard that has disappeared and is in this set was
 * compacted away, not lost.
 */
export function replacedShards(compactions: Iterable<Compaction>): ReadonlySet<string> {
  const out = new Set<string>();
  for (const compaction of compactions) for (const rel of compaction.replaces) out.add(rel);
  return out;
}

/** How a shard that a caller knew about but can no longer find is to be read. */
export function classifyMissingShard(
  rel: string,
  replaced: ReadonlySet<string>,
): "replaced" | "missing" {
  return replaced.has(rel) ? "replaced" : "missing";
}
