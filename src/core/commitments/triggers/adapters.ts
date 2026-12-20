/**
 * Report-to-candidate adapters (Workspace Insight Suite, t_cd1fee79).
 *
 * Trigger generation is pull, not push: these adapters READ the
 * existing deterministic report shapes (semantic health, retention
 * review) and normalize findings into {@link InsightCandidate}s. No
 * report generator gains a write path, and every candidate is
 * grounded in artifacts the report already names.
 */

import type { RetentionReviewReport } from "../../rules/retention.ts";
import type { InsightCandidate } from "./types.ts";

/**
 * The findings of a semantic-health report the adapter reads. The
 * report the doctor produces satisfies this structurally, so the adapter
 * reads the report shape without importing the doctor.
 */
export interface TriggerHealthReport {
  readonly contradictions: ReadonlyArray<{
    readonly aId: string;
    readonly bId: string;
    readonly aSign: string;
    readonly bSign: string;
    readonly scope: string | null;
    readonly jaccard: number;
  }>;
  readonly staleClaims: ReadonlyArray<{
    readonly id: string;
    readonly ageDays: number;
    readonly lastEvidenceAt: string;
  }>;
  readonly batchInflation: ReadonlyArray<{
    readonly count: number;
    readonly windowStart: string;
    readonly windowEnd: string;
    readonly topics: ReadonlyArray<string>;
    readonly ids: ReadonlyArray<string>;
  }>;
}

/** Contradictory preference pairs and stale claims from semantic health. */
export function candidatesFromHealth(report: TriggerHealthReport): ReadonlyArray<InsightCandidate> {
  const out: InsightCandidate[] = [];
  for (const finding of report.contradictions) {
    const [a, b] = [finding.aId, finding.bId].toSorted();
    out.push(
      Object.freeze({
        kind: "contradiction" as const,
        urgency: "high" as const,
        reason:
          `${finding.aId} (${finding.aSign}) contradicts ${finding.bId} (${finding.bSign})` +
          `${finding.scope !== null ? ` in scope '${finding.scope}'` : ""} ` +
          `(principle similarity ${finding.jaccard.toFixed(2)})`,
        suggestedAction: "Review the pair and retire, merge, or rescope one of the rules",
        sourceArtifacts: Object.freeze([`[[${finding.aId}]]`, `[[${finding.bId}]]`]),
        contextSnippets: Object.freeze([
          `signs: ${finding.aId}=${finding.aSign}, ${finding.bId}=${finding.bSign}`,
        ]),
        cooldownKey: `contradiction:${a}:${b}`,
      }),
    );
  }
  for (const finding of report.staleClaims) {
    out.push(
      Object.freeze({
        kind: "stale_claim" as const,
        urgency: "medium" as const,
        reason: `${finding.id} has had no fresh evidence for ${finding.ageDays} days (last: ${finding.lastEvidenceAt})`,
        suggestedAction: "Re-evidence the preference or let the dream pass retire it",
        sourceArtifacts: Object.freeze([`[[${finding.id}]]`]),
        contextSnippets: Object.freeze([`last_evidence_at: ${finding.lastEvidenceAt}`]),
        cooldownKey: `stale_claim:${finding.id}`,
      }),
    );
  }
  for (const finding of report.batchInflation) {
    out.push(
      Object.freeze({
        kind: "batch_inflation" as const,
        urgency: "low" as const,
        reason:
          `${finding.count} preferences confirmed together ` +
          `(${finding.windowStart} to ${finding.windowEnd}) across topics ${finding.topics.join(", ")}`,
        suggestedAction: "Review the batch for near-duplicates or preferences that should merge",
        sourceArtifacts: Object.freeze(finding.ids.map((id) => `[[${id}]]`)),
        contextSnippets: Object.freeze([`count: ${finding.count}`]),
        cooldownKey: `batch_inflation:${finding.ids[0]}:${finding.ids[finding.ids.length - 1]}`,
      }),
    );
  }
  return Object.freeze(out);
}

/** Park/prune recommendations from the retention review. */
export function candidatesFromRetention(
  report: RetentionReviewReport,
): ReadonlyArray<InsightCandidate> {
  const out: InsightCandidate[] = [];
  for (const rec of report.recommendations) {
    if (rec.action !== "park" && rec.action !== "prune") continue;
    out.push(
      Object.freeze({
        kind: "retention_action" as const,
        urgency: rec.action === "prune" ? ("medium" as const) : ("low" as const),
        reason: `retention recommends '${rec.action}' for ${rec.id}: ${rec.reason}`,
        suggestedAction:
          rec.action === "prune"
            ? "Prune the artifact (it no longer earns its keep)"
            : "Park the artifact out of the active set",
        sourceArtifacts: Object.freeze([`[[${rec.id}]]`]),
        contextSnippets: Object.freeze([`path: ${rec.path}`]),
        cooldownKey: `retention_action:${rec.id}:${rec.action}`,
      }),
    );
  }
  return Object.freeze(out);
}
