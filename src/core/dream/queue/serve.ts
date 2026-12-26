/**
 * The serve of dream work items (change task-board, lead ruling on the
 * report of WP14's second part, part B, conditions 1, 2 and 5): what the
 * MCP dream executor's take and the agent executor's offer run right
 * before an item is handed to an agent.
 *
 *  - An item of an operation with a `serve` trait is handed only with what
 *    its serve built for it now ({@link serveReadyWork}); its stored payload
 *    is never handed. A serve that answers nothing, or throws, costs the
 *    item no attempt and holds no lease: nothing is written, and the walk
 *    goes on to the next ready item, each item served at most once.
 *  - An item whose serve answered nothing and whose operation's
 *    `currentInput` answers `null` can never be served again: it is closed
 *    by the queue's own recheck ({@link closeStaleWork}), cancelled with
 *    the queue's reason, which counts as no failure.
 *  - An operation without `serve` is handed its stored payload, as before.
 */

import { DREAM_WORK_TAKE, MissingOperationError } from "../../paths/index.ts";
import { fairTakeOrder, type DreamWorkShare } from "./fair-share.ts";
import type { DreamWorkItem } from "./fold.ts";
import {
  dreamWorkElsewhere,
  dreamWorkOperation,
  dreamWorkServe,
  type DreamWorkContext,
} from "./operations.ts";
import {
  dreamWorkContext,
  readDreamWork,
  releaseWork,
  takeWorkBatch,
  type DreamQueue,
  type TakeRoom,
} from "./queue.ts";

/** The outcome of the one diagnostic line a serve that threw leaves (fixed words). */
export const DREAM_WORK_SERVE_FAILED = "serve-failed";

/** The run named by the take that closes stale items; it keeps no lease (see {@link closeStaleWork}). */
const STALE_CHECK_RUN = "serve-stale-check";

/** The release reason of an item the stale check found current again: handed to nobody. */
const NOT_SERVED = "not served";

/** {@link TakeRoom} for an item with the payload it would be handed. */
export type ServeRoom = (
  item: DreamWorkItem,
  payload: Readonly<Record<string, unknown>>,
) => ReturnType<TakeRoom>;

/** What one walk served (see {@link serveReadyWork}). */
export interface ServedWork {
  /** The ids that may be handed now, in queue order. */
  readonly handed: ReadonlyArray<string>;
  /** Item id to what an agent is handed, for the items of an operation that serves. */
  readonly served: ReadonlyMap<string, Readonly<Record<string, unknown>>>;
  /** Items whose serve answered nothing and whose input is gone: closed by {@link closeStaleWork}. */
  readonly stale: ReadonlySet<string>;
  /** How many serves threw (each one diagnostic line of the caller's). */
  readonly failed: number;
}

/**
 * Walk the ready, due items `filter` admits, in the fair order of the
 * run (`fair-share.ts`), until `want`
 * of them may be handed: an item of an operation without `serve` as it
 * is, one whose serve answers a payload with it. One whose serve answers
 * nothing or throws is passed over, and is stale when its `currentInput`
 * answers `null` too. Reads only; of what a serve throws, only a missing
 * operation is passed on.
 */
export async function serveReadyWork(
  queue: DreamQueue,
  input: {
    readonly filter: (item: DreamWorkItem) => boolean;
    readonly want: number;
    readonly now: number;
    /** The run the walk serves, for its fair share per kind (`fair-share.ts`); none: no use yet. */
    readonly share?: DreamWorkShare;
    /** Whether the taker has room for an item with the payload it is handed (as {@link TakeRoom}). */
    readonly room?: ServeRoom;
    /** Offer the item whose last lease is oldest first, the fair order on a tie: each gets its turn. */
    readonly inTurn?: boolean;
  },
): Promise<ServedWork> {
  const context = dreamWorkContext(queue, input.now);
  const state = readDreamWork(queue.store, {
    now: input.now,
    ...(queue.reads !== undefined ? { reads: queue.reads } : {}),
  });
  const handed: string[] = [];
  const served = new Map<string, Readonly<Record<string, unknown>>>();
  const stale = new Set<string>();
  let failed = 0;
  const order = fairTakeOrder(
    state,
    (item) =>
      item.ready &&
      (item.retry_at === null || Date.parse(item.retry_at) <= input.now) &&
      input.filter(item),
    input.share ?? { run: "" },
  );
  if (input.inTurn === true) {
    const leased = (id: string): number => state.items.get(id)!.leased_seq ?? -1;
    order.sort((a, b) => leased(a) - leased(b));
  }
  for (const id of order) {
    if (handed.length >= input.want) break;
    const item = state.items.get(id)!;
    const serve = dreamWorkServe(item.body.operation);
    if (serve === null || serve === undefined) {
      const verdict = input.room?.(item, item.body.payload) ?? "take";
      if (verdict === "stop") break;
      if (verdict === "take") handed.push(id);
      continue;
    }
    let payload: Readonly<Record<string, unknown>> | null;
    try {
      // oxlint-disable-next-line no-await-in-loop -- one item after the other, until enough are served
      payload = await serve(item, context);
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      payload = null;
      failed += 1;
    }
    if (payload !== null) {
      // What the taker has no room for is not handed now, and its log is read again when it has.
      const verdict = input.room?.(item, payload) ?? "take";
      if (verdict === "stop") break;
      if (verdict === "later") continue;
      handed.push(id);
      served.set(id, payload);
      continue;
    }
    if (inputGone(item, context)) stale.add(id);
  }
  return { handed, served, stale, failed };
}

