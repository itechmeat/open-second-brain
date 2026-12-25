/**
 * The board fold (change task-board, WP1; design D1 to D3).
 *
 * Pure: no I/O, no clock, no lineage ledger, no session and no file. The
 * same placed records fold to the same board in any delivery order
 * (`prepareRecords` gives one canonical order: hlc, device, id).
 *
 * Rules:
 *
 *  - **This device's private records only** (design L1). The reader passes
 *    only this device's `private/board/<device>/` shards; as a second line
 *    a board record of another device (`FoldBoardOptions.device`), of a
 *    partition other than `private`, or with no device, is listed as
 *    refused and applies nothing.
 *  - **The table decides.** Every record is judged by `permitTransition`
 *    (the permission table of design D2) against the state its own `seen`
 *    heads give (design D3.5): the state after the latest head it names
 *    that the fold holds, or the current state when it names none. A
 *    record the table does not permit, or that is malformed, is applied by
 *    no fold and is listed as refused in the history. A record of the rule
 *    `observed` is judged against the state the records applied before it
 *    give, with whose card it is and whether another hand moved it
 *    (`observedFacts`). A move of the rule that the writer of another
 *    hand's record had not read is judged after that record
 *    ({@link HandsFirst}), so a move by another hand wins over one of the
 *    rule from the same moment, whichever is ordered first, and the card
 *    is the same in both orders.
 *  - **History.** A card's records are its history, each with authority,
 *    agent, time, reason and whether it was applied, refused or undone.
 *  - **Undo.** A `board-undo` restores what its target changed: the
 *    lifecycle, an edit's fields, an additive record, the column a claim
 *    changed, the claims and `looks-done` proposals a close cleared, the
 *    claims a release removed and the proposal an ack closed. An undo can
 *    itself be undone, which applies its target again. An undo is judged
 *    against the state its target's effect is in: a target already undone
 *    (and not done again by an undo of that undo) is refused
 *    `unknown-target`, as a target that cannot be undone is, so at most
 *    one undo of a record is in force and no effect is restored twice
 *    (review of WP2, finding 1). An undo whose target the fold does not
 *    hold is listed under no key of its own. A known limit (design Limits
 *    26): an undo of an undo replays the whole-life snapshot the first
 *    undo recorded, so a lifecycle record applied between the two loses
 *    its effect.
 *  - **The card's last record** is its last applied record: a refused
 *    record does not move `updatedMs`, which the expiry rule counts from.
 *  - **Heads and conflicts.** A field group with two heads of different
 *    outcomes is in conflict: the head later in fold order decides the
 *    value and the card carries a note naming every head, until a record
 *    whose `seen` holds every head. An undo is a head of the lifecycle only
 *    when it changed the lifecycle.
 *  - **Children.** Depth one. A record naming a parent names, in
 *    `seen.parent`, the parent's lifecycle heads as its writer read them;
 *    a close names in `seen.parent` the records that attached the children
 *    its writer read. A close and a new child written from the same heads
 *    are both kept, and the closed parent carries the `open-child`
 *    conflict naming the child.
 *  - **Children are counted from the whole fold.** `openChildren` (a
 *    close's `open-children` check when its `seen.parent` names nothing)
 *    and `hasChildren` (the grandchild check) read every card of the fold,
 *    including cards whose records come later in fold order, not the state
 *    the record's `seen` gives. The order is canonical, so the result is
 *    the same in every delivery order; the crossed-close cases of design
 *    D3.3 rely on it (review of WP1, finding 10).
 *
 *  - **Retries and aliases** (design D6.4.1, D6.4.3, WP2). Every applied
 *    record that carries `retry` holds its key in `retries`: the first
 *    record of a key in fold order names the card (whatever its step), a
 *    capture receipt names its projected identity, and a later record of
 *    the key leaves the key as it is. A later `card-create` of a key that
 *    names a card is that card's alias: its evidence joins the card, its
 *    id resolves to the card in every later record (`card`, `parent`,
 *    `into`, `discovered_from`), and the card keeps its own fields. A key
 *    stays held when its record is undone, so a retry of it answers that
 *    card and makes no second card; a `card-create` itself has no undo the
 *    fold applies, so a created card keeps its key for good (review of
 *    WP2, finding 8).
 *
 * The topic records of the same read give a topic's status for the
 * routing rule (design D8 `board-route`).
 */

