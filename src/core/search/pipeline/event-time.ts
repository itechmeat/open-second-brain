/**
 * Event-time discipline for one query (t_b7191486): the single definition
 * of "event time, storage time only as fallback" shared by the hard time
 * filter, the targeted-retry coverage gate, the temporal bridge and the
 * query-side temporal layer - plus the hard filter itself.
 *
 * A document declaring `valid_from` / `valid_until` is judged by
 * validity-window OVERLAP; storage mtime is the fallback, never the
 * authority, when explicit event time exists.
 *
 * Provenance at the boundary (t_ac1c4176) widened what "declared" means:
 * a note may state when it is about in its BODY, and the indexer
 * materialises that as the document's EVENT ANCHOR (see
 * `event-anchor.ts`). Frontmatter validity still wins - it is read live
 * here and is not re-implemented - and the stored anchor is consulted
 * only for a page that declares no validity window at all. A page that
 * declares nothing anywhere still falls back to mtime, byte-identically
 * to before the anchor existed.
 *
 * Only the rungs `anchorIsEventTime` admits are consulted. The anchor
 * also records a note's `created_at` / `date` frontmatter, which every
 * Brain writer stamps and which describes when the file was authored;
 * judging a document by it here would remove it from a hard `since` /
 * `until` filter it was in before this release, changing what a
 * time-ranged query means. That rung stays recorded and unconsulted.
 */

import {
  anchorIsEventTime,
  EVENT_ANCHOR_SOURCE,
  type EventAnchor,
  type EventAnchorSource,
} from "../event-anchor.ts";
import { readCachedFrontmatter } from "../result-filters.ts";
import type { FrontmatterCache } from "../../brain/artifact-ref-view.ts";
import { eventTimeInRange, parseValidityWindow, type ValidityWindow } from "../validity.ts";
import type { HydratedChunk } from "../store/chunks.ts";
import type { KeywordHit } from "../store/keyword.ts";
import type { SemanticHit } from "../store/vectors.ts";
import type { ResolvedTimeRange } from "../time-range.ts";

export interface EventTimeResolver {
  /** The declared validity window of a path, cached per path. */
  readonly validityWindowFor: (path: string) => ValidityWindow | null;
  /**
   * Declared EVENT time for a path (unix ms), or null when the page
   * declares none: validity start, else validity end.
   */
  readonly declaredEventTimeMs: (path: string) => number | null;
  /**
   * The anchor rung that supplied this path's window, or null when the
   * page's own frontmatter supplied it and nothing was inferred. A
   * caller that REMOVES a candidate uses this to say so.
   */
  readonly inferredEventTimeSourceFor: (path: string) => EventAnchorSource | null;
}

/** The materialised event anchor of a path, or null when it has none. */
export type EventAnchorLookup = (path: string) => EventAnchor | null;

/** One path's resolved event-time window and where it came from. */
interface ResolvedEventTime {
  readonly window: ValidityWindow | null;
  readonly anchorSource: EventAnchorSource | null;
}

/** The answer for a page that states nothing this layer can use. */
const NO_EVENT_TIME: ResolvedEventTime = Object.freeze({ window: null, anchorSource: null });

/**
 * The shared rung order, spelled ONCE: a document's frontmatter
 * validity window wins whenever it declares one - even a broken one,
 * which the query side warns on and falls back to mtime, because
 * quietly substituting the anchor's answer would hide the break;
 * otherwise the materialised event anchor supplies the window, but only
 * for the rungs `anchorIsEventTime` admits; otherwise null, and the
 * caller falls back to storage mtime.
 *
 * This is the one definition both the query-side resolver (below) and
 * the index-time persistence (the indexer's document loop, via
 * {@link resolveDocumentEventTimeWindow}) consume, so index time and
 * query time cannot drift about what a document's event time is.
 */
function resolveEventTimeRung(
  frontmatter: Record<string, unknown>,
  anchor: EventAnchor | null,
): ResolvedEventTime {
  const declared = parseValidityWindow(frontmatter);
  if (declared !== null) return { window: declared, anchorSource: null };
  return anchorEventTime(anchor);
}

/**
 * The pure per-document event-time window: the WINDOW half of the
 * shared rung order - frontmatter validity window > event anchor
 * (admitted rungs only) > null - without the query-side provenance.
 *
 * Index-time persistence calls this with a document's already-parsed
 * frontmatter and its materialised anchor. A null answer means the
 * document declares nothing the layer can use and is judged by storage
 * mtime - exactly the answer the query side reaches for the same
 * document, because both spell the rung order through
 * {@link resolveEventTimeRung}.
 */
export function resolveDocumentEventTimeWindow(
  frontmatter: Record<string, unknown>,
  anchor: EventAnchor | null,
): ValidityWindow | null {
  return resolveEventTimeRung(frontmatter, anchor).window;
}

