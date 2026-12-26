/**
 * The permission table of design D2 (change task-board, WP1).
 *
 * {@link permitTransition} decides whether one record may make its
 * transition, keyed by the source state (the state the record's `seen`
 * heads give, design D3.5; for the rule `observed` the state the applied
 * records give), the state it asks for, its actor and what it carries
 * (`relay`, `evidence`, `rule`). Authority does not order records: this table is the decision. The writers ask it before writing
 * and the fold asks it again for every record, so a record an old or
 * foreign writer wrote that merely names a rule is refused when the
 * rule's condition does not hold in the records the fold holds.
 *
 * Pure: it reads only its input. The rule facts (the card's evidence
 * records, its last record's time, a topic's status, the parent and the
 * merge target as the writer saw them) come from the fold in `rules`.
 */

import { authorityRank, isAuthority } from "../store/fold.ts";
import type { Authority } from "../store/constants.ts";
import type { RecordBody } from "../store-engine/index.ts";
import {
  AGENT_ACCEPTED_ORIGINS,
  AGENT_INBOX_ORIGINS,
  BOARD_DONE_KIND,
  BOARD_PLACEMENT_KIND,
  BOARD_RECEIPT_KIND,
  BOARD_RULES,
  BOARD_UNDO_KIND,
  CARD_ACK_KIND,
  CARD_CLAIM_KIND,
  CARD_CLOSE_KIND,
  CARD_CREATE_KIND,
  CARD_DEFER_KIND,
  CARD_EDIT_KIND,
  CARD_EVIDENCE_KIND,
  CARD_EXPIRE_KIND,
  CARD_MOVE_KIND,
  CARD_NOTE_KIND,
  CARD_PROPOSAL_KIND,
  CARD_RELEASE_KIND,
  CARD_REOPEN_KIND,
  CLOSE_REASONS_WITH_TARGET,
  COLUMN_DOING,
  COLUMN_DONE,
  COLUMN_INBOX,
  COLUMN_TODO,
  ENDED_TOPIC_STATUSES,
  isBoardColumn,
  isBoardHistoryState,
  LINEAGE_UNKNOWN,
  OPEN_COLUMNS,
  REFUSAL_CORROBORATION,
  REFUSAL_EXPIRY_NOT_DUE,
  REFUSAL_GRANDCHILD,
  REFUSAL_LOOKS_DONE,
  REFUSAL_NEEDS_NOTE,
  REFUSAL_NEEDS_RELAY,
  REFUSAL_NOT_PERMITTED,
  REFUSAL_OPEN_CHILDREN,
  REFUSAL_OTHER_HAND,
  REFUSAL_PARENT_CLOSED,
  REFUSAL_ROUTE_NOT_HELD,
  REFUSAL_TARGET_CLOSED,
  REFUSAL_UNKNOWN_RULE,
  REFUSAL_UNKNOWN_TARGET,
  REFUSAL_WEAKER_AUTHORITY,
  RELAYED_ORIGIN,
  RULE_CORROBORATED,
  RULE_EXPIRY,
  RULE_OBSERVED,
  RULE_ROUTED,
  STATE_DEFERRED,
  STATE_EXPIRED,
  type BoardActor,
  type BoardColumn,
  type BoardState,
  type CloseReason,
  type OriginKind,
} from "./constants.ts";
import { BOARD_INBOX_EXPIRY_DAYS_DEFAULT } from "../paths/index.ts";
import type { BoardEvidenceEntry } from "./records.ts";

/** The state a record is judged from or asks for: `nothing` before a create, `projected` for a projected item. */
export type BoardSourceState = "nothing" | "projected" | BoardState;

/** A record as the table reads it: its kind and body. */
export interface PermitRecord {
  readonly kind: string;
  readonly body: RecordBody;
}

/** What the applied records say of a card a record of the rule `observed` concerns. */
export interface ObservedCardFacts {
  /** Whether the rule made the card. */
  readonly own: boolean;
  /** Whether another hand moved, closed, deferred or undid it: the rule is done with it. */
  readonly otherHand: boolean;
  /** Whether a note of the rule stands since its last move. */
  readonly noted: boolean;
}

