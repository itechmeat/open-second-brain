/**
 * Device-local advisory lock for the brain store (design D2).
 *
 * Every lock the store takes lives in the device-local state directory,
 * never inside the synced store: a lock file that a sync tool copies to
 * another machine would either block that machine or be deleted under the
 * holder. The lock is held only for the short critical section it guards
 * (one shard append, one clock tick).
 *
 * Built on `proper-lockfile`'s directory lock, the same primitive the log
 * appender and the device-id generator use, because it recovers from a
 * crashed holder: a lock directory older than {@link STORE_LOCK_STALE_MS}
 * is taken over. The synchronous lock never refreshes its age while held,
 * so the window has to outlast any critical section a live holder can be
 * stuck in: one append and its fsync are milliseconds long, but a paused
 * VM, an antivirus scan or a stalled disk can hold one for many seconds,
 * and taking such a lock over would let two writers interleave in one
 * shard. Sixty seconds, the window the vault writer lock uses
 * (`brain/sync-lockfile.ts`). The directory form works the same on
 * Windows, where it needs no handle kept open.
 *
 * The wait is bounded by the shared lock budget
 * (`OPEN_SECOND_BRAIN_LOCK_WAIT_MS`, five seconds by default) and is a
 * blocking sleep, like every other synchronous lock in this tree. The
 * synchronous store work of a long background operation (a dream pass's
 * apply step, its session's take and answer calls) waits up to two
 * minutes instead ({@link withBackgroundLockWait}); the synchronous store
 * work of a hook the host stops after a few seconds waits less
 * ({@link withLockWaitCap}), and all the waits of a hook run draw on one
 * shared allowance (`../lock-wait-allowance.ts`), the publication of the
 * holder record below included. A holder records
 * itself beside the lock ({@link LOCK_HOLDER_SUFFIX}), so a waiter that
 * gives up names it.
 *
 * On Windows a released lock directory lingers in a "delete pending" state
 * until the last handle closes, and a `mkdir` of that name meanwhile fails
 * with `EPERM` instead of `EEXIST`. The attempt ({@link lockDirSync},
 * `fs-lock.ts`) counts that as a held lock, so a writer that loses a race
 * to a releasing holder waits its turn within the same budget, however
 * often it loses; a directory that refuses new entries fails at once.
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { resolveLockWaitBudgetMs } from "../brain/sync-lockfile.ts";
import { renameWithRetry, sleepSync } from "../fs-atomic.ts";
import { lockDirSync, lockDirSyncOwned } from "../fs-lock.ts";
import { ensureFolderForOwner, landingPath } from "../fs/index.ts";
import {
  allowedLockWaitMs,
  lockWaitAllowanceLeft,
  lockWaitAllowanceNote,
  spendLockWait,
} from "../lock-wait-allowance.ts";
import { LockBusyError } from "../store-engine/index.ts";
import { storesStateDir } from "./store-paths.ts";

/** The store engine's error class, re-exported by name so both interfaces share one constructor. */
export { LockBusyError };

/** Age after which a lock directory counts as abandoned by a crashed holder. */
export const STORE_LOCK_STALE_MS = 60_000;

/**
 * Age past which a temporary file of an atomic write of a locked file
 * counts as abandoned ({@link sweepAbandonedTemps}): ten times the lock's
 * own stale window, while a write takes milliseconds. Age alone decides,
 * never the writer's pid: a pid says nothing about a writer of another
 * machine that shares this folder.
 */
const ABANDONED_WRITE_TEMP_MS = 10 * STORE_LOCK_STALE_MS;

/** Upper bound of one sleep between attempts. */
const RETRY_SLEEP_MAX_MS = 20;

/** How long a wait keeps the shortening sleeps that favour the oldest waiter. */
const FAIR_WAIT_MS = 1_000;

/** The longest sleep of a waiter's first attempt. */
const FAIR_SLEEP_MAX_MS = 8;

/**
 * The longest wait of a store lock inside a long background operation (a
 * dream pass, its session's server): two minutes. The five-second default
 * fits a hook or a tool call of a live session, which a person waits on;
 * a pass has minutes of budget, and failing it because a busy device
 * clock stayed held for a few seconds throws its last writes away. Two
 * minutes is still a bound: a lock held that long is stuck, and the
 * refusal names its holder.
 */
