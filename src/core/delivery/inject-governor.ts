/**
 * Injection governor (Belief lifecycle suite, A4, t_d9365884).
 *
 * The single helper that owns supersedes-chain consumer policy at the
 * injection choke point: it prefers chain tips over their superseded
 * ancestors so a chain of replacements injects only the current belief,
 * and it names the deterministic thresholds the dream pass uses to retire
 * low-recall superseded ancestors faster than live memories.
 *
 * Introduced here by the chain-policy unit; the rated-decision recall
 * governor (B5) lives in `decisions/recall-governor.ts` and this path keeps
 * its exports by name.
 *
 * Pure and language-agnostic: every chain/decay decision is structural
 * (`superseded_by` presence, an integer recall count), never lexical.
 */

// ----- Decay thresholds -----------------------------------------------------

import type { ChainCandidate, LowRecallSupersededInput } from "../dream/index.ts";
import {
  CHAIN_DECAY_LOW_RECALL_MAX_APPLIED,
  CHAIN_DECAY_STALE_DAYS,
  effectiveStaleThresholdDays,
  isLowRecallSupersededAncestor,
  isSuperseded,
} from "../dream/decay.ts";

export {
  CHAIN_DECAY_LOW_RECALL_MAX_APPLIED,
  CHAIN_DECAY_STALE_DAYS,
  effectiveStaleThresholdDays,
  isLowRecallSupersededAncestor,
  isSuperseded,
  type ChainCandidate,
  type LowRecallSupersededInput,
};

export interface PreferChainTipsOptions {
  /**
   * Keep the whole chain instead of collapsing to tips. This is the
   * explicit historical flag - history is opt-in, never inferred from
   * the query text.
   */
  readonly historical?: boolean;
}

export interface PreferChainTipsResult<T> {
  /** Candidates to inject: chain tips plus every non-chain memory. */
  readonly kept: T[];
  /** Superseded ancestors dropped in favour of their tips. */
  readonly dropped: T[];
}

/**
 * Prefer chain tips: drop any candidate that has been superseded so a
 * chain injects only its live tip. A memory with no `superseded_by`
 * pointer (the overwhelming common case) is always kept, so a vault with
 * no supersession chains passes through byte-identically. The historical
 * flag keeps the whole chain.
 */
export function preferChainTips<T extends ChainCandidate>(
  candidates: ReadonlyArray<T>,
  opts: PreferChainTipsOptions = {},
): PreferChainTipsResult<T> {
  if (opts.historical) return { kept: [...candidates], dropped: [] };
  const kept: T[] = [];
  const dropped: T[] = [];
  for (const candidate of candidates) {
    if (isSuperseded(candidate)) dropped.push(candidate);
    else kept.push(candidate);
  }
  return { kept, dropped };
}

export {
  DECISION_RECALL_MIN_OVERLAP,
  EMPTY_DECISION_RECALL_STATE,
  governDecisionRecall,
  matchRatedDecisions,
} from "../commitments/decisions/recall-governor.ts";
export type {
  DecisionRecallConfig,
  DecisionRecallState,
  GovernDecisionRecallInput,
  GovernDecisionRecallResult,
  RatedDecisionCandidate,
  RatedDecisionMatch,
} from "../commitments/decisions/recall-governor.ts";