import type { Authority } from "../store/constants.ts";
import type { StorePartition } from "../store-engine/index.ts";
import type { RecordBody, StoreRecord } from "../store-engine/index.ts";
import { isAuthority } from "../store/fold.ts";
import { prepareRecords } from "../store-engine/index.ts";
import type { TopicFold } from "../topics/index.ts";
import {
  BOARD_CLAIM_STALE_MS,
  BOARD_DONE_KIND,
  BOARD_PLACEMENT_KIND,
  BOARD_RECEIPT_KIND,
  BOARD_RECORD_KINDS,
  BOARD_UNDO_KIND,
  CARD_ACK_KIND,
  CARD_CLAIM_KIND,
  CARD_CLOSE_KIND,
  CARD_CREATE_KIND,
  CARD_DEFER_KIND,
  CARD_EXPIRE_KIND,
  CARD_MOVE_KIND,
  CARD_PROPOSAL_KIND,
  CARD_REOPEN_KIND,
  COLUMN_TODO,
  COLUMN_WAITING,
  CONFLICT_OPEN_CHILD,
  GROUP_LIFECYCLE,
  GROUP_PARENT,
  HISTORY_ALIAS,
  isBoardColumn,
  parseRetryValue,
  PROPOSAL_LOOKS_DONE,
  PROPOSAL_QUIET,
  REFUSAL_FOREIGN_DEVICE,
  REFUSAL_LOOKS_DONE,
  REFUSAL_MALFORMED,
  REFUSAL_NO_DEVICE,
  REFUSAL_NOT_PRIVATE,
  REFUSAL_OPEN_CHILDREN,
  REFUSAL_UNKNOWN_TARGET,
  STATE_DEFERRED,
  STATE_EXPIRED,
  STATE_MERGED,
  type BoardActor,
  type BoardColumn,
  type BoardState,
  type FieldGroup,
  type OriginKind,
  type WaitingOn,
} from "./constants.ts";
import { ChildIndex, groupBy, HandsFirst, ProposalBook, type RuleRefusal } from "./fold-index.ts";
import { FIELD_GROUPS, groupHeads, groupOfRecord, seenOf } from "./heads.ts";
import {
  claimColumn,
  permitTransition,
  type BoardSourceState,
  type PermitRules,
} from "./permissions.ts";
import { shortCardId, validateBoardRecord, type BoardEvidenceEntry } from "./records.ts";
import {
  actorOf,
  applyCardRecord,
  atMsOf,
  changedLife,
  clockCounterOf,
  groupValue,
  isClosed,
  isObserved,
  isOpen,
  keepHand,
  lastLifeNamed,
  newCardScratch,
  observedFacts,
  outcomeKey,
  priorStateOf,
  proposalOf,
  pushApplied,
  shownOnce,
  text,
  undoApplies,
  type CardContext,
  type CardScratch,
  type Life,
} from "./fold-card.ts";
import type {
  BoardAlias,
  BoardCard,
  BoardClaim,
  BoardConflict,
  BoardFold,
  BoardHistoryEntry,
  BoardPlacedRecord,
  BoardPlacement,
  BoardTopicFold,
  FoldBoardOptions,
  HistoryOutcome,
} from "./fold-types.ts";
export type {
  BoardAlias,
  BoardCard,
  BoardClaim,
  BoardConflict,
  BoardEvidenceItem,
  BoardFold,
  BoardHistoryEntry,
  BoardNote,
  BoardPlacedRecord,
  BoardPlacement,
  BoardProposal,
  BoardTopicFold,
  FoldBoardOptions,
  HistoryOutcome,
} from "./fold-types.ts";

