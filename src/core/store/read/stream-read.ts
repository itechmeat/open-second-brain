/**
 * Read the records of one stream of one partition, for the store-backed
 * read facades and the store-only predicate (design D14, task 2.10).
 *
 * A thin layer over the shard listing and the shard reader: every shard of
 * the stream (optionally only one device's), every verified record whose
 * body is known. A record whose body is still a pending blob is left out,
 * as a fold leaves it out (FORMAT.md, "Order and folds"); a shard the
 * reader cannot open is skipped and named to the caller, never thrown,
 * so one unreadable file never hides the rest of the store. A shard this
 * machine read before that is gone now (`seen-shards.ts`) is named the
 * same way, and so is a shard read only in part (`shardReadGap`: a
 * pending blob, a bad line in the middle, a newer format), whose readable
 * records are still returned. The records of a named shard are unknown,
 * not absent, so a caller whose answer decides a protection fails closed
 * on any.
 *
 * Nothing here writes: no store is created, no partition copy refreshed.
 *
 * A read without kept tails is an adapter over the engine's stream read
 * (`src/core/store-engine/`, through a read-only handle over this
 * process's legacy resources and prefix trust): the engine scans, gaps
 * and pending accounting are the one implementation, and this file adds
 * the legacy seen-shard ledger recording and the legacy clock-floor
 * bridge around it. A read with kept tails stays on the loop below over
 * the engine's shard reader through `reader.ts`, because the door has
 * no kept tails by design.
 */

import { createHash, type Hash } from "node:crypto";
import { type BigIntStats, closeSync, fstatSync, lstatSync, readSync } from "node:fs";
import { join } from "node:path";

import { sameDevIno } from "../../fs/index.ts";
import { statSettled } from "../../fs/index.ts";

import {
  compareHlc,
  noteObservedClock as noteEngineFloor,
  openStoreReadOnly,
  parseHlc,
  readStreamRecords as readStreamRecordsEngine,
  StoreOpenError,
  type Hlc,
} from "../../store-engine/index.ts";
import { COMPACTED_KIND } from "../../store-engine/index.ts";
import { BLOB_REF_KEY, type StorePartition } from "../../store-engine/index.ts";
import { legacyFloorStore, legacyStoreResources, noteRootClock } from "../clock-floor.ts";
import type { StoreRecord } from "../../store-engine/index.ts";
import {
  fromCaller,
  replacedShards,
  rethrowCaller,
  scanShard,
  shardScanGap,
  type PassOver,
} from "../reader.ts";
import type {
  Compaction,
  ReadRecord,
  ShardDiagnostic,
  ShardScan,
} from "../../store-engine/index.ts";
import { appendedByThisProcess } from "../own-appends.ts";
import type { AppendStamp } from "../../store-engine/index.ts";
import { gcHint, gcHintTick } from "../gc-hint.ts";
import { trackSeenShards } from "../seen-shards.ts";
import { openRegularFileForRead } from "../safe-fs.ts";
import { listShards } from "../shard-list.ts";
import { readStoreId } from "../store-inspect.ts";
import { nativeStorePath, storesStateDir, type StateDirs } from "../store-paths.ts";
import { partitionDir, type StreamRef } from "../../store-engine/index.ts";
import { legacyPrefixTrust } from "../verified-prefixes.ts";

/** What one stream read found. */
export interface StreamRead {
  /** Verified records with a known body, shard by shard in path order. */
  readonly records: ReadonlyArray<StoreRecord>;
  /**
   * Partition-relative paths of shards that could not be read, that were
   * read only in part (their readable records are in `records`), or that
   * this machine read before and that are gone now.
   */
  readonly unreadable: ReadonlyArray<string>;
  /**
   * Whether a record was left out because its body is still a pending
   * blob. A quarantined pending blob opens no gap, so `unreadable` does
   * not name its shard; and when the blob arrives, neither the shard's
   * bytes nor the quarantine ledger change. A caller that caches a read
   * on those stamps caches it against the availability of `pendingBlobs`
   * instead: the fingerprint moves the moment a blob is delivered, so the
   * read is rebuilt then and stays cached while every one is absent.
   */
  readonly skippedPending: boolean;
  /**
   * Blob names (the sha a blob is stored under, `blobPath`) of the records
   * left out because their body is a pending blob, in shard order without
   * duplicates. The identities a caching caller stats, one per skipped
   * record, instead of rescanning the shards.
   */
  readonly pendingBlobs: ReadonlyArray<string>;
  /**
   * How many kept records were left out because their body is a pending
   * blob, by envelope kind (the kind is read from the line, not the
   * body). A caller that must know whether a record of some kind is
   * missing from `records` reads it from the same scan, so no later
   * arrival of a blob can fall between the two answers.
   */
  readonly pendingKinds: ReadonlyMap<string, number>;
  /**
   * Only for a read with `tailBytes`: the shards of which it read the end
   * alone. What stands before is unknown to the caller, not absent.
   */
  readonly cut?: ReadonlyArray<CutShard>;
}

