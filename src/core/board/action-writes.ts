/**
 * The write side of the board's actions (change task-board, WP5; design
 * D3.2, D3.5, D9.5): the item a write names, the records each action
 * writes, with the `seen` heads its writer read, and the state an item is
 * in before and after. `actions.ts` serves the actions and calls these; a
 * module of its own so `actions.ts` stays under 700 lines.
 *
 *  - An `id` is a card's full id, its identity, a prefix of its identity
 *    (refused `ambiguous-id`, naming the matches, when it matches more
 *    than one card), or a projected item's identity.
 *  - A write that would change nothing answers `null`: the caller writes
 *    nothing and answers `unchanged`.
 *  - `undo` reverses the card's latest record in force that has an
 *    effect; a projected item's completion has its own undo or none
 *    (`noUndoLine`).
 */

import type { StoreRecord } from "../store-engine/index.ts";
import type { StoreHandle } from "../store/store-open.ts";
import type { TopicFold } from "../topics/index.ts";
import {
  BOARD_UNDO_KIND,
  CARD_ACK_KIND,
  CARD_CLAIM_KIND,
  CARD_CLOSE_KIND,
  CARD_CREATE_KIND,
  CARD_DEFER_KIND,
  CARD_EDIT_KIND,
  CARD_MOVE_KIND,
  CARD_NOTE_KIND,
  CARD_RELEASE_KIND,
  CARD_REOPEN_KIND,
  COLUMN_DOING,
  COLUMN_DONE,
  COLUMN_INBOX,
  COLUMN_TODO,
  COLUMN_WAITING,
  GROUP_LIFECYCLE,
  GROUP_PARENT,
  HISTORY_ALIAS,
  STATE_DEFERRED,
  REFUSAL_INVALID_PROJECT,
  REFUSAL_STORE_INCOMPLETE,
  REFUSAL_UNKNOWN_TARGET,
  STATE_DISMISSED,
  STATE_MERGED,
  type FieldGroup,
  type WaitingOn,
} from "./constants.ts";
import { foldBoard, topicsOfPlaced } from "./fold.ts";
import type { BoardTopicFold } from "./fold-types.ts";
import type { BoardCard, BoardFold } from "./fold-types.ts";
import { FIELD_GROUPS, groupHeads, groupOfRecord } from "./heads.ts";
import { boardProjectKey } from "./project.ts";
import type { BoardAnswer } from "./projection.ts";
import { boardShardsUnread, readBoardRecords } from "./read.ts";
import type { BoardWrite } from "./write.ts";

/** The columns a move goes to (design D9.1 `column`). */
export type MoveColumn = typeof COLUMN_TODO | typeof COLUMN_DOING | typeof COLUMN_WAITING;

/** An identity that matches more than one card. */
export const REFUSAL_AMBIGUOUS_ID = "ambiguous-id";
/** An undo of a completion routed to a pledge, an obligation or a milestone (D3.2). */
export const REFUSAL_NO_UNDO = "no-undo";

/** The fields of a board action's request a write reads (`BoardActionRequest`). */
export interface WriteRequest {
  readonly action: string;
  readonly id?: string;
  readonly into?: string;
  readonly column?: MoveColumn;
  readonly reason?: string;
  readonly relay?: string;
  readonly evidence?: string;
  readonly until?: string;
  readonly condition?: string;
  readonly waitingFor?: string;
  readonly waitingOn?: WaitingOn;
  readonly title?: string;
  readonly due?: string;
  readonly topic?: string;
  readonly parent?: string;
  readonly project?: string;
  readonly progress?: string;
  readonly remainder?: string;
}

/** This device's board on `store`: the fold, its records and the topics of the same read. */
export interface LocalRead {
  readonly store: StoreHandle;
  readonly fold: BoardFold;
  /** This device's `board` shards not read in full: the fold may miss a card. */
  readonly incomplete: ReadonlyArray<string>;
  readonly records: ReadonlyMap<string, StoreRecord>;
  readonly topics: TopicFold;
  /** Every shard of the read not read in full (`board` and `topics`), as the projection names them. */
  readonly unreadable: ReadonlyArray<string>;
}