/** The fields of a record that name a card, resolved through the aliases. */
const ALIAS_RESOLVED_FIELDS = Object.freeze(["card", "parent", "into", "discovered_from"]);

/** Whether `claim` is stale at `nowMs` (design D3.4: older than one day). */
export function claimIsStale(claim: BoardClaim, nowMs: number): boolean {
  return nowMs - claim.atMs > BOARD_CLAIM_STALE_MS;
}

class BoardFolder implements CardContext {
  readonly cards = new Map<string, CardScratch>();
  readonly history = new Map<
    string,
    Array<{ -readonly [K in keyof BoardHistoryEntry]: BoardHistoryEntry[K] }>
  >();
  /** The first history entry of each key and record, for `markOutcome` (finding 7). */
  readonly historyFirst = new Map<string, { outcome: HistoryOutcome }>();
  readonly placements = new Map<string, BoardPlacement>();
  readonly completions = new Map<string, StoreRecord[]>();
  readonly proposals = new ProposalBook();
  readonly childIndex = new ChildIndex();
  readonly byId = new Map<string, StoreRecord>();
  /** Retry key to the card id or projected identity its first applied record names. */
  readonly retries = new Map<string, string>();
  /** Alias card id to the card it resolves to. */
  readonly aliases = new Map<string, string>();
  /** The aliases of each card, in fold order. */
  readonly cardAliases = new Map<string, BoardAlias[]>();
  /** The records of the rule `observed` this fold refused. */
  readonly ruleRefusals = new Map<string, RuleRefusal>();

  constructor(
    private readonly topics: TopicFold,
    private readonly options: FoldBoardOptions,
    /** Those an earlier order of the same records refused: they stay refused. */
    private readonly refusedBefore: ReadonlyMap<string, RuleRefusal>,
  ) {}

  log(
    key: string,
    record: StoreRecord,
    outcome: HistoryOutcome,
    reason: string | null,
    extra: { field?: string; names?: string[] } = {},
  ) {
    if (outcome === "refused" && isObserved(record.body)) {
      this.ruleRefusals.set(record.id, { reason, names: extra.names ?? [] });
    }
    // An undo whose target the fold does not hold concerns no card or identity it knows.
    if (key === record.id && record.kind === BOARD_UNDO_KIND) return;
    const entries = this.history.get(key) ?? [];
    const first = `${key}\u0000${record.id}`;
    entries.push({
      record: record.id,
      kind: record.kind,
      authority: isAuthority(record.body["authority"]) ? record.body["authority"] : null,
      actor: actorOf(record.body),
      agent: record.agent,
      atMs: atMsOf(record),
      reason,
      field: extra.field ?? null,
      names: extra.names ?? [],
      outcome,
    });
    if (!this.historyFirst.has(first)) this.historyFirst.set(first, entries.at(-1)!);
    this.history.set(key, entries);
  }

  markOutcome(key: string, record: string, outcome: HistoryOutcome): void {
    const entry = this.historyFirst.get(`${key}\u0000${record}`);
    if (entry !== undefined) entry.outcome = outcome;
  }

  /** The lifecycle a record's `seen` heads of `card` give, or the current one. */
  seenLife(card: CardScratch, body: RecordBody, group: FieldGroup): Life {
    return lastLifeNamed(card, new Set(seenOf(body, group) ?? [])) ?? card.life;
  }

  /** The open children of `card` a close judges: those its writer read, or all when it names none or is the rule's. */
  openChildrenFor(card: CardScratch, body: RecordBody): string[] {
    const read = isObserved(body) ? null : seenOf(body, GROUP_PARENT);
    const out: string[] = [];
    for (const child of this.childIndex.of(card.id).map((id) => this.cards.get(id)!)) {
      if (!isOpen(child.life.state)) continue;
      if (read === null || (child.attach !== null && read.includes(child.attach))) {
        out.push(shortCardId(child.id));
      }
    }
    return out;
  }

