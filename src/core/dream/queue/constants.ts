/**
 * Names and numbers of the dream work queue (change `dream-work-queue`,
 * design D1): the one place that spells its stream, record kinds, limits,
 * device-local lock and commands, so the records, the fold, the core
 * functions, doctor and the CLI cannot drift apart.
 *
 * The queue holds dream work that needs a model. Only the dream owner's
 * device changes it; every device that holds a partition folds it.
 */

/** The store stream of the queue, in both partitions. */
export const DREAM_WORK_STREAM = "dream-work";

/** A unit of work a pass produced. */
export const DREAM_WORK_ITEM_KIND = "dream-work-item";
/** A take: the item is out under this generation until it expires. */
export const DREAM_WORK_LEASE_KIND = "dream-work-lease";
/** An answer accepted for the item under one lease. */
export const DREAM_WORK_ANSWER_KIND = "dream-work-answer";
/** A failed, refused or released attempt. */
export const DREAM_WORK_ATTEMPT_KIND = "dream-work-attempt";
/** The accepted answer was applied by the operation that produced the item. */
export const DREAM_WORK_APPLIED_KIND = "dream-work-applied";
/** The item was cancelled or superseded. */
export const DREAM_WORK_CLOSED_KIND = "dream-work-closed";
/** A person asked for a parked item to be offered again. */
export const DREAM_WORK_RETRY_KIND = "dream-work-retry";
/**
 * A person approved a text answer held for review (change
 * `dream-launched-agent`, design D7: `dream.apply_drafts: review`).
 */
export const DREAM_WORK_APPROVE_KIND = "dream-work-approve";

/** Every record kind of the queue; FORMAT.md documents each. */
export const DREAM_WORK_RECORD_KINDS = Object.freeze([
  DREAM_WORK_ITEM_KIND,
  DREAM_WORK_LEASE_KIND,
  DREAM_WORK_ANSWER_KIND,
  DREAM_WORK_ATTEMPT_KIND,
  DREAM_WORK_APPLIED_KIND,
  DREAM_WORK_CLOSED_KIND,
  DREAM_WORK_RETRY_KIND,
  DREAM_WORK_APPROVE_KIND,
] as const);

/** The states an item folds to. */
export const DREAM_WORK_STATES = Object.freeze([
  "waiting",
  "leased",
  "accepted",
  "awaiting-review",
  "finished",
  "parked",
  "closed",
] as const);
export type DreamWorkStateName = (typeof DREAM_WORK_STATES)[number];

/** Failed attempts after which an item is parked. */
export const DREAM_WORK_MAX_ATTEMPTS = 5;
/** Wait after the first, second, third failure, then after every later one. */
export const DREAM_WORK_BACKOFF_MS = Object.freeze([
  60_000,
  5 * 60_000,
  30 * 60_000,
  6 * 60 * 60_000,
] as const);
/** How long a lease is live. */
export const DREAM_WORK_LEASE_MS = 15 * 60_000;
/** Below this, no agent session starts in a pass. */
export const DREAM_AGENT_MIN_MS = 30_000;
/** Ready work older than this is reported as a backlog. */
export const DREAM_WORK_BACKLOG_MS = 24 * 60 * 60_000;
/**
 * An item that waits this long from its first asking, with no live lease,
 * stops blocking later items that need the same resource: it waits behind
 * them instead (a stale holder never holds the queue for ever).
 */
export const DREAM_WORK_HOLD_MS = 72 * 60 * 60_000;
/** The note of the close that ends an item whose life is over (an operation's `life` trait). */
export const DREAM_WORK_LIFE_OVER_NOTE = "life over: not answered in time";
/**
 * The occurrence of the `n`-th asking again of a question whose earlier
 * askings the queue closed (`/again-<n>` after the first asking's). The
 * fold reads it back ({@link firstAskingOccurrence}): an asking again is
 * born when its subject was first asked.
 */
export function askedAgainOccurrence(occurrence: string, n: number): string {
  return `${occurrence}/again-${n}`;
}

/** The occurrence of the first asking an occurrence of {@link askedAgainOccurrence} repeats. */
export function firstAskingOccurrence(occurrence: string): string {
  return occurrence.replace(/(?:\/again-[1-9][0-9]*)+$/u, "");
}
/** Longest wait for the queue lock. */
export const DREAM_WORK_LOCK_BUDGET_MS = 30_000;
/** Most evidence ids one item carries. */
export const DREAM_WORK_EVIDENCE_MAX = 200;

/** Device-local subdirectory of the queue's state (never synced). */
export const DREAM_QUEUE_STATE_DIR = "dream-queue";
/** Device-local lock target of every writing entry point. */
export const DREAM_QUEUE_LOCK = "queue";

/** The verb that lists the queue. */
export const DREAM_QUEUE_COMMAND = "o2b dream queue";
/** The shared setting that holds text answers for review (`auto` or `review`). */
export { SETTING_DREAM_APPLY_DRAFTS as DREAM_APPLY_DRAFTS_SETTING } from "../../store/constants.ts";

/** The verb that offers a parked item again. */
export const DREAM_QUEUE_RETRY_COMMAND = "o2b dream queue retry";

/** Error code of a queue write on a brain with no dream owner. */
export const DREAM_QUEUE_UNBOUND_CODE = "dream_queue_unbound";

/** Release reasons of the decision executor (kept by the fold with the item's input). */
export const RELEASE_SHADOW = "shadow";
export const RELEASE_EGRESS_REFUSED = "egress-refused";
export const RELEASE_COST_GATE = "cost_gate";
