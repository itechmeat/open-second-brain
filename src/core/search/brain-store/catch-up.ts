/**
 * Catch-up before reads (design D5, task 1.8): before a search or a change
 * probe answers, the index ingests every record appended to the brain
 * store since its watermark for each shard.
 *
 * The cheap path is the common one. At most once per
 * {@link catchUpIntervalMs} per process and index, the shards are listed
 * (directory listings cached by directory mtime) and stat'ed, and the
 * stats are compared with the watermarks this process last saw. When
 * nothing moved, the check ends there: no store file is opened and the
 * index is not opened either.
 *
 * When a shard moved, the index is opened for writing (only when no other
 * writer holds it, so a running rebuild never blocks a read) and each
 * changed shard is read from its stored offset through the store reader.
 * A shard whose identity changed, that shrank below its offset, or whose
 * verified prefix no longer hashes the same is re-read from offset 0; the
 * re-read is idempotent by record id, and records the shard no longer
 * holds are removed. A shard that disappeared takes its records with it,
 * except those a sibling shard still holds (`orphans.ts`).
 *
 * An index that is missing or not at the current schema is left alone:
 * the read's self-heal builds or upgrades it, and the rebuild ingests the
 * store into the staging file before the swap ({@link ingestStoreInto}).
 */

import { sha256Hex } from "../../integrity/index.ts";
import { MissingOperationError } from "../../paths/index.ts";
import { accessSync, constants as fsConstants, lstatSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";

import { Database } from "bun:sqlite";

import { closeDatabase } from "../../sqlite-close.ts";
import { observeClock } from "../../store/clock-store.ts";
import { compareHlc, parseHlc } from "../../store-engine/index.ts";
import { readBlobBody, scanShard } from "../../store/reader.ts";
import type { ShardScan } from "../../store-engine/index.ts";
import { isReadableDeviceDir, isShardFileName } from "../../store/shard-list.ts";
import { quarantineStamp } from "../../store/shard-quarantine.ts";
import { blobPath, blobStamp } from "../../store/store-paths.ts";
import { partitionDir } from "../../store-engine/index.ts";
import type { StorePartition } from "../../store-engine/index.ts";
import { isBlobRef } from "../../store-engine/index.ts";
import type { StoreRecord } from "../../store-engine/index.ts";
import { LATEST_SCHEMA_VERSION, readSchemaVersion } from "../schema.ts";
import { Store } from "../store.ts";
import {
  awaitBody,
  deleteWatermark,
  hasBrainRecordTables,
  pendingRecords,
  readWatermarks,
  recordIdsOfShard,
  recordTextRows,
  writeWatermark,
  type StoreWatermark,
} from "../store/brain-records.ts";
import {
  isWriterLockHeld,
  keepWriterLeasesFresh,
  WRITER_LEASE_BLOCKING_BUDGET_MS,
  writerLeaseCheckIn,
} from "../store/writer-lock.ts";
import { SearchError } from "../search-error.ts";
import type { ResolvedSearchConfig } from "../types.ts";
import {
  STORE_CATCH_UP_INTERVAL_ENV,
  STORE_CATCH_UP_INTERVAL_MS,
  STORE_FOLD_CLEANUP_KEY,
  STORE_FOLD_REVISION,
  STORE_FOLD_SETTLED_KEY,
} from "./constants.ts";
import {
  FOLD_STREAMS,
  forgetting,
  type ForgottenRefs,
  isFoldInput,
  isTakenTopicRecord,
  type PartitionedRecord,
  type ReplacedFields,
  replacedText,
  projectNotesShown,
} from "./forgotten.ts";
import {
  completePendingRecord,
  ingestRecord,
  type LeftOut,
  leftOutFields,
  leftOutNow,
  removeRecord,
  removeRecordText,
  rewriteRecordText,
  writeLeftOut,
} from "./ingest.ts";
import type { NoteRow } from "../../store/fold-pinned.ts";
import type { IndexedStore } from "../../store/index-location.ts";
import { settleOrphans, type Orphans } from "./orphans.ts";
import { prefixHash } from "./prefix-hash.ts";
import { ShardScanner, statShardFile, type ShardStat } from "./shard-scan.ts";

/** Why a catch-up did not look at, or did not write, the store. */
export type CatchUpSkip =
  | "no-store"
  | "throttled"
  | "no-index"
  | "not-current"
  | "locked"
  | "failed";

export interface CatchUpResult {
  /** Null when the check ran to the end (whether or not anything changed). */
  readonly skipped: CatchUpSkip | null;
  /** Shards read in this pass. */
  readonly shardsRead: number;
  /** Records added to the index. */
  readonly added: number;
  /** Records removed because their shard no longer holds them. */
  readonly removed: number;
  /** Pending blob bodies that arrived and were indexed. */
  readonly completed: number;
  /** The failure, when {@link skipped} is `failed`. */
  readonly error?: string;
}

export interface CatchUpOptions {
  /** Ignore the throttle (a write path that must see the store now). */
  readonly force?: boolean;
}

type FileStat = Pick<ShardStat, "identity" | "size" | "mtimeMs">;

/** Per-process memory of one index's catch-up. */
interface ProcessState {
  readonly scanner: ShardScanner;
  readonly storeRoot: string;
  /** The partitions the scanner lists: a machine that leaves one gets a new state. */
  readonly partitions: string;
  lastCheckMs: number;
  indexIdentity: string | null;
  /** Shard stats as of the watermarks last seen, or null when unknown. */
  known: Map<string, FileStat> | null;
  /**
   * Blob files whose arrival would complete a pending record, each with
   * its stat when last looked at (null: absent or not looked at yet). A
   * blob that is present but fails verification keeps its stat here, so
   * it triggers a write pass again only once it changes.
   */
  pendingBlobs: ReadonlyMap<string, FileStat | null>;
  /** The index owes a fold ({@link foldOwed}). */
  cleanupOwed: boolean;
  /**
   * What the store looked like to a fold that left the debt because a file
   * cannot be read ({@link visibilityInputs}): nothing is gained by
   * another one before that changes. Null when there is no such fold.
   */
  owedFor: string | null;
}

const states = new Map<string, ProcessState>();

const NOTHING = { shardsRead: 0, added: 0, removed: 0, completed: 0 } as const;

/**
 * Forget what this process last saw of the index at `dbPath`, so the next
 * catch-up reads its watermarks again: for a writer that emptied the
 * store tables behind catch-up's back.
 */
export function forgetCatchUpState(dbPath: string): void {
  states.delete(dbPath);
}

/** The throttle between two metadata passes, from the environment or the default. */
export function catchUpIntervalMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[STORE_CATCH_UP_INTERVAL_ENV]?.trim();
  if (raw === undefined || raw === "") return STORE_CATCH_UP_INTERVAL_MS;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : STORE_CATCH_UP_INTERVAL_MS;
}

