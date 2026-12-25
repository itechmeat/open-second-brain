/**
 * What the notes of an index carry beside their text: the frontmatter
 * properties a search can filter by, with counts, and the HTML comments.
 *
 * Both listings start from the indexed notes, ask the filters of a search
 * which of them the caller may see, and read the live file. A record of the
 * brain store is no note and is not listed. A note the filters withhold
 * changes no number, and nothing in an answer says that one was left out.
 *
 * The count of a value is the number of pages a search filtered by it
 * admits. It holds by construction: an unpromoted key is counted by the
 * values {@link filterableValues} gives the filter, and a promoted one
 * (`type`, `visibility`, `pinned: true`) by the stored column the filter
 * asks, and by the live value where the filter asks that
 * (`property-pushdown.ts`).
 */

import {
  PRIVATE_REGION_PLACEHOLDER,
  privateRegionSpans,
  stripPrivateRegions,
} from "../redactor.ts";
import { resolvedTransportReach, TRANSPORT_REACH } from "../paths/index.ts";
import { pageTextAt, readCachedFrontmatterEntry } from "../sources/provenance/reach-read.ts";
import { isStoreRecordPath } from "../sources/provenance/store-record-path.ts";
import { type FrontmatterMap, normalizeSchemaToken } from "../text/index.ts";
import { parseFrontmatterText } from "../vault.ts";
import type { FrontmatterCache } from "../brain/artifact-ref-view.ts";
import { findHtmlComments } from "./chunker.ts";
import { openReadWithUpgrade } from "./index-repair.ts";
import { admitIndexRefs, resolvePoolFilters, type IndexRef } from "./pipeline/pool-filters.ts";
import { filterableValues } from "./property-filter.ts";
import { applyExactStateBarrier } from "./result-filters.ts";
import { SearchError } from "./search-error.ts";
import type { Store } from "./store.ts";
import type { ResolvedSearchConfig, SearchOptionsBase } from "./types.ts";

/** Entries of one page of a listing when the caller names no limit. */
const DEFAULT_LIMIT = 50;

/** Values shown for each key in the listing of all keys. */
const TOP_VALUES = 10;

/** Pages read between two turns of the event loop, so that a time limit can end a listing. */
const PAGES_PER_TURN = 250;

/** Who asks, as a search takes it, and which part of the list is wanted. */
export interface AnnotationListInput extends Pick<
  SearchOptionsBase,
  "transportReach" | "visibility" | "agentScope" | "scope"
> {
  readonly offset?: number;
  readonly limit?: number;
  /** Ends the listing between two groups of pages. */
  readonly signal?: AbortSignal;
}

export interface PropertyListInput extends AnnotationListInput {
  /** List every value of this key instead of the keys. */
  readonly key?: string;
  /** Leave out values on fewer pages. No count changes. */
  readonly minCount?: number;
}

export interface CommentListInput extends AnnotationListInput {
  /** Only comments that hold this text, exactly as written. */
  readonly text?: string;
}

export type PropertyType = "string" | "number" | "boolean" | "list";

export interface PropertyValueCount {
  readonly value: string;
  readonly count: number;
}

export interface ListedProperty {
  readonly key: string;
  /** Pages that hold a value of this key a filter can name. */
  readonly pages: number;
  readonly types: ReadonlyArray<PropertyType>;
  /** The most frequent first. */
  readonly values: ReadonlyArray<PropertyValueCount>;
  /** Values of the key that are not among `values`. */
  readonly moreValues: number;
}

export interface PropertyListing {
  readonly properties: ReadonlyArray<ListedProperty>;
  /** Keys in the whole list, or with `key` the values of that key. */
  readonly total: number;
  readonly nextOffset: number | null;
}

export interface ListedComment {
  readonly path: string;
  /** 1-based line of the opening mark. */
  readonly line: number;
  /** The comment with its marks. */
  readonly text: string;
}

export interface CommentListing {
  readonly comments: ReadonlyArray<ListedComment>;
  readonly total: number;
  readonly nextOffset: number | null;
}

