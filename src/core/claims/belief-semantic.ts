/**
 * Belief vector scorer and loader (Honest Embedding Spend): the read side
 * of `brain_context_pack` `semantic` mode.
 *
 * Belief notes (`Brain/preferences/`, `Brain/retired/`) are ordinary
 * indexed documents, so their chunks already carry vectors after any
 * embedding pass. This module reads those stored vectors directly and
 * scores them by exact cosine against one query vector. It runs no KNN:
 * a prefix-filtered `semanticTopK` asks sqlite-vec for the nearest chunks
 * of the WHOLE vault and drops the rest afterwards, which under-returns
 * beliefs in a large vault, while the belief set is small enough to score
 * outright.
 *
 * Two halves:
 *   - {@link scoreBeliefsByVector} is pure. A note's score is the maximum
 *     cosine over its usable chunk vectors (the frontmatter chunk and the
 *     body chunk both carry the principle, so a sum would double-count).
 *     A row recorded under another model or dimension is not comparable
 *     with the query and counts as unembedded, never as scored.
 *   - The loader half lives in `../search/belief-semantic-load.ts`. It
 *     opens the index, refuses a
 *     blocked capability tier and a missing sqlite-vec by name BEFORE it
 *     embeds anything, asks the query-embed gateway (`prepareQueryEmbed`)
 *     whether and with what text to embed, embeds that text exactly once
 *     with the `query` prefix kind, and discloses that one spend: the
 *     model, the price source, the query tokens actually sent (prefix
 *     included) and the cost (null when the price is unknown). A caller
 *     that is not local is refused an unpriced model's embed under a
 *     positive cost gate, before the call; a query cut to the model's
 *     input window adds a warning.
 *
 * No belief row under the model anywhere is refused here, before the
 * embed, with `BELIEF_VECTORS_MISSING`: none in reach can have one. Any
 * other shortfall is the pack's to judge, because whether the caller's
 * KEPT candidates have vectors is only known after its reach filter.
 */

import { BRAIN_PREFERENCES_REL, BRAIN_RETIRED_REL } from "../brain/path-constants.ts";

// The loader half (`loadBeliefSemanticRelevance`, with the spend report and
// its disclosure) opens the search index, the embedding provider and the
// query-embed gateway, so it lives with them in
// `../search/belief-semantic-load.ts` and scores through this module.

/** Vault-relative directory prefixes whose notes are scored as beliefs. */
export const BELIEF_SEMANTIC_PATH_PREFIXES: ReadonlyArray<string> = Object.freeze([
  `${BRAIN_PREFERENCES_REL}/`,
  `${BRAIN_RETIRED_REL}/`,
]);

/** The command that pays for the vectors the `semantic` mode reads. */
export const BELIEF_VECTORS_BACKFILL_COMMAND = `o2b search vector-backfill ${BELIEF_SEMANTIC_PATH_PREFIXES.map((prefix) => `--path ${prefix}`).join(" ")} --apply`;

/** One stored vector with the identity its `embeddings` row recorded. */
export interface StoredBeliefVector {
  readonly vector: Float32Array;
  readonly model: string;
  readonly dimension: number;
}

export interface BeliefVectorScoreInput {
  /** The model the query vector was produced by. */
  readonly model: string;
  readonly queryVector: ReadonlyArray<number> | Float32Array;
  /** Every belief note's stored vectors, keyed by vault-relative path. */
  readonly vectorsByPath: ReadonlyMap<string, ReadonlyArray<StoredBeliefVector>>;
}

export interface BeliefVectorScores {
  /** Maximum cosine per path, only for paths with a usable vector. */
  readonly relevanceByPath: ReadonlyMap<string, number>;
  /** Scored paths, highest relevance first, ties by path. */
  readonly order: ReadonlyArray<string>;
  /** Paths with no usable vector, sorted. */
  readonly unembedded: ReadonlyArray<string>;
  /** How many paths were scored. */
  readonly scored: number;
}

function cosine(a: ReadonlyArray<number> | Float32Array, b: Float32Array): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] as number;
    const y = b[i] as number;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function byPath(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Score belief notes by the best cosine of their usable stored vectors. */
export function scoreBeliefsByVector(input: BeliefVectorScoreInput): BeliefVectorScores {
  const dimension = input.queryVector.length;
  const relevanceByPath = new Map<string, number>();
  const unembedded: string[] = [];
  for (const [path, rows] of input.vectorsByPath) {
    let best: number | null = null;
    for (const row of rows) {
      if (row.model !== input.model) continue;
      if (row.dimension !== dimension || row.vector.length !== dimension) continue;
      const score = cosine(input.queryVector, row.vector);
      // A zero or non-finite row from an index written before the store
      // guard has no direction: unusable, never a NaN in the order.
      if (!Number.isFinite(score)) continue;
      if (best === null || score > best) best = score;
    }
    if (best === null) unembedded.push(path);
    else relevanceByPath.set(path, best);
  }
  const order = [...relevanceByPath.keys()].toSorted(
    (a, b) => relevanceByPath.get(b)! - relevanceByPath.get(a)! || byPath(a, b),
  );
  return {
    relevanceByPath,
    order: Object.freeze(order),
    unembedded: Object.freeze(unembedded.toSorted(byPath)),
    scored: relevanceByPath.size,
  };
}

export function isBeliefPath(path: string): boolean {
  return BELIEF_SEMANTIC_PATH_PREFIXES.some((prefix) => path.startsWith(prefix));
}
