/**
 * Content repairs on a conveyor: the declared shape of one repair rule.
 *
 * A repair rule is an invariant over the folded content of a brain (or a
 * machine's device-local state) plus the way to restore it. "Done" is never
 * a flag: a rule is converged where its detection finds nothing. The
 * runner (`runner.ts`) reads what the registered rules declare they read,
 * asks each rule to detect and plan, and appends what the plans name; a
 * rule never writes by itself.
 *
 * Every rule declares (and `tests/core/repairs/registry.test.ts` holds
 * every registered rule to it):
 *
 *  - `id`: immutable. A changed logic is a new id; an id is never reused.
 *  - `since`: the product version that introduced the rule.
 *  - `scope`: where it repairs.
 *  - `kind`: mechanical and safe, mechanical and hiding, semantic, or the
 *    owner's decision.
 *  - `cost`: instant (runs in place at a start), background (the detached
 *    worker), or agent (work items for agents in bounded batches).
 *  - `writes`: the record kinds, or the device-local paths, it may write.
 *  - `after`: the rule ids that must converge first (only where needed).
 *  - `reads`: the streams and record kinds its detection needs.
 *  - `detect(state)`: pure and bounded, the violations in the state.
 *  - `plan(violations, context)`: deterministic, the records to append,
 *    the device-local moves to make and the work items left for agents.
 *  - `olderReaders`: why what it emits is safe for an older reader.
 *  - `requires` (optional): store requirements it publishes for older
 *    writers (`requirements.ts`).
 */

import type { StoreRecord } from "../store-engine/index.ts";
import type { StorePartition } from "../store-engine/index.ts";

/** Where a rule repairs. */
export const REPAIR_SCOPES = Object.freeze([
  "shared-store",
  "private-store",
  "both-stores",
  "device-local",
  "settings",
] as const);
export type RepairScope = (typeof REPAIR_SCOPES)[number];

/** What a rule may do. */
export const REPAIR_KINDS = Object.freeze([
  "mechanical-safe",
  "mechanical-hiding",
  "semantic",
  "owner-decision",
] as const);
export type RepairKind = (typeof REPAIR_KINDS)[number];

/** What a rule costs, and so where it runs. */
export const REPAIR_COSTS = Object.freeze(["instant", "background", "agent"] as const);
export type RepairCost = (typeof REPAIR_COSTS)[number];

/** A stream a rule's detection reads, with the record kinds it keeps. */
export interface RepairRead {
  readonly stream: "events" | "log" | "settings" | "pulse" | "topics";
  readonly kinds: ReadonlyArray<string>;
  /**
   * Keep only the records of these kinds that a topic holds: a record an
   * `assign` or a `split` of the `topics` stream names (in either
   * partition, whatever the fold makes of it later), or one that carries a
   * topic itself. A rule that needs a few held notes reads them without
   * holding the whole log in memory.
   */
  readonly held?: boolean;
  /**
   * Keep only the records of these kinds this test passes, judged by the
   * envelope and body as each line is read (a signature): the rest are
   * never held. It must not depend on anything but the record.
   */
  readonly keep?: (record: StoreRecord) => boolean;
}

/** What a rule may write. */
export interface RepairWrites {
  /** Record kinds it may append. */
  readonly kinds: ReadonlyArray<string>;
  /** Device-local paths, relative to the store's device-local directory, it may move aside. */
  readonly local: ReadonlyArray<string>;
}

/** A store requirement a rule publishes (`requirements.ts`). */
export interface RepairRequirement {
  /** The record kind an older version must not write. */
  readonly kind: string;
  /** One short line an older version shows its user. */
  readonly line: string;
}

/**
 * One target a rule found in violation. `target` names it in a form
 * every machine derives alike: `record:<id>`, `lane:<lane>/<entry>`,
 * `pref:<id>` or `local:<relative path>`.
 */
export interface Violation {
  readonly target: string;
  /** The partition the target lives in; `null` for device-local state. */
  readonly partition: StorePartition | null;
  /** Rule-specific facts the plan needs (never private text for a shared target). */
  readonly detail: Readonly<Record<string, unknown>>;
}

/** The store side of what a rule's detection sees. */
export interface RepairStoreState {
  readonly storeId: string;
  readonly device: string;
  /** Every record the registered rules read, from every partition held, in fold order. */
  readonly records: ReadonlyArray<StoreRecord>;
  /** The ids of the records read from `private`. */
  readonly privateIds: ReadonlySet<string>;
  /** Whether the owner exempted `target` from `rule` (an undo). */
  readonly exempt: (rule: string, target: string) => boolean;
  /** Whether any `events`, `log` or `settings` shard could not be read. */
  readonly incomplete: boolean;
  /**
   * The kinds of the records the read left out because their body has not
   * arrived yet (a quarantined pending blob reads as no gap). A rule that
   * reads such a kind is not run: the missing record may hold the repair,
   * or the mark that keeps a record private.
   */
  readonly pending: ReadonlySet<string>;
}

/** The device-local side of what a rule's detection sees. */
export interface RepairLocalState {
  /** The store's device-local directory. */
  readonly dir: string;
}

export interface RepairState {
  readonly store: RepairStoreState | null;
  readonly local: RepairLocalState | null;
  /** The run's clock, epoch milliseconds. */
  readonly now: number;
}

/** A record a plan appends. */
export interface PlannedRecord {
  readonly target: string;
  readonly partition: StorePartition;
  readonly stream: "events" | "settings" | "topics";
  /** The topic a `topics` record belongs to (the envelope `topic`). */
  readonly topic?: string;
  readonly kind: string;
  /** The body without the repair provenance; the runner adds it. */
  readonly body: Readonly<Record<string, unknown>>;
}

/** A device-local file a plan moves aside. */
export interface PlannedMove {
  readonly target: string;
  /** Relative to the store's device-local directory. */
  readonly from: string;
}

/** A target left for agents (a semantic rule), or for the owner (a proposal). */
export interface WorkItem {
  readonly target: string;
  readonly who: "agent" | "owner";
  readonly why: string;
}

export interface RepairPlan {
  readonly records: ReadonlyArray<PlannedRecord>;
  readonly moves: ReadonlyArray<PlannedMove>;
  readonly work: ReadonlyArray<WorkItem>;
}

export interface PlanContext {
  readonly runId: string;
  readonly now: number;
  readonly state: RepairState;
}

export interface RepairRule {
  readonly id: string;
  readonly since: string;
  readonly scope: RepairScope;
  readonly kind: RepairKind;
  readonly cost: RepairCost;
  readonly writes: RepairWrites;
  readonly after: ReadonlyArray<string>;
  readonly reads: ReadonlyArray<RepairRead>;
  /** One line: why what this rule emits is safe for a reader that does not know it. */
  readonly olderReaders: string;
  /** One line a person reads in `o2b brain repair status`. */
  readonly summary: string;
  readonly requires?: ReadonlyArray<RepairRequirement>;
  /**
   * For a rule whose verdict changes with time alone (a quiet period that
   * passes), how long after the last pass a start looks again although no
   * shard changed; absent: only a change looks again.
   */
  readonly recheckMs?: number;
  detect(state: RepairState): Violation[];
  plan(violations: ReadonlyArray<Violation>, context: PlanContext): RepairPlan;
}

/** An empty plan. */
export const NO_PLAN: RepairPlan = Object.freeze({
  records: [],
  moves: [],
  work: [],
});
