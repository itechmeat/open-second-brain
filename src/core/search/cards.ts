/**
 * Progressive disclosure (D1-D3): project a ranked result into a
 * token-cheap layer-1 card, and expand a card the agent already holds
 * into its fuller note (layer 2) and paginated raw chunks (layer 3).
 */

import { parseAuthoredAtSeconds, usableAuthoredAtSeconds } from "./authored-at.ts";
import { storeRecordJudge } from "./brain-store/entity-filter.ts";
import {
  replayChunks,
  sharedHeadings,
  type DocumentReplay,
  type StoredChunkText,
} from "./chunker.ts";
import { headingBreadcrumb, headingSections, headingsAt, type HeadingMark } from "../text/index.ts";
import { EVENT_ANCHOR_SOURCE, resolveEventAnchor, type EventAnchor } from "./event-anchor.ts";
import { normalizeAgentScope } from "../paths/index.ts";
import { formatLinePointer } from "./line-numbering.ts";
import { admitIndexRefs, resolvePoolFilters } from "./pipeline/pool-filters.ts";
import {
  PRIVATE_CLOSE_TAG_RE,
  PRIVATE_OPEN_TAG_RE,
  privateRegionSpans,
  stripPrivateRegions,
} from "../redactor.ts";
import {
  isPathOwnerVisible,
  isPathReadableAtReach,
  pageTextAt,
  readCachedFrontmatterEntry,
  type FrontmatterCache,
} from "../sources/provenance/reach-read.ts";
import { isStoreRecordPath } from "../sources/provenance/store-record-path.ts";
import { resolvedTransportReach, TRANSPORT_REACH, type TransportReach } from "../paths/index.ts";
import {
  markWindow,
  matchOffset,
  NO_MATCH_OFFSET,
  toCodePointOffset,
  windowStartWithin,
} from "./snippet-window.ts";
import { openFields } from "./result-filters.ts";
import { Store } from "./store.ts";
import type { ChunkRow, HydratedChunk } from "./store/chunks.ts";
import { SearchError } from "./search-error.ts";
import type { BrainSearchResult, HitDates } from "./search-result.ts";
import { parseValidityWindow } from "./validity.ts";
import type {
  EarlierNote,
  ExpandHitInput,
  ExpandHitResult,
  ResolvedSearchConfig,
  SearchCard,
  SearchOutcome,
} from "./types.ts";

/** Max chars of a layer-1 card snippet — enough to judge a hit, cheap to carry. */
const CARD_SNIPPET_CHARS = 240;
/**
 * Continuation marker for a card snippet that does not cover the whole
 * chunk. Three ASCII dots, not U+2026: the card grammar has shipped this
 * spelling since progressive disclosure landed, and the other preview
 * surfaces use the single-character form.
 */
const CARD_ELLIPSIS = "...";
/** Longest heading path a hit names, in code points, its continuation marker included. */
const HEADING_PATH_CHARS = 240;
/** The source label of a filed date nothing but the file states. */
const FILE_TIME_SOURCE = "file_time";
/** The same for a store record, which has no file: the clock it was written with. */
const RECORD_TIME_SOURCE = "record_time";
/** The source label of an authoring instant. */
const AUTHORED_AT_SOURCE = "authored_at";
/** What `authored` holds when nothing states an authoring instant. */
const AUTHORED_UNKNOWN = "unknown";
/** Default layer-3 raw-chunk page size for `expandHit`. */
const DEFAULT_EXPAND_RAW_LIMIT = 10;

/**
 * The merged-away duplicate locations, as `path:Lstart-Lend` pointers.
 *
 * A card carries POINTERS rather than the full location records the
 * ranked row holds: the folded passage is byte-identical to the surviving
 * one by construction, so a caller never needs to expand a copy - it needs
 * to know where else the same bytes live, which is exactly what the card's
 * own `pointer` grammar says. That keeps the token-cheap layer cheap and
 * reuses the rendering the full transcript already uses.
 */
function duplicatePointers(result: BrainSearchResult): ReadonlyArray<string> {
  return Object.freeze(
    (result.duplicates ?? []).map((d) => formatLinePointer(d.path, d.startLine, d.endLine)),
  );
}

/**
 * Project a ranked result into a layer-1 card (progressive disclosure):
 * identity + score + the same `reasons`, a whitespace-collapsed snippet
 * capped at {@link CARD_SNIPPET_CHARS} and anchored on the query match,
 * and a `path:Lstart-Lend` pointer (D2 grammar) over the chunk's stored
 * line span. No full content.
 *
 * `query` is the residual query text the row was retrieved for; it
 * decides where the snippet window opens. It is required rather than
 * optional because a card whose snippet silently reverted to the head of
 * the chunk is the defect this signature exists to prevent.
 */