export function readLocal(store: StoreHandle, foldTopics: BoardTopicFold["foldTopics"]): LocalRead {
  const read = readBoardRecords(store);
  return {
    store,
    fold: foldBoard(read.placed, {
      foldTopics,
      inboxExpiryDays: read.inboxExpiryDays,
      device: store.device,
    }),
    incomplete: boardShardsUnread(read.unreadable),
    unreadable: read.unreadable,
    records: new Map(read.placed.map((p) => [p.record.id, p.record])),
    topics: topicsOfPlaced(read.placed, foldTopics),
  };
}

export type Target =
  | { readonly kind: "card"; readonly card: BoardCard }
  | { readonly kind: "projected"; readonly identity: string }
  | { readonly refusal: readonly [string, string, ReadonlyArray<string>?] };

const PROJECTED_PREFIXES = ["pledge:", "obligation:", "milestone:"];

/**
 * The card or projected item `id` names (D9.1): a full id, an identity, or
 * a short identity. A card the fold lacks is `unknown-target`, or
 * `store-incomplete` while `incomplete` names a shard of this device's
 * board that is not read in full (lead ruling on D29 "Readers of a fold").
 */
export function resolveTarget(
  fold: BoardFold,
  id: string | undefined,
  incomplete: ReadonlyArray<string> = [],
): Target {
  const named = id?.trim() ?? "";
  if (named === "")
    return { refusal: [REFUSAL_UNKNOWN_TARGET, "brain_board: name an item with id"] };
  if (PROJECTED_PREFIXES.some((prefix) => named.startsWith(prefix))) {
    return { kind: "projected", identity: named };
  }
  const full = fold.aliases.get(named) ?? named;
  const exact = fold.cards.get(full);
  if (exact !== undefined) return { kind: "card", card: exact };
  const lower = named.toLowerCase();
  const matches = [...fold.cards.values()].filter((card) => card.identity.startsWith(lower));
  const same = matches.find((card) => card.identity === lower);
  if (same !== undefined) return { kind: "card", card: same };
  if (matches.length === 1) return { kind: "card", card: matches[0]! };
  if (matches.length > 1) {
    const names = matches.map((card) => card.identity).toSorted();
    return {
      refusal: [
        REFUSAL_AMBIGUOUS_ID,
        `brain_board: ${named} matches ${names.length} cards: ${names.join(", ")}`,
        names,
      ],
    };
  }
  return { refusal: missingTarget(named, incomplete) };
}

/** The refusal of an item the fold lacks: unknown, or not known to be absent. */
export function missingTarget(
  named: string,
  incomplete: ReadonlyArray<string>,
): readonly [string, string] {
  if (incomplete.length === 0) {
    return [REFUSAL_UNKNOWN_TARGET, `brain_board: no item ${named} on this board`];
  }
  return [
    REFUSAL_STORE_INCOMPLETE,
    `brain_board: ${named} may be on this board: it is not read in full (${incomplete.join(", ")})`,
  ];
}

/** The records of `card` that were applied, in fold order, for its heads. */
function appliedRecords(local: LocalRead, card: BoardCard): StoreRecord[] {
  return (local.fold.history.get(card.id) ?? [])
    .filter((entry) => entry.outcome !== "refused")
    .map((entry) => local.records.get(entry.record))
    .filter((record): record is StoreRecord => record !== undefined);
}

/** `seen` of a write: the heads its writer read of each group it changes (design D3.5). */
export function seenFor(local: LocalRead, card: BoardCard, groups: ReadonlyArray<FieldGroup>) {
  const applied = appliedRecords(local, card);
  const seen: Record<string, string[]> = {};
  for (const group of groups) seen[group] = groupHeads(applied, group);
  return seen;
}

/** The state `identity` is in on the board after a read: a card's state, a projected item's column. */
export function stateOf(
  local: LocalRead,
  board: BoardAnswer | null,
  identity: string,
): string | null {
  const card = [...local.fold.cards.values()].find((c) => c.identity === identity);
  if (card !== undefined) return card.state;
  return board?.items.find((item) => item.identity === identity)?.column ?? null;
}

export const text = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === "" ? undefined : trimmed;
};

/** The relay and evidence a write carries, when the request gives them. */
function grounds(request: WriteRequest): Record<string, string> {
  const relay = text(request.relay);
  return relay === undefined ? {} : { relay };
}

