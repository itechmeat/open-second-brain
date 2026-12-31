/**
 * The query side of forgetting (`forgotten.ts`): a store record a search
 * ranked is shown only when the ingest would hold it.
 *
 * The index leaves forgotten and staged records out when it ingests and
 * takes them out when a catch-up meets their tombstone, mark or staging,
 * but between a catch-up's commits and its end-of-pass fold, between two
 * catch-ups, and on an index built by an older binary, it can still hold
 * one. So every ranked record of a kind the folds read (`isFoldInput`: a
 * signal's, a preference's, a lane entry's, a pin's, a topic's, their
 * tombstones included) is checked against the same rule over the store as
 * it is now (`storeRecordVisibility`, cached until a shard they read
 * changes): it
 * stays only when the store holds it whole and the rule does not hide it.
 * Everything not known to be visible fails closed: a store that cannot be
 * read, a record row that cannot be looked up, a body still pending, a
 * record the store no longer holds.
 *
 * A log event is shown unless it references a forgotten record itself
 * (`forgotten.ts`, `namesForgottenEntity`: its id, its page path or a
 * link to it, never a bare word it shares with one): the record the user
 * forgot must not stay findable through the events that name it. When
 * the store cannot be read, a log event fails closed like a fold record.
 * While a file of `events` cannot be read at all, a removal may be in it,
 * and nothing of that stream is shown. No removal the user made is among
 * the topics, so those stay found as the index holds them. A corrupt line
 * takes nothing out of the answers: the other lines decide, as for every
 * reader on this machine. (It may have marked an entity private; no store
 * record is shown below local reach, `sources/provenance/reach-read.ts`.)
 *
 * The same check holds a replaced version back (`forgotten.ts`,
 * `replacedText`): a record of which nothing holds any more is not shown.
 * One of which a part was replaced is shown, also while the index still
 * holds that part: what still holds must not be lost with it.
 *
 * The pinned note of a project ends by itself, and a later one may follow it:
 * only the one in force by this machine's clock at the time of the search is
 * shown (`noteInForce`, which every reader of a note asks). That is asked
 * here and not of what is kept of the store, which stands until a file of it
 * changes: a date that passes changes none.
 *
 * Records of a kind no fold reads (evidence, ledger rows) pass: no
 * tombstone, mark, approval or later version applies to them.
 */

import type { Store } from "../store.ts";
import { getRecord } from "../store/brain-records.ts";
import { storeRecordVisibility, type StoreVisibility } from "./catch-up.ts";
import { BRAIN_PINNED_REL } from "../../brain/path-constants.ts";
import { RECORDS_TABLE } from "../schema.ts";
import {
  LOG_EVENT_KIND,
  PINNED_CLEAR_KIND,
  PINNED_PROJECT_SET_KIND,
  PINNED_SET_KIND,
} from "../../store/constants.ts";
import { noteInForce, PINNED_PROJECT_KINDS } from "../../store/fold-pinned.ts";
import { STORE_PARTITIONS } from "../../store-engine/index.ts";
import {
  isStoreRecordPath,
  STORE_RECORD_PATH_PREFIX,
} from "../../sources/provenance/store-record-path.ts";
import { isFoldInput, namesForgottenEntity, noForgottenRefs } from "./forgotten.ts";

/** The record id of a store record path (`.brain-store/<partition>/<id>`). */
function recordIdOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** The slot of an open index that holds what its judges say of their own reads. */
const SIGHT_SLOT = Symbol("store record sight");

interface Sight {
  /** Whether a record was judged that could not be seen whole. */
  incomplete: boolean;
  close(): void;
}

const sightOf = (index: Store): Sight =>
  index.slot(SIGHT_SLOT, (): Sight => ({ incomplete: false, close() {} }));

/**
 * Whether a judge of `index` could not see a record it was asked about since
 * the index was opened, which a search does for itself: the store, a file of
 * it, the record or its row in the index was not to be read. The verdict may
 * be another one at the next read, with nothing of the index changed, so an
 * answer made from it must not be kept.
 */
export function judgedUnseen(index: Store): boolean {
  return sightOf(index).incomplete;
}

