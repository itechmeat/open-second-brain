/**
 * One wait budget shared by every lock wait of a short-lived process: a
 * hook, which its host kills after a few seconds.
 *
 * Each lock has a budget of its own (the store's five seconds,
 * `OPEN_SECOND_BRAIN_LOCK_WAIT_MS`), and a hook makes several writes in a
 * row: a lock another process kept for long cost each of them that whole
 * budget, three writes fifteen seconds, past the host's ten. The wait is a
 * blocking sleep (`sleepSync`), so the hook's own ceiling timer cannot end
 * it either: the host killed the hook, sometimes inside a critical section,
 * which left the next abandoned lock.
 *
 * Armed, the allowance bounds the sum: every synchronous lock wait (the
 * device-local store locks, `store/local-lock.ts`; the vault file locks,
 * `brain/sync-lockfile.ts`; the process locks, `store/process-lock.ts`)
 * waits at most what is left of it, whatever its own budget, and spends
 * what it waited from it. It is a sum, not a wall-clock deadline: the
 * reading a hook does between its writes never uses it up, so a write that
 * meets a free lock is never skipped, and one that meets a busy lock after
 * the allowance is spent is tried once and refused at once. A refused write
 * fails the way a busy lock always failed it, and its caller records it as
 * before.
 *
 * The record of a skipped write is the one write that must still land: the
 * fail-open counter (`store/store-write.ts`) takes its lock within a small
 * reserve of its own ({@link withLockWaitReserve}), also shared, so the
 * process's waits stay bounded by the allowance and the reserve together.
 *
 * Per process, never per call: a hook is one process with one host limit,
 * and its writes are spread over asynchronous steps that a scoped setting
 * could not follow. A process that never arms it (the MCP server, the CLI,
 * a detached worker) keeps every lock's own budget.
 */

/** What is left of the allowance, or null when none is armed. */
let left: number | null = null;

/** The smallest allowance armed in this process, for the refusal's text. */
let armedMs: number | null = null;

/**
 * The longest the records of skipped writes may wait in all, once an
 * allowance is armed: a few holds of the busiest lock, small beside any
 * hook's limit.
 */
export const LOCK_WAIT_RESERVE_MS = 250;

/** What is left of the reserve. */
let reserveLeft = LOCK_WAIT_RESERVE_MS;

/**
 * Arm the allowance for the rest of this process: every lock wait from
 * now on draws on one budget of `ms`. Armed again, it only ever shrinks
 * what is left. Returns a disarm that ends it, from the first arm only (a
 * later arm's disarm does nothing), for a caller that runs inside a longer
 * process.
 */
export function armLockWaitAllowance(ms: number): () => void {
  if (!Number.isSafeInteger(ms) || ms < 0) {
    throw new RangeError(`a lock wait allowance is a whole number of milliseconds >= 0, got ${ms}`);
  }
  if (left !== null) {
    left = Math.min(left, ms);
    armedMs = Math.min(armedMs ?? ms, ms);
    return () => {};
  }
  left = ms;
  armedMs = ms;
  reserveLeft = LOCK_WAIT_RESERVE_MS;
  return () => {
    left = null;
    armedMs = null;
    reserveLeft = LOCK_WAIT_RESERVE_MS;
  };
}

/** What is left of the allowance in milliseconds, or null when none is armed. */
export function lockWaitAllowanceLeft(): number | null {
  return left;
}

/**
 * The budget a lock wait may use now: `budgetMs`, or less when the
 * allowance has less left.
 */
export function allowedLockWaitMs(budgetMs: number): number {
  return left === null ? budgetMs : Math.min(budgetMs, left);
}

/** Spend `ms` a lock wait waited from the allowance (nothing when none is armed). */
export function spendLockWait(ms: number): void {
  if (left === null || !(ms > 0)) return;
  left = Math.max(0, left - ms);
}

/**
 * Run `fn`, a step that may block on a retry of its own (a rename that
 * Windows refuses while another process has the file open), with what is
 * left of the allowance as that retry's budget, and spend from it the time
 * the step took. Without an armed allowance `fn` gets `undefined` (its own
 * retry) and nothing is spent.
 */
export function spendingLockWait<T>(fn: (leftMs: number | undefined) => T): T {
  if (left === null) return fn(undefined);
  const from = performance.now();
  try {
    return fn(left);
  } finally {
    spendLockWait(performance.now() - from);
  }
}

/**
 * What a refusal adds when the allowance, not the lock's own budget, ended
 * the wait: the process's shared budget, by its size. Null when it did not.
 */
export function lockWaitAllowanceNote(budgetMs: number, allowedMs: number): string | null {
  if (armedMs === null || allowedMs >= budgetMs) return null;
  return `this process's lock waits share ${armedMs} ms in all, and that budget is spent`;
}

/**
 * Run the synchronous `fn` with its lock waits drawing on the reserve
 * instead of the allowance: for the record of a write the allowance made
 * the process skip, which must not be skipped in turn. Without an armed
 * allowance `fn` runs as it is.
 */
export function withLockWaitReserve<T>(fn: () => T): T {
  if (left === null) return fn();
  const main = left;
  left = reserveLeft;
  let out: T;
  try {
    out = fn();
  } finally {
    reserveLeft = left ?? 0;
    left = main;
  }
  if (typeof (out as { then?: unknown } | null)?.then === "function") {
    (out as PromiseLike<unknown>).then(undefined, () => {});
    throw new TypeError("withLockWaitReserve runs synchronous work only");
  }
  return out;
}