export function toSearchCard(result: BrainSearchResult, query: string): SearchCard {
  return Object.freeze({
    chunkId: result.chunkId,
    documentId: result.documentId,
    path: result.path,
    title: result.title,
    score: result.score,
    reasons: result.reasons,
    snippet: cardSnippet(result.content, query),
    pointer: formatLinePointer(result.path, result.startLine, result.endLine),
    ...(result.origin !== undefined ? { origin: result.origin } : {}),
    // Exact-duplicate merge (task D): the locations this row was folded
    // from, so cards mode reports them instead of silently dropping a
    // value the pipeline already computed. Absent, never null and never
    // empty, when nothing was merged.
    ...(result.duplicates !== undefined && result.duplicates.length > 0
      ? { duplicatePointers: duplicatePointers(result) }
      : {}),
  });
}

/**
 * The card snippet: whitespace-collapsed content, windowed on the first
 * significant `query` term it contains, capped at
 * {@link CARD_SNIPPET_CHARS} code points.
 *
 * `query` defaults to the empty string, which has no significant terms
 * and is therefore the defined no-match case — the head of the chunk,
 * byte-identical to the pre-anchoring snippet. That default exists for
 * callers that hold content without a query at all; the ranked path
 * always passes one through {@link toSearchCard}.
 *
 * The cap bounds the BODY; each {@link CARD_ELLIPSIS} sits outside it, so
 * a window cut at both ends reaches `CARD_SNIPPET_CHARS + 2 *
 * CARD_ELLIPSIS.length` code points. Shrinking the body to hold a fixed
 * total would make an anchored card show LESS evidence than a
 * head-anchored one, which is the opposite of what anchoring is for; the
 * markers are continuation decoration, not content.
 */
export function cardSnippet(content: string, query = ""): string {
  const collapsed = content.replace(/\s+/g, " ").trim();
  // Window and truncate on code points, not UTF-16 units: a raw `.slice`
  // can cut an astral character (an emoji, a rare ideograph) mid-surrogate-pair,
  // shipping a lone surrogate that renders as U+FFFD. Spreading into an
  // array iterates by code point, so neither edge splits a character —
  // and an index into that array is always a code-point boundary, which
  // is why this surface needs no start alignment.
  const points = [...collapsed];
  const start = windowStartWithin(
    toCodePointOffset(collapsed, matchOffset(collapsed, query)),
    CARD_SNIPPET_CHARS,
    points.length,
  );
  const end = start + CARD_SNIPPET_CHARS;
  return markWindow(points.slice(start, end).join(""), start, end < points.length, CARD_ELLIPSIS);
}

/** A note read again from its stored chunks for one caller. */
export interface StoredNote {
  readonly replay: DocumentReplay;
  /** Whether the line at this place of `replay` is kept from the caller. Never at local reach. */
  readonly closed: (line: number) => boolean;
  /** The headings the caller may not be told of. Empty at local reach. */
  readonly hidden: ReadonlySet<HeadingMark>;
  /** Whether the caller has to be kept from a private region of the note. */
  readonly holdsPrivate: boolean;
}

/**
 * Read a note from its stored `chunks`, which were cut with `overlapTokens`.
 * `page` is left out for a caller at local reach. For any other it is the
 * note as it is now, or `null` when that cannot be read: a line that lies,
 * whole or in part, inside a private region is closed by the text the index
 * holds and by the page, so a region put around it since the last run counts
 * unless the page still has the same line outside of one,
 * and without the page every line is. Of a line cut in pieces for its length
 * a piece counts as the line of the page that holds it.
 */
export function readStoredNote(
  chunks: ReadonlyArray<StoredChunkText>,
  overlapTokens: number,
  page?: string | null,
): StoredNote {
  const replay = replayChunks(chunks, overlapTokens);
  if (page === undefined) {
    return { replay, closed: () => false, hidden: new Set(), holdsPrivate: false };
  }
  if (page === null) {
    return { replay, closed: () => true, hidden: new Set(replay.headings), holdsPrivate: true };
  }
  const text = replay.lines.join("\n");
  const known = privateLines(text);
  const now = privateLines(page);
  const open = new Set(
    stripPrivateRegions(page)
      .split("\n")
      .map((line) => line.trim()),
  );
  const inRegion = linesInRegions(replay.lines, privateRegionSpans(text));
  const pieces = new Set<number>();
  for (const [i, { endLine }] of chunks.entries()) {
    if ((chunks[i + 1]?.startLine ?? Infinity) > endLine) continue;
    pieces.add(replay.chunks[i]!.to - 1).add(replay.chunks[i + 1]!.bodyFrom);
  }
  const closed = (at: number): boolean => {
    if (inRegion.has(at)) return true;
    const line = replay.lines[at]!.trim();
    if (now.size === 0 || line === "" || open.has(line)) return false;
    if (now.has(line)) return true;
    const isHeldBy = (lines: ReadonlySet<string>) => [...lines].some((l) => l.includes(line));
    return pieces.has(at) && isHeldBy(now) && !isHeldBy(open);
  };
  return {
    replay,
    closed,
    hidden: new Set(replay.headings.filter((h) => closed(h.line))),
    holdsPrivate: known.size > 0 || now.size > 0,
  };
}