  rulesFor(card: CardScratch | null, record: StoreRecord): PermitRules {
    const body = record.body;
    const parentId = text(body["parent"]);
    const intoId = text(body["into"]);
    const topicId = text(body["topic"]);
    const parent = parentId === null ? undefined : this.cards.get(parentId);
    const into = intoId === null ? undefined : this.cards.get(intoId);
    const evidence = new Map<string, BoardEvidenceEntry[]>();
    for (const item of card?.evidence ?? []) {
      if (!card!.voided.has(item.record)) evidence.set(item.record, item.entries);
    }
    const canonical = topicId === null ? null : this.topics.canonical(topicId);
    const target = text(body["target"]);
    let undone: PermitRules["undone"];
    if (record.kind === BOARD_UNDO_KIND && target !== null && card !== null) {
      const targetRecord = this.byId.get(target);
      // A target already undone is refused as one that cannot be undone (review of WP2, finding 1).
      if (targetRecord !== undefined && card.effects.has(target) && undoApplies(card, target)) {
        let root = targetRecord;
        while (root.kind === BOARD_UNDO_KIND && card.undid.has(root.id))
          root = this.byId.get(card.undid.get(root.id)!)!;
        undone = {
          kind: root.kind,
          authority: isAuthority(targetRecord.body["authority"])
            ? targetRecord.body["authority"]
            : "human",
          body: root.body,
        };
      }
    }
    // A create of a held retry key concerns the card it would join.
    const observed = isObserved(body) ? (card ?? this.aliasTarget(record)) : null;
    const proposalHeld =
      record.kind === CARD_ACK_KIND && card !== null
        ? this.proposals
            .ofRecord(text(body["proposal"]) ?? "")
            .some((p) => p.card === card.id && !card.voided.has(p.record))
        : undefined;
    return {
      atMs: atMsOf(record),
      lastRecordMs: card?.updatedMs ?? null,
      ...(proposalHeld === undefined ? {} : { proposalHeld }),
      ...(this.options.inboxExpiryDays !== undefined
        ? { inboxExpiryDays: this.options.inboxExpiryDays }
        : {}),
      evidence,
      topicStatus: canonical === null ? null : (this.topics.topics.get(canonical)?.status ?? null),
      currentTopic: card?.fields.topic ?? null,
      ...(parentId === null
        ? {}
        : {
            parent:
              parent === undefined
                ? null
                : {
                    state: this.seenLife(parent, body, GROUP_PARENT).state,
                    hasParent: parent.fields.parent !== null,
                  },
          }),
      hasChildren: card === null ? false : this.childIndex.has(card.id),
      ...(record.kind === CARD_CLOSE_KIND && card !== null
        ? { openChildren: this.openChildrenFor(card, body) }
        : {}),
      ...(intoId === null ? {} : { into: into === undefined ? null : { state: into.life.state } }),
      ...(undone === undefined ? {} : { undone }),
      ...(observed === null ? {} : { observedCard: observedFacts(observed) }),
    };
  }

  /** The state a record asks for, from the state it is judged from. */
  destination(card: CardScratch | null, record: StoreRecord, from: Life | null): BoardSourceState {
    const body = record.body;
    const state: BoardSourceState = from?.state ?? "nothing";
    switch (record.kind) {
      case CARD_CREATE_KIND:
        return body["column"] as BoardColumn;
      case CARD_MOVE_KIND:
        return body["to"] as BoardColumn;
      case CARD_CLOSE_KIND:
        return body["reason"] as BoardState;
      case CARD_DEFER_KIND:
        return STATE_DEFERRED;
      case CARD_EXPIRE_KIND:
        return STATE_EXPIRED;
      case CARD_REOPEN_KIND:
        return from?.before ?? COLUMN_TODO;
      case CARD_CLAIM_KIND:
        return isBoardColumn(state) ? claimColumn(state) : state;
      case BOARD_UNDO_KIND:
        return priorStateOf(card?.effects.get(text(body["target"]) ?? "")) ?? state;
      default:
        return state;
    }
  }