export function createEventTimeResolver(
  vault: string | null,
  frontmatterCache: FrontmatterCache,
  eventAnchorFor: EventAnchorLookup,
): EventTimeResolver {
  const cache = new Map<string, ResolvedEventTime>();
  const resolve = (path: string): ResolvedEventTime => {
    const cached = cache.get(path);
    if (cached !== undefined) return cached;
    let frontmatter: Record<string, unknown> = {};
    try {
      frontmatter = readCachedFrontmatter(frontmatterCache, vault, path) as Record<string, unknown>;
    } catch {
      frontmatter = {};
    }
    // No validity fields at all is an ABSENCE, so the note's other
    // statements about its own event time get their turn - which is what
    // the shared rung order below decides. The anchor lookup sits
    // OUTSIDE the catch above on purpose: that catch answers
    // "the page could not be examined" with a fallback to mtime, and an
    // index row this binary cannot interpret is a different failure that
    // must reach the caller. Answering it from here would report "no
    // declared event time" for a document whose declaration was simply
    // unreadable - and, because the result is memoised, would do so for
    // every candidate in the call.
    const resolved = resolveEventTimeRung(frontmatter, eventAnchorFor(path));
    cache.set(path, resolved);
    return resolved;
  };
  const validityWindowFor = (path: string): ValidityWindow | null => resolve(path).window;
  const declaredEventTimeMs = (path: string): number | null => {
    const window = validityWindowFor(path);
    if (window === null || window.invalid) return null;
    return window.validFromMs ?? window.validUntilMs;
  };
  const inferredEventTimeSourceFor = (path: string): EventAnchorSource | null =>
    resolve(path).anchorSource;
  return { validityWindowFor, declaredEventTimeMs, inferredEventTimeSourceFor };
}

/**
 * Present the materialised anchor in the shape every downstream time
 * filter already consumes, for the rungs that ARE event time. `invalid`
 * is always false: an anchor that could not be resolved was never
 * stored, so a stored one is by construction readable. The validity window
 * itself is declared, not inferred: it comes from the index where the page is
 * a record of the store, whose frontmatter no file holds.
 */
function anchorEventTime(anchor: EventAnchor | null): ResolvedEventTime {
  if (anchor === null || !anchorIsEventTime(anchor)) return NO_EVENT_TIME;
  return Object.freeze({
    window: Object.freeze({
      validFromMs: anchor.startMs,
      validUntilMs: anchor.endMs,
      invalid: false,
    }),
    anchorSource: anchor.source === EVENT_ANCHOR_SOURCE.validity ? null : anchor.source,
  });
}

export interface RangeFilterInput {
  readonly hydrated: ReadonlyMap<number, HydratedChunk>;
  readonly keywordHits: KeywordHit[];
  readonly semanticHits: SemanticHit[];
  readonly timeRange: ResolvedTimeRange;
  readonly validityWindowFor: (path: string) => ValidityWindow | null;
  /** See {@link EventTimeResolver.inferredEventTimeSourceFor}. */
  readonly inferredEventTimeSourceFor: (path: string) => EventAnchorSource | null;
}

export interface RangeFilterOutcome {
  readonly keywordHits: KeywordHit[];
  readonly semanticHits: SemanticHit[];
  /**
   * Warnings that each name one page. The filter runs before the caller's
   * own filters, so a page is named to the caller only once they admit it
   * (`admitOutsideRange` in `post-rank.ts`).
   */
  readonly warnings: ReadonlyArray<{ readonly page: HydratedChunk; readonly text: string }>;
  /** What the text search found and the range took out, in rank order; not admitted either. */
  readonly dropped: ReadonlyArray<HydratedChunk>;
}

/**
 * The one place the anchor-drop line is written. Names the path and the
 * registered rung token, so the reader can tell an inferred body date
 * from a declared validity window without reading this file.
 */
function anchorDropWarning(path: string, source: EventAnchorSource): string {
  return `event-anchor: ${path} is outside the requested range by its ${source}-declared event time, not its mtime`;
}

/**
 * Time-aware recall (recall-trust-suite): drop out-of-range candidates
 * BEFORE ranking so every later phase (traversal seeds, MMR, relation
 * polarity) sees only in-range candidates. An unparseable declared value
 * warns once per path and falls back to mtime.
 */
export function filterCandidatesInRange(input: RangeFilterInput): RangeFilterOutcome {
  const { hydrated, timeRange, validityWindowFor, inferredEventTimeSourceFor } = input;
  const warnings: Array<RangeFilterOutcome["warnings"][number]> = [];
  const dropped: HydratedChunk[] = [];
  const warnedInvalid = new Set<string>();
  const warnedDropped = new Set<string>();
  const inRange = (chunkId: number): boolean => {
    const h = hydrated.get(chunkId);
    if (h === undefined) return false;
    const window = validityWindowFor(h.path);
    if (window?.invalid === true && !warnedInvalid.has(h.path)) {
      warnedInvalid.add(h.path);
      const text = `validity: unparseable valid_from/valid_until in ${h.path}; using mtime`;
      warnings.push({ page: h, text });
    }
    const kept = eventTimeInRange(window, h.mtime, timeRange);
    // A candidate removed on the strength of a date this tool INFERRED
    // rather than one the page declared in frontmatter is the one case
    // where the filter's answer differs from what the operator wrote
    // down. It is never silent: the path and the rung are named.
    if (!kept && !warnedDropped.has(h.path)) {
      const source = inferredEventTimeSourceFor(h.path);
      if (source !== null) {
        warnedDropped.add(h.path);
        warnings.push({ page: h, text: anchorDropWarning(h.path, source) });
      }
    }
    return kept;
  };
  const keywordInRange = (hit: KeywordHit): boolean => {
    const kept = inRange(hit.chunkId);
    const h = hydrated.get(hit.chunkId);
    if (!kept && h !== undefined) dropped.push(h);
    return kept;
  };
  return {
    keywordHits: input.keywordHits.filter(keywordInRange),
    semanticHits: input.semanticHits.filter((h) => inRange(h.chunkId)),
    warnings,
    dropped,
  };
}