/** The pages of one key: by the stored token the filter asks, and by the live value. */
interface KeyTally {
  pages: number;
  readonly types: Set<PropertyType>;
  readonly stored: Map<string, number>;
  readonly live: Map<string, number>;
}

/** What the index says of a page where the filter asks it and not the file. */
interface StoredColumns {
  readonly pageType: string | null;
  readonly pinned: boolean | null;
  readonly visibility: ReadonlyArray<string>;
}

/**
 * List the frontmatter keys a search can filter by, each with its pages,
 * types and most frequent values, or every value of one key.
 */
export async function listProperties(
  config: ResolvedSearchConfig,
  input: PropertyListInput,
): Promise<PropertyListing> {
  const cut = cutter(input);
  const minCount = positive(input.minCount ?? 1, "min_count");
  const tallies = new Map<string, KeyTally>();
  await eachAdmittedGroup(config, input, allPages, (refs, { store, cache, remote }) => {
    const columns = storedColumns(store, refs);
    for (const { path, documentId } of refs) {
      const entry = readCachedFrontmatterEntry(cache, config.vault, path);
      // A note that is gone is left out, whatever the index still holds of it.
      if (entry.unreadable) continue;
      const shown = remote ? openFields(config.vault, path, entry.meta, cache) : entry.meta;
      tallyPage(tallies, shown, entry.meta, columns.get(documentId)!);
    }
  });

  if (input.key !== undefined) {
    const tally = tallies.get(input.key);
    const values = cut(tally === undefined ? [] : countedValues(tally, minCount));
    return Object.freeze({
      properties: Object.freeze(
        tally === undefined || values.total === 0 ? [] : [listed(input.key, tally, values.items)],
      ),
      total: values.total,
      nextOffset: values.nextOffset,
    });
  }
  const keys = cut(
    [...tallies]
      .map(([key, tally]) => ({ key, tally, values: countedValues(tally, minCount) }))
      .filter(({ values }) => values.length > 0)
      .toSorted((a, b) => b.tally.pages - a.tally.pages || byText(a.key, b.key)),
  );
  return Object.freeze({
    properties: Object.freeze(
      keys.items.map(({ key, tally, values }) => listed(key, tally, values.slice(0, TOP_VALUES))),
    ),
    total: keys.total,
    nextOffset: keys.nextOffset,
  });
}

/**
 * List the HTML comments outside code fences, by path and line. Below local
 * reach what lies in a `<private>` region is taken out before the text is
 * compared, and a comment that lies in one is left out.
 */
export async function listComments(
  config: ResolvedSearchConfig,
  input: CommentListInput,
): Promise<CommentListing> {
  const cut = cutter(input);
  const wanted = input.text ?? "";
  const comments: ListedComment[] = [];
  await eachAdmittedGroup(config, input, pagesWithCommentMarks, (refs, { cache, remote }) => {
    for (const { path } of refs) {
      const text = pageTextAt(config.vault, path, cache);
      if (text === null) continue;
      const hidden = remote ? privateRegionSpans(text) : [];
      for (const { start, end, line } of findHtmlComments(text)) {
        const shown = outside(text, start, end, hidden);
        if (shown === null || !shown.includes(wanted)) continue;
        comments.push(Object.freeze({ path, line, text: shown }));
      }
    }
  });
  const { items, total, nextOffset } = cut(comments);
  return Object.freeze({ comments: Object.freeze(items), total, nextOffset });
}

interface GroupContext {
  readonly store: Store;
  readonly cache: FrontmatterCache;
  /** The caller is not on this machine. */
  readonly remote: boolean;
}

/**
 * Hand the notes `select` names to `visit` in the order of their paths, only
 * those a search of this caller could return, a group at a time.
 */