/**
 * The writes of a card action, or `null` when it would change nothing. Each
 * names the lifecycle its writer read, also where it changes none: the fold
 * tells by it which moves of the rule `observed` come second.
 */
export function cardWrites(
  request: WriteRequest,
  local: LocalRead,
  card: BoardCard,
  agent: string,
  session?: string,
): BoardWrite[] | Target | null {
  const id = card.id;
  // A claim and a note name the caller's session when it has one (D2, D9.8).
  const inSession = session === undefined ? {} : { session };
  const lifecycle = () => ({ seen: seenFor(local, card, [GROUP_LIFECYCLE]) });
  switch (request.action) {
    case "accept":
      if (card.state !== COLUMN_INBOX) return null;
      return [
        {
          kind: CARD_MOVE_KIND,
          body: { card: id, to: COLUMN_TODO, ...grounds(request), ...lifecycle() },
        },
      ];
    case "dismiss":
      if (card.state === STATE_DISMISSED) return null;
      return [
        {
          kind: CARD_CLOSE_KIND,
          body: { card: id, reason: STATE_DISMISSED, ...grounds(request), ...lifecycle() },
        },
      ];
    case "move": {
      const to = request.column ?? COLUMN_TODO;
      const waitingFor = text(request.waitingFor);
      const waiting = to === COLUMN_WAITING;
      if (
        card.state === to &&
        (!waiting ||
          (card.waitingFor === (waitingFor ?? card.waitingFor) &&
            (request.waitingOn === undefined || card.waitingOn === request.waitingOn)))
      ) {
        return null;
      }
      return [
        {
          kind: CARD_MOVE_KIND,
          body: {
            card: id,
            to,
            ...(waiting && waitingFor !== undefined ? { waiting_for: waitingFor } : {}),
            ...(waiting && request.waitingOn !== undefined
              ? { waiting_on: request.waitingOn }
              : {}),
            ...grounds(request),
            ...lifecycle(),
          },
        },
      ];
    }
    case "close":
    case "merge": {
      const reason = request.action === "merge" ? STATE_MERGED : (request.reason ?? COLUMN_DONE);
      if (card.state === reason) return null;
      let into: string | undefined;
      if (request.into !== undefined) {
        const target = resolveTarget(local.fold, request.into, local.incomplete);
        if ("refusal" in target || target.kind !== "card") return target;
        into = target.card.id;
      }
      const evidence = text(request.evidence);
      return [
        {
          kind: CARD_CLOSE_KIND,
          body: {
            card: id,
            reason,
            ...(into !== undefined ? { into } : {}),
            ...(evidence !== undefined ? { evidence } : {}),
            ...grounds(request),
            seen: seenFor(local, card, [GROUP_LIFECYCLE, GROUP_PARENT]),
          },
        },
      ];
    }
    case "reopen":
      if (card.column !== null && card.state !== COLUMN_DONE) return null;
      return [{ kind: CARD_REOPEN_KIND, body: { card: id, ...grounds(request), ...lifecycle() } }];
    case "defer": {
      const until = text(request.until);
      const condition = text(request.condition);
      const same =
        card.state === STATE_DEFERRED &&
        card.deferUntil === (until ?? null) &&
        card.deferCondition === (condition ?? null);
      if (same) return null;
      return [
        {
          kind: CARD_DEFER_KIND,
          body: {
            card: id,
            ...(until !== undefined ? { until } : {}),
            ...(condition !== undefined ? { condition } : {}),
            ...grounds(request),
            ...lifecycle(),
          },
        },
      ];
    }
    case "edit":
      return editWrites(request, local, card);
    case "claim":
      if (card.claims.some((claim) => claim.agent === agent)) return null;
      return [
        {
          kind: CARD_CLAIM_KIND,
          body: { card: id, ...inSession, ...grounds(request), ...lifecycle() },
        },
      ];
    case "release":
      if (!card.claims.some((claim) => claim.agent === agent)) return null;
      return [{ kind: CARD_RELEASE_KIND, body: { card: id, ...grounds(request), ...lifecycle() } }];
    case "note": {
      const progress = text(request.progress);
      const remainder = text(request.remainder);
      if (progress === undefined && remainder === undefined) return null;
      return [
        {
          kind: CARD_NOTE_KIND,
          body: {
            card: id,
            ...(progress !== undefined ? { progress } : {}),
            ...(remainder !== undefined ? { remainder } : {}),
            ...inSession,
            ...grounds(request),
            ...lifecycle(),
          },
        },
      ];
    }
    case "ack":
      if (card.proposals.length === 0) return null;
      return card.proposals.map((p) => ({
        kind: CARD_ACK_KIND,
        body: { card: id, proposal: p.record, ...grounds(request), ...lifecycle() },
      }));
    case "undo":
      return undoWrites(request, local, card);
    default:
      return null;
  }
}