  /** `record` with every card it names that is an alias replaced by the card it resolves to. */
  resolveRefs(record: StoreRecord): StoreRecord {
    let body: RecordBody | null = null;
    for (const field of ALIAS_RESOLVED_FIELDS) {
      const named = text(record.body[field]);
      const resolved = named === null ? undefined : this.aliases.get(named);
      if (resolved === undefined) continue;
      body = { ...(body ?? record.body), [field]: resolved };
    }
    return body === null ? record : { ...record, body };
  }

  /** Hold the retry key `record` carries for `target`, unless an earlier record holds it. */
  indexRetry(record: StoreRecord, target: string): void {
    const retry = parseRetryValue(record.body["retry"]);
    if (retry !== null && !this.retries.has(retry.key)) this.retries.set(retry.key, target);
  }

  /** The card a `card-create` of a held retry key joins as an alias, or `null`. */
  aliasTarget(record: StoreRecord): CardScratch | null {
    if (record.kind !== CARD_CREATE_KIND) return null;
    const retry = parseRetryValue(record.body["retry"]);
    const held = retry === null ? undefined : this.retries.get(retry.key);
    return held === undefined ? null : (this.cards.get(held) ?? null);
  }

  /**
   * Drop `card`'s open `quiet` questions: any later applied record of the
   * card that is not itself a proposal answers them, and a new quiet
   * period starts at that record (lead ruling on the report of WP13,
   * fact 1). The drop is no part of the record's effect, so an undo of the
   * record does not give the question back; an undo drops them before its
   * own effect, so an undo of an ack gives back the question the ack closed.
   */
  answerQuiet(card: CardScratch): void {
    this.proposals.removeOfCard(card.id, PROPOSAL_QUIET);
  }

  /** Fold a later create of a held retry key into its card (design D6.4.1). */
  applyAlias(card: CardScratch, record: StoreRecord): void {
    const body = record.body;
    const id = body["card"] as string;
    this.aliases.set(id, card.id);
    card.evidence.push({ record: record.id, entries: body["evidence"] as BoardEvidenceEntry[] });
    card.updatedMs = Math.max(card.updatedMs, atMsOf(record));
    this.answerQuiet(card);
    const aliases = this.cardAliases.get(card.id) ?? [];
    aliases.push({
      id,
      identity: shortCardId(id),
      record: record.id,
      project: text(body["project"]),
      projectVia: (text(body["project_via"]) as BoardAlias["projectVia"]) ?? null,
      agent: record.agent,
      atMs: atMsOf(record),
    });
    this.cardAliases.set(card.id, aliases);
    this.log(card.id, record, "applied", HISTORY_ALIAS, { names: [shortCardId(id)] });
  }

  /** Why a record is not this device's private record, or `null` (design L1, the fold's second line). */
  localRefusal(record: StoreRecord, partitions: ReadonlySet<StorePartition>): string | null {
    if (typeof record.device !== "string" || record.device === "") return REFUSAL_NO_DEVICE;
    if ([...partitions].some((partition) => partition !== "private")) return REFUSAL_NOT_PRIVATE;
    const device = this.options.device;
    if (device !== undefined && record.device !== device) return REFUSAL_FOREIGN_DEVICE;
    return null;
  }