function stateFor(config: ResolvedSearchConfig, store: IndexedStore): ProcessState {
  const existing = states.get(config.dbPath);
  const partitions = store.partitions.join(",");
  if (
    existing !== undefined &&
    existing.storeRoot === store.root &&
    existing.partitions === partitions
  ) {
    return existing;
  }
  const fresh: ProcessState = {
    scanner: new ShardScanner(store),
    storeRoot: store.root,
    partitions,
    lastCheckMs: Number.NEGATIVE_INFINITY,
    indexIdentity: null,
    known: null,
    pendingBlobs: new Map(),
    cleanupOwed: false,
    owedFor: null,
  };
  states.set(config.dbPath, fresh);
  return fresh;
}

function sameStat(a: FileStat, b: FileStat): boolean {
  return a.identity === b.identity && a.size === b.size && a.mtimeMs === b.mtimeMs;
}

/** Whether any pending blob looks different from when it was last looked at. */
function blobMoved(pendingBlobs: ReadonlyMap<string, FileStat | null>): boolean {
  for (const [path, before] of pendingBlobs) {
    const now = statShardFile(path);
    if (now === null ? before !== null : before === null || !sameStat(before, now)) return true;
  }
  return false;
}

function unchanged(known: Map<string, FileStat>, shards: ReadonlyArray<ShardStat>): boolean {
  if (known.size !== shards.length) return false;
  return shards.every((s) => {
    const k = known.get(s.key);
    return k !== undefined && sameStat(k, s);
  });
}

function knownFrom(marks: Map<string, StoreWatermark>): Map<string, FileStat> {
  const out = new Map<string, FileStat>();
  for (const [key, m] of marks)
    out.set(key, { identity: m.identity, size: m.size, mtimeMs: m.mtimeMs });
  return out;
}

function pendingBlobPaths(store: IndexedStore, db: Database): string[] {
  return pendingRecords(db).map((r) =>
    blobPath(partitionDir(store.root, r.partition as StorePartition), r.sum),
  );
}

/** Watermarks and pending blobs of a current index, read-only; null when it is not current. */
function peekIndex(
  dbPath: string,
  store: IndexedStore,
): {
  known: Map<string, FileStat>;
  pendingBlobs: Map<string, FileStat | null>;
  cleanupOwed: boolean;
} | null {
  let db: Database;
  try {
    db = new Database(dbPath, { readonly: true });
  } catch {
    return null;
  }
  try {
    if (readSchemaVersion(db) !== LATEST_SCHEMA_VERSION || !hasBrainRecordTables(db)) return null;
    // Not looked at yet: a blob already present triggers one pass.
    const pendingBlobs = new Map(pendingBlobPaths(store, db).map((p) => [p, null] as const));
    const marks = readWatermarks(db);
    const state = (key: string): string | null =>
      db.query<{ value: string }, [string]>("SELECT value FROM index_state WHERE key = ?").get(key)
        ?.value ?? null;
    return { known: knownFrom(marks), pendingBlobs, cleanupOwed: foldOwed(db, marks, state) };
  } catch {
    return null;
  } finally {
    closeDatabase(db);
  }
}

/**
 * The rules the folds follow, how far the shards they read are indexed, and
 * which of their bodies are still awaited (`STORE_FOLD_SETTLED_KEY`).
 */
function foldPosition(db: Database, marks: ReadonlyMap<string, StoreWatermark>): string {
  const read = [...marks.values()]
    .filter((m) => FOLD_STREAMS.includes(m.shard.split("/")[1]!))
    .map((m) => `${m.shard}:${m.identity}:${m.size}:${m.mtimeMs}:${m.offset}:${m.prefixHash}`);
  const awaited = pendingRecords(db)
    .filter((r) => isFoldInput(r.stream, r.kind))
    .map((r) => r.id);
  const at = sha256Hex([...read.toSorted(), "", ...awaited.toSorted()].join("\n"));
  return `${STORE_FOLD_REVISION}:${at}`;
}

/**
 * Whether the index owes the fold that settles every record: a pass read
 * records and did not finish, or the index stands elsewhere than where a
 * fold last left it. One no shard was ever read into owes none.
 */
function foldOwed(
  db: Database,
  marks: ReadonlyMap<string, StoreWatermark>,
  state: (key: string) => string | null,
): boolean {
  if (state(STORE_FOLD_CLEANUP_KEY) === "1") return true;
  return marks.size > 0 && state(STORE_FOLD_SETTLED_KEY) !== foldPosition(db, marks);
}

interface SyncTotals {
  shardsRead: number;
  /** Records read this pass (skipped and already indexed ones too) that the folds of `forgotten.ts` read. */
  foldRead: number;
  added: number;
  removed: number;
  /** Texts taken out or written again because what holds of their record changed. */
  retold: number;
  completed: number;
  /** Largest clock ingested from another device. */
  remoteHlc: string | null;
  /**
   * The blobs still pending after the pass, each stat'ed just BEFORE the
   * read that found it missing or broken: a blob that arrives between that
   * read and the end of the pass then looks moved on the next check, so it
   * is read again instead of being taken as already looked at.
   */
  pendingBlobs: Map<string, FileStat | null>;
  /** The pass's progress callback, called after each record read. */
  readonly progress?: ShardProgress;
  /**
   * Record ids this pass must not index: a rebuild's ids its store's
   * tombstones already voided ({@link ingestStoreInto}).
   */
  readonly skip?: ReadonlySet<string>;
  /** What a rebuild leaves out of the texts it writes from the start ({@link ingestStoreInto}). */
  readonly replaced?: ReadonlyMap<string, ReplacedFields>;
  /** What the texts this pass wrote leave out. */
  readonly leftOut: Map<string, LeftOut>;
}

