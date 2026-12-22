/**
 * The input and output contract of one dream run.
 *
 * Separated from the orchestrator so every stage module (scan, plan,
 * apply, report, summary) can speak the same vocabulary without
 * importing `dream.ts` and closing a cycle back onto it. Beside the types
 * it holds the refusals of a pass whose caller left an operation out.
 *
 * The plan-state shapes the stages exchange *between* themselves live in
 * `dream-plan.ts`; this module is only what a CALLER of `dream()` sees.
 */

import type { TopicPlanningReport } from "./topic-plan-types.ts";
import {
  MissingOperationError,
  requireOperationFacts,
  requirePolicyOperations,
  type BoardHost,
  type PlatformDirsEnv,
} from "../paths/index.ts";
import type { PolicyDreamSettingsGroup } from "../brain/policy/index.ts";
import type { RetireSibling, RulesDreamPassGroup } from "../rules/index.ts";
import { DREAM_SCAN_MEMBERS, type DreamScanOperations } from "./dream-scan.ts";
import type { DreamQueue } from "./queue/queue.ts";
import type { StoreHandle } from "../store/store-open.ts";
import type { DreamPhaseSummary } from "./dream-phases.ts";
import type { DreamQuarantinedEntry } from "./dream-plan.ts";
import type { DreamOutcomeRegression } from "./dream-refresh.ts";
import type { BrainIntentReviewEntry } from "../brain/intent-review.ts";
import type { RollupLadderEntry } from "./rollup-ladder.ts";
import type { SalienceGateVerdict } from "./salience-gate.ts";
import type { BrainRetiredReason, DreamOpenQuestion, DreamWarning } from "../brain/types.ts";

export type { DreamWarning } from "../brain/types.ts";

/** The human view render pass at the end of a dream pass. */
/** The topic-planning step of one dream pass. */
export interface DreamTopicsOutcome {
  /** One readable line: what the step did. */
  readonly summary: string;
  readonly report: TopicPlanningReport;
}

export interface DreamViewOutcome {
  readonly status: string;
  /** One readable line: what the pass did. */
  readonly summary: string;
  /** The view writer, when this machine is not it. */
  readonly writer?: string;
  /**
   * Pages the render's time budget did not reach; they render on the next
   * pass. Present when the pass rendered.
   */
  readonly deferred?: number;
}

/** The board part of a dream summary (change task-board, design D8 "Fail open", L4.9). */
export interface DreamBoardOutcome {
  /** One line of counts and fixed words. */
  readonly summary: string;
  /** Logs of this machine admitted for this machine's board. */
  readonly offeredLogs: number;
  /** Logs of this machine not admitted to this store. */
  readonly withheldLogs: number;
  /** Whether the pass was handed this machine's session logs (`DreamOptions.boardReads`). */
  readonly logsRead: boolean;
  /** A failed board part: the board's code and a message naming the part only. */
  readonly warnings: ReadonlyArray<DreamWarning>;
}

/**
 * Entry surfacing a step the dream pass attempted but could not
 * fully verify. Distinct from a `DreamWarning` (which flags
 * configuration smells): an `uncertain` entry means "I tried, no
 * hard error, but I cannot claim the operation completed". Consumed
 * by the trust verdict + operator summary (v0.10.16).
 */
export interface DreamUncertainEntry {
  /** Stable code identifying which sub-operation could not confirm. */
  readonly code: string;
  /** Optional topic slug or preference id this uncertainty concerns. */
  readonly topic?: string;
  /** Human-readable explanation. */
  readonly message: string;
}

/**
 * Brain Integrity Suite (v0.12.0). Entry for a retire that the dream
 * pass declined because `retire.confirmed_evidence_min_threshold` was
 * set and the source preference's accumulated evidence count fell
 * below it. The pref stays in `preferences/`; the operator can lift
 * the gate by raising the evidence count, lowering the threshold, or
 * running `o2b brain reject` explicitly.
 */
