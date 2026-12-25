/**
 * Pure policy vocabulary and defaults. These facts live in the kernel so
 * portable modules can take them through the paths door without loading
 * the policy module's implementation leaves.
 */

import { BrainConfigError } from "./policy-errors.ts";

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

// ----- Note write vocabulary ----------------------------------------------

/** What to do when the target path is already occupied. */
export const CREATE_NOTE_IF_EXISTS = Object.freeze(["refuse", "skip"] as const);

/** Policy for an occupied target; `refuse` is the default and the pre-existing behaviour. */
export type CreateNoteIfExists = (typeof CREATE_NOTE_IF_EXISTS)[number];

/**
 * Registry code for a vault whose Brain config does not load, resolved
 * at module scope so registry drift fails at import rather than inside
 * the refusal it was meant to explain (same rule as the write binding's
 * own exit).
 */
export const NOTE_CONFIG_INVALID_CODE = "config-invalid";

/**
 * The six operations. `rename` and `move` are one relocation under the
 * hood and are kept apart at the surface deliberately: a caller that
 * meant to change a note's NAME and accidentally changed its FOLDER has
 * made a mistake no path check would catch, because both spellings are
 * perfectly legal destinations. Declaring which one was intended lets the
 * other be refused. The folder actions (`move-folder`, `rename-folder`)
 * split the same way at folder granularity - see
 * the notes module, the file that runs them - so a caller that
 * meant to rename a folder and accidentally moved it across parents is
 * caught by the same discipline instead of by the consequences.
 */
export const NOTE_LIFECYCLE_ACTION = Object.freeze({
  /** Change the filename, keeping the note in its directory. */
  rename: "rename",
  /** Change the directory, keeping the filename. */
  move: "move",
  /** Displace the note under {@link NOTE_ARCHIVE_ROOT}, path mirrored. */
  archive: "archive",
  /** Remove the note. The one operation here that destroys bytes. */
  delete: "delete",
  /**
   * Move a whole folder under a destination parent. A file action
   * (`rename`/`move`/`archive`/`delete`) refuses a folder subject, and
   * this action runs in `folder-lifecycle.ts` of the notes module.
   */
  moveFolder: "move-folder",
  /**
   * Rename a whole folder within its parent. Split from `move-folder`
   * for the same reason `rename` is split from `move`.
   */
  renameFolder: "rename-folder",
} as const);

/** Closed union over {@link NOTE_LIFECYCLE_ACTION}. */
export type NoteLifecycleAction =
  (typeof NOTE_LIFECYCLE_ACTION)[keyof typeof NOTE_LIFECYCLE_ACTION];

/** Membership list, least destructive first. */
export const NOTE_LIFECYCLE_ACTIONS: ReadonlyArray<NoteLifecycleAction> = Object.freeze(
  Object.values(NOTE_LIFECYCLE_ACTION),
);

/**
 * `unknown` rather than `string`: the value arrives as an untyped MCP
 * argument or a raw CLI positional, and the vocabulary census probes
 * every guard with `null`, `42` and `{}`.
 */
export function isNoteLifecycleAction(value: unknown): value is NoteLifecycleAction {
  return (
    typeof value === "string" && (NOTE_LIFECYCLE_ACTIONS as ReadonlyArray<string>).includes(value)
  );
}

/**
 * Upper bound on operations in a single batch. Each committed operation
 * performs synchronous file I/O (read + atomic temp-file + rename), which
 * blocks the event loop for the duration of the whole batch; an unbounded
 * batch would let one caller stall the server. 100 is comfortably above any
 * legitimate batch while capping the worst-case blocking window.
 */
export const MAX_BATCH_OPERATIONS = 100;

/**
 * What a request receipt says about the call that returned it:
 * - `applied`: this call committed the batch and recorded the ID.
 * - `duplicate`: the ID was already recorded with the same payload; this
 *   call wrote nothing and every other result field is the retained
 *   receipt of the call that committed.
 * - `concurrent_duplicate`: this call committed the batch, but a concurrent
 *   call recorded the same ID with the same payload between this call's
 *   consult and its record. Both calls' writes landed; the result fields
 *   are this call's own.
 * - `payload_conflict`: this call committed the batch - its writes landed
 *   and the result fields are this call's own - but a concurrent call
 *   recorded the same ID with a DIFFERENT payload between this call's
 *   consult and its record. The ID stays bound to that other payload, so
 *   this call's receipt was not recorded and a retry under the same ID is
 *   refused as a mismatch. Never retry this batch under a new ID: it is
 *   already applied.
 */
