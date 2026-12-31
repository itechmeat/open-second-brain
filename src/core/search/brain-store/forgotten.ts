/**
 * The brain store records the search index must not hold: every record an
 * entity reader leaves out of what it shows (design D5, FORMAT.md
 * "Removal"), and every record of a signal still waiting for write
 * approval. The ingest (`catch-up.ts`) and the query
 * (`entity-filter.ts`) both ask {@link forgottenRecordIds}, so they agree.
 *
 * A record counts as forgotten in two ways, and the index agrees with the
 * readers on both:
 *
 *  - A tombstone voided it (`signal-removed`, `preference-remove`,
 *    `lane-entry-remove`): {@link voidedRecordIds}.
 *  - Its entity carries the lifecycle mark `_status: tombstoned` (or the
 *    normalised `status: tombstoned`) in its current frontmatter or fields:
 *    a signal whose captured frontmatter, with every field change applied,
 *    is tombstoned (a signal the legacy `o2b brain lifecycle tombstone`
 *    marked before the migration carries the mark in its capture), a
 *    preference whose winning fields are tombstoned, a lane entry whose
 *    current fields are. Recall, the briefs, the active preferences and
 *    the dream pass leave such an entity out (`isTombstoned`), so every
 *    record of its history leaves the index.
 *
 * A staged signal (captured while write approval is on, state `staged`)
 * is kept out too, as the legacy index kept `Brain/pending/` out
 * (`admitToIndex`): no operator has admitted it yet. Once approved it is
 * an inbox signal and becomes searchable.
 *
 * A signal moved to another lifecycle state (consumed, archived, retired,
 * rejected) is not forgotten: its page stayed searchable in the legacy
 * tree, and its records stay searchable in the store.
 *
 * The NAME of a forgotten record leaves search too
 * ({@link forgottenEntityNames}, {@link namesForgottenEntity}): the
 * operational log's events are store records of their own (a signal's
 * `feedback` event, its `tombstone` event, a preference's `promote`),
 * and their bodies name the entity by id, so a search for the id or the
 * topic would otherwise still find what the user asked to forget. The
 * legacy index never held the log (its day shards are JSONL, which the
 * walk does not read), so leaving those events out of the answers keeps
 * the two layouts alike. The log itself keeps every event: it is the
 * append-only, hash-chained audit trail of what happened, and
 * `o2b brain log` still lists them. Only the search answers leave them
 * out, at query time (`entity-filter.ts`), so an event comes back the
 * moment its entity does (a tombstone undone, a staged signal approved).
 * Names are taken from the forgetting that is the user's decision: a
 * signal forgotten (`signal-removed`), tombstoned or staged, a
 * preference or lane entry tombstoned. A removal that is bookkeeping (a
 * moved lane entry's old place, a merged preference) hides no name.
 *
 * The text a later version replaced leaves the index as well
 * ({@link replacedText}): the store keeps every version of a page as a
 * record of its own, and a search is a reader of what holds now. The
 * versions stay in the store, where the history readers and an undo find
 * them, and in the `records` table, where the change probe counts them.
 */

import {
  isTombstoned,
  normalizeChainLink,
  VIEW_DECISIONS_DIR,
  VIEW_DECISIONS_PAGE,
} from "../../paths/index.ts";
import {
  DERIVED_FIELDS,
  PINNED_CLEAR_KIND,
  PINNED_SET_KIND,
  PREFERENCE_EVIDENCE_KIND,
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_SET_KIND,
  SIGNAL_KIND,
} from "../../store/constants.ts";
import {
  isUlid,
  prepareRecords,
  type StoreRecord,
  type StoreStream,
} from "../../store-engine/index.ts";
import { authorityRank, recordAuthority, RegisterSet, TOMBSTONE } from "../../store/fold.ts";
import { REPAIR_UNDO_KIND } from "../../store/repair-records.ts";
import {
  foldPinnedProjects,
  PINNED_PROJECT_KINDS,
  noteOver,
  type NoteRow,
} from "../../store/fold-pinned.ts";
import { foldPreferences, PREFERENCE_STATE_FIELDS } from "../../store/fold-preferences.ts";
import { foldSignals, SIGNAL_REMOVED_KIND, SIGNAL_STATE_KIND } from "../../store/fold-signals.ts";
import {
  foldLaneEntries,
  LANE_ENTRY_KIND,
  LANE_ENTRY_REMOVE_KIND,
} from "../../store/lane-records.ts";
import { brainRelOfEntry } from "../../store/lane-paths.ts";
import { BRAIN_ROOT_REL } from "../../fs/index.ts";
import { voidedRecordIds } from "../../store/removal-backlog.ts";

