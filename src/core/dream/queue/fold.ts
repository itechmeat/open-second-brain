/**
 * The dream work fold (design D1, D2): the `dream-work` records of the
 * partitions a device holds, and the dream owner records of the
 * `settings` stream, folded together in one total order (clock, device,
 * id; `prepareRecords`) into one state per item.
 *
 * Pure: no I/O, `now` is a parameter. Every device that holds the same
 * records folds the same states; only the owner's device writes them.
 *
 * Rules, judged at each record's place in the order:
 *
 *  - Every queue record is written by the device the owner fold names as
 *    the owner at that place. Any other is rejected (so a brain with no
 *    owner has no queue).
 *  - A second item record with an id already folded is ignored.
 *  - A lease raises the item's generation by more than every earlier
 *    lease; only the newest lease is live, and only until `expires_at`.
 *  - An answer is accepted only under the newest generation and for the
 *    item's own input; one answer per generation (the same receipt again
 *    is a duplicate).
 *  - An applied record needs the accepted answer it names.
 *  - Five failed attempts since the item or the last retry park it.
 *  - An item is born when its subject was first asked: a successor that
 *    supersedes an item (a changed input, a question asked again) keeps
 *    the birth of the item it replaces.
 *  - An operation with a `life` ends an item that waited, unanswered and
 *    with no live lease, past both bounds of its life: that long since its
 *    birth, and that many runs that served its operation since then. Such
 *    an item is never ready; the next take closes it (cancelled, with the
 *    life-over note of `constants.ts`).
 *  - The earliest active item (by predecessors, then queue order) holds
 *    each of its resources, and a later item that needs one waits for it.
 *    A holder that is parked, of an operation this build does not know,
 *    past its life, or {@link DREAM_WORK_HOLD_MS} from its birth with no
 *    live lease is stale: it holds a resource only when no fresh item
 *    needs it, so it waits behind them instead of blocking them. Among
 *    stale items, one that can still run (waiting, known, within its
 *    life) comes before one that cannot. An item out on a live lease
 *    keeps its resources before every other item: an earlier item that
 *    a retry or a new record makes ready waits for the lease to end.
 *  - Per run, per operation: the leases the run wrote and the time its
 *    leases were out (lease to answer or attempt, a live one until now, an
 *    expired one until it expired), for the fair share of a take
 *    (`fair-share.ts`).
 *
 * Records that break a rule are rejected, listed and never applied, as in
 * the view writer fold.
 */

import type { StorePartition } from "../../store-engine/index.ts";
import type { StoreRecord } from "../../store-engine/index.ts";
import { prepareRecords } from "../../store-engine/index.ts";
import type { RejectedRecord } from "../../store/fold.ts";
import { parseHlc } from "../../store-engine/index.ts";
import { DREAM_OWNER_KINDS, foldDreamOwner, type DreamOwner } from "../owner/fold.ts";
import {
  DREAM_WORK_ANSWER_KIND,
  DREAM_WORK_APPLIED_KIND,
  DREAM_WORK_ATTEMPT_KIND,
  DREAM_WORK_CLOSED_KIND,
  DREAM_WORK_ITEM_KIND,
  DREAM_WORK_LEASE_KIND,
  DREAM_WORK_MAX_ATTEMPTS,
  DREAM_WORK_RETRY_KIND,
  DREAM_WORK_APPROVE_KIND,
  DREAM_WORK_HOLD_MS,
  type DreamWorkStateName,
  firstAskingOccurrence,
} from "./constants.ts";
import {
  dreamWorkBodyRejection,
  dreamWorkResourceBarrier,
  isDreamWorkKind,
  type DreamWorkAnswerBody,
  type DreamWorkAttemptBody,
  type DreamWorkClosedBody,
  type DreamWorkItemBody,
  type DreamWorkLeaseBody,
} from "./records.ts";