export interface DreamGatedRetireEntry {
  readonly pref_id: string;
  readonly topic: string;
  readonly applied_count: number;
  readonly violated_count: number;
  /** Configured threshold the pref's evidence count fell below. */
  readonly threshold: number;
  /** The retire reason the plan computed before the gate fired. */
  readonly attempted_reason: BrainRetiredReason;
}

export interface DreamRunSummary {
  /** `dream-YYYY-MM-DD-HHMMSS`. */
  readonly run_id: string;
  /** False on a true no-op run (no signals, no transitions, no retires). */
  readonly changed: boolean;
  /** Preference ids newly created in `unconfirmed` state. */
  readonly new_unconfirmed: ReadonlyArray<string>;
  /** Preference ids transitioning `unconfirmed → confirmed`. */
  readonly confirmed: ReadonlyArray<string>;
  /** Preferences moved to `retired/` and the reason for each. */
  readonly retired: ReadonlyArray<{ id: string; reason: BrainRetiredReason }>;
  /** Topic slugs where opposite-sign signals are accumulating but no
   *  state change happened yet (window not exceeded, or pinned). */
  readonly contradictions: ReadonlyArray<string>;
  /** Signal ids moved from inbox/ into inbox/processed/. */
  readonly moved_to_processed: ReadonlyArray<string>;
  /**
   * Signal ids moved from inbox/ into inbox/archived/ because they had left
   * the contradiction window unconsumed and can no longer become candidates
   * (issue #195). On a dry run, the ids the pass would archive. Absent when
   * the pass archived nothing.
   */
  readonly archived_signals?: ReadonlyArray<string>;
  /**
   * Cross-topic rule promotions (t_642bc2b8): the ids of the new
   * unconfirmed rules this pass promoted over a recurring cross-bucket
   * cluster of confirmed preferences. Absent when the pass promoted
   * nothing - every pass of an un-opted-in vault among them - so the
   * summary stays byte-identical there.
   */
  readonly cross_topic_rules?: ReadonlyArray<string>;
  /**
   * Signal ids dropped by §6 signal-suppression — a user-rejected
   * retired pref with the same topic blocked them from re-promotion.
   * Each entry is just the signal id (the retired wikilink + reason
   * land in the `signal-suppressed` log event).
   */
  readonly suppressed: ReadonlyArray<string>;
  /**
   * Non-fatal warnings raised during the run. Currently emitted only
   * for `non-primary-dream-run` (the runtime running dream differs
   * from `Brain/_brain.yaml.primary_agent`); the list is the
   * extension point for future advisory checks.
   */
  readonly warnings: ReadonlyArray<DreamWarning>;
  /**
   * The human view render pass that ran at the end of this pass (design
   * D7): what it did, and on a machine that is not the view writer, the
   * writer's device id. Absent when the brain store is not in use on this
   * machine, and on a dry run.
   */
  readonly view?: DreamViewOutcome;
  /**
   * The topic-planning step that ran before the render (design D9, task
   * 3.4): what it created and routed, each with its undo command, and what
   * it only proposes. Absent when the brain store is not in use on this
   * machine, and on a dry run.
   */
  readonly topics?: DreamTopicsOutcome;
  /**
   * The board's step (change task-board, design D8): counts and fixed
   * words only, never a card's title, a quote or a log's path. Absent on a
   * dry run, where the store is not in use, and on a machine that does not
   * hold the private partition.
   */
  readonly board?: DreamBoardOutcome;
  /**
   * The dream owner the live pass ran under (change `agent-neutral-dream`):
   * its device and agent. Absent on a brain with no owner and on a dry run.
   */
  readonly owner?: { readonly device: string; readonly agent: string };
  /**
   * The agent that started the pass, beside {@link owner}: any agent on
   * the owner's device may start one. Absent where `owner` is.
   */
  readonly caller?: string;
  /**
   * The dream work queue in this pass (change `dream-work-queue`): items
   * produced, items not yet finished, answers applied. Present only on a
   * live pass on the owner's device of a brain served from the store.
   */
  readonly model_work?: {
    readonly produced: number;
    readonly waiting: number;
    readonly applied: number;
    /** Closed-question answers applied that decided nothing (below their threshold). */
    readonly abstained: number;
    /** Requests the decision model was asked before the pass, per closed operation. */
    readonly asked?: Readonly<Record<string, number>>;
  };
  /**
   * Where the closed questions of topic planning are judged (change
   * `dream-closed-questions`): `here` on the dream owner's device,
   * `elsewhere` on another device, `unbound` on a brain with no owner
   * (nothing is decided). Absent where topic planning did not run.
   */
  readonly judgment?: "here" | "elsewhere" | "unbound";
  /**
   * The windows of a live pass on a brain served from the store (change
   * `dream-replay`): how many this pass evaluated and covered, the newest
   * covered day after it, how many are still behind, and the window it
   * stopped at (a gap, the budget). Absent on every other pass.
   */
  readonly windows?: {
    readonly evaluated: number;
    readonly covered: string | null;
    readonly behind: number;
    readonly open: string | null;
    /** The pass ran no window: the release that made this device the owner has not synced. */
    readonly outcome?: "waiting-for-sync";
  };
  /**
   * Sub-operations the dream pass attempted but could not fully
   * verify. Empty on every clean run; populated by future
   * uncertainty-surfacing paths (v0.10.16).
   */
  readonly uncertain: ReadonlyArray<DreamUncertainEntry>;
  /**
   * Signal clusters held back from promotion by the self-approval
   * guardrail (v0.10.16). Empty when no cluster missed a threshold,
   * or when the guardrail is configured at default values that
   * match pre-v0.10.16 behaviour.
   */
  readonly quarantined: ReadonlyArray<DreamQuarantinedEntry>;
  /**
   * Deterministic pre-dream intent review over active signal clusters.
   * This is audit data for the two-stage gate: intent review explains
   * whether a cluster is ready for the existing main dream review,
   * needs more evidence, or is blocked by conflicting signals.
   */
  readonly intent_reviews: ReadonlyArray<BrainIntentReviewEntry>;
  /**
   * Brain Integrity Suite (v0.12.0). Retires the dream pass planned
   * but declined to execute because the source preference's evidence
   * count fell below `retire.confirmed_evidence_min_threshold`. Empty
   * when the config field is absent (the default).
   */
  readonly gated_retires: ReadonlyArray<DreamGatedRetireEntry>;
  /**
   * Near-duplicate defense (t_acab97de): active preferences that resemble
   * a context-driven retire of this run (`superseded-by-context`,
   * `rebutted`, `quarantine-violated`, `user-rejected`), excluding
   * siblings of a retire the confirmed-evidence gate holds back (on a dry
   * run, one it would hold back). Advisory only: nothing here is retired. Absent
   * when `near_duplicate_retire_siblings_enabled` is off or the list is
   * empty, so an un-opted-in summary stays byte-identical.
   */
  readonly retire_siblings?: ReadonlyArray<RetireSibling>;
  /**
   * Outcome-regression findings (t_d478df53): confirmed preferences
   * whose recent applied events co-occur with failure outcomes. The
   * confidence penalty is already applied in this run's refresh; the
   * list is the explainable staging surface. Empty on outcome-free
   * vaults.
   */
  readonly outcome_regressions: ReadonlyArray<DreamOutcomeRegression>;
  /**
   * Multi-phase dream pipeline (Brain lifecycle suite, Feature 2).
   * Ordered per-phase summaries (close, reconcile, synthesize, heal,
   * log) for a changed run; empty on a no-op run. Additive: existing
   * fields are unchanged.
   */
  readonly phases: ReadonlyArray<DreamPhaseSummary>;
  /**
   * Count-triggered fact rollup ladder (knowledge-intake-and-
   * consolidation, S3). Fired rungs this run, each carrying its counter
   * reset and one needs-llm-step rollup envelope. Empty when no rung
   * crossed its threshold, keeping a below-threshold run byte-identical.
   */
  readonly rollups: ReadonlyArray<RollupLadderEntry>;
  /**
   * Deterministic salience gate over the fold set the rollup ladder
   * counts (salience-lifecycle-enrichment, unit 1). Always present:
   * `threshold: null` says the gate was ABSENT, which a missing field
   * could not distinguish from a gate that excluded nothing. Every
   * excluded fact is named here with its score - the gate never drops
   * anything silently.
   */
  readonly salience_gate: SalienceGateVerdict;
  /**
   * Reconcile-phase domain classification (Brain lifecycle suite,
   * Feature 3). Contradictions that stayed unresolved, each tagged with
   * a domain. Source-freshness contradictions that auto-resolved are
   * NOT listed here (they are recorded as `reconcile` log events on a
   * changed run). The legacy `contradictions` field remains a derived
   * topic-only view for back-compat.
   */
  readonly open_questions: ReadonlyArray<DreamOpenQuestion>;
  /** Snapshot file (absent on a no-op run). */
  readonly snapshot_path?: string;
  /** Log file the run summary landed in (absent on a no-op run). */
  readonly log_path?: string;
  /** True iff the run was a dry-run (no on-disk mutations performed). */
  readonly dry_run?: boolean;
}

