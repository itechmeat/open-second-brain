/**
 * The indexes that keep the board fold linear in the number of records
 * (lead brief of WP18, part 0): the fold used to scan every card for a
 * record's children and every open proposal for a card's own, and to copy
 * the whole proposal list on every close, so a year of records took
 * quadratic time. Each index gives exactly what the scan gave, in the
 * same order.
 *
 *  - {@link ChildIndex}: the cards whose parent is a card, in the order
 *    the cards were created (the order of the fold's card map, which the
 *    scans followed).
 *  - {@link ProposalBook}: the open proposals, in the list's order: the
 *    order they were added in, except that giving proposals back (an undo
 *    of a close or an ack) puts the whole list in time order (device time,
 *    then record id), as the list's re-sort did. Every proposal instance
 *    is its own entry, so a record named twice is held twice, as in the
 *    list. A give-back costs only the proposals given back (review of
 *    WP18, finding 7): it marks every entry held so far as time-ordered,
 *    and the order is put together when it is read, since the last
 *    give-back's sort decides the order of everything it held and later
 *    entries follow in the order they came.
 *
 * {@link HandsFirst} gives the order the records are judged in.
 */

import type { StoreRecord } from "../store-engine/index.ts";
import {
  BOARD_UNDO_KIND,
  CARD_CLAIM_KIND,
  CARD_CREATE_KIND,
  CARD_NOTE_KIND,
  COLUMN_TODO,
  GROUP_LIFECYCLE,
  parseRetryValue,
  REFUSAL_OTHER_HAND,
  RULE_OBSERVED,
} from "./constants.ts";
import type { BoardProposal } from "./fold-types.ts";
import { groupOfRecord, seenOf } from "./heads.ts";

/** The cards whose parent is each card, kept current as parents change. */
export class ChildIndex {
  private readonly order = new Map<string, number>();
  private readonly children = new Map<string, Set<string>>();

  /** A new card, in creation order, with the parent it was created under. */
  add(card: string, parent: string | null): void {
    if (!this.order.has(card)) this.order.set(card, this.order.size);
    if (parent !== null) this.attach(card, parent);
  }

  /** `card`'s parent changed from `before` to `after`. */
  move(card: string, before: string | null, after: string | null): void {
    if (before === after) return;
    if (before !== null) this.children.get(before)?.delete(card);
    if (after !== null) this.attach(card, after);
  }

  has(parent: string): boolean {
    return (this.children.get(parent)?.size ?? 0) > 0;
  }

  /** The children of `parent`, in creation order. */
  of(parent: string): string[] {
    const held = this.children.get(parent);
    if (held === undefined || held.size === 0) return [];
    return [...held].toSorted((a, b) => this.order.get(a)! - this.order.get(b)!);
  }

  private attach(card: string, parent: string): void {
    let held = this.children.get(parent);
    if (held === undefined) {
      held = new Set();
      this.children.set(parent, held);
    }
    held.add(card);
  }
}

/** Fold order of proposals given back: device time, then record id. */
const byTime = (a: BoardProposal, b: BoardProposal): number =>
  a.atMs - b.atMs || (a.record < b.record ? -1 : a.record > b.record ? 1 : 0);

/** The open proposals of a fold, indexed by card and by record. */
export class ProposalBook {
  private next = 0;
  /** Entries below this key are in time order, as the last give-back sorted them. */
  private sortedBelow = 0;
  private readonly entries = new Map<number, BoardProposal>();
  private readonly byCard = new Map<string, Set<number>>();
  private readonly byRecord = new Map<string, Set<number>>();

  push(proposal: BoardProposal): void {
    const key = this.next++;
    this.entries.set(key, proposal);
    this.index(this.byCard, proposal.card, key);
    this.index(this.byRecord, proposal.record, key);
  }

  /** The open proposals of `card`, in the list's order. */
  ofCard(card: string): BoardProposal[] {
    return this.take(this.byCard.get(card));
  }

  /** The open proposals made by the record `record`, in the list's order. */
  ofRecord(record: string): BoardProposal[] {
    return this.take(this.byRecord.get(record));
  }

  /** Remove every open proposal whose record is in `records`. */
  removeRecords(records: ReadonlySet<string>): void {
    for (const record of records) {
      // Deleting the entry being visited is safe in a Set's iteration.
      for (const key of this.byRecord.get(record) ?? []) this.remove(key);
    }
  }

  /** Remove `card`'s open proposals of the kind `proposal`; whether any was removed. */
  removeOfCard(card: string, proposal: string): boolean {
    let removed = false;
    for (const key of this.byCard.get(card) ?? []) {
      if (this.entries.get(key)!.proposal !== proposal) continue;
      this.remove(key);
      removed = true;
    }
    return removed;
  }

  /** Give `back` back: the list, with them added, in time order. */
  restore(back: ReadonlyArray<BoardProposal>): void {
    for (const proposal of back) this.push(proposal);
    this.sortedBelow = this.next;
  }