/**
 * Read one changed shard and ingest its records. Records it was credited
 * with and no longer holds go to `orphans` rather than out of the index:
 * a compaction may hold them in a sibling shard. Returns the watermark to
 * write once the orphans are settled.
 */
function readOneShard(
  index: Store,
  config: ResolvedSearchConfig,
  store: IndexedStore,
  shard: ShardStat,
  mark: StoreWatermark | undefined,
  totals: SyncTotals,
  device: string | null,
  orphans: Orphans,
): { watermark: StoreWatermark; fromStart: boolean } {
  const db = index.brainRecordsConnection();
  const resume =
    mark !== undefined &&
    mark.identity === shard.identity &&
    shard.size >= mark.offset &&
    prefixHash(shard.path, mark.offset) === mark.prefixHash;
  const from = resume ? mark.offset : 0;
  const seen = new Set<string>();
  // Read record by record (a shard read from its start can hold every
  // record the store has, and none is kept past its ingest), and ingested
  // in batches of one transaction each: a commit per record synced the
  // index once per record, minutes for a migrated store.
  const batch = new IngestBatch(db);
  let read: ShardScan;
  try {
    read = scanShard(
      shard.path,
      { offset: from, partitionRoot: partitionDir(store.root, shard.partition) },
      (r) => {
        // The writer lock this pass runs under beats as it goes.
        writerLeaseCheckIn();
        // Counted whatever the outcome: a record a read that failed later
        // already committed reads as unchanged on the retry, and the fold
        // it needs must still run then.
        if (isFoldInput(shard.stream, r.record.kind)) totals.foldRead++;
        if (totals.skip?.has(r.record.id) === true) {
          totals.progress?.(shard, r.offset + r.length, totals.added);
          return;
        }
        batch.tick();
        const pending = r.bodyState === "pending";
        const replaced = totals.replaced?.get(r.record.id);
        const outcome = ingestRecord(index, config, r.record, shard, pending, replaced);
        // A copy refused for sitting in the other partition does not hold
        // the record: it must not keep an orphaned row alive.
        if (outcome === "refused") return;
        seen.add(r.record.id);
        orphans.delete(r.record.id);
        if (outcome !== "unchanged" && !pending && replaced instanceof Set) {
          totals.leftOut.set(r.record.id, leftOutNow(index, r.record.id, replaced));
        }
        if (outcome === "added") totals.added++;
        if (r.record.device !== device) {
          const hlc = parseHlc(r.record.hlc);
          const best = totals.remoteHlc === null ? null : parseHlc(totals.remoteHlc);
          if (hlc !== null && (best === null || compareHlc(hlc, best) > 0))
            totals.remoteHlc = r.record.hlc;
        }
        totals.progress?.(shard, r.offset + r.length, totals.added);
      },
    );
    batch.end();
  } catch (e) {
    batch.abandon();
    throw e;
  }
  totals.shardsRead++;
  if (!resume && mark !== undefined) {
    for (const id of recordIdsOfShard(db, shard.key)) if (!seen.has(id)) orphans.set(id, shard.key);
  }
  const count = (kind: string): number => read.diagnostics.filter((d) => d.kind === kind).length;
  const post = statShardFile(shard.path) ?? shard;
  // The stat (and the prefix hash) are taken after the read, so they may
  // describe a newer file than the one read. Only an untouched file may
  // vouch for the read; an append keeps the prefix, so the next pass
  // resumes; anything else (a same-size swap or rewrite by a sync tool)
  // leaves no prefix hash, so the next pass reads the shard from 0.
  const sameFile = post.identity === shard.identity;
  const untouched =
    sameFile &&
    post.size === read.size &&
    (shard.size !== read.size || post.mtimeMs === shard.mtimeMs);
  const appended = sameFile && post.size > read.size;
  const watermark: StoreWatermark = {
    shard: shard.key,
    partition: shard.partition,
    identity: post.identity,
    size: read.size,
    mtimeMs: untouched ? post.mtimeMs : -1,
    offset: read.nextOffset,
    prefixHash: untouched || appended ? prefixHash(shard.path, read.nextOffset) : "",
    unknownVersions: (resume ? mark.unknownVersions : 0) + count("unknown-version"),
    corruptLines: (resume ? mark.corruptLines : 0) + count("corrupt-line"),
  };
  return { watermark, fromStart: !resume };
}

/** Records ingested per transaction of a catch-up. */
const INGEST_BATCH_RECORDS = 500;

/**
 * The transactions a shard's ingest runs in: one per
 * {@link INGEST_BATCH_RECORDS} records. A batch that fails is rolled back
 * whole; its shard's watermark has not moved, so the next pass reads those
 * records again (ingest is idempotent by record id). Inside a transaction
 * the caller holds already, it opens none.
 */
class IngestBatch {
  private open = false;
  private count = 0;
  private readonly owned: boolean;

  constructor(private readonly db: Database) {
    this.owned = !db.inTransaction;
  }

  /** Before each record: open the batch, or commit a full one and open the next. */
  tick(): void {
    if (!this.owned) return;
    if (this.open && this.count >= INGEST_BATCH_RECORDS) {
      this.db.exec("COMMIT");
      this.open = false;
    }
    if (!this.open) {
      this.db.exec("BEGIN");
      this.open = true;
      this.count = 0;
    }
    this.count += 1;
  }

  end(): void {
    if (this.open) this.db.exec("COMMIT");
    this.open = false;
  }

  abandon(): void {
    if (this.open && this.db.inTransaction) this.db.exec("ROLLBACK");
    this.open = false;
  }
}

/**
 * The body fields the folds of `forgotten.ts` read: a signal's capture and
 * state moves, a preference's sets, evidence and removal, a lane entry's
 * content and removal, a pin, a line of the human view, a topic's records,
 * an undo.
 */
const FOLD_BODY_FIELDS = [
  "authority",
  "id",
  // A signal's page path: a forgotten signal's events are found by it too.
  "path",
  "staged",
  "frontmatter",
  "signal",
  "state",
  "fields",
  "preference",
  "result",
  "lane",
  "entry",
  "text",
  "content",
  "page",
  "key",
  "hidden",
  "state_only",
  "repair",
  "moved",
  "rule",
  "target",
  "voids",
  "title",
  "description",
  "goal",
  "item",
  "removed",
  "milestone",
  "evidence",
  "question",
  "answer",
  "into",
  "items",
  "record",
  "project",
  "origin",
  "expires_at",
] as const;