export const WRITE_BATCH_RECEIPT_STATUS = Object.freeze({
  applied: "applied",
  duplicate: "duplicate",
  concurrent_duplicate: "concurrent_duplicate",
  payload_conflict: "payload_conflict",
} as const);

export type WriteBatchReceiptStatus =
  (typeof WRITE_BATCH_RECEIPT_STATUS)[keyof typeof WRITE_BATCH_RECEIPT_STATUS];

/**
 * What a recorded write did to its target. Closed vocabulary: the three
 * mutations the note seams perform, plus `revert`, which the per-agent
 * revert writes when it restores a before-image. `revert` is
 * declared HERE rather than added later on purpose - a restore is a write
 * like any other and must be attributable and itself revertible, so the
 * vocabulary that admits it is the vocabulary the reader already knows.
 */
export const NOTE_WRITE_OP = Object.freeze({
  create: "create",
  update: "update",
  append: "append",
  revert: "revert",
} as const);

export type NoteWriteOp = (typeof NOTE_WRITE_OP)[keyof typeof NOTE_WRITE_OP];

/** The operations, in declaration order; the membership half of the trio. */
export const NOTE_WRITE_OPS: ReadonlyArray<NoteWriteOp> = Object.freeze(
  Object.values(NOTE_WRITE_OP),
);

/** True when `value` is a member of {@link NOTE_WRITE_OP}. */
export function isNoteWriteOp(value: unknown): value is NoteWriteOp {
  return typeof value === "string" && (NOTE_WRITE_OPS as ReadonlyArray<string>).includes(value);
}

/**
 * The advisory-registry code a STAGED receipt names (see
 * `../diagnostics.ts`); it resolves to the queue command that publishes
 * the staged write. One spelling here so the CLI and MCP renderers
 * cannot drift.
 */
export const PENDING_STAGED_DIAGNOSTIC_CODE = "pending-staged";

// ----- How stale the derived index is ---------------------------------------

/**
 * The state of the search index at the moment a write call finished.
 *
 * There is no `current` member and that is a result, not an omission:
 * the refresh an applied write claims is detached, so at the instant
 * this evidence is read no run has landed yet - an index that exists is
 * stale with respect to a write that just happened, every time.
 * Declaring a member nothing can produce would be inviting a reader to
 * believe a write might have refreshed the index; the claim that a run
 * is IN FLIGHT travels on the report beside this evidence, never inside
 * it.
 *
 * `unchanged` is the plan-only counterpart, and it exists because that
 * argument has a premise: an index goes stale with respect to a write
 * THAT HAPPENED. A plan moved no byte and rewrote no spelling, so the
 * index describes the vault exactly as well after the call as before it,
 * and reporting `stale` there was a false statement about the one field
 * this vocabulary's honesty rests on. It is deliberately not named
 * `current`: the claim is only that THIS call did not age the index,
 * never that some earlier write did not.
 */
export const INDEX_EVIDENCE = Object.freeze({
  /** An index exists; its last pass predates this call and names the old path. */
  stale: "stale",
  /** An index exists and this call wrote nothing, so it is no staler. */
  unchanged: "unchanged",
  /** No index at the configured path, so it held no evidence either way. */
  absent: "absent",
  /** An index exists and could not be opened, or records no run instant. */
  unreadable: "unreadable",
} as const);

/** Closed union over {@link INDEX_EVIDENCE}. */
export type IndexEvidenceState = (typeof INDEX_EVIDENCE)[keyof typeof INDEX_EVIDENCE];

/** Membership list, in declaration order. */
export const INDEX_EVIDENCE_STATES: ReadonlyArray<IndexEvidenceState> = Object.freeze(
  Object.values(INDEX_EVIDENCE),
);

/** The parameter is `unknown`: the value arrives as an untyped payload. */
export function isIndexEvidenceState(value: unknown): value is IndexEvidenceState {
  return (
    typeof value === "string" && (INDEX_EVIDENCE_STATES as ReadonlyArray<string>).includes(value)
  );
}

// ----- What a write did about a detached refresh -----------------------------