  apply(input: StoreRecord, partitions: ReadonlySet<StorePartition>): void {
    const local = this.localRefusal(input, partitions);
    if (local !== null) {
      this.log(this.keyOf(input), input, "refused", local);
      return;
    }
    const actor = actorOf(input.body);
    const invalid = validateBoardRecord(input.kind, input.body, actor ?? "agent");
    if (invalid !== null) {
      this.log(this.keyOf(input), input, "refused", REFUSAL_MALFORMED, { field: invalid.field });
      return;
    }
    const record = this.resolveRefs(input);
    const body = record.body;
    const key = this.keyOf(record);
    this.byId.set(record.id, record);
    if (
      record.kind === BOARD_PLACEMENT_KIND ||
      record.kind === BOARD_RECEIPT_KIND ||
      record.kind === BOARD_DONE_KIND
    ) {
      this.applyProjected(record, actor!, key);
      return;
    }
    const existing = this.cards.get(key) ?? null;
    if (record.kind !== CARD_CREATE_KIND && existing === null) {
      this.log(key, record, "refused", REFUSAL_UNKNOWN_TARGET);
      return;
    }
    const seen = existing === null ? null : this.seenLife(existing, body, GROUP_LIFECYCLE);
    // A record of the rule `observed` is judged from the card as it is, not as its writer saw it.
    const from = existing !== null && isObserved(body) ? existing.life : seen;
    const to = this.destination(existing, record, from);
    const rules = this.rulesFor(existing, record);
    const verdict = permitTransition({
      from: from?.state ?? "nothing",
      to,
      actor: actor!,
      record,
      rules,
    });
    if (
      !verdict.ok &&
      !(verdict.reason === REFUSAL_LOOKS_DONE && record.kind === CARD_CLOSE_KIND)
    ) {
      const names = verdict.reason === REFUSAL_OPEN_CHILDREN ? (rules.openChildren ?? []) : [];
      this.log(key, record, "refused", verdict.reason, { names: [...names] });
      return;
    }
    if (!verdict.ok) {
      // The close is not permitted; it only proposes completion (design D2).
      this.proposals.push(proposalOf(record, key, PROPOSAL_LOOKS_DONE, null));
      this.log(key, record, "refused", REFUSAL_LOOKS_DONE);
      return;
    }
    const before = this.refusedBefore.get(record.id);
    if (before !== undefined) {
      this.log(key, record, "refused", before.reason, { names: [...before.names] });
      return;
    }
    const joins = existing === null ? this.aliasTarget(record) : null;
    if (joins !== null) {
      this.applyAlias(joins, record);
      return;
    }
    const card = existing ?? this.createCard(record);
    if (existing !== null) {
      // Only an applied record is the card's last record (the expiry and quiet clocks).
      card.updatedMs = Math.max(card.updatedMs, atMsOf(record));
      // An ack answers the quiet question after it closed the one it names, so its
      // effect keeps that one; any other record but a proposal before its own effect.
      if (record.kind !== CARD_PROPOSAL_KIND && record.kind !== CARD_ACK_KIND) {
        this.answerQuiet(card);
      }
      const parent = card.fields.parent;
      applyCardRecord(this, card, record, from!, to);
      keepHand(card, record, from!.state, to);
      this.childIndex.move(card.id, parent, card.fields.parent);
      if (record.kind === CARD_ACK_KIND) this.answerQuiet(card);
    }
    pushApplied(card, record);
    for (const group of groupOfRecord(record.kind, body)) {
      card.outcomes.set(outcomeKey(record.id, group), groupValue(card, group));
    }
    if (
      groupOfRecord(record.kind, body).includes(GROUP_LIFECYCLE) ||
      record.kind === CARD_CREATE_KIND
    ) {
      card.lifeAfter.set(record.id, { ...card.life });
    }
    const reason = text(body["reason"]) ?? text(body["proposal"]);
    this.log(key, record, "applied", record.kind === CARD_ACK_KIND ? null : reason);
    this.indexRetry(record, card.id);
  }

  /** The card id or projected identity a record concerns; an undo concerns its target's. */
  keyOf(record: StoreRecord): string {
    let current: StoreRecord | undefined = record;
    for (let hops = 0; current !== undefined && hops < 64; hops++) {
      const own = text(current.body["card"]) ?? text(current.body["identity"]);
      if (own !== null) return own;
      if (current.kind !== BOARD_UNDO_KIND) break;
      current = this.byId.get(text(current.body["target"]) ?? "");
    }
    return record.id;
  }

