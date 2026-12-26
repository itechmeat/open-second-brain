/**
 * Hygiene scan - read-only composition over the detector registry
 * (continuity-hygiene-freshness suite; kanban t_698db8f7).
 *
 * Runs the requested detectors (default: the `DEFAULT_SCAN_IDS` sweep -
 * NOT necessarily every registered detector; an explicit subset filters
 * over all registered ids), folds their findings into one frozen digest
 * with per-detector counts, and converts a thrown detector into an
 * `errors` entry instead of failing the scan. The scan never mutates
 * the vault; remediation lives in `apply.ts`.
 */

import { detectCaptureScope } from "./detectors/capture-scope.ts";
import { detectConflicts } from "./detectors/conflicts.ts";
import { detectDedup } from "./detectors/dedup.ts";
import { detectDocumentDedup } from "./detectors/document-dedup.ts";
import { detectFreshness } from "./detectors/freshness.ts";
import { detectFrontmatterTags } from "./detectors/frontmatter-tags.ts";
import { detectSlugCollisions } from "./detectors/slug-collisions.ts";
import { detectTags } from "./detectors/tags.ts";
import { detectUsefulness } from "./detectors/usefulness.ts";
import {
  DEFAULT_SCAN_IDS,
  HYGIENE_DETECTOR_IDS,
  MissingOperationError,
  requireOperationFacts,
  requirePolicyOperations,
} from "../../paths/index.ts";
import type { HygieneScanPort } from "../ports.ts";
import type { HygieneDetectorId } from "../../paths/index.ts";
import {
  type HygieneDetector,
  type HygieneFinding,
  type HygieneScanError,
  type HygieneScanReport,
} from "./types.ts";

const DETECTORS: Readonly<Record<HygieneDetectorId, HygieneDetector>> = Object.freeze({
  conflicts: (vault, ctx) =>
    detectConflicts(vault, ctx.operations, ctx.sourceVisible ?? ctx.visible),
  dedup: (vault, ctx) => detectDedup(vault, ctx),
  "document-dedup": (vault, ctx) => detectDocumentDedup(vault, ctx, { configPath: ctx.configPath }),
  freshness: (vault, ctx) => detectFreshness(vault, ctx),
  usefulness: (vault, ctx) => detectUsefulness(vault, ctx),
  "slug-collisions": (vault, ctx) => detectSlugCollisions(vault, ctx),
  tags: (vault, ctx) => detectTags(vault, ctx),
  "frontmatter-tags": (vault, ctx) => detectFrontmatterTags(vault, ctx),
  "capture-scope": (vault, ctx) => detectCaptureScope(vault, ctx.operations, ctx.readable),
});

/** The operations every scan needs, whichever detectors it runs. */
export const HYGIENE_SCAN_OPERATIONS = Object.freeze([
  "classifyRetrievalTrust",
  "computeTruthStateWithConflicts",
  "entityStatusInScope",
  "findMergeCandidates",
  "memoryFromStore",
  "parsePreference",
  "parsePreferenceMeta",
  "readClaimEvents",
  "readRuleSubjects",
  "ruleSummaryOf",
  "storePagesIn",
] as const satisfies ReadonlyArray<keyof HygieneScanPort>);

/** The constants a scan reads beside them. */
export const HYGIENE_SCAN_FACTS = Object.freeze([
  "BRAIN_ENTITY_KIND",
  "ENTITY_STATUS_SCOPE",
] as const satisfies ReadonlyArray<keyof HygieneScanPort>);

export interface RunHygieneScanOptions {
  /** The rule and claim operations the detectors call. */
  readonly operations: HygieneScanPort;
  /**
   * Detector subset to run; defaults to the `DEFAULT_SCAN_IDS` sweep. An
   * explicit subset filters over ALL registered ids, so a registered
   * detector excluded from the default sweep still runs when named here.
   */
  readonly detectors?: ReadonlyArray<HygieneDetectorId>;
  /** Injected clock. */
  readonly now: Date;
  /** Handed to every detector; see `HygieneDetectorContext.readable`. */
  readonly readable?: (rel: string) => boolean;
  /** Handed to every detector; see `HygieneDetectorContext.visible`. */
  readonly visible?: (ref: string) => boolean;
  /** Handed to every detector; see `HygieneDetectorContext.sourceVisible`. */
  readonly sourceVisible?: (source: string) => boolean;
  /** The machine configuration whose store the rule subjects' counts read. */
  readonly configPath: string;
}

export function runHygieneScan(vault: string, opts: RunHygieneScanOptions): HygieneScanReport {
  // The loop below is fail-soft: a missing operation refuses the whole scan instead.
  requirePolicyOperations(opts?.operations, HYGIENE_SCAN_OPERATIONS, "runHygieneScan");
  requireOperationFacts(opts.operations, HYGIENE_SCAN_FACTS, "runHygieneScan");
  const requested =
    opts.detectors !== undefined && opts.detectors.length > 0
      ? HYGIENE_DETECTOR_IDS.filter((id) => opts.detectors!.includes(id))
      : DEFAULT_SCAN_IDS;

  const findings: HygieneFinding[] = [];
  const errors: HygieneScanError[] = [];
  const counts: Partial<Record<HygieneDetectorId, number>> = {};

  for (const id of requested) {
    try {
      const detected = DETECTORS[id](vault, {
        now: opts.now,
        configPath: opts.configPath,
        operations: opts.operations,
        ...(opts.readable !== undefined ? { readable: opts.readable } : {}),
        ...(opts.visible !== undefined ? { visible: opts.visible } : {}),
        ...(opts.sourceVisible !== undefined ? { sourceVisible: opts.sourceVisible } : {}),
      });
      counts[id] = detected.length;
      findings.push(...detected);
    } catch (error) {
      if (error instanceof MissingOperationError) throw error;
      counts[id] = 0;
      errors.push(
        Object.freeze({
          detector: id,
          message: error instanceof Error ? error.message : "detector failed",
        }),
      );
    }
  }

  const subjects = ruleSubjectsOfScan(opts);
  return Object.freeze({
    generated_at: opts.now.toISOString(),
    detectors_run: Object.freeze([...requested]),
    findings: Object.freeze(findings),
    counts: Object.freeze(counts),
    errors: Object.freeze(errors),
    ...(subjects !== null ? { rule_subjects: subjects } : {}),
  });
}

/** The rule subjects' counts for the report; `null` with no store or nothing to say. */
function ruleSubjectsOfScan(
  opts: Pick<RunHygieneScanOptions, "now" | "configPath" | "operations">,
): HygieneScanReport["rule_subjects"] | null {
  try {
    const read = opts.operations.readRuleSubjects(opts.configPath);
    if (read === null) return null;
    const summary = opts.operations.ruleSummaryOf(read, opts.now);
    if (
      summary.unclassified === 0 &&
      summary.held_back === 0 &&
      Object.keys(summary.strikes).length === 0
    ) {
      return null;
    }
    return Object.freeze({
      unclassified: summary.unclassified,
      held_back: summary.held_back,
      strikes: Object.freeze({ ...summary.strikes }),
      limit: summary.limit,
    });
  } catch (error) {
    if (error instanceof MissingOperationError) throw error;
    return null;
  }
}
