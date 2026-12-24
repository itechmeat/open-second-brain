/**
 * Names the store-aware search index uses (design D5): how a brain record
 * is keyed in the `documents` table, which streams are searchable, the
 * catch-up throttle, and the two values of the document source column.
 * Where the index lies is a fact of storage (`src/core/store/index-location.ts`).
 *
 * The store's own names (partitions, streams, file names) stay in
 * `src/core/store/constants.ts`; this module only names what the index
 * adds on top of them.
 */

import type { StoreStream } from "../../store-engine/index.ts";

// The record path prefix is a fact the reach rule of the sources reads as
// well; it lives in `brain/provenance/store-record-path.ts` and is
// re-exported here by name.
export {
  STORE_RECORD_PATH_PREFIX,
  isStoreRecordPath,
} from "../../sources/provenance/store-record-path.ts";

/**
 * Streams whose records are made searchable through the chunk and FTS
 * path. Every stream is still ingested into the `records` table (the
 * change probe reports all of them); ledgers, settings and digests are
 * bookkeeping that would only add noise to recall.
 */
export const SEARCHABLE_STORE_STREAMS: ReadonlySet<StoreStream> = new Set<StoreStream>([
  "events",
  "log",
  "topics",
]);

/** Environment variable that sets the catch-up throttle in milliseconds (0 checks on every read). */
export const STORE_CATCH_UP_INTERVAL_ENV = "OPEN_SECOND_BRAIN_STORE_CATCHUP_INTERVAL_MS";

/** Default catch-up throttle: shards are stat'ed at most once per second per process. */
export const STORE_CATCH_UP_INTERVAL_MS = 1000;

/** The two values of `documents.source`. */
export const DOCUMENT_SOURCE = Object.freeze({
  /** A user note from the vault. */
  note: "note",
  /** A brain record: a store record, or a page of the legacy `Brain/` tree. */
  brain: "brain",
} as const);
export type DocumentSource = (typeof DOCUMENT_SOURCE)[keyof typeof DOCUMENT_SOURCE];

/** The caller-facing values of the search `source` option. */
export const SEARCH_SOURCES = Object.freeze(["notes", "brain"] as const);
export type SearchSource = (typeof SEARCH_SOURCES)[number];

/** Whether `value` is one of {@link SEARCH_SOURCES}. */
export function isSearchSource(value: unknown): value is SearchSource {
  return typeof value === "string" && (SEARCH_SOURCES as ReadonlyArray<string>).includes(value);
}

/** The document source a search source keeps. */
export function documentSourceFor(source: SearchSource): DocumentSource {
  return source === "notes" ? DOCUMENT_SOURCE.note : DOCUMENT_SOURCE.brain;
}

/**
 * `index_state` key set once the index has read a record that sets or
 * clears an entity's lifecycle status (`forgotten.ts`): from then on a
 * catch-up that adds a record of an entity fold looks for marked entities
 * again, as it does once the index holds a tombstone.
 */
export const STORE_LIFECYCLE_MARKS_KEY = "store_lifecycle_marks_seen";

/**
 * `index_state` key set before a catch-up completes the pending body of a
 * fold record (a late tombstone, mark or approval) and cleared only once
 * the forgetting fold that follows has run: a pass that throws in between
 * leaves it set, and every later catch-up runs that fold before it may
 * take its no-change early return.
 */
export const STORE_FOLD_CLEANUP_KEY = "store_fold_cleanup_owed";

/** `index_state` key of the index generation the change probe's watermarks are bound to. */
export const STORE_INDEX_GENERATION_KEY = "store_index_generation";

/**
 * `index_state` key of the highest ingest sequence a removed record held.
 * New records are numbered above it, so removing the newest record never
 * lets the next one reuse its sequence behind a change-probe watermark.
 */
export const STORE_RECORD_SEQ_FLOOR_KEY = "store_record_seq_floor";