/**
 * A judge of single store record paths over one index, reading the
 * store's visibility at most once: true for a path that is no store
 * record, and for a store record the ingest would hold. A record it cannot
 * see is noted ({@link judgedUnseen}).
 */
export function storeRecordJudge(index: Store): (path: string) => boolean {
  const unseen = (verdict: boolean): boolean => {
    sightOf(index).incomplete = true;
    return verdict;
  };
  let visibility: StoreVisibility | null | undefined;
  const visible = (): StoreVisibility | null => {
    if (visibility !== undefined) return visibility;
    const store = index.indexedBrainStore();
    visibility = store === null ? null : storeRecordVisibility(store);
    return visibility;
  };
  const db = index.brainRecordsConnection();
  return (path: string): boolean => {
    if (!isStoreRecordPath(path)) return true;
    const id = recordIdOf(path);
    let kind: string;
    let stream: string;
    let documentId: number | null;
    try {
      const row = getRecord(db, id);
      if (row === null) return false;
      kind = row.kind;
      stream = row.stream;
      documentId = row.documentId;
    } catch {
      return unseen(false);
    }
    if (kind === LOG_EVENT_KIND) {
      const v = visible();
      // The entities a log event names are of the `events` stream.
      if (v === null || v.gaps.has("events")) return unseen(false);
      if (noForgottenRefs(v.hiddenRefs) || documentId === null) return true;
      try {
        const text = index
          .getChunksByDocument(documentId)
          .map((c) => c.content)
          .join("\n");
        return !namesForgottenEntity(text, v.hiddenRefs);
      } catch {
        return unseen(false);
      }
    }
    if (!isFoldInput(stream, kind)) return true;
    const v = visible();
    if (v === null || (stream === "events" && v.gaps.has(stream))) return unseen(false);
    if (v.hidden.has(id)) return false;
    // The missing file may hold an undo: what the others replaced is not certain.
    if (v.gaps.has(stream)) return unseen(true);
    if (!v.known.has(id)) return unseen(false);
    if (v.replaced.get(id) === null) return false;
    const note = v.notes.get(id);
    if (note === undefined) return true;
    const { winner, ended } = noteInForce(note);
    return winner === id && !ended;
  };
}

/**
 * `ranked` without the store records the ingest would not hold (see the
 * module docblock). The same array when no row is a store record.
 */
export function applyStoreEntityFilter<
  T extends {
    readonly path: string;
    readonly duplicates?: ReadonlyArray<{ readonly path: string }>;
  },
>(ranked: ReadonlyArray<T>, index: Store): ReadonlyArray<T> {
  const named = (r: T): boolean =>
    isStoreRecordPath(r.path) || (r.duplicates ?? []).some((d) => isStoreRecordPath(d.path));
  if (!ranked.some(named)) return ranked;
  const shown = storeRecordJudge(index);
  const out: T[] = [];
  for (const row of ranked) {
    if (!shown(row.path)) continue;
    // The exact duplicates folded into a visible row are locations the
    // answer names too: a hidden record among them is dropped from the
    // row, which itself stays.
    const duplicates = row.duplicates;
    if (duplicates === undefined || duplicates.length === 0) {
      out.push(row);
      continue;
    }
    const kept = duplicates.filter((d) => shown(d.path));
    if (kept.length === duplicates.length) {
      out.push(row);
      continue;
    }
    const { duplicates: _dropped, ...rest } = row;
    out.push(
      (kept.length > 0 ? { ...rest, duplicates: Object.freeze(kept) } : rest) as unknown as T,
    );
  }
  return out;
}

/** A store record path anywhere in a string (a path, a `path:Lstart-Lend` pointer, a prompt). */
const STORE_RECORD_PATH_IN_TEXT_RE = new RegExp(
  `${STORE_RECORD_PATH_PREFIX.replace(".", "\\.")}/(?:${STORE_PARTITIONS.join("|")})/[0-9A-Za-z]+`,
  "g",
);

/** Every store record path any string below `value` names. */
function storeRecordPathsIn(value: unknown, out: Set<string>, depth = 0): void {
  if (depth > 32) return;
  if (typeof value === "string") {
    for (const match of value.matchAll(STORE_RECORD_PATH_IN_TEXT_RE)) out.add(match[0]);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) storeRecordPathsIn(item, out, depth + 1);
    return;
  }
  if (typeof value === "object" && value !== null) {
    for (const item of Object.values(value)) storeRecordPathsIn(item, out, depth + 1);
  }
}

