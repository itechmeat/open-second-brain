/**
 * One card's state in the board fold, and how an applied record changes
 * it (change task-board, WP1; design D2, D3). `fold.ts` judges every
 * record with the permission table first; the functions here only apply a
 * record already permitted, and record what it changed so an undo can
 * restore it.
 */

import type { RecordBody, StoreRecord } from "../store-engine/index.ts";
import { isAuthority } from "../store/fold.ts";
import { parseHlc } from "../store-engine/index.ts";
import {
  BOARD_UNDO_KIND,
  CARD_ACK_KIND,
  CARD_CLAIM_KIND,
  CARD_CLOSE_KIND,
  CARD_DEFER_KIND,
  CARD_EDIT_KIND,
  CARD_EVIDENCE_KIND,
  CARD_EXPIRE_KIND,
  CARD_MOVE_KIND,
  CARD_NOTE_KIND,
  CARD_PROPOSAL_KIND,
  CARD_RELEASE_KIND,
  CARD_REOPEN_KIND,
  COLUMN_DOING,
  COLUMN_DONE,
  COLUMN_INBOX,
  COLUMN_TODO,
  COLUMN_WAITING,
  GROUP_LIFECYCLE,
  GROUP_WAITING,
  isBoardColumn,
  isBoardHistoryState,
  PROPOSAL_LOOKS_DONE,
  RULE_OBSERVED,
  STATE_DEFERRED,
  STATE_EXPIRED,
  type BoardActor,
  type BoardColumn,
  type BoardState,
  type FieldGroup,
  type ProjectVia,
  type WaitingOn,
} from "./constants.ts";
import type {
  BoardClaim,
  BoardEvidenceItem,
  BoardNote,
  BoardProposal,
  HistoryOutcome,
} from "./fold-types.ts";
import { groupOfRecord } from "./heads.ts";
import { claimColumn, type BoardSourceState, type ObservedCardFacts } from "./permissions.ts";
import type { ProposalBook } from "./fold-index.ts";
import type { BoardEvidenceEntry } from "./records.ts";

/** What applying a record needs from the fold: the open proposals and the history. */
export interface CardContext {
  /** The open proposals of the fold (`fold-index.ts`). */
  readonly proposals: ProposalBook;
  markOutcome(key: string, record: string, outcome: HistoryOutcome): void;
}

export interface Life {
  state: BoardState;
  before: BoardColumn | null;
  closeReason: string | null;
  into: string | null;
  deferUntil: string | null;
  deferCondition: string | null;
  waitingFor: string | null;
  waitingOn: WaitingOn | null;
}

export interface Fields {
  title: string;
  due: string | null;
  topic: string | null;
  parent: string | null;
  project: string | null;
  projectVia: ProjectVia | null;
}

/** What an edit changed: fields, the record that set the parent, and the waiting condition. */
export interface EditState {
  readonly fields: Partial<Fields>;
  readonly attach?: string | null;
  readonly waiting?: readonly [string | null, WaitingOn | null];
}

/** Claims and proposals a record took away from the card, or gave back to it. */
export interface Taken {
  readonly claims: ReadonlyArray<BoardClaim>;
  readonly proposals: ReadonlyArray<BoardProposal>;
}

const NOTHING_TAKEN: Taken = Object.freeze({ claims: [], proposals: [] });

/**
 * What an applied record changed, so an undo restores it (design D2.1,
 * spec board-cards "A transition can be undone"):
 *
 *  - `life`: the lifecycle before and after (a move, close, reopen,
 *    deferral, expiry), with the claims and the `looks-done` proposals a
 *    close cleared in `removed` (and, on an undo of that close, what it
 *    gave back in `restored`);
 *  - `fields`: an edit's fields before and after;
 *  - `presence`: an additive record (evidence, note, claim, proposal)
 *    shown or voided, with the column change of a claim in `life`;
 *  - `taken`: the claims a release removed, the proposal an ack closed.
 */
