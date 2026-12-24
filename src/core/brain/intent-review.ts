import { vaultRelativeOf } from "./no-vault.ts";
import { isAbsolute } from "node:path";
import { isExpired } from "../rules/expiration.ts";
import { loadBrainConfig } from "./policy/config-exports.ts";
import { memoryFolderPages } from "../rules/memory-pages.ts";
import { parseRetiredMeta } from "../rules/preference.ts";
import { parseSignalPage } from "../rules/signal.ts";
import { BRAIN_SIGNAL_SIGN, type BrainSignalSign } from "../paths/index.ts";
import type { BrainSignal } from "./types.ts";

export type BrainIntentDecision =
  | "ready_for_main_review"
  | "needs_more_evidence"
  | "blocked_conflicted"
  | "suppressed_by_rejected_retired";

export type BrainIntentRiskBand = "low" | "medium" | "high";

export interface BrainIntentReviewEntry {
  readonly topic: string;
  readonly decision: BrainIntentDecision;
  readonly signal_count: number;
  readonly risk_band: BrainIntentRiskBand;
  readonly risk_score: number;
  readonly reasons: ReadonlyArray<string>;
}

export interface BrainIntentReviewReport {
  readonly schema_version: 1;
  readonly generated_at: string;
  readonly reviews: ReadonlyArray<BrainIntentReviewEntry>;
}

export interface BuildIntentReviewOptions {
  readonly now: Date;
  readonly signals?: ReadonlyArray<
    SignalRecord & { readonly active?: boolean; readonly effectiveTime?: string }
  >;
  /**
   * Vault-relative path test: when set, the review folds only the inbox
   * signals and rejected retired records it admits, as if the others
   * were absent, so a caller below local reach is shown no topic, count
   * or decision a withheld record contributed to. Absent folds every one.
   */
  readonly readable?: (rel: string) => boolean;
}

interface SignalRecord {
  readonly path: string;
  readonly signal: BrainSignal;
  readonly active?: boolean;
  readonly effectiveTime?: string;
}

interface RejectedRetiredSuppressor {
  readonly topic: string;
  readonly scope?: string;
}

export function buildIntentReview(
  vault: string | null,
  options: BuildIntentReviewOptions,
  configPath: string,
): BrainIntentReviewReport {
  const now = options.now;
  const config = loadBrainConfig(vault, configPath);
  const admit = options.readable;
  // Expiration filter (C5): a signal past its caller-set `expiration_date`
  // counts toward no topic here, the same window the query read path honours
  // and the consolidation pass drops on before clustering. Without it, an
  // ambient fact whose TTL lapsed inside the contradiction window keeps a
  // topic "ready for main review" on evidence the vault no longer recalls.
  const records = (options.signals ?? collectActiveSignals(vault)).filter(
    (record) =>
      record.active !== false &&
      (admit === undefined ||
        admit(isAbsolute(record.path) ? vaultRelativeOf(record.path, vault) : record.path)) &&
      (record.signal.expiration_date === undefined ||
        !isExpired(record.signal.expiration_date, now)) &&
      isWithinWindow(
        record.effectiveTime ?? record.signal.created_at,
        config.dream.contradiction_window_days,
        now,
      ),
  );
  // Clustered by RAW topic, deliberately and not yet reconciled: the dream
  // pass that acts on these same signals indexes them by folded `topicKey`,
  // so two spellings of one topic are two entries here and one cluster
  // there, and this review can disagree with the plan it precedes. Folding
  // here changes the shape of a report an operator reads and the grouping
  // the candidate threshold is applied to, which is a unit of its own. Until
  // it is done, the collision is at least FINDABLE: `o2b brain doctor`
  // reports `topic-key-collision` for preferences whose topics fold
  // together (`doctor/preference-hygiene.ts`).
  const byTopic = new Map<string, SignalRecord[]>();
  for (const record of records) {
    const topicRecords = byTopic.get(record.signal.topic);
    if (topicRecords === undefined) {
      byTopic.set(record.signal.topic, [record]);
    } else {
      topicRecords.push(record);
    }
  }
  const rejectedRetiredByTopic = collectRejectedRetiredSuppressors(vault, admit);

  const reviews = [...byTopic.entries()]
    .toSorted(([leftTopic], [rightTopic]) => leftTopic.localeCompare(rightTopic))
    .map(([topic, topicRecords]) =>
      reviewTopic(
        topic,
        topicRecords,
        config.dream.candidate_threshold,
        rejectedRetiredByTopic.get(topic) ?? [],
      ),
    );

  return Object.freeze({
    schema_version: 1 as const,
    generated_at: now.toISOString(),
    reviews: Object.freeze(reviews),
  });
}

