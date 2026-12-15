/**
 * Answer-quote and recall-adequacy verdict facts read by the context
 * receipts kernel (cut-remaining-cycles group 2). The vocabulary blocks
 * and the merge ladder are pure facts, so they live in this audit-owned
 * receipts unit; `answer-quotes/check.ts` and `recall-adequacy.ts`
 * import them downward and keep their exports.
 */

/** The closed vocabulary of per-span verdicts. */
export const ANSWER_QUOTE_VERDICT = Object.freeze({
  /** The span occurs in the evidence the turn had. */
  verified: "verified",
  /** The evidence was fully readable, and the span is not in it. */
  notInNote: "not-in-note",
  /** The evidence reached context only in part, and the span is not in the part. */
  sourceTruncated: "source-truncated",
  /** The note the span is cited against could not be read (or none resolved). */
  noteUnavailable: "note-unavailable",
  /** The evidence bytes are not valid UTF-8 text. */
  notText: "not-text",
  /**
   * Per-note presence only (reply-presence receipts, t_f8510c55): no
   * reply span was ever checked against this note - it was injected into
   * context and no quoted span of the answer was measured against it.
   * Never a span verdict: every span gets one of the five above, so a
   * consumer reading a per-span outcome never sees this member.
   */
  absent: "absent",
} as const);

/** Closed union over {@link ANSWER_QUOTE_VERDICT}. */
export type AnswerQuoteVerdict = (typeof ANSWER_QUOTE_VERDICT)[keyof typeof ANSWER_QUOTE_VERDICT];

/** Membership list, in verdict-table order. */
export const ANSWER_QUOTE_VERDICTS: ReadonlyArray<AnswerQuoteVerdict> = Object.freeze(
  Object.values(ANSWER_QUOTE_VERDICT),
);

/** Narrow a verdict read back off a payload or an annotation. */
export function isAnswerQuoteVerdict(value: unknown): value is AnswerQuoteVerdict {
  return (
    typeof value === "string" && (ANSWER_QUOTE_VERDICTS as ReadonlyArray<string>).includes(value)
  );
}

/**
 * Merge the per-candidate verdicts of one span checked against several
 * evidence bodies (the no-citation case: every note the running phases'
 * ledger says entered context). The ladder is pinned:
 *
 *   1. a hit anywhere verifies - the evidence the turn had supports the
 *      span, however the other candidates answered;
 *   2. no candidates at all is `note-unavailable` - nothing to check
 *      against is a finding, not an all-clear;
 *   3. otherwise degradation outranks a readable miss, and the partial
 *      evidence outranks the absent: `source-truncated`, then
 *      `not-text`, then `note-unavailable`;
 *   4. readable misses only are `not-in-note`.
 */
export function mergeAnswerQuoteVerdicts(
  verdicts: ReadonlyArray<AnswerQuoteVerdict>,
): AnswerQuoteVerdict {
  if (verdicts.includes(ANSWER_QUOTE_VERDICT.verified)) return ANSWER_QUOTE_VERDICT.verified;
  const partial = verdicts.filter((verdict) => verdict !== ANSWER_QUOTE_VERDICT.notInNote);
  if (partial.length === 0) {
    return verdicts.length === 0
      ? ANSWER_QUOTE_VERDICT.noteUnavailable
      : ANSWER_QUOTE_VERDICT.notInNote;
  }
  if (partial.includes(ANSWER_QUOTE_VERDICT.sourceTruncated)) {
    return ANSWER_QUOTE_VERDICT.sourceTruncated;
  }
  if (partial.includes(ANSWER_QUOTE_VERDICT.notText)) return ANSWER_QUOTE_VERDICT.notText;
  return ANSWER_QUOTE_VERDICT.noteUnavailable;
}

export const RECALL_ADEQUACY_LEVELS = ["sufficient", "weak", "insufficient"] as const;
export type RecallAdequacyLevel = (typeof RECALL_ADEQUACY_LEVELS)[number];

/**
 * Whether a value is one of the declared adequacy levels - the guard a
 * persisted verdict must clear before it is trusted, mirroring the sibling
 * `isRecallTelemetryMode`.
 */
export function isRecallAdequacyLevel(value: unknown): value is RecallAdequacyLevel {
  return RECALL_ADEQUACY_LEVELS.includes(value as RecallAdequacyLevel);
}

export const RECALL_ADEQUACY_ACTIONS = ["proceed", "re_recall", "abstain"] as const;
export type RecallAdequacyAction = (typeof RECALL_ADEQUACY_ACTIONS)[number];

export interface RecallAdequacyVerdict {
  readonly level: RecallAdequacyLevel;
  readonly action: RecallAdequacyAction;
  /** True when the result should be flagged for review / surfaced to an operator. */
  readonly escalate: boolean;
  readonly resultCount: number;
  /**
   * Highest usable score, or 0 when there are no usable results.
   * Descriptive: it reports where the top row sat in its own pool and
   * decides nothing.
   */
  readonly topScore: number;
  /** Mean of usable scores, or 0 when there are no usable results. */
  readonly meanScore: number;
  /** The quantity the level was decided by; see {@link RecallAdequacyInput}. */
  readonly matchQuality: number;
  readonly reason: string;
}