/**
 * Per-run overrides for the dream gates that otherwise live in
 * `Brain/_brain.yaml` (no-dead-ends, Unit E). An override applies to the
 * one run it is passed to and is NEVER written back, so a targeted pass
 * needs no config edit and no remembering to revert: the stored
 * configuration is byte-identical after a run that overrode it.
 *
 * Deliberately a named field per gate rather than a general config
 * overlay. An audit of the `dream:` and `retire:` blocks found exactly one
 * boolean gate an operator flips to steer a pass
 * (`dream.heal_enrich_enabled`); `retire.confirmed_evidence_min_threshold`
 * is a numeric evidence floor, not a phase switch, and is deliberately
 * absent. A general overlay would let any resolved key be replaced for one
 * run - far more surface than the one switch that motivated this - and the
 * design doc records the narrow form as the default choice.
 */
export interface DreamGateOverrides {
  /**
   * Overrides `dream.heal_enrich_enabled` for this run only. `true` runs
   * the opt-in heal enrichment on a vault whose config leaves it off;
   * `false` skips it on a vault whose config turns it on. Omitted: the
   * configured value decides, exactly as before.
   */
  readonly heal_enrich?: boolean;
}

/** What the front door of a live pass did with the closed questions. */
export interface ClosedQuestionsRun {
  /** Items produced. */
  readonly produced: number;
  /** Subjects production did not reach before the deadline. */
  readonly left: number;
  /** Requests sent to the decision model, per closed operation. */
  readonly asked: Readonly<Record<string, number>>;
  /** Items answered in enforce. */
  readonly answered: number;
  /** The launched agent's part (change `dream-launched-agent`): whether a session ran, or why not. */
  readonly agent?: {
    readonly status: "ran" | "skipped";
    readonly reason?: string;
    readonly answered: number;
  };
}

