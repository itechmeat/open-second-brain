/**
 * The shapes the board fold answers with (change task-board, WP1; design
 * D1 to D3, D26 `foldBoard`). `fold.ts` re-exports every one of them.
 */

import type { Authority } from "../store/constants.ts";
import type { StorePartition } from "../store-engine/index.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import type { TopicsGroupsOf } from "../topics/index.ts";
import type {
  BoardActor,
  BoardColumn,
  BoardState,
  CONFLICT_OPEN_CHILD,
  FieldGroup,
  OriginKind,
  ProjectVia,
  WaitingOn,
} from "./constants.ts";
import type { BoardEvidenceEntry } from "./records.ts";

/** A record and the partition it was read from. */
export interface BoardPlacedRecord {
  readonly record: StoreRecord;
  readonly partition: StorePartition;
}

/**
 * The fold of the topic records, from the group `reads` of the topics door:
 * a synchronous fold cannot load it, so its caller hands it over.
 */
export type BoardTopicFold = Pick<TopicsGroupsOf<"fold">, "foldTopics">;

export interface FoldBoardOptions extends BoardTopicFold {
  /** `board.inbox_expiry_days`, for the expiry rule; the default when absent. */
  readonly inboxExpiryDays?: number;
  /**
   * This device's id (design L1). A board record of another device is
   * listed as refused and applies nothing. Every reader passes it; a
   * record of a partition other than `private`, or with no device, is
   * refused whether or not it is given.
   */
  readonly device?: string;
}

export type HistoryOutcome = "applied" | "refused" | "undone";

/** One record in a card's (or a projected item's) history. */
export interface BoardHistoryEntry {
  readonly record: string;
  readonly kind: string;
  readonly authority: Authority | null;
  readonly actor: BoardActor | null;
  readonly agent: string;
  /** The record's device time (its clock's physical part), in ms. */
  readonly atMs: number;
  /** The close reason, the proposal, or the refusal's reason. */
  readonly reason: string | null;
  /** The malformed field of a record refused as malformed. */
  readonly field: string | null;
  /** What a refusal names: the open children of a refused close. */
  readonly names: ReadonlyArray<string>;
  readonly outcome: HistoryOutcome;
}

export interface BoardClaim {
  readonly agent: string;
  readonly atMs: number;
  readonly record: string;
  /** The session the claim was made in; `null` when its caller had none, or for a placement. */
  readonly session: string | null;
}

export interface BoardNote {
  readonly record: string;
  readonly agent: string;
  readonly atMs: number;
  readonly progress: string | null;
  readonly remainder: string | null;
  /** The session the note was written in; `null` when its caller had none. */
  readonly session: string | null;
}

/** One evidence quote shown on a card, with the card it was recorded on (a merged card's too). */
export interface BoardEvidenceItem {
  readonly record: string;
  readonly card: string;
  readonly entry: BoardEvidenceEntry;
}

export interface BoardConflict {
  readonly card: string;
  /** `heads`: a field group with heads of different outcomes; `open-child`: a crossed close. */
  readonly kind: "heads" | typeof CONFLICT_OPEN_CHILD;
  readonly group: FieldGroup | null;
  /** The heads in fold order (`heads`). */
  readonly heads: ReadonlyArray<string>;
  /** The open children by identity (`open-child`). */
  readonly names: ReadonlyArray<string>;
}

export interface BoardProposal {
  readonly record: string;
  readonly card: string;
  readonly proposal: string;
  readonly into: string | null;
  readonly agent: string;
  readonly atMs: number;
}

export interface BoardPlacement {
  readonly identity: string;
  readonly column: BoardColumn;
  readonly waitingFor: string | null;
  readonly waitingOn: WaitingOn | null;
  readonly claims: ReadonlyArray<BoardClaim>;
  readonly record: string;
}

/**
 * A later `card-create` of a retry key the fold already holds, folded into
 * the key's card (design D6.4.1): its id resolves to the card for every
 * later record, its evidence joins the card, and `why` names the project
 * it had, while the card keeps its own.
 */
export interface BoardAlias {
  readonly id: string;
  readonly identity: string;
  /** The alias's `card-create` record. */
  readonly record: string;
  readonly project: string | null;
  readonly projectVia: ProjectVia | null;
  readonly agent: string;
  readonly atMs: number;
}

export interface BoardCard {
  readonly id: string;
  readonly identity: string;
  readonly title: string;
  readonly project: string | null;
  readonly projectVia: ProjectVia | null;
  readonly topic: string | null;
  readonly due: string | null;
  readonly waitingFor: string | null;
  readonly waitingOn: WaitingOn | null;
  readonly parent: string | null;
  readonly discoveredFrom: string | null;
  readonly origin: OriginKind;
  readonly source: string;
  readonly debtor: string;
  readonly agent: string;
  readonly authority: Authority;
  readonly createdMs: number;
  /**
   * The clock counter of the card's create record: with `createdMs` its
   * full clock stamp, so cards created in one millisecond on this device
   * keep their order of creation in the ready order (review of WP17,
   * ruling 9).
   */
  readonly createdCounter: number;
  /** Time of the card's last record, in ms. */
  readonly updatedMs: number;
  /** Its lifecycle state: a column or a history state. */
  readonly state: BoardState;
  /** The column it shows in, `null` in a history state. */
  readonly column: BoardColumn | null;
  /** The column it had before its close, deferral or expiry. */
  readonly before: BoardColumn | null;
  readonly closeReason: string | null;
  readonly into: string | null;
  readonly mergedFrom: ReadonlyArray<string>;
  readonly deferUntil: string | null;
  readonly deferCondition: string | null;
  readonly evidence: ReadonlyArray<BoardEvidenceItem>;
  readonly notes: ReadonlyArray<BoardNote>;
  readonly claims: ReadonlyArray<BoardClaim>;
  readonly children: ReadonlyArray<string>;
  readonly openChildren: ReadonlyArray<string>;
  /** The card's open proposals: one the fold found answered is dropped (`quietQuestionOpen`). */
  readonly proposals: ReadonlyArray<BoardProposal>;
  readonly conflicts: ReadonlyArray<BoardConflict>;
  /** Later creates of the card's retry key, in fold order (design D6.4.1). */
  readonly aliases: ReadonlyArray<BoardAlias>;
}

export interface BoardFold {
  readonly cards: ReadonlyMap<string, BoardCard>;
  /** Card ids that resolve to another card: a later create of a retry key the fold holds. */
  readonly aliases: ReadonlyMap<string, string>;
  /**
   * Every retry key a capture record carries (a create, an evidence
   * record, an acceptance), mapped to the card id the first record of that
   * key in fold order names, and the key of a capture receipt mapped to the
   * projected identity it names (design D6.4.1, D6.4.3). Only applied
   * records hold a key.
   */
  readonly retries: ReadonlyMap<string, string>;
  readonly placements: ReadonlyMap<string, BoardPlacement>;
  /** The `board-done` records of each projected identity, in fold order. */
  readonly completions: ReadonlyMap<string, ReadonlyArray<StoreRecord>>;
  /** Open proposals, in fold order. */
  readonly proposals: ReadonlyArray<BoardProposal>;
  readonly conflicts: ReadonlyArray<BoardConflict>;
  /** History by card id or projected identity. */
  readonly history: ReadonlyMap<string, ReadonlyArray<BoardHistoryEntry>>;
}
