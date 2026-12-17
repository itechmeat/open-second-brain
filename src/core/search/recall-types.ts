/**
 * Shared recall-decision shapes and constants (OpenSpec change
 * `cut-remaining-cycles`): the types and cap every search and delivery
 * file may read downward, kept below both.
 */

import type { RecallInjectFault } from "../decision-model/reports/recall-inject.ts";
import type { RecallSource } from "../brain/portability/recall-sources.ts";
import type { RecallSliceSpec } from "../brain/types.ts";
import type { RetrievalDegradationCode } from "./retrieval-trail.ts";
import type { SurfacingGateReason } from "./surfacing-gate.ts";

/** Hard cap on notes carried in a single brief. */
export const RECALL_INJECT_MAX_NOTES = 4;

/** One relevance-matched note, narrowed to exactly what the brief needs. */
export interface RecallCandidate {
  readonly path: string;
  readonly title: string | null;
  /** Normalized recall score in [0,1]. */
  readonly score: number;
  readonly searchType: string;
  readonly startLine: number;
  readonly endLine: number;
  /** Cross-vault origin label (a {@link RecallSource} alias), when present. */
  readonly origin?: RecallSource["alias"];
  /**
   * The matched chunk's text. Never rendered into the brief; read only by
   * the optional decision-model filter, which sends it (after the privacy
   * rules) when the `recall_inject` use is not `off`.
   */
  readonly content?: string;
}

/** A retriever's returned candidates plus the ranked pool they came from. */
export interface RecallResultSet {
  readonly candidates: ReadonlyArray<RecallCandidate>;
  readonly total: number;
  /**
   * Absolute match quality of this retrieval in `[0,1]`: the share of the
   * query's IDF mass the candidates cover
   * (`SearchOutcome.idfWeightedCoverage`). Required, so a retriever cannot
   * leave the floor with nothing to read and no consumer can fall back to
   * a rank position.
   *
   * `null` when the retrieval had no IDF mass to weigh - the prompt
   * carried no word characters, or the corpus is empty. Nullable rather
   * than optional for the same reason: an absent field would be a
   * retriever that forgot to report, and this is a retriever reporting
   * that there is nothing to report.
   */
  readonly idfWeightedCoverage: number | null;
  /**
   * Why the retrieval narrowed, as the search trail's codes. Absent or
   * empty when nothing did. A hook resolves to remote reach, so a gated
   * query embed (`semantic-cost-unpriced`) lands here instead of being
   * dropped with the rest of the trail.
   */
  readonly degraded?: ReadonlyArray<RetrievalDegradationCode>;
}

/** Relevance retriever: maps a query to a candidate set. */
export type RecallRetriever = (query: string) => Promise<RecallResultSet>;

/** What one operator-declared slice narrows the default retrieval to. */
export interface RecallRetrieverFilter {
  readonly limit?: number;
  /** Vault-relative path prefix. */
  readonly pathPrefix?: string;
  /** Frontmatter `type` values; empty means no class filter. */
  readonly types?: ReadonlyArray<string>;
}

/** What one slice did in a sliced decision; names and counts only. */
export interface RecallSliceOutcome {
  readonly name: string;
  /**
   * `inject` means the slice's material cleared its floor and was not
   * already shown; `notes` can still be 0 when the global caps left it no
   * room. Any other value is the reason the slice was omitted.
   */
  readonly outcome: "inject" | RecallAbstainReason;
  readonly notes: number;
}