/** The places of the `lines` that one of `regions`, in the order of the text, touches. */
function linesInRegions(
  lines: ReadonlyArray<string>,
  regions: ReturnType<typeof privateRegionSpans>,
): ReadonlySet<number> {
  const touched = new Set<number>();
  let from = 0;
  let next = 0;
  for (const [at, line] of lines.entries()) {
    while (next < regions.length && regions[next]!.end <= from) next++;
    if ((regions[next]?.start ?? Infinity) < from + line.length) touched.add(at);
    from += line.length + 1;
  }
  return touched;
}

/**
 * The heading path a hit names: `headings` without the hidden ones, joined
 * " > ". A path over {@link HEADING_PATH_CHARS} loses its front, so the
 * nearest heading stays.
 */
function headingPathOf(
  headings: ReadonlyArray<HeadingMark>,
  hidden: ReadonlySet<HeadingMark>,
): string {
  const path = headingBreadcrumb(headings.filter((h) => !hidden.has(h)));
  const points = [...path];
  if (points.length <= HEADING_PATH_CHARS) return path;
  return CARD_ELLIPSIS + points.slice(CARD_ELLIPSIS.length - HEADING_PATH_CHARS).join("");
}

/**
 * The heading path above the place where the excerpt of a hit opens: the
 * first significant word of `query` in the chunk at `index`, as
 * {@link cardSnippet} finds it. The stored path of a chunk belongs to its
 * end, which is another section wherever a chunk holds several. A chunk
 * without any word of the query (a semantic hit) gives the path all its text
 * shares, and so does one that has the words only in lines closed to the
 * caller: the section would tell where the private text stands. Empty when no
 * heading stands above.
 */
export function hitHeadingPath(note: StoredNote, index: number, query: string): string {
  const { replay, closed, hidden } = note;
  const { from, to } = replay.chunks[index]!;
  const lines = replay.lines.slice(from, to).map((line, i) => (closed(from + i) ? "" : line));
  const at = matchOffset(lines.join("\n"), query);
  if (at === NO_MATCH_OFFSET) {
    return headingPathOf(sharedHeadings(replay.headings, from, to), hidden);
  }
  let line = from;
  let end = 0;
  for (const text of lines) {
    end += text.length + 1;
    if (at < end) break;
    line++;
  }
  return headingPathOf(headingsAt(replay.headings, line), hidden);
}

/** Lines `from` up to `to` (exclusive) of a replay. */
interface LineSpan {
  readonly from: number;
  readonly to: number;
}

/**
 * The section a heading path of {@link hitHeadingPath} names, its
 * subsections included; empty when the note has none. Of several sections
 * with that path the ones that touch the chunk at `index` are meant, the text
 * it repeats included. All of these are given, because the path does not tell
 * in which of them the match stands.
 */
export function sectionsOfHit(
  note: StoredNote,
  index: number,
  section: string,
): ReadonlyArray<LineSpan> {
  const { replay, hidden } = note;
  const chunk = replay.chunks[index]!;
  const named: LineSpan[] = [];
  for (const { path, to } of headingSections(replay.headings, replay.lines.length)) {
    const heading = path.at(-1)!;
    // A path cut to its length can name a section and one inside it.
    if (heading.line < (named.at(-1)?.to ?? 0) || hidden.has(heading)) continue;
    if (headingPathOf(path, hidden) === section) named.push({ from: heading.line, to });
  }
  const touching = named.filter((s) => s.from < chunk.to && s.to > chunk.from);
  return touching.length > 0 ? touching : named.slice(0, 1);
}

/** The whole lines a private region of `text` touches, trimmed and without the tags. */
function privateLines(text: string): ReadonlySet<string> {
  // The regions of one line are read together, so that no line is read twice.
  const touched: { from: number; to: number }[] = [];
  for (const { start, end } of privateRegionSpans(text)) {
    let last = touched.at(-1);
    if (last === undefined || start > last.to) {
      last = { from: start === 0 ? 0 : text.lastIndexOf("\n", start - 1) + 1, to: start };
      touched.push(last);
    }
    if (end <= last.to) continue;
    const to = text.indexOf("\n", end - 1);
    last.to = to < 0 ? text.length : to;
  }
  const out = new Set<string>();
  for (const { from, to } of touched) {
    const lines = text.slice(from, to);
    const bare = lines.replace(PRIVATE_OPEN_TAG_RE, "").replace(PRIVATE_CLOSE_TAG_RE, "");
    for (const line of bare.split("\n")) out.add(line.trim());
  }
  return out;
}

