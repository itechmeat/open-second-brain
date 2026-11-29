/**
 * Ready and the ready order (change task-board, WP3; design D4 "Ready",
 * D26 `isReady`, `readyOrder`).
 *
 * Ready is computed, never stored: an item of the answer in To do, not
 * deferred (a deferred card is not in the answer at all), with no
 * `waiting_for` and no open child. The order puts overdue items first
 * (oldest due first), then dated items by due date, then undated items by
 * age, then the identity, so equal dates order the same on every read.
 * The age of a card is its create record's full clock stamp, counter
 * included, so cards created in one millisecond keep their order of
 * creation (review of WP17, ruling 9; design D4 "Ready" and spec
 * board-projection "Ready items" state the order: age, then identity as
 * the final tie-break).
 */

import { compareCodeUnits } from "../store/compare.ts";
import { COLUMN_TODO } from "./constants.ts";

/** The mark of a card with open children: it is not ready (design D4). */
export const MARK_OPEN_CHILDREN = "open-children";

/** What ready reads of an item. */
export interface ReadyItem {
  readonly identity: string;
  readonly column: string;
  readonly waitingFor: string | null;
  readonly marks: ReadonlyArray<string>;
}

/** What the ready order reads of an item; `createdMs` is its age when the reader knows it. */
export interface ReadyOrderItem {
  readonly identity: string;
  readonly due: string | null;
  readonly overdue: boolean;
  readonly createdMs?: number;
  /** The counter of a card's create record's clock stamp: its age inside one millisecond. */
  readonly createdCounter?: number;
}

/**
 * Whether `item` is ready in `answer`: shown in it (a deferred card is
 * not), in To do, with no `waiting_for` and no open child.
 */
export function isReady(
  item: ReadyItem,
  answer: { readonly items: ReadonlyArray<{ readonly identity: string }> },
): boolean {
  return (
    item.column === COLUMN_TODO &&
    item.waitingFor === null &&
    !item.marks.includes(MARK_OPEN_CHILDREN) &&
    answer.items.some((other) => other.identity === item.identity)
  );
}

/**
 * The ready order: overdue first, then by due date, then undated by age
 * (oldest first, by the millisecond and then by the clock counter, a
 * missing counter before every present one; an item whose age is not known
 * after those whose age is), then by identity.
 */
export function readyOrder(a: ReadyOrderItem, b: ReadyOrderItem): number {
  if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
  if (a.due !== null && b.due !== null && a.due !== b.due) return a.due < b.due ? -1 : 1;
  if ((a.due === null) !== (b.due === null)) return a.due === null ? 1 : -1;
  if (a.due === null) {
    const ageA = a.createdMs ?? Number.POSITIVE_INFINITY;
    const ageB = b.createdMs ?? Number.POSITIVE_INFINITY;
    if (ageA !== ageB) return ageA < ageB ? -1 : 1;
    // A missing counter sorts before every present one, so the order is total.
    const countA = a.createdCounter ?? Number.NEGATIVE_INFINITY;
    const countB = b.createdCounter ?? Number.NEGATIVE_INFINITY;
    if (countA !== countB) return countA < countB ? -1 : 1;
  }
  return compareCodeUnits(a.identity, b.identity);
}