/** The long texts among them, kept as empty strings: a fold only checks that they are strings. */
const BLANKED_FIELDS: ReadonlySet<string> = new Set(["text", "content"]);

/**
 * `record` with only the body fields the folds read: the pass holds every
 * fold record of the store at once, and a signal's raw text or a lane
 * entry's page body is most of its size.
 */
function slimForFold(record: StoreRecord): StoreRecord {
  // A body still a blob reference is kept whole: the folds set it aside as pending.
  if (isBlobRef(record.body)) return record;
  const body: Record<string, unknown> = {};
  for (const field of FOLD_BODY_FIELDS) {
    if (!(field in record.body)) continue;
    const value = record.body[field];
    body[field] = BLANKED_FIELDS.has(field) && typeof value === "string" ? "" : value;
  }
  return { ...record, body };
}

/** A record the folds read, by id, with the shard it was read from and where it starts there. */
interface PlacedRecord {
  readonly id: string;
  readonly shard: ShardStat;
  readonly offset: number;
  /** Its checksum, the name of its body's blob. */
  readonly sum: string;
  /** Its body is a blob that has not arrived: the folds set it aside. */
  readonly pending: boolean;
}

/**
 * What a search may show of the records the folds read
 * (`entity-filter.ts`), by the same rule the ingest applies.
 */
export interface StoreVisibility {
  /** Ids of the records the index must not hold (`forgotten.ts`). */
  readonly hidden: ReadonlySet<string>;
  /**
   * Ids of the fold records read whole. One that is not known (a body
   * still pending, a record of a shard written since) is not shown either.
   */
  readonly known: ReadonlySet<string>;
  /** How log events reference the forgotten entities: one that does is not shown (`forgotten.ts`). */
  readonly hiddenRefs: ForgottenRefs;
  /** What later versions replaced of the records' texts (`forgotten.ts`, `replacedText`). */
  readonly replaced: ReadonlyMap<string, ReplacedFields>;
  /** The pinned notes of the projects by record id (`forgotten.ts`), whose end who asks judges. */
  readonly notes: ReadonlyMap<string, NoteRow>;
  /**
   * The streams of which a file is missing from what the folds read: it
   * could not be opened or read at all (permissions, a sharing violation),
   * or is no regular file (a link or special file replaced it). Nothing of
   * such a stream is decided anew. No fold reads two streams, so a gap in
   * one says nothing of the other.
   */
  readonly gaps: ReadonlySet<string>;
}

/** What {@link forgottenInShards} read. */
interface ForgettingRead extends StoreVisibility {
  readonly records: ReadonlyArray<PlacedRecord>;
  /** The shards that could not be read at all. */
  readonly failed: ReadonlyArray<ShardStat>;
  /**
   * `<partition root>\0<sha>` of the blob of every fold record whose body
   * is a blob, arrived (`blob`) or not (`pending`): each is an input of
   * the fold, as present or as absent.
   */
  readonly spilledBlobs: ReadonlyArray<{ readonly key: string; readonly pending: boolean }>;
}

/**
 * The records of the shards among `shards` that the folds of
 * `forgotten.ts` read, each with its shard, the ids of those the index
 * must not hold and what a later version replaced of the others. Read
 * record by record, keeping only what the folds read: the `events` stream
 * also holds every other kind of the store's history. Never throws for a
 * shard it cannot read: that shard is a gap ({@link StoreVisibility.gaps}).
 * A topic record the topics reject is known and decides nothing.
 */
function forgottenInShards(store: IndexedStore, shards: ReadonlyArray<ShardStat>): ForgettingRead {
  const slim: PartitionedRecord[] = [];
  const records: PlacedRecord[] = [];
  const spilledBlobs: Array<{ key: string; pending: boolean }> = [];
  const gaps = new Set(irregularStreams(store));
  const failed: ShardStat[] = [];
  for (const shard of shards) {
    if (!isFoldShard(shard)) continue;
    const partitionRoot = partitionDir(store.root, shard.partition);
    let read: ShardScan;
    try {
      read = scanShard(shard.path, { partitionRoot }, (r) => {
        if (!isFoldInput(shard.stream, r.record.kind)) return;
        const pending = r.bodyState === "pending";
        if (shard.stream !== "topics" || pending || isTakenTopicRecord(r.record)) {
          slim.push({ record: slimForFold(r.record), partition: shard.partition });
        }
        records.push({ id: r.record.id, shard, offset: r.offset, sum: r.record.sum, pending });
        if (r.bodyState !== "inline") {
          spilledBlobs.push({ key: `${partitionRoot}\0${r.record.sum}`, pending });
        }
      });
    } catch {
      gaps.add(shard.stream);
      failed.push(shard);
      continue;
    }
    // A corrupt line is no gap: the other lines decide, as for every reader.
    if (read.diagnostics.some((d) => d.kind === "not-a-file")) gaps.add(shard.stream);
  }
  const { ids, refs } = forgetting(slim.map((r) => r.record));
  const { notes, replaced } = projectNotesShown(slim);
  return {
    hidden: ids,
    hiddenRefs: refs,
    known: new Set(records.filter((r) => !r.pending).map((r) => r.id)),
    replaced: new Map([...replacedText(slim), ...replaced]),
    notes,
    records,
    failed,
    gaps,
    spilledBlobs,
  };
}

/** Whether `shard` is of a stream the folds read. */
function isFoldShard(shard: ShardStat): boolean {
  return FOLD_STREAMS.includes(shard.stream);
}

/**
 * Whether a fold read every file of its streams. The owed-fold flag
 * (`STORE_FOLD_CLEANUP_KEY`) is cleared only then. A stream with a gap is
 * left as the index holds it and stays owed, so a later catch-up settles it
 * once the gap is gone. A corrupt line is no gap: waiting for it would
 * hold back every later version for good.
 */
function foldComplete(read: ForgettingRead): boolean {
  return read.gaps.size === 0;
}

/** Record that the index owes a forgetting fold (`STORE_FOLD_CLEANUP_KEY`). */
function oweFold(index: Store): void {
  if (index.getState(STORE_FOLD_CLEANUP_KEY) !== "1") index.setState(STORE_FOLD_CLEANUP_KEY, "1");
}