/** The facts of the rule checks, supplied by the fold from the records it holds. */
export interface PermitRules {
  /** The record's own time (ms), for `expiry`. */
  readonly atMs?: number;
  /** The time (ms) of the card's last record before this one, for `expiry`. */
  readonly lastRecordMs?: number | null;
  /** `board.inbox_expiry_days`; the default when absent. */
  readonly inboxExpiryDays?: number;
  /** The card's evidence records the fold holds, by record id, for `corroborated`. */
  readonly evidence?: ReadonlyMap<string, ReadonlyArray<BoardEvidenceEntry>>;
  /** The status of the topic a topic edit names, `null` when the fold holds no such topic. */
  readonly topicStatus?: string | null;
  /** The card's topic before the record. */
  readonly currentTopic?: string | null;
  /** The parent the record names, as its writer saw it; `null` when the fold holds no such card. */
  readonly parent?: { readonly state: BoardSourceState; readonly hasParent: boolean } | null;
  /** Whether the card is itself a parent (a card with children cannot become a child). */
  readonly hasChildren?: boolean;
  /** The open children a close would leave, by identity. */
  readonly openChildren?: ReadonlyArray<string>;
  /** The card a merge or a supersede goes into; `null` when the fold holds no such card. */
  readonly into?: { readonly state: BoardSourceState } | null;
  /** Whether the fold holds, open on the card, the proposal an ack names. */
  readonly proposalHeld?: boolean;
  /** The record an undo reverses. */
  readonly undone?: {
    readonly kind: string;
    readonly authority: Authority;
    readonly body?: RecordBody;
  };
  /** The card a record of the rule `observed` concerns, or the one its create joins. */
  readonly observedCard?: ObservedCardFacts;
}

/** The input of {@link permitTransition}. */
export interface PermitInput {
  readonly from: BoardSourceState;
  readonly to: BoardSourceState;
  readonly actor: BoardActor;
  readonly record: PermitRecord;
  readonly rules: PermitRules;
}

/** The table's answer. A refusal `looks-done` means the record only proposes completion. */
export type Permit = { readonly ok: true } | { readonly ok: false; readonly reason: string };

const OK: Permit = Object.freeze({ ok: true });
const no = (reason: string): Permit => ({ ok: false, reason });
const NOT_PERMITTED = no(REFUSAL_NOT_PERMITTED);
const DAY_MS = 24 * 60 * 60 * 1000;

function hasText(body: RecordBody, field: string): boolean {
  const value = body[field];
  return typeof value === "string" && value.trim() !== "";
}

const relayed = (body: RecordBody): boolean => hasText(body, "relay");

function isOpenColumn(state: BoardSourceState): boolean {
  return (OPEN_COLUMNS as ReadonlyArray<string>).includes(state);
}

/** Inbox or an accepted open column: a card that is not closed. */
function isOpenState(state: BoardSourceState): boolean {
  return state === COLUMN_INBOX || isOpenColumn(state);
}

function isClosedState(state: BoardSourceState): boolean {
  return state === COLUMN_DONE || isBoardHistoryState(state);
}

/** Human yes, agent only with `relay`, model and rule no. */
function humanOrRelay(actor: BoardActor, body: RecordBody): Permit {
  if (actor === "human") return OK;
  if (actor === "agent") return relayed(body) ? OK : no(REFUSAL_NEEDS_RELAY);
  return NOT_PERMITTED;
}

/** Human and agent yes, model and rule no. */
function humanOrAgent(actor: BoardActor): Permit {
  return actor === "human" || actor === "agent" ? OK : NOT_PERMITTED;
}

/**
 * The known lineage roots for which an evidence record counts toward the
 * corroboration (design D7.3): the roots of its entries that are checked,
 * not generated quotes of the user's own turn. A record counts by its
 * entries (review of WP8, finding 10): other entries beside such a quote
 * neither disqualify it nor count.
 */
export function corroboratingRoots(
  entries: ReadonlyArray<BoardEvidenceEntry> | undefined,
): ReadonlySet<string> {
  const roots = new Set<string>();
  for (const entry of entries ?? []) {
    if (entry.checked !== true || entry.generated !== false || entry.role !== "user") continue;
    const root = entry.lineage_root;
    if (typeof root !== "string" || root.trim() === "" || root === LINEAGE_UNKNOWN) continue;
    roots.add(root);
  }
  return roots;
}

/** Whether two records' counting roots hold two different roots, one from each. */
export function rootsDiffer(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  for (const one of a) {
    for (const other of b) if (one !== other) return true;
  }
  return false;
}

/** Design D7.3: two referenced evidence records on the card, checked user quotes of two known roots. */
function corroborationHolds(body: RecordBody, rules: PermitRules): boolean {
  const refs = body["references"];
  if (!Array.isArray(refs) || refs.length !== 2 || refs[0] === refs[1]) return false;
  const [a, b] = refs.map((ref) => corroboratingRoots(rules.evidence?.get(String(ref))));
  return rootsDiffer(a!, b!);
}