export interface RecallInjectOptions {
  readonly maxNotes?: number;
  readonly maxChars?: number;
  readonly timeBudgetMs?: number;
  readonly confidenceFloor?: number;
  /**
   * The optional decision-model filter (issue #213, Part 9). Absent (the
   * default, and whenever the `recall_inject` use is `off`) leaves every
   * decision exactly as it was. Consulted only on an `inject` decision,
   * inside what is left of {@link timeBudgetMs}.
   */
  readonly decisionFilter?: RecallInjectFilter;
  /**
   * The longest the decision filter may still wait, read when it is
   * consulted: the hook passes what is left of half its process ceiling
   * (`decisionWaitMs`), so a hung provider gives way while the brief can
   * still be emitted. The filter waits the smaller of this and what is
   * left of {@link timeBudgetMs}; absent, only the time budget bounds it.
   */
  readonly decisionWaitLeftMs?: () => number;
  /**
   * Notes this session was already shown, as {@link recallInjectNoteKey} values
   * (origin, path and line span). Absent or empty filters nothing. Applied
   * after the floor check, so the set never moves a floor verdict.
   */
  readonly alreadyInjected?: ReadonlySet<string>;
  /**
   * Vault-relative paths the SessionStart digest actually emitted. Matched
   * on the path alone, any span, because the digest delivers whole notes,
   * and only for candidates from the active vault, the one the digest reads.
   */
  readonly activeDigestPaths?: ReadonlySet<string>;
  /**
   * Operator-declared slices, in declared order. Used only together with
   * {@link sliceRetriever}; absent or empty takes the single implicit
   * relevance slice through the `retriever` argument, byte for byte.
   */
  readonly slices?: ReadonlyArray<RecallSliceSpec>;
  /** Builds the retriever for one slice, asked for at most `limit` notes. */
  readonly sliceRetriever?: (slice: RecallSliceSpec, limit: number) => RecallRetriever;
  /** Clock for the time budget (tests). */
  readonly now?: () => number;
}

/** The two modes in which the decision-model filter runs at all. */
export type RecallInjectFilterMode = "shadow" | "enforce";

/** What the filter is asked: the prompt and the notes the brief carries. */
export interface RecallInjectFilterInput {
  readonly query: string;
  /** The notes actually rendered into today's brief, in brief order. */
  readonly notes: ReadonlyArray<RecallCandidate>;
  /**
   * What is left of the retrieval time budget. The filter spends at most
   * `min(decision_model_hook_budget_ms, remainingMs)`; the core also cuts
   * it off at `remainingMs`, so the total budget never grows.
   */
  readonly remainingMs: number;
}

/** The filter's answer for one brief; never a thrown error. */
export type RecallInjectFilterVerdict =
  /** Not active after all (e.g. no provider): no request, no field. */
  | { readonly status: "off" }
  /** Nothing could be sent (every note private or unresolvable). */
  | { readonly status: "not_sent"; readonly mode: RecallInjectFilterMode }
  | {
      readonly status: "ok";
      readonly mode: RecallInjectFilterMode;
      readonly latencyMs: number;
      /** `helps_<k>` per note in brief order; null when not sent or invalid. */
      readonly helps: ReadonlyArray<number | null>;
      /** Whether each note was sent at all. */
      readonly sent: ReadonlyArray<boolean>;
      /** `inject_any`; null when invalid. */
      readonly injectAny: number | null;
    }
  | {
      readonly status: "degraded";
      readonly mode: RecallInjectFilterMode;
      /** A decision-model degrade reason (closed set), for the local audit only. */
      readonly reason: string;
      readonly latencyMs: number;
    };

export interface RecallInjectFilter {
  readonly mode: RecallInjectFilterMode;
  run(input: RecallInjectFilterInput): Promise<RecallInjectFilterVerdict>;
}

/**
 * What the decision-model filter did to one decision. Numbers and closed
 * classifications only; never prompt or note text.
 */
export interface RecallInjectDecisionModelInfo {
  readonly mode: RecallInjectFilterMode;
  /** `ok` (an answer arrived), `not_sent`, or `degraded`. */
  readonly outcome: "ok" | "not_sent" | "degraded";
  /** The degrade reason; carried to the local audit line only. */
  readonly degradeReason?: string;
  /** Time the filter added to this prompt, in milliseconds. */
  readonly latencyMs: number;
  /** Notes removed from the brief (in shadow: notes enforce would remove). */
  readonly notesDropped: number;
  /** Whether the brief was withheld (in shadow: whether enforce would withhold it). */
  readonly abstained: boolean;
  /** Estimated brief tokens before and after enforcement; enforce only, when it changed. */
  readonly tokensBefore?: number;
  readonly tokensAfter?: number;
  /** Brief characters removed in enforce; 0 otherwise. */
  readonly charsRemoved: number;
}

/**
 * Why the hook injected nothing.
 *
 * `unmeasurable_quality` is the fourth member and the one that is not a
 * judgement about the material: the floor reads a match quality, and for
 * a prompt with no IDF mass to weigh there is no quality to compare. The
 * hook abstains, because injecting on a measurement that did not happen
 * is the false fire the floor exists to prevent - but the reason says
 * which of the two it was, since the repairs differ (a weak match is a
 * corpus problem, an unmeasurable one is a prompt or an empty index).
 */
