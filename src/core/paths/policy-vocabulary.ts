/**
 * Pure policy vocabulary and defaults. These facts live in the kernel so
 * portable modules can take them through the paths door without loading
 * the policy module's implementation leaves.
 */

// ----- Rule character caps --------------------------------------------------

/** Default character cap of the standing-rules file. */
export const STANDING_RULES_MAX_CHARS_DEFAULT = 4000;
/** Floor below which a configured standing-rules cap is refused. */
export const STANDING_RULES_MAX_CHARS_MIN = 200;
/** Ceiling above which a configured standing-rules cap is refused. */
export const STANDING_RULES_MAX_CHARS_MAX = 100_000;

/** Default character cap of the scoped-rules files. */
export const SCOPED_RULES_MAX_CHARS_DEFAULT = 2000;
/** Floor below which a configured scoped-rules cap is refused. */
export const SCOPED_RULES_MAX_CHARS_MIN = 200;
/** Ceiling above which a configured scoped-rules cap is refused. */
export const SCOPED_RULES_MAX_CHARS_MAX = STANDING_RULES_MAX_CHARS_MAX;

// ----- Recoverability vocabulary --------------------------------------------

/** What a recovery point is worth for one operation. */
export const RECOVERABILITY_STATE = Object.freeze({
  covered: "covered",
  partial: "partial",
  unproven: "unproven",
  nothingAtRisk: "nothing_at_risk",
} as const);

export type RecoverabilityState = (typeof RECOVERABILITY_STATE)[keyof typeof RECOVERABILITY_STATE];

/** Every state, in declaration order. */
export const RECOVERABILITY_STATES: ReadonlyArray<RecoverabilityState> = Object.freeze([
  RECOVERABILITY_STATE.covered,
  RECOVERABILITY_STATE.partial,
  RECOVERABILITY_STATE.unproven,
  RECOVERABILITY_STATE.nothingAtRisk,
]);

export function isRecoverabilityState(value: unknown): value is RecoverabilityState {
  return (
    typeof value === "string" && (RECOVERABILITY_STATES as ReadonlyArray<string>).includes(value)
  );
}

/** The regions a recovery point can cover. */
export const RECOVERY_COVERAGE = Object.freeze({
  brainTopLevel: "brain_top_level",
  derivedStore: "derived_store",
} as const);

export type RecoveryCoverage = (typeof RECOVERY_COVERAGE)[keyof typeof RECOVERY_COVERAGE];

/** Every coverage token, in declaration order. */
export const RECOVERY_COVERAGES: ReadonlyArray<RecoveryCoverage> = Object.freeze([
  RECOVERY_COVERAGE.brainTopLevel,
  RECOVERY_COVERAGE.derivedStore,
]);

export function isRecoveryCoverage(value: unknown): value is RecoveryCoverage {
  return typeof value === "string" && (RECOVERY_COVERAGES as ReadonlyArray<string>).includes(value);
}

/** Why some destroyed region cannot be proved recoverable. */
export const RECOVERABILITY_BLOCKER = Object.freeze({
  noRecoveryPoint: "no_recovery_point",
  outsideBrainRoot: "outside_brain_root",
  snapshotExcludedEntry: "snapshot_excluded_entry",
  derivedStoreNotArchived: "derived_store_not_archived",
  brainRecordsInStore: "brain_records_in_store",
} as const);

export type RecoverabilityBlocker =
  (typeof RECOVERABILITY_BLOCKER)[keyof typeof RECOVERABILITY_BLOCKER];

/** Every blocker token, in declaration order. */
export const RECOVERABILITY_BLOCKERS: ReadonlyArray<RecoverabilityBlocker> = Object.freeze([
  RECOVERABILITY_BLOCKER.noRecoveryPoint,
  RECOVERABILITY_BLOCKER.outsideBrainRoot,
  RECOVERABILITY_BLOCKER.snapshotExcludedEntry,
  RECOVERABILITY_BLOCKER.derivedStoreNotArchived,
  RECOVERABILITY_BLOCKER.brainRecordsInStore,
]);

export function isRecoverabilityBlocker(value: unknown): value is RecoverabilityBlocker {
  return (
    typeof value === "string" && (RECOVERABILITY_BLOCKERS as ReadonlyArray<string>).includes(value)
  );
}

/** What an operation declares it will destroy. */
export interface DestructiveBlastRadius {
  readonly brainTopLevel?: boolean;
  readonly snapshotExcludedEntries?: boolean;
  readonly outsideBrainRoot?: boolean;
  readonly derivedStore?: boolean;
}