/** The session adapter turns of one log, declared by the reading pass. */
export type DreamBoardSessionRole = "user" | "assistant" | "system" | "tool" | "meta";

/** How a card's project was found, in the board's vocabulary. */
export type DreamBoardProjectVia = "linked" | "repository" | "explicit";

/** One turn of a session transcript, as the board reads it. */
export interface DreamBoardSourceTurn {
  readonly index: number;
  readonly role: DreamBoardSessionRole;
  readonly text: string;
  readonly inserted?: true;
  readonly sidechain?: true;
  readonly agentId?: string;
}

/** The turns of one session's log, as the session adapters read them. */
export interface BoardSessionRead {
  readonly adapter: string;
  readonly turns: ReadonlyArray<DreamBoardSourceTurn>;
}

/** Every log of this machine that names one session, as read. */
export interface BoardSessionLogs {
  readonly logs: ReadonlyArray<BoardSessionRead>;
  readonly whole: boolean;
}

/** One admitted log read whole before the pass. */
export interface DreamBoardOfferLog {
  readonly path: string;
  readonly readPath?: string;
  readonly size?: number;
  readonly session: string;
  readonly runtime: string;
  readonly project: string | null;
  readonly projectVia: DreamBoardProjectVia | null;
  readonly turns: ReadonlyArray<DreamBoardSourceTurn>;
}