/** What an operation declares for the fold: what a closed predecessor means. */
export interface DreamWorkTraits {
  readonly closedPredecessor: "cancel" | "release";
  /** A text operation: held for review when `dream.apply_drafts` is `review`. */
  readonly text?: boolean;
  /**
   * How long an item of the operation may wait unanswered: past `ms`
   * since its birth and past `runs` runs that served the operation since
   * then (whichever ends later), it is closed and never asked again.
   */
  readonly life?: DreamWorkLife;
}

/** The life of an item: a time since its birth and a count of runs that served its operation. */
export interface DreamWorkLife {
  readonly ms: number;
  readonly runs: number;
}

/** What one run used of one operation: its leases and the time they were out. */
export interface DreamWorkRunUse {
  readonly takes: number;
  readonly busy_ms: number;
}

export interface DreamWorkLease {
  readonly generation: number;
  readonly lease_token: string;
  readonly run: string;
  readonly expires_at: string;
  readonly device: string;
}

export interface DreamWorkAnswer {
  readonly record: string;
  readonly generation: number;
  readonly lease_token: string;
  readonly receipt: string;
  readonly value?: unknown;
  readonly text?: string;
  readonly agent: string;
  readonly model: string;
}

export interface DreamWorkItem {
  readonly id: string;
  readonly partition: StorePartition;
  readonly body: DreamWorkItemBody;
  /** The item record (its clock is the item's age). */
  readonly record: StoreRecord;
  /** Place of the item record in the fold order. */
  readonly place: number;
  readonly state: DreamWorkStateName;
  /** Waiting, its predecessors finished, no earlier holder of a resource, a known operation. */
  readonly ready: boolean;
  /** Not offered before this time (the backoff of the last failure). */
  readonly retry_at: string | null;
  /** Failed attempts since the item or the last retry. */
  readonly attempts: number;
  /** The newest lease's generation; 0 before the first take. */
  readonly generation: number;
  /** The newest lease while it is live. */
  readonly lease: DreamWorkLease | null;
  /** The newest lease when it expired with nothing ending it. */
  readonly lease_token: string | null;
  readonly expired: { readonly generation: number; readonly lease_token: string } | null;
  readonly answer: DreamWorkAnswer | null;
  readonly applied: { readonly generation: number; readonly effects: ReadonlyArray<string> } | null;
  readonly closed: {
    readonly reason: "cancelled" | "superseded";
    readonly note: string;
    readonly successor: string | null;
  } | null;
  /** The reason of the last failed attempt. */
  readonly last_reason: string | null;
  /** The reason of the last release, with the input it was given for. */
  readonly last_release: { readonly reason: string; readonly input_hash: string } | null;
  /** Ids (after supersession) of what holds the item back. */
  readonly blocked_by: ReadonlyArray<string>;
  /** Predecessors (after supersession) that are not finished. */
  readonly open_predecessors: ReadonlyArray<string>;
  /** Predecessors that were closed, for the operation's rule. */
  readonly closed_predecessors: ReadonlyArray<string>;
  /** The operation is unknown to this build: never ready. */
  readonly unknown_operation: boolean;
  /** When the subject was first asked, in ms: the item's own clock, or the earliest it supersedes. */
  readonly born: number;
  /** Runs that leased an item of this operation at or after the item's birth. */
  readonly served_runs: number;
  /** Past its operation's life, unanswered and with no live lease: the next take closes it. */
  readonly life_over: boolean;
  /**
   * When the item was settled (finished or closed), as the position of
   * that record in the fold's record order (the store's clock order): a
   * later settlement has a larger number. `null` while it is open. A
   * verdict about a subject is read by this, not by the queue's order.
   */
  readonly settled_seq: number | null;
  /**
   * When the item was leased last, as the position of that lease in the
   * fold's record order (as `settled_seq`); `null` before the first take.
   */
  readonly leased_seq: number | null;
}

export interface DreamWorkState {
  readonly items: ReadonlyMap<string, DreamWorkItem>;
  /** Item ids in queue order: occurrence, then place in the fold. */
  readonly order: ReadonlyArray<string>;
  readonly rejected: ReadonlyArray<RejectedRecord>;
  /** The owner after every owner record. */
  readonly owner: DreamOwner | null;
  /** Per run id, per operation: what the run used (see {@link DreamWorkRunUse}). */
  readonly runs: ReadonlyMap<string, ReadonlyMap<string, DreamWorkRunUse>>;
}