/** A move, an acceptance or a claim that changes the column. */
function permitColumnChange(
  from: BoardSourceState,
  to: BoardSourceState,
  actor: BoardActor,
  body: RecordBody,
  rules: PermitRules,
): Permit {
  if (from === COLUMN_INBOX && isOpenColumn(to)) {
    if (actor === "rule") {
      if (body["rule"] !== RULE_CORROBORATED || to !== COLUMN_TODO) return NOT_PERMITTED;
      return corroborationHolds(body, rules) ? OK : no(REFUSAL_CORROBORATION);
    }
    return humanOrRelay(actor, body);
  }
  if (isOpenColumn(from) && isOpenColumn(to)) return humanOrAgent(actor);
  return NOT_PERMITTED;
}

function permitClose(
  from: BoardSourceState,
  actor: BoardActor,
  body: RecordBody,
  rules: PermitRules,
): Permit {
  const reason = body["reason"] as CloseReason;
  let verdict: Permit;
  if (reason === COLUMN_DONE) {
    if (from === COLUMN_INBOX) verdict = humanOrRelay(actor, body);
    else if (isOpenColumn(from)) {
      if (actor === "human") verdict = OK;
      else if (actor === "agent") {
        verdict = hasText(body, "evidence") || relayed(body) ? OK : no(REFUSAL_LOOKS_DONE);
      } else if (actor === "model") verdict = no(REFUSAL_LOOKS_DONE);
      else verdict = NOT_PERMITTED;
    } else verdict = NOT_PERMITTED;
  } else {
    verdict = isOpenState(from) ? humanOrRelay(actor, body) : NOT_PERMITTED;
  }
  if (!verdict.ok) return verdict;
  if (CLOSE_REASONS_WITH_TARGET.includes(reason) && rules.into !== undefined) {
    if (rules.into === null) return no(REFUSAL_UNKNOWN_TARGET);
    if (!isOpenState(rules.into.state)) return no(REFUSAL_TARGET_CLOSED);
  }
  if ((rules.openChildren ?? []).length > 0) return no(REFUSAL_OPEN_CHILDREN);
  return OK;
}

/** The parent a create or an edit names, as its writer saw it (design D3.3). */
function permitParent(body: RecordBody, rules: PermitRules): Permit {
  const parent = body["parent"];
  if (parent === undefined || parent === null || rules.parent === undefined) return OK;
  if (rules.parent === null) return no(REFUSAL_UNKNOWN_TARGET);
  if (isClosedState(rules.parent.state)) return no(REFUSAL_PARENT_CLOSED);
  if (rules.parent.hasParent || rules.hasChildren === true) return no(REFUSAL_GRANDCHILD);
  return OK;
}

function permitCreate(
  to: BoardSourceState,
  actor: BoardActor,
  body: RecordBody,
  rules: PermitRules,
) {
  const origin = body["origin"] as OriginKind;
  let verdict: Permit;
  if (to === COLUMN_INBOX) {
    if (actor === "human") verdict = OK;
    else if (actor === "agent" || actor === "model") {
      verdict = AGENT_INBOX_ORIGINS.includes(origin) ? OK : NOT_PERMITTED;
    } else verdict = NOT_PERMITTED;
  } else if (isBoardColumn(to) && to !== COLUMN_DONE) {
    if (actor === "human") verdict = OK;
    else if (actor === "agent") {
      if (AGENT_ACCEPTED_ORIGINS.includes(origin)) verdict = OK;
      else if (origin === RELAYED_ORIGIN) verdict = relayed(body) ? OK : no(REFUSAL_NEEDS_RELAY);
      else verdict = NOT_PERMITTED;
    } else verdict = NOT_PERMITTED;
  } else verdict = NOT_PERMITTED;
  return verdict.ok ? permitParent(body, rules) : verdict;
}

/** Whether every quote of a create is a checked one of the user's own turn. */
function quotesChecked(body: RecordBody): boolean {
  const entries = (body["evidence"] ?? []) as ReadonlyArray<BoardEvidenceEntry>;
  return (
    entries.length > 0 &&
    entries.every((e) => e.checked === true && e.generated === false && e.role === "user")
  );
}

