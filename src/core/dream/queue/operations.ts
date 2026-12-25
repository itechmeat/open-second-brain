/**
 * The registry of dream work operations (design D3): what each kind of
 * work declares so the queue can check an answer, reread the item's input
 * and apply an accepted answer.
 *
 * Production code registers its operations at module load; tests
 * register fixture operations through the same call and remove them in
 * `finally`. An item whose operation is not registered on this build is
 * waiting and never ready, and doctor names the operation: an older
 * binary must not guess.
 *
 * Who answers an operation, its question and its answer shape are
 * registered with it (its {@link DreamWorkAsk}, read through
 * {@link dreamWorkAsk}; change task-board, design D8 "The executor
 * contract"): the decision executor, the launched agent's offer, the MCP
 * dream executor and the status view read it, not a list of operations.
 *
 * Two optional traits bound what an executor hands out and where (change
 * task-board, lead ruling on the report of WP14's second part, part B):
 * {@link DreamWorkOperation.serve} builds what an agent is handed for an
 * item right before it is handed (read through {@link dreamWorkServe}),
 * and {@link DreamWorkOperation.deviceBound} leaves an item to the device
 * that produced it (read through {@link dreamWorkElsewhere}). An
 * operation without them is handed out and listed as before.
 */

import type { DecisionModelUse } from "../../decision-model/index.ts";
import type { BoardHost } from "../../paths/index.ts";
import type { RulesDreamPassGroup } from "../../rules/index.ts";
import type { StoreHandle } from "../../store/store-open.ts";
import type { StorePartition } from "../../store-engine/index.ts";
import type { DreamPlace } from "../place.ts";
import type { DreamWorkAnswer, DreamWorkItem, DreamWorkTraits } from "./fold.ts";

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

/** One admitted log read before the pass, whole or (`cut`) as far as its share of the time allowed. */
export interface DreamBoardOfferLog {
  readonly path: string;
  readonly readPath?: string;
  readonly size?: number;
  readonly session: string;
  readonly runtime: string;
  readonly project: string | null;
  readonly projectVia: DreamBoardProjectVia | null;
  readonly turns: ReadonlyArray<DreamBoardSourceTurn>;
  /** The turns end where the read was cut: of the log that had the largest share, or of one after it. */
  readonly cut?: "first" | "later";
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
  /**
   * How far the scan of the logs came in its time: `none` (only what
   * accepted answers point to was read), or `part` (the next pass goes
   * on). Absent: the whole of it.
   */
  readonly scan?: "none" | "part";
  /** Where a scan cut by its time ended; `null` after one that judged every log. */
  readonly scanAfter?: {
    readonly mtimeMs: number;
    readonly path: string;
    readonly before?: true;
  } | null;
}

/** The functions of the queue an operation compares its input with. */
export type DreamWorkFunctions = Pick<typeof import("./records.ts"), "dreamWorkInputHash">;

/**
 * The reads of the topics a board operation needs. The topics lie above the
 * dream, so the queue only hands them on: the operation checks them by name
 * and knows their types.
 */
export type DreamBoardTopics = Readonly<Record<"foldTopics" | "readTopicsOf", unknown>>;

/** Where an operation reads and writes. */
export interface DreamWorkContext {
  readonly store: StoreHandle;
  readonly vault: string | null;
  /** This machine under the config of the queue. */
  readonly place: DreamPlace;
  /** The queue's clock reading the entry point runs at (ms). */
  readonly now: number;
  /** The functions of the queue ({@link DreamWorkFunctions}). */
  readonly work: DreamWorkFunctions;
  /**
   * What was read of this machine's session logs before the pass: handed
   * to an apply at the start of that pass, and to no other call.
   */
  readonly boardReads?: BoardDreamReads;
  /** What a long-lived caller keeps between entry points ({@link DreamWorkReads}). */
  readonly reads?: DreamWorkReads;
  /** The host inputs a board operation needs, supplied by its caller's queue. */
  readonly boardHost?: BoardHost;
  /** What a board operation reads of the topics, supplied by its caller's queue ({@link DreamBoardTopics}). */
  readonly boardTopics?: DreamBoardTopics;
  /** The reader of a legacy rule page's prose the rollup operation needs, supplied by its caller's queue. */
  readonly preferencePageProse?: RulesDreamPassGroup["preferencePageProse"];
}

/**
 * What a caller that calls the queue again and again keeps between its
 * calls (a dream session's server, which rechecks an item's input on every
 * take and answer): one memo per key, made on first use, that an
 * operation's reread keeps its own incremental read in. Opaque to the
 * queue; a memo must answer exactly what a fresh read answers.
 */
export interface DreamWorkReads {
  memo<T>(key: string, make: () => T): T;
}

/** A fresh {@link DreamWorkReads}: lives as long as its caller keeps it. */
export function dreamWorkReads(): DreamWorkReads {
  const memos = new Map<string, unknown>();
  return {
    memo<T>(key: string, make: () => T): T {
      if (!memos.has(key)) memos.set(key, make());
      return memos.get(key) as T;
    },
  };
}

/** The item's input as the store holds it now. */
export interface DreamWorkInput {
  /** The source read is incomplete; leave the item unchanged and unleased. */
  readonly unavailable?: true;
  readonly input_hash: string;
  /** Partition to use if this replacement input is more private. */
  readonly partition?: StorePartition;
  /** What the executor is shown for that input, when it differs from the item's. */
  readonly payload?: Readonly<Record<string, unknown>>;
  readonly evidence?: ReadonlyArray<string>;
}

