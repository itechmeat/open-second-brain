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
 * could not follow. A process that never arms it (the MCP server of one
 * session, the CLI, a detached worker) keeps every lock's own budget.
 *
 * The shared MCP process arms the other form,
 * {@link armSynchronousStretch}: it serves many sessions on one thread, so
 * what counts there is not the sum over its life but the sum between two
 * turns of its event loop, the time in which it answers nobody. The
 * allowance is whole again after each turn, and the commands the process
 * still waits for synchronously draw on it too
 * ({@link spendingSynchronousCommand}). The programs that pack a recovery
 * point have an allowance of their own ({@link spendingArchiveCommand}).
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
 * The longest the shared MCP process waits, in all, between two turns of
 * its event loop: for locks, and for the commands it runs synchronously.
 * About five times the longest wait a healthy contention of the busiest
 * lock was measured at (`brain/sync-lockfile.ts`), and an eighth of the time
 * after which a session gives a silent process up.
 */
export const SYNCHRONOUS_STRETCH_MS = 3_000;

/**
 * How many allowances of a stretch the programs that pack a recovery point
 * may take beside it: 15 seconds. A brain of about two gigabytes needs them
 * (106 MB of text take 0.6 s, `snapshots/snapshot.ts`), and with the
 * allowance itself they stay below the 25 seconds after which a session gives
 * a silent process up.
 */
const ARCHIVE_SHARE = 5;

/**
 * A command started when little of the allowance is left still gets a third
 * of a stretch, one second, so that a program which is well is not reported as
 * one that does not answer because a lock was waited for before it. What
 * these commands take past the allowance is one more allowance in all.
 */
const COMMAND_FLOOR_PARTS = 3;

/** What is left of that further allowance in this stretch. */
let commandReserveLeft = 0;

/** The allowance of one stretch, or null when none is armed or it is a sum. */
let stretchMs: number | null = null;

/** What is left of the archive programs' allowance in this stretch. */
let archiveLeft = 0;

/** Whether the turn that makes the stretch's allowance whole is asked for. */
let refillAsked = false;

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

/**
 * Arm an allowance of `ms` for each stretch of synchronous work, from one
 * turn of the event loop to the next, for a process that serves several
 * callers. Returns its disarm. Where an allowance is armed already, that
 * one stays and the disarm does nothing.
 */
export function armSynchronousStretch(ms: number = SYNCHRONOUS_STRETCH_MS): () => void {
  if (left !== null) return () => {};
  const disarm = armLockWaitAllowance(ms);
  stretchMs = ms;
  commandReserveLeft = ms;
  archiveLeft = ms * ARCHIVE_SHARE;
  return () => {
    stretchMs = null;
    disarm();
  };
}

/**
 * A whole turn of the event loop: what arrived meanwhile is read, and a
 * stretch ends. Two callbacks, since the first may still run before the
 * loop looks at its sockets.
 */
export function eventLoopTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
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
  askRefill();
}

/** Make the allowances of a stretch whole at the next turn of the event loop. */
function askRefill(): void {
  if (stretchMs === null || refillAsked) return;
  refillAsked = true;
  setImmediate(() => {
    refillAsked = false;
    if (stretchMs === null) return;
    left = stretchMs;
    commandReserveLeft = stretchMs;
    archiveLeft = stretchMs * ARCHIVE_SHARE;
    reserveLeft = LOCK_WAIT_RESERVE_MS;
  });
}

/**
 * Run `fn`, which waits synchronously for a command of its own with a time
 * limit of `limitMs`, and hand it the limit to use. In a process with an
 * allowance for each stretch that is at most what the stretch has left, or
 * the short time every command gets ({@link COMMAND_FLOOR_PARTS}), at least
 * one millisecond (a limit of zero means none), and the time the command took
 * is spent. Everywhere else, a hook included, it is `limitMs` and nothing is
 * spent.
 */
export function spendingSynchronousCommand<T>(limitMs: number, fn: (allowedMs: number) => T): T {
  if (stretchMs === null || left === null) return fn(limitMs);
  const ofAllowance = left;
  const floor = Math.min(stretchMs / COMMAND_FLOOR_PARTS, commandReserveLeft);
  const from = performance.now();
  try {
    return fn(Math.max(1, Math.min(limitMs, Math.floor(Math.max(ofAllowance, floor)))));
  } finally {
    const took = performance.now() - from;
    spendLockWait(took);
    commandReserveLeft = Math.max(0, commandReserveLeft - Math.max(0, took - ofAllowance));
  }
}

/**
 * Run `fn`, which waits synchronously for a program that packs a recovery
 * point, as {@link spendingSynchronousCommand} does, on the allowance those
 * programs share. The lock waits of the operation behind the recovery point
 * keep theirs whole.
 */
export function spendingArchiveCommand<T>(limitMs: number, fn: (allowedMs: number) => T): T {
  if (stretchMs === null) return fn(limitMs);
  const from = performance.now();
  try {
    return fn(Math.max(1, Math.min(limitMs, Math.floor(archiveLeft))));
  } finally {
    archiveLeft = Math.max(0, archiveLeft - (performance.now() - from));
    askRefill();
  }
}

/**
 * The time limit for a wait this module cannot time, such as the busy wait
 * inside SQLite: `limitMs`, or the allowance of one stretch where that is
 * shorter.
 */
export function synchronousWaitLimitMs(limitMs: number): number {
  return stretchMs === null ? limitMs : Math.min(limitMs, stretchMs);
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
  return stretchMs === null
    ? `this process's lock waits share ${armedMs} ms in all, and that budget is spent`
    : `this process serves several sessions and waits at most ${armedMs} ms at a time`;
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
