/**
 * Write one brain store record into the index, or take one out (design
 * D5): the `records` row, and for a searchable stream the document and
 * chunks its text is searched through.
 *
 * Idempotent by record id. Records are immutable (their id names one
 * envelope and its checksum), so a record already indexed with its body
 * only has its shard attribution refreshed on a re-read; it is re-chunked
 * only when its body was a pending blob that has since arrived.
 */

import { posix } from "node:path";

import { boundaryToMs, REMOTE_DENY_VISIBILITY_TOKEN } from "../../paths/index.ts";
import { sha256Hex } from "../../integrity/index.ts";
import { STORE_FORMAT_VERSION } from "../../store-engine/index.ts";
import type { StoreRecord } from "../../store-engine/index.ts";
import { chunkMarkdown } from "../chunker.ts";
import { expandTextForDenseScriptFts } from "../dense-script-tokenizer.ts";
import { extractEntities } from "../entities.ts";
import { resolveEventAnchor } from "../event-anchor.ts";
import { SIGNAL_KIND } from "../../store/constants.ts";
import { LANE_ENTRY_KIND } from "../../store/lane-records.ts";
import type { Store } from "../store.ts";
import {
  clearStoreTables,
  deleteRecordRow,
  getRecord,
  holdsStoreRows,
  recordTextHash,
  storeRecordDocumentPaths,
  upsertRecord,
  type RecordRow,
  type RecordTextRow,
  type StoredRecord,
} from "../store/brain-records.ts";
import type { ChunkInput } from "../store/chunks.ts";
import type { DocumentInput } from "../store/documents.ts";
import type { ResolvedSearchConfig } from "../types.ts";
import {
  SEARCHABLE_STORE_STREAMS,
  STORE_FOLD_SETTLED_KEY,
  STORE_LEFT_OUT_KEY,
} from "./constants.ts";
import { STORE_RECORD_PATH_PREFIX } from "../../sources/provenance/store-record-path.ts";
import { renderRecordText } from "./record-text.ts";
import { isFoldInput, type ReplacedFields } from "./forgotten.ts";
import type { ShardStat } from "./shard-scan.ts";

/** The `documents.path` a store record's text is indexed under. */
export function storeRecordPath(partition: string, id: string): string {
  return posix.join(STORE_RECORD_PATH_PREFIX, partition, id);
}