export interface DreamWorkFoldInput {
  /** `dream-work` records with the partition each was read from. */
  readonly work: Iterable<{ readonly partition: StorePartition; readonly record: StoreRecord }>;
  /** Dream owner records of the `settings` stream of `shared`. */
  readonly owner: Iterable<StoreRecord>;
  /** Milliseconds since the epoch: what has expired and what is due. */
  readonly now: number;
  /**
   * The traits of an operation, or `undefined` when this build does not
   * know it. Without it every operation is known and a closed predecessor
   * cancels.
   */
  readonly operations?: (operation: string) => DreamWorkTraits | undefined;
  /** Partitions held by this device; absent means both for fixture folds. */
  readonly partitions?: ReadonlySet<StorePartition>;
  /** The shared setting `dream.apply_drafts` (default `auto`). */
  readonly applyDrafts?: "auto" | "review";
}

interface Building {
  id: string;
  partition: StorePartition;
  body: DreamWorkItemBody;
  record: StoreRecord;
  place: number;
  newest: DreamWorkLease | null;
  ended: boolean;
  answer: DreamWorkAnswer | null;
  applied: { generation: number; effects: string[] } | null;
  closed: DreamWorkItem["closed"];
  attempts: number;
  retry_at: string | null;
  last_reason: string | null;
  last_release: { reason: string; input_hash: string } | null;
  approved: boolean;
  /** Physical clock of the newest lease, in ms. */
  leased_at: number;
  /** Whether the newest lease's time is already counted (it ended, or its item closed). */
  timed: boolean;
  /** Position of the record that settled the item in the fold's record order. */
  settled_seq: number | null;
  /** Position of the newest lease in the fold's record order. */
  leased_seq: number | null;
}

/**
 * What the fold gathers per run: per operation the leases, the spans of
 * time they were out (`[from, to)`, ms), and when it last leased one.
 */
interface RunTally {
  readonly use: Map<string, { takes: number; spans: Array<readonly [number, number]> }>;
  readonly last: Map<string, number>;
}

/** Physical clock of a record, in ms (0 when its clock does not parse). */
function physicalOf(record: StoreRecord): number {
  return parseHlc(record.hlc)?.physical ?? 0;
}

const DEFAULT_TRAITS: DreamWorkTraits = { closedPredecessor: "cancel" };

/** Fold dream work records (any order, duplicates allowed). */
export function foldDreamWork(input: DreamWorkFoldInput): DreamWorkState {
  const partitionOf = new Map<string, StorePartition>();
  const all: StoreRecord[] = [];
  for (const { partition, record } of input.work) {
    if (!isDreamWorkKind(record.kind)) continue;
    if (!partitionOf.has(record.id)) partitionOf.set(record.id, partition);
    all.push(record);
  }
  for (const record of input.owner) if (DREAM_OWNER_KINDS.has(record.kind)) all.push(record);
  const { records } = prepareRecords(all);

  const ownerRecords: StoreRecord[] = [];
  let owner: DreamOwner | null = null;
  const items = new Map<string, Building>();
  const rejected: RejectedRecord[] = [];
  const runs = new Map<string, RunTally>();
  let place = 0;
  const reject = (record: StoreRecord, reason: string): void => {
    rejected.push({ id: record.id, kind: record.kind, reason });
  };

  let seq = -1;
  for (const record of records) {
    seq += 1;
    if (DREAM_OWNER_KINDS.has(record.kind)) {
      ownerRecords.push(record);
      owner = foldDreamOwner(ownerRecords).owner;
      continue;
    }
    const current = owner as DreamOwner | null;
    if (current === null) {
      reject(record, "no dream owner is bound");
      continue;
    }
    if (record.device !== current.device) {
      reject(record, `written by ${record.device}, not the dream owner ${current.device}`);
      continue;
    }
    const bodyReason = dreamWorkBodyRejection(record.kind, record.body);
    if (bodyReason !== null) {
      reject(record, bodyReason);
      continue;
    }
    if (record.kind === DREAM_WORK_ITEM_KIND) {
      const body = record.body as unknown as DreamWorkItemBody;
      if (items.has(body.id)) continue;
      items.set(body.id, {
        id: body.id,
        partition: partitionOf.get(record.id) ?? "shared",
        body,
        record,
        place: place++,
        newest: null,
        ended: false,
        answer: null,
        applied: null,
        closed: null,
        attempts: 0,
        retry_at: null,
        last_reason: null,
        last_release: null,
        approved: false,
        leased_at: 0,
        timed: false,
        settled_seq: null,
        leased_seq: null,
      });
      continue;
    }
    const target = items.get(record.body["item"] as string);
    if (target === undefined) {
      reject(record, "names an item this fold does not hold");
      continue;
    }
    const before = target.newest;
    const reason = applyRecord(target, record);
    if (reason !== null) {
      reject(record, reason);
      continue;
    }
    tally(runs, target, record, before);
    if (target.newest !== before) target.leased_seq = seq;
    if (target.settled_seq === null && (target.applied !== null || target.closed !== null)) {
      target.settled_seq = seq;
    }
  }

  return finish(items, rejected, owner, input, runs);
}