/**
 * What a write did about a detached refresh of the derived index.
 *
 * Two tokens, and the difference between them is the honesty claim. A
 * write that CLAIMED a refresh has started the same claim-guarded
 * detached run the freshen-on-read path starts, and that run - not this
 * call - will bring the index around. `not_claimed` covers every case
 * where nothing was started; WHY nothing was started travels beside it
 * as {@link PostWriteRefreshClaim.refreshReason}, so a deliberate
 * config-off is never indistinguishable from a broken spawn. In every
 * refusal case the index evidence's next command remains the way the
 * index actually gets reconciled, which is exactly why the claim must
 * never read as a guarantee.
 */
export const INDEX_REFRESH = Object.freeze({
  /** A detached refresh run was started for this write and holds the freshen claim. */
  claimed: "claimed",
  /** No refresh was started; the reason is on `refresh_reason` beside this token. */
  notClaimed: "not_claimed",
} as const);

/** Closed union over {@link INDEX_REFRESH}. */
export type IndexRefresh = (typeof INDEX_REFRESH)[keyof typeof INDEX_REFRESH];

/** Membership list, in declaration order. */
export const INDEX_REFRESHES: ReadonlyArray<IndexRefresh> = Object.freeze(
  Object.values(INDEX_REFRESH),
);

/** The parameter is `unknown`: the value arrives as an untyped payload. */
export function isIndexRefresh(value: unknown): value is IndexRefresh {
  return typeof value === "string" && (INDEX_REFRESHES as ReadonlyArray<string>).includes(value);
}

/** Hard cap on artifact size - a note, not a payload dump. */
export const ARTIFACT_MAX_BYTES = 262_144;

/** Key under which the advisory rides a note-write result or MCP receipt. */
export const WRITE_PATH_ADVISORY_KEY = "path_advisory";

/** Label of the active vault in results merged over several vaults. */
export const LOCAL_ORIGIN = "local";

/** Shipped days a new preference stays on trial (`dream.unconfirmed_window_days`). */
export const UNCONFIRMED_WINDOW_DAYS_DEFAULT = 14;

// ----- Generated install output ----------------------------------------------

/**
 * Seconds a generated lifecycle hook entry may run before the host kills
 * it. Ten, because that is the value the shipped hook set
 * (`hooks/hooks.json`) and the grok generator both carried before this
 * block existed - so a vault that declares nothing regenerates exactly
 * the bytes it already has on disk.
 */
export const INSTALL_HOOK_TIMEOUT_SECONDS_DEFAULT = 10;

/**
 * One second is the floor. Zero is not "no timeout" in any host that
 * reads these entries - it is a hook that is killed before it can run -
 * and a negative number is not a duration at all.
 */
export const INSTALL_HOOK_TIMEOUT_SECONDS_MIN = 1;

/**
 * Ten minutes is the ceiling. Every hook in this tree runs inside a
 * session turn the operator is waiting on, so a larger number is a unit
 * error (milliseconds written where seconds belong) rather than an
 * intent, and accepting it would hang the host instead of the hook.
 */
export const INSTALL_HOOK_TIMEOUT_SECONDS_MAX = 600;

/**
 * The MCP tool-surface profile generated install content selects. `full`
 * is every tool advertised, which is what generated content selected
 * before this key existed.
 */
export const INSTALL_TOOL_PROFILE_DEFAULT = "full";

/**
 * The profile names `tool_profile` accepts.
 *
 * A second declaration of the `TOOL_SURFACE_PROFILES` key set, and
 * deliberately so: that table lives in `src/mcp/profiles.ts` and carries
 * the scope and window of each profile, which is an MCP concern, and
 * nothing under `src/core/` imports `src/mcp/`. What travels down here is
 * only the NAME vocabulary, and
 * `tests/core/brain/policy/install-block.test.ts` requires the two lists
 * to be equal so the copy cannot drift.
 */
export const INSTALL_TOOL_PROFILE_NAMES: ReadonlyArray<string> = Object.freeze([
  "full",
  "writer",
  "catalog",
  "recall",
  "minimal",
]);

/** The `install:` block of the brain settings with every field decided. */
export interface ResolvedBrainInstallConfig {
  readonly hook_timeout_seconds: number;
  readonly tool_profile: string;
}

/**
 * Defaults of an absent `install:` block: the output every vault generated before
 * the block existed.
 */
export const BRAIN_INSTALL_DEFAULTS: ResolvedBrainInstallConfig = Object.freeze({
  hook_timeout_seconds: INSTALL_HOOK_TIMEOUT_SECONDS_DEFAULT,
  tool_profile: INSTALL_TOOL_PROFILE_DEFAULT,
}) as ResolvedBrainInstallConfig;

// ----- Written brain settings --------------------------------------------------