/** One pointed log, as its board item's apply reads it. */
export type DreamBoardPointedLog =
  | {
      readonly size: number;
      readonly hash: string;
      readonly adapter: string;
      readonly turns: ReadonlyArray<DreamBoardSourceTurn>;
    }
  | { readonly changed: true; readonly unreached?: true };

/** What the board step is handed: this machine's session logs, read before the pass. */
export interface BoardDreamReads {
  readonly storeId: string;
  readonly admitted: number;
  readonly withheld: number;
  readonly sessions: ReadonlyMap<string, BoardSessionLogs>;
  readonly logs?: ReadonlyArray<DreamBoardOfferLog>;
  readonly applied?: ReadonlyMap<string, DreamBoardPointedLog>;
  readonly pointed?: ReadonlyMap<string, boolean>;
}

/** A progress stage a tail step reports as: start, done, or stopped at the deadline. */
export interface TailStage {
  start(): void;
  done(): void;
  /** The step stopped at the pass's deadline (or an abort): `error` is the checkpoint's throw. */
  stopped(error: unknown): void;
}

export interface DreamQueuePass {
  readonly queue: DreamQueue;
  produced: number;
  applied: number;
  /** Closed-question answers topic planning applied that decided nothing. */
  abstained: number;
  /** What the front door produced and asked before the pass (`decide-auto.ts`). */
  readonly front?: ClosedQuestionsRun;
  readonly warnings: DreamWarning[];
}

/** The host heal-enrichment operation the pass receives. */
export type DreamHealEnrichment = (
  vault: string,
  options: {
    readonly safeguard?: import("../brain/policy/index.ts").Safeguard;
    readonly onProgress?: import("../brain/progress.ts").ProgressSink;
  },
) => { readonly scanned: number; readonly enriched: number; readonly pages: ReadonlyArray<string> };

export interface DreamPassStages {
  readonly topics: TailStage;
  readonly view: TailStage;
}

/** One step of the dream pass's hand-over: the board, topic and view steps arrive as a list. */
export interface DreamPassStep {
  readonly name: string;
  /**
   * Wraps the queue's apply of accepted answers at the top of a live pass;
   * it calls `applyAccepted` exactly once. The pass applies them once
   * whether or not any step wraps the apply.
   */
  readonly beforePass?: (context: {
    readonly opts: DreamOptions;
    readonly applyAccepted: () => void;
  }) => void;
  run(context: {
    readonly summary: DreamRunSummary;
    readonly opts: DreamOptions;
    readonly vault: string | null;
    readonly store: StoreHandle | null;
    readonly owned: boolean;
    readonly queue: DreamQueuePass | null;
    readonly stages: DreamPassStages;
  }): DreamRunSummary;
}

/** The host inputs of a live dream pass, supplied by host or entry code. */
export interface DreamHost {
  readonly passSteps: ReadonlyArray<DreamPassStep>;
  readonly healEnrichment: DreamHealEnrichment;
  readonly boardHost: BoardHost;
  /** Opens the batch the pass writes its confidence receipts through. */
  readonly openReceiptBatch: (vault: string) => DreamReceiptBatch;
  /** Collects the garbage one step of the pass left before the next one reads. */
  readonly collectBetweenSteps: () => void;
  /** Writes one warning line where the entry reports its warnings. */
  readonly writeWarning: (line: string) => void;
}

/** The receipts of one pass, written against one read of the ledger. */
export interface DreamReceiptBatch {
  append(input: {
    readonly subject: string;
    readonly before: string;
    readonly after: string;
    readonly confidenceDelta: number | null;
    readonly actor: string;
    readonly rationale: string;
    readonly reasonCode: string;
    readonly ts: string;
    readonly configPath: string;
  }): unknown;
}

