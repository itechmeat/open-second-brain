/**
 * The verdict vocabulary of the retrieval rank-adjustment sink
 * (`src/core/search/rank-adjust.ts`): what an adjuster returns per
 * candidate and how the sink records a candidate it removed. The sink
 * and its adjuster contract stay in the search module, which re-exports
 * these by name; the trust gate, an adjuster, builds its verdicts here.
 */

/** A per-candidate verdict returned by a {@link RankAdjuster}. */
export type RankAdjustVerdict =
  | { readonly kind: "keep" }
  | { readonly kind: "multiply"; readonly factor: number; readonly reason: string }
  | { readonly kind: "exclude"; readonly reason: string };

/** Keep the candidate unchanged. */
export function keepVerdict(): RankAdjustVerdict {
  return KEEP;
}
const KEEP: RankAdjustVerdict = Object.freeze({ kind: "keep" });

/** Scale the candidate's score by `factor`, tagging it with `reason`. */
export function multiplyVerdict(factor: number, reason: string): RankAdjustVerdict {
  return Object.freeze({ kind: "multiply", factor, reason });
}

/** Drop the candidate from the pool, recording `reason`. */
export function excludeVerdict(reason: string): RankAdjustVerdict {
  return Object.freeze({ kind: "exclude", reason });
}

/** A candidate the sink removed, with the namespaced reasons why. */
export interface RankAdjustExclusion {
  readonly documentId: number;
  readonly chunkId: number;
  readonly path: string;
  readonly reasons: ReadonlyArray<string>;
}