/** The schema version `brain init` writes into the settings and the manual page. */
export const BRAIN_CONFIG_SCHEMA_VERSION = 1;

/**
 * Bytes the small `_brain.yaml` subset cannot round-trip: the writer
 * quotes strings but implements no escape sequences, so a value carrying
 * one of these could be written and then read back as something else.
 */
const YAML_STRING_REJECTED_CHARS = ['"', "\\", "\n", "\r"] as const;

/**
 * Reject a string that the `_brain.yaml` writer could not emit verbatim.
 * `hint` names the shape the field does accept and is appended to the
 * message, so a path field and an agent-id field each point at their own
 * remedy.
 */
export function assertNoYamlUnsafeChars(
  value: string,
  field: string,
  source: string | null,
  hint: string,
): void {
  for (const bad of YAML_STRING_REJECTED_CHARS) {
    if (value.includes(bad)) {
      throw new BrainConfigError(
        `contains a disallowed character ${JSON.stringify(bad)}; ${hint}`,
        field,
        source,
      );
    }
  }
}

const PRIMARY_AGENT_FIELD = "primary_agent";

/**
 * Format a `primary_agent` value for the small `_brain.yaml` subset.
 *
 * We quote non-null values so spaces / `#` / `:` round-trip as data
 * instead of being interpreted as comments or YAML structure. Since the
 * parser intentionally does not implement escape sequences, reject bytes
 * that would require escaping rather than writing a value that cannot
 * be read back exactly. The reader (`parsePrimaryAgent` of the policy
 * module) holds a hand-edited value to the same constraints.
 */
export function formatPrimaryAgentYamlValue(
  value: string | null,
  source: string | null = null,
): string {
  if (value === null) return "null";
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new BrainConfigError(
      "must be either null or a non-empty string",
      PRIMARY_AGENT_FIELD,
      source,
    );
  }
  assertNoYamlUnsafeChars(trimmed, PRIMARY_AGENT_FIELD, source, "use a simple one-line agent id");
  return `"${trimmed}"`;
}

// ----- Session mining --------------------------------------------------------

/**
 * Upper bound on a mined key. Mirrors ENTITY_LABEL_MAX_LENGTH's
 * defensible ceiling: a real symbol, URL, path or qualified identifier
 * is short; anything past this is a pasted blob.
 */
export const MINED_KEY_MAX_LENGTH = 200;

// ----- Vault adapter ---------------------------------------------------------

/** The refusal code every vault-adapter surface uses without a vault. */
export const VAULT_ADAPTER_REQUIRED_CODE = "vault_required";

// ----- Settings of the task board -------------------------------------------

// The board, the settings registry of policy and the settings tool read this
// table. An integer setting without a stated range is a positive integer.

/** One shared setting of the board. */
export interface BoardSetting {
  readonly key: string;
  readonly default: string | number;
  /** The allowed values of a switch. */
  readonly values?: ReadonlyArray<string>;
  /** The inclusive range of an integer. */
  readonly min?: number;
  readonly max?: number;
}

const BOARD_SWITCH = Object.freeze(["on", "off"]);

/** The eleven shared settings of design D14 with their defaults and ranges. */
export const BOARD_SETTINGS: ReadonlyArray<BoardSetting> = Object.freeze([
  { key: "board.capture", default: "on", values: BOARD_SWITCH },
  { key: "board.session_cards", default: 3, min: 0, max: 3 },
  { key: "board.vault_board", default: "off", values: BOARD_SWITCH },
  { key: "board.vault_notes", default: "on", values: BOARD_SWITCH },
  { key: "board.vault_cap", default: 300, min: 50, max: 1000 },
  { key: "board.obligation_lead_days", default: 7, min: 1 },
  { key: "board.due_soon_days", default: 3, min: 1 },
  { key: "board.inbox_expiry_days", default: 30, min: 1 },
  { key: "board.quiet_days", default: 30, min: 1 },
  { key: "board.done_window_days", default: 14, min: 1 },
  { key: "board.trigger_daily_cap", default: 3, min: 1 },
]);

/** The default of `board.inbox_expiry_days`, the fold's expiry threshold when none is given. */
export const BOARD_INBOX_EXPIRY_DAYS_DEFAULT = 30;

// ----- Daily pass ------------------------------------------------------------

/** The units of dream work that are provably runnable on their own. */
export const DREAM_STEP = Object.freeze({
  scan: "scan",
  healEnrich: "heal-enrich",
} as const);