const FOLD_KINDS: ReadonlySet<string> = new Set([
  SIGNAL_KIND,
  SIGNAL_STATE_KIND,
  SIGNAL_REMOVED_KIND,
  LANE_ENTRY_KIND,
  LANE_ENTRY_REMOVE_KIND,
  PREFERENCE_SET_KIND,
  PREFERENCE_REMOVE_KIND,
  PREFERENCE_EVIDENCE_KIND,
]);

/**
 * The correction and addition of a line of the human view, and the topic
 * kinds that carry text or decide which text holds. Named here, not
 * imported: both modules lie above this one.
 * `tests/core/search/brain-store-replaced-topics.test.ts` holds the reading
 * of the topics below to their fold, and
 * `tests/core/search/brain-store-current-text.test.ts` that of the view
 * lines to the words its pages show.
 */
const VIEW_CORRECTION_KIND = "view-correction";
const VIEW_ADDITION_KIND = "view-addition";
/** The key a view page gives a line the user added: this and the addition's record id. */
const ADDITION_KEY_PREFIX = "add:";
/** The key of a line of a topic page starts with this and the topic's id. */
const TOPIC_KEY_PREFIX = "t:";
/** The key of a heading or a fixed paragraph: each page has its own under the same key. */
const PAGE_OWN_KEY_RE = /^[hp]:/;
const TOPIC_CREATE = "topic-create";
const TOPIC_RENAME = "topic-rename";
const TOPIC_GOAL = "topic-goal";
/** The fields each kind says of its topic; another one in the record says nothing. */
const TOPIC_HEADS: ReadonlyMap<string, ReadonlyArray<string>> = new Map([
  [TOPIC_CREATE, ["title", "description", "goal"]],
  [TOPIC_RENAME, ["title", "description"]],
  [TOPIC_GOAL, ["goal"]],
]);
const TOPIC_ITEMS: ReadonlySet<string> = new Set([
  "decision",
  "open-question",
  "log-entry",
  "milestone",
]);
const TOPIC_DONE = "milestone-done";
const TOPIC_RESOLVED = "question-resolved";
const TOPIC_SPLIT = "split";
const TOPIC_UNDO = "undo";

/**
 * The fields of a rule or a signal that say where it stands (its status,
 * its dates, its counts and what backs it) and nothing in words. One that
 * changed takes nothing out of the text of an earlier version whose words
 * still hold, so that text keeps its stored embedding.
 */
const STANDING_FIELDS: ReadonlySet<string> = new Set(
  [...PREFERENCE_STATE_FIELDS, ...DERIVED_FIELDS].flatMap((name) => [
    `fields.${name}`,
    `frontmatter.${name}`,
  ]),
);

/** The kinds the folds of this file read, by the stream they are written to. */
const KINDS_OF_STREAM: ReadonlyMap<string, ReadonlySet<string>> = new Map<
  StoreStream,
  ReadonlySet<string>
>([
  [
    "events",
    new Set([
      ...FOLD_KINDS,
      PINNED_SET_KIND,
      PINNED_CLEAR_KIND,
      ...PINNED_PROJECT_KINDS,
      VIEW_CORRECTION_KIND,
      VIEW_ADDITION_KIND,
      REPAIR_UNDO_KIND,
    ]),
  ],
  [
    "topics",
    new Set([
      TOPIC_CREATE,
      TOPIC_RENAME,
      TOPIC_GOAL,
      ...TOPIC_ITEMS,
      TOPIC_DONE,
      TOPIC_RESOLVED,
      TOPIC_SPLIT,
      TOPIC_UNDO,
    ]),
  ],
]);

/** The streams whose records {@link isFoldInput} can name. */
export const FOLD_STREAMS: ReadonlyArray<string> = Object.freeze([...KINDS_OF_STREAM.keys()]);

/** Whether the folds that decide what the index holds read records of `kind` in `stream`. */
export function isFoldInput(stream: string, kind: string): boolean {
  return KINDS_OF_STREAM.get(stream)?.has(kind) === true;
}