/** A shard read from inside it. */
export interface CutShard {
  /** Its partition-relative path. */
  readonly rel: string;
  /** The clock of the first record read of it, kept or not; `null` when it gave none. */
  readonly begins: string | null;
}

export interface StreamReadOptions {
  /** Read only the shards this device wrote. */
  readonly device?: string;
  /** Read only shards whose month (`YYYY-MM`) passes this test. */
  readonly month?: (month: string) => boolean;
  /**
   * What earlier reads of this stream in this process kept of each shard
   * (keyed by the shard's partition-relative path), so only what was
   * appended since is parsed and verified: see {@link ShardTails}. Read and
   * updated in place; absent, every shard is read whole.
   */
  readonly tails?: ShardTails;
  /**
   * The records the caller needs, judged by envelope as each is read: the
   * rest are never held (pending ones are still counted for the gap and
   * named when kept). Absent, every record.
   */
  readonly keep?: (record: StoreRecord) => boolean;
  /**
   * A cooperative deadline (a hook's `Safeguard.checkpoint`), called before
   * each shard and at each record boundary. What it throws stops the read
   * and reaches the caller as it is, never taken for an unreadable shard;
   * a shard it stopped keeps the tail it had.
   */
  readonly checkpoint?: () => void;
  /**
   * A boundary: a byte limit per shard, keyed by the shard's
   * partition-relative path (`read/shards-from.ts` `untilOf`). A shard is
   * read only up to its limit, and a shard the map does not name is not
   * read at all, so the read sees nothing beyond the boundary. A read with
   * a boundary neither uses nor updates `tails`: a kept tail holds the
   * records up to the shard's end.
   */
  readonly until?: ReadonlyMap<string, number>;
  /**
   * Read only the end of each shard: the whole lines that start in its last
   * `tailBytes` bytes, as large as the shard was when it was opened
   * ({@link tailStart}). For a reader with a time limit that wants the
   * newest records and can do without the rest; the shards read in part are
   * named in `cut`. Such a read says nothing about the stream as a whole,
   * so it goes round the engine's stream read, records no seen shard and
   * trusts no verified prefix. Not combined with `tails` or `until`.
   */
  readonly tailBytes?: number;
  /** The state folders of the reading machine (default: this process's). */
  readonly dirs?: StateDirs | undefined;
  /**
   * The clock of a line `keep` would drop, so the line need not be parsed
   * (`reader.ts` `PassOver`), or `null`. A reader that names it returns what
   * it returns without it; a read through `tails` does not ask it.
   */
  readonly passOver?: PassOver;
}

/**
 * What a read kept of one shard it read whole and clean (no diagnostic, no
 * pending body, no held-back last line), to read only what was appended to
 * it next time: the records its caller keeps (`StreamReadOptions.keep`),
 * never the whole parsed shard.
 */
export interface ShardTail {
  /** Device and inode as `bigint` (`fs-identity.ts`: NTFS ids exceed 2^53). */
  readonly ino: bigint;
  readonly dev: bigint;
  /** Bytes read: every complete line, up to and including the last newline. */
  readonly size: number;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  /** sha256 state of those bytes, extended by the next read. */
  readonly hash: Hash;
  /**
   * Wall-clock time (ms) captured before the `lstat` and the read that
   * kept this tail. The equal-stamp shortcut trusts the stamp only when
   * the shard's times were older than this by the racy window
   * (`fs-stamp.ts`); otherwise the kept bytes are checksummed first.
   */
  readonly observedAtMs: number;
  /** The records the read kept, in file order. */
  readonly records: ReadonlyArray<ReadRecord>;
  readonly compactions: ReadonlyArray<Compaction>;
}