  createCard(record: StoreRecord): CardScratch {
    const card = newCardScratch(record);
    this.cards.set(card.id, card);
    this.childIndex.add(card.id, card.fields.parent);
    return card;
  }

  applyProjected(record: StoreRecord, actor: BoardActor, identity: string): void {
    const body = record.body;
    const prior = this.placements.get(identity);
    const verdict = permitTransition({
      from: "projected",
      to: record.kind === BOARD_PLACEMENT_KIND ? (body["column"] as BoardColumn) : "projected",
      actor,
      record,
      rules: { atMs: atMsOf(record) },
    });
    if (!verdict.ok) {
      this.log(identity, record, "refused", verdict.ok ? null : verdict.reason);
      return;
    }
    if (record.kind === BOARD_RECEIPT_KIND) {
      this.indexRetry(record, identity);
    } else if (record.kind === BOARD_DONE_KIND) {
      this.completions.set(identity, [...(this.completions.get(identity) ?? []), record]);
    } else if (record.kind === BOARD_PLACEMENT_KIND) {
      const column = body["column"] as BoardColumn;
      let claims = (prior?.claims ?? []).filter((claim) => claim.agent !== record.agent);
      if (body["claim"] === true)
        claims = [
          ...claims,
          { agent: record.agent, atMs: atMsOf(record), record: record.id, session: null },
        ];
      else if (body["claim"] === undefined) claims = prior?.claims.slice() ?? [];
      const waiting = column === COLUMN_WAITING;
      this.placements.set(identity, {
        identity,
        column,
        waitingFor: waiting ? text(body["waiting_for"]) : null,
        waitingOn: waiting ? ((text(body["waiting_on"]) as WaitingOn | null) ?? null) : null,
        claims,
        record: record.id,
      });
    }
    this.log(identity, record, "applied", null);
  }

  /** Conflicts: heads of different outcomes per group, and crossed closes of a parent. */
  conflictsOf(card: CardScratch, children: ReadonlyArray<CardScratch>): BoardConflict[] {
    const out: BoardConflict[] = [];
    for (const group of FIELD_GROUPS) {
      const heads = groupHeads(
        card.applied,
        group,
        ({ id, kind }) =>
          group !== GROUP_LIFECYCLE || kind !== BOARD_UNDO_KIND || changedLife(card, id),
      );
      if (heads.length < 2) continue;
      const values = new Set(heads.map((id) => card.outcomes.get(outcomeKey(id, group))));
      if (values.size > 1) out.push({ card: card.id, kind: "heads", group, heads, names: [] });
    }
    if (isClosed(card.life.state)) {
      const open = children
        .filter((child) => isOpen(child.life.state))
        .map((child) => shortCardId(child.id));
      if (open.length > 0)
        out.push({ card: card.id, kind: CONFLICT_OPEN_CHILD, group: null, heads: [], names: open });
    }
    return out;
  }