/** The facts the classification reads. */
export interface RecoverabilityFacts {
  readonly recoveryPoint: boolean;
  readonly blastRadius: DestructiveBlastRadius;
  readonly derivedStoreArchived?: boolean;
  readonly brainInStore?: boolean;
}

/** One verdict. */
export interface RecoverabilityVerdict {
  readonly state: RecoverabilityState;
  readonly coverage: ReadonlyArray<RecoveryCoverage>;
  readonly blockers: ReadonlyArray<RecoverabilityBlocker>;
}

const NOTHING_AT_RISK: RecoverabilityVerdict = Object.freeze({
  state: RECOVERABILITY_STATE.nothingAtRisk,
  coverage: Object.freeze([]),
  blockers: Object.freeze([]),
});

function reachesNothing(radius: DestructiveBlastRadius): boolean {
  return (
    radius.brainTopLevel !== true &&
    radius.snapshotExcludedEntries !== true &&
    radius.outsideBrainRoot !== true &&
    radius.derivedStore !== true
  );
}

export function classifyRecoverability(facts: RecoverabilityFacts): RecoverabilityVerdict {
  const radius = facts.blastRadius;
  if (reachesNothing(radius)) return NOTHING_AT_RISK;

  const archivedStore = facts.recoveryPoint && facts.derivedStoreArchived === true;

  const brainInStore = facts.brainInStore === true;
  const coverage: RecoveryCoverage[] = [];
  if (facts.recoveryPoint && radius.brainTopLevel === true && !brainInStore) {
    coverage.push(RECOVERY_COVERAGE.brainTopLevel);
  }
  if (archivedStore && radius.derivedStore === true) {
    coverage.push(RECOVERY_COVERAGE.derivedStore);
  }

  const blockers: RecoverabilityBlocker[] = [];
  if (!facts.recoveryPoint) blockers.push(RECOVERABILITY_BLOCKER.noRecoveryPoint);
  if (radius.outsideBrainRoot === true) blockers.push(RECOVERABILITY_BLOCKER.outsideBrainRoot);
  if (radius.snapshotExcludedEntries === true) {
    blockers.push(RECOVERABILITY_BLOCKER.snapshotExcludedEntry);
  }
  if (radius.derivedStore === true && !archivedStore) {
    blockers.push(RECOVERABILITY_BLOCKER.derivedStoreNotArchived);
  }
  if (radius.brainTopLevel === true && brainInStore) {
    blockers.push(RECOVERABILITY_BLOCKER.brainRecordsInStore);
  }

  return Object.freeze({
    state: decideState(coverage.length, blockers.length),
    coverage: Object.freeze(coverage.toSorted()),
    blockers: Object.freeze(blockers.toSorted()),
  });
}

function decideState(covered: number, blocked: number): RecoverabilityState {
  if (blocked === 0) return RECOVERABILITY_STATE.covered;
  if (covered === 0) return RECOVERABILITY_STATE.unproven;
  return RECOVERABILITY_STATE.partial;
}

export const DEFAULT_DESTRUCTIVE_BLAST_RADIUS: DestructiveBlastRadius = Object.freeze({
  brainTopLevel: true,
});

// ----- Guardrail defaults ---------------------------------------------------

export const BRAIN_GUARDRAIL_DEFAULTS = Object.freeze({
  promotion_min_signals: 1,
  promotion_min_distinct_agents: 1,
  promotion_min_age_days: 0,
  instruction_file_max_lines: 200,
  untrusted_source_delimiting: false,
  derived_fact_synthesis: false,
  provenance_trust_ordering: false,
  owner_scoped_facts: false,
  marker_writeback: false,
  ambient_writeback: true,
  ambient_ttl_days: 0,
}) as {
  readonly promotion_min_signals: number;
  readonly promotion_min_distinct_agents: number;
  readonly promotion_min_age_days: number;
  readonly instruction_file_max_lines: number;
  readonly untrusted_source_delimiting: boolean;
  readonly derived_fact_synthesis: boolean;
  readonly provenance_trust_ordering: boolean;
  readonly owner_scoped_facts: boolean;
  readonly marker_writeback: boolean;
  readonly ambient_writeback: boolean;
  readonly ambient_ttl_days: number;
};

// ----- Active defaults ------------------------------------------------------

export const MOST_APPLIED_WINDOW_DAYS_DEFAULT = 30;
export const MOST_APPLIED_LIMIT_DEFAULT = 10;