/**
 * The shards of one stream of one partition a caller has read before in
 * this process (`StreamReadOptions.tails`). A shard is append-only, and a
 * writer that appends to it changes its size and mtime, so a reader that
 * re-reads a stream after every write (a pass that writes and reads the
 * same fold many times) would otherwise parse and verify the whole stream
 * once per write. With a tail kept:
 *
 *  - a shard whose inode, device, size, mtime and ctime are all unchanged
 *    is not opened, when those times were older than the read that kept
 *    the tail by the racy window (`fs-stamp.ts`): the kept read answers.
 *    A stamp younger than that proves nothing (a same-size write inside
 *    one clock tick, or a same-size replacement on a volume that reuses
 *    file ids, keeps all five), so the kept bytes are checksummed, and the
 *    kept read answers only when the sum still matches;
 *  - a shard with the same inode that is no shorter is read from where the
 *    kept read ended when the bytes before are known unchanged: appends of
 *    this process alone took it from the kept stamp to the current one
 *    (`own-appends.ts`), or the sha256 of those bytes still matches the
 *    kept one (the prefix is hashed, not parsed);
 *  - anything else (another inode, a shorter file, a changed prefix, no
 *    usable inode) is read whole, and a read with a problem is not kept.
 *
 * Neither the inode nor the times are trusted alone. An inode of 0 keeps
 * nothing; a file id reused after a replace (FAT and exFAT derive it from
 * the directory entry, ReFS does not promise unique 64-bit ids) still
 * meets the size and the checksum, and a newer copy a sync tool delivers
 * has the kept bytes as its prefix. Times that do not move within a clock
 * tick are trusted only once they had settled when the tail was kept;
 * what remains is a write the format never makes (an in-place rewrite of
 * the same size) that also lands in this process's own-append chain, or a
 * volume whose clock runs more than the racy window behind this one
 * (`FORMAT.md`, "Reading").
 *
 * A tail holds only the records its caller keeps, so the bound is what
 * the caller's fold holds anyway, not a parsed copy of the stream.
 */
export type ShardTails = Map<string, ShardTail>;

/** Chunk size the start of a tail is looked for in. */
const TAIL_CHUNK_BYTES = 1 << 16;
const NEWLINE = 0x0a;

/** Chunk size the checksum reads in. */
const PREFIX_CHUNK_BYTES = 1 << 20;

/**
 * `hash` extended with bytes `from` to `to` of the file at `path`, or
 * null when the file holds fewer or is refused. Opened through the guarded
 * opener (`safe-fs.ts`): a link or a FIFO swapped in under the name after
 * the caller's lstat is refused, never followed or blocked on. Also the
 * digest of a recorded shard prefix (`read/shards-from.ts`).
 */
export function hashRange(
  path: string,
  partitionRoot: string,
  hash: Hash,
  from: number,
  to: number,
): Hash | null {
  let fd: number | null;
  try {
    fd = openRegularFileForRead(path, partitionRoot);
  } catch {
    return null;
  }
  if (fd === null) return null;
  try {
    const chunk = Buffer.alloc(Math.min(PREFIX_CHUNK_BYTES, Math.max(to - from, 1)));
    let position = from;
    while (position < to) {
      const n = readSync(fd, chunk, 0, Math.min(chunk.length, to - position), position);
      if (n === 0) return null;
      hash.update(chunk.subarray(0, n));
      position += n;
    }
  } finally {
    closeSync(fd);
  }
  return hash;
}

/**
 * Whether a kept tail whose stamp the shard still shows may answer without
 * reading the shard: at once when the stamp had settled as the tail was
 * kept, otherwise only when the kept bytes still hash to the kept sum. A
 * matching sum observed once the stamp has settled renews the tail with
 * this observation, so the check is paid for at most the racy window.
 */