/** What {@link hitDates} reads of a document. */
export interface HitDatesInput {
  readonly path: string;
  /** Unix seconds: the time of the file, or the clock of a store record. */
  readonly mtime: number;
  /** Unix seconds, as the index holds it. */
  readonly authoredAt: number | null | undefined;
  /** The stored content date. */
  readonly anchor: EventAnchor | null;
  /** The front matter of the page as it is now; empty for a page without a file. */
  readonly frontmatter: Readonly<Record<string, unknown>>;
  /** Keeps back a date that only the text states, which may stand in a private region alone. */
  readonly withoutBodyDate: boolean;
  readonly nowMs: number;
}

/**
 * When a hit is from: filed, authored, and what date it is about.
 *
 * The index stores the first date a note states, so a `created_at` hides a
 * `date` beside it there. Both are therefore read from the front matter. The
 * content is the declared validity, else that `date`, else the date in the
 * text; a `created_at` is never content.
 */
export function hitDates(input: HitDatesInput): HitDates {
  const { created, content } = statedDates(input);
  const authored = usableAuthoredAtSeconds(input.authoredAt, input.nowMs);
  const filedAt = isStoreRecordPath(input.path) ? RECORD_TIME_SOURCE : FILE_TIME_SOURCE;
  return Object.freeze({
    filed: created !== null ? anchorDate(created) : isoInstant(input.mtime * 1000),
    filed_source: created?.source ?? filedAt,
    ...(authored !== null
      ? { authored: isoInstant(authored * 1000), authored_source: AUTHORED_AT_SOURCE }
      : { authored: AUTHORED_UNKNOWN }),
    ...(content !== null ? { content: anchorDate(content), content_source: content.source } : {}),
  });
}

/** The dates {@link hitDates} finds stated, as the spans of time they are. */
function statedDates({ anchor, frontmatter, withoutBodyDate }: HitDatesInput): {
  readonly created: EventAnchor | null;
  readonly content: EventAnchor | null;
} {
  const created = resolveEventAnchor({ created_at: frontmatter["created_at"] }, "");
  const dated = resolveEventAnchor({ date: frontmatter["date"] }, "");
  const inText = anchor?.source === EVENT_ANCHOR_SOURCE.body && !withoutBodyDate;
  const content =
    anchor?.source === EVENT_ANCHOR_SOURCE.validity ? anchor : (dated ?? (inText ? anchor : null));
  return { created, content };
}

/**
 * The date of a page outside the range of a search, when all of it lies
 * before `sinceMs` and the page names no end before that: the content date,
 * else the filed one. `null` for any other page. One that declares its
 * validity never has such a date, because outside the range it has ended,
 * starts later, or cannot be read; a range of days in the text ends as well,
 * a single day does not.
 */
export function dateBefore(
  input: HitDatesInput,
  sinceMs: number,
): Pick<EarlierNote, "date" | "source"> | null {
  if (parseValidityWindow(input.frontmatter) !== null) return null;
  const { created, content } = statedDates(input);
  if (content?.source === EVENT_ANCHOR_SOURCE.validity) return null;
  const { startMs, endMs } = content ?? created ?? { startMs: input.mtime * 1000, endMs: null };
  const last = endMs ?? startMs;
  if (last === null || last >= sinceMs) return null;
  if (startMs !== null && last - startMs >= DAY_MS) return null;
  const dates = hitDates(input);
  return dates.content !== undefined && dates.content_source !== undefined
    ? { date: dates.content, source: dates.content_source }
    : { date: dates.filed, source: dates.filed_source };
}

/** Most entries of {@link SearchOutcome.beforeWindow}. */
const BEFORE_WINDOW_MAX = 3;

/** The entries of `notes` a search gives, newest first. Only as many are asked of `given` as it takes. */
export function newestNotes<T extends EarlierNote>(
  notes: ReadonlyArray<T>,
  given: (note: T) => boolean = () => true,
): ReadonlyArray<T> {
  const place = (n: T): string => `${n.origin ?? ""}\n${n.path}`;
  const order = (a: string, b: string): number => {
    if (a === b) return 0;
    return a < b ? -1 : 1;
  };
  // Without its zone, or a full second would come after its own fractions.
  const time = (n: T): string => n.date.replaceAll("Z", "");
  const newest: T[] = [];
  for (const note of notes.toSorted(
    (a, b) => order(time(b), time(a)) || order(place(a), place(b)),
  )) {
    if (newest.length === BEFORE_WINDOW_MAX) break;
    if (given(note)) newest.push(note);
  }
  return Object.freeze(newest);
}