export type DreamStep = (typeof DREAM_STEP)[keyof typeof DREAM_STEP];

/** Canonical order the refusal message lists the runnable steps in. */
export const DREAM_STEP_RUNNABLE: ReadonlyArray<DreamStep> = Object.freeze([
  DREAM_STEP.scan,
  DREAM_STEP.healEnrich,
]);

/**
 * Gate names an operator may override, keyed by the field they set on
 * the overrides of one run. Deliberately closed: a general config
 * overlay would let any resolved key be replaced for one run, which is
 * far more surface than the single boolean switch that motivated this.
 */
export const DREAM_GATE = Object.freeze({
  healEnrich: "heal_enrich",
} as const);

export type DreamGateName = (typeof DREAM_GATE)[keyof typeof DREAM_GATE];

/** Canonical order every refusal lists the known gates in. */
export const DREAM_GATE_NAMES: ReadonlyArray<DreamGateName> = Object.freeze([
  DREAM_GATE.healEnrich,
]);

/** The error code of a live pass refused on a device that is not the owner. */
export const DREAM_NOT_OWNER_CODE = "dream_not_owner";

/** The code a staged action answers with while windows are behind. */
export const DREAM_REPLAY_BEHIND_CODE = "dream_replay_behind";

/** New facts since the last rollup that trigger a fact -> rollup step. */
export const DEFAULT_FACT_ROLLUP_THRESHOLD = 20;
/** New fact-rollups since the last rollup that trigger a rollup -> identity step. */
export const DEFAULT_ROLLUP_IDENTITY_THRESHOLD = 5;

/** How alike two rules read before the digest suggests to merge them, and the floor of a cross-topic promotion. */
export const JACCARD_MERGE_SUGGEST_THRESHOLD = 0.6;

// ----- Brain settings --------------------------------------------------------

/** Schema versions this build understands. Bump on incompatible changes. */
export const BRAIN_CONFIG_SUPPORTED_VERSIONS: ReadonlyArray<number> = [1];

// ----- Hygiene detectors -----------------------------------------------------

/** Every hygiene detector a scan knows, in the order a scan runs them. */
export const HYGIENE_DETECTOR_IDS = [
  "conflicts",
  "dedup",
  "document-dedup",
  "freshness",
  "usefulness",
  "slug-collisions",
  "tags",
  "frontmatter-tags",
  "capture-scope",
] as const;

export type HygieneDetectorId = (typeof HYGIENE_DETECTOR_IDS)[number];

/**
 * Detectors included when a scan requests NO explicit subset - the
 * default sweep. Distinct from {@link HYGIENE_DETECTOR_IDS}: a detector
 * can be registered (valid subset member, wired into the scan) yet kept
 * OUT of the default sweep when it is too noisy to run uninvited. One
 * mechanism, two explicit policies: `slug-collisions` is default-on
 * (fires only on actual same-stem groups), `tags` is opt-in (noisy on
 * vaults that tag loosely), `frontmatter-tags` is opt-in for the same
 * reason (legacy vaults with hand-written frontmatter are exactly the
 * vaults that hold malformed entries), and further noisy detectors
 * register as opt-in by staying out of this list. `capture-scope` is
 * default-on: it fires only on retrievable knowledge whose every
 * source is url-only. `document-dedup` is opt-in: its remediation is
 * the destructive-class `retire` action, so a vault asks for it
 * explicitly rather than finding retirement candidates in every
 * uninvited sweep.
 *
 * Members are compile-checked against the registered tuple; a registered
 * id missing here is simply default-off, never an error.
 */
export const DEFAULT_SCAN_IDS: ReadonlyArray<HygieneDetectorId> = Object.freeze([
  "conflicts",
  "dedup",
  "freshness",
  "usefulness",
  "slug-collisions",
  "capture-scope",
]);

export function isHygieneDetectorId(value: unknown): value is HygieneDetectorId {
  return (
    typeof value === "string" && (HYGIENE_DETECTOR_IDS as ReadonlyArray<string>).includes(value)
  );
}

// ----- Maintenance lane ------------------------------------------------------

/**
 * The names of the heavy passes the maintenance lane dispatches, in the
 * order the surfaces register their tasks and the order a refusal lists
 * them. The lane itself runs them stale-first, so this is a vocabulary,
 * not a schedule. Each is also the name of an operation with a safeguard
 * budget, which `LANE_TASK` of the lane binds and
 * `tests/mcp/maintenance-parity-census.test.ts` compares.
 */