/** An edit of the fields the request names that differ from the card's. */
function editWrites(
  request: WriteRequest,
  local: LocalRead,
  card: BoardCard,
): BoardWrite[] | Target | null {
  const body: Record<string, unknown> = {};
  const title = text(request.title);
  if (title !== undefined && title !== card.title) body["title"] = title;
  if (request.due !== undefined) {
    const due = text(request.due) ?? null;
    if (due !== card.due) body["due"] = due;
  }
  if (request.topic !== undefined) {
    const topic = text(request.topic) ?? null;
    if (topic !== card.topic) body["topic"] = topic;
  }
  if (request.parent !== undefined) {
    let parent: string | null = null;
    if (text(request.parent) !== undefined) {
      const target = resolveTarget(local.fold, request.parent);
      if ("refusal" in target || target.kind !== "card") return target;
      parent = target.card.id;
    }
    if (parent !== card.parent) body["parent"] = parent;
  }
  if (request.project !== undefined) {
    const project = text(request.project);
    const key = project === undefined ? null : boardProjectKey(project);
    if (project !== undefined && key === null) {
      return { refusal: [REFUSAL_INVALID_PROJECT, "brain_board: the project keys to nothing"] };
    }
    if (key !== card.project) {
      body["project"] = project === undefined ? null : project;
      if (project !== undefined) body["project_via"] = "explicit";
    }
  }
  const waitingFor =
    request.waitingFor === undefined ? undefined : (text(request.waitingFor) ?? null);
  if (waitingFor !== undefined && waitingFor !== card.waitingFor) body["waiting_for"] = waitingFor;
  if (request.waitingOn !== undefined && request.waitingOn !== card.waitingOn) {
    body["waiting_on"] = request.waitingOn;
  }
  if (Object.keys(body).length === 0) return null;
  const groups = [GROUP_LIFECYCLE as FieldGroup, ...groupOfRecord(CARD_EDIT_KIND, body)];
  return [
    {
      kind: CARD_EDIT_KIND,
      body: { card: card.id, ...body, ...grounds(request), seen: seenFor(local, card, groups) },
    },
  ];
}

/** The undo of the card's latest record in force that has an effect (not its create). */
function undoWrites(request: WriteRequest, local: LocalRead, card: BoardCard): BoardWrite[] | null {
  const entries = (local.fold.history.get(card.id) ?? []).filter(
    (entry) =>
      entry.outcome === "applied" &&
      entry.kind !== CARD_CREATE_KIND &&
      entry.reason !== HISTORY_ALIAS,
  );
  const last = entries.at(-1);
  if (last === undefined) return null;
  const target = local.records.get(last.record);
  if (target === undefined) return null;
  // A record of no group names the lifecycle, as every write of a card does.
  const own = target.kind === BOARD_UNDO_KIND ? [] : groupOfRecord(target.kind, target.body);
  const groups: ReadonlyArray<FieldGroup> = own.length === 0 ? [GROUP_LIFECYCLE] : own;
  const seen = seenFor(
    local,
    card,
    FIELD_GROUPS.filter((group) => groups.includes(group)),
  );
  return [{ kind: BOARD_UNDO_KIND, body: { target: target.id, ...grounds(request), seen } }];
}

/** The statement an undo of a projected item gives (D3.2): the item's own undo, or that it has none. */
export function noUndoLine(identity: string): string {
  if (identity.startsWith("milestone:")) {
    return "brain_board: a milestone's completion is undone with its topic's own undo (o2b topic undo)";
  }
  if (identity.startsWith("obligation:")) {
    return "brain_board: an obligation completion has no undo";
  }
  return "brain_board: a pledge fulfilment has no undo";
}