function collectActiveSignals(vault: string | null): SignalRecord[] {
  const records: SignalRecord[] = [];
  for (const page of memoryFolderPages(vault, "inbox", { sorted: true })) {
    if (!page.name.endsWith(".md")) continue;
    const path = page.path;
    try {
      const [meta, body] = page.read();
      records.push({
        path: vaultRelativeOf(path, vault),
        signal: parseSignalPage(meta, body, path),
      });
    } catch {
      continue;
    }
  }
  return records;
}

function collectRejectedRetiredSuppressors(
  vault: string | null,
  admit: ((rel: string) => boolean) | undefined,
): Map<string, RejectedRetiredSuppressor[]> {
  const byTopic = new Map<string, RejectedRetiredSuppressor[]>();
  for (const page of memoryFolderPages(vault, "retired", { sorted: true })) {
    if (!page.name.endsWith(".md")) continue;
    const path = page.path;
    if (admit !== undefined && !admit(vaultRelativeOf(path, vault))) continue;
    try {
      const retired = parseRetiredMeta(page.read()[0], path);
      if (!retired.user_rejected_reason?.trim()) continue;
      const suppressor: RejectedRetiredSuppressor = {
        topic: retired.topic,
        ...(retired.scope ? { scope: retired.scope } : {}),
      };
      const existing = byTopic.get(retired.topic);
      if (existing === undefined) {
        byTopic.set(retired.topic, [suppressor]);
      } else {
        existing.push(suppressor);
      }
    } catch {
      continue;
    }
  }
  return byTopic;
}

function reviewTopic(
  topic: string,
  records: ReadonlyArray<SignalRecord>,
  candidateThreshold: number,
  rejectedRetiredSuppressors: ReadonlyArray<RejectedRetiredSuppressor>,
): BrainIntentReviewEntry {
  const candidateRecords = records.filter(
    (record) => !isSuppressedByRejectedRetired(record, rejectedRetiredSuppressors),
  );
  const suppressedCount = records.length - candidateRecords.length;
  const positiveCount = countSign(candidateRecords, BRAIN_SIGNAL_SIGN.positive);
  const negativeCount = countSign(candidateRecords, BRAIN_SIGNAL_SIGN.negative);
  const minorityCount = Math.min(positiveCount, negativeCount);
  const dominantCount = Math.max(positiveCount, negativeCount);
  const effectiveSignalCount = dominantCount - minorityCount;
  const signalCount = records.length;

  let decision: BrainIntentDecision;
  const reasons: string[] = [];
  if (suppressedCount > 0 && candidateRecords.length === 0) {
    decision = "suppressed_by_rejected_retired";
    reasons.push("signals match a user-rejected retired preference");
  } else if (positiveCount > 0 && negativeCount > 0 && effectiveSignalCount < candidateThreshold) {
    decision = "blocked_conflicted";
    reasons.push("opposing signals cancel below the promotion threshold");
  } else if (effectiveSignalCount >= candidateThreshold) {
    decision = "ready_for_main_review";
    reasons.push("dominant signal count meets the promotion threshold");
  } else {
    decision = "needs_more_evidence";
    reasons.push("dominant signal count is below the promotion threshold");
  }
  if (suppressedCount > 0 && candidateRecords.length > 0) {
    reasons.push("some signals match a user-rejected retired preference");
  }

  const riskScore = scoreRisk(decision, minorityCount, signalCount, candidateThreshold);
  return Object.freeze({
    topic,
    decision,
    signal_count: signalCount,
    risk_band: riskBand(riskScore),
    risk_score: riskScore,
    reasons: Object.freeze(reasons),
  });
}

function isSuppressedByRejectedRetired(
  record: SignalRecord,
  suppressors: ReadonlyArray<RejectedRetiredSuppressor>,
): boolean {
  return suppressors.some((suppressor) => {
    if (!suppressor.scope) return true;
    return record.signal.scope === suppressor.scope;
  });
}

function countSign(records: ReadonlyArray<SignalRecord>, sign: BrainSignalSign): number {
  return records.filter((record) => record.signal.signal === sign).length;
}

function scoreRisk(
  decision: BrainIntentDecision,
  minorityCount: number,
  signalCount: number,
  candidateThreshold: number,
): number {
  if (decision === "suppressed_by_rejected_retired") return 6;
  if (decision === "blocked_conflicted") return 8;
  if (decision === "needs_more_evidence") return 5;
  if (minorityCount > 0) return 4;
  if (signalCount === candidateThreshold) return 2;
  return 1;
}

function riskBand(score: number): BrainIntentRiskBand {
  if (score >= 7) return "high";
  if (score >= 4) return "medium";
  return "low";
}

function isWithinWindow(createdAt: string, windowDays: number, now: Date): boolean {
  const createdMs = Date.parse(createdAt);
  if (!Number.isFinite(createdMs)) return false;
  const nowMs = now.getTime();
  const minTime = nowMs - windowDays * 24 * 60 * 60 * 1000;
  return createdMs >= minTime && createdMs <= nowMs;
}
