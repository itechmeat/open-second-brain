/**
 * `findMergeCandidates` — pure-read detector for the `## Merge
 * suggestions` digest section and the upcoming `o2b brain merge`
 * CLI. Pairs of confirmed/quarantine preferences in the same
 * `(topic, scope)` bucket whose `principle` tokens reach jaccard
 * similarity at or above `JACCARD_MERGE_SUGGEST_THRESHOLD`.
 *
 * The bucket-and-pair walk lives in `similarity.ts:findSimilarPairs`
 * and is shared with the `duplicate-preferences` doctor lint —
 * different threshold, same detector body.
 *
 * Callers that already parsed the preferences (digest, doctor)
 * pass them in via `opts.preferences` to avoid a second pass over
 * `Brain/preferences/`.
 *
 * Pages a merge already resolved are excluded, through the predicate
 * `page-dedup` and the hygiene dedup detector share
 * ({@link isMergeResolved}).
 */

import {
  isMergeResolved,
  JACCARD_MERGE_SUGGEST_THRESHOLD,
  mergePointerLookup,
} from "../paths/index.ts";
import { memoryFolderPages } from "./memory-pages.ts";
import { parsePreferenceMeta } from "./preference.ts";
import { findSimilarPairs, tokenise } from "../text/index.ts";
import { BRAIN_PREFERENCE_STATUS, type BrainPreference } from "../brain/types.ts";

/** Inclusive lower bound for surfacing a pair to the digest. */
export { JACCARD_MERGE_SUGGEST_THRESHOLD } from "../paths/index.ts";

/**
 * Cap on the size of the rendered list — keeps the digest skimmable.
 * Operators wanting the full picture can call `o2b brain doctor` or
 * the explorer.
 */
export const MERGE_SUGGESTION_LIMIT = 10;

export interface MergeCandidate {
  /** Lexicographically smaller of the two preference ids. */
  readonly a: string;
  readonly b: string;
  readonly topic: string;
  readonly scope: string | null;
  readonly principle_a: string;
  readonly principle_b: string;
  /** Jaccard similarity in `[0, 1]`, rounded to two decimal places. */
  readonly jaccard: number;
}

export interface FindMergeCandidatesOptions {
  readonly threshold?: number;
  readonly limit?: number;
  /**
   * Pre-parsed preferences to scan. When set, the detector does not
   * touch the filesystem — useful for callers (digest, doctor) that
   * already walked `Brain/preferences/` for other reasons.
   */
  readonly preferences?: ReadonlyArray<BrainPreference>;
  /**
   * Which page to scan, by its absolute path, when the detector reads them
   * itself: a page left out joins no pair and takes no place of `limit`.
   */
  readonly keep?: (path: string) => boolean;
}

export function findMergeCandidates(
  vault: string,
  opts: FindMergeCandidatesOptions = {},
): ReadonlyArray<MergeCandidate> {
  const threshold = opts.threshold ?? JACCARD_MERGE_SUGGEST_THRESHOLD;
  const limit = opts.limit ?? MERGE_SUGGESTION_LIMIT;
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new RangeError(
      `findMergeCandidates: threshold must be a finite number in [0, 1]; got ${String(threshold)}`,
    );
  }
  if (!Number.isInteger(limit) || limit < 0) {
    throw new RangeError(
      `findMergeCandidates: limit must be a non-negative integer; got ${String(limit)}`,
    );
  }
  const prefs = opts.preferences ?? readPreferences(vault, opts.keep);
  const pointerOf = mergePointerLookup(prefs.map((p) => [p.id, p.merged_into ?? null] as const));

  const entries = [];
  for (const p of prefs) {
    if (
      p.status !== BRAIN_PREFERENCE_STATUS.confirmed &&
      p.status !== BRAIN_PREFERENCE_STATUS.quarantine
    ) {
      continue;
    }
    // A page a merge already resolved is not a merge candidate again
    // (GitHub #180). Same predicate `page-dedup` and the hygiene dedup
    // detector ask, so the three surfaces cannot drift into three
    // different opinions of what "already merged" means.
    if (isMergeResolved(p.id, pointerOf)) continue;
    entries.push({
      id: p.id,
      bucketKey: `${p.topic}\x00${p.scope ?? ""}`,
      tokens: tokenise(p.principle),
      source: p,
    });
  }

  const pairs = findSimilarPairs(entries, { threshold });

  const candidates: MergeCandidate[] = pairs.map((pair) => ({
    a: pair.a.id,
    b: pair.b.id,
    topic: pair.a.source.topic,
    scope: pair.a.source.scope ?? null,
    principle_a: pair.a.source.principle,
    principle_b: pair.b.source.principle,
    jaccard: Math.round(pair.jaccard * 100) / 100,
  }));

  candidates.sort((x, y) => {
    const diff = y.jaccard - x.jaccard;
    if (diff !== 0) return diff;
    const da = x.a.localeCompare(y.a);
    if (da !== 0) return da;
    return x.b.localeCompare(y.b);
  });

  return Object.freeze(candidates.slice(0, limit));
}

function readPreferences(vault: string, keep?: (path: string) => boolean): BrainPreference[] {
  const out: BrainPreference[] = [];
  for (const f of memoryFolderPages(vault, "preferences", { regularFilesOnly: true })) {
    if (!f.name.endsWith(".md") || !f.name.startsWith("pref-")) continue;
    if (keep !== undefined && !keep(f.path)) continue;
    try {
      out.push(parsePreferenceMeta(f.read()[0], f.path));
    } catch {
      // doctor reports corruption; the detector skips silently.
    }
  }
  return out;
}