/**
 * The {@link SearchOutcome.beforeWindow} of `rows`, chunks the range of a
 * search left out and the caller's filters admit. For a caller below local
 * reach a page with a private region is left out: what it was found by, or
 * its date, may stand in there alone. A search without a brain store does
 * not name the records an index holds of one. The pages of `results` are left
 * out: a link or a successor can bring a page of `rows` back among them.
 */
export function notesBefore(
  rows: ReadonlyArray<HydratedChunk>,
  sinceMs: number,
  results: ReadonlySet<string>,
  ctx: HitDetailsContext,
): ReadonlyArray<EarlierNote> {
  const withoutStore = (ctx.config.brainStore ?? null) === null;
  const rowOf = new Map<string, HydratedChunk>();
  const notes: EarlierNote[] = [];
  for (const row of rows) {
    const { path, title } = row;
    if (rowOf.has(path) || results.has(path)) continue;
    if (withoutStore && isStoreRecordPath(path)) continue;
    rowOf.set(path, row);
    const dated = dateBefore(datesInput(row, false, ctx), sinceMs);
    if (dated !== null) notes.push(Object.freeze({ path, title, ...dated }));
  }
  // The text of a note is read here, so only of the ones in question.
  return newestNotes(notes, ({ path }) => !holdsPrivate(rowOf.get(path)!, ctx));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** An instant in UTC, without a fraction it does not have. */
function isoInstant(ms: number): string {
  return new Date(ms).toISOString().replace(".000Z", "Z");
}

/** One bound of an anchor: a day where it stands on the edge of one, `..` where it is open. */
function isoBound(ms: number | null, dayEdge: number): string {
  if (ms === null) return "..";
  return (ms - dayEdge) % DAY_MS === 0 ? isoInstant(ms).slice(0, 10) : isoInstant(ms);
}

/** An anchor as the date a hit gives: see {@link HitDates}. */
function anchorDate({ startMs, endMs }: EventAnchor): string {
  if (startMs !== null && startMs === endMs) return isoInstant(startMs);
  return [...new Set([isoBound(startMs, 0), isoBound(endMs, DAY_MS - 1)])].join("/");
}

/** What {@link withHitDetails} works with: the index and the caller of one search. */
export interface HitDetailsContext {
  readonly store: Store;
  readonly config: ResolvedSearchConfig;
  readonly frontmatterCache: FrontmatterCache;
  /** The query text the excerpt of each hit is opened for. */
  readonly query: string;
  readonly transportReach: TransportReach | undefined;
  readonly nowMs: number;
}

/**
 * `outcome` with the section and the dates of every row and card. What the
 * caller may not see is left out here, because no later step takes private
 * text out of these fields.
 */
export function withHitDetails(outcome: SearchOutcome, ctx: HitDetailsContext): SearchOutcome {
  const rows = outcome.cards ?? outcome.results;
  const hydrated = ctx.store.hydrateChunks(rows.map((row) => row.chunkId));
  const notes = new Map<number, NoteOfHit>();
  const detailed = <T extends BrainSearchResult | SearchCard>(row: T): T => {
    const { headingPath: _path, dates: _dates, ...rest } = row as BrainSearchResult;
    const { authoredAt: _authoredAt, ...undated } = rest;
    const chunk = hydrated.get(row.chunkId);
    // A run that wrote the note again since the ranking took this chunk away,
    // and a cached path or date of it is not told on trust.
    if (chunk === undefined) return Object.freeze(undated) as T;
    let note = notes.get(chunk.documentId);
    if (note === undefined) notes.set(chunk.documentId, (note = noteOfHit(chunk, ctx)));
    const index = note.chunkIds.indexOf(row.chunkId);
    const headingPath = index < 0 ? "" : hitHeadingPath(note, index, ctx.query);
    return Object.freeze({
      // The instant the index holds may be a private one of the note.
      ...(note.holdsPrivate ? undated : rest),
      ...(headingPath !== "" ? { headingPath } : {}),
      dates: note.dates,
    }) as T;
  };
  return Object.freeze({
    ...outcome,
    results: Object.freeze(outcome.results.map(detailed)),
    ...(outcome.cards !== undefined ? { cards: Object.freeze(outcome.cards.map(detailed)) } : {}),
  });
}

/** The note of one or more hits, read once. */
interface NoteOfHit extends StoredNote {
  /** The ids of its chunks, in the order of the replay. */
  readonly chunkIds: ReadonlyArray<number>;
  readonly dates: HitDates;
}

function noteOfHit(chunk: HydratedChunk, ctx: HitDetailsContext): NoteOfHit {
  const { note, chunkIds } = readNote(chunk, ctx);
  return { ...note, chunkIds, dates: hitDates(datesInput(chunk, note.holdsPrivate, ctx)) };
}

/** Whether the caller of the search has to be kept from a private region of the note of `chunk`. */
export function holdsPrivate(chunk: HydratedChunk, ctx: HitDetailsContext): boolean {
  if (resolvedTransportReach(ctx.transportReach) === TRANSPORT_REACH.local) return false;
  return readNote(chunk, ctx).note.holdsPrivate;
}

/** The note of `chunk` as the caller of the search may see it. */
function readNote(
  chunk: HydratedChunk,
  ctx: HitDetailsContext,
): { readonly note: StoredNote; readonly chunkIds: ReadonlyArray<number> } {
  const chunks = ctx.store.getChunksByDocument(chunk.documentId);
  const reach = resolvedTransportReach(ctx.transportReach);
  const page = pageForCaller(ctx.config, chunk.path, reach, ctx.frontmatterCache);
  const note = readStoredNote(chunks, ctx.config.chunkOverlap, page);
  return { note, chunkIds: chunks.map((c) => c.id) };
}

/**
 * The candidates of a search with the authoring instants its caller may
 * have. A score shows the instant it was computed from, so below local reach
 * the one a page states outside its private regions counts, whatever the
 * index holds, and ranking starts from there.
 */
export function withOpenInstants(
  hydrated: ReadonlyMap<number, HydratedChunk>,
  ctx: Pick<HitDetailsContext, "config" | "frontmatterCache" | "transportReach" | "nowMs">,
): ReadonlyMap<number, HydratedChunk> {
  if (resolvedTransportReach(ctx.transportReach) === TRANSPORT_REACH.local) return hydrated;
  const { vault } = ctx.config;
  const cache = ctx.frontmatterCache;
  const stated = new Map<string, number | null>();
  const instantOf = (path: string): number | null => {
    let instant = stated.get(path);
    if (instant === undefined) {
      const open = openFields(
        vault,
        path,
        readCachedFrontmatterEntry(cache, vault, path).meta,
        cache,
      );
      stated.set(path, (instant = parseAuthoredAtSeconds(open["authored_at"], ctx.nowMs)));
    }
    return instant;
  };
  const rows = new Map(hydrated);
  for (const [id, row] of hydrated) {
    if ((row.authoredAt ?? null) === null || isStoreRecordPath(row.path)) continue;
    rows.set(id, { ...row, authoredAt: instantOf(row.path) });
  }
  return rows;
}

/**
 * The authoring instants a ranking of these rows may use for this caller, as
 * one text to compare; undefined at local reach, where the index decides.
 */
export function openInstantsOf(
  { cards, results }: Pick<SearchOutcome, "cards" | "results">,
  ctx: Pick<HitDetailsContext, "store"> & Parameters<typeof withOpenInstants>[1],
): string | undefined {
  if (resolvedTransportReach(ctx.transportReach) === TRANSPORT_REACH.local) return undefined;
  const ids = (cards ?? results).map((row) => row.chunkId);
  const rows = withOpenInstants(ctx.store.hydrateChunkRefs(ids), ctx);
  return JSON.stringify(ids.map((id) => rows.get(id)?.authoredAt ?? null));
}

/**
 * What states the dates of `chunk`. With `heldBack` the caller has to be kept
 * from a private region of the note: a date counts only when the front matter
 * outside the regions states it now, whatever the index holds.
 */
function datesInput(
  chunk: HydratedChunk,
  heldBack: boolean,
  { store, config, frontmatterCache, nowMs }: HitDetailsContext,
): HitDatesInput {
  const { path, mtime, authoredAt } = chunk;
  const frontmatter = isStoreRecordPath(path)
    ? {}
    : readCachedFrontmatterEntry(frontmatterCache, config.vault, path).meta;
  const known = { path, mtime, withoutBodyDate: heldBack, nowMs };
  if (!heldBack) {
    return { ...known, authoredAt, anchor: store.eventAnchorForPath(path), frontmatter };
  }
  const open = openFields(config.vault, path, frontmatter, frontmatterCache);
  return {
    ...known,
    authoredAt: parseAuthoredAtSeconds(open["authored_at"], nowMs),
    anchor: resolveEventAnchor(open, ""),
    frontmatter: open,
  };
}

/**
 * The page {@link readStoredNote} asks for: none at local reach. A store
 * record has no page: one with a private region is held in the private
 * partition, which no other caller reads.
 */
function pageForCaller(
  config: ResolvedSearchConfig,
  path: string,
  reach: TransportReach,
  cache: FrontmatterCache,
): string | null | undefined {
  if (reach === TRANSPORT_REACH.local) return undefined;
  return isStoreRecordPath(path) ? "" : pageTextAt(config.vault, path, cache);
}

/**
 * Progressive disclosure (D3): layers 2 and 3 of a hit the agent already
 * holds as a layer-1 card. Given the card's `chunkId`, reconstruct the
 * fuller note (layer 2) from the document's stored chunks and return a
 * paginated slice of those raw chunks (layer 3), mirroring
 * `expandSessionRecall`'s cursor contract.
 *
 * Read-only by construction: it opens the index in read mode and never
 * self-heals — a card can only exist because a prior search built the
 * index, and a rebuild would WRITE it. The layer-2/3 data is pure store
 * reads (`hydrateChunks` + `getChunksByDocument`), never a new index.
 *
 * ## Ownership (context-integrity-gates, Unit A)
 *
 * `chunkId` is a SEQUENTIAL INTEGER, so without a check this is an
 * enumeration surface for whole note bodies: walking the integers
 * returns every document in the vault, ranking and query filters
 * bypassed entirely. Under an `agentScope` the resolved path's owner is
 * checked with the same {@link isPathOwnerVisible} rule the ranked filter
 * uses, and a refusal is {@link notFound} — byte-for-byte the error an
 * absent chunk produces. A distinguishable refusal would still leak: it
 * would confirm that the chunk exists and belongs to someone else,
 * which is exactly what enumeration is looking for.
 *
 * An omitted or blank scope filters nothing, so an unscoped call is
 * byte-identical.
 *
 * With `section`, a heading path as a hit gives it, both layers hold that
 * section alone. A note without it is refused by that name, and so is one
 * whose heading the caller may not be told of.
 */
export async function expandHit(
  config: ResolvedSearchConfig,
  input: ExpandHitInput,
): Promise<ExpandHitResult> {
  if (!Number.isInteger(input.chunkId) || input.chunkId < 1) {
    throw new SearchError("INVALID_INPUT", "chunkId must be a positive integer");
  }
  const agentScope = normalizeAgentScope(input.agentScope);
  const reach = resolvedTransportReach(input.transportReach);
  // The same in-place upgrade the query path performs: an older schema
  // is upgraded here rather than reported as a rebuild to do. The upgrade
  // brings the index writer, which a search that only makes cards never needs.
  const { openReadWithUpgrade } = await import("./self-heal.ts");
  const store = await openReadWithUpgrade(config);
  try {
    const hit = store.hydrateChunks([input.chunkId]).get(input.chunkId);
    if (hit === undefined) {
      throw notFound(input.chunkId);
    }
    if (agentScope !== null && !ownerVisible(config, hit.path, agentScope)) {
      throw notFound(input.chunkId);
    }
    if (!reachReadable(config, store, hit.path, reach)) {
      throw notFound(input.chunkId);
    }
    // A card handed out before its store record was forgotten, marked or
    // staged expands to nothing once the store rule hides it, also while
    // the index still holds it (`brain-store/entity-filter.ts`).
    //
    // Every other rule the result list runs (visibility and session/project
    // scope, the status rule): the card came from a search that withheld
    // what these withhold, so the drill-down by a sequential id cannot
    // serve it either.
    if (!storeRecordJudge(store)(hit.path) || !admittedAsSearchRow(config, store, hit, input)) {
      throw notFound(input.chunkId);
    }
    // Document chunks in `chunkIndex` order: the fuller note (layer 2) is
    // their concatenation; the raw transcript (layer 3) is the same rows.
    let chunks: ReadonlyArray<ChunkRow> = store.getChunksByDocument(hit.documentId);
    let sectionText: string | undefined;
    if (input.section !== undefined) {
      const found = sectionChunks(config, chunks, hit.path, reach, input.chunkId, input.section);
      if (found === null) {
        throw new SearchError(
          "INVALID_INPUT",
          `the note of chunk ${input.chunkId} has no section: ${input.section}`,
        );
      }
      sectionText = found.content;
      chunks = found.chunks;
    }
    const lineStart = chunks.length > 0 ? chunks[0]!.startLine : hit.startLine;
    const lineEnd = chunks.length > 0 ? chunks[chunks.length - 1]!.endLine : hit.endLine;
    const note = Object.freeze({
      documentId: hit.documentId,
      path: hit.path,
      title: hit.title,
      lineStart,
      lineEnd,
      pointer: formatLinePointer(hit.path, lineStart, lineEnd),
      content: sectionText ?? chunks.map((c) => c.content).join("\n"),
    });

    const offset = Math.max(0, Number.parseInt(input.cursor ?? "0", 10) || 0);
    const rawLimit = Math.max(1, input.rawLimit ?? DEFAULT_EXPAND_RAW_LIMIT);
    const page = chunks.slice(offset, offset + rawLimit).map((c) =>
      Object.freeze({
        chunkId: c.id,
        chunkIndex: c.chunkIndex,
        startLine: c.startLine,
        endLine: c.endLine,
        pointer: formatLinePointer(hit.path, c.startLine, c.endLine),
        content: c.content,
      }),
    );
    const nextOffset = offset + rawLimit;
    return Object.freeze({
      chunkId: input.chunkId,
      note,
      raw_content: Object.freeze(page),
      next_cursor: nextOffset < chunks.length ? String(nextOffset) : null,
    });
  } finally {
    await store.close();
  }
}

/**
 * The section `section` names in the note of `chunkId`: its text, each line
 * once, and the chunks that hold some of it, each cut to it. A cut chunk
 * keeps the lines it is stored with, so they can reach past the section:
 * the index does not hold the line number of every line.
 */
function sectionChunks(
  config: ResolvedSearchConfig,
  chunks: ReadonlyArray<ChunkRow>,
  path: string,
  reach: TransportReach,
  chunkId: number,
  section: string,
): { readonly content: string; readonly chunks: ReadonlyArray<ChunkRow> } | null {
  const page = pageForCaller(config, path, reach, new Map());
  const note = readStoredNote(chunks, config.chunkOverlap, page);
  const index = chunks.findIndex((c) => c.id === chunkId);
  const spans = index < 0 ? [] : sectionsOfHit(note, index, section);
  if (spans.length === 0) return null;
  const held = chunks.flatMap((chunk, i) => {
    const place = note.replay.chunks[i]!;
    const lines = chunk.content.split("\n");
    const parts = spans
      .filter((span) => place.bodyFrom < span.to && place.to > span.from)
      .flatMap((span) => lines.slice(Math.max(0, span.from - place.from), span.to - place.from));
    return parts.length === 0 ? [] : [{ ...chunk, content: parts.join("\n") }];
  });
  const content = spans.flatMap((span) => note.replay.lines.slice(span.from, span.to)).join("\n");
  return { content, chunks: held };
}

/**
 * The single construction of the drill-down's not-found error. Both the
 * absent-chunk branch and the ownership refusal call it, so the two
 * cannot drift into distinguishable messages.
 */
function notFound(chunkId: number): SearchError {
  return new SearchError("INVALID_INPUT", `chunk not found: ${chunkId}`);
}

/**
 * May a caller at `reach` read the note at `path`? Fails CLOSED on an
 * unreadable page, exactly as the ranked filter decides it.
 *
 * Delegates to {@link isPathReadableAtReach} rather than restating the
 * rule, so the drill-down and the ranked pipeline cannot drift on what
 * "reserved" means. Unlike the ownership check above, this one is asked
 * on EVERY call rather than only when the caller supplied an argument -
 * the reach is never a caller argument, and a boundary a caller opts into
 * is not a boundary.
 *
 * The drill-down serves the INDEXED chunks, so what the index measured of
 * the page's visibility is honoured beside the file's - see
 * {@link isPathReadableAtReach}.
 */
function admittedAsSearchRow(
  config: ResolvedSearchConfig,
  store: Store,
  hit: { readonly path: string; readonly documentId: number },
  input: ExpandHitInput,
): boolean {
  const filters = resolvePoolFilters({
    query: "",
    ...(input.transportReach !== undefined ? { transportReach: input.transportReach } : {}),
    ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
    ...(input.agentScope !== undefined ? { agentScope: input.agentScope } : {}),
    ...(input.scope !== undefined ? { scope: input.scope } : {}),
  });
  // An expansion takes no degree predicate, so no filter reads the graph.
  const ctx = { vault: config.vault, store, frontmatterCache: new Map(), snapshot: undefined };
  return (
    admitIndexRefs([{ path: hit.path, documentId: hit.documentId }], filters, ctx).length === 1
  );
}

function reachReadable(
  config: ResolvedSearchConfig,
  store: Store,
  path: string,
  reach: TransportReach,
): boolean {
  const indexed = store.indexedVisibilityByPaths([path]).get(path);
  return isPathReadableAtReach(config.vault, path, reach, new Map(), indexed);
}

/**
 * Is the note at `path` reachable under `scope`? Fails CLOSED on an
 * unreadable page, matching `applyAgentScope` on the ranked path: an
 * owner that cannot be determined is treated as somebody else's rather
 * than as shared.
 *
 * Delegates to {@link isPathOwnerVisible} rather than restating the rule,
 * so the drill-down and the ranked filter cannot drift on what "closed"
 * means — including the unreadable-file verdict, which an empty
 * frontmatter map cannot express.
 */
function ownerVisible(config: ResolvedSearchConfig, path: string, scope: string): boolean {
  // One hit, so the cache is a formality — it exists because the shared
  // reader takes one, and reusing it keeps this check on exactly the
  // same parse semantics as the ranked filter.
  return isPathOwnerVisible(config.vault, path, scope, new Map());
}