export const BACKGROUND_LOCK_WAIT_MS = 120_000;

/** How the store locks of a background operation's synchronous work wait. */
export interface BackgroundLockWait {
  /** Longest total wait of one lock (default {@link BACKGROUND_LOCK_WAIT_MS}). */
  readonly budgetMs?: number;
  /** Clock of the wait (default `Date.now`). */
  readonly now?: () => number;
  /** The sleep between attempts (default a blocking sleep). */
  readonly sleep?: (ms: number) => void;
}

/** The wait of the synchronous call {@link withBackgroundLockWait} runs now, if any. */
let background: BackgroundLockWait | null = null;

/**
 * Run the synchronous `fn` with every store lock it takes without its own
 * budget waiting as a long background operation does: at least
 * {@link BACKGROUND_LOCK_WAIT_MS} (a longer `OPEN_SECOND_BRAIN_LOCK_WAIT_MS`
 * still wins), retrying a busy lock with jittered sleeps the whole time.
 *
 * The wait is set for the synchronous run of `fn` only and restored before
 * this returns. `fn` cannot yield (a promise it returned is refused), so
 * nothing else in the process runs while the wait is set: a timer, a
 * stdin handler or another request of the same process takes its locks
 * with its own bound, never this one. A lock that passes its own budget
 * (the dream pass lock's mutex, the topic plan lock) keeps it too.
 */
export function withBackgroundLockWait<T>(fn: () => T, wait: BackgroundLockWait = {}): T {
  const previous = background;
  background = wait;
  let out: T;
  try {
    out = fn();
  } finally {
    background = previous;
  }
  if (typeof (out as { then?: unknown } | null)?.then === "function") {
    // The refused work still runs; its failure must not surface later as
    // an unhandled rejection that ends the process.
    (out as PromiseLike<unknown>).then(undefined, () => {});
    throw new TypeError("withBackgroundLockWait runs synchronous work only");
  }
  return out;
}

/** The longest wait the synchronous call {@link withLockWaitCap} runs now allows, if any. */
let cap: number | null = null;

/**
 * Run the synchronous `fn` with every store lock it takes without its own
 * budget waiting at most `capMs` (a shorter `OPEN_SECOND_BRAIN_LOCK_WAIT_MS`
 * still wins): for a hook the host stops after a few seconds, which must
 * give up on a busy lock rather than delay the host. Set for the
 * synchronous run of `fn` only, as {@link withBackgroundLockWait} is; the
 * shorter of two nested caps holds.
 */
export function withLockWaitCap<T>(fn: () => T, capMs: number): T {
  const previous = cap;
  cap = previous === null ? capMs : Math.min(previous, capMs);
  let out: T;
  try {
    out = fn();
  } finally {
    cap = previous;
  }
  if (typeof (out as { then?: unknown } | null)?.then === "function") {
    (out as PromiseLike<unknown>).then(undefined, () => {});
    throw new TypeError("withLockWaitCap runs synchronous work only");
  }
  return out;
}

/** The wait budget of a store lock taken without its own budget. */
export function storeLockWaitMs(): number {
  const configured = resolveLockWaitBudgetMs();
  const wait =
    background === null
      ? configured
      : Math.max(configured, background.budgetMs ?? BACKGROUND_LOCK_WAIT_MS);
  return cap === null ? wait : Math.min(wait, cap);
}

/** Whether `err` is a store lock that stayed busy past its wait. */
export function isLockBusy(err: unknown): err is LockBusyError {
  return err instanceof LockBusyError;
}

/**
 * Whether `err`, or an error it was made from (its `cause`, as a store
 * write wraps the lock's refusal), is a lock that stayed busy past its
 * wait (`ELOCKED`): a store lock, a vault file lock or a process lock. For
 * a caller that skips that one write and goes on.
 */
