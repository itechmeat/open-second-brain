/**
 * The defaults of the `health` block of the brain settings, with the type
 * they fill, which the brain types re-export, and the thresholds the
 * `storage` block defaults to. The policy block parsers, the tension
 * detector of claims and the storage forecast read them from here.
 */

/**
 * Concrete (fully-resolved) health config. Returned by
 * `resolveHealth(cfg)` so consumers do not branch on optionals.
 */
export interface ResolvedBrainHealthConfig {
  readonly contradiction_jaccard: number;
  readonly concept_gap_min_frequency: number;
  readonly stale_claim_max_age_days: number;
  readonly remediation_step_cap: number;
  readonly materialize_max_age_days: number;
  /** Acknowledge-before watermark, or `null` when the feature is off. */
  readonly silence_before: string | null;
}

/**
 * Default `health:` block (v0.14.0). Drives the semantic-health
 * detectors and the remediation step cap. Absent block falls back here
 * via `resolveHealth`:
 *
 *   - `contradiction_jaccard: 0.5` - two confirmed preferences must
 *     share at least half their principle tokens (and carry opposite
 *     signs) to count as a contradiction.
 *   - `concept_gap_min_frequency: 3` - an entity must recur across 3
 *     distinct corpus entries before an uncovered-concept gap fires.
 *   - `stale_claim_max_age_days: 180` - 6 months without fresh
 *     evidence before a confirmed preference is flagged stale.
 *   - `remediation_step_cap: 20` - a single `doctor --remediate` run
 *     applies at most 20 auto-safe repairs.
 *   - `materialize_max_age_days: 30` - a derived artifact stops being
 *     fresh a month after it was written even if no input moved. Chosen
 *     short enough that the "fresh forever" defect it closes cannot
 *     outlive a release cycle - the algorithm that produced the artifact
 *     changes between releases, and the mtime comparison cannot see
 *     that - and long enough that `--if-stale` is still a useful
 *     fast-path in a vault being worked in daily. Deliberately NOT the
 *     180 of `stale_claim_max_age_days`, which would leave half a year
 *     of the same defect.
 */
export const BRAIN_HEALTH_DEFAULTS: ResolvedBrainHealthConfig = Object.freeze({
  contradiction_jaccard: 0.5,
  concept_gap_min_frequency: 3,
  stale_claim_max_age_days: 180,
  remediation_step_cap: 20,
  materialize_max_age_days: 30,
  silence_before: null,
}) as ResolvedBrainHealthConfig;

/** Percent of the storage cap at which the forecast warns. */
export const STORAGE_WARN_PERCENT_DEFAULT = 80;
/** Percent of the storage cap at which the forecast is critical. */
export const STORAGE_CRITICAL_PERCENT_DEFAULT = 95;
/** Projected days until the cap at which the forecast warns. */
export const STORAGE_WARN_DAYS_DEFAULT = 30;
/** Projected days until the cap at which the forecast is critical. */
export const STORAGE_CRITICAL_DAYS_DEFAULT = 7;