export type Effect =
  | {
      readonly kind: "life";
      readonly prior: Life;
      readonly after: Life;
      readonly removed: Taken;
      readonly restored: Taken;
    }
  | { readonly kind: "fields"; readonly prior: EditState; readonly after: EditState }
  | {
      readonly kind: "presence";
      readonly target: string;
      readonly prior: boolean;
      readonly after: boolean;
      readonly life: { readonly prior: Life; readonly after: Life } | null;
    }
  | { readonly kind: "taken"; readonly removed: Taken; readonly restored: Taken };

/** The state an undo of `effect` asks for: the lifecycle state before it, or `null` when it changed none. */
export function priorStateOf(effect: Effect | undefined): BoardState | null {
  if (effect?.kind === "life") return effect.prior.state;
  if (effect?.kind === "presence" && effect.life !== null) return effect.life.prior.state;
  return null;
}

export interface CardScratch {
  readonly id: string;
  readonly create: StoreRecord;
  fields: Fields;
  life: Life;
  /** The record that set the current parent. */
  attach: string | null;
  updatedMs: number;
  evidence: Array<{ record: string; entries: BoardEvidenceEntry[] }>;
  notes: BoardNote[];
  claims: BoardClaim[];
  /** Additive records an undo removed. */
  voided: Set<string>;
  /** Applied records in fold order, for the heads rule. */
  readonly applied: StoreRecord[];
  /** The last position of each applied record in `applied` (review of WP18, finding 7). */
  readonly appliedAt: Map<string, number>;
  /** The value each applied record left in each group it changed. */
  readonly outcomes: Map<string, string>;
  /** The lifecycle each applied lifecycle record left. */
  readonly lifeAfter: Map<string, Life>;
  readonly effects: Map<string, Effect>;
  /** The record each applied undo reversed. */
  readonly undid: Map<string, string>;
  /** Whether a hand other than the rule `observed` moved the card. */
  otherHand: boolean;
  /** The last note of the rule `observed` since its last move. */
  observedNote: string | null;
}

export const atMsOf = (record: StoreRecord): number => parseHlc(record.hlc)!.physical;
/** The counter of a record's clock stamp: its order among the records of one millisecond. */
export const clockCounterOf = (record: StoreRecord): number => parseHlc(record.hlc)!.counter;
export const text = (value: unknown): string | null => (typeof value === "string" ? value : null);
export const outcomeKey = (record: string, group: FieldGroup): string => `${record}\u0000${group}`;

export function actorOf(body: RecordBody): BoardActor | null {
  if (body["rule"] !== undefined) return "rule";
  return isAuthority(body["authority"]) ? body["authority"] : null;
}

export function isOpen(state: BoardSourceState): boolean {
  return state === COLUMN_INBOX || (isBoardColumn(state) && state !== COLUMN_DONE);
}

export function isClosed(state: BoardSourceState): boolean {
  return state === COLUMN_DONE || isBoardHistoryState(state);
}

/** The value a record left in a group, as a comparable string. */
export function groupValue(card: CardScratch, group: FieldGroup): string {
  if (group === GROUP_LIFECYCLE) return card.life.state;
  if (group === GROUP_WAITING) {
    return JSON.stringify([card.life.waitingFor, card.life.waitingOn]);
  }
  const key = group as keyof Fields;
  return JSON.stringify(card.fields[key] ?? null);
}

export function proposalOf(
  record: StoreRecord,
  card: string,
  proposal: string,
  into: string | null,
): BoardProposal {
  return { record: record.id, card, proposal, into, agent: record.agent, atMs: atMsOf(record) };
}