export type RecallAbstainReason =
  | "empty_prompt"
  | "no_matches"
  | "below_floor"
  | "unmeasurable_quality"
  /**
   * The optional decision-model filter, in enforce, judged that no note
   * would help (issue #213, Part 9). Only ever follows what would have
   * been an `inject`.
   */
  | "decision_model_abstain"
  /**
   * Every candidate that cleared the floor was already shown in this
   * session, by an earlier brief or by the SessionStart digest.
   */
  | "all_already_injected"
  /** Slices were declared and none of them placed a note in the brief. */
  | "all_slices_abstained"
  /**
   * The structural gate (`evaluateSurfacingGate`) refused before any
   * retrieval ran - the prompt is a verbatim repeat of its predecessor, a
   * slash command, a shell command, or empty, and the gate's own reason
   * rides `structuralReason`. `decideRecallInject` itself never returns
   * this: in production the transports run the gate AHEAD of this core,
   * and a caller that reproduces that composition (the bench's
   * proactive-recall arm) persists the refusal as this member, so an
   * abstention always names the layer that refused it.
   */
  | "structural";

export type RecallInjectDecision =
  | {
      readonly kind: "inject";
      readonly brief: string;
      readonly noteCount: number;
      readonly topScore: number;
      /**
       * The quantity the floor was compared against; see the floor's
       * docblock. Null on an inject admitted without a comparable
       * measurement (an explicit request or an unmeasurable report):
       * the graded admission carried it as a null key.
       */
      readonly matchQuality: number | null;
      /**
       * Exactly the notes rendered into {@link brief}, in brief order:
       * after the char-budget fit and after the decision-model filter. The
       * hook records these, so a note that was cut is never suppressed
       * without having been shown.
       */
      readonly injectedNotes: ReadonlyArray<RecallInjectedNote>;
      /** Per-slice outcomes, in declared order; present only when slices ran. */
      readonly slices?: ReadonlyArray<RecallSliceOutcome>;
      /** Present only when the decision-model filter ran (use not `off`). */
      readonly decisionModel?: RecallInjectDecisionModelInfo;
      /** See {@link RecallResultSet.degraded}; present only when non-empty. */
      readonly retrievalDegraded?: ReadonlyArray<RetrievalDegradationCode>;
    }
  | {
      readonly kind: "abstain";
      readonly reason: RecallAbstainReason;
      /**
       * Present only on a `structural` abstain: the gate's own closed
       * reason (`duplicate`, `slash_command`, `shell_command`, `empty`),
       * carried beside the carrier member so the abstention says both
       * which layer refused and why.
       */
      readonly structuralReason?: SurfacingGateReason;
      readonly topScore: number;
      /**
       * The quantity the floor was compared against; see the floor's
       * docblock. `null` on the abstains where there was no comparison to
       * make - `unmeasurable_quality` always, and the earlier
       * short-circuits when the retrieval could not weigh the prompt.
       */
      readonly matchQuality: number | null;
      /** Per-slice outcomes, in declared order; present only when slices ran. */
      readonly slices?: ReadonlyArray<RecallSliceOutcome>;
      /** Present only on a `decision_model_abstain`. */
      readonly decisionModel?: RecallInjectDecisionModelInfo;
      /** See {@link RecallResultSet.degraded}; present only when non-empty. */
      readonly retrievalDegraded?: ReadonlyArray<RetrievalDegradationCode>;
    }
  | {
      readonly kind: "error";
      readonly fault: RecallInjectFault;
      /**
       * The originating message, for the LOCAL audit file only. Named
       * `detail` rather than `reason` so the split is structural: a
       * consumer reaching for a classification cannot reach this by
       * accident, which is how the raw message got onto a synced payload
       * in the first place.
       */
      readonly detail?: string;
      /**
       * See {@link RecallResultSet.degraded}; present only when non-empty.
       * A slice that answered before another failed still reports here.
       */
      readonly retrievalDegraded?: ReadonlyArray<RetrievalDegradationCode>;
    };

/** The identity of one rendered brief bullet. */
export interface RecallInjectedNote {
  readonly path: string;
  readonly origin?: string;
  readonly startLine: number;
  readonly endLine: number;
}