  result(): BoardFold {
    const cards = new Map<string, BoardCard>();
    const conflicts: BoardConflict[] = [];
    const all = [...this.cards.values()];
    const childrenOf = groupBy(all, (c) => c.fields.parent);
    const mergedInto = groupBy(all, (c) => (c.life.state === STATE_MERGED ? c.life.into : null));
    for (const card of all) {
      const children = childrenOf.get(card.id) ?? [];
      const merged = mergedInto.get(card.id) ?? [];
      const own = this.conflictsOf(card, children);
      conflicts.push(...own);
      const evidence = shownOnce(
        [card, ...merged].flatMap((source) =>
          source.evidence
            .filter((item) => !source.voided.has(item.record))
            .flatMap((item) =>
              item.entries.map((entry) => ({ record: item.record, card: source.id, entry })),
            ),
        ),
      );
      cards.set(card.id, {
        id: card.id,
        identity: shortCardId(card.id),
        title: card.fields.title,
        project: card.fields.project,
        projectVia: card.fields.projectVia,
        topic: card.fields.topic,
        due: card.fields.due,
        waitingFor: card.life.waitingFor,
        waitingOn: card.life.waitingOn,
        parent: card.fields.parent,
        discoveredFrom: text(card.create.body["discovered_from"]),
        origin: card.create.body["origin"] as OriginKind,
        source: card.create.body["source"] as string,
        debtor: card.create.body["debtor"] as string,
        agent: card.create.agent,
        authority: card.create.body["authority"] as Authority,
        createdMs: atMsOf(card.create),
        createdCounter: clockCounterOf(card.create),
        updatedMs: card.updatedMs,
        state: card.life.state,
        column: isBoardColumn(card.life.state) ? card.life.state : null,
        before: card.life.before,
        closeReason: card.life.closeReason,
        into: card.life.into,
        mergedFrom: merged.map((c) => c.id),
        deferUntil: card.life.deferUntil,
        deferCondition: card.life.deferCondition,
        evidence,
        notes: card.notes.filter((note) => !card.voided.has(note.record)),
        claims: card.claims.filter((claim) => !card.voided.has(claim.record)),
        children: children.map((c) => c.id),
        openChildren: children.filter((c) => isOpen(c.life.state)).map((c) => c.id),
        proposals: this.proposals.ofCard(card.id).filter((p) => !card.voided.has(p.record)),
        conflicts: own,
        aliases: this.cardAliases.get(card.id) ?? [],
      });
    }
    const voided = new Set(all.flatMap((card) => [...card.voided]));
    return {
      cards,
      aliases: this.aliases,
      retries: this.retries,
      placements: this.placements,
      completions: this.completions,
      proposals: this.proposals.list().filter((p) => !voided.has(p.record)),
      conflicts,
      history: this.history,
    };
  }
}

/** The topics among `placed`; a record of another kind changes nothing in them. */
export function topicsOfPlaced(
  placed: ReadonlyArray<BoardPlacedRecord>,
  foldTopics: BoardTopicFold["foldTopics"],
): TopicFold {
  return foldTopics(
    placed.map((p) => p.record),
    {
      privateIds: new Set(placed.filter((p) => p.partition === "private").map((p) => p.record.id)),
    },
  );
}

/**
 * Fold this device's placed `board` records (and the `topics` records of
 * the same read, for a topic's status) into the board (design D1 to D3).
 */
export function foldBoard(
  placedRecords: Iterable<BoardPlacedRecord>,
  options: FoldBoardOptions,
): BoardFold {
  const placed = [...placedRecords];
  const partitionsOf = new Map<string, Set<StorePartition>>();
  for (const { record, partition } of placed) {
    const held = partitionsOf.get(record.id) ?? new Set<StorePartition>();
    held.add(partition);
    partitionsOf.set(record.id, held);
  }
  const topics = topicsOfPlaced(placed, options.foldTopics);
  const { records } = prepareRecords(placed.map((p) => p.record));
  const hands = new HandsFirst(
    records.filter((r) => (BOARD_RECORD_KINDS as ReadonlyArray<string>).includes(r.kind)),
  );
  for (;;) {
    const folder = new BoardFolder(topics, options, hands.refused);
    for (const record of hands.order) {
      folder.apply(record, partitionsOf.get(record.id) ?? new Set());
    }
    if (!hands.settle(folder.ruleRefusals)) return folder.result();
  }
}

/**
 * Whether the dream's quiet question on `card` is pending: an open `quiet`
 * proposal. The one rule the stuck slice and the quiet questions read
 * (review of WP13, finding 6); `card.proposals` holds the card's open
 * proposals only, since the fold drops a proposal once it is answered.
 */
export const quietQuestionOpen = (card: BoardCard): boolean =>
  card.proposals.some((proposal) => proposal.proposal === PROPOSAL_QUIET);
