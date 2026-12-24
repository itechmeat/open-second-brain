/**
 * Semantic health (v0.14.0): what the rule set MEANS, rather than
 * whether it parses.
 *
 * Contradictions, uncovered recurring concepts, claims nothing has
 * re-confirmed, and batches confirmed together without dedup. The
 * detectors live in `health/reconcile.ts`; this module supplies them
 * their corpus and turns their findings into doctor warnings.
 */

import {
  BRAIN_HEALTH_DEFAULTS,
  MissingOperationError,
  requireOperationFacts,
  requirePolicyOperations,
} from "../../paths/index.ts";
import type { DoctorPolicy } from "./check.ts";
import type { EntityExtraction } from "./health/concept-gap.ts";
import { existsSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

import {
  reconcileSemanticHealth,
  type PreferenceForHealth,
  type SemanticHealthReport,
} from "./health/reconcile.ts";
import { withConfigFile } from "../../paths/index.ts";
import { toPosix } from "../../path-safety.ts";
import { brainDirs } from "../paths.ts";
import type { DoctorIssue } from "../types.ts";
import type { ResolvedBrainHealthConfig } from "../../paths/index.ts";
import {
  readAllPreferenceRecords,
  type PreferenceRecord,
  type PreferenceRecordReads,
} from "./records.ts";

/** What reads the signals of a brain with their signs. */
type SignalRecordReads = Pick<
  DoctorPolicy,
  "INBOX_FOLDER_STATES" | "memoryFromStore" | "parseSignal" | "storeSignalRecords"
>;

/** What the semantic report reads from its caller when no pass runs. */
export type SemanticHealthPolicy = SignalRecordReads &
  PreferenceRecordReads &
  EntityExtraction &
  Pick<DoctorPolicy, "loadBrainConfigDetailedAt" | "resolveHealth">;

const SEMANTIC_MEMBERS = Object.freeze([
  "extractEntities",
  "loadBrainConfigDetailedAt",
  "memoryFromStore",
  "parsePreference",
  "parseSignal",
  "resolveHealth",
  "storePreferenceRecords",
  "storeSignalRecords",
] as const satisfies ReadonlyArray<keyof SemanticHealthPolicy>);

/**
 * Compute only the semantic-health report, skipping the structural
 * doctor sweep. `runDoctor` attaches the identical report via its inline
 * pass; a caller that needs nothing but the semantic findings (e.g.
 * vault vitals reading `conceptGaps` for gap pressure) can call this
 * directly instead of paying for the full config / signals / backlinks /
 * logs / entities sweep. Both paths route through the same
 * {@link checkSemanticHealth} detector over the same inputs
 * ({@link readAllPreferenceRecords}, `resolveHealth(cfg)` or the
 * defaults, and `now`), so the findings are byte-for-byte identical.
 *
 * Best-effort and never throws: returns `undefined` only when the pass
 * itself throws, mirroring `runDoctor`'s attach-on-success contract. Any
 * lint issues the pass would emit into the doctor stream are discarded
 * here, which is exactly what a report-only caller wants.
 */
export function computeSemanticHealth(
  vault: string,
  configPath: string,
  opts: { readonly now?: Date; readonly policy: SemanticHealthPolicy },
): SemanticHealthReport | undefined {
  requirePolicyOperations(opts?.policy, SEMANTIC_MEMBERS, "computeSemanticHealth");
  requireOperationFacts(opts?.policy, ["INBOX_FOLDER_STATES"], "computeSemanticHealth");
  // The records are read from the brain of the given configuration too.
  return withConfigFile(configPath, () => semanticHealthUnderConfig(vault, configPath, opts));
}

function semanticHealthUnderConfig(
  vault: string,
  configPath: string,
  opts: { readonly now?: Date; readonly policy: SemanticHealthPolicy },
): SemanticHealthReport | undefined {
  const policy = opts.policy;
  const now = opts.now ?? new Date();
  let cfg;
  try {
    cfg = policy.loadBrainConfigDetailedAt(vault, configPath).config;
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    cfg = undefined;
  }
  try {
    const prefRecords = readAllPreferenceRecords(vault, policy);
    const health = cfg ? policy.resolveHealth(cfg) : BRAIN_HEALTH_DEFAULTS;
    return checkSemanticHealth(vault, prefRecords, [], health, now, policy);
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return undefined;
  }
}

/** Minimal signal projection the semantic-health pass needs. */
interface SignalSignRecord {
  readonly path: string;
  readonly id: string;
  readonly sign: import("../types.ts").BrainSignalSign;
  readonly principle: string;
  readonly created_at: string;
}

/**
 * Read every `sig-*.md` across `inbox/`, `processed/` and `archived/`, projecting
 * each to its id, sign, and principle. Files that fail to parse are
 * skipped (their schema errors surface through the signal record check).
 */
function readAllSignalRecords(
  vault: string,
  policy: SignalRecordReads,
  configPath?: string,
): ReadonlyArray<SignalSignRecord> {
  if (policy.memoryFromStore(vault, configPath)) {
    // Store-only (task 2.10): the signal fold, in the states the three
    // inbox folders held.
    const context = configPath !== undefined ? { configPath } : {};
    return policy
      .storeSignalRecords(vault, policy.INBOX_FOLDER_STATES, context)
      .records.map(({ path, signal }) => ({
        path,
        id: signal.id,
        sign: signal.signal,
        principle: signal.principle,
        created_at: signal.created_at,
      }));
  }
  const dirs = brainDirs(vault);
  const out: SignalSignRecord[] = [];
  for (const dir of [dirs.inbox, dirs.processed, dirs.archived]) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(".md") || !name.startsWith("sig-")) continue;
      try {
        const sig = policy.parseSignal(join(dir, name));
        out.push({
          path: join(dir, name),
          id: sig.id,
          sign: sig.signal,
          principle: sig.principle,
          created_at: sig.created_at,
        });
      } catch (err) {
        if (err instanceof MissingOperationError) throw err;
        // schema error - reported by the signal record check
      }
    }
  }
  return out;
}