/**
 * The whole row of the rule `observed` (spec board-observed-work "The rule
 * has a narrow permission"): it creates a request in Doing with a checked
 * quote, and on a card it made, while no other hand moved it, it writes a
 * note, moves between Doing and To do and closes as done with evidence.
 * Everything else is refused here, so no other row has to name the rule.
 */
function permitObserved({ from, to, record, rules }: PermitInput): Permit {
  const { kind, body } = record;
  const card = rules.observedCard;
  const creates = kind === CARD_CREATE_KIND;
  if (creates) {
    // A child would hold another hand's card open, so a card of the rule has no parent.
    const request = from === "nothing" && to === COLUMN_DOING && body["origin"] === RELAYED_ORIGIN;
    if (!request || (body["parent"] ?? null) !== null || !quotesChecked(body)) return NOT_PERMITTED;
    if (card === undefined) return OK;
  }
  if (card === undefined || !card.own) return NOT_PERMITTED;
  if (card.otherHand) return no(REFUSAL_OTHER_HAND);
  if (creates || kind === CARD_NOTE_KIND) return OK;
  if (from !== COLUMN_DOING && from !== COLUMN_TODO) return NOT_PERMITTED;
  if (kind === CARD_MOVE_KIND) {
    if (from === COLUMN_TODO) return to === COLUMN_DOING ? OK : NOT_PERMITTED;
    if (to !== COLUMN_TODO) return NOT_PERMITTED;
    return card.noted ? OK : no(REFUSAL_NEEDS_NOTE);
  }
  if (kind === CARD_CLOSE_KIND && body["reason"] === COLUMN_DONE && hasText(body, "evidence")) {
    return (rules.openChildren ?? []).length > 0 ? no(REFUSAL_OPEN_CHILDREN) : OK;
  }
  return NOT_PERMITTED;
}

/** The fields of an edit, each with its row of the table. */
function permitEdit(
  from: BoardSourceState,
  actor: BoardActor,
  body: RecordBody,
  rules: PermitRules,
) {
  if (!isOpenState(from)) return NOT_PERMITTED;
  const touched = (field: string): boolean => body[field] !== undefined;
  const verdicts: Permit[] = [];
  if (actor === "rule") {
    // The only rule edit is a validated routing answer: a topic, on a card with none.
    const onlyTopic = ["title", "due", "waiting_for", "waiting_on", "parent", "project"].every(
      (field) => !touched(field),
    );
    if (body["rule"] !== RULE_ROUTED || !touched("topic") || !onlyTopic) return NOT_PERMITTED;
    const status = rules.topicStatus ?? null;
    const routable =
      (rules.currentTopic ?? null) === null &&
      status !== null &&
      !ENDED_TOPIC_STATUSES.includes(status);
    return routable ? OK : no(REFUSAL_ROUTE_NOT_HELD);
  }
  for (const field of ["title", "due", "parent", "project"]) {
    if (touched(field)) verdicts.push(humanOrRelay(actor, body));
  }
  for (const field of ["waiting_for", "waiting_on", "topic"]) {
    if (touched(field)) verdicts.push(humanOrAgent(actor));
  }
  const refusal = verdicts.find((verdict) => !verdict.ok);
  if (refusal !== undefined) return refusal;
  return permitParent(body, rules);
}

function permitExpire(
  from: BoardSourceState,
  actor: BoardActor,
  body: RecordBody,
  rules: PermitRules,
) {
  if (actor !== "rule" || body["rule"] !== RULE_EXPIRY || from !== COLUMN_INBOX)
    return NOT_PERMITTED;
  const days = rules.inboxExpiryDays ?? BOARD_INBOX_EXPIRY_DAYS_DEFAULT;
  const last = rules.lastRecordMs ?? null;
  if (last === null || rules.atMs === undefined) return no(REFUSAL_EXPIRY_NOT_DUE);
  return rules.atMs - last > days * DAY_MS ? OK : no(REFUSAL_EXPIRY_NOT_DUE);
}

/**
 * An undo, judged as the transition its effect causes (design D2.1): its
 * authority at least the target's, and the actor may make that transition
 * from the current state.
 */
