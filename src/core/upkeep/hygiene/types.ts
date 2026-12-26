/**
 * Hygiene findings pipeline - shared types
 * (continuity-hygiene-freshness suite; kanban t_698db8f7).
 *
 * One detector contract for every hygiene concern: a pure function
 * over the vault returning typed findings. `scan` composes detectors
 * into a read-only digest; `apply` executes an explicit remediation
 * plan built from finding ids. Detectors never mutate anything and
 * never throw past the scan boundary.
 */

import type { RulePolicyPort } from "../../brain/policy/index.ts";
import type { DestructiveSnapshotGate } from "../../brain/types.ts";
import type { HygieneDetectorId } from "../../paths/index.ts";
import type { HygieneScanPort } from "../ports.ts";

export type HygieneSeverity = "info" | "warning" | "action";

/**
 * Closed action vocabulary. `review` is the universal safe default -
 * anything an automated remediation should not touch lands there.
 *
 * Declared as a runtime tuple, like {@link HYGIENE_DETECTOR_IDS} above,
 * so the applier capability table can be checked against the whole
 * vocabulary rather than against whichever members a test remembered.
 */
export const HYGIENE_PROPOSED_ACTIONS = [
  "merge",
  "supersede",
  "archive",
  "recompile",
  "forget",
  "retire",
  "review",
] as const;

export type HygieneProposedAction = (typeof HYGIENE_PROPOSED_ACTIONS)[number];

export interface HygieneFinding {
  /** Deterministic id: `<detector>:<sha256-prefix of targets>`. */
  readonly id: string;
  readonly detector: HygieneDetectorId;
  readonly severity: HygieneSeverity;
  /** One-line human-readable summary (English). */
  readonly title: string;
  /** What the finding is about: page paths, preference ids, `entity#aspect` slots. */
  readonly targets: ReadonlyArray<string>;
  readonly proposed_action: HygieneProposedAction;
  /** Detector-specific supporting data, JSON-serializable. */
  readonly evidence: Readonly<Record<string, unknown>>;
}

export interface HygieneDetectorContext {
  /** Injected clock - detectors never read the wall clock themselves. */
  readonly now: Date;
  /** The machine config path host or entry code resolved. */
  readonly configPath: string;
  /** The rule and claim operations of the caller. */
  readonly operations: HygieneScanPort;
  /**
   * May the caller read the vault file at this vault-relative path? Supplied
   * by a surface that answers at a reach narrower than the vault; a local
   * caller passes nothing. A detector that derives an answer from another
   * file's presence treats a refused file as absent.
   */
  readonly readable?: (rel: string) => boolean;
  /**
   * May a caller below local reach see what this reference names, a page
   * id, a path or a wikilink? A detector that names several pages in one
   * finding leaves a refused one out first, since a finding with one refused
   * page is dropped whole after the scan. Absent at local reach: a fault is
   * looked for in the whole brain there.
   */
  readonly visible?: (ref: string) => boolean;
  /**
   * May that caller see what the source of a claim or a recall record names, in
   * any spelling? Either is read only when it may. Without it {@link visible}
   * is asked about a claim.
   */
  readonly sourceVisible?: (source: string) => boolean;
}

export type HygieneDetector = (
  vault: string,
  ctx: HygieneDetectorContext,
) => ReadonlyArray<HygieneFinding>;

export interface HygieneScanError {
  readonly detector: HygieneDetectorId;
  readonly message: string;
}

export interface HygieneScanReport {
  readonly generated_at: string;
  readonly detectors_run: ReadonlyArray<HygieneDetectorId>;
  readonly findings: ReadonlyArray<HygieneFinding>;
  readonly counts: Readonly<Partial<Record<HygieneDetectorId, number>>>;
  readonly errors: ReadonlyArray<HygieneScanError>;
  /**
   * Whom the rules are about (change about-me): the confirmed rules not
   * yet classified, the rules about the person held back from About me,
   * and each agent's strikes within 30 days. Absent with no store, and
   * when every count is zero.
   */
  readonly rule_subjects?: {
    readonly unclassified: number;
    readonly held_back: number;
    readonly strikes: Readonly<Record<string, number>>;
    readonly limit: number;
  };
}

/** What the refresh of a stale derived page does with it. */
export type RecompileEntryKind = "rederive-handoff" | "rederive-active" | "cleanup" | "manual";

/** One page of a recompile plan. */
export interface RecompileEntry {
  readonly kind: RecompileEntryKind;
  readonly page: string;
  /** Transcript path for `rederive-handoff` entries. */
  readonly transcript?: string;
  readonly session_id?: string;
  /** Why the page landed in this bucket. */
  readonly reason: string;
}

/** The pages a recompile would touch, before anything runs. */
export interface RecompilePlan {
  readonly entries: ReadonlyArray<RecompileEntry>;
}

/** What a run of a recompile plan did, page by page. */
export interface RecompileResult {
  readonly dry_run: boolean;
  readonly rederived: ReadonlyArray<string>;
  readonly archived: ReadonlyArray<string>;
  readonly manual: ReadonlyArray<string>;
  readonly errors: ReadonlyArray<{ page: string; message: string }>;
}

/**
 * The recompile of stale derived pages, which re-reads the transcripts of the
 * sessions, and the move of a page into the archive. The caller hands them
 * over beside the snapshot gate.
 */
export interface RecompilePort {
  /** The pages a recompile would touch; reads only. */
  readonly planRecompile: (
    vault: string,
    options: { readonly configPath: string; readonly policy: RulePolicyPort },
  ) => RecompilePlan;
  /** Runs a plan; a failed page is one entry of `errors`. */
  readonly executeRecompile: (
    vault: string,
    plan: RecompilePlan,
    snapshotGate: DestructiveSnapshotGate,
    options: {
      readonly policy: RulePolicyPort;
      readonly agent: string;
      readonly now: Date;
      readonly configPath: string;
    },
  ) => Promise<RecompileResult>;
  /** Moves a page into the dated archive folder and returns its new path. */
  readonly archivePage: (
    vault: string,
    page: string,
    now: Date,
    snapshotGate: DestructiveSnapshotGate,
  ) => string;
}