export function newCardScratch(record: StoreRecord): CardScratch {
  const body = record.body;
  const column = body["column"] as BoardColumn;
  const card: CardScratch = {
    id: body["card"] as string,
    create: record,
    fields: {
      title: body["title"] as string,
      due: text(body["due"]),
      topic: text(body["topic"]),
      parent: text(body["parent"]),
      project: text(body["project"]),
      projectVia: (text(body["project_via"]) as ProjectVia | null) ?? null,
    },
    life: {
      state: column,
      before: null,
      closeReason: null,
      into: null,
      deferUntil: null,
      deferCondition: null,
      waitingFor: text(body["waiting_for"]),
      waitingOn:
        column === COLUMN_WAITING ? ((text(body["waiting_on"]) as WaitingOn | null) ?? null) : null,
    },
    attach: text(body["parent"]) === null ? null : record.id,
    updatedMs: atMsOf(record),
    evidence: [{ record: record.id, entries: body["evidence"] as BoardEvidenceEntry[] }],
    notes: [],
    claims: [],
    voided: new Set(),
    applied: [],
    appliedAt: new Map(),
    outcomes: new Map(),
    lifeAfter: new Map(),
    effects: new Map(),
    undid: new Map(),
    otherHand: false,
    observedNote: null,
  };
  return card;
}

/** Whether `body` is of the rule for observed work. */
export const isObserved = (body: RecordBody): boolean => body["rule"] === RULE_OBSERVED;

/** Whether `card` is in Done by the rule `observed`, which closes only what no other hand moved. */
const closedByRule = (card: CardScratch): boolean =>
  card.life.state === COLUMN_DONE && isObserved(card.create.body) && !card.otherHand;

/** What the records applied so far say of `card` to the rule `observed`. */
export function observedFacts(card: CardScratch): ObservedCardFacts {
  return {
    own: isObserved(card.create.body),
    otherHand: card.otherHand,
    noted: card.observedNote !== null && !card.voided.has(card.observedNote),
  };
}

/**
 * Keep whether another hand moved the card, after `record` was applied from
 * `from` (what its writer read) to `to`, on a card that was in `was`. A move
 * counts by what it asks for, not by what it changed, so it counts the same
 * whether a record of the rule from the same moment was applied before it.
 */
export function keepHand(
  card: CardScratch,
  record: StoreRecord,
  from: BoardState,
  to: BoardSourceState,
  was: BoardState,
): void {
  if (isObserved(record.body)) {
    card.observedNote = record.kind === CARD_NOTE_KIND ? record.id : null;
    return;
  }
  if (record.kind === BOARD_UNDO_KIND) {
    const undone = card.effects.get(record.body["target"] as string);
    if (priorStateOf(undone) !== null) card.otherHand = true;
  } else if (
    groupOfRecord(record.kind, record.body).includes(GROUP_LIFECYCLE) ||
    (record.kind === CARD_CLAIM_KIND && (from !== to || was !== card.life.state))
  ) {
    card.otherHand = true;
  }
}

function setLife(
  card: CardScratch,
  record: StoreRecord,
  after: Life,
  removed: Taken = NOTHING_TAKEN,
  restored: Taken = NOTHING_TAKEN,
): void {
  card.effects.set(record.id, { kind: "life", prior: { ...card.life }, after, removed, restored });
  card.life = after;
}

/** Fold order of claims and proposals given back: device time, then record id. */
const byTime = <T extends { readonly atMs: number; readonly record: string }>(a: T, b: T): number =>
  a.atMs - b.atMs || (a.record < b.record ? -1 : a.record > b.record ? 1 : 0);

/** Give back what `back` holds and take away what `away` holds (an undo of a taking record). */
function exchange(ctx: CardContext, card: CardScratch, back: Taken, away: Taken): void {
  const gone = new Set([...away.claims, ...away.proposals].map((item) => item.record));
  const claims = card.claims.filter((c) => !gone.has(c.record));
  card.claims = back.claims.length === 0 ? claims : [...claims, ...back.claims].toSorted(byTime);
  ctx.proposals.removeRecords(gone);
  if (back.proposals.length > 0) ctx.proposals.restore(back.proposals);
}

type PresenceLife = Extract<Effect, { kind: "presence" }>["life"];

const presence = (record: StoreRecord, life: PresenceLife = null): Effect => ({
  kind: "presence",
  target: record.id,
  prior: false,
  after: true,
  life,
});

