/**
 * Chain-decay thresholds and predictions shared by the dream planning
 * stage and the injection governor. Pure constants and functions only; the
 * delivery module re-exports every name so its callers keep their path.
 */

/** Low-recall ceiling for a superseded ancestor. */
export const CHAIN_DECAY_LOW_RECALL_MAX_APPLIED = 0;

/** Accelerated stale-evidence window (days) for a low-recall superseded ancestor. */
export const CHAIN_DECAY_STALE_DAYS = 7;

/** Minimal shape the governor needs to reason about a chain position. */
export interface ChainCandidate {
  readonly supersededBy?: string | null;
}

/** True when a candidate carries a non-empty `superseded_by` pointer. */
export function isSuperseded(candidate: ChainCandidate): boolean {
  const value = candidate.supersededBy;
  return typeof value === "string" && value.trim() !== "";
}

export interface LowRecallSupersededInput {
  readonly supersededBy?: string | null;
  readonly appliedCount: number;
}

/**
 * True when a memory is BOTH a superseded ancestor AND low-recall - the
 * exact class the dream pass may retire on the accelerated window. A live
 * (non-superseded) memory or a well-used ancestor is never accelerated.
 */
export function isLowRecallSupersededAncestor(
  input: LowRecallSupersededInput,
  opts: { readonly maxApplied?: number } = {},
): boolean {
  const maxApplied = opts.maxApplied ?? CHAIN_DECAY_LOW_RECALL_MAX_APPLIED;
  return isSuperseded(input) && input.appliedCount <= maxApplied;
}

/**
 * Resolve the effective stale-evidence window for a preference. An
 * accelerated (low-recall superseded ancestor) memory uses the shorter of
 * {@link CHAIN_DECAY_STALE_DAYS} and the vault's normal window, so
 * acceleration can never make a memory retire SLOWER than today.
 */
export function effectiveStaleThresholdDays(accelerated: boolean, normalDays: number): number {
  return accelerated ? Math.min(CHAIN_DECAY_STALE_DAYS, normalDays) : normalDays;
}
