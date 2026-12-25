/**
 * Deterministic preference-confidence computation for the dream pass.
 *
 * Extracted from dream.ts: the Wilson-bound derivation and band
 * mapping are pure functions of the evidence counters and config, so
 * they live apart from the orchestration that consumes them.
 */

import {
  BRAIN_APPLY_RESULT,
  BRAIN_CONFIDENCE,
  type BrainConfidence,
  type BrainConfig,
  type BrainPreference,
  OUTCOME_REGRESSION_MIN_FAILURES,
  OUTCOME_REGRESSION_PENALTY,
} from "../brain/types.ts";

/**
 * Confidence computation. Returns both the numeric value and the
 * categorical band derived from it.
 *
 * `value = wilson_low(applied, n) * freshness`:
 *
 *   - `wilson_low(applied, n)` where `n = applied + violated` -
 *     a conservative 95% lower bound on the application rate.
 *     `n == 0` yields `0`.
 *   - `freshness` linearly decays from `1.0` at age 0 to `0.0` at
 *     `retire.stale_evidence_days`. `null` last_evidence_at → `0`.
 *
 * Band thresholds (`confidence.medium_min`, `confidence.high_min`)
 * are applied to `value` directly. The numeric value is what the
 * digest's drop tracker compares across runs.
 */
export interface ConfidenceComputeResult {
  readonly value: number;
  readonly band: BrainConfidence;
}

export const BAND_RANK: Readonly<Record<BrainConfidence, number>> = Object.freeze({
  low: 0,
  medium: 1,
  high: 2,
});

export function computeConfidence(
  applied: number,
  violated: number,
  lastEvidenceAt: string | null,
  cfg: BrainConfig,
  now: Date,
): ConfidenceComputeResult {
  const n = applied + violated;
  let wilsonLow = 0;
  if (n > 0) {
    const z = 1.96;
    const z2 = z * z;
    const pHat = applied / n;
    const denom = 1 + z2 / n;
    const centre = (pHat + z2 / (2 * n)) / denom;
    const margin = (z * Math.sqrt((pHat * (1 - pHat)) / n + z2 / (4 * n * n))) / denom;
    wilsonLow = Math.max(0, centre - margin);
  }
  let freshness = 0;
  if (lastEvidenceAt) {
    const ageMs = now.getTime() - Date.parse(lastEvidenceAt);
    if (Number.isFinite(ageMs)) {
      const limitMs = cfg.retire.stale_evidence_days * 24 * 3600 * 1000;
      if (limitMs > 0) {
        freshness = Math.max(0, Math.min(1, 1 - ageMs / limitMs));
      }
    }
  }
  const rawValue = wilsonLow * freshness;
  const value = Math.round(rawValue * 10000) / 10000;

  let band: BrainConfidence;
  if (value >= cfg.confidence.high_min) {
    band = BRAIN_CONFIDENCE.high;
  } else if (value >= cfg.confidence.medium_min) {
    band = BRAIN_CONFIDENCE.medium;
  } else {
    band = BRAIN_CONFIDENCE.low;
  }
  return Object.freeze({ value, band });
}

/** Re-derive the confidence band for an externally adjusted value. */
export function rebandConfidence(value: number, cfg: BrainConfig): ConfidenceComputeResult {
  let band: BrainConfidence;
  if (value >= cfg.confidence.high_min) {
    band = BRAIN_CONFIDENCE.high;
  } else if (value >= cfg.confidence.medium_min) {
    band = BRAIN_CONFIDENCE.medium;
  } else {
    band = BRAIN_CONFIDENCE.low;
  }
  return Object.freeze({ value, band });
}

/** What a rule's record states about its evidence. */
export interface EvidenceFigures {
  readonly applied_count: number;
  readonly violated_count: number;
  readonly last_evidence_at: string | null;
  readonly confidence: BrainConfidence;
  readonly confidence_value: number | null;
}

/** The rule as its reader may see it: its figures without the uses withheld from that reader. */
export type RuleShown = (rule: BrainPreference) => BrainPreference;

/** One logged use of a rule, and whether the reader may see it. */
export interface EvidenceRow {
  readonly timestamp: string;
  readonly result: unknown;
  readonly outcome: unknown;
  readonly shown: boolean;
}