/**
 * Count what an applied record means for its run's use: a lease counts
 * one take, and a lease's time is out from it until it ends, its item
 * closes, a later lease takes it over, or it expires, whichever is first.
 */
function tally(
  runs: Map<string, RunTally>,
  item: Building,
  record: StoreRecord,
  before: DreamWorkLease | null,
): void {
  const at = physicalOf(record);
  const operation = item.body.operation;
  if (record.kind === DREAM_WORK_LEASE_KIND && item.newest !== before) {
    // A lease that replaces one still out (an expired lease taken over)
    // ends that one's time at its expiry.
    if (before !== null && !item.timed) {
      addSpan(runs, before.run, operation, item.leased_at, endOf(before, at));
    }
    item.timed = false;
    item.leased_at = at;
    const run = runTally(runs, item.newest!.run);
    const use = run.use.get(operation) ?? { takes: 0, spans: [] };
    use.takes += 1;
    run.use.set(operation, use);
    run.last.set(operation, Math.max(run.last.get(operation) ?? 0, at));
    return;
  }
  if (item.newest !== null && !item.timed && (item.ended || item.closed !== null)) {
    addSpan(runs, item.newest.run, operation, item.leased_at, endOf(item.newest, at));
    item.timed = true;
  }
}

/** When a lease's time ended: at `at`, or at its expiry when that came first. */
function endOf(lease: DreamWorkLease, at: number): number {
  const expires = Date.parse(lease.expires_at);
  return Math.min(at, Number.isFinite(expires) ? expires : at);
}

function runTally(runs: Map<string, RunTally>, run: string): RunTally {
  let entry = runs.get(run);
  if (entry === undefined) {
    entry = { use: new Map(), last: new Map() };
    runs.set(run, entry);
  }
  return entry;
}

function addSpan(
  runs: Map<string, RunTally>,
  run: string,
  operation: string,
  from: number,
  to: number,
): void {
  if (to <= from) return;
  const entry = runTally(runs, run);
  const use = entry.use.get(operation) ?? { takes: 0, spans: [] };
  use.spans.push([from, to]);
  entry.use.set(operation, use);
}

/**
 * The time covered by `spans`: leases of one kind out at once in one run
 * (a batch take) count their shared time once, so a run's use of a kind
 * never exceeds the time the run lasted.
 */
function coveredMs(spans: ReadonlyArray<readonly [number, number]>): number {
  const sorted = spans.toSorted((a, b) => a[0] - b[0]);
  let total = 0;
  let from = -Infinity;
  let to = -Infinity;
  for (const [a, b] of sorted) {
    if (a > to) {
      if (to > from) total += to - from;
      from = a;
      to = b;
    } else if (b > to) {
      to = b;
    }
  }
  if (to > from) total += to - from;
  return total;
}