/** Nothing is owed: every record is settled as far as the shards are indexed. */
function settleFold(index: Store): void {
  const db = index.brainRecordsConnection();
  const position = foldPosition(db, readWatermarks(db));
  db.transaction(() => {
    if (index.getState(STORE_FOLD_SETTLED_KEY) !== position) {
      index.setState(STORE_FOLD_SETTLED_KEY, position);
    }
    index.deleteState(STORE_FOLD_CLEANUP_KEY);
  })();
}

/** The streams the folds read of which a shard name, in a held partition, is no regular file. */
function irregularStreams(store: IndexedStore): ReadonlySet<string> {
  // Read straight from the directory entries, never opening one: the
  // shard listing admits only regular files and links, and the scanner
  // only regular files, so a shard-named FIFO, socket, device or folder,
  // and a device folder that is a link or a file, are in no listing.
  return new Set(
    FOLD_STREAMS.filter((stream) =>
      store.partitions.some((partition) =>
        holdsIrregularShard(join(partitionDir(store.root, partition), stream)),
      ),
    ),
  );
}

function holdsIrregularShard(streamDir: string): boolean {
  const st = lstatSync(streamDir, { throwIfNoEntry: false });
  if (st === undefined) return false;
  if (!st.isDirectory()) return true;
  for (const device of readdirSync(streamDir, { withFileTypes: true })) {
    if (!isReadableDeviceDir(device.name)) continue;
    if (!device.isDirectory()) return true;
    for (const file of readdirSync(join(streamDir, device.name), { withFileTypes: true })) {
      if (isShardFileName(file.name) && !file.isFile()) return true;
    }
  }
  return false;
}

/** The availability stamp of each blob `blobs` names (`blobStamp`: `absent` when it is not there). */
function blobStamps(blobs: ReadonlyArray<string>): string[] {
  return blobs.map((key) => {
    const [root, sha] = key.split("\0") as [string, string];
    return blobStamp(root, sha);
  });
}

/** What one fold did to the index. */
interface FoldOutcome {
  readonly complete: boolean;
  readonly removed: number;
  readonly added: number;
  readonly retold: number;
  /** Blob paths of the records whose body is awaited since: revived without it, or gone again. */
  readonly pendingBlobs: ReadonlyArray<string>;
}

/**
 * Bring what `index` holds of the records the folds read level with what
 * the store's readers show now (`forgotten.ts`): a forgotten record leaves
 * it, one of which nothing holds any more keeps its row and loses its
 * text, and one of which some fields were replaced, or hold again, has its
 * text written anew. With `revive`, a record that is not forgotten and
 * that the index does not hold (an entity whose mark was undone since it
 * left) is read again from its shard and indexed. All of it in one
 * transaction. A stream with a gap is left as it is and the fold stays
 * owed ({@link foldComplete}).
 */
function settleRecords(
  index: Store,
  config: ResolvedSearchConfig,
  store: IndexedStore,
  revive: boolean,
): FoldOutcome {
  // Listed anew: what was appended since the pass began may already be indexed.
  const read = readFolds(store, new ShardScanner(store).scan());
  if (!foldComplete(read)) oweFold(index);
  return index
    .brainRecordsConnection()
    .transaction(() => settleTexts(index, config, store, read, revive))();
}

/** The texts to read again from one shard: the records, and where the first of them starts. */
interface Reread {
  from: number;
  readonly records: Map<string, ReadonlySet<string> | undefined>;
}

function settleTexts(
  index: Store,
  config: ResolvedSearchConfig,
  store: IndexedStore,
  read: ForgettingRead,
  revive: boolean,
): FoldOutcome {
  const rows = recordTextRows(index.brainRecordsConnection(), FOLD_STREAMS);
  let removed = 0;
  let added = 0;
  let retold = 0;
  // Only records of `events` are forgotten (`forgetting`).
  for (const id of read.gaps.has("events") ? [] : read.hidden) {
    const row = rows.get(id);
    if (row === undefined) continue;
    removeRecord(index, row);
    rows.delete(id);
    removed++;
  }
  const leftOut = leftOutFields(index);
  for (const id of leftOut.keys())
    if ((rows.get(id)?.documentId ?? null) === null) leftOut.delete(id);
  const pendingBlobs: string[] = [];
  // A body that is gone again: the fold was made without it, so its arrival owes the next one.
  const awaitAgain = (id: string, partitionRoot: string, sum: string): void => {
    awaitBody(index.brainRecordsConnection(), id);
    pendingBlobs.push(blobPath(partitionRoot, sum));
  };
  const wanted = new Map<ShardStat, Reread>();
  const met = new Set<string>();
  for (const { id, shard, offset, sum, pending } of read.records) {
    if (read.gaps.has(shard.stream) || read.hidden.has(id) || met.has(id)) continue;
    const row = rows.get(id);
    if (row === undefined ? !revive : row.partition !== shard.partition) continue;
    met.add(id);
    const replaced = read.replaced.get(id);
    if (row !== undefined) {
      // A body that has not been indexed yet is settled by the pass that does.
      if (row.bodyPending) continue;
      if (pending) {
        awaitAgain(id, partitionDir(store.root, shard.partition), sum);
        continue;
      }
      if (replaced === null) {
        if (row.documentId === null) continue;
        removeRecordText(index, row);
        leftOut.delete(id);
        retold++;
        continue;
      }
      if (row.documentId !== null && saysAsMuch(row.contentHash, leftOut.get(id), replaced)) {
        continue;
      }
    }
    const reread = wanted.get(shard) ?? { from: offset, records: new Map() };
    reread.from = Math.min(reread.from, offset);
    // A record that comes back with nothing that holds only gets its row.
    reread.records.set(id, replaced ?? undefined);
    wanted.set(shard, reread);
  }
  for (const [shard, { from, records }] of wanted) {
    const partitionRoot = partitionDir(store.root, shard.partition);
    scanShard(shard.path, { offset: from, partitionRoot }, (r) => {
      const { id } = r.record;
      if (!records.has(id)) return;
      writerLeaseCheckIn();
      const pending = r.bodyState === "pending";
      const fields = records.get(id);
      records.delete(id);
      if (rows.has(id)) {
        if (pending) {
          awaitAgain(id, partitionRoot, r.record.sum);
          return;
        }
        rewriteRecordText(index, config, r.record, shard, fields);
        retold++;
      } else {
        const outcome = ingestRecord(
          index,
          config,
          r.record,
          shard,
          pending,
          read.replaced.get(id),
        );
        if (outcome === "added") added++;
        if (pending) pendingBlobs.push(blobPath(partitionRoot, r.record.sum));
      }
      if (fields === undefined || pending) leftOut.delete(id);
      else leftOut.set(id, leftOutNow(index, id, fields));
    });
  }
  writeLeftOut(index, leftOut);
  // A record its shard no longer holds where the fold met it: the shard
  // changed since, and the next pass settles it.
  const complete = foldComplete(read) && [...wanted.values()].every((w) => w.records.size === 0);
  if (!complete) oweFold(index);
  return { complete, removed, added, retold, pendingBlobs };
}