function permitUndo(input: PermitInput): Permit {
  const { from, to, actor, record, rules } = input;
  const undone = rules.undone;
  if (undone === undefined) return no(REFUSAL_UNKNOWN_TARGET);
  const authority = record.body["authority"];
  if (!isAuthority(authority) || authorityRank(authority) < authorityRank(undone.authority)) {
    return no(REFUSAL_WEAKER_AUTHORITY);
  }
  const body = record.body;
  if (from === to) {
    // A same-state effect: the row of the record it reverses, for this actor.
    const { rule: _rule, ...rest } = undone.body ?? {};
    const effect = { ...rest, authority, relay: body["relay"], evidence: body["evidence"] };
    return permitTransition({ ...input, record: { kind: undone.kind, body: effect } });
  }
  if (isClosedState(from) && isBoardColumn(to) && to !== COLUMN_DONE) {
    return humanOrRelay(actor, body);
  }
  if (isOpenState(from) && isOpenColumn(to))
    return permitColumnChange(from, to, actor, body, rules);
  if (isOpenState(from) && to === COLUMN_DONE) {
    if (from === COLUMN_INBOX) return humanOrRelay(actor, body);
    if (actor === "human") return OK;
    return actor === "agent" && (hasText(body, "evidence") || relayed(body))
      ? OK
      : no(REFUSAL_NEEDS_RELAY);
  }
  if (isOpenState(from) && isBoardHistoryState(to) && to !== STATE_EXPIRED) {
    if (to === STATE_DEFERRED && from === COLUMN_INBOX) return NOT_PERMITTED;
    return humanOrRelay(actor, body);
  }
  return NOT_PERMITTED;
}

/** Whether `record`, by `actor`, may go from `from` to `to` (the table of design D2). */
export function permitTransition(input: PermitInput): Permit {
  const { from, to, actor, record, rules } = input;
  const body = record.body;
  const rule = body["rule"];
  if (rule !== undefined && !(BOARD_RULES as ReadonlyArray<unknown>).includes(rule)) {
    return no(REFUSAL_UNKNOWN_RULE);
  }
  if (rule === RULE_OBSERVED) return permitObserved(input);
  if (from === "projected") {
    if (record.kind === BOARD_PLACEMENT_KIND) {
      return isOpenColumn(to) || to === from ? humanOrAgent(actor) : NOT_PERMITTED;
    }
    if (record.kind === BOARD_RECEIPT_KIND || record.kind === BOARD_DONE_KIND) {
      return humanOrAgent(actor);
    }
    return NOT_PERMITTED;
  }
  switch (record.kind) {
    case CARD_CREATE_KIND:
      return from === "nothing" ? permitCreate(to, actor, body, rules) : NOT_PERMITTED;
    case CARD_MOVE_KIND:
      if (from === to && isOpenColumn(from)) return humanOrAgent(actor);
      return permitColumnChange(from, to, actor, body, rules);
    case CARD_CLAIM_KIND:
      if (from === to) return from === "nothing" ? NOT_PERMITTED : humanOrAgent(actor);
      return permitColumnChange(from, to, actor, body, rules);
    case CARD_RELEASE_KIND:
      return from === "nothing" ? NOT_PERMITTED : humanOrAgent(actor);
    case CARD_CLOSE_KIND:
      return permitClose(from, actor, body, rules);
    case CARD_DEFER_KIND:
      return isOpenColumn(from) ? humanOrRelay(actor, body) : NOT_PERMITTED;
    case CARD_REOPEN_KIND:
      return isClosedState(from) && isBoardColumn(to) && to !== COLUMN_DONE
        ? humanOrRelay(actor, body)
        : NOT_PERMITTED;
    case CARD_EXPIRE_KIND:
      return permitExpire(from, actor, body, rules);
    case CARD_EDIT_KIND:
      return permitEdit(from, actor, body, rules);
    case CARD_EVIDENCE_KIND:
    case CARD_PROPOSAL_KIND:
      if (from === "nothing") return NOT_PERMITTED;
      return actor === "rule" ? NOT_PERMITTED : OK;
    case CARD_NOTE_KIND:
      return from === "nothing" ? NOT_PERMITTED : humanOrAgent(actor);
    case CARD_ACK_KIND:
      if (from === "nothing") return NOT_PERMITTED;
      if (rules.proposalHeld === false) return no(REFUSAL_UNKNOWN_TARGET);
      if (actor === "agent" && !isOpenColumn(from)) return humanOrRelay(actor, body);
      return humanOrAgent(actor);
    case BOARD_UNDO_KIND:
      return permitUndo(input);
    default:
      return NOT_PERMITTED;
  }
}

/** The column a claim leaves a card in: To do and Inbox go to Doing, the rest stay. */
export function claimColumn(from: BoardColumn): BoardColumn {
  return from === COLUMN_TODO || from === COLUMN_INBOX ? COLUMN_DOING : from;
}