/**
 * What an executor needs to know about a closed operation: the question a
 * launched agent is shown for an item of it (an item's own `prompt` comes
 * first), the shape of its answer (one of the item's options, or the
 * probability of yes), and the decision model use whose mode lets a
 * decision model answer it. Without `use`, only the launched agent does.
 */
export interface DreamWorkAsk {
  readonly question: string;
  readonly answer: "choice" | "probability";
  readonly use?: DecisionModelUse;
}

export interface DreamWorkOperation extends DreamWorkTraits {
  readonly name: string;
  /**
   * Who answers the operation, its question and its answer shape (design
   * D8 "The executor contract"). An operation with neither `ask` nor
   * `text` has no executor in this version.
   */
  readonly ask?: DreamWorkAsk;
  /**
   * `planning`: topic planning applies the answers under its own lock and
   * marks the items applied (`markAppliedByPlanning`); `applyAccepted`
   * leaves them alone. Absent: `applyAccepted` calls {@link apply}.
   */
  readonly appliedBy?: "planning";
  /**
   * A text operation (change `dream-launched-agent`, design D7): its
   * answer is text a model wrote, only the launched agent answers it, and
   * `dream.apply_drafts: review` holds it until a person approves it.
   */
  readonly text?: boolean;
  /**
   * What an agent is handed for `item`, built right before the take hands
   * it (the MCP dream executor's take, the agent executor's offer), when
   * the item's stored payload is not what an agent may read; `null` when
   * it cannot be served now. A `null` costs the item no attempt and holds
   * no lease; an item whose `currentInput` is `null` as well is closed by
   * the queue's recheck. Absent: the stored payload is handed.
   */
  readonly serve?: (
    item: DreamWorkItem,
    context: DreamWorkContext,
  ) => Promise<Readonly<Record<string, unknown>> | null>;
  /**
   * An item is the work of the device that produced it (the device of its
   * record): any other device never leases or serves it, and lists it
   * without its subject or an answer's text, apart from its own counts.
   */
  readonly deviceBound?: true;
  /**
   * The apply reads the item's input again itself and records its own refusal
   * of a stale one. Absent, `applyAccepted` rereads the input right
   * before the apply, so an operation is checked without asking for it.
   */
  readonly checksInputItself?: true;
  /**
   * Why the answer does not fit the answer schema, or `null` when it does.
   * `item` is the item answered (its options live in its schema).
   */
  validate(
    answer: { readonly value?: unknown; readonly text?: string },
    item: DreamWorkItem,
  ): string | null;
  /** The item's input reread from the store, or `null` when its subject is gone. */
  currentInput(item: DreamWorkItem, context: DreamWorkContext): DreamWorkInput | null;
  /**
   * Write the effects of an accepted answer and return their ids. Must be
   * idempotent by item id: a crash can fall between its writes and the
   * applied record, and the next pass applies again.
   */
  apply(item: DreamWorkItem, answer: DreamWorkAnswer, context: DreamWorkContext): string[];
}

const registry = new Map<string, DreamWorkOperation>();

/** Register `operation`; returns the call that removes it again. */
export function registerDreamWorkOperation(operation: DreamWorkOperation): () => void {
  if (registry.has(operation.name)) {
    throw new Error(`dream work operation ${operation.name} is already registered`);
  }
  registry.set(operation.name, operation);
  return () => {
    if (registry.get(operation.name) === operation) registry.delete(operation.name);
  };
}

/** The registered operation, or `undefined` when this build does not know it. */
export function dreamWorkOperation(name: string): DreamWorkOperation | undefined {
  return registry.get(name);
}

/** The traits the fold reads (`foldDreamWork` `operations`). */
export function dreamWorkTraits(name: string): DreamWorkTraits | undefined {
  const operation = registry.get(name);
  return operation === undefined
    ? undefined
    : {
        closedPredecessor: operation.closedPredecessor,
        ...(operation.text === true ? { text: true } : {}),
        ...(operation.life !== undefined ? { life: operation.life } : {}),
      };
}

/** The ask registered with operation `name`, or `null` when it has none or is not registered. */
export function dreamWorkAsk(name: string): DreamWorkAsk | null {
  return registry.get(name)?.ask ?? null;
}

/** The names of every registered operation with an ask, in the order they were registered. */
export function askedOperationNames(): string[] {
  return [...registry.values()].filter((op) => op.ask !== undefined).map((op) => op.name);
}

/** The serve registered with operation `name`, or `null` when it has none or is not registered. */
export function dreamWorkServe(name: string): DreamWorkOperation["serve"] | null {
  return registry.get(name)?.serve ?? null;
}

/**
 * Whether `item` is another device's work on `device`: its operation is
 * device-bound and its record was written by another device (`device`
 * `null`, a device not known: every device-bound item).
 */
export function dreamWorkElsewhere(item: DreamWorkItem, device: string | null): boolean {
  return registry.get(item.body.operation)?.deviceBound === true && item.record.device !== device;
}

/** Whether `name` is a registered text operation. */
export function isTextOperation(name: string): boolean {
  return registry.get(name)?.text === true;
}

/** The names of every registered text operation. */
export function textOperationNames(): string[] {
  return [...registry.values()].filter((op) => op.text === true).map((op) => op.name);
}