/** The members of {@link DreamHost} that are functions. */
const HOST_OPERATIONS: ReadonlyArray<keyof DreamHost> = [
  "healEnrichment",
  "openReceiptBatch",
  "collectBetweenSteps",
  "writeWarning",
];

/** Raised before any write when a heal-enrichment step got no operation. */
export class DreamHealEnrichmentMissingError extends MissingOperationError {
  override readonly name = "DreamHealEnrichmentMissingError";
  constructor() {
    super("the heal-enrichment step requires its host operation");
  }
}

/** `operation`, or an explicit refusal before any write. */
export function requireHealEnrichment(
  operation: DreamHealEnrichment | undefined,
): DreamHealEnrichment {
  if (operation === undefined) throw new DreamHealEnrichmentMissingError();
  return operation;
}

/** Raised before any write when a live dream pass got no host record. */
export class DreamHostMissingError extends MissingOperationError {
  override readonly name = "DreamHostMissingError";
  constructor() {
    super("a live dream pass requires its pass steps and heal-enrichment operations");
  }
}

/** `host`, or an explicit refusal before any write. */
export function requireDreamHost(host: DreamHost | undefined): DreamHost {
  if (host === undefined) throw new DreamHostMissingError();
  requirePolicyOperations(host, HOST_OPERATIONS, "a live dream pass");
  requireOperationFacts(host, ["passSteps", "boardHost"], "a live dream pass");
  return host;
}

/** What a pass takes from its caller beside its host record: a live pass and a dry run alike. */
export type DreamOperations = RulesDreamPassGroup & DreamScanOperations & PolicyDreamSettingsGroup;

/** The members of a pass that are functions; `BAND_RANK` is a table and is checked on its own. */
const PASS_MEMBERS: Readonly<Record<Exclude<keyof DreamOperations, "BAND_RANK">, true>> = {
  ...DREAM_SCAN_MEMBERS,
  applySelfApprovalGuardrail: true,
  computeConfidence: true,
  computeLessons: true,
  isExpired: true,
  isRetiredEntry: true,
  loadBrainConfig: true,
  loadPreference: true,
  matchEvidenceForSlug: true,
  moveToRetired: true,
  planRetireSiblings: true,
  planSignalArchive: true,
  preferenceFromStoreEntry: true,
  preferencePageProse: true,
  preferencesStoreOnly: true,
  privateEvidenceCounts: true,
  readEvidenceDays: true,
  rebandConfidence: true,
  regenerateActiveQuiet: true,
  regenerateLessonsQuiet: true,
  resolveGuardrails: true,
  retireSiblingPool: true,
  routeSignalState: true,
  signalsStoreOnly: true,
  storePagesIn: true,
  storePreferenceEntry: true,
  wouldRewritePreference: true,
  writePreferenceTxn: true,
  writeStoreSignalStates: true,
};

/** `operations`, or the refusal that names the member a pass of `consumer` lacks, before any write. */
export function requireDreamOperations(
  operations: DreamOperations | undefined,
  consumer: string,
): DreamOperations {
  requirePolicyOperations(operations, Object.keys(PASS_MEMBERS), consumer);
  requireOperationFacts(operations, ["BAND_RANK"], consumer);
  return operations!;
}