function keptStampHolds(
  path: string,
  partitionRoot: string,
  kept: ShardTail,
  tails: ShardTails,
  rel: string,
  observedAtMs: number,
): boolean {
  if (statSettled(kept, kept.observedAtMs)) return true;
  const check = hashRange(path, partitionRoot, createHash("sha256"), 0, kept.size);
  if (check === null || check.digest("hex") !== kept.hash.copy().digest("hex")) return false;
  if (statSettled(kept, observedAtMs)) tails.set(rel, { ...kept, observedAtMs });
  return true;
}

function sameStamp(a: BigIntStats, b: BigIntStats): boolean {
  return (
    sameDevIno(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs
  );
}

/** What an append saw of a shard (`own-appends.ts`), from `bigint` stats. */
function appendStampOf(stat: BigIntStats): AppendStamp {
  return { size: Number(stat.size), mtimeNs: stat.mtimeNs, ctimeNs: stat.ctimeNs };
}

/** One shard as a stream read sees it: what it kept, and what decides its health. */
interface ShardPass {
  readonly records: ReadonlyArray<ReadRecord>;
  readonly compactions: ReadonlyArray<Compaction>;
  readonly diagnostics: ReadonlyArray<ShardDiagnostic>;
  /** Pending records not quarantined, kept or not: they open a gap. */
  readonly gapPending: number;
  /** Pending records, quarantined or not: a read with one is never kept. */
  readonly anyPending: number;
  readonly nextOffset: number;
  readonly pendingTailBytes: number;
}

/** Scan `path` from `offset`, keeping the records `keep` passes. */
function scanKeeping(
  path: string,
  partitionRoot: string,
  offset: number,
  keep: ((record: StoreRecord) => boolean) | undefined,
  checkpoint: (() => void) | undefined,
  dirs: StateDirs | undefined,
  until?: number,
  passOver?: PassOver,
): ShardPass {
  const records: ReadRecord[] = [];
  let anyPending = 0;
  const options = {
    partitionRoot,
    dirs,
    ...(offset > 0 ? { offset } : {}),
    ...(until !== undefined ? { until } : {}),
    ...(passOver !== undefined ? { passOver } : {}),
  };
  const scan = scanShard(path, options, (r) => {
    if (checkpoint !== undefined) fromCaller(checkpoint);
    // A record the caller does not keep is garbage at once (`gc-hint.ts`).
    gcHintTick();
    if (r.bodyState === "pending") anyPending += 1;
    if (keep === undefined || fromCaller(() => keep(r.record))) records.push(r);
  });
  return {
    records,
    compactions: scan.compactions,
    diagnostics: scan.diagnostics,
    gapPending: scan.pending,
    anyPending,
    nextOffset: scan.nextOffset,
    pendingTailBytes: scan.pendingTailBytes,
  };
}

/** The gap a pass opens (`shardScanGap`), or null. */
function gapOf(pass: ShardPass): string | null {
  const scan: Pick<ShardScan, "diagnostics" | "pending"> = {
    diagnostics: pass.diagnostics,
    pending: pass.gapPending,
  };
  return shardScanGap(scan as ShardScan);
}

function isCleanPass(pass: ShardPass): boolean {
  return pass.diagnostics.length === 0 && pass.pendingTailBytes === 0 && pass.anyPending === 0;
}

/** One shard read through the caller's kept tails (see {@link ShardTails}). */
function readShardWithTails(
  path: string,
  rel: string,
  partitionRoot: string,
  tails: ShardTails,
  keep: ((record: StoreRecord) => boolean) | undefined,
  checkpoint: (() => void) | undefined,
  dirs: StateDirs | undefined,
): ShardPass {
  const kept = tails.get(rel);
  let base: ShardTail | null = null;
  // The observation clock, captured before the lstat and the read below.
  const observedAtMs = Date.now();
  // lstat: a link swapped in under the name has an inode of its own. Taken
  // before the read too, so a read is kept only when the file did not
  // change from before the read to after its checksum.
  const now = lstatSync(path, { bigint: true });
  let hash: Hash | null = null;
  if (kept !== undefined) {
    const size = Number(now.size);
    if (sameDevIno(now, kept) && size >= kept.size) {
      if (
        size === kept.size &&
        now.mtimeNs === kept.mtimeNs &&
        now.ctimeNs === kept.ctimeNs &&
        keptStampHolds(path, partitionRoot, kept, tails, rel, observedAtMs)
      ) {
        return {
          records: kept.records,
          compactions: kept.compactions,
          diagnostics: [],
          gapPending: 0,
          anyPending: 0,
          nextOffset: kept.size,
          pendingTailBytes: 0,
        };
      }
      if (
        appendedByThisProcess(
          path,
          { size: kept.size, mtimeNs: kept.mtimeNs, ctimeNs: kept.ctimeNs },
          appendStampOf(now),
        )
      ) {
        base = kept;
      } else {
        const check = hashRange(path, partitionRoot, createHash("sha256"), 0, kept.size);
        if (check !== null && check.copy().digest("hex") === kept.hash.copy().digest("hex")) {
          base = kept;
        }
      }
    }
  }
  const fresh = scanKeeping(path, partitionRoot, base?.size ?? 0, keep, checkpoint, dirs);
  tails.delete(rel);
  const after = lstatSync(path, { bigint: true });
  // The suffix is combined with the kept prefix only when it came from the
  // file the prefix was checked against: a shard replaced under its name
  // after the check and before the read would pair another file's lines
  // with the kept records. Then the combination is dropped and the shard
  // is read whole, as with no kept tail.
  if (base !== null && !sameDevIno(after, now)) {
    return scanKeeping(path, partitionRoot, 0, keep, checkpoint, dirs);
  }
  const pass: ShardPass =
    base === null
      ? fresh
      : {
          ...fresh,
          records: [...base.records, ...fresh.records],
          compactions: [...base.compactions, ...fresh.compactions],
        };
  if (!isCleanPass(pass)) return pass;
  // Kept only when the file is the same from before the read to after the
  // checksum (inode, device, size, mtime, ctime): a write or a same-size
  // replacement landing anywhere in between leaves it unkept, and the
  // next read reads it whole.
  if (after.ino === 0n || Number(after.size) !== pass.nextOffset || !sameStamp(now, after)) {
    return pass;
  }
  hash =
    base === null
      ? hashRange(path, partitionRoot, createHash("sha256"), 0, pass.nextOffset)
      : hashRange(path, partitionRoot, base.hash.copy(), base.size, pass.nextOffset);
  if (hash === null || !sameStamp(after, lstatSync(path, { bigint: true }))) return pass;
  tails.set(rel, {
    ino: after.ino,
    dev: after.dev,
    size: pass.nextOffset,
    mtimeNs: after.mtimeNs,
    ctimeNs: after.ctimeNs,
    hash,
    observedAtMs,
    records: pass.records,
    compactions: pass.compactions,
  });
  return pass;
}

/** Where a read of the end of a shard begins, and the size it was taken at. */
interface TailSpan {
  readonly start: number;
  readonly size: number;
}

/**
 * The first line start in the last `tailBytes` bytes of the shard, or its
 * size when no line starts there. Found in the bytes: a line start is the
 * start of the shard or the byte after a newline. The caller reads up to
 * `size`, so a line appended meanwhile neither moves the bound nor joins
 * the answer. `null` for a shard the guarded opener refuses.
 */
function tailStart(path: string, partitionRoot: string, tailBytes: number): TailSpan | null {
  const fd = openRegularFileForRead(path, partitionRoot);
  if (fd === null) return null;
  try {
    const size = fstatSync(fd).size;
    const bound = size - tailBytes;
    if (bound <= 0) return { start: 0, size };
    const chunk = Buffer.alloc(TAIL_CHUNK_BYTES);
    // From the byte before the bound: a newline there makes the bound a line start.
    for (let position = bound - 1; position < size;) {
      const n = readSync(fd, chunk, 0, Math.min(chunk.length, size - position), position);
      if (n === 0) break;
      const at = chunk.subarray(0, n).indexOf(NEWLINE);
      if (at >= 0) return { start: position + at + 1, size };
      position += n;
    }
    return { start: size, size };
  } finally {
    closeSync(fd);
  }
}

/** Month of a shard file name, `<YYYY-MM>[.<suffix>].jsonl`. */
function monthOf(rel: string): string {
  const name = rel.slice(rel.lastIndexOf("/") + 1);
  return name.slice(0, 7);
}

/**
 * The blob name a pending record's body still holds (the sha the blob is
 * stored under). `resolveBody` marks a body pending only for a blob
 * reference, whose key is always a string (`isBlobRef`), so every pending
 * entry has one.
 */
function blobRefSha(body: StoreRecord["body"]): string {
  return body[BLOB_REF_KEY] as string;
}

/** Whether `value` is a list of non-empty shard paths, as a whole compaction names them. */
function isShardPaths(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0);
}

