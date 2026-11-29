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
 */

import type { BoardProposal } from "./fold-types.ts";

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