async function eachAdmittedGroup(
  config: ResolvedSearchConfig,
  input: AnnotationListInput,
  select: (store: Store) => ReadonlyArray<IndexRef>,
  visit: (refs: ReadonlyArray<IndexRef>, context: GroupContext) => void,
): Promise<void> {
  const reach = resolvedTransportReach(input.transportReach);
  const filters = resolvePoolFilters({
    query: "",
    transportReach: reach,
    ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
    ...(input.agentScope !== undefined ? { agentScope: input.agentScope } : {}),
    ...(input.scope !== undefined ? { scope: input.scope } : {}),
  });
  const store = await openReadWithUpgrade(config);
  try {
    const cache: FrontmatterCache = new Map();
    // A listing takes no degree predicate, so no filter reads the graph.
    const ctx = { vault: config.vault, store, frontmatterCache: cache, snapshot: undefined };
    const context = { store, cache, remote: reach !== TRANSPORT_REACH.local };
    const pages = applyExactStateBarrier(select(store))
      .filter(({ path }) => !isStoreRecordPath(path))
      .toSorted((a, b) => byText(a.path, b.path));
    for (let from = 0; from < pages.length; from += PAGES_PER_TURN) {
      visit(admitIndexRefs(pages.slice(from, from + PAGES_PER_TURN), filters, ctx), context);
      // eslint-disable-next-line no-await-in-loop
      await Bun.sleep(0);
      input.signal?.throwIfAborted();
    }
  } finally {
    await store.close();
  }
}

function allPages(store: Store): ReadonlyArray<IndexRef> {
  return [...store.documentTitles()].map(([documentId, { path }]) => ({ documentId, path }));
}

/** Either mark is enough: the other one can stand in another chunk. */
function pagesWithCommentMarks(store: Store): ReadonlyArray<IndexRef> {
  return store
    .brainRecordsConnection()
    .query<IndexRef, []>(
      "SELECT id AS documentId, path FROM documents WHERE id IN (SELECT document_id FROM chunks " +
        "WHERE instr(content, '<!--') > 0 OR instr(content, '-->') > 0)",
    )
    .all();
}

function storedColumns(store: Store, refs: ReadonlyArray<IndexRef>): Map<number, StoredColumns> {
  const states = store.promotedColumnStates(refs.map((r) => r.documentId));
  const visibility = store.indexedVisibilityByPaths(refs.map((r) => r.path));
  return new Map(
    refs.map(({ documentId, path }) => [
      documentId,
      {
        pageType: states.get(documentId)?.pageType ?? null,
        pinned: states.get(documentId)?.pinned ?? null,
        visibility: visibility.get(path) ?? [],
      },
    ]),
  );
}

/**
 * Count one page under every key by which a filter can admit it. `shown` are
 * its fields as this caller may read them, `meta` all of them.
 */
function tallyPage(
  tallies: Map<string, KeyTally>,
  shown: FrontmatterMap,
  meta: FrontmatterMap,
  columns: StoredColumns,
): void {
  const count = (key: string, stored: ReadonlyArray<string>, live: ReadonlyArray<string>): void => {
    if (stored.length === 0 && live.length === 0) return;
    let tally = tallies.get(key);
    if (tally === undefined) {
      tally = { pages: 0, types: new Set(), stored: new Map(), live: new Map() };
      tallies.set(key, tally);
    }
    tally.pages += 1;
    tally.types.add(typeOf(shown[key]));
    for (const v of new Set(stored)) tally.stored.set(v, (tally.stored.get(v) ?? 0) + 1);
    for (const v of new Set(live)) tally.live.set(v, (tally.live.get(v) ?? 0) + 1);
  };
  // A blank value is compared with the live field, any other with the column.
  const blank = (value: string): boolean => normalizeSchemaToken(value) === "";
  // What a private region keeps from this caller no column tells either.
  const kept = (key: string): boolean => Object.hasOwn(shown, key) || !Object.hasOwn(meta, key);

  for (const [key, value] of Object.entries(shown)) {
    if (key === "type" || key === "visibility" || key === "pinned") continue;
    count(key, [], filterableValues(value));
  }
  if (kept("type")) {
    const live = filterableValues(shown["type"]);
    if (columns.pageType === null) count("type", [], live);
    else count("type", [columns.pageType], live.filter(blank));
  }
  if (kept("visibility")) {
    count("visibility", columns.visibility, filterableValues(shown["visibility"]).filter(blank));
  }
  if (kept("pinned")) {
    const live = filterableValues(shown["pinned"]);
    // Only the value "true" is asked of the column, and only a measured one answers.
    const others = columns.pinned === null ? live : live.filter((value) => value !== "true");
    count("pinned", [], columns.pinned === true ? ["true", ...others] : others);
  }
}