export function applyCardRecord(
  ctx: CardContext,
  card: CardScratch,
  record: StoreRecord,
  from: Life,
  to: BoardSourceState,
): void {
  const body = record.body;
  const base = { ...card.life };
  const beforeColumn = (isBoardColumn(from.state) ? from.state : from.before) as BoardColumn | null;
  switch (record.kind) {
    case CARD_MOVE_KIND: {
      const waiting = to === COLUMN_WAITING;
      setLife(card, record, {
        ...base,
        state: to as BoardColumn,
        before: null,
        closeReason: null,
        into: null,
        deferUntil: null,
        deferCondition: null,
        waitingFor: waiting ? text(body["waiting_for"]) : null,
        waitingOn: waiting ? ((text(body["waiting_on"]) as WaitingOn | null) ?? null) : null,
      });
      return;
    }
    case CARD_CLOSE_KIND: {
      // A close clears every claim and the card's looks-done proposals (design D3.4);
      // the effect keeps them so an undo of the close gives them back.
      const removed: Taken = {
        claims: card.claims,
        proposals: ctx.proposals.ofCard(card.id).filter((p) => p.proposal === PROPOSAL_LOOKS_DONE),
      };
      exchange(ctx, card, NOTHING_TAKEN, removed);
      setLife(
        card,
        record,
        {
          ...base,
          state: to as BoardState,
          before: beforeColumn,
          closeReason: body["reason"] as string,
          into: text(body["into"]),
        },
        removed,
      );
      return;
    }
    case CARD_DEFER_KIND:
      setLife(card, record, {
        ...base,
        state: STATE_DEFERRED,
        before: beforeColumn,
        // The rule closed its card at the moment it was deferred: the deferral wins.
        ...(closedByRule(card) ? { closeReason: null } : {}),
        deferUntil: text(body["until"]),
        deferCondition: text(body["condition"]),
      });
      return;
    case CARD_EXPIRE_KIND:
      setLife(card, record, { ...base, state: STATE_EXPIRED, before: COLUMN_INBOX });
      return;
    case CARD_REOPEN_KIND:
      setLife(card, record, {
        ...base,
        state: to as BoardColumn,
        before: null,
        closeReason: null,
        into: null,
        deferUntil: null,
        deferCondition: null,
      });
      return;
    case CARD_EDIT_KIND:
      applyEdit(card, record);
      return;
    case CARD_EVIDENCE_KIND:
      card.evidence.push({
        record: record.id,
        entries: body["evidence"] as BoardEvidenceEntry[],
      });
      card.effects.set(record.id, presence(record));
      return;
    case CARD_NOTE_KIND:
      card.notes.push({
        record: record.id,
        agent: record.agent,
        atMs: atMsOf(record),
        progress: text(body["progress"]),
        remainder: text(body["remainder"]),
        session: text(body["session"]),
      });
      card.effects.set(record.id, presence(record));
      return;
    case CARD_CLAIM_KIND: {
      // A claim moves Inbox and To do to Doing; the effect keeps the column change.
      let life: { prior: Life; after: Life } | null = null;
      const prior = { ...card.life };
      if (prior.state === COLUMN_INBOX || prior.state === COLUMN_TODO) {
        card.life = { ...prior, state: claimColumn(prior.state) };
        life = { prior, after: { ...card.life } };
      } else if (from.state === COLUMN_TODO && closedByRule(card)) {
        // The rule closed its card at the moment it was claimed out of To do: the claim wins.
        card.life = { ...prior, state: COLUMN_DOING, before: null, closeReason: null };
        life = { prior, after: { ...card.life } };
      }
      card.claims.push({
        agent: record.agent,
        atMs: atMsOf(record),
        record: record.id,
        session: text(body["session"]),
      });
      card.effects.set(record.id, presence(record, life));
      return;
    }
    case CARD_RELEASE_KIND: {
      const removed: Taken = {
        claims: card.claims.filter((claim) => claim.agent === record.agent),
        proposals: [],
      };
      exchange(ctx, card, NOTHING_TAKEN, removed);
      card.effects.set(record.id, { kind: "taken", removed, restored: NOTHING_TAKEN });
      return;
    }
    case CARD_PROPOSAL_KIND:
      ctx.proposals.push(
        proposalOf(record, card.id, body["proposal"] as string, text(body["into"])),
      );
      card.effects.set(record.id, presence(record));
      return;
    case CARD_ACK_KIND: {
      const removed: Taken = {
        claims: [],
        proposals: ctx.proposals.ofRecord(text(body["proposal"]) ?? ""),
      };
      exchange(ctx, card, NOTHING_TAKEN, removed);
      card.effects.set(record.id, { kind: "taken", removed, restored: NOTHING_TAKEN });
      return;
    }
    case BOARD_UNDO_KIND:
      applyUndo(ctx, card, record);
      return;
    default:
      return;
  }
}