  /** Every open proposal, in the list's order. */
  list(): BoardProposal[] {
    return this.take(new Set(this.entries.keys()));
  }

  /**
   * The list's order of two keys: the entries the last give-back held by
   * time (ties in the order they came), then the later ones as they came.
   */
  private compare(a: number, b: number): number {
    const sortedA = a < this.sortedBelow;
    const sortedB = b < this.sortedBelow;
    if (sortedA !== sortedB) return sortedA ? -1 : 1;
    if (sortedA) {
      const byClock = byTime(this.entries.get(a)!, this.entries.get(b)!);
      if (byClock !== 0) return byClock;
    }
    return a - b;
  }

  private take(keys: ReadonlySet<number> | undefined): BoardProposal[] {
    if (keys === undefined || keys.size === 0) return [];
    return [...keys].toSorted((a, b) => this.compare(a, b)).map((key) => this.entries.get(key)!);
  }

  private remove(key: number): void {
    const proposal = this.entries.get(key);
    if (proposal === undefined) return;
    this.entries.delete(key);
    this.byCard.get(proposal.card)?.delete(key);
    this.byRecord.get(proposal.record)?.delete(key);
  }

  private index(map: Map<string, Set<number>>, name: string, key: number): void {
    let held = map.get(name);
    if (held === undefined) {
      held = new Set();
      map.set(name, held);
    }
    held.add(key);
  }
}

/** Why the fold refused a record of the rule `observed`. */
export interface RuleRefusal {
  readonly reason: string | null;
  readonly names: ReadonlyArray<string>;
}

/** One card of the rule `observed`, as {@link HandsFirst} follows it. */
interface RuleCard {
  /** The number of each record of the rule on the card, counted from its create, 0. */
  readonly rule: Map<string, number>;
  /** The last record of the rule the writer of each other record is known to have read, by number. */
  readonly read: Map<string, number>;
}

/** What one card moves in one step: a hand's record, by its index on the card, and the places behind it. */
interface Behind {
  readonly index: number;
  readonly places: ReadonlyArray<number>;
}

const isLifecycle = ({ kind, body }: StoreRecord): boolean =>
  groupOfRecord(kind, body).includes(GROUP_LIFECYCLE);

/**
 * The order the records are judged in: each move of the rule `observed` that
 * the writer of another hand's record had not read stands behind that record.
 * The hand's record names the lifecycle it read in `seen`, and what the rule
 * wrote after that is judged as if it had come second, with every record whose
 * writer had read it. The note that gives a move to To do its reason stays
 * with it. All other records keep their order.
 *
 * Whether a move is applied, only the fold knows. So the records are folded in
 * the order they were written, and folded again only when a hand's record has
 * such a move before it ({@link settle}). A record of the rule that was refused
 * once stays refused ({@link refused}): what is written later gives it no force.
 * So a refused move, which no later record can name, goes behind all the records
 * that had not read it in one step.
 */
export class HandsFirst {
  #order: ReadonlyArray<StoreRecord>;
  readonly #refused = new Map<string, RuleRefusal>();
  readonly #cards = new Map<string, RuleCard>();
  /** The card each of its records is of, by id. */
  readonly #cardOf = new Map<string, string>();

  /** `records` are in fold order. */
  constructor(records: ReadonlyArray<StoreRecord>) {
    this.#order = records;
    this.#follow(records);
  }

  get order(): ReadonlyArray<StoreRecord> {
    return this.#order;
  }

  /** The records of the rule refused so far, each with its last reason. */
  get refused(): ReadonlyMap<string, RuleRefusal> {
    return this.#refused;
  }

  /** Take in what the fold of {@link order} refused; whether the order changed, so it is to be folded again. */
  settle(refusals: ReadonlyMap<string, RuleRefusal>): boolean {
    for (const [id, why] of refusals) this.#refused.set(id, why);
    const places = new Map<string, number[]>();
    for (const [place, { id }] of this.#order.entries()) {
      const card = this.#cardOf.get(id);
      if (card === undefined) continue;
      const held = places.get(card);
      if (held === undefined) places.set(card, [place]);
      else held.push(place);
    }
    /** What follows each record that stays, on its card. */
    const behind = new Map<number, number[]>();
    const gone = new Set<number>();
    for (const [name, own] of places) {
      const { places: ordered, moved } = this.#ordered(this.#cards.get(name)!, own);
      if (moved.size === 0) continue;
      let stays = ordered[0]!;
      for (const place of ordered) {
        if (!moved.has(place)) {
          stays = place;
          continue;
        }
        gone.add(place);
        const held = behind.get(stays);
        if (held === undefined) behind.set(stays, [place]);
        else held.push(place);
      }
    }
    if (gone.size === 0) return false;
    this.#order = this.#order.flatMap((record, place) => {
      if (gone.has(place)) return [];
      return [record, ...(behind.get(place) ?? []).map((at) => this.#order[at]!)];
    });
    return true;
  }