/**
 * Whether anything stands at `path` now. A path that cannot be checked
 * counts as present, so its entry is kept rather than dropped.
 */
function pathPresent(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return true;
  }
}

/** Whether two listings name the same shards (each is in code-unit order of `rel`). */
function sameListing(
  a: ReadonlyArray<{ readonly rel: string }>,
  b: ReadonlyArray<{ readonly rel: string }>,
): boolean {
  return a.length === b.length && a.every((shard, i) => shard.rel === b[i]!.rel);
}

/** Whether `listing` names exactly the shard paths `rels`, in the same order. */
function sameRels(
  listing: ReadonlyArray<{ readonly rel: string }>,
  rels: ReadonlyArray<string>,
): boolean {
  return listing.length === rels.length && listing.every((shard, i) => shard.rel === rels[i]);
}

/** Whether `err` is a file system failure (it carries a string `code`, as `node:fs` errors do). */
function isFileSystemError(err: unknown): boolean {
  return err instanceof Error && typeof (err as NodeJS.ErrnoException).code === "string";
}

/** The partition-relative folder of a stream: `events`, `ledgers/<name>`. */
function streamPrefix(ref: StreamRef): string {
  return ref.ledger !== undefined ? `${ref.stream}/${ref.ledger}` : ref.stream;
}