function applyEdit(card: CardScratch, record: StoreRecord): void {
  const body = record.body;
  const prior: Partial<Fields> = {};
  const after: Partial<Fields> = {};
  for (const field of ["title", "due", "topic", "parent", "project"] as const) {
    if (body[field] === undefined) continue;
    prior[field] = card.fields[field] as never;
    after[field] = (field === "title" ? body[field] : text(body[field])) as never;
  }
  if (body["project"] !== undefined) {
    prior.projectVia = card.fields.projectVia;
    after.projectVia = (text(body["project_via"]) as ProjectVia | null) ?? null;
  }
  const before: EditState = {
    fields: prior,
    ...(body["parent"] !== undefined ? { attach: card.attach } : {}),
    ...(body["waiting_for"] !== undefined || body["waiting_on"] !== undefined
      ? { waiting: [card.life.waitingFor, card.life.waitingOn] as const }
      : {}),
  };
  card.fields = { ...card.fields, ...after };
  if (body["parent"] !== undefined) card.attach = text(body["parent"]) === null ? null : record.id;
  if (body["waiting_for"] !== undefined || body["waiting_on"] !== undefined) {
    const life = { ...card.life };
    if (body["waiting_for"] !== undefined) life.waitingFor = text(body["waiting_for"]);
    if (body["waiting_on"] !== undefined) life.waitingOn = text(body["waiting_on"]) as WaitingOn;
    card.life = life;
  }
  const changed: EditState = {
    fields: after,
    ...(before.attach !== undefined ? { attach: card.attach } : {}),
    ...(before.waiting !== undefined
      ? { waiting: [card.life.waitingFor, card.life.waitingOn] as const }
      : {}),
  };
  card.effects.set(record.id, { kind: "fields", prior: before, after: changed });
}

/** Put the card back in an edit state an effect recorded. */
function restoreEdit(card: CardScratch, state: EditState): void {
  card.fields = { ...card.fields, ...state.fields };
  if (state.attach !== undefined) card.attach = state.attach;
  if (state.waiting !== undefined) {
    card.life = { ...card.life, waitingFor: state.waiting[0], waitingOn: state.waiting[1] };
  }
}

function applyUndo(ctx: CardContext, card: CardScratch, record: StoreRecord): void {
  const target = record.body["target"] as string;
  const effect = card.effects.get(target)!;
  if (effect.kind === "life") {
    exchange(ctx, card, effect.removed, effect.restored);
    setLife(card, record, { ...effect.prior }, effect.restored, effect.removed);
  } else if (effect.kind === "fields") {
    card.effects.set(record.id, { kind: "fields", prior: effect.after, after: effect.prior });
    restoreEdit(card, effect.prior);
  } else if (effect.kind === "taken") {
    exchange(ctx, card, effect.removed, effect.restored);
    card.effects.set(record.id, {
      kind: "taken",
      removed: effect.restored,
      restored: effect.removed,
    });
  } else {
    if (effect.prior) card.voided.delete(effect.target);
    else card.voided.add(effect.target);
    if (effect.life !== null) card.life = { ...effect.life.prior };
    card.effects.set(record.id, {
      kind: "presence",
      target: effect.target,
      prior: effect.after,
      after: effect.prior,
      life: effect.life === null ? null : { prior: effect.life.after, after: effect.life.prior },
    });
  }
  card.undid.set(record.id, target);
  // The history follows the state: every record of an undo chain is
  // applied while no undo of it is in force, and undone otherwise.
  for (const id of new Set([...card.undid.keys(), ...card.undid.values()])) {
    ctx.markOutcome(card.id, id, inForce(card, id) ? "applied" : "undone");
  }
}

