/**
 * Conflicts detector (continuity-hygiene-freshness suite; kanban
 * t_db375a60, detection side).
 *
 * Deterministic wrapper over the truth layer's temporal-structural
 * conflict rule (`computeTruthStateWithConflicts`): two independent
 * values for one `entity#aspect` slot inside the conflict window are
 * CONTESTED. Detection here is always deterministic; resolution
 * (supersede / merge / flag) happens later through the external
 * resolver bridge or stays `review` for the operator.
 *
 * A finding quotes the contested values with their sources, so a claim
 * whose source the caller may not see is left out before the fold, as
 * `brain_truth` leaves it out.
 */

import { hygieneFindingId } from "./id.ts";
import type { HygieneScanPort } from "../../ports.ts";
import type { HygieneDetectorContext, HygieneFinding } from "../types.ts";

export function detectConflicts(
  vault: string,
  operations: Pick<HygieneScanPort, "computeTruthStateWithConflicts" | "readClaimEvents">,
  sourceVisible: HygieneDetectorContext["sourceVisible"] = undefined,
): ReadonlyArray<HygieneFinding> {
  const events = operations
    .readClaimEvents(vault)
    .events.filter((event) => sourceVisible?.(event.source) ?? true);
  if (events.length === 0) return Object.freeze([]);
  const state = operations.computeTruthStateWithConflicts(events);
  return Object.freeze(
    state.conflicts.map((conflict) => {
      const slot = `${conflict.entity}#${conflict.aspect}`;
      return Object.freeze({
        id: hygieneFindingId("conflicts", [slot]),
        detector: "conflicts" as const,
        severity: "warning" as const,
        title: `Contested values for ${slot} (${conflict.values.length} contenders)`,
        targets: Object.freeze([slot]),
        proposed_action: "review" as const,
        evidence: Object.freeze({
          kind: conflict.kind,
          priority: conflict.priority,
          detected_at: conflict.detectedAt,
          values: conflict.values.map((value) => ({
            value: value.value,
            ts: value.ts,
            agent: value.agent,
            source: value.source,
            assert_count: value.assertCount,
          })),
        }),
      });
    }),
  );
}