function authorityOf(record: StoreRecord): string | null {
  const value = record.body["authority"];
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function physicalSeconds(hlc: string): number {
  const ms = Number(hlc.split(".")[0]);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

/** Where a record was read from: the parts of a {@link ShardStat} ingest needs. */
export type RecordPlace = Pick<ShardStat, "key" | "partition" | "stream" | "ledger">;

/**
 * What {@link ingestRecord} did. `refused`: the id is already indexed
 * from the other partition. Records never move between partitions, so the
 * second copy is not indexed (it could otherwise relabel or shadow the
 * first); doctor reports such ids.
 */
export type IngestOutcome = "added" | "refreshed" | "unchanged" | "refused";

/** What the text of a record leaves out, and the hash of the text that does. */
export interface LeftOut {
  readonly hash: string;
  readonly fields: ReadonlySet<string>;
}

/** The body fields the index left out of each record's text (`STORE_LEFT_OUT_KEY`). */
export function leftOutFields(index: Store): Map<string, LeftOut> {
  const stored = JSON.parse(index.getState(STORE_LEFT_OUT_KEY) ?? "{}") as Record<string, string[]>;
  return new Map(
    Object.entries(stored).map(([id, [hash, ...fields]]) => [
      id,
      { hash: hash ?? "", fields: new Set(fields) },
    ]),
  );
}

/** What is said of the text of `id` just written without `fields`. */
export function leftOutNow(index: Store, id: string, fields: ReadonlySet<string>): LeftOut {
  return { hash: recordTextHash(index.brainRecordsConnection(), id) ?? "", fields };
}

/** Record what the texts of the index leave out, in the transaction that writes them. */
export function writeLeftOut(index: Store, leftOut: ReadonlyMap<string, LeftOut>): void {
  const text = JSON.stringify(
    Object.fromEntries(
      [...leftOut].map(([id, { hash, fields }]) => [id, [hash, ...[...fields].toSorted()]]),
    ),
  );
  if (index.getState(STORE_LEFT_OUT_KEY) !== text) index.setState(STORE_LEFT_OUT_KEY, text);
}

/** `record` without the body fields a later version replaced (`forgotten.ts`, `replacedText`). */
function withoutReplaced(record: StoreRecord, replaced: ReadonlySet<string>): StoreRecord {
  const body: Record<string, unknown> = { ...record.body };
  for (const path of replaced) {
    const dot = path.indexOf(".");
    if (dot < 0) {
      delete body[path];
      continue;
    }
    const outer = path.slice(0, dot);
    const { [path.slice(dot + 1)]: _replaced, ...rest } = body[outer] as Record<string, unknown>;
    body[outer] = rest;
  }
  return { ...record, body };
}

/** The body fields that hold the frontmatter of a page one record keeps whole. */
const PAGE_FIELDS_OF_KIND: ReadonlyMap<string, string> = new Map([
  [LANE_ENTRY_KIND, "fields"],
  [SIGNAL_KIND, "frontmatter"],
]);

type StatedDates = Required<
  Pick<DocumentInput, "authoredAt" | "eventAnchor" | "eventTimeMinMs" | "eventTimeMaxMs">
>;

/**
 * The dates a page states of itself, in the columns the same page fills as a
 * file: when it was written, and the window it is valid in. A record of
 * another kind, or a page that states none, is judged by its record's time. A
 * rule is one of those: it is kept in parts, and the part that ends its
 * validity is not the one that holds its words. A signal is judged by the dates
 * it was captured with: a date given to it later is another record.
 */
function statedDates(record: StoreRecord): StatedDates {
  const field = PAGE_FIELDS_OF_KIND.get(record.kind);
  const held = field === undefined ? undefined : record.body[field];
  const { authored_at, valid_from, valid_until } = (held ?? {}) as Record<string, unknown>;
  const window = resolveEventAnchor({ valid_from, valid_until }, "");
  // As stated, one still to come included: the ranker judges the column each
  // time it reads it, and an unchanged record is not read here again.
  const authored = boundaryToMs(authored_at);
  return {
    authoredAt: authored === null ? null : Math.floor(authored / 1000),
    eventAnchor: window,
    eventTimeMinMs: window?.startMs ?? null,
    eventTimeMaxMs: window?.endMs ?? null,
  };
}

function indexText(
  store: Store,
  config: ResolvedSearchConfig,
  whole: StoreRecord,
  shard: RecordPlace,
  pending: boolean,
  leftOut: ReadonlySet<string> | undefined,
): number {
  // A body that has not arrived has no fields to leave out.
  const record = leftOut === undefined || pending ? whole : withoutReplaced(whole, leftOut);
  const { title, content } = renderRecordText(record, shard.stream, pending);
  const docId = store.upsertDocument({
    path: storeRecordPath(shard.partition, record.id),
    title,
    contentHash: sha256Hex(content),
    mtime: physicalSeconds(record.hlc),
    size: Buffer.byteLength(content),
    pageType: null,
    ...statedDates(record),
    // A private-partition record is reserved exactly like a page that
    // declares `visibility: private`.
    visibility: shard.partition === "private" ? [REMOTE_DENY_VISIBILITY_TOKEN] : [],
    pinned: false,
  });
  const chunked = chunkMarkdown(content, title, {
    maxTokens: config.chunkSize,
    minTokens: config.chunkMinSize,
    overlapTokens: config.chunkOverlap,
  });
  const inputs: ChunkInput[] = chunked.chunks.map((c) => ({
    chunkIndex: c.chunkIndex,
    content: c.content,
    ftsContent: expandTextForDenseScriptFts(c.content),
    contentHash: sha256Hex(c.content),
    startLine: c.startLine,
    endLine: c.endLine,
    tokenCount: c.tokenCount,
    headingPath: c.headingPath,
  }));
  const replaced = store.replaceDocumentChunks(docId, inputs);
  replaced.chunkIds.forEach((cid, i) => {
    if (!replaced.keptChunkIds.has(cid)) {
      store.replaceEntities(cid, extractEntities(chunked.chunks[i]!.content));
    }
  });
  return docId;
}

function rowOf(
  record: StoreRecord,
  shard: RecordPlace,
  pending: boolean,
  existing: StoredRecord | null,
): RecordRow {
  return {
    id: record.id,
    partition: shard.partition,
    stream: shard.stream,
    ledger: shard.ledger,
    kind: record.kind,
    scope: record.scope,
    topic: record.topic,
    hlc: record.hlc,
    device: record.device,
    agent: record.agent,
    authority: pending ? (existing?.authority ?? null) : authorityOf(record),
    sum: record.sum,
    shard: shard.key,
    bodyPending: pending,
  };
}

/**
 * Ingest one verified record read from `shard`. `replaced` says what of
 * its text a later version replaced: those fields are left out of the
 * text, and a record of which nothing holds (`null`) gets its row and no
 * text. A record the folds read that stands without a text is such a one;
 * it is left to the fold that ends the pass (`catch-up.ts`).
 */
export function ingestRecord(
  store: Store,
  config: ResolvedSearchConfig,
  record: StoreRecord,
  shard: RecordPlace,
  pending: boolean,
  replaced?: ReplacedFields,
): IngestOutcome {
  const db = store.brainRecordsConnection();
  const existing = getRecord(db, record.id);
  if (existing !== null && existing.partition !== shard.partition) return "refused";
  const row = rowOf(record, shard, pending, existing);
  const searchable = SEARCHABLE_STORE_STREAMS.has(shard.stream);
  const settled =
    existing !== null &&
    (existing.documentId !== null || !searchable || isFoldInput(shard.stream, record.kind));
  if (existing !== null && !existing.bodyPending && settled) {
    if (existing.shard !== shard.key)
      upsertRecord(db, { ...row, bodyPending: false }, existing.documentId);
    return "unchanged";
  }
  if (existing !== null && existing.bodyPending && pending) {
    if (existing.shard !== shard.key) upsertRecord(db, row, existing.documentId);
    return "unchanged";
  }
  const docId =
    searchable && replaced !== null
      ? indexText(store, config, record, shard, pending, replaced)
      : null;
  // The placeholder of a body that was awaited until now.
  if (docId === null && existing !== null && existing.documentId !== null) {
    removeRecordText(store, existing);
  }
  upsertRecord(db, row, docId);
  return existing === null ? "added" : "refreshed";
}

/**
 * Write the text of a record the index holds again, without the fields
 * `replaced` names: what holds of it has changed since it was indexed. An
 * unchanged chunk keeps its embedding.
 */
export function rewriteRecordText(
  store: Store,
  config: ResolvedSearchConfig,
  record: StoreRecord,
  shard: RecordPlace,
  replaced: ReadonlySet<string> | undefined,
): void {
  const db = store.brainRecordsConnection();
  const existing = getRecord(db, record.id);
  if (existing === null || existing.partition !== shard.partition) return;
  const docId = indexText(store, config, record, shard, false, replaced);
  upsertRecord(db, rowOf(record, shard, false, existing), docId);
}

/**
 * Index the body of a record that was ingested while its blob was still
 * pending, now that the blob has arrived.
 */
export function completePendingRecord(
  store: Store,
  config: ResolvedSearchConfig,
  stored: StoredRecord,
  body: StoreRecord["body"],
): void {
  const record: StoreRecord = {
    v: STORE_FORMAT_VERSION,
    id: stored.id,
    hlc: stored.hlc,
    device: stored.device,
    agent: stored.agent,
    kind: stored.kind,
    scope: stored.scope,
    topic: stored.topic,
    sum: stored.sum,
    body,
  };
  const place: RecordPlace = {
    key: stored.shard,
    partition: stored.partition as RecordPlace["partition"],
    stream: stored.stream as RecordPlace["stream"],
    ledger: stored.ledger,
  };
  ingestRecord(store, config, record, place, false);
}

/** Take the text of a record of which nothing holds any more out of the index; its row stays. */
export function removeRecordText(store: Store, record: RecordTextRow): void {
  // The row's reference to the document clears itself (`ON DELETE SET NULL`).
  store.deleteDocument(storeRecordPath(record.partition, record.id));
}

/** Remove one record and its document from the index. */
export function removeRecord(store: Store, record: RecordTextRow): void {
  if (record.documentId !== null)
    store.deleteDocument(storeRecordPath(record.partition, record.id));
  deleteRecordRow(store.brainRecordsConnection(), record.id);
}

/**
 * Take every brain store record out of an index whose vault no longer
 * reads a store (the store was turned off, removed, or no longer
 * resolves). Only an index file shared by both modes (an explicit
 * `search_db_path`) can be in that state; the vault sweep never removes
 * these documents, so this is their cleanup. Returns the number of
 * documents removed, or null when the index held nothing of a store.
 */
export function purgeStoreRecords(store: Store): number | null {
  const db = store.brainRecordsConnection();
  const paths = storeRecordDocumentPaths(db, `${STORE_RECORD_PATH_PREFIX}/`);
  if (paths.length === 0 && !holdsStoreRows(db)) return null;
  for (const path of paths) store.deleteDocument(path);
  clearStoreTables(db);
  // What it says is of the texts just removed; the next store is folded anew.
  store.deleteState(STORE_LEFT_OUT_KEY);
  store.deleteState(STORE_FOLD_SETTLED_KEY);
  return paths.length;
}
