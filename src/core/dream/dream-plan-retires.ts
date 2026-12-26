/**
 * The dream pass's time-based retire decision.
 *
 * One reason to change: when a preference has outlived its usefulness.
 * Two clocks drive it — an unconfirmed pref that ran past
 * `unconfirmed_until`, and a confirmed/quarantine pref whose last evidence
 * and confirmation are both older than the stale window. A pinned pref never
 * actually retires; it records a `retain-pinned` decision instead.
 *
 * Reads the post-refresh shape where one exists, so a pref promoted in
 * THIS run is judged on the counters this run is about to write, not the
 * stale ones on disk.
 *
 * Pure: no I/O. It mutates the plan it is handed, and prunes any refresh
 * update made pointless by a retire.
 */

import { effectiveStaleThresholdDays, isLowRecallSupersededAncestor } from "./decay.ts";
import { preferenceSlug, type PlanState, type ScanResult } from "./dream-plan.ts";
import type { RefreshResult } from "./dream-refresh.ts";
import { isPinned } from "./pin.ts";
import { renderPrefLink } from "../brain/wikilink.ts";
import {
  BRAIN_PREFERENCE_STATUS,
  BRAIN_RETIRED_REASON,
  type BrainConfig,
  type BrainPreference,
  type BrainRetiredReason,
} from "../brain/types.ts";

const DAY_MS = 24 * 3600 * 1000;

export function planAutoRetires(
  scan: ScanResult,
  cfg: BrainConfig,
  now: Date,
  plan: PlanState,
  refresh: RefreshResult,
): void {
  for (const rec of scan.preferences) {
    const slug = preferenceSlug(rec.pref.id);
    // Already planned to retire (rebutted)? Skip.
    if (plan.retires.some((r) => r.slug === slug)) continue;

    // Use the refreshed shape if available — a pref promoted to confirmed
    // in THIS run should be eligible for stale retire only if its
    // (yet-to-be-refreshed) last_evidence_at is actually old.
    const due = autoRetirement(
      refresh.updated.get(slug) ?? rec.pref,
      rec.supersededBy,
      cfg,
      now.getTime(),
    );
    if (due !== null) recordRetire(plan, refresh, rec.pref, slug, due.reason, due.chainDecay);
  }
}

/** What the clock reads of a rule. */
export type AgingRule = Pick<
  BrainPreference,
  "status" | "unconfirmed_until" | "confirmed_at" | "last_evidence_at" | "applied_count"
>;

/** Why the pass retires `rule` at `nowMs` for its age, or `null` when it keeps it. */
export function autoRetirement(
  rule: AgingRule,
  supersededBy: string | null,
  cfg: BrainConfig,
  nowMs: number,
): { readonly reason: BrainRetiredReason; readonly chainDecay: boolean } | null {
  if (rule.status === BRAIN_PREFERENCE_STATUS.unconfirmed) {
    const deadline = Date.parse(rule.unconfirmed_until);
    return Number.isFinite(deadline) && nowMs > deadline
      ? { reason: BRAIN_RETIRED_REASON.expiredUnconfirmed, chainDecay: false }
      : null;
  }

  // Confirmed/quarantine → stale-no-evidence check. Quarantine
  // is "still active" (design summary §20) so the time-based decay
  // applies to it identically — a pref sitting idle with no
  // evidence eventually retires whether confidence was healthy or
  // probationary at the time the clock ran out.
  if (
    rule.status !== BRAIN_PREFERENCE_STATUS.confirmed &&
    rule.status !== BRAIN_PREFERENCE_STATUS.quarantine
  ) {
    return null;
  }

  // Belief lifecycle suite (A4): a low-recall superseded ancestor
  // decays on the accelerated window so it leaves the working set
  // faster than a live memory. Non-superseded / well-used prefs keep
  // the normal window, so a vault with no chains is byte-identical.
  const chainDecay = isLowRecallSupersededAncestor({
    supersededBy,
    appliedCount: rule.applied_count,
  });
  const staleDays = effectiveStaleThresholdDays(chainDecay, cfg.retire.stale_evidence_days);

  const since = windowStart(rule);
  return since && daysBetween(Date.parse(since), nowMs) > staleDays
    ? { reason: BRAIN_RETIRED_REASON.staleNoEvidence, chainDecay }
    : null;
}

/**
 * When the stale window of a rule starts: the later of its last use and its
 * confirmation, so a rule confirmed again has the whole window before it. An
 * empty string counts as absent, same as a missing field.
 */
function windowStart(rule: AgingRule): string | null {
  const { last_evidence_at: used, confirmed_at: confirmed } = rule;
  if (!used) return confirmed;
  return confirmed && Date.parse(confirmed) > Date.parse(used) ? confirmed : used;
}

/**
 * Record the decision for one due preference. A pinned pref yields a
 * `retain-pinned` entry and stays put; anything else retires and drops its
 * pending refresh update — there is no point writing a file immediately
 * before moving it to `retired/`.
 */
function recordRetire(
  plan: PlanState,
  refresh: RefreshResult,
  pref: BrainPreference,
  slug: string,
  reason: BrainRetiredReason,
  chainDecay: boolean,
): void {
  if (isPinned(pref)) {
    plan.retainPinned.push({
      slug,
      preference: renderPrefLink({
        id: pref.id,
        principle: pref.principle,
      }),
      reason,
    });
    return;
  }
  plan.retires.push({
    slug,
    principle: pref.principle,
    reason,
    ...(chainDecay ? { chainDecay: true } : {}),
  });
  refresh.updated.delete(slug);
}

function daysBetween(thenMs: number, nowMs: number): number {
  if (!Number.isFinite(thenMs)) return 0;
  return (nowMs - thenMs) / DAY_MS;
}