export function refusedByBusyLock(err: unknown): boolean {
  let at: unknown = err;
  for (let depth = 0; depth < 8 && at !== null && typeof at === "object"; depth++) {
    if ((at as NodeJS.ErrnoException).code === "ELOCKED") return true;
    at = (at as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Suffix of the record a holder writes beside its lock directory: who
 * holds the lock and since when, read by a waiter that gives up. Beside
 * the directory, not inside it, so the library's removal of an abandoned
 * lock (an `rmdir`) still works.
 */
export const LOCK_HOLDER_SUFFIX = ".lock-holder";

interface DirLockHolder {
  readonly pid: number;
  readonly command: string;
  readonly at: number;
  /** Inode of the lock directory this record belongs to. */
  readonly lock: number;
}

/** A caller's one deadline, as the holder record spends it: the time and its clock. */
interface HolderDeadline {
  readonly at: number;
  readonly now: () => number;
}

function holderPath(lockTarget: string): string {
  return `${resolve(lockTarget)}${LOCK_HOLDER_SUFFIX}`;
}

function lockDirPath(lockTarget: string): string {
  return `${resolve(lockTarget)}.lock`;
}

function processCommand(): string {
  const script = process.argv[1];
  const name = script !== undefined && script !== "" ? basename(script) : basename(process.argv0);
  const verb = process.argv.slice(2, 4).filter((a) => !a.startsWith("-"));
  return [name, ...verb].join(" ").slice(0, 120);
}

/**
 * Write this process as the holder of `lockTarget`, just taken: through a
 * temporary file and a rename, so a waiter never reads half a record, and
 * tied to the inode of the lock directory, so a record left by an earlier
 * holder (a killed process, a binary that writes none) is never taken for
 * the current one's. The rename replaces the record of a dead holder whose
 * lock was taken over; when the new record cannot be written, the old one
 * is removed instead. Informational: never fails the lock. With `bound`
 * (a caller's one deadline, {@link DirLockOptions.deadline}) nothing is
 * written once it has passed, a temporary file whose write ran past it is
 * removed instead of renamed, and the rename is retried only until it,
 * never for the rename's own two seconds on Windows. Returns the text
 * written, for {@link forgetHolder}, or `null` when none was. With
 * `sweepWriteTemps` the sweep after the record also removes the abandoned
 * temporary files of the locked file's atomic writes.
 */
function recordHolder(
  lockTarget: string,
  bound?: HolderDeadline,
  sweepWriteTemps = false,
): string | null {
  const path = holderPath(lockTarget);
  // A caller whose deadline has passed spends nothing more on a record
  // that only explains a refusal.
  if (bound !== undefined && bound.now() >= bound.at) {
    unlinkQuietly(path);
    return null;
  }
  try {
    const holder: DirLockHolder = {
      pid: process.pid,
      command: processCommand(),
      at: Date.now(),
      lock: statSync(lockDirPath(lockTarget)).ino,
    };
    const text = `${JSON.stringify(holder)}\n`;
    const tmp = `${path}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
    writeFileSync(tmp, text, { mode: 0o600, flag: "wx" });
    // A write slow enough to pass the deadline ends the record here: its
    // rename is not started, and the lock stays held all the same.
    if (bound !== undefined && bound.now() >= bound.at) {
      unlinkQuietly(tmp);
      unlinkQuietly(path);
      return null;
    }
    try {
      renameWithRetry(
        tmp,
        path,
        bound === undefined
          ? {}
          : { now: bound.now, budgetMs: Math.max(0, bound.at - bound.now()) },
      );
    } catch (err) {
      unlinkQuietly(tmp);
      throw err;
    }
    if (bound === undefined || bound.now() < bound.at) {
      sweepAbandonedTemps(lockTarget, sweepWriteTemps, bound);
    }
    return text;
  } catch {
    // The record only explains a refusal: one that cannot be written is
    // dropped, so no earlier holder's stays to be read as this one's.
    unlinkQuietly(path);
    return null;
  }
}

/** Locks whose left-over temporary files this process has swept. */
const sweptTemps = new Set<string>();

/** Whether `name` is an atomic write's temporary file of `file` (`.<file>.<pid>.<ms>.<hex>.tmp`, `fs-atomic.ts`, `clock-store.ts`). */
function isWriteTempOf(name: string, file: string): boolean {
  const prefix = `.${file}.`;
  if (!name.startsWith(prefix) || !name.endsWith(".tmp")) return false;
  return /^\d+\.\d+\.[0-9a-f]*$/.test(name.slice(prefix.length, -".tmp".length));
}

/**
 * Remove what killed holders of `lockTarget` left beside it, once per
 * process and lock, while holding the lock, in the one directory read the
 * holder record has always made (a lock with nothing to sweep costs no
 * more than before). Never throws.
 *
 *  - A temporary holder record of a holder that died between writing it
 *    and renaming it: older than the takeover age, its process gone.
 *  - With `writeTemps` (a device-local store lock, {@link withLocalLock},
 *    whose target is the file the lock guards, the device clock among
 *    them): a temporary file of an atomic write of that file older than
 *    {@link ABANDONED_WRITE_TEMP_MS}. Every such write runs under this
 *    lock, and a writer that held it that long ago has lost it to the age
 *    rule long since; a young file is never removed, whoever wrote it.
 *
 * With `bound` (the publication's deadline) the sweep stops between two
 * entries once it has passed.
 */
function sweepAbandonedTemps(
  lockTarget: string,
  writeTemps: boolean,
  bound?: HolderDeadline,
): void {
  const path = holderPath(lockTarget);
  if (sweptTemps.has(path)) return;
  sweptTemps.add(path);
  const dir = dirname(path);
  const prefix = `${basename(path)}.`;
  const file = basename(resolve(lockTarget));
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    // The publication's deadline ends the sweep between two entries; the
    // rest waits for the first take of the lock in another process.
    if (bound !== undefined && bound.now() >= bound.at) return;
    const entry = join(dir, name);
    if (name.startsWith(prefix) && name.endsWith(".tmp")) {
      const pid = Number(name.slice(prefix.length).split(".", 1)[0]);
      if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid || pidRuns(pid)) continue;
      if (olderThan(entry, STORE_LOCK_STALE_MS)) unlinkQuietly(entry);
      continue;
    }
    if (writeTemps && isWriteTempOf(name, file) && olderThan(entry, ABANDONED_WRITE_TEMP_MS)) {
      unlinkQuietly(entry);
    }
  }
}

/** Whether `path` was last modified at least `ms` ago (false when it cannot be read). */
function olderThan(path: string, ms: number): boolean {
  try {
    return Date.now() - statSync(path).mtimeMs >= ms;
  } catch {
    return false;
  }
}

function unlinkQuietly(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // gone already, or refused for a moment on Windows
  }
}

/**
 * Remove this holder's record on release, and only its own: a holder
 * slow enough to have its lock taken over (older than
 * {@link STORE_LOCK_STALE_MS}) finds the new holder's record there, which
 * names another process, time or lock directory inode, and leaves it.
 */
function forgetHolder(lockTarget: string, written: string | null): void {
  if (written === null) return;
  const path = holderPath(lockTarget);
  try {
    if (readFileSync(path, "utf8") !== written) return;
  } catch {
    return;
  }
  unlinkQuietly(path);
}

/** Whether process `pid` still runs (a process this user may not signal still runs). */
export function pidRuns(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Who holds `lockTarget`, as its holder recorded it, or `null` when no
 * record belongs to the lock now held (none written, one being written,
 * or one left by an earlier holder of another lock directory). When its
 * process no longer runs, the description adds the age at which the lock
 * is taken over; the takeover itself goes by that age alone
 * ({@link STORE_LOCK_STALE_MS}), whether or not the holder runs.
 */
export function describeLockHolder(lockTarget: string, now: number = Date.now()): string | null {
  let holder: DirLockHolder;
  try {
    const parsed = JSON.parse(
      readFileSync(holderPath(lockTarget), "utf8"),
    ) as Partial<DirLockHolder>;
    if (
      typeof parsed.pid !== "number" ||
      typeof parsed.at !== "number" ||
      typeof parsed.lock !== "number"
    ) {
      return null;
    }
    holder = {
      pid: parsed.pid,
      command: String(parsed.command ?? ""),
      at: parsed.at,
      lock: parsed.lock,
    };
    if (statSync(lockDirPath(lockTarget)).ino !== holder.lock) return null;
  } catch {
    return null;
  }
  const since = new Date(holder.at).toISOString();
  const held = Math.max(0, Math.round((now - holder.at) / 1000));
  const who = `process ${holder.pid}${holder.command !== "" ? ` (${holder.command})` : ""}`;
  return pidRuns(holder.pid)
    ? `held by ${who} since ${since} (${held} s)`
    : `held by ${who} since ${since}, which no longer runs; the lock is taken over once it is ` +
        `${STORE_LOCK_STALE_MS / 1000} s old`;
}

/**
 * Whether a failed acquire means another holder has the lock: the
 * `ELOCKED` every attempt here reports for a held lock, Windows'
 * delete-pending answer included ({@link lockDirSync}).
 */
export function isLockContention(err: unknown): boolean {
  return (err as NodeJS.ErrnoException | null)?.code === "ELOCKED";
}

/** How {@link acquireDirLock} waits and what its refusal says. */
export interface DirLockOptions {
  /** Age after which the lock directory counts as abandoned. */
  readonly staleMs: number;
  /** Longest total wait before giving up with `ELOCKED`. */
  readonly budgetMs: number;
  /** What the refusal calls the lock ("store lock", "log lock"). */
  readonly label: string;
  /** What the refusal tells the operator to do next. */
  readonly remedy: string;
  /** Clock of the wait (default: the background wait's, else `Date.now`). */
  readonly now?: () => number;
  /** The sleep between attempts (default: the background wait's, else a blocking sleep). */
  readonly sleep?: (ms: number) => void;
  /**
   * A time on the wait's clock that ends everything the lock spends of its
   * caller's time (a caller with one deadline for a whole short write, a
   * hook's): the wait stops at it whatever is left of `budgetMs`, and the
   * holder's record, informational, is not written once it has passed, is
   * not renamed into place when its write ran past it, and its rename is
   * retried only until it. Absent, the wait has `budgetMs` and the record
   * its rename's own retry.
   */
  readonly deadline?: number;
  /**
   * The target is the file the lock guards, written by atomic replaces
   * under it (a device-local store lock, {@link withLocalLock}): the first
   * take of the lock in a process also sweeps the temporary files of those
   * writes that killed writers left ({@link sweepAbandonedTemps}).
   */
  readonly sweepWriteTemps?: true;
  /**
   * The release removes the lock directory only while it is the one this
   * take made ({@link lockDirSyncOwned}); one that another holder made
   * after a takeover stays. Absent, the release removes the directory by
   * its name.
   */
  readonly ownedRelease?: true;
}

/**
 * Take the `proper-lockfile` directory lock of `lockTarget`
 * (`<lockTarget>.lock`), waiting with jittered, growing sleeps while it is
 * held, and return its release. Throws an `ELOCKED` error naming the
 * target when the lock stays held past the budget; a directory that
 * refuses new entries throws `LockDirectoryRefusedError` at once, and any
 * other failure is rethrown as it is.
 *
 * In a process with one shared lock wait allowance (a hook,
 * `../lock-wait-allowance.ts`) the wait never runs past what is left of
 * it, and the whole take spends from it: the wait, the retries of the
 * create inside it (their settle sleeps end where the wait's share of the
 * allowance ends), and the publication of the holder record, whose
 * rename (retried for up to two seconds on Windows) is bounded by what is
 * left after the wait; with nothing left the record is not written.
 */
export function acquireDirLock(lockTarget: string, options: DirLockOptions): () => void {
  const now = options.now ?? background?.now ?? Date.now;
  const sleep = options.sleep ?? background?.sleep ?? sleepSync;
  const started = now();
  const ownBudgetMs =
    options.deadline === undefined
      ? options.budgetMs
      : Math.min(options.budgetMs, options.deadline - started);
  const budgetMs = allowedLockWaitMs(ownBudgetMs);
  // With an allowance armed or a deadline of the caller's own, the settle
  // retries inside one attempt (a name Windows still deletes) end with
  // this wait too, on its clock: sleeps after it would block past the
  // hook's budget or the caller's deadline.
  const settle =
    lockWaitAllowanceLeft() === null && options.deadline === undefined
      ? undefined
      : { deadline: started + budgetMs, now, sleep };
  for (let attempt = 0; ; attempt++) {
    let release: () => void;
    try {
      const attemptOptions = {
        stale: options.staleMs,
        ...(settle === undefined ? {} : { settle }),
      };
      release =
        options.ownedRelease === true
          ? lockDirSyncOwned(lockTarget, attemptOptions).release
          : lockDirSync(lockTarget, attemptOptions);
    } catch (err) {
      if (!isLockContention(err)) {
        spendLockWait(now() - started);
        throw err;
      }
      const waited = now() - started;
      if (waited >= budgetMs) {
        spendLockWait(waited);
        const holder = describeLockHolder(lockTarget);
        const spent = lockWaitAllowanceNote(ownBudgetMs, budgetMs);
        throw new LockBusyError(
          `${options.label} busy: ${lockTarget}: ` +
            `${holder ?? "its holder is not recorded"}, still held after waiting ` +
            `${waited} ms${spent === null ? "" : ` (${spent})`}; ${options.remedy}`,
          lockTarget,
          holder,
          err,
        );
      }
      // Jittered sleep, so waiters do not wake in lockstep, that shortens
      // as the wait grows for the first second: a waiter that has waited
      // longer retries sooner than one that just arrived, so under a
      // stream of short holds (the device clock's ticks, a flush each) the
      // oldest waiter takes the lock instead of starving behind newcomers.
      // Past that the holder is slow, not busy, and the sleep grows again
      // so a long wait costs few attempts.
      const ceiling =
        waited < FAIR_WAIT_MS
          ? Math.max(1, FAIR_SLEEP_MAX_MS - attempt)
          : Math.min(RETRY_SLEEP_MAX_MS, 2 + attempt * 2);
      sleep(1 + Math.floor(Math.random() * ceiling));
      continue;
    }
    spendLockWait(now() - started);
    const written = publishHolder(lockTarget, options, now);
    return () => {
      forgetHolder(lockTarget, written);
      release();
    };
  }
}

/**
 * Write the holder record of a lock just taken ({@link recordHolder})
 * within the caller's one deadline and what is left of the process's
 * shared allowance, whichever ends first, and spend from the allowance
 * what the publication took. Without either it has its own retry.
 */
function publishHolder(
  lockTarget: string,
  options: DirLockOptions,
  now: () => number,
): string | null {
  const sweep = options.sweepWriteTemps === true;
  const left = lockWaitAllowanceLeft();
  if (left === null) {
    return recordHolder(
      lockTarget,
      options.deadline === undefined ? undefined : { at: options.deadline, now },
      sweep,
    );
  }
  // The allowance is real time: its bound runs on the monotonic clock,
  // with the deadline (on the wait's clock) turned into what is left of it.
  const from = monotonicNow();
  const room = options.deadline === undefined ? left : Math.min(left, options.deadline - now());
  try {
    return recordHolder(lockTarget, { at: from + room, now: monotonicNow }, sweep);
  } finally {
    spendLockWait(monotonicNow() - from);
  }
}

/** The monotonic clock the shared allowance is spent on. */
function monotonicNow(): number {
  return performance.now();
}

/**
 * Run `fn` while holding the device-local lock named by `lockTarget` (a
 * path inside the device-local state directory; the lock directory is
 * `<lockTarget>.lock`). Throws an `ELOCKED` error naming the target when
 * the lock stays held past the wait budget. `options` says how the lock is
 * given up ({@link DirLockOptions.ownedRelease}).
 */
export function withLocalLock<T>(
  lockTarget: string,
  fn: () => T,
  budgetMs?: number,
  options: Pick<DirLockOptions, "ownedRelease"> = {},
): T {
  ensureFolderForOwner(dirname(lockTarget));
  const release = acquireDirLock(lockTarget, {
    staleMs: STORE_LOCK_STALE_MS,
    budgetMs: budgetMs ?? storeLockWaitMs(),
    label: "store lock",
    remedy:
      "retry once the other writer finishes, or allow a longer wait with " +
      "OPEN_SECOND_BRAIN_LOCK_WAIT_MS=<milliseconds>",
    sweepWriteTemps: true,
    ...options,
  });
  let value: T;
  try {
    value = fn();
  } catch (err) {
    // The work's own error is the answer; a release that fails as well is
    // reported apart.
    releaseReporting(lockTarget, release);
    throw err;
  }
  // The work under the lock is done (a store append is written and
  // flushed by now): a lock directory that cannot be removed is reported
  // and left to the age rule, and the work stands.
  releaseReporting(lockTarget, release);
  return value;
}

/**
 * The lock target of the vault note at `path`, in this device's state
 * folder and never in the vault. Every name of the note gives one target:
 * links are resolved, and letter case and the composition of accents are
 * folded on every system, because a file system may ignore either. Two
 * notes whose names differ in nothing else then share a lock, which costs
 * a short wait and loses nothing. Case is folded to lower and then to
 * upper: some letters have two lower forms and only one upper form.
 */
export function noteLockTarget(path: string): string {
  const name = landingPath(path).toLowerCase().toUpperCase().normalize("NFC");
  const key = createHash("sha256").update(name).digest("hex").slice(0, 32);
  return join(dirname(storesStateDir()), "note-locks", key);
}

/** The note locks the synchronous call that runs now holds. */
const heldNotes = new Set<string>();

/**
 * Run the synchronous `fn`, the last comparison of the vault note at
 * `path` and the write over it, while holding the note's lock on this
 * device. A writer that takes no lock between the two (an editor, a
 * release before this lock) can still be written over.
 *
 * A write of the same note inside `fn` runs under the lock already held.
 * A lock that stays busy past the wait budget throws
 * {@link LockBusyError} and `fn` never runs, so nothing is written, and so
 * does a state folder where no lock can be made, by its own error. A lock
 * whose holder died is taken over at {@link STORE_LOCK_STALE_MS}. A holder
 * that was only stopped for that long goes on and finds its lock taken: it
 * leaves the folder and the record of the new holder, so nobody else gets in
 * beside that one. `fn` itself does not look at the lock again. The
 * messages can reach a caller on another machine, so they name neither the
 * holder nor the full path of the folder; `holder` and `cause` do. Hold one
 * note at a time: two writers that each wait for the note of the other
 * would both end refused.
 */
export function withNoteLock<T>(path: string, fn: () => T): T {
  const target = noteLockTarget(path);
  if (heldNotes.has(target)) return fn();
  let ran = false;
  try {
    return withLocalLock(
      target,
      () => {
        ran = true;
        heldNotes.add(target);
        try {
          return fn();
        } finally {
          heldNotes.delete(target);
        }
      },
      undefined,
      { ownedRelease: true },
    );
  } catch (err) {
    if (ran) throw err;
    if (!(err instanceof LockBusyError)) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      const message =
        `${basename(path)} was left as it is: its lock could not be made in the state folder ` +
        `of this machine (open-second-brain/note-locks, ${code ?? "unknown error"})`;
      throw Object.assign(new Error(message, { cause: err }), code === undefined ? {} : { code });
    }
    throw new LockBusyError(
      `${basename(path)} was left as it is: another writer on this machine holds it; ` +
        "try again shortly",
      target,
      err.holder,
      err,
    );
  }
}

/**
 * The locks this process has reported it could not release, each with the
 * kind of its report: a lock is reported once per kind, so a lock first
 * left to the age rule and later holding a file only a removal by hand
 * clears is told again. Keyed by the resolved path, so one lock is one
 * entry however its path was spelled; the oldest entry is forgotten past
 * {@link RELEASE_REPORTED_MAX}, so a long-lived process (an MCP server)
 * keeps a bounded set.
 */
const releaseReported = new Set<string>();

/** How many reported locks a process remembers. */
const RELEASE_REPORTED_MAX = 256;

/**
 * Release a lock whose work has ended; a release that fails (its
 * directory refused on Windows, or holding a file something else put
 * there) is written to stderr once per lock and kind of failure in a
 * process and leaves the lock to the age rule. A takeover removes the
 * directory the same way, so a lock that holds a file is named as one to
 * remove by hand. Never throws.
 */
function releaseReporting(lockTarget: string, release: () => void): void {
  try {
    release();
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? String(err);
    const byHand = code === "ENOTEMPTY";
    const key = `${resolve(lockTarget)}\0${byHand ? "hand" : "age"}`;
    if (releaseReported.has(key)) return;
    releaseReported.add(key);
    if (releaseReported.size > RELEASE_REPORTED_MAX) {
      const oldest = releaseReported.values().next().value;
      if (oldest !== undefined) releaseReported.delete(oldest);
    }
    const after = byHand
      ? "a file inside it keeps it from being taken over too, so writes under it are " +
        "refused until that directory is removed by hand"
      : `a later write may take it over once it is ${STORE_LOCK_STALE_MS / 1000} s old, ` +
        "if it can remove it then";
    try {
      process.stderr.write(
        `Open Second Brain: the store lock ${lockTarget}.lock could not be released after its ` +
          `work was done (${code}); the work stands, and ${after}.\n`,
      );
    } catch {
      // stderr closed: nothing left to tell
    }
  }
}