/** Whether the operation's reread of `item` answers that its subject is gone. */
function inputGone(item: DreamWorkItem, context: DreamWorkContext): boolean {
  try {
    return dreamWorkOperation(item.body.operation)?.currentInput(item, context) === null;
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    return false;
  }
}

/**
 * Close the `stale` items through the queue's own recheck: one take that
 * admits only them rechecks each under the queue's lock and cancels the
 * ones whose subject is gone; one that reads current again by then is
 * leased and released at once, handed to nobody (a release costs no
 * attempt). A queue that cannot be entered now leaves them to a later
 * take. Throws nothing but the refusal of a missing operation.
 */
export function closeStaleWork(queue: DreamQueue, stale: ReadonlySet<string>): void {
  if (stale.size === 0) return;
  try {
    const taken = takeWorkBatch(queue, {
      run: STALE_CHECK_RUN,
      max: stale.size,
      filter: (item) => stale.has(item.id),
    });
    for (const item of taken.items) {
      releaseWork(queue, {
        item: item.id,
        generation: item.generation,
        lease_token: item.lease_token,
        reason: NOT_SERVED,
      });
    }
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    // A busy or unreadable queue: a later take closes them.
  }
}

/** The items a dream run may take: its operations and partitions, and none another device produced. */
export function runAdmits(
  record: { readonly operations: ReadonlyArray<string>; readonly private_allowed: boolean },
  device: string,
): (item: DreamWorkItem) => boolean {
  const operations = new Set(record.operations);
  return (item) =>
    operations.has(item.body.operation) &&
    (record.private_allowed || item.partition !== "private") &&
    !dreamWorkElsewhere(item, device);
}

/** Whether `message` is the JSON-RPC call of a take (`dream_work_take`). */
export function isTakeCall(message: unknown): boolean {
  const m = message as { method?: unknown; params?: { name?: unknown } } | null;
  return m?.method === "tools/call" && m.params?.name === DREAM_WORK_TAKE;
}

/**
 * The walk of a take of the MCP dream executor (its `handleAsync`): up to
 * `want` items served, `failed` called once per serve that threw, the
 * stale ones closed; what each served item is handed.
 */
export async function serveTake(
  queue: DreamQueue,
  input: {
    readonly admits: (item: DreamWorkItem) => boolean;
    readonly want: number;
    readonly now: number;
    readonly failed: () => void;
    /** The run the take serves (`fair-share.ts`). */
    readonly share?: DreamWorkShare;
    /** Whether the take's answer has room for an item, so no log is read for one it cannot hold. */
    readonly room?: ServeRoom;
    /** Offer the item whose last lease is oldest first (see {@link serveReadyWork}). */
    readonly inTurn?: boolean;
  },
): Promise<ReadonlyMap<string, Readonly<Record<string, unknown>>>> {
  const work = await serveReadyWork(queue, {
    filter: input.admits,
    want: input.want,
    now: input.now,
    ...(input.share !== undefined ? { share: input.share } : {}),
    ...(input.room !== undefined ? { room: input.room } : {}),
    ...(input.inTurn !== undefined ? { inTurn: input.inTurn } : {}),
  });
  for (let i = 0; i < work.failed; i += 1) input.failed();
  closeStaleWork(queue, work.stale);
  return work.served;
}