/** Apply one record to its item; the rejection reason, or `null` when applied. */
function applyRecord(item: Building, record: StoreRecord): string | null {
  const generationOf = (): number => record.body["generation"] as number;
  switch (record.kind) {
    case DREAM_WORK_LEASE_KIND: {
      const body = record.body as unknown as DreamWorkLeaseBody;
      if (item.closed !== null) return "the item is closed";
      if (item.answer !== null) return "the item already has an accepted answer";
      if (body.generation < (item.newest?.generation ?? 0)) {
        return "the generation is not above every earlier lease";
      }
      if (body.generation === item.newest?.generation) {
        return "another lease already won this generation";
      }
      item.newest = {
        generation: body.generation,
        lease_token: body.lease_token,
        run: body.run,
        expires_at: body.expires_at,
        device: record.device,
      };
      item.ended = false;
      return null;
    }
    case DREAM_WORK_ANSWER_KIND: {
      const body = record.body as unknown as DreamWorkAnswerBody;
      if (item.closed !== null) return "the item is closed";
      if (item.newest === null || body.generation !== item.newest.generation) {
        return "the answer is not under the newest lease";
      }
      if (body.lease_token !== item.newest.lease_token) return "the lease token was replaced";
      if (item.answer !== null) {
        return item.answer.receipt === body.receipt ? null : "the lease already has an answer";
      }
      if (item.ended) return "the lease already ended";
      if (body.input_hash !== item.body.input_hash) return "the answer is for another input";
      item.answer = {
        record: record.id,
        generation: body.generation,
        lease_token: body.lease_token,
        receipt: body.receipt,
        ...(body.value !== undefined ? { value: body.value } : {}),
        ...(body.text !== undefined ? { text: body.text } : {}),
        agent: body.agent,
        model: body.model,
      };
      item.ended = true;
      return null;
    }
    case DREAM_WORK_ATTEMPT_KIND: {
      const body = record.body as unknown as DreamWorkAttemptBody;
      if (body.generation > (item.newest?.generation ?? 0)) return "no lease of that generation";
      if (body.generation !== item.newest!.generation)
        return "the attempt is not for the newest lease";
      if (body.lease_token !== item.newest!.lease_token) return "the lease token was replaced";
      if (body.outcome === "refused") return null;
      if (item.answer !== null && item.answer.generation === body.generation) {
        return "the lease already has an accepted answer";
      }
      if (item.ended) return null;
      item.ended = true;
      if (body.outcome === "failed") {
        item.attempts += 1;
        item.retry_at = body.retry_at;
        item.last_reason = body.reason;
      } else {
        item.last_release = {
          reason: body.reason,
          input_hash: body.input_hash ?? item.body.input_hash,
        };
      }
      return null;
    }
    case DREAM_WORK_APPLIED_KIND: {
      if (item.answer === null) return "no accepted answer to apply";
      if (
        item.answer.generation !== generationOf() ||
        item.answer.receipt !== record.body["receipt"] ||
        item.newest?.lease_token !== record.body["lease_token"]
      ) {
        return "the applied record names another answer";
      }
      if (item.closed !== null) return "the item is closed";
      if (item.applied !== null) return null;
      item.applied = {
        generation: generationOf(),
        effects: [...(record.body["effects"] as string[])],
      };
      return null;
    }
    case DREAM_WORK_CLOSED_KIND: {
      const body = record.body as unknown as DreamWorkClosedBody;
      if (item.applied !== null) return "the item is finished";
      if (item.closed !== null) return null;
      item.closed = { reason: body.reason, note: body.note, successor: body.successor };
      return null;
    }
    case DREAM_WORK_APPROVE_KIND:
      if (item.closed !== null || item.applied !== null) return "the item is no longer open";
      if (item.answer === null) return "no answer to approve";
      item.approved = true;
      return null;
    case DREAM_WORK_RETRY_KIND:
      if (item.closed !== null || item.applied !== null) return "the item is no longer open";
      item.attempts = 0;
      item.retry_at = null;
      return null;
    default:
      return "not a dream work kind";
  }
}