/** Whether the effect of the applied record `id` is in force: no undo of it is in force. */
export function inForce(card: CardScratch, id: string): boolean {
  for (const [undo, target] of card.undid) {
    if (target === id && inForce(card, undo)) return false;
  }
  return true;
}

/**
 * Whether an undo of the applied record `target` may apply (review of WP2,
 * finding 1; design D2.1): an undo is judged against the state its
 * target's effect is in. The target must be in force (a target already
 * undone, and not done again by an undo of that undo, is refused), and the
 * record its chain of undos ends at must be in the state the undo flips
 * (in force for an odd chain, which reverts it; undone for an even one,
 * which applies it again), so no effect is restored or reverted twice.
 */
export function undoApplies(card: CardScratch, target: string): boolean {
  if (!inForce(card, target)) return false;
  let root = target;
  let depth = 1;
  for (let next = card.undid.get(root); next !== undefined; next = card.undid.get(root)) {
    root = next;
    depth += 1;
  }
  return depth % 2 === 1 ? inForce(card, root) : !inForce(card, root);
}

/**
 * The evidence a card shows, each identical entry once, in fold order (lead
 * ruling on the report of WP11, item 3): two executions of one capture from
 * one board state write the same quote twice; the records stay as written,
 * and the card's text, `why`, the JSON answer and the corroboration see it
 * once. The first record that holds it is the one named.
 */
export function shownOnce(items: ReadonlyArray<BoardEvidenceItem>): BoardEvidenceItem[] {
  const out: BoardEvidenceItem[] = [];
  const held = new Set<string>();
  for (const item of items) {
    const key = entryKey(item.entry);
    if (held.has(key)) continue;
    held.add(key);
    out.push(item);
  }
  return out;
}

/** A field of an evidence entry in its key: a missing field, `null` and a value are three. */
const field = (value: unknown): unknown => (value === undefined ? ["missing"] : ["is", value]);

/**
 * What makes two shown evidence entries one, as a text (a key, so the
 * evidence of a card is deduplicated in linear time): the same session,
 * turn and role, and the same span, or the same words where there is no
 * span; an entry with a span and one without are never one. A field the
 * entry does not hold differs from one it holds as `null` (review of WP18,
 * finding 2), as the strict comparison of the fold before it did.
 */
function entryKey(entry: BoardEvidenceEntry): string {
  const { session, turn, role, quote } = entry;
  const span = entry.span as BoardEvidenceEntry["span"] | undefined;
  const where =
    span === undefined
      ? ["no-span", quote]
      : span === null
        ? ["null-span", quote]
        : ["span", span.start, span.end];
  return JSON.stringify([field(session), field(turn), field(role), where]);
}

/** Record `record` as applied to `card`, its position indexed (review of WP18, finding 7). */
export function pushApplied(card: CardScratch, record: StoreRecord): void {
  card.appliedAt.set(record.id, card.applied.length);
  card.applied.push(record);
}

/**
 * The lifecycle the last applied record among `named` left, or `null`:
 * what a scan of the card's applied records in fold order found, looked up
 * by position instead (review of WP18, finding 7).
 */
export function lastLifeNamed(card: CardScratch, named: ReadonlySet<string>): Life | null {
  let last = -1;
  let found: Life | null = null;
  for (const id of named) {
    const position = card.appliedAt.get(id);
    const life = card.lifeAfter.get(id);
    if (position !== undefined && life !== undefined && position > last) {
      last = position;
      found = life;
    }
  }
  return found;
}