/**
 * Run the semantic-health detectors, merge their findings into the
 * shared `issues` array as warnings, and return the structured report.
 * Confirmed preferences feed the contradiction and stale-claim passes;
 * signal + preference principles feed the concept-gap pass.
 *
 * `readable`, when given, bounds every input to the records the reader
 * may read: a withheld principle adds no term to the concept gaps, a
 * withheld topic covers none, and a withheld preference joins no
 * contradiction, stale claim or batch - so each finding is the one the
 * same vault without that record would yield.
 */
export function checkSemanticHealth(
  vault: string,
  allPrefRecords: ReadonlyArray<PreferenceRecord>,
  issues: DoctorIssue[],
  health: ResolvedBrainHealthConfig,
  now: Date,
  policy: SignalRecordReads & EntityExtraction,
  readable?: (rel: string) => boolean,
  configPath?: string,
): SemanticHealthReport {
  const isReadable = (path: string): boolean =>
    readable === undefined || readable(toPosix(relative(vault, path)));
  const allSignals = readAllSignalRecords(vault, policy, configPath);
  const signals =
    readable === undefined ? allSignals : allSignals.filter((s) => isReadable(s.path));
  const prefRecords =
    readable === undefined ? allPrefRecords : allPrefRecords.filter((r) => isReadable(r.path));
  const signSignById = new Map(signals.map((s) => [s.id, s.sign]));
  const preferences: PreferenceForHealth[] = prefRecords.map(({ pref }) => pref);
  const corpusPrinciples = [
    ...signals.map((s) => s.principle),
    ...prefRecords.map((r) => r.pref.principle),
  ];
  // Aligned index-for-index with corpusPrinciples: the authored date of
  // each entry, so the baseline watermark can tell a concept gap that is
  // entirely old from one still mentioned in fresh memory.
  const corpusPrincipleDates: (string | null)[] = [
    ...signals.map((s) => s.created_at),
    ...prefRecords.map((r) => r.pref.created_at),
  ];
  const coveredTopics = prefRecords.map((r) => r.pref.topic);

  const report = reconcileSemanticHealth(
    { preferences, signSignById, corpusPrinciples, corpusPrincipleDates, coveredTopics },
    {
      contradictionJaccard: health.contradiction_jaccard,
      conceptGapMinFrequency: health.concept_gap_min_frequency,
      staleClaimMaxAgeDays: health.stale_claim_max_age_days,
      ...(health.silence_before !== null ? { silenceBefore: health.silence_before } : {}),
      now,
    },
    policy,
  );

  for (const c of report.contradictions) {
    issues.push({
      severity: "warning",
      code: "contradictory-preferences",
      message:
        `[[${c.aId}]] (${c.aSign}) and [[${c.bId}]] (${c.bSign})` +
        `${c.scope ? ` in scope '${c.scope}'` : ""}` +
        ` look like contradictions (jaccard ${c.jaccard.toFixed(2)} of principle tokens,` +
        " opposite sign of record). Reconcile or retire one.",
    });
  }
  for (const g of report.conceptGaps) {
    issues.push({
      severity: "warning",
      code: "concept-gap",
      message:
        `term '${g.term}' recurs across ${g.frequency} entries but no preference topic covers it.` +
        " Consider capturing a dedicated preference.",
    });
  }
  for (const s of report.staleClaims) {
    issues.push({
      severity: "warning",
      code: "stale-claim",
      message:
        `[[${s.id}]] last saw evidence ${s.ageDays} days ago (${s.lastEvidenceAt}).` +
        " Re-confirm or retire it.",
    });
  }
  for (const b of report.batchInflation) {
    issues.push({
      severity: "warning",
      code: "batch-concept-inflation",
      message:
        `${b.count} preferences confirmed within one window (${b.windowStart} to ${b.windowEnd}): ` +
        `${b.ids.map((id) => `[[${id}]]`).join(", ")} across topics ${b.topics.join(", ")}. ` +
        "A batch this size confirmed together usually means dedup/consolidation was skipped - " +
        "review for near-duplicates or preferences that should merge before the next dream pass.",
    });
  }

  return report;
}