/**
 * {@link readStreamRecords} through the engine's stream read, or null
 * when the legacy loop below must answer instead: kept tails (the door
 * has none), persistent prefix trust (a read-only handle never persists
 * the prefixes it verified, the loop does), a partition with no readable
 * identity (the loop lists and scans bare folders the engine's open
 * refuses), any store the engine open refuses (it inspects every
 * partition and the held ledger, the loop only the asked partition), or
 * a root that was relocated (the engine's open follows the move, while
 * this reader reads `root` as given, as the loop always did). The engine
 * handle records no seen shards, so the legacy ledger is tracked here
 * from the same listing, with the replacements of the whole compactions
 * the keep wrapper harvested from every record the scan handed on; a
 * listing that changed during the read is answered by the loop.
 */
function readStreamRecordsEngineAdapter(
  root: string,
  partition: StorePartition,
  ref: StreamRef,
  options: StreamReadOptions,
): StreamRead | null {
  const partitionRoot = partitionDir(root, partition);
  let listed: ReturnType<typeof listShards>;
  try {
    listed = listShards(partitionRoot, ref);
  } catch {
    // Named whole by the caller below, exactly as before.
    return null;
  }
  try {
    if (readStoreId(partitionRoot) === null) return null;
  } catch {
    return null;
  }
  const trust = legacyPrefixTrust();
  // A read-only handle never persists verified prefixes, while the legacy
  // reader under persistent trust keeps what it verified: the loop answers.
  if (trust?.prefixTrust === "persistent") return null;
  const replaced = new Set<string>();
  let floorStore: ReturnType<typeof legacyFloorStore> = null;
  let newest: Hlc | null = null;
  const nativeRoot = nativeStorePath(root);
  const keep = (record: StoreRecord): boolean => {
    if (record.kind === COMPACTED_KIND) {
      // Only a whole compaction replaces shards, as the scan's own
      // compactions count it: both lists hold non-empty shard paths.
      const { replaces, into } = record.body;
      if (isShardPaths(replaces) && isShardPaths(into))
        for (const rel of replaces) replaced.add(rel);
    }
    const clock = parseHlc(record.hlc);
    if (clock !== null && (newest === null || compareHlc(clock, newest) > 0)) {
      newest = clock;
      noteRootClock(nativeRoot, clock);
      if (floorStore === null) floorStore = legacyFloorStore(nativeRoot, options.dirs);
      if (floorStore !== null) noteEngineFloor(legacyStoreResources(), floorStore, clock);
    }
    return options.keep?.(record) ?? true;
  };
  let handle: ReturnType<typeof openStoreReadOnly>;
  try {
    handle = openStoreReadOnly({
      root: nativeRoot,
      storesStateDir: nativeStorePath(storesStateDir(options.dirs)),
      resources: trust?.resources ?? legacyStoreResources(),
      now: () => Date.now(),
      prefixTrust: trust?.prefixTrust ?? "off",
      onGcHint: () => gcHint(),
    });
  } catch (err) {
    // The open inspects every partition and follows a relocation, while
    // this reader reads only the asked partition at `root`: whatever the
    // open refuses, or cannot read on a sibling partition (EACCES), the
    // loop answers as it always did.
    if (err instanceof StoreOpenError || isFileSystemError(err)) return null;
    throw err;
  }
  if (handle.root !== nativeRoot) {
    // The open followed a relocation; this reader reads `root` as given.
    handle.close();
    return null;
  }
  let result: ReturnType<typeof readStreamRecordsEngine>;
  const engineListing: { rels?: ReadonlyArray<string> } = {};
  try {
    result = readStreamRecordsEngine(handle, partition, ref, {
      keep,
      onListing: (rels) => {
        engineListing.rels = rels;
      },
      ...(options.device !== undefined ? { device: options.device } : {}),
      ...(options.month !== undefined ? { month: options.month } : {}),
      ...(options.checkpoint !== undefined ? { checkpoint: options.checkpoint } : {}),
      ...(options.until !== undefined ? { until: options.until } : {}),
    });
  } finally {
    handle.close();
  }
  // The engine scanned a listing of its own. The ledger below records
  // this reader's listing, so the two must be one: a shard delivered or
  // removed between them (sync) would leave records returned from a shard
  // the ledger never saw, or the reverse. The engine's own listing must
  // match this reader's, and so must a listing taken again after the read
  // (a shard of that listing removed or replaced meanwhile); any change
  // hands the read to the loop, which scans and records one listing.
  if (engineListing.rels !== undefined && !sameRels(listed, engineListing.rels)) return null;
  let after: ReturnType<typeof listShards>;
  try {
    after = listShards(partitionRoot, ref);
  } catch {
    return null;
  }
  if (!sameListing(listed, after)) return null;
  const listedRels = new Set(listed.map((shard) => shard.rel));
  const prefix = streamPrefix(ref);
  const gone = trackSeenShards(
    partitionRoot,
    {
      prefix: `${prefix}/`,
      ...(options.device !== undefined ? { device: options.device } : {}),
      ...(options.month !== undefined ? { month: options.month } : {}),
    },
    listed.map((shard) => shard.rel),
    replaced,
    options.dirs,
  );
  // The engine names its own gone shards from its ledger state; this
  // reader names them from the legacy ledger above, once. Every other
  // entry it names (a stream it could not list, a shard listed only by
  // its own listing) is kept: a gone shard is one the legacy ledger
  // already names (a folder standing where the shard was is no shard to
  // either listing), or one neither listing holds and no file stands for
  // now.
  const legacyGone = new Set(gone);
  const engineGone = (rel: string): boolean =>
    legacyGone.has(rel) ||
    (rel !== prefix &&
      !listedRels.has(rel) &&
      !pathPresent(join(partitionRoot, ...rel.split("/"))));
  return {
    records: result.records,
    unreadable: [...result.unreadable.filter((rel) => !engineGone(rel)), ...gone],
    skippedPending: result.skippedPending,
    pendingBlobs: result.pendingBlobs,
    pendingKinds: result.pendingKinds,
  };
}