/**
 * Whether an indexed text with the hash `contentHash` leaves out exactly the
 * fields `replaced`, as `said` tells of it (`STORE_LEFT_OUT_KEY`).
 */
function saysAsMuch(
  contentHash: string | null,
  said: LeftOut | undefined,
  replaced: ReadonlySet<string> | undefined,
): boolean {
  if (said === undefined) return replaced === undefined;
  return (
    said.hash === contentHash &&
    said.fields.size === replaced?.size &&
    [...said.fields].every((field) => replaced.has(field))
  );
}

/**
 * The last fold read per store root, with every input of the cold read it
 * came from ({@link visibilityInputs}). The fold that ends a catch-up
 * leaves it here, so the search that follows a write does not read the
 * store a second time.
 *
 * THE INVARIANT: a cached visibility answer is served only if a cold read
 * now would give the same answer or fail closed. A cold read
 * ({@link forgottenInShards}) depends on exactly these inputs, and the
 * cache key covers each one:
 *
 *  1. which partitions this machine holds, and the shard quarantine
 *     ledger (a quarantined line reads differently);
 *  2. the set of shard names of the streams the folds read, regular or not (a name that is no
 *     regular file is a gap: a tombstone, mark or approval may sit in it);
 *  3. each listed shard's identity, size and mtime (its bytes, a corrupt
 *     line among them);
 *  4. whether each listed shard can be opened (one that cannot is a gap
 *     even with its stat unchanged);
 *  5. every blob that supplies a fold input, present or absent: the body
 *     of a spilled record is read from it, and one that appears or goes
 *     changes what the folds see.
 *
 * Input 5 is checked on every hit; the others form the stamp.
 * A read is cached only when the blob stamps taken right after it still
 * describe what it read (every pending blob still absent, every arrived
 * one still present), so a blob that moved during the read never vouches
 * for it, and only when every shard it failed to read is one that cannot
 * be opened: any other failure may pass at the next read. Cost: the check
 * is one directory listing per device folder, one stat and one access check
 * per shard and two `lstat`s per spilled fold blob, against a full read of
 * every such shard for a cold read.
 */
const visibilityCache = new Map<
  string,
  {
    readonly stamp: string;
    readonly blobs: ReadonlyArray<string>;
    readonly blobsStamp: string;
    readonly value: ForgettingRead;
  }
>();

/** Inputs 1 to 4 of the cold read ({@link visibilityCache}), as one stamp. */
function visibilityInputs(store: IndexedStore, listed: ReadonlyArray<ShardStat>): string {
  return [
    store.partitions.join(","),
    `quarantine=${quarantineStamp(store.root)}`,
    `irregular=${[...irregularStreams(store)].join(",")}`,
    ...listed
      .filter(isFoldShard)
      .map((s) => `${s.key}:${s.identity}:${s.size}:${s.mtimeMs}:${canOpen(s.path)}`)
      .toSorted(),
  ].join("\n");
}