function stateOf(item: Building, now: number, review: boolean): DreamWorkStateName {
  if (item.closed !== null) return "closed";
  if (item.applied !== null) return "finished";
  if (item.answer !== null) return review && !item.approved ? "awaiting-review" : "accepted";
  if (item.attempts >= DREAM_WORK_MAX_ATTEMPTS) return "parked";
  if (item.newest !== null && !item.ended && now < Date.parse(item.newest.expires_at)) {
    return "leased";
  }
  return "waiting";
}

function compareOrder(a: Building, b: Building): number {
  if (a.body.occurrence !== b.body.occurrence) {
    return a.body.occurrence < b.body.occurrence ? -1 : 1;
  }
  return a.place - b.place;
}

/** The question an item asks, the same for each of its askings (`/again-<n>` dropped). */
function questionOf(body: DreamWorkItemBody): string {
  return [
    body.operation,
    body.subject,
    body.prompt_version,
    body.schema_version,
    firstAskingOccurrence(body.occurrence),
  ].join("\u0000");
}

/** States, readiness and order (design D2). */
function finish(
  items: Map<string, Building>,
  rejected: RejectedRecord[],
  owner: DreamOwner | null,
  input: DreamWorkFoldInput,
  runs: Map<string, RunTally>,
): DreamWorkState {
  const traitsOf = (operation: string): DreamWorkTraits | undefined =>
    input.operations === undefined ? DEFAULT_TRAITS : input.operations(operation);
  const states = new Map<string, DreamWorkStateName>();
  const review = input.applyDrafts === "review";
  for (const item of items.values()) {
    const text = traitsOf(item.body.operation)?.text === true;
    states.set(item.id, stateOf(item, input.now, review && text));
  }
  // A lease still out (or expired with nothing ending it) has used its
  // run's time until now, or until it expired.
  for (const item of items.values()) {
    if (item.newest !== null && !item.timed) {
      addSpan(
        runs,
        item.newest.run,
        item.body.operation,
        item.leased_at,
        endOf(item.newest, input.now),
      );
    }
  }
  // Births: a successor keeps the birth of what it superseded, and an
  // asking again (`/again-<n>`, after the queue closed the earlier
  // askings) the birth of the question's first asking. Places grow along
  // a chain (a successor or an asking again is written after the item it
  // follows), so one walk in place order carries a birth down a whole chain.
  const born = new Map<string, number>();
  const firstAsked = new Map<string, number>();
  for (const item of [...items.values()].toSorted((a, b) => a.place - b.place)) {
    const question = questionOf(item.body);
    const own = Math.min(
      born.get(item.id) ?? Infinity,
      firstAsked.get(question) ?? Infinity,
      physicalOf(item.record),
    );
    born.set(item.id, own);
    if (!firstAsked.has(question)) firstAsked.set(question, own);
    const successor = item.closed?.reason === "superseded" ? item.closed.successor : null;
    if (successor !== null && items.has(successor)) {
      born.set(successor, Math.min(born.get(successor) ?? Infinity, own));
    }
  }
  // Per operation, when each run last leased one, ascending: the runs that
  // served an item's operation since its birth are a binary search away.
  const lastLeases = new Map<string, number[]>();
  for (const run of runs.values()) {
    for (const [operation, at] of run.last) {
      const list = lastLeases.get(operation);
      if (list === undefined) lastLeases.set(operation, [at]);
      else list.push(at);
    }
  }
  for (const list of lastLeases.values()) list.sort((a, b) => a - b);
  const servedRuns = (item: Building): number => {
    const list = lastLeases.get(item.body.operation) ?? [];
    const from = born.get(item.id)!;
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]! < from) lo = mid + 1;
      else hi = mid;
    }
    return list.length - lo;
  };
  const served = new Map<string, number>();
  const lifeOver = new Set<string>();
  for (const item of items.values()) {
    const life = traitsOf(item.body.operation)?.life;
    const state = states.get(item.id)!;
    if (life === undefined || (state !== "waiting" && state !== "parked")) continue;
    const n = servedRuns(item);
    served.set(item.id, n);
    if (input.now - born.get(item.id)! >= life.ms && n >= life.runs) lifeOver.add(item.id);
  }

  // Dependants that named a superseded id follow to its successor.
  const resolve = (id: string): string => {
    const seen = new Set<string>();
    let current = id;
    for (;;) {
      const closed = items.get(current)?.closed;
      if (closed?.reason !== "superseded" || closed.successor === null || seen.has(current)) {
        return current;
      }
      seen.add(current);
      current = closed.successor;
    }
  };

  const ordered = [...items.values()].toSorted(compareOrder);
  const afterById = new Map(ordered.map((item) => [item.id, item.body.after.map(resolve)]));
  const active = ordered.filter((item) => {
    const state = states.get(item.id)!;
    return state !== "finished" && state !== "closed";
  });
  const indegree = new Map(active.map((item) => [item.id, 0]));
  const dependants = new Map<string, string[]>();
  for (const item of active) {
    for (const predecessorId of new Set(afterById.get(item.id) ?? [])) {
      const predecessor = items.get(predecessorId);
      const predecessorState = states.get(predecessorId);
      if (
        predecessor === undefined ||
        predecessorState === "finished" ||
        predecessorState === "closed"
      ) {
        continue;
      }
      indegree.set(item.id, indegree.get(item.id)! + 1);
      dependants.set(predecessorId, [...(dependants.get(predecessorId) ?? []), item.id]);
    }
  }
  // Each step takes the earliest active item (in queue order) whose
  // predecessors are all placed: a min-heap of queue positions of the
  // items ready to place, so a large queue is ordered in n log n.
  const holderOrder: Building[] = [];
  const position = new Map(active.map((item, i) => [item.id, i]));
  const placed = new Set<string>();
  const heap = new PositionHeap();
  active.forEach((item, i) => {
    if (indegree.get(item.id) === 0) heap.push(i);
  });
  while (heap.size > 0) {
    const next = active[heap.pop()]!;
    placed.add(next.id);
    holderOrder.push(next);
    for (const dependant of dependants.get(next.id) ?? []) {
      const left = indegree.get(dependant)! - 1;
      indegree.set(dependant, left);
      if (left === 0) heap.push(position.get(dependant)!);
    }
  }
  // A cycle in resolved predecessors cannot be made runnable by resource ordering.
  if (holderOrder.length < active.length) {
    holderOrder.push(...active.filter((item) => !placed.has(item.id)));
  }
  // A stale holder holds a resource only when no fresh item needs it: it
  // waits behind the others instead of blocking them for ever.
  // An item out on a live lease, or holding an answer, is never stale,
  // whatever its operation: two answers on one resource never run at once.
  const stale = (item: Building): boolean => {
    const state = states.get(item.id)!;
    if (state === "leased" || state === "accepted" || state === "awaiting-review") return false;
    return (
      state === "parked" ||
      traitsOf(item.body.operation) === undefined ||
      lifeOver.has(item.id) ||
      (state === "waiting" && input.now - born.get(item.id)! >= DREAM_WORK_HOLD_MS)
    );
  };
  // Holders are chosen in four passes, each in holder order: an item out on
  // a live lease first (it uses the resource now, so no other item may be
  // offered it: a retried or newly written item that comes earlier waits
  // for the lease to end); then the fresh items, an item holding an answer
  // among them in its place (an earlier item still applies first); then
  // the stale items that can still run (waiting, of a known operation,
  // within their life); last the ones that cannot run until someone acts
  // (parked, of an unknown operation, past their life), so they never
  // block an item that can.
  const tier = (item: Building): number => {
    const state = states.get(item.id)!;
    if (state === "leased") return 0;
    if (!stale(item)) return 1;
    if (
      state === "waiting" &&
      traitsOf(item.body.operation) !== undefined &&
      !lifeOver.has(item.id)
    ) {
      return 2;
    }
    return 3;
  };
  const held = new Map<string, string>();
  const tiers = holderOrder.map(tier);
  for (let pass = 0; pass <= 3; pass += 1) {
    holderOrder.forEach((item, i) => {
      if (tiers[i] !== pass) return;
      for (const resource of item.body.resources) {
        if (!held.has(resource)) held.set(resource, item.id);
      }
    });
  }
  const out = new Map<string, DreamWorkItem>();
  for (const item of ordered) {
    const state = states.get(item.id)!;
    const traits = traitsOf(item.body.operation);
    const blocked: string[] = [];
    const closedPredecessors: string[] = [];
    for (const raw of item.body.after) {
      const id = resolve(raw);
      const predecessor = states.get(id);
      if (predecessor === "finished") continue;
      if (predecessor === "closed") {
        if ((traits ?? DEFAULT_TRAITS).closedPredecessor === "release") continue;
        closedPredecessors.push(id);
      }
      blocked.push(id);
    }
    const openPredecessors = [...blocked];
    for (const resource of item.body.resources) {
      const holder = held.get(resource);
      if (holder !== undefined && !blocked.includes(holder)) {
        if (holder !== item.id) blocked.push(holder);
      }
    }
    const partitionHidden =
      item.body.private_resource_barriers.length > 0 &&
      input.partitions !== undefined &&
      !input.partitions.has("private");
    if (partitionHidden) {
      const barriers = new Set(item.body.private_resource_barriers);
      blocked.push(
        ...item.body.resources.filter((resource) =>
          barriers.has(dreamWorkResourceBarrier(resource)),
        ),
      );
    }
    const expired =
      state === "waiting" && item.newest !== null && !item.ended
        ? { generation: item.newest.generation, lease_token: item.newest.lease_token }
        : null;
    out.set(item.id, {
      id: item.id,
      partition: item.partition,
      body: item.body,
      record: item.record,
      place: item.place,
      state,
      ready:
        state === "waiting" &&
        blocked.length === 0 &&
        traits !== undefined &&
        !lifeOver.has(item.id),
      retry_at: item.retry_at,
      attempts: item.attempts,
      generation: item.newest?.generation ?? 0,
      lease: state === "leased" ? item.newest : null,
      lease_token: item.newest?.lease_token ?? null,
      expired,
      answer: item.answer,
      applied: item.applied,
      closed: item.closed,
      last_reason: item.last_reason,
      last_release: item.last_release,
      blocked_by: blocked,
      closed_predecessors: closedPredecessors,
      open_predecessors: openPredecessors,
      unknown_operation: traits === undefined,
      born: born.get(item.id)!,
      served_runs: served.get(item.id) ?? (state === "waiting" ? servedRuns(item) : 0),
      life_over: lifeOver.has(item.id),
      settled_seq: item.settled_seq,
      leased_seq: item.leased_seq,
    });
  }
  const used = new Map<string, ReadonlyMap<string, DreamWorkRunUse>>();
  for (const [run, entry] of runs) {
    used.set(
      run,
      new Map(
        [...entry.use].map(([op, use]) => [
          op,
          { takes: use.takes, busy_ms: coveredMs(use.spans) },
        ]),
      ),
    );
  }
  return { items: out, order: ordered.map((i) => i.id), rejected, owner, runs: used };
}

/** A binary min-heap of non-negative integers (queue positions). */
class PositionHeap {
  readonly #a: number[] = [];

  get size(): number {
    return this.#a.length;
  }

  push(value: number): void {
    const a = this.#a;
    a.push(value);
    let i = a.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (a[parent]! <= a[i]!) break;
      [a[parent], a[i]] = [a[i]!, a[parent]!];
      i = parent;
    }
  }

  pop(): number {
    const a = this.#a;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l]! < a[m]!) m = l;
        if (r < a.length && a[r]! < a[m]!) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
}
