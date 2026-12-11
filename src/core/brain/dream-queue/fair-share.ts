/**
 * The order a take offers ready work in: a fair share per kind of
 * question (operation) within one run, oldest first within a kind.
 *
 * The queue's own order (`fold.ts`: occurrence, then place) decides which
 * item holds a resource; it is not the order work is handed out in. The
 * occurrences of different operations are written in different shapes (a
 * day and a record id, a board item id, a sequence), so a queue walked in
 * that order serves whole kinds before others: on a real brain every
 * private board item sorted ahead of every shared topic question, and a
 * run's time budget never reached the topic questions at all.
 *
 * The rule, for one run (one session of the launched agent, one decision
 * model pass; the run id its leases carry):
 *
 *  1. Every kind that has ready work the taker may take gets an equal
 *     share of the run: `1/k` of its item budget and `1/k` of its time
 *     budget, where `k` is the number of such kinds. A kind with nothing
 *     waiting is not counted, so its share goes to the others.
 *  2. A kind's use of its share is the larger of the part of the item
 *     budget its leases took and the part of the time budget they were
 *     out (`DreamWorkState.runs`). Without a budget only the leases count.
 *  3. The next item comes from the kind that has used the least, the kind
 *     whose oldest ready item is oldest on a tie; each item handed counts
 *     as one more lease of its kind, and as the average time one of its
 *     leases took in this run so far.
 *  4. Within a kind, the item born first (`DreamWorkItem.born`: when its
 *     subject was first asked) comes first, the queue's order on a tie.
 *
 * Pure: the same fold, admission and share give the same order.
 */

import type { DreamWorkItem, DreamWorkRunUse, DreamWorkState } from "./fold.ts";

/** The run a take serves and its bounds; without bounds only the leases count. */
export interface DreamWorkShare {
  readonly run: string;
  /** Most items the run may take. */
  readonly items?: number;
  /** The run's time, in ms. */
  readonly timeMs?: number;
}

interface Lane {
  readonly operation: string;
  readonly items: DreamWorkItem[];
  next: number;
  takes: number;
  busy: number;
  readonly average: number;
}

function usage(lane: Lane, share: DreamWorkShare): number {
  const items =
    share.items !== undefined && share.items > 0 ? lane.takes / share.items : lane.takes;
  const time = share.timeMs !== undefined && share.timeMs > 0 ? lane.busy / share.timeMs : 0;
  return Math.max(items, time);
}

/**
 * The ids of the items `admits` accepts, in the order a take of `share`'s
 * run offers them (the rule above). `admits` decides what the taker may
 * take now (ready, due, its operations and partitions).
 */
export function fairTakeOrder(
  state: DreamWorkState,
  admits: (item: DreamWorkItem) => boolean,
  share: DreamWorkShare,
): string[] {
  const position = new Map(state.order.map((id, i) => [id, i]));
  const byOperation = new Map<string, DreamWorkItem[]>();
  for (const id of state.order) {
    const item = state.items.get(id)!;
    if (!admits(item)) continue;
    const list = byOperation.get(item.body.operation);
    if (list === undefined) byOperation.set(item.body.operation, [item]);
    else list.push(item);
  }
  const used: ReadonlyMap<string, DreamWorkRunUse> = state.runs.get(share.run) ?? new Map();
  const lanes: Lane[] = [...byOperation].map(([operation, items]) => {
    const use = used.get(operation) ?? { takes: 0, busy_ms: 0 };
    return {
      operation,
      items: items.toSorted((a, b) => a.born - b.born || position.get(a.id)! - position.get(b.id)!),
      next: 0,
      takes: use.takes,
      busy: use.busy_ms,
      average: use.takes > 0 ? use.busy_ms / use.takes : 0,
    };
  });
  const out: string[] = [];
  for (;;) {
    let best: Lane | null = null;
    let bestUse = 0;
    for (const lane of lanes) {
      if (lane.next >= lane.items.length) continue;
      const use = usage(lane, share);
      if (best === null || use < bestUse || (use === bestUse && olderHead(lane, best, position))) {
        best = lane;
        bestUse = use;
      }
    }
    if (best === null) return out;
    out.push(best.items[best.next]!.id);
    best.next += 1;
    best.takes += 1;
    best.busy += best.average;
  }
}

/** Whether `a`'s next item was born before `b`'s (the queue's order on a tie). */
function olderHead(a: Lane, b: Lane, position: ReadonlyMap<string, number>): boolean {
  const x = a.items[a.next]!;
  const y = b.items[b.next]!;
  return x.born < y.born || (x.born === y.born && position.get(x.id)! < position.get(y.id)!);
}