/** The type a value is written as: the reader of the frontmatter keeps every scalar as text. */
function typeOf(value: unknown): PropertyType {
  if (Array.isArray(value)) return "list";
  const text = String(value);
  if (text === "true" || text === "false") return "boolean";
  return /^-?\d+(?:\.\d+)?$/.test(text) ? "number" : "string";
}

/** Every value of a key with its count, the most frequent first. */
function countedValues(tally: KeyTally, minCount: number): ReadonlyArray<PropertyValueCount> {
  return valuesOf(tally)
    .map((value) => {
      const token = tally.stored.size === 0 ? "" : normalizeSchemaToken(value);
      const count = (tally.stored.get(token) ?? 0) + (tally.live.get(value) ?? 0);
      return Object.freeze({ value, count });
    })
    .filter(({ count }) => count >= minCount)
    .toSorted((a, b) => b.count - a.count || byText(a.value, b.value));
}

function valuesOf(tally: KeyTally): ReadonlyArray<string> {
  return [...new Set([...tally.stored.keys(), ...tally.live.keys()])];
}

function listed(
  key: string,
  tally: KeyTally,
  values: ReadonlyArray<PropertyValueCount>,
): ListedProperty {
  return Object.freeze({
    key,
    pages: tally.pages,
    types: Object.freeze([...tally.types].toSorted(byText)),
    values: Object.freeze([...values]),
    moreValues: valuesOf(tally).length - values.length,
  });
}

/**
 * The fields of a page as a caller on another machine may read them: a value
 * that stands in a `<private>` region, in part or whole, is taken out.
 */
function openFields(
  vault: string | null,
  path: string,
  meta: FrontmatterMap,
  cache: FrontmatterCache,
): FrontmatterMap {
  if (Object.keys(meta).length === 0) return meta;
  const text = pageTextAt(vault, path, cache);
  if (text === null) return {};
  if (privateRegionSpans(text).length === 0) return meta;
  const [open] = parseFrontmatterText(stripPrivateRegions(text));
  const fields: FrontmatterMap = {};
  for (const [key, value] of Object.entries(open)) {
    if (!Object.hasOwn(meta, key)) continue;
    const live = new Set(filterableValues(meta[key]));
    const kept = filterableValues(value).filter((v) => live.has(v));
    if (kept.length > 0) fields[key] = Array.isArray(value) ? kept : value;
  }
  return fields;
}

/**
 * `text` from `start` to `end` with the placeholder for each part of it that
 * lies in one of `hidden`; `null` when all of it does.
 */
function outside(
  text: string,
  start: number,
  end: number,
  hidden: ReadonlyArray<{ readonly start: number; readonly end: number }>,
): string | null {
  let out = "";
  let cursor = start;
  for (const span of hidden) {
    if (span.end <= start || span.start >= end) continue;
    if (span.start <= start && span.end >= end) return null;
    out += text.slice(cursor, Math.max(cursor, span.start)) + PRIVATE_REGION_PLACEHOLDER;
    cursor = Math.min(end, span.end);
  }
  return out + text.slice(cursor, end);
}

interface Cut<T> {
  readonly items: ReadonlyArray<T>;
  readonly total: number;
  readonly nextOffset: number | null;
}

/** Cuts the part of a list the caller asked for; its arguments are checked before a page is read. */
function cutter(input: AnnotationListInput): <T>(all: ReadonlyArray<T>) => Cut<T> {
  const limit = positive(input.limit ?? DEFAULT_LIMIT, "limit");
  const offset = input.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new SearchError("INVALID_INPUT", "offset must be a whole number, 0 or more");
  }
  return (all) => ({
    items: all.slice(offset, offset + limit),
    total: all.length,
    nextOffset: offset + limit < all.length ? offset + limit : null,
  });
}

function positive(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new SearchError("INVALID_INPUT", `${name} must be a positive whole number`);
  }
  return value;
}

/** By code units, so that the order is the same on every machine. */
function byText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