function canOpen(path: string): boolean {
  try {
    accessSync(path, fsConstants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * What the folds read in the shards among `shards`, from the cache only
 * under its invariant ({@link visibilityCache}), otherwise from the store.
 */
function readFolds(store: IndexedStore, listed: ReadonlyArray<ShardStat>): ForgettingRead {
  const shards = listed.filter(isFoldShard);
  const stamp = visibilityInputs(store, shards);
  const cached = visibilityCache.get(store.root);
  if (
    cached !== undefined &&
    cached.stamp === stamp &&
    blobStamps(cached.blobs).join("\n") === cached.blobsStamp
  ) {
    return cached.value;
  }
  visibilityCache.delete(store.root);
  const read = forgottenInShards(store, shards);
  if (read.failed.some((shard) => canOpen(shard.path))) return read;
  // Input 5, stamped right after the read. It vouches for the read only
  // when it still says what the read saw: each pending blob absent, each
  // arrived one present; otherwise the answer is served but not kept.
  const blobKeys = read.spilledBlobs.map((b) => b.key);
  const blobs = blobStamps(blobKeys);
  const consistent = read.spilledBlobs.every((b, i) =>
    b.pending ? blobs[i] === "absent" : blobs[i] !== "absent",
  );
  if (consistent && visibilityInputs(store, shards) === stamp) {
    visibilityCache.set(store.root, {
      stamp,
      blobs: blobKeys,
      blobsStamp: blobs.join("\n"),
      value: read,
    });
  }
  return read;
}

/**
 * The {@link StoreVisibility} of `store`; null when its shards cannot be
 * listed (the caller then shows no fold record: fail closed).
 */
export function storeRecordVisibility(store: IndexedStore): StoreVisibility | null {
  try {
    return readFolds(store, new ShardScanner(store).scan());
  } catch {
    visibilityCache.delete(store.root);
    return null;
  }
}

/**
 * Take out of `index`, open for writing, every record and every text its
 * store's readers no longer show: for a staging index a rebuild resumes,
 * which an earlier run built before records it holds may have been
 * forgotten or replaced. Returns how many rows left the index; 0 without a
 * store.
 */
export function dropForgottenRecords(index: Store, config: ResolvedSearchConfig): number {
  const store = config.brainStore;
  if (store === null || store === undefined) return 0;
  const { removed, retold } = keepWriterLeasesFresh(WRITER_LEASE_BLOCKING_BUDGET_MS, () =>
    settleRecords(index, config, store, false),
  );
  if (removed + retold > 0) index.bumpIndexRevision();
  return removed;
}

/**
 * Bring `index` level with the shards in `shards`; returns what changed.
 *
 * A shard read from its start is one synchronous read of the whole file,
 * which a check-in cannot interrupt, so the pass runs with the writer lock
 * it holds kept fresh off this thread; the check-ins below cover the rest.
 */
function syncShards(
  index: Store,
  config: ResolvedSearchConfig,
  store: IndexedStore,
  shards: ReadonlyArray<ShardStat>,
  onShard?: ShardProgress,
  preScan?: StoreVisibility,
): SyncTotals {
  return keepWriterLeasesFresh(WRITER_LEASE_BLOCKING_BUDGET_MS, () =>
    syncShardsInPass(index, config, store, shards, onShard, preScan),
  );
}

/**
 * Progress of a pass: called after each record and at the end of each
 * shard with the bytes of that shard read so far and the records added.
 */
type ShardProgress = (shard: ShardStat, bytesRead: number, added: number) => void;

function syncShardsInPass(
  index: Store,
  config: ResolvedSearchConfig,
  store: IndexedStore,
  shards: ReadonlyArray<ShardStat>,
  onShard?: ShardProgress,
  preScan?: StoreVisibility,
): SyncTotals {
  const db = index.brainRecordsConnection();
  const marks = readWatermarks(db);
  const device = config.searchOperations.readDeviceId(config.configPath);
  const totals: SyncTotals = {
    shardsRead: 0,
    foldRead: 0,
    added: 0,
    removed: 0,
    retold: 0,
    completed: 0,
    remoteHlc: null,
    pendingBlobs: new Map(),
    leftOut: new Map(),
    ...(onShard !== undefined ? { progress: onShard } : {}),
    ...(preScan !== undefined ? { skip: preScan.hidden, replaced: preScan.replaced } : {}),
  };
  // Asked before this pass moves the marks.
  const owedBefore = foldOwed(db, marks, (key) => index.getState(key));
  try {
    const orphans: Orphans = new Map();
    const present = new Set<string>();
    // Every shard read from its start this pass (the orphan settling skips
    // re-reading them).
    const readInFull = new Set<string>();
    const next: StoreWatermark[] = [];
    for (const shard of shards) {
      writerLeaseCheckIn();
      present.add(shard.key);
      const mark = marks.get(shard.key);
      if (mark !== undefined && sameStat(mark, shard)) continue;
      const read = readOneShard(index, config, store, shard, mark, totals, device, orphans);
      if (read.fromStart) readInFull.add(shard.key);
      next.push(read.watermark);
      onShard?.(shard, shard.size, totals.added);
    }
    const vanished = [...marks.keys()].filter((key) => !present.has(key));
    for (const key of vanished) {
      for (const id of recordIdsOfShard(db, key)) if (!orphans.has(id)) orphans.set(id, key);
    }
    writerLeaseCheckIn();
    const settled = settleOrphans(index, config, store, shards, orphans, readInFull);
    writerLeaseCheckIn();
    totals.removed += settled.removed;
    // A forgotten signal leaves the index with its tombstone (FORMAT.md,
    // "Removal"), an entity marked tombstoned with its mark, and the text
    // of a page with the version that replaced it (`forgotten.ts`): a pass
    // that read any record of those folds, or lost one, owes the fold that
    // decides again. Owed before the watermarks move, so a pass that stops
    // in between leaves it to the next one.
    if (owedBefore || totals.foldRead + settled.removed > 0) oweFold(index);
    if (totals.leftOut.size > 0) {
      writeLeftOut(index, new Map([...leftOutFields(index), ...totals.leftOut]));
    }
    // Watermarks move only once the orphans are settled: a pass that
    // stops before that reads the same shards again next time, and a
    // shard whose orphans could not be settled keeps its old watermark
    // (a vanished one keeps its row), so the next pass meets them again.
    for (const w of next) if (!settled.retry.has(w.shard)) writeWatermark(db, w);
    for (const key of vanished) if (!settled.retry.has(key)) deleteWatermark(db, key);
    for (const pending of pendingRecords(db)) {
      const partitionRoot = partitionDir(store.root, pending.partition as StorePartition);
      const path = blobPath(partitionRoot, pending.sum);
      const before = statShardFile(path);
      // A blob that is absent, still arriving, or that can never hold the
      // body (hash-valid but not the record's JSON object) keeps the
      // record pending; it never throws out of the pass.
      const blob = readBlobBody(partitionRoot, pending.sum);
      if (blob.status !== "ok") {
        totals.pendingBlobs.set(path, before);
        continue;
      }
      // Owed before the body lands: a fold that then throws is retried
      // by the next catch-up, which would otherwise find nothing pending
      // and every shard level, and return at once.
      if (isFoldInput(pending.stream, pending.kind)) oweFold(index);
      completePendingRecord(index, config, pending, blob.body);
      totals.completed++;
    }
    // One fold for the whole pass, once every body that arrived is whole:
    // it takes out what is forgotten or replaced and brings back what holds
    // again (a mark or a removal undone).
    let complete = true;
    if (index.getState(STORE_FOLD_CLEANUP_KEY) === "1") {
      const outcome = settleRecords(index, config, store, true);
      totals.removed += outcome.removed;
      totals.added += outcome.added;
      totals.retold += outcome.retold;
      // A record this fold brought back, or met, with its body pending is
      // watched like every other pending body, so its blob's arrival
      // triggers the next pass (the loop above ran before it existed).
      // Watched as not looked at (`null`), never with a stat taken now: a
      // blob that arrived after the revival read it as pending would
      // otherwise read as already seen, and the record would stay pending.
      for (const path of outcome.pendingBlobs) totals.pendingBlobs.set(path, null);
      complete = outcome.complete;
    }
    if (complete) settleFold(index);
  } finally {
    // Whatever was already written moves the revision, even when a later
    // shard throws: the next pass finds those shards level and changes
    // nothing, so it would never bump for them.
    if (totals.added + totals.removed + totals.retold + totals.completed > 0) {
      index.bumpIndexRevision();
    }
  }
  if (device !== null && totals.remoteHlc !== null) {
    try {
      observeClock(store.deviceStateDir, device, parseHlc(totals.remoteHlc)!);
    } catch {
      // The receive rule is best effort here: the next catch-up raises it.
    }
  }
  return totals;
}

/**
 * Ingest the whole store into an index that is open for writing: the
 * rebuild path, which builds a staging index before the swap. Every
 * shard is read from offset 0 there, so records an older binary skipped
 * for an unknown format version are picked up.
 */
export function ingestStoreInto(
  index: Store,
  config: ResolvedSearchConfig,
  onProgress?: (bytesDone: number, bytesTotal: number, records: number) => void,
): void {
  const store = config.brainStore;
  if (store === null || store === undefined) return;
  const shards = buildOrder(new ShardScanner(store).scan());
  const bytesTotal = shards.reduce((sum, s) => sum + s.size, 0);
  // A search can read the staging index while it is built, so a record
  // the store has already forgotten (a removed signal, preference or lane
  // entry, an entity marked tombstoned), and a text a later version
  // replaced, is never written into it: the folds run before the first
  // document. What is forgotten or replaced while the build runs is taken
  // out at the end of the pass, as a catch-up takes it out of a live index.
  const preScan = keepWriterLeasesFresh(WRITER_LEASE_BLOCKING_BUDGET_MS, () =>
    readFolds(store, shards),
  );
  // A pre-scan with a gap skips what it could read, and the fold is owed:
  // the index the build makes carries that debt until a complete read.
  if (!foldComplete(preScan)) oweFold(index);
  // Said before the texts are written, without a hash: a build that is
  // stopped leaves the text of such a record open, and the next fold writes
  // it anew. Only of records the index does not hold yet.
  const rows = recordTextRows(index.brainRecordsConnection(), FOLD_STREAMS);
  const leftOut = leftOutFields(index);
  for (const [id, fields] of preScan.replaced) {
    if (fields !== null && !rows.has(id)) leftOut.set(id, { hash: "", fields });
  }
  writeLeftOut(index, leftOut);
  // The shards finished before the current one, and the current one.
  let finished = 0;
  let current: ShardStat | null = null;
  syncShards(
    index,
    config,
    store,
    shards,
    (shard, bytesRead, added) => {
      if (shard !== current) {
        if (current !== null) finished += current.size;
        current = shard;
      }
      onProgress?.(finished + Math.min(bytesRead, shard.size), bytesTotal, added);
    },
    preScan,
  );
}

/** Shards of the `log` stream go last in a rebuild ({@link buildOrder}). */
function buildRank(shard: ShardStat): number {
  return shard.stream === "log" ? 1 : 0;
}

/** `private` shards go first in a rebuild ({@link buildOrder}). */
function partitionRank(shard: ShardStat): number {
  return shard.partition === "private" ? 0 : 1;
}

/**
 * The order a rebuild ingests shards in. A search can answer from the
 * staging index while it is built, so what recall needs most goes first:
 * every stream but `log` (signals, preferences, decisions, topics), then
 * the log, newest month first.
 *
 * The first copy of a record id indexed wins (`ingestRecord` refuses a
 * copy from the other partition), so every `private` shard goes before
 * every `shared` one: an id found in both (an anomaly doctor reports; the
 * two copies are one envelope, so only the partition and with it the
 * visibility differ) is indexed from its private copy, as every catch-up
 * does (it reads the shards in key order, `private/` first) and as every
 * rebuild did before this order. Within one partition a record id has one
 * text (records are immutable), so the order there changes nothing in the
 * finished index.
 */
function buildOrder(shards: ReadonlyArray<ShardStat>): ShardStat[] {
  return shards.toSorted(
    (a, b) =>
      partitionRank(a) - partitionRank(b) ||
      buildRank(a) - buildRank(b) ||
      posix.basename(b.rel).localeCompare(posix.basename(a.rel)) ||
      a.key.localeCompare(b.key),
  );
}

/** Catch the index of `config` up with its brain store; never throws. */
export async function catchUpBrainStore(
  config: ResolvedSearchConfig,
  opts: CatchUpOptions = {},
): Promise<CatchUpResult> {
  const store = config.brainStore;
  if (store === null || store === undefined) return { skipped: "no-store", ...NOTHING };
  const state = stateFor(config, store);
  const now = Date.now();
  if (opts.force !== true && now - state.lastCheckMs < catchUpIntervalMs()) {
    return { skipped: "throttled", ...NOTHING };
  }
  state.lastCheckMs = now;
  try {
    const indexIdentity = statShardFile(config.dbPath)?.identity ?? null;
    if (indexIdentity === null) {
      state.known = null;
      return { skipped: "no-index", ...NOTHING };
    }
    if (indexIdentity !== state.indexIdentity) {
      state.known = null;
      state.indexIdentity = indexIdentity;
    }
    const shards = state.scanner.scan();
    if (state.known === null) {
      const peek = peekIndex(config.dbPath, store);
      if (peek === null) return { skipped: "not-current", ...NOTHING };
      state.known = peek.known;
      state.pendingBlobs = peek.pendingBlobs;
      state.cleanupOwed = peek.cleanupOwed;
      state.owedFor = null;
    }
    // A fold an earlier pass owed and did not finish is run before any
    // early return, unless it would meet the same unreadable file.
    if (
      unchanged(state.known, shards) &&
      !blobMoved(state.pendingBlobs) &&
      (!state.cleanupOwed ||
        (state.owedFor !== null && state.owedFor === visibilityInputs(store, shards)))
    ) {
      return { skipped: null, ...NOTHING };
    }
    if (isWriterLockHeld(config.dbPath)) return { skipped: "locked", ...NOTHING };
    const index = await Store.open(config, { mode: "write" });
    try {
      const totals = syncShards(index, config, store, shards);
      state.known = knownFrom(readWatermarks(index.brainRecordsConnection()));
      state.pendingBlobs = totals.pendingBlobs;
      state.cleanupOwed = index.getState(STORE_FOLD_CLEANUP_KEY) === "1";
      const last = visibilityCache.get(store.root);
      state.owedFor = last !== undefined && last.value.gaps.size > 0 ? last.stamp : null;
      return {
        skipped: null,
        shardsRead: totals.shardsRead,
        added: totals.added,
        removed: totals.removed,
        completed: totals.completed,
      };
    } finally {
      await index.close();
    }
  } catch (e) {
    if (e instanceof MissingOperationError) throw e;
    state.known = null;
    if (e instanceof SearchError && e.code === "INDEX_LOCKED")
      return { skipped: "locked", ...NOTHING };
    return { skipped: "failed", ...NOTHING, error: e instanceof Error ? e.message : String(e) };
  }
}