/** Every record of `ref` in `partition` under the store at `root`. */
export function readStreamRecords(
  root: string,
  partition: StorePartition,
  ref: StreamRef,
  options: StreamReadOptions = {},
): StreamRead {
  const { tailBytes } = options;
  if (options.tails === undefined && tailBytes === undefined) {
    const delegated = readStreamRecordsEngineAdapter(root, partition, ref, options);
    if (delegated !== null) return delegated;
  }
  const partitionRoot = partitionDir(root, partition);
  const records: StoreRecord[] = [];
  const unreadable: string[] = [];
  const pendingBlobs: string[] = [];
  let shards: ReturnType<typeof listShards>;
  try {
    shards = listShards(partitionRoot, ref);
  } catch {
    // A stream that cannot be listed (its folder, or any device folder
    // below it: EACCES, EBUSY) is named whole, as an unreadable shard is,
    // and none of its shards is read; the other streams still read.
    return {
      records,
      unreadable: [streamPrefix(ref)],
      skippedPending: false,
      pendingBlobs: [],
      pendingKinds: new Map(),
    };
  }
  const compactions: Compaction[] = [];
  let skippedPending = false;
  const pendingKinds = new Map<string, number>();
  const seenBlobs = new Set<string>();
  const cut: CutShard[] = [];
  for (const shard of shards) {
    if (options.device !== undefined && shard.device !== options.device) continue;
    if (options.month !== undefined && !options.month(monthOf(shard.rel))) continue;
    const until = options.until?.get(shard.rel);
    if (options.until !== undefined && until === undefined) continue;
    options.checkpoint?.();
    let read: ShardPass;
    try {
      const span = tailBytes === undefined ? null : tailStart(shard.path, partitionRoot, tailBytes);
      let begins: string | null = null;
      const { keep } = options;
      const noted = (record: StoreRecord): boolean => {
        begins ??= record.hlc;
        return keep?.(record) ?? true;
      };
      read =
        options.tails === undefined || until !== undefined
          ? scanKeeping(
              shard.path,
              partitionRoot,
              span?.start ?? 0,
              span === null ? keep : noted,
              options.checkpoint,
              options.dirs,
              span?.size ?? until,
              options.passOver,
            )
          : readShardWithTails(
              shard.path,
              shard.rel,
              partitionRoot,
              options.tails,
              options.keep,
              options.checkpoint,
              options.dirs,
            );
      if (span !== null && span.start > 0) cut.push({ rel: shard.rel, begins });
    } catch (err) {
      rethrowCaller(err);
      options.tails?.delete(shard.rel);
      unreadable.push(shard.rel);
      continue;
    }
    if (read.diagnostics.some((d) => d.kind === "not-a-file")) {
      unreadable.push(shard.rel);
      continue;
    }
    if (gapOf(read) !== null) unreadable.push(shard.rel);
    compactions.push(...read.compactions);
    for (const entry of read.records) {
      if (entry.bodyState !== "pending") {
        records.push(entry.record);
        continue;
      }
      // The body is still the blob reference (reader.ts): the sha names
      // the blob the caller stats for availability.
      skippedPending = true;
      pendingKinds.set(entry.record.kind, (pendingKinds.get(entry.record.kind) ?? 0) + 1);
      const sha = blobRefSha(entry.record.body);
      if (!seenBlobs.has(sha)) {
        seenBlobs.add(sha);
        pendingBlobs.push(sha);
      }
    }
  }
  if (tailBytes !== undefined) {
    return { records, unreadable, skippedPending, pendingBlobs, pendingKinds, cut };
  }
  // A shard no longer listed (compacted away, removed) keeps nothing.
  if (
    options.tails !== undefined &&
    options.device === undefined &&
    options.month === undefined &&
    options.until === undefined
  ) {
    const listed = new Set(shards.map((shard) => shard.rel));
    for (const rel of options.tails.keys()) if (!listed.has(rel)) options.tails.delete(rel);
  }
  const gone = trackSeenShards(
    partitionRoot,
    {
      prefix: `${streamPrefix(ref)}/`,
      ...(options.device !== undefined ? { device: options.device } : {}),
      ...(options.month !== undefined ? { month: options.month } : {}),
    },
    shards.map((shard) => shard.rel),
    replacedShards(compactions),
    options.dirs,
  );
  return {
    records,
    unreadable: [...unreadable, ...gone],
    skippedPending,
    pendingBlobs,
    pendingKinds,
  };
}