export const LANE_TASKS = Object.freeze([
  "dream",
  "reindex",
  "bridges",
  "clusters",
  "relink",
] as const);

export type LaneTask = (typeof LANE_TASKS)[number];

/** Default busy gate: this many queries in the window means busy. */
export const MAINTENANCE_BUSY_THRESHOLD = 5;
/** Default busy lookback window in minutes. */
export const MAINTENANCE_BUSY_MINUTES = 10;
/**
 * Ceilings for the two busy-gate knobs, beside the defaults they bound
 * rather than in whichever surface first needed them.
 *
 * A day is the longest lookback that still describes "recent interactive
 * use"; past that the gate answers a different question than the one it
 * was built for. Ten thousand queries in that day is well past any real
 * traffic and is the point at which a number stops being a threshold and
 * starts being a typo.
 *
 * They live here because BOTH front doors have to refuse the same
 * values. They were an MCP-only constant, so `--busy-minutes 100000` was
 * accepted on the CLI and refused over MCP - one lane, two contracts.
 */
export const MAINTENANCE_BUSY_MINUTES_MAX = 24 * 60;
export const MAINTENANCE_BUSY_THRESHOLD_MAX = 10_000;

/** Rows the lane's journal keeps. */
export const MAINTENANCE_JOURNAL_CAP = 500;

/** Each declared task adds a journal row per pass against {@link MAINTENANCE_JOURNAL_CAP}. */
export const CUSTOM_TASK_MAX = 8;

/**
 * The cap on a caller-raised preview limit of the dead-weight report: both
 * surfaces (the MCP `dead_weight` op and the CLI subcommand) clamp their
 * limit here, so the full list is reachable in bounded pages without one
 * unbounded request. Shared, so the two surfaces cannot drift.
 */
export const DEAD_WEIGHT_MAX_LIMIT = 500;

/**
 * The two structural repairs the lint consolidation pass performs, spelled
 * once. They are also the codes the applier capability table publishes for
 * that pass and the codes the diagnostic signal registry registers, and
 * the capability test binds the two together.
 */
export const LINT_CONSOLIDATE_KIND = Object.freeze({
  mergedLink: "fix-merged-link",
  staleStableDemotion: "demote-stale-stable",
} as const);

// ----- Codes of the doctor checks --------------------------------------------
//
// The codes a reader outside the doctor names (the diagnostic signal
// registry, or a surface that points to a finding's next command). The check
// that spells the code on its finding and its readers take the one
// definition here, and no reader imports a check. The exit census
// (`tests/core/brain/doctor-exit-census.test.ts`) reads each code a check
// imports from here, so a code no check emits does not belong in this section.

/** The one code every finding of the attestation check carries. */
export const ATTESTATION_CHECK_CODE = "attestation-stale-or-diverged";

/** A recent receipt re-verifies with changed content. */
export const RECEIPT_CONTENT_DRIFT_CODE = "receipt-content-drift";

/** Derived brain state git is already carrying. */
export const GIT_TRACKED_DERIVED_STATE_CODE = "git-tracked-derived-state";

/** A `Brain/` folder keeps this machine off the records of its store (`store/store-only.ts`). */
export const STORE_SET_ASIDE_CODE = "store-set-aside";

/** A bad line in the middle of a held shard. */
export const STORE_SHARD_CORRUPT_LINE_CODE = "store-shard-corrupt-line";

/**
 * The code of a quote-variant collision in the entity registry, which the
 * doctor's entity check spells on the finding for a collision the fold
 * created. The entity registry's own refusals name the command that
 * resolves it from `ENTITY_QUOTE_VARIANT_COLLISION_COMMAND`, the same
 * constant the registration is built from, so the two cannot drift.
 */
export const ENTITY_QUOTE_VARIANT_COLLISION_CODE = "entity-quote-variant-collision";

/** The newest reading is past the warn band of the configured storage cap. */
export const STORAGE_CAPACITY_WARN_CODE = "storage-capacity-warn";

/** The newest reading is past the critical band: writes get refused. */
export const STORAGE_CAPACITY_CRITICAL_CODE = "storage-capacity-critical";

/** The storage census could not read every surface, so fullness is unknown. */
export const STORAGE_CAPACITY_UNMEASURED_CODE = "storage-capacity-unmeasured";

/** No store exists at the root; `o2b store init` creates one. */
export const STORE_MISSING_CODE = "store-missing";
