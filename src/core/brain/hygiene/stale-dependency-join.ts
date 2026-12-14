/**
 * The join behind the stale-dependency reading (U3, `stale-dependency.ts`
 * and the doctor's `doctor/stale-dependency-check.ts`): the states that
 * stopped being current, the consumers that cited them before the change,
 * and the rows that pair them. Pure data and one pure function, below both
 * of its readers, so the collector reads it without loading the doctor and
 * the doctor check reports it with its own code and wording.
 */

/**
 * How far back the consumer scan reaches, in days.
 *
 * A window rather than the whole history, because a receipt from two
 * years ago names a context that no longer exists in any working sense:
 * the row would be true and useless. Ninety days is one quarter - long
 * enough to span a retirement and the work that followed it, short
 * enough that the scan reads a bounded number of month shards.
 */
export const STALE_DEPENDENCY_LOOKBACK_DAYS = 90;

/**
 * Consumers reported per state.
 *
 * A rule cited by four hundred receipts produces one finding, not four
 * hundred lines of it. The cap bounds what is PRINTED; the row still
 * carries the true total, so the operator is never shown a prefix that
 * looks like the whole set.
 */
export const STALE_DEPENDENCY_MAX_CONSUMERS_PER_STATE = 20;

// ----- Vocabularies ---------------------------------------------------------

/**
 * What kind of thing is resting on the changed state.
 *
 * Closed, because the three arms are read from three different stores
 * and an operator acting on a row needs to know which: a context receipt
 * is retrieval history, a decision-change receipt is an accountability
 * record, and a Brain artifact is a live file that can be edited.
 */
export const STALE_DEPENDENCY_CONSUMER = Object.freeze({
  /** A `context_receipt` continuity record that injected the state. */
  contextReceipt: "context_receipt",
  /** A `decision_change.v1` receipt whose evidence cited the state. */
  decisionChange: "decision_change",
  /** A live Brain artifact whose links still reach the state. */
  brainArtifact: "brain_artifact",
} as const);

export type StaleDependencyConsumerKind =
  (typeof STALE_DEPENDENCY_CONSUMER)[keyof typeof STALE_DEPENDENCY_CONSUMER];

/** Every consumer kind, in declaration order. */
export const STALE_DEPENDENCY_CONSUMERS: ReadonlyArray<StaleDependencyConsumerKind> = Object.freeze(
  [
    STALE_DEPENDENCY_CONSUMER.contextReceipt,
    STALE_DEPENDENCY_CONSUMER.decisionChange,
    STALE_DEPENDENCY_CONSUMER.brainArtifact,
  ],
);

export function isStaleDependencyConsumerKind(
  value: unknown,
): value is StaleDependencyConsumerKind {
  return (
    typeof value === "string" &&
    (STALE_DEPENDENCY_CONSUMERS as ReadonlyArray<string>).includes(value)
  );
}

/**
 * How the state stopped being current.
 *
 * Three writers, three shapes on disk, one question. Naming the kind on
 * the row is what lets an operator go to the right remedy: a retired
 * rule has an audit trail, a tombstoned memory has a reason field, and a
 * closed validity interval has a successor fact.
 */
export const STALE_DEPENDENCY_STATE = Object.freeze({
  /** A preference `moveToRetired` renamed into `Brain/retired/`. */
  retired: "retired",
  /** An artifact `tombstone` marked, carrying `tombstoned_at`. */
  tombstoned: "tombstoned",
  /** A fact whose `valid_until` has closed, per `temporalReplace`. */
  validityClosed: "validity_closed",
} as const);

export type StaleDependencyStateKind =
  (typeof STALE_DEPENDENCY_STATE)[keyof typeof STALE_DEPENDENCY_STATE];

/** Every state kind, in declaration order. */
export const STALE_DEPENDENCY_STATES: ReadonlyArray<StaleDependencyStateKind> = Object.freeze([
  STALE_DEPENDENCY_STATE.retired,
  STALE_DEPENDENCY_STATE.tombstoned,
  STALE_DEPENDENCY_STATE.validityClosed,
]);

export function isStaleDependencyStateKind(value: unknown): value is StaleDependencyStateKind {
  return (
    typeof value === "string" && (STALE_DEPENDENCY_STATES as ReadonlyArray<string>).includes(value)
  );
}

// ----- Errors ---------------------------------------------------------------

/**
 * A store the audit depends on exists and could not be read.
 *
 * Raised by the collector, consumed here. It lives beside the reporting
 * rather than beside the reading because everything it carries exists
 * for the uncertainty entry: the path and the attempted action are what
 * that entry names, and the original error travels as `cause` so the
 * sweep can still read the `errno` and tell an absent optional directory
 * from one it failed to enter.
 */
export class StaleDependencyReadError extends Error {
  readonly path: string;
  readonly action: string;

  constructor(action: string, path: string, cause: unknown) {
    super(`stale-dependency audit: ${action}: ${path}`, { cause });
    this.name = "StaleDependencyReadError";
    this.path = path;
    this.action = action;
  }
}

// ----- Shapes ---------------------------------------------------------------

/**
 * One state that stopped being current, already placed in time.
 *
 * `changed_at_ms` is supplied rather than parsed here so the kernel has
 * no branch for an instant it cannot read: deciding what an unparseable
 * timestamp means belongs to the collector, which knows which file it
 * came from and which existing lint already reports it.
 */