// ----- Session defaults -----------------------------------------------------

export const BRAIN_SESSIONS_DEFAULTS = Object.freeze({
  ignore_patterns: Object.freeze([]) as ReadonlyArray<string>,
  stateless_patterns: Object.freeze([]) as ReadonlyArray<string>,
  ignore_message_patterns: Object.freeze([]) as ReadonlyArray<string>,
}) as {
  readonly ignore_patterns: ReadonlyArray<string>;
  readonly stateless_patterns: ReadonlyArray<string>;
  readonly ignore_message_patterns: ReadonlyArray<string>;
};

export function resolveSessions(cfg: {
  readonly sessions?: {
    readonly ignore_patterns?: ReadonlyArray<string>;
    readonly stateless_patterns?: ReadonlyArray<string>;
    readonly ignore_message_patterns?: ReadonlyArray<string>;
  };
}): {
  readonly ignore_patterns: ReadonlyArray<string>;
  readonly stateless_patterns: ReadonlyArray<string>;
  readonly ignore_message_patterns: ReadonlyArray<string>;
} {
  const block = cfg.sessions;
  if (block === undefined) return BRAIN_SESSIONS_DEFAULTS;
  return Object.freeze({
    ignore_patterns: Object.freeze([...(block.ignore_patterns ?? [])]) as ReadonlyArray<string>,
    stateless_patterns: Object.freeze([
      ...(block.stateless_patterns ?? []),
    ]) as ReadonlyArray<string>,
    ignore_message_patterns: Object.freeze([
      ...(block.ignore_message_patterns ?? []),
    ]) as ReadonlyArray<string>,
  });
}

// ----- Lessons defaults -----------------------------------------------------

export const LESSONS_PROMOTION_SCOPES_CONFIG_KEY = "lessons.promotion.scopes";

export const LESSONS_PROMOTION_SCOPES_ORIGIN = Object.freeze({
  env: "env",
  config: "config",
  absent: "absent",
} as const);
export type LessonsPromotionScopesOrigin =
  (typeof LESSONS_PROMOTION_SCOPES_ORIGIN)[keyof typeof LESSONS_PROMOTION_SCOPES_ORIGIN];

export const LESSONS_HALF_LIFE_DAYS_DEFAULT = 30;
export const LESSONS_HALF_LIFE_DAYS_MIN = 1;
export const LESSONS_HALF_LIFE_DAYS_MAX = 365;
export const LESSONS_CORROBORATION_MIN_DEFAULT = 2;
export const LESSONS_CORROBORATION_MIN_MIN = 1;
export const LESSONS_CORROBORATION_MIN_MAX = 100;
export const LESSONS_LIMIT_DEFAULT = 20;
export const LESSONS_LIMIT_MIN = 1;
export const LESSONS_LIMIT_MAX = 200;

// ----- Write-approval vocabulary --------------------------------------------

export const WRITE_APPROVAL_ENABLED_CONFIG_KEY = "write_approval.enabled";
export const WRITE_APPROVAL_ENABLED_ENV_KEY = "OPEN_SECOND_BRAIN_WRITE_APPROVAL_ENABLED";
export const WRITE_APPROVAL_NOTES_CONFIG_KEY = "write_approval.notes";
export const WRITE_APPROVAL_NOTES_ENV_KEY = "OPEN_SECOND_BRAIN_WRITE_APPROVAL_NOTES_ENABLED";
export const WRITE_APPROVAL_INGEST_CONFIG_KEY = "write_approval.ingest";
export const WRITE_APPROVAL_INGEST_ENV_KEY = "OPEN_SECOND_BRAIN_WRITE_APPROVAL_INGEST_ENABLED";

export const REVIEW_LANE = Object.freeze({
  signals: "signals",
  notes: "notes",
  ingest: "ingest",
} as const);

export type ReviewLane = (typeof REVIEW_LANE)[keyof typeof REVIEW_LANE];

export const REVIEW_LANES: ReadonlyArray<ReviewLane> = Object.freeze([
  REVIEW_LANE.signals,
  REVIEW_LANE.notes,
  REVIEW_LANE.ingest,
]);

export function isReviewLane(value: unknown): value is ReviewLane {
  return typeof value === "string" && (REVIEW_LANES as ReadonlyArray<string>).includes(value);
}

/** The operator key that makes the resolved identity authoritative for writes. */
export const OWNER_SCOPE_WRITES_KEY = "integrity.owner_scope_writes";
