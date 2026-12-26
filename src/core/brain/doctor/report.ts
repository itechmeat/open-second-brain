/**
 * The public result shapes of the Brain doctor pass.
 *
 * A leaf: the checks push into these streams and the assembler in
 * `doctor.ts` composes the result out of them, so neither can own the
 * shapes without the other importing it back.
 */

import type { BoardStoreSource } from "../../board/index.ts";
import type { TransportReach } from "../../paths/index.ts";
import type { SearchConfigOperations } from "../../search/index.ts";
import type { UncertainEntry } from "../../integrity/index.ts";
import type { SemanticHealthReport } from "./health/reconcile.ts";
import type { MarkdownNeutralizeMode } from "../text/neutralize-markdown.ts";
import type { DoctorIssue, InstructionFileCeilingWarning, TrustVerdict } from "../types.ts";
import type { OwnerProtection } from "../secrets/index.ts";
import type { PlatformDirsEnv } from "../../paths/index.ts";

export interface RunDoctorOptions {
  /** The policy operations the checks read from their caller. */
  readonly policy: import("./check.ts").DoctorPolicy;
  /**
   * Reserved for future per-check toggles. Today the doctor reports
   * every check it knows; CLI `--strict` only changes the exit code,
   * not the contents of the report.
   */
  readonly strict?: boolean;
  /**
   * Wall clock used by age-based lints (`low-evidence-confirmed`,
   * `pinned-without-recent-evidence`). Defaults to `new Date()`.
   * Tests pin this for determinism.
   */
  readonly now?: Date;
  /**
   * Search-index path for index-backed checks
   * (write-time-integrity-governance: staged tier-drift findings).
   * Fail-soft: a missing index or pre-v6 schema simply skips them.
   */
  readonly dbPath?: string;
  /**
   * The `o2b` config file this pass should read runtime gates from (C1).
   *
   * Passed through to {@link DoctorCheckContext.configPath}. Omitted, the
   * gate resolvers fall back to their own default discovery, which is the
   * answer the runtime being diagnosed would get.
   */
  readonly configPath: string;
  /**
   * The store whose capture health the board check reads. Handed over by an
   * entry that shows the doctor's uncertain findings; omitted, the check
   * skips the capture health, whose one finding is of that kind.
   */
  readonly board?: BoardStoreSource;
  /**
   * Counts the rules `o2b brain rules restore` would bring back. Handed over
   * at local reach by an entry of the doctor, and only when the store holds a
   * rule the pass retired unused.
   */
  readonly restorableRules?: () => number;
  /**
   * Environment record the runtime-gate twins resolve against (the
   * lessons promotion scopes). Required: the pass derives no record
   * itself, so the caller hands over the record it already holds.
   */
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * Whether the caller may read a vault-relative path. Passed through to
   * {@link DoctorCheckContext.readable}, so the counts a check computes
   * itself (the removed-tool warning cap, the stale-dependency note) are
   * taken over the pages the caller may read. Omitted, every page counts
   * (the operator's own shell).
   */
  readonly readable?: (rel: string) => boolean;
  /**
   * How far the caller had to reach. Passed through to
   * {@link DoctorCheckContext.reach}, so a check whose findings carry
   * whole-vault figures answers below local reach in the uncertain
   * stream, by name and without the figures. Omitted reads as local
   * (the operator's own shell).
   */
  readonly reach?: TransportReach;
  /**
   * The caller is below local reach. Passed through to
   * {@link DoctorCheckContext.withholdsPrivate}. Omitted reads as false.
   */
  readonly withholdsPrivate?: boolean;
  /**
   * The caller reads errors and warnings alone. Passed through to
   * {@link DoctorCheckContext.issuesOnly}. Omitted reads as false.
   */
  readonly issuesOnly?: boolean;
  /**
   * Optional precomputed dream summary (v0.10.16). When supplied,
   * the doctor runs the verification-delta helper and folds the
   * counts into the trust verdict. When omitted, verification
   * defaults to all-zero counts and the trust verdict is computed
   * against doctor signals alone.
   */
  readonly dreamSummary?: import("../../rules/index.ts").OperatorDreamSummary;
  /**
   * Optional resolved guardrail config (v0.10.16). When omitted,
   * `BRAIN_GUARDRAIL_DEFAULTS` are used. Drives the
   * instruction-file-ceiling check.
   */
  readonly guardrails?: import("../types.ts").ResolvedBrainGuardrailConfig;
  /**
   * The installation and machine checks the host supplies (module
   * catalogue, Hypothesis 15), each run at its established position.
   * Omitted, the ones this installation ships, assembled for this pass.
   */
  readonly installationChecks?: import("./check.ts").InstallationChecks;
  /**
   * Reads the mode of the write-time markdown neutralization gate, which
   * the planted-rows finding words itself by, supplied by the entry code
   * that runs the pass (`runtime/markdown-neutralize-mode.ts`); the pass
   * reads no process state for it.
   */
  readonly readMarkdownNeutralizeMode: () => MarkdownNeutralizeMode;
  /**
   * Owner protection for the custody reads the token and secrets checks
   * make. Required: supplied by host or entry code, passed through to
   * {@link DoctorCheckContext.protectToOwner}.
   */
  readonly protectToOwner: OwnerProtection;
  /** What a resolution of the search configuration takes from its caller. */
  readonly searchOperations: SearchConfigOperations;
  /** Platform directories of the host, passed through to the context. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The search index stamp read, passed through to the context. */
  readonly readIndexStamp: (vault: string) => string | null;
  /** What the checks read of the host, passed through to the context. */
  readonly host: import("./host.ts").DoctorHost;
}

/**
 * Compact counts attached to a `RunDoctorResult` so callers can render
 * a one-line "verification delta: X drift, Y regression, Z missing"
 * summary without re-walking the vault. Full per-entry detail lives
 * on the trust-layer `operator_summary` composer.
 */
export interface VerificationDeltaSummary {
  readonly confirmed: number;
  readonly drift: number;
  readonly regression: number;
  readonly missing_evidence: number;
}

/**
 * Per-check uncertainty entry. Distinct from `warnings` / `errors`:
 * these are sub-operations the doctor attempted but cannot claim
 * completed cleanly (e.g. an instruction-file the doctor could not
 * read, a verification step that timed out). Empty on every clean
 * run. v0.10.16 extension point. The shape is the sweep reads' own
 * entry in `core/integrity`, which every sweep writes into.
 */
export type DoctorUncertainEntry = UncertainEntry;

export interface RunDoctorResult {
  readonly warnings: ReadonlyArray<DoctorIssue>;
  readonly errors: ReadonlyArray<DoctorIssue>;
  /**
   * Aggregate trust verdict (v0.10.16). Absent when the trust helper
   * was not invoked; consumers of `runDoctor` that only need the
   * legacy warning / error stream can ignore the field.
   */
  readonly trust_verdict?: TrustVerdict;
  /**
   * Counts of verification-delta states for the most recent dream
   * cycle. Absent when verification did not run.
   */
  readonly verification_delta_summary?: VerificationDeltaSummary;
  /**
   * Warnings emitted by the instruction-file-ceiling helper. Empty
   * when the helper did not run or no tracked file exceeded the
   * configured ceiling.
   */
  readonly instruction_file_warnings?: ReadonlyArray<InstructionFileCeilingWarning>;
  /**
   * Sub-operations the doctor attempted but could not fully verify.
   * Empty on every clean run; populated when an uncertainty-surfacing
   * helper is invoked.
   */
  readonly uncertain?: ReadonlyArray<DoctorUncertainEntry>;
  /**
   * Semantic-health report (v0.14.0): contradiction / concept-gap /
   * stale-claim findings plus an escalating verdict. Absent only when
   * the vault has no Brain layer; otherwise present even on a clean
   * run (with empty domains and a `clean` verdict).
   */
  readonly semantic_health?: SemanticHealthReport;
}