const DAY_MS = 24 * 3600 * 1000;

const timeOf = ({ timestamp }: EvidenceRow): number => Date.parse(timestamp);

/** The counts of applied and violated uses. */
interface Uses {
  readonly applied: number;
  readonly violated: number;
}

/** `uses` without those of `rows`. */
function without({ applied, violated }: Uses, rows: ReadonlyArray<EvidenceRow>): Uses {
  const of = (result: string): number => rows.filter((row) => row.result === result).length;
  return {
    applied: Math.max(0, applied - of(BRAIN_APPLY_RESULT.applied)),
    violated: Math.max(0, violated - of(BRAIN_APPLY_RESULT.violated)),
  };
}

/** The factor the outcomes of `rows` put on the confidence (`dream-refresh.ts`). */
function outcomeFactor(rows: ReadonlyArray<EvidenceRow>): number {
  const applied = rows.filter((row) => row.result === BRAIN_APPLY_RESULT.applied);
  const failures = applied.filter((row) => row.outcome === "failure").length;
  const successes = applied.filter((row) => row.outcome === "success").length;
  return failures >= OUTCOME_REGRESSION_MIN_FAILURES && failures > successes
    ? OUTCOME_REGRESSION_PENALTY
    : 1;
}

/**
 * The figures of a rule as if the uses the reader may not see had never been
 * logged. A record counts the uses up to its last one, so a later use is in no
 * figure yet; with `liveCounts` (the brain store) the two counts are of every
 * use. What is not among `rows` stays counted. The confidence is worked out
 * anew for the moment the stored one was, which its own value tells.
 */
export function evidenceShown(
  stored: EvidenceFigures,
  rows: ReadonlyArray<EvidenceRow>,
  cfg: BrainConfig,
  liveCounts: boolean,
): EvidenceFigures {
  const lastMs = stored.last_evidence_at === null ? -Infinity : Date.parse(stored.last_evidence_at);
  const judged = rows.filter((row) => timeOf(row) <= lastMs);
  const isHidden = (row: EvidenceRow): boolean => !row.shown;
  const uncounted = (liveCounts ? rows : judged).filter(isHidden);
  if (uncounted.length === 0) return stored;
  const uses: Uses = { applied: stored.applied_count, violated: stored.violated_count };
  const left = without(uses, uncounted);
  const counts = { applied_count: left.applied, violated_count: left.violated };
  if (!judged.some(isHidden)) return { ...stored, ...counts };

  const shown = judged.filter((row) => row.shown);
  // The last use may be one of a rule merged into this one, which is not among `rows`.
  const last = judged.some((row) => timeOf(row) === lastMs)
    ? (shown.toSorted((a, b) => timeOf(a) - timeOf(b)).at(-1)?.timestamp ?? null)
    : stored.last_evidence_at;
  if (stored.confidence_value === null) return { ...stored, ...counts, last_evidence_at: last };
  // A rule nobody used has no value yet.
  if (last === null) {
    const { band } = rebandConfidence(0, cfg);
    return { ...counts, last_evidence_at: null, confidence: band, confidence_value: null };
  }

  // The uses the stored confidence was worked out from, and those left of them.
  const then = liveCounts
    ? without(
        uses,
        rows.filter((row) => timeOf(row) > lastMs),
      )
    : uses;
  const readable = without(then, judged.filter(isHidden));
  const valueAt = ({ applied, violated }: Uses, lastAt: string | null, nowMs: number): number =>
    computeConfidence(applied, violated, lastAt, cfg, new Date(nowMs)).value;
  const fresh = valueAt(then, stored.last_evidence_at, lastMs) * outcomeFactor(judged);
  const share = fresh === 0 ? 0 : Math.min(1, stored.confidence_value / fresh);
  const passMs = lastMs + (1 - share) * cfg.retire.stale_evidence_days * DAY_MS;
  const { value, band } = rebandConfidence(
    Math.round(valueAt(readable, last, passMs) * outcomeFactor(shown) * 10_000) / 10_000,
    cfg,
  );
  return { ...counts, last_evidence_at: last, confidence: band, confidence_value: value };
}