const SIGNAL_KINDS: ReadonlySet<string> = new Set([
  SIGNAL_KIND,
  SIGNAL_STATE_KIND,
  SIGNAL_REMOVED_KIND,
]);
const LANE_KINDS: ReadonlySet<string> = new Set([LANE_ENTRY_KIND, LANE_ENTRY_REMOVE_KIND]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * How the log events name the records the index forgets: an event is
 * left out only when it references a forgotten record itself, never when
 * it merely shares a word with one.
 *
 *  - `ids`: signal and preference ids (`sig-...`, `pref-...`, `ret-...`).
 *    Such an id is the record's own name and nothing else's, so a word of
 *    the event that is the id, or a wikilink or path that ends in it,
 *    references the record.
 *  - `paths`: a forgotten lane entry's `Brain/`-relative page path without
 *    `.md` (`lists/groceries`). A lane entry's basename is a free file
 *    name (`groceries`), so it references the entry only as its path
 *    (`Brain/lists/groceries.md`, `[[lists/groceries]]`) or ...
 *  - `links`: ... as a wikilink to its basename (`[[groceries]]`), which is
 *    a link to that page. The bare word `groceries` references nothing.
 */
export interface ForgottenRefs {
  readonly ids: ReadonlySet<string>;
  readonly paths: ReadonlySet<string>;
  readonly links: ReadonlySet<string>;
}

/** What the index must not show of the store's fold records (see the module docblock). */
export interface Forgetting {
  /** Ids of the records the index must not hold. */
  readonly ids: ReadonlySet<string>;
  /** How the log events reference the forgotten records ({@link ForgottenRefs}). */
  readonly refs: ForgottenRefs;
}

/** The preference id prefix, and the page id a retired preference answers to. */
const PREFERENCE_PREFIX = "pref-";
const RETIRED_PREFIX = "ret-";

const BRAIN_PREFIX = `${BRAIN_ROOT_REL}/`;
const PAGE_EXT = ".md";

function addId(ids: Set<string>, raw: unknown): void {
  if (typeof raw !== "string" || raw.trim() === "") return;
  const name = normalizeChainLink(raw).normalize("NFC");
  if (name !== "") ids.add(name);
}

/** A path as a lane reference compares it: NFC, `/`, no `Brain/` root, no `.md`. */
function pathKey(raw: string): string {
  let value = raw.normalize("NFC").replaceAll("\\", "/").replace(/^\/+/, "");
  if (value.startsWith(BRAIN_PREFIX)) value = value.slice(BRAIN_PREFIX.length);
  if (value.toLowerCase().endsWith(PAGE_EXT)) value = value.slice(0, -PAGE_EXT.length);
  return value;
}

/**
 * The records among `records` the index must not hold, and how a log event
 * references the entities they belong to. Any order, duplicates allowed.
 */
export function forgetting(records: ReadonlyArray<StoreRecord>): Forgetting {
  const ids = new Set<string>(voidedRecordIds(records));
  const refIds = new Set<string>();
  const paths = new Set<string>();
  const links = new Set<string>();
  const signals = foldSignals(records.filter((r) => SIGNAL_KINDS.has(r.kind)));
  for (const entry of signals.signals.values()) {
    if (entry.state !== "staged" && !isTombstoned(entry.frontmatter)) continue;
    for (const r of entry.history) ids.add(r.id);
    addId(refIds, entry.id);
    // The signal's own page path, which a page moved by hand keeps even
    // when its name differs from the id.
    const path = entry.signal.body["path"];
    if (typeof path === "string" && path.trim() !== "") paths.add(pathKey(path));
  }
  // A forgotten signal no capture brought back.
  for (const id of signals.removed.keys()) if (!signals.signals.has(id)) addId(refIds, id);
  for (const state of foldPreferences(records).preferences.values()) {
    if (!state.exists || !isTombstoned(state.fields)) continue;
    for (const r of state.history) ids.add(r.id);
    addId(refIds, state.id);
    if (state.id.startsWith(PREFERENCE_PREFIX)) {
      addId(refIds, `${RETIRED_PREFIX}${state.id.slice(PREFERENCE_PREFIX.length)}`);
    }
  }
  const lanes = foldLaneEntries(records.filter((r) => LANE_KINDS.has(r.kind)));
  for (const state of lanes.entries.values()) {
    if (state.value === null || !isPlainObject(state.value.fields)) continue;
    if (!isTombstoned(state.value.fields)) continue;
    for (const h of state.history) ids.add(h.record.id);
    const rel = brainRelOfEntry(state.value.lane, state.value.entry);
    paths.add(pathKey(rel));
    const base = normalizeChainLink(rel).normalize("NFC");
    if (base !== "") links.add(base);
  }
  return { ids, refs: { ids: refIds, paths, links } };
}

/**
 * Ids of the records among `records` the index must not hold: the voided
 * ones, every record of an entity marked tombstoned and every record of a
 * staged signal (see the module docblock). Any order, duplicates allowed.
 */
export function forgottenRecordIds(records: ReadonlyArray<StoreRecord>): ReadonlySet<string> {
  return forgetting(records).ids;
}

/** A character that may sit right before a path in indexed text. */
const PATH_BEFORE_RE = /[\s"'([:=]/u;
/** A character that may sit right after a path (or its `.md`) in indexed text. */
const PATH_AFTER_RE = /[\s"')\],.;|#]/u;

/**
 * Whether `source` holds the lane path key `path` as a whole path: optionally
 * after the `Brain/` root, optionally followed by `.md`, with a separator
 * (or the text's edge) on both sides.
 */
function containsBounded(source: string, path: string): boolean {
  let from = 0;
  for (;;) {
    const at = source.indexOf(path, from);
    if (at < 0) return false;
    from = at + 1;
    let start = at;
    if (source.slice(Math.max(0, at - BRAIN_PREFIX.length), at) === BRAIN_PREFIX) {
      start = at - BRAIN_PREFIX.length;
    }
    let end = at + path.length;
    if (source.slice(end, end + PAGE_EXT.length).toLowerCase() === PAGE_EXT) end += PAGE_EXT.length;
    const before = start === 0 ? "" : source[start - 1]!;
    const after = end >= source.length ? "" : source[end]!;
    if (
      (before === "" || PATH_BEFORE_RE.test(before)) &&
      (after === "" || PATH_AFTER_RE.test(after))
    ) {
      return true;
    }
  }
}

/** Whether `refs` names no forgotten record at all. */
export function noForgottenRefs(refs: ForgottenRefs): boolean {
  return refs.ids.size === 0 && refs.paths.size === 0 && refs.links.size === 0;
}

/** A word of an indexed text that can name an entity: an id, a wikilink target, a path. */
const NAME_TOKEN_RE = /[\p{L}\p{N}_][\p{L}\p{N}_.\\/-]*/gu;

/** A wikilink's target (before any `|alias` or `#heading`). */
const WIKILINK_RE = /\[\[([^\]|#]+)/g;

/**
 * Whether `text` (an indexed log event's text) references a forgotten
 * record ({@link ForgottenRefs}): a word that is, after the chain-link
 * normalisation (`normalizeChainLink`: fence, alias, folders and `.md`
 * dropped), a forgotten id; a path word that is a forgotten lane entry's
 * page path; or a wikilink to a forgotten lane entry by its path or its
 * basename. A longer id that merely starts with one (`sig-x-2` beside
 * `sig-x`) is another record, and a bare word is no reference.
 */
export function namesForgottenEntity(text: string, refs: ForgottenRefs): boolean {
  if (noForgottenRefs(refs)) return false;
  const source = text.normalize("NFC");
  for (const match of source.matchAll(WIKILINK_RE)) {
    const target = match[1]!.trim();
    if (refs.paths.has(pathKey(target))) return true;
    const base = normalizeChainLink(target);
    if (refs.ids.has(base)) return true;
    // A basename link names the page of that name; a qualified link
    // (`[[projects/groceries]]`) names its own folder's page, matched by
    // its path above only.
    const qualified = target.includes("/") || target.includes("\\");
    if (!qualified && refs.links.has(base)) return true;
  }
  // A forgotten page path with a space is one unit in plain text
  // (`path: Brain/lists/weekly groceries.md`), which the word scan below
  // splits; it is matched whole, bounded on both sides.
  for (const path of refs.paths) {
    if (/\s/.test(path) && containsBounded(source, path)) return true;
  }
  for (const match of source.matchAll(NAME_TOKEN_RE)) {
    const word = match[0].replace(/[./\\-]+$/, "");
    if (word === "") continue;
    if (refs.ids.has(normalizeChainLink(word))) return true;
    if ((word.includes("/") || word.includes("\\")) && refs.paths.has(pathKey(word))) return true;
  }
  return false;
}

/**
 * What of a record's text a later version replaced: the body fields that
 * hold words (`title`, `fields.principle`), or `null` when nothing the
 * record says holds any more.
 */
export type ReplacedFields = ReadonlySet<string> | null;

/** Collects, per record, the text fields it offers and those that no longer hold. */
class VersionedText {
  readonly #registers = new RegisterSet<string>();
  readonly #proposals = new Set<string>();
  readonly #while = new Map<string, () => boolean>();
  readonly #said = new Map<string, Set<string>>();
  readonly #gone = new Map<string, Set<string> | null>();

  /** `record` says something at `field`; `holds` tells whether it is what is shown now. */
  say(record: StoreRecord, field: string, holds: boolean): void {
    const said = this.#said.get(record.id) ?? new Set();
    this.#said.set(record.id, said.add(field));
    if (holds) return;
    const gone = this.#gone.get(record.id);
    if (gone !== null) this.#gone.set(record.id, (gone ?? new Set()).add(field));
  }

  /** Nothing of `record` holds. */
  drop(record: StoreRecord): void {
    this.#gone.set(record.id, null);
  }

  /**
   * `record` offers its `field` as the value of the register `key`, or
   * takes the value away (`null`). Records without an authority offer
   * nothing, as in every fold.
   */
  offer(key: string, record: StoreRecord, field: string | null): void {
    const authority = recordAuthority(record);
    if (authority === null) return;
    this.#registers.offer(key, { record, authority, value: field ?? TOMBSTONE });
  }

  /** The offers `key` loses after its winner are shown as proposals, so they hold. */
  keepProposals(key: string): void {
    this.#proposals.add(key);
  }

  /** What `key` holds is shown only while `shown` says so, asked once every record is read. */
  showWhile(key: string, shown: () => boolean): void {
    this.#while.set(key, shown);
  }

  /** Whether `key` holds a value that is shown. */
  holds(key: string): boolean {
    return this.#registers.get(key)?.removed === false && this.#isShown(key);
  }

  #isShown(key: string): boolean {
    return this.#while.get(key)?.() ?? true;
  }

  result(): ReadonlyMap<string, ReplacedFields> {
    for (const key of this.#registers.keys()) {
      const { winner, history } = this.#registers.get(key)!;
      const at = this.#proposals.has(key) ? history.indexOf(winner) : history.length;
      const shown = this.#isShown(key);
      for (const [i, offer] of history.entries()) {
        if (offer.value === TOMBSTONE) continue;
        this.say(offer.record, offer.value, shown && (offer === winner || i > at));
      }
    }
    const out = new Map<string, ReplacedFields>();
    for (const [id, gone] of this.#gone) {
      if (gone === null || gone.size === this.#said.get(id)?.size) {
        out.set(id, null);
        continue;
      }
      const words = [...gone].filter((field) => !STANDING_FIELDS.has(field));
      if (words.length > 0) out.set(id, new Set(words));
    }
    return out;
  }
}

/** A record with the partition it was read from. */
export interface PartitionedRecord {
  readonly record: StoreRecord;
  readonly partition: string;
}

/**
 * What a later version replaced, by record id: the search index holds the
 * text a reader of the brain sees now and no other. Only records with
 * something replaced are in the map. The folds are the readers' own:
 *
 *  - a page (a lane entry): the winning record holds, every other one of
 *    the entry does not;
 *  - a rule: a field holds where the fold reads it from;
 *  - a signal: the latest capture, each frontmatter field as last changed;
 *  - the pinned context: the winner of the register this machine shows,
 *    `private` as soon as it holds a record there, else `shared` (the notes
 *    of the projects are in {@link projectNotesShown});
 *  - a topic: its title, description and goal, the text of each item, a
 *    milestone's evidence and a question's answer while the item is there,
 *    with undone records read as never written. A goal kept as a proposal is shown, so it holds.
 *    A topic whose creation was undone shows nothing;
 *  - a line of the human view the user reworded, added or deleted. A line of
 *    the decisions moves to its year page under its key, and what is said
 *    there goes before what was said on the decisions page.
 *
 * Records of a kind no fold replaces (a log event, evidence, a move of a
 * signal) are history and stay whole. So is a record its readers reject as
 * malformed: it replaces nothing. The topic records given here are those
 * the topics take ({@link isTakenTopicRecord}).
 */
export function replacedText(
  input: ReadonlyArray<PartitionedRecord>,
): ReadonlyMap<string, ReplacedFields> {
  const text = new VersionedText();
  // A record found in both partitions is indexed, and shown, from its private copy.
  const isPrivate = new Set(input.filter((r) => r.partition === "private").map((r) => r.record.id));
  const { records } = prepareRecords(input.map((r) => r.record));
  lanesReplaced(records, text);
  preferencesReplaced(records, text);
  signalsReplaced(records, text);
  pinnedReplaced(records, isPrivate, text);
  viewLinesReplaced(records, text);
  topicsReplaced(records, text);
  return text.result();
}

function lanesReplaced(records: ReadonlyArray<StoreRecord>, text: VersionedText): void {
  const lanes = foldLaneEntries(records.filter((r) => LANE_KINDS.has(r.kind)));
  for (const state of lanes.entries.values()) {
    for (const { record } of state.history) {
      if (record.kind === LANE_ENTRY_KIND && record.id !== state.winner) text.drop(record);
    }
  }
}

function preferencesReplaced(records: ReadonlyArray<StoreRecord>, text: VersionedText): void {
  const inputs = records.filter((r) => FOLD_KINDS.has(r.kind) || r.kind === REPAIR_UNDO_KIND);
  for (const state of foldPreferences(inputs).preferences.values()) {
    for (const record of state.history) {
      if (record.kind !== PREFERENCE_SET_KIND) continue;
      for (const [name, value] of Object.entries(record.body["fields"] as object)) {
        if (value !== null) {
          text.say(record, `fields.${name}`, state.fieldWinners[name] === record.id);
        }
      }
    }
  }
}

function signalsReplaced(records: ReadonlyArray<StoreRecord>, text: VersionedText): void {
  const fold = foldSignals(records.filter((r) => SIGNAL_KINDS.has(r.kind)));
  for (const { signal, history } of fold.signals.values()) {
    const changedBy = new Map<string, string>();
    for (const record of history) {
      const fields = record.body["fields"];
      if (record.kind !== SIGNAL_STATE_KIND || !isPlainObject(fields)) continue;
      for (const name of Object.keys(fields)) changedBy.set(name, record.id);
    }
    for (const record of history) {
      if (record.kind === SIGNAL_KIND) {
        if (record.id !== signal.id) {
          text.drop(record);
          continue;
        }
        text.say(record, "id", true);
        const frontmatter = record.body["frontmatter"];
        for (const name of isPlainObject(frontmatter) ? Object.keys(frontmatter) : []) {
          text.say(record, `frontmatter.${name}`, !changedBy.has(name));
        }
        continue;
      }
      if (record.body["state"] !== undefined) text.say(record, "state", true);
      const fields = record.body["fields"];
      for (const [name, value] of isPlainObject(fields) ? Object.entries(fields) : []) {
        if (value !== null) text.say(record, `fields.${name}`, changedBy.get(name) === record.id);
      }
    }
  }
}

function pinnedReplaced(
  records: ReadonlyArray<StoreRecord>,
  isPrivate: ReadonlySet<string>,
  text: VersionedText,
): void {
  const pins = records.filter(
    (r) =>
      recordAuthority(r) !== null &&
      (r.kind === PINNED_CLEAR_KIND ||
        (r.kind === PINNED_SET_KIND && typeof r.body["content"] === "string")),
  );
  const shownPrivate = pins.some((r) => isPrivate.has(r.id));
  for (const r of pins) {
    if (isPrivate.has(r.id) !== shownPrivate) text.drop(r);
    else text.offer("pinned", r, r.kind === PINNED_CLEAR_KIND ? null : "content");
  }
}

function viewLinesReplaced(records: ReadonlyArray<StoreRecord>, text: VersionedText): void {
  const corrected = new Set<string>();
  const onYearPage = new Set<string>();
  for (const r of records) {
    if (recordAuthority(r) === null) continue;
    if (r.kind === VIEW_ADDITION_KIND) {
      if (typeof r.body["text"] === "string") {
        const line = `added\u0000${r.id}`;
        text.offer(line, r, "text");
        text.showWhile(line, () => !corrected.has(`${ADDITION_KEY_PREFIX}${r.id}`));
      }
    } else if (r.kind === VIEW_CORRECTION_KIND) {
      const { page, key, hidden } = r.body;
      if (typeof page !== "string" || typeof key !== "string") continue;
      if (hidden !== true && typeof r.body["text"] !== "string") continue;
      // An added line and a line of a topic keep their key when the page moves.
      const moves = key.startsWith(ADDITION_KEY_PREFIX) || key.startsWith(TOPIC_KEY_PREFIX);
      const line = `view\u0000${moves ? key : `${page}\u0000${key}`}`;
      text.offer(line, r, hidden === true ? null : "text");
      if (moves) {
        corrected.add(key);
        continue;
      }
      // Of the other keys only a decision's goes along to its year page. The
      // heading of a month does too, but while the month is partly recent both
      // pages show one, so an earlier heading may stay beside the later one.
      if (PAGE_OWN_KEY_RE.test(key)) continue;
      if (page.startsWith(`${VIEW_DECISIONS_DIR}/`)) onYearPage.add(key);
      else if (page === VIEW_DECISIONS_PAGE) text.showWhile(line, () => !onYearPage.has(key));
    }
  }
}

/** Longest title, text of any other field and scope of a topic record, in characters. */
const TOPIC_TITLE_MAX = 200;
const TOPIC_TEXT_MAX = 4000;
const TOPIC_SCOPE_MAX = 200;
const TOPIC_ITEM_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const TOPIC_LOG_CLASSES: ReadonlyArray<unknown> = [
  "correction",
  "decision",
  "blocker",
  "reframing",
  "rejected",
  "note",
  "routine",
];

const isItemId = (value: unknown): boolean =>
  typeof value === "string" && TOPIC_ITEM_ID_RE.test(value);
const isTopicText = (value: unknown, max = TOPIC_TEXT_MAX): value is string =>
  typeof value === "string" && value.trim() !== "" && value.length <= max;
const isTopicLine = (value: unknown, max = TOPIC_TEXT_MAX): boolean =>
  isTopicText(value, max) && !/[\r\n]/.test(value);
const isListOf = (value: unknown, holds: (v: unknown) => boolean): boolean =>
  Array.isArray(value) && value.length > 0 && value.every(holds);
const isTopicScope = (value: unknown): boolean =>
  value === "personal" ||
  (isTopicLine(value, TOPIC_SCOPE_MAX) && /^project:.*\S/.test(value as string));

/**
 * Whether the topics take `record`: a record they reject shows nothing, so
 * it replaces nothing either. The rule is `topicBodyRejection` of the
 * topics module, for the kinds read here; the test named above holds the
 * two together over malformed records.
 */
export function isTakenTopicRecord({ kind, topic, body }: StoreRecord): boolean {
  if (topic === null || !isUlid(topic)) return false;
  const absentOr = (field: string, holds: (v: unknown) => boolean): boolean =>
    body[field] === undefined || holds(body[field]);
  const lineOrNull = (v: unknown): boolean => v === null || isTopicLine(v);
  const textOrNull = (v: unknown): boolean => v === null || isTopicText(v);
  if (TOPIC_ITEMS.has(kind)) {
    if (body["removed"] === true) return isItemId(body["item"]);
    if (!absentOr("item", isItemId) || !isTopicText(body["text"])) return false;
    if (kind === "log-entry") {
      return TOPIC_LOG_CLASSES.includes(body["class"]) && absentOr("reason", isTopicText);
    }
    const isServed = (v: unknown): boolean => Array.isArray(v) && v.every(isItemId);
    return kind !== "decision" || absentOr("serves", isServed);
  }
  switch (kind) {
    case TOPIC_CREATE:
      return (
        isTopicLine(body["title"], TOPIC_TITLE_MAX) &&
        isTopicScope(body["scope"]) &&
        absentOr("description", lineOrNull) &&
        absentOr("goal", textOrNull)
      );
    case TOPIC_RENAME:
      return (
        (body["title"] !== undefined || body["description"] !== undefined) &&
        absentOr("title", (v) => isTopicLine(v, TOPIC_TITLE_MAX)) &&
        absentOr("description", lineOrNull)
      );
    case TOPIC_GOAL:
      return textOrNull(body["goal"]);
    case TOPIC_DONE:
      return isItemId(body["milestone"]) && absentOr("evidence", isTopicText);
    case TOPIC_RESOLVED:
      return isItemId(body["question"]) && absentOr("answer", isTopicText);
    case TOPIC_UNDO:
      return isUlid(body["record"]);
    case TOPIC_SPLIT:
      return (
        isUlid(body["into"]) &&
        body["into"] !== topic &&
        (body["items"] !== undefined || body["records"] !== undefined) &&
        absentOr("items", (v) => isListOf(v, isItemId)) &&
        absentOr("records", (v) => isListOf(v, isUlid))
      );
    default:
      return false;
  }
}

/** The topic records an undo of at least their own authority voids; an undo can be undone. */
function undoneRecords(records: ReadonlyArray<StoreRecord>): ReadonlySet<string> {
  const byId = new Map(records.map((r) => [r.id, r]));
  const undos = new Map<string, StoreRecord[]>();
  for (const r of records) {
    const target = r.body["record"];
    if (r.kind !== TOPIC_UNDO || typeof target !== "string") continue;
    undos.set(target, [...(undos.get(target) ?? []), r]);
  }
  const known = new Map<string, boolean>();
  const visiting = new Set<string>();
  const undone = (id: string): boolean => {
    const answer = known.get(id);
    if (answer !== undefined) return answer;
    // A cycle, which only a forged undo makes, is cut where it closes.
    if (visiting.has(id)) return false;
    visiting.add(id);
    const target = byId.get(id);
    const rank = target === undefined ? 0 : authorityRank(recordAuthority(target)!);
    const result = (undos.get(id) ?? []).some(
      (u) => authorityRank(recordAuthority(u)!) >= rank && !undone(u.id),
    );
    visiting.delete(id);
    known.set(id, result);
    return result;
  };
  return new Set(records.filter((r) => undone(r.id)).map((r) => r.id));
}

function topicsReplaced(records: ReadonlyArray<StoreRecord>, text: VersionedText): void {
  const kinds = KINDS_OF_STREAM.get("topics")!;
  const topical = records.filter(
    (r) => kinds.has(r.kind) && r.topic !== null && recordAuthority(r) !== null,
  );
  const undone = undoneRecords(topical);
  // An item is named by its topic: the one that first recorded it, or the
  // one a split gave it to.
  const itemKind = new Map<string, string>();
  const keysOfItem = new Map<string, string[]>();
  const owner = new RegisterSet<string>();
  const own = (topic: string, item: string): string => `${topic}\u0000${item}`;
  const itemKey = (topic: string, item: string): string | null => {
    if (itemKind.has(own(topic, item))) return own(topic, item);
    return (keysOfItem.get(item) ?? []).find((k) => owner.get(k)?.value === topic) ?? null;
  };
  // A topic is there while one of its creations stands. One of which no
  // creation has arrived is left as it is: only an undo takes it away.
  const created = new Map<string, boolean>();
  for (const r of topical) {
    if (r.kind === TOPIC_CREATE) {
      created.set(r.topic!, created.get(r.topic!) === true || !undone.has(r.id));
    }
  }
  const isThere = (topic: string | undefined): boolean =>
    topic === undefined || created.get(topic) !== false;
  for (const r of topical) {
    const topic = r.topic!;
    const authority = recordAuthority(r)!;
    if (undone.has(r.id)) {
      if (r.kind !== TOPIC_UNDO) text.drop(r);
      continue;
    }
    const heads = TOPIC_HEADS.get(r.kind);
    if (heads !== undefined) {
      for (const field of TOPIC_HEADS.get(TOPIC_CREATE)!) {
        const value = r.body[field];
        if (value !== null && typeof value !== "string") continue;
        if (!heads.includes(field)) {
          if (value !== null) text.say(r, field, false);
          continue;
        }
        const key = `${field}\u0000${topic}`;
        text.offer(key, r, value === null ? null : field);
        text.showWhile(key, () => isThere(topic));
        if (field === "goal") text.keepProposals(key);
      }
    } else if (TOPIC_ITEMS.has(r.kind)) {
      const removed = r.body["removed"] === true;
      if (!removed && typeof r.body["text"] !== "string") continue;
      const item = typeof r.body["item"] === "string" ? r.body["item"] : r.id;
      const key = itemKey(topic, item) ?? own(topic, item);
      if (!itemKind.has(key)) {
        itemKind.set(key, r.kind);
        keysOfItem.set(item, [...(keysOfItem.get(item) ?? []), key]);
        owner.offer(key, { record: r, authority, value: topic });
      } else if (itemKind.get(key) !== r.kind) continue;
      text.offer(`item\u0000${key}`, r, removed ? null : "text");
      text.showWhile(`item\u0000${key}`, () => isThere(owner.get(key)?.value ?? undefined));
    } else if (r.kind === TOPIC_DONE || r.kind === TOPIC_RESOLVED) {
      const [names, says] =
        r.kind === TOPIC_DONE ? ["milestone", "evidence"] : ["question", "answer"];
      const said = typeof r.body[says!] === "string";
      // What only proposes the completion or the resolution replaces nothing.
      if (authority === "model" || (r.kind === TOPIC_DONE && authority !== "human" && !said)) {
        continue;
      }
      const item = String(r.body[names!]);
      const whole = itemKey(topic, item) ?? own(topic, item);
      const key = `${r.kind}\u0000${whole}`;
      text.offer(key, r, said ? says! : null);
      text.showWhile(key, () => text.holds(`item\u0000${whole}`));
    } else if (r.kind === TOPIC_SPLIT && typeof r.body["into"] === "string") {
      for (const item of Array.isArray(r.body["items"]) ? r.body["items"] : []) {
        const key = itemKey(topic, String(item));
        if (key !== null) owner.offer(key, { record: r, authority, value: r.body["into"] });
      }
    }
  }
}

/** What the index may show of the notes of the projects. */
interface ProjectNotesShown {
  /** The records of which nothing is shown, in the form of {@link replacedText}. */
  readonly replaced: ReadonlyMap<string, ReplacedFields>;
  /**
   * The note of each other record: the index keeps the text of every one that
   * holds now or may hold once the ones before it have ended, and who asks
   * judges by the clock which one does (`noteInForce`).
   */
  readonly notes: ReadonlyMap<string, NoteRow>;
}

/**
 * The notes of the projects (change lighter-faster-context, design D14), over
 * the registers this machine reads of each, `private` leading (`noteOver`). A
 * clear says nothing a search could look for, and a record that is no valid
 * note is no note: neither is shown.
 */
export function projectNotesShown(input: ReadonlyArray<PartitionedRecord>): ProjectNotesShown {
  const records = input.filter(({ record }) => PINNED_PROJECT_KINDS.has(record.kind));
  const folds = (["private", "shared"] as const).map((partition) =>
    foldPinnedProjects(
      records.filter((r) => r.partition === partition).map(({ record }) => record),
    ),
  );
  const rows = folds
    .flatMap((fold) => fold.notes)
    .map(({ project, origin }) => noteOver(folds.map((fold) => fold.note(project, origin))));
  const notes = new Map(
    rows.flatMap((row) =>
      row.succession
        .filter(({ value }) => value !== TOMBSTONE)
        .map(({ record }) => [record.id, row] as const),
    ),
  );
  return {
    notes,
    replaced: new Map(
      records.filter(({ record }) => !notes.has(record.id)).map(({ record }) => [record.id, null]),
    ),
  };
}