export interface DreamOptions {
  /** The rules and settings operations of the pass (`loadDreamOperations`). */
  readonly operations: DreamOperations;
  /** The policy operations the module reads from its caller. */
  readonly policy: import("../rules/index.ts").RuleCallerPort;
  /** Platform directories of the host, for preference and digest reads. */
  readonly platformDirsEnv: PlatformDirsEnv;
  /** The warning sink of the caller for the permissions document read. */
  readonly warn?: ((path: string, field: string, message: string) => void) | undefined;
  /**
   * The machine config whose brain store the topic planning and the view
   * render at the end of the pass use (absent: the process's own).
   */
  readonly configPath: string;
  /**
   * What the asynchronous front door (`decide-auto.ts`) produced and asked
   * before the pass (change `dream-closed-questions`, design D1), carried
   * into the summary's `model_work`. Absent (sync callers, dry runs,
   * previews, another device): nothing was produced or asked.
   */
  readonly closedQuestions?: ClosedQuestionsRun;
  /**
   * This machine's session logs as the board's step needs them, read before
   * the pass (`readBoardDreamLogs`, change task-board): the session adapters
   * read asynchronously and the pass is synchronous. Absent: the step checks
   * no relayed quote and counts no log.
   */
  readonly boardReads?: BoardDreamReads;
  /** Wall clock for the run. Defaults to `new Date()`. */
  readonly now?: Date;
  /** When true, compute the plan but make no writes. */
  readonly dryRun?: boolean;
  /**
   * Identity of the agent invoking dream. Compared against
   * `Brain/_brain.yaml.primary_agent`; mismatch emits a
   * `non-primary-dream-run` warning and tags the dream summary log
   * event with `non_primary_agent: <name>`. When unset, the warning
   * never fires (back-compat with callers that have not been
   * threaded yet); the CLI always provides the value.
   */
  readonly agentName?: string;
  /**
   * May the caller read the page at this vault-relative path at its
   * reach? ANDed into the link-candidate filter beside the owner scope, so
   * a page withheld from the caller is not offered as a citation target
   * nor counted in the manifest's total, exactly as an absent page. The
   * MCP handler binds it to `readableAtContextReach(ctx)`; absent (the
   * CLI) filters nothing beyond the owner scope.
   */
  readonly readable?: (rel: string) => boolean;
  /**
   * Cooperative deadline (t_06784b8d). Checkpointed at exactly five
   * points, in order: entry, before the pre-run snapshot, before the
   * first mutation, after the mutation writes, and immediately before
   * the workrun is finalised. The last one (no-dead-ends, Unit E) covers
   * the tail that used to run unguarded - the log events, the rollup
   * ledger write, snapshot pruning and the active/lessons regeneration.
   * A tripped guard on the mutation path leaves the durable workrun
   * dangling, which is exactly the integrity contract - the next
   * pass spots and reports it.
   */
  readonly safeguard?: import("../brain/policy/index.ts").Safeguard;
  /**
   * Live progress observer (nothing-runs-unwatched, U1). Optional, and
   * its absence means nobody asked - the pass behaves exactly as before.
   * Emitted at the same boundaries `safeguard` is checked at, because a
   * run worth guarding with a deadline is a run worth reporting on.
   */
  readonly onProgress?: import("../brain/progress.ts").ProgressSink;
  /**
   * Time budget of the view render at the end of the pass, in
   * milliseconds (default `VIEW_DREAM_BUDGET_MS`); pages it does not reach
   * are deferred to the next pass and counted in `view.deferred`.
   */
  readonly viewBudgetMs?: number;
  /**
   * Per-run gate overrides (no-dead-ends, Unit E). Additive: omitted, the
   * run reads every gate from `Brain/_brain.yaml` exactly as before.
   */
  readonly gates?: DreamGateOverrides;
  /**
   * Dry run only: plan over the records this vault-relative path test
   * admits, as if the others were absent. A preview answered to a caller
   * below local reach clusters, counts and routes only the signals,
   * preferences and retired records that caller may read, so a withheld
   * record moves no topic, count or decision in the projection. A real
   * pass always plans over the whole vault, so passing this without
   * `dryRun: true` throws `DreamPreviewReadableError`.
   */
  readonly previewReadable?: (rel: string) => boolean;
  /**
   * Whether the summary carries `retire_siblings`. Omitted, it resolves
   * `near_duplicate_retire_siblings_enabled` from the default config; a
   * caller with its own config path (the MCP server) resolves it there.
   */
  readonly retireSiblingsEnabled?: boolean;
  /**
   * Receives every preference of the pass's full Brain scan, before any
   * `previewReadable` filter, so a caller that needs the same records after
   * the pass (the review-candidates projection) reuses this read instead of
   * walking `Brain/` a second time.
   */
  readonly onScanPreferences?: (
    preferences: ReadonlyArray<import("./dream-plan.ts").PreferenceRecord>,
  ) => void;
}