export interface StaleDependencyState {
  /** Folded identifier, via `brainArtifactSlug` on both sides. */
  readonly key: string;
  readonly kind: StaleDependencyStateKind;
  /** Absolute path of the file carrying the state. */
  readonly path: string;
  readonly changed_at: string;
  readonly changed_at_ms: number;
}

/** One consumer and every state key it cites. */
export interface StaleDependencyCitation {
  readonly kind: StaleDependencyConsumerKind;
  /** Receipt id, decision subject, or artifact basename. */
  readonly id: string;
  /** Absolute path, for the consumers that are files. */
  readonly path?: string;
  readonly written_at: string;
  readonly written_at_ms: number;
  /**
   * Whether the consumer is still part of the live store. A retired
   * artifact citing another retired artifact is history agreeing with
   * itself, not a dependency anybody is standing on.
   */
  readonly live: boolean;
  /** Folded state keys this consumer cites. */
  readonly cites: ReadonlyArray<string>;
}

/** One consumer as it appears on a row. */
export interface StaleDependencyConsumer {
  readonly kind: StaleDependencyConsumerKind;
  readonly id: string;
  readonly path?: string;
  readonly written_at: string;
}

/** One changed state and the consumers that predate the change. */
export interface StaleDependencyRow {
  readonly state: string;
  readonly state_kind: StaleDependencyStateKind;
  readonly state_path: string;
  readonly changed_at: string;
  /** Capped at {@link StaleDependencyJoinInput.maxConsumersPerState}. */
  readonly consumers: ReadonlyArray<StaleDependencyConsumer>;
  /** How many consumers qualified, before the cap. */
  readonly consumer_total: number;
}

export interface StaleDependencyJoinInput {
  readonly states: ReadonlyArray<StaleDependencyState>;
  readonly citations: ReadonlyArray<StaleDependencyCitation>;
  readonly maxConsumersPerState: number;
}

// ----- The join -------------------------------------------------------------

/**
 * Join changed states against the consumers that predate the change.
 *
 * A row is emitted for a (state, consumer) pair when all three hold:
 *
 *   1. the consumer cites the state, on the folded key so the pre- and
 *      post-rename spellings of one rule are one key;
 *   2. the consumer was written STRICTLY before the state changed - a
 *      consumer written at the same instant, or after, has already had
 *      the opportunity to see the change;
 *   3. the consumer is still live.
 *
 * Two states folding to one key - a preference retired and later
 * tombstoned - keep the EARLIEST instant. That is the first moment the
 * state stopped being current, and it is the widest honest reading of
 * "written before the change".
 *
 * Deterministic throughout: consumers sort by instant then kind then id,
 * rows by instant then key, and every comparison is on code points
 * rather than locale collation so two hosts produce one order.
 */
export function joinStaleDependencies(
  input: StaleDependencyJoinInput,
): ReadonlyArray<StaleDependencyRow> {
  const states = foldStates(input.states);
  if (states.size === 0) return Object.freeze([]);
  const cap = Math.max(1, Math.floor(input.maxConsumersPerState));

  const perState = new Map<string, StaleDependencyConsumer[]>();
  for (const citation of input.citations) {
    if (!citation.live) continue;
    if (!Number.isFinite(citation.written_at_ms)) continue;
    for (const key of new Set(citation.cites)) {
      const state = states.get(key);
      if (state === undefined) continue;
      if (citation.written_at_ms >= state.changed_at_ms) continue;
      const bucket = perState.get(key);
      const consumer: StaleDependencyConsumer = Object.freeze({
        kind: citation.kind,
        id: citation.id,
        ...(citation.path !== undefined ? { path: citation.path } : {}),
        written_at: citation.written_at,
      });
      if (bucket) bucket.push(consumer);
      else perState.set(key, [consumer]);
    }
  }

  const rows: StaleDependencyRow[] = [];
  for (const [key, consumers] of perState) {
    const state = states.get(key)!;
    const ordered = consumers.toSorted(compareConsumers);
    rows.push(
      Object.freeze({
        state: key,
        state_kind: state.kind,
        state_path: state.path,
        changed_at: state.changed_at,
        consumers: Object.freeze(ordered.slice(0, cap)),
        consumer_total: ordered.length,
      }),
    );
  }
  return Object.freeze(
    rows.toSorted(
      (a, b) => compareText(a.changed_at, b.changed_at) || compareText(a.state, b.state),
    ),
  );
}

/** Earliest change per folded key; ties broken on path for determinism. */
function foldStates(
  states: ReadonlyArray<StaleDependencyState>,
): ReadonlyMap<string, StaleDependencyState> {
  const out = new Map<string, StaleDependencyState>();
  for (const state of states) {
    if (state.key === "") continue;
    const held = out.get(state.key);
    if (held === undefined) {
      out.set(state.key, state);
      continue;
    }
    if (state.changed_at_ms < held.changed_at_ms) out.set(state.key, state);
    else if (state.changed_at_ms === held.changed_at_ms && compareText(state.path, held.path) < 0) {
      out.set(state.key, state);
    }
  }
  return out;
}

function compareConsumers(a: StaleDependencyConsumer, b: StaleDependencyConsumer): number {
  return (
    compareText(a.written_at, b.written_at) ||
    compareText(a.kind, b.kind) ||
    compareText(a.id, b.id)
  );
}

/** Code-point comparison, so the order does not vary with the host locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