  /** The places of a card's records in their next order, and those that moved, up to a step the fold decides. */
  #ordered(
    card: RuleCard,
    own: ReadonlyArray<number>,
  ): { readonly places: ReadonlyArray<number>; readonly moved: ReadonlySet<number> } {
    let places = own;
    const moved = new Set<number>();
    for (;;) {
      const found = this.#firstUnread(card, places);
      if (found === null) return { places, moved };
      // A hand's record passed so far may have moved the card, and then this step is none: the fold tells.
      const isKnown = found.places.every((place) => this.#changesNothing(card, place));
      if (!isKnown && moved.size > 0) return { places, moved };
      const behind = new Set(found.places);
      for (const place of behind) moved.add(place);
      places = [
        ...places.slice(0, found.index + 1).filter((place) => !behind.has(place)),
        ...found.places,
        ...places.slice(found.index + 1),
      ];
      if (!isKnown) return { places, moved };
    }
  }

  /** Whether the card is the same wherever the record at `place` stands: a refused move of the rule, or its note. */
  #changesNothing(card: RuleCard, place: number): boolean {
    const record = this.#order[place]!;
    return card.rule.has(record.id) && (!isLifecycle(record) || this.#refused.has(record.id));
  }

  /** The first record of a hand on the card that stands behind a move of the rule it had not read. */
  #firstUnread(card: RuleCard, places: ReadonlyArray<number>): Behind | null {
    /** The moves of the rule so far; one refused for another hand's move is so wherever it stands. */
    const moves: number[] = [];
    for (const [index, hand] of places.entries()) {
      const record = this.#order[hand]!;
      const number = card.rule.get(record.id);
      if (number !== undefined) {
        const isSettled = this.#refused.get(record.id)?.reason === REFUSAL_OTHER_HAND;
        if (number > 0 && isLifecycle(record) && !isSettled) moves.push(hand);
        continue;
      }
      const read = card.read.get(record.id);
      if (read === undefined) continue;
      const move = moves.find((at) => card.rule.get(this.#order[at]!.id)! > read);
      if (move === undefined) continue;
      const before = places.slice(0, index);
      const from = this.#withNote(card, before, move, read);
      const later = before.filter((at) => {
        const { id } = this.#order[at]!;
        return (card.rule.get(id) ?? card.read.get(id) ?? -1) >= from;
      });
      return { index, places: later };
    }
    return null;
  }

  /** The number of the move at `move`, or of its note when the hand had not read that either. */
  #withNote(card: RuleCard, places: ReadonlyArray<number>, move: number, read: number): number {
    const { id, body } = this.#order[move]!;
    const number = card.rule.get(id)!;
    if (body["to"] !== COLUMN_TODO || number - 1 <= read) return number;
    const note = places.find((at) => card.rule.get(this.#order[at]!.id) === number - 1);
    return note !== undefined && this.#order[note]!.kind === CARD_NOTE_KIND ? number - 1 : number;
  }

  #follow(records: ReadonlyArray<StoreRecord>): void {
    /** The card a create of a retry key names first, for the later creates of the key. */
    const byRetry = new Map<string, string>();
    /** The card a joined one stands for. */
    const joined = new Map<string, string>();
    for (const record of records) {
      const { id, kind, body } = record;
      const byRule = body["rule"] === RULE_OBSERVED;
      const target = kind === BOARD_UNDO_KIND ? String(body["target"]) : null;
      let name = target === null ? String(body["card"]) : (this.#cardOf.get(target) ?? "");
      if (byRule && kind === CARD_CREATE_KIND) {
        const key = parseRetryValue(body["retry"])?.key ?? id;
        if (!byRetry.has(key)) byRetry.set(key, name);
        joined.set(name, byRetry.get(key)!);
        name = byRetry.get(key)!;
        if (!this.#cards.has(name)) {
          this.#cards.set(name, { rule: new Map(), read: new Map() });
        }
      }
      name = joined.get(name) ?? name;
      const card = this.#cards.get(name);
      if (card === undefined) continue;
      this.#cardOf.set(id, name);
      if (byRule) {
        card.rule.set(id, card.rule.size);
        continue;
      }
      const named = [...(seenOf(body, GROUP_LIFECYCLE) ?? []), ...(target === null ? [] : [target])]
        .map((read) => card.rule.get(read) ?? card.read.get(read))
        .filter((read) => read !== undefined);
      if (named.length > 0) card.read.set(id, Math.max(...named));
      else if (kind === CARD_CLAIM_KIND || isLifecycle(record)) {
        // It is judged from the card as it stands, so it stays behind all of it.
        card.read.set(id, card.rule.size - 1);
      }
    }
  }
}

/** `items` grouped by the name `nameOf` gives (none for `null`), each group in the items' order. */
export function groupBy<T>(
  items: ReadonlyArray<T>,
  nameOf: (item: T) => string | null,
): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const name = nameOf(item);
    if (name === null) continue;
    const group = out.get(name);
    if (group === undefined) out.set(name, [item]);
    else group.push(item);
  }
  return out;
}