/**
 * Whether a precomputed answer (a persistent query-cache row) may still be
 * served: every store record it names, in any field and any shape (results,
 * cards and their duplicate pointers, an evidence pack's records, dropped
 * candidates and union records, an iterative plan's prompt, a trace), and
 * every chunk id it hands the caller to come back with (`chunkIds`: an
 * iterative plan's pool), is a record the store rule still shows. Walked
 * generically rather than field by field, so a shape added later is
 * covered without a change here.
 */
export function precomputedAnswerAdmitted(
  outcome: unknown,
  index: Store,
  chunkIds: ReadonlyArray<number> = [],
): boolean {
  const paths = new Set<string>();
  storeRecordPathsIn(outcome, paths);
  if (chunkIds.length > 0) {
    const wanted = new Set(chunkIds);
    const hits = index.hydrateChunks([...wanted]);
    // A chunk id the index no longer holds names a record gone since: the
    // plan would hand the caller an id nothing answers for.
    if (hits.size < wanted.size) return false;
    for (const hit of hits.values()) paths.add(hit.path);
  }
  if (paths.size === 0) return true;
  const shown = storeRecordJudge(index);
  for (const path of paths) if (!shown(path)) return false;
  return true;
}

/** The notes of the projects the index holds, by their shards of `events`: they have an index. */
const PROJECT_NOTES_SQL =
  `SELECT id FROM ${RECORDS_TABLE} WHERE kind = ? AND ` +
  `(${STORE_PARTITIONS.map((one) => `shard GLOB '${one}/events/*'`).join(" OR ")})`;

/** The ids of the notes of projects `index` holds, those no search shows any more included. */
export function projectNotesHeld(index: Store): ReadonlyArray<string> {
  return index
    .brainRecordsConnection()
    .query<{ readonly id: string }, [string]>(PROJECT_NOTES_SQL)
    .all(PINNED_PROJECT_SET_KIND)
    .map(({ id }) => id);
}

/**
 * When the next note of a project ends that holds now (Unix ms); infinity when
 * none does, and `null` when the store cannot say: a note the index holds, or
 * a file that may hold one, is not to be read now. From the end on a later note
 * may be found that no answer before it names, as from the return of the file
 * on, and nothing of the index changes: what is kept of an answer must not
 * outlive it. The store is asked only when the index holds such a note.
 */
export function nextNoteEnd(index: Store, now: number): number | null {
  const held = projectNotesHeld(index);
  if (held.length === 0) return Number.POSITIVE_INFINITY;
  const store = index.indexedBrainStore();
  const seen = store === null ? null : storeRecordVisibility(store);
  if (seen === null || seen.gaps.has("events")) return null;
  if (held.some((id) => !seen.known.has(id))) return null;
  let next = Number.POSITIVE_INFINITY;
  for (const note of new Set(seen.notes.values())) {
    const { text, ended } = noteInForce(note, now);
    if (text === null || ended) continue;
    next = Math.min(next, Date.parse(text.expiresAt));
  }
  return next;
}

/** The kinds of the pinned notes, those of the projects and the shared one. */
const PINNED_NOTE_KINDS: ReadonlySet<string> = new Set([
  ...PINNED_PROJECT_KINDS,
  PINNED_SET_KIND,
  PINNED_CLEAR_KIND,
]);

/**
 * Whether a document of `index` is a pinned note, by its path: a record of
 * one of their kinds, or the page an earlier version keeps the shared one
 * in. A search nobody asked for leaves them out (`withoutPinnedNotes`). A
 * record that cannot be looked up counts as one: a note missed would reach a
 * session of another project.
 */
export function pinnedNoteJudge(index: Store): (path: string) => boolean {
  const db = index.brainRecordsConnection();
  return (path) => {
    if (!isStoreRecordPath(path)) return path === BRAIN_PINNED_REL;
    try {
      const row = getRecord(db, path.slice(path.lastIndexOf("/") + 1));
      return row === null || PINNED_NOTE_KINDS.has(row.kind);
    } catch {
      sightOf(index).incomplete = true;
      return true;
    }
  };
}
