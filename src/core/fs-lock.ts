/**
 * One answer to "is this failed lock create a held lock?", shared by every
 * lock Open Second Brain takes, and the `proper-lockfile` attempts built on
 * it.
 *
 * A lock is a name created exclusively: a directory (`mkdir`, the
 * `proper-lockfile` form and the search writer lease) or a file (an
 * exclusive `open`, `brain/sync-lockfile.ts` and the claim files). The
 * create fails with `EEXIST` while someone holds the name, and every lock
 * waits that out within its own budget.
 *
 * Windows adds a second answer. A name another process has just removed
 * stays "delete pending" until the last handle to it closes, and creating
 * that name meanwhile fails with `EPERM` (or `EACCES`) instead of `EEXIST`;
 * even an `lstat` of it is refused that way. Under the race the locks
 * exist for (several agent sessions appending at once) a writer that loses
 * by microseconds to a releasing holder gets that code, and by the time it
 * looks the name may already be gone. A directory that really refuses new
 * entries (an ACL, Controlled Folder Access, a read-only mount, POSIX
 * permission bits) answers the same codes. {@link isHeldLockCreateError}
 * tells them apart the same way on every platform:
 *
 * 1. something is at the name (it can be `lstat`ed): held;
 * 2. otherwise a uniquely named sibling is created and removed in the
 *    same directory. If that works the directory accepts entries and the
 *    refusal was a release going through: held, wait and retry. If the
 *    probe is refused as well the directory refuses writes:
 *    {@link LockDirectoryRefusedError}, at once, with the directory named.
 *
 * On POSIX a create in a directory that accepts entries never answers
 * `EPERM`/`EACCES`, so there the probe only turns a refusal into the
 * named error; the extra `mkdir` runs on that failure path alone. A
 * read-only mount (`EROFS`) is that refusal too, named at once without a
 * probe.
 *
 * A refusal whose name turns out to be free (case 2) is a release going
 * through, not a holder: {@link tryCreateLockName} creates the name again
 * at once and a few times over a few tens of milliseconds, whatever wait
 * the lock itself allows, and only a name that stays refused that long
 * counts as held. So a lock with no wait budget, or a claim made right
 * after removing a dead holder's claim, is not lost to a release that has
 * already finished.
 *
 * An aged lock directory is taken over by one waiter only. The library
 * takes one over in two steps, a look and a removal by name, so a waiter
 * stopped between them used to remove the fresh lock another taker had
 * made since, and both held the lock. The removal is made here instead
 * ({@link takeOverStaleLock}), through the file system layer every lock
 * hands the library ({@link lockFsFor}): the taker looks again, is
 * elected by a directory it creates exclusively beside the lock, named
 * after the stale directory's own identity, and removes only the
 * directory it saw.
 *
 * Two failures are neither contention nor something a wait can clear, and
 * both are surfaced at once with their path and cause: a lock name this
 * process may not REMOVE ({@link LockRemovalRefusedError} - the lock
 * library removes a stale lock directory itself, and POSIX can refuse that
 * removal), and a record that could not be WRITTEN into a name this process
 * had just created ({@link tryCreateLockFile}). A write that fails
 * is not a holder, so the file the create made is removed again and the
 * write's error is the answer.
 */

import * as fs from "node:fs";
import {
  type BigIntStats,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  rmdirSync,
  unlinkSync,
} from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { dirname, join, resolve } from "node:path";

import lockfile from "proper-lockfile";

import { sleepSync } from "./fs-atomic.ts";

/**
 * Prefix of the probe {@link isHeldLockCreateError} makes beside a lock
 * name. The probe's name is short and independent of the lock's, so a lock
 * name at the longest component length still has a probe that fits.
 */
export const LOCK_PROBE_PREFIX = ".o2b-lock-probe-";

/**
 * The sleeps between the creates {@link tryCreateLockName} makes while a
 * refused name is free (a release going through): at once, then twice more
 * a little later. About 40 ms in all, on that failure path alone.
 */
const RELEASE_SETTLE_DELAYS_MS: readonly number[] = [0, 10, 30];

/** The exclusive-create primitive used by a lock family. */
export type LockCreateKind = "directory" | "file";

/** A lock name whose directory refuses new entries: not contention, never retried. */
export class LockDirectoryRefusedError extends Error {
  readonly code: string;
  readonly path: string;

  constructor(lockPath: string, cause: NodeJS.ErrnoException) {
    const code = cause.code ?? "EPERM";
    const path = resolve(lockPath);
    const remedy =
      code === "EROFS"
        ? "it is on a read-only mount; keep this data on a writable mount"
        : "give this user write access to that directory";
    super(
      `cannot take the lock ${path}: its directory ${dirname(path)} refuses new ` +
        `entries (${code}); ${remedy}`,
      { cause },
    );
    this.name = "LockDirectoryRefusedError";
    this.code = code;
    this.path = path;
  }
}

/**
 * The probe {@link isHeldLockCreateError} made could not be removed: the
 * directory accepts entries but refuses this user their removal. Never
 * retried, since each attempt would leave one more probe behind.
 */
export class LockProbeCleanupError extends Error {
  readonly path: string;

  constructor(probe: string, cause: unknown) {
    super(`cannot remove lock probe ${probe}`, { cause });
    this.name = "LockProbeCleanupError";
    this.path = probe;
  }
}

/**
 * A stale lock name could not be removed, and nothing says a release is
 * going through: the removal was refused and the name is still there (a
 * POSIX sticky parent that holds another user's directory, a read-only
 * mount, an ACL).
 *
 * This is not contention. Nobody holds the name - it is the residue of a
 * holder that is gone - and waiting cannot clear it: the refusal is about
 * this user's right to remove the name, not about who has it. So it is
 * surfaced with its path and cause instead of being waited out and reported
 * as a lock that is busy.
 *
 * A removal refused while the name is ON ITS WAY OUT is not this error: a
 * name another process has just removed stays delete pending on Windows
 * until its last handle closes, and it refuses both the removal and any
 * look at it. That refusal says a release is going through, so the attempt
 * is made again over the settle window and, if it is still refused there,
 * waited out within the lock's own budget like any lock changing hands.
 */
export class LockRemovalRefusedError extends Error {
  readonly code: string;
  readonly path: string;

  constructor(lockPath: string, cause: NodeJS.ErrnoException) {
    const code = cause.code ?? "EPERM";
    const path = resolve(lockPath);
    super(
      `cannot remove the stale lock ${path}: the removal was refused (${code}); ` +
        "another user may own it, or this user may not remove it",
      { cause },
    );
    this.name = "LockRemovalRefusedError";
    this.code = code;
    this.path = path;
  }
}

/**
 * Whether `err` is a fault the lock code itself named about the lock's
 * directory or its removal ({@link LockDirectoryRefusedError},
 * {@link LockProbeCleanupError}, {@link LockRemovalRefusedError}): neither
 * contention nor a transient failure, so never waited out, retried or
 * reported as another holder.
 */
export function isNamedLockFault(err: unknown): boolean {
  return (
    err instanceof LockDirectoryRefusedError ||
    err instanceof LockProbeCleanupError ||
    err instanceof LockRemovalRefusedError
  );
}

function codeOf(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | null)?.code;
}

/** The codes a create gets from a name being deleted (Windows) or a refusing directory. */
function isRefusalCode(code: string | undefined): boolean {
  return code === "EPERM" || code === "EACCES";
}

/**
 * The syscalls that remove a lock name. A refusal that came from one of
 * them is a removal that failed, not a create that was refused, and the two
 * are answered differently: a refused create may be a lock changing hands,
 * a refused removal never is.
 */
const REMOVAL_SYSCALLS: ReadonlySet<string> = new Set(["rmdir", "unlink", "rm"]);

/**
 * Whether `err` came from removing the lock name rather than from creating
 * it: the lock library removes a stale lock directory itself, and that
 * removal can be refused (a POSIX sticky parent that holds another user's
 * directory answers `EPERM` for `rmdir`).
 */
function isRemovalRefusal(err: unknown): boolean {
  const syscall = (err as NodeJS.ErrnoException | null)?.syscall;
  return typeof syscall === "string" && REMOVAL_SYSCALLS.has(syscall);
}

/**
 * Whether a refused removal of `lockPath` says that a release is going
 * through: the name cannot be looked at (the Windows delete-pending
 * reading - a name another process has just removed stays in the directory
 * until its last handle closes, and refuses any look at it) or it is
 * already gone.
 *
 * A name that is still there says the opposite: the removal cannot be
 * done (a POSIX sticky parent holding another user's directory, a
 * read-only mount), and waiting does not change that. A look that fails
 * for an unexpected reason says nothing either way, so it is read as
 * "the removal cannot be done" and the refusal is surfaced.
 */
export function isRemovalRefusalTransient(lockPath: string): boolean {
  try {
    return !nameExists(lockPath);
  } catch {
    return false;
  }
}

/** Whether something is at `path`: it can be `lstat`ed. */
function nameExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (err) {
    const code = codeOf(err);
    if (code === "ENOENT" || isRefusalCode(code)) return false;
    throw Object.assign(new Error(`cannot inspect lock path ${path}`, { cause: err }), { path });
  }
}

/** Make and remove a probe with the same exclusive-create primitive as the lock. */
function directoryAcceptsEntries(lockPath: string, kind: LockCreateKind): boolean {
  const probe = join(dirname(lockPath), `${LOCK_PROBE_PREFIX}${randomBytes(6).toString("hex")}`);
  try {
    if (kind === "directory") {
      mkdirSync(probe);
    } else {
      const fd = openSync(probe, "wx", 0o600);
      try {
        closeSync(fd);
      } catch (err) {
        try {
          unlinkSync(probe);
        } catch (cleanupErr) {
          throw new LockProbeCleanupError(probe, cleanupErr);
        }
        throw Object.assign(new Error(`cannot close lock probe ${probe}`, { cause: err }), {
          path: probe,
        });
      }
    }
  } catch (err) {
    if (isRefusalCode(codeOf(err))) return false;
    // Any other answer (the directory itself vanished, a full disk) is not
    // the question this probe asks; the caller's error stands.
    throw err;
  }
  try {
    if (kind === "directory") rmdirSync(probe);
    else unlinkSync(probe);
  } catch (err) {
    throw new LockProbeCleanupError(probe, err);
  }
  return true;
}

/**
 * What a failed exclusive create of a lock name met: `held`, another holder
 * has the name (`EEXIST`, `ELOCKED` from `proper-lockfile`, or a refusal
 * while something is at the name); `releasing`, the create was refused but
 * the name is free and its directory accepts entries, a release going
 * through (Windows); `removal-refused`, the removal of a stale name was
 * refused while the name is still there, so the removal cannot be done.
 */
export type LockCreateAnswer = "held" | "releasing" | "removal-refused";

/**
 * Classify `err`, thrown by an exclusive create of the lock name `lockPath`
 * (or by the `stat` a lock library runs on it): a {@link LockCreateAnswer},
 * or null for every other error, which the caller rethrows as it is.
 * Throws {@link LockDirectoryRefusedError} when the refusal is the
 * directory's own (a read-only mount included), {@link LockProbeCleanupError}
 * when the probe cannot be removed, {@link LockRemovalRefusedError} when the
 * refusal came from removing the name (a stale lock this process may not
 * remove), and an error naming the path when the name cannot be inspected.
 */
export function classifyLockCreateError(
  err: unknown,
  lockPath: string,
  kind: LockCreateKind,
): LockCreateAnswer | null {
  const code = codeOf(err);
  if (code === "EEXIST" || code === "ELOCKED") return "held";
  // A removal that was refused is not a create that was refused: the lock
  // library removes a stale lock name itself, and that removal can be
  // refused. The two refusals are told apart by the name, the same way the
  // create path tells its own apart:
  //
  // - a name that cannot be looked at is on its way out (on Windows a name
  //   another process has just removed is delete pending, and it refuses
  //   any look at it): a release is going through, so the attempt is made
  //   again over the settle window, and a name that is still refused there
  //   is waited out within the lock's own budget;
  // - a name that is still there says the removal cannot be done (a POSIX
  //   sticky parent holding another user's directory, a read-only mount),
  //   and waiting cannot clear that: it is answered by its own error, with
  //   the path and the cause, and never as a held lock.
  if (isRemovalRefusal(err)) {
    return isRemovalRefusalTransient(lockPath) ? "releasing" : "removal-refused";
  }
  if (code === "EROFS") throw new LockDirectoryRefusedError(lockPath, err as NodeJS.ErrnoException);
  if (!isRefusalCode(code)) return null;
  if (nameExists(lockPath)) return "held";
  if (directoryAcceptsEntries(lockPath, kind)) return "releasing";
  throw new LockDirectoryRefusedError(lockPath, err as NodeJS.ErrnoException);
}

/**
 * Whether `err`, thrown by an exclusive create of the lock name `lockPath`
 * (or by the `stat` a lock library runs on it), means another holder has
 * the lock: `EEXIST`, or an `EPERM`/`EACCES` from a name being released
 * (Windows). Throws {@link LockDirectoryRefusedError} when the refusal is
 * the directory's own; false for every other error, which the caller
 * rethrows as it is.
 */
export function isHeldLockCreateError(
  err: unknown,
  lockPath: string,
  kind: LockCreateKind,
): boolean {
  const answer = classifyLockCreateError(err, lockPath, kind);
  // A removal that was refused is not a holder: nobody has the name.
  return answer === "held" || answer === "releasing";
}

/** The outcome of {@link tryCreateLockName}: the create's result, or the error of a held name. */
export type LockCreateOutcome<T> = { readonly created: T } | { readonly held: unknown };

/**
 * What bounds the settle sleeps of {@link tryCreateLockName}: a deadline on
 * a clock (a waiter's share of a process's lock wait allowance,
 * `lock-wait-allowance.ts`), and the sleep that moves that clock. Past the
 * deadline no settle sleep is taken, and a name still refused reads held.
 */
export interface LockSettleBound {
  /** The time on `now` past which no settle sleep is taken. */
  readonly deadline: number;
  readonly now: () => number;
  /** The sleep of the waiter's clock; `sleepSync` when absent. */
  readonly sleep?: (ms: number) => void;
}

/**
 * Create the lock name `lockPath` exclusively with `create`: its result, or
 * `held` with the create's error when another holder has the name. A
 * refusal of a free name (a release going through) is created again at
 * once, then after the short settle sleeps, and counts as held only while
 * it lasts past them. A refused removal of a stale name is created again
 * over the same settle window - that window is the test for whether the
 * removal clears - and is answered by {@link LockRemovalRefusedError} when
 * it does not. With a `bound` the settle sleeps end at its deadline, each
 * one no longer than what is left of it, and a name still refused then
 * reads held (a removal cut short is not proven refused). Throws what
 * {@link classifyLockCreateError} throws, and every error that is no lock
 * answer as it is.
 */
export function tryCreateLockName<T>(
  lockPath: string,
  kind: LockCreateKind,
  create: () => T,
  bound?: LockSettleBound,
): LockCreateOutcome<T> {
  // Whether a settle sleep was shorter than its delay: the window did not
  // run whole, so a removal still refused after it is not proven refused.
  let cutShort = false;
  for (let settle = 0; ; settle++) {
    try {
      return { created: create() };
    } catch (err) {
      const answer = classifyLockCreateError(err, lockPath, kind);
      if (answer === null) throw err;
      const delay = RELEASE_SETTLE_DELAYS_MS[settle];
      if (delay === undefined) {
        // The settle window is over: a removal that is still refused after
        // the whole window cannot be done, and that is its own error, not a
        // lock that is held.
        if (answer === "removal-refused" && !cutShort) {
          throw new LockRemovalRefusedError(lockPath, err as NodeJS.ErrnoException);
        }
        return { held: err };
      }
      if (answer === "held") return { held: err };
      if (delay > 0) {
        if (bound === undefined) sleepSync(delay);
        else {
          const left = bound.deadline - bound.now();
          if (left <= 0) return { held: err };
          if (left < delay) cutShort = true;
          (bound.sleep ?? sleepSync)(Math.min(delay, left));
        }
      }
    }
  }
}

/** {@link tryCreateLockName} for an asynchronous create. */
export async function tryCreateLockNameAsync<T>(
  lockPath: string,
  kind: LockCreateKind,
  create: () => Promise<T>,
): Promise<LockCreateOutcome<T>> {
  for (let settle = 0; ; settle++) {
    try {
      // Creates are sequential by nature: each follows the refusal before.
      // oxlint-disable-next-line no-await-in-loop
      return { created: await create() };
    } catch (err) {
      const answer = classifyLockCreateError(err, lockPath, kind);
      if (answer === null) throw err;
      const delay = RELEASE_SETTLE_DELAYS_MS[settle];
      if (delay === undefined) {
        // The settle window is over: a removal that is still refused cannot
        // be done, and that is its own error, not a lock that is held.
        if (answer === "removal-refused") {
          throw new LockRemovalRefusedError(lockPath, err as NodeJS.ErrnoException);
        }
        return { held: err };
      }
      if (answer === "held") return { held: err };
      // oxlint-disable-next-line no-await-in-loop
      if (delay > 0) await new Promise((done) => setTimeout(done, delay));
    }
  }
}

/**
 * The identity of the file a create made: device and inode as exact bigints,
 * or null when the platform reports no identity.
 */
function identityOfCreated(fd: number): { readonly dev: bigint; readonly ino: bigint } | null {
  try {
    const st = fstatSync(fd, { bigint: true });
    return { dev: st.dev, ino: st.ino };
  } catch {
    return null;
  }
}

/**
 * Remove the file a failed write left behind, but only while the name still
 * names the file this call created: a takeover between the create and the
 * failed write belongs to whoever took it over.
 */
function removeCreatedLockFile(
  lockPath: string,
  identity: { readonly dev: bigint; readonly ino: bigint } | null,
): void {
  try {
    if (identity !== null) {
      const st = lstatSync(lockPath, { bigint: true });
      if (st.dev !== identity.dev || st.ino !== identity.ino) return;
    }
    unlinkSync(lockPath);
  } catch {
    // already gone, or a name this call does not own: nothing to remove
  }
}

/**
 * Take the lock name `lockPath` as a FILE, and write what the caller holds
 * into it: an exclusive create, then the caller's write into the file the
 * create made. Its result, or `held` with the create's error when another
 * holder has the name.
 *
 * The create and the write are two steps on purpose. The create is what the
 * classifier reads (does the name hold a lock, or is a release going
 * through?), and a write that fails is not contention: the file is there,
 * so a refusal from the write would read as a held name, and the caller
 * would wait out a budget - and read an empty claim as a holder of unknown
 * identity - for a failure that waiting cannot clear. So a write that fails
 * removes the file this call created and is thrown as it is.
 *
 * The write is the caller's own, so the record a claim keeps stays visible
 * where the claim is taken.
 */
export function tryCreateLockFile(
  lockPath: string,
  write: (fd: number) => void,
): LockCreateOutcome<void> {
  const outcome = tryCreateLockName(lockPath, "file", () => openSync(lockPath, "wx"));
  if ("held" in outcome) return outcome;
  const fd = outcome.created;
  const identity = identityOfCreated(fd);
  let writeError: unknown;
  try {
    write(fd);
  } catch (err) {
    writeError = err;
  }
  try {
    closeSync(fd);
  } catch {
    // the file is closed either way; the write's answer is what matters
  }
  if (writeError !== undefined) {
    removeCreatedLockFile(lockPath, identity);
    throw writeError;
  }
  return { created: undefined };
}

/** The error a single lock attempt throws when the lock is held. */
function heldError(lockPath: string, cause: unknown): NodeJS.ErrnoException {
  const held: NodeJS.ErrnoException = new Error(`Lock file is already being held: ${lockPath}`, {
    cause,
  });
  held.code = "ELOCKED";
  held.path = lockPath;
  return held;
}

/** The options every `proper-lockfile` lock here passes. */
export interface DirLockAttemptOptions {
  /** Age after which the lock directory counts as abandoned. */
  readonly stale: number;
  /**
   * Called when the held lock is found compromised (its refresh failed, or
   * another process took it over), in place of `proper-lockfile`'s default,
   * which throws from a timer.
   */
  readonly onCompromised?: (error: Error) => void;
  /** What bounds the settle sleeps of the attempt ({@link LockSettleBound}); none when absent. */
  readonly settle?: LockSettleBound;
}

/**
 * What the lock library remembered about the file system it was handed,
 * it keeps on that object itself: the precision of a directory's
 * modification time, which it probes with one write per object. Every
 * lock is handed a layer of its own ({@link lockFsFor}), so what the
 * layer of a lock learned is carried to the next lock of the same folder
 * ({@link carryLockMemory}), and the probe stays one per folder: a folder
 * lies on one file system, and two file systems may keep times to the
 * millisecond and to the second.
 */
const lockMemory = new Map<string, object>();

/** How many folders {@link lockMemory} remembers before it forgets the oldest. */
const LOCK_MEMORY_FOLDERS = 256;

/** What the layers of locks in the folder of `lockPath` learned ({@link lockMemory}). */
function lockMemoryOf(lockPath: string): object {
  const folder = dirname(lockPath);
  let memory = lockMemory.get(folder);
  if (memory === undefined) {
    if (lockMemory.size >= LOCK_MEMORY_FOLDERS) {
      const oldest = lockMemory.keys().next();
      if (oldest.done !== true) lockMemory.delete(oldest.value);
    }
    memory = {};
    lockMemory.set(folder, memory);
  }
  return memory;
}

/**
 * Carry what the layer `from` remembered ({@link lockMemory}) over to the
 * layer `to`, where `to` holds nothing under that key yet. The library
 * keeps what it learned as a property that cannot be redefined, and two
 * locks of one folder taken at once both learn it: what `to` holds stays.
 * Never throws, so a lock the library made is never answered as a failure.
 */
function carryLockMemory(from: object, to: object): void {
  for (const key of Object.getOwnPropertySymbols(from)) {
    if (Object.getOwnPropertyDescriptor(to, key) !== undefined) continue;
    const remembered = Object.getOwnPropertyDescriptor(from, key);
    if (remembered === undefined) continue;
    try {
      Object.defineProperty(to, key, remembered);
    } catch {
      // Not carried: the next lock probes again.
    }
  }
}

/**
 * One attempt at the `proper-lockfile` directory lock of `target`
 * (`<target>.lock`): its release, or an `ELOCKED` error when another holder
 * has it, Windows' delete-pending answer included. A directory that refuses
 * new entries throws {@link LockDirectoryRefusedError}; any other failure
 * is rethrown as it is.
 */
export function lockDirSync(target: string, options: DirLockAttemptOptions): () => void {
  return attemptDirLockSync(
    target,
    options,
    lockFsFor(`${resolve(target)}.lock`, options.stale, false),
  );
}

/** {@link lockDirSync}, through the file system layer `lockFs` ({@link lockFsFor}). */
function attemptDirLockSync(
  target: string,
  options: DirLockAttemptOptions,
  lockFs: LockFs,
): () => void {
  const lockPath = `${resolve(target)}.lock`;
  const memory = lockMemoryOf(lockPath);
  carryLockMemory(memory, lockFs.fs);
  const outcome = tryCreateLockName(
    lockPath,
    "directory",
    () => {
      lockFs.beginAttempt();
      return lockfile.lockSync(target, {
        stale: options.stale,
        realpath: false,
        ...(options.onCompromised === undefined ? {} : { onCompromised: options.onCompromised }),
        fs: lockFs.fs,
      });
    },
    options.settle,
  );
  if ("created" in outcome) {
    carryLockMemory(lockFs.fs, memory);
    return outcome.created;
  }
  throw codeOf(outcome.held) === "ELOCKED" ? outcome.held : heldError(lockPath, outcome.held);
}

/**
 * Drop this process's hold on the directory lock of `target` (taken with
 * {@link lockDirSync}) without removing the lock directory: for a holder
 * whose lock was taken over as stale, since the directory at the lock's
 * path is then its new holder's (the library's release removes whatever
 * directory is there). The library forgets the lock and stops refreshing
 * it; the removal it then attempts names a path that does not exist.
 * Nothing happens when this process does not hold the lock.
 */
export function abandonDirLockSync(target: string): void {
  try {
    lockfile.unlockSync(target, {
      realpath: false,
      lockfilePath: `${resolve(target)}.lock.abandoned-${process.pid}-${randomBytes(6).toString("hex")}`,
    });
  } catch {
    // Not held by this process: nothing to forget.
  }
}

/** How {@link lockDir} waits between attempts. */
export interface DirLockWaitOptions extends DirLockAttemptOptions {
  /** Attempts after the first one. */
  readonly retries: number;
  /** First sleep between attempts, in milliseconds. */
  readonly minTimeoutMs: number;
  /** Longest sleep between attempts, in milliseconds. */
  readonly maxTimeoutMs: number;
  /** Growth of the sleep from one attempt to the next. */
  readonly factor?: number;
  /**
   * Additional acquisition failures to retry, a failed look at a refused
   * name included; named faults of the directory ({@link isNamedLockFault})
   * stay immediate.
   */
  readonly retryOnError?: (error: unknown) => boolean;
}

/**
 * The asynchronous `proper-lockfile` directory lock of `target`, retried
 * while it is held (Windows' delete-pending answer included) as the options
 * say, then refused with `ELOCKED`. The release is asynchronous, and the
 * lock keeps its mtime fresh while held, as `proper-lockfile` does. A
 * directory that refuses new entries fails at the first attempt.
 */
export async function lockDir(
  target: string,
  options: DirLockWaitOptions,
): Promise<() => Promise<void>> {
  return waitForDirLock(
    target,
    options,
    lockFsFor(`${resolve(target)}.lock`, options.stale, false),
  );
}

/** {@link lockDir} for an owned lock too ({@link lockDirOwned}). */
async function waitForDirLock(
  target: string,
  options: DirLockWaitOptions,
  lockFs: LockFs,
): Promise<() => Promise<void>> {
  const lockPath = `${resolve(target)}.lock`;
  const memory = lockMemoryOf(lockPath);
  carryLockMemory(memory, lockFs.fs);
  let delay = options.minTimeoutMs;
  for (let attempt = 0; ; attempt++) {
    let outcome: LockCreateOutcome<() => Promise<void>>;
    try {
      // Attempts are sequential by nature: each waits for the one before.
      // oxlint-disable-next-line no-await-in-loop
      outcome = await tryCreateLockNameAsync(lockPath, "directory", () => {
        lockFs.beginAttempt();
        return lockfile.lock(target, {
          stale: options.stale,
          realpath: false,
          retries: 0,
          ...(options.onCompromised === undefined ? {} : { onCompromised: options.onCompromised }),
          fs: lockFs.fs,
        });
      });
    } catch (err) {
      // Neither held nor releasing: the create failed, or the look at
      // the refused name did. Opted-in callers retry such a failure
      // within the same budget; a named fault of the directory never.
      if (isNamedLockFault(err) || !options.retryOnError?.(err) || attempt >= options.retries) {
        throw err;
      }
      // oxlint-disable-next-line no-await-in-loop
      await new Promise((done) => setTimeout(done, delay));
      delay = Math.min(options.maxTimeoutMs, delay * (options.factor ?? 1));
      continue;
    }
    if ("created" in outcome) {
      carryLockMemory(lockFs.fs, memory);
      return outcome.created;
    }
    if (attempt >= options.retries) {
      throw codeOf(outcome.held) === "ELOCKED" ? outcome.held : heldError(lockPath, outcome.held);
    }
    // oxlint-disable-next-line no-await-in-loop
    await new Promise((done) => setTimeout(done, delay));
    delay = Math.min(options.maxTimeoutMs, delay * (options.factor ?? 1));
  }
}

/**
 * The identity of a lock directory: device, inode and birth time as exact
 * values, or null when the platform reports no inode.
 */
interface LockDirIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly birth: bigint;
}

/** The identity of the directory at `path`; throws when nothing is there. */
function lockDirIdentity(path: string): LockDirIdentity | null {
  const st = lstatSync(path, { bigint: true });
  return st.ino === 0n ? null : { dev: st.dev, ino: st.ino, birth: st.birthtimeNs };
}

/** Whether two looks are of one directory; true where no identity is reported to tell them apart. */
function sameLockDir(seen: LockDirIdentity | null, now: LockDirIdentity | null): boolean {
  // Without an identity the directory cannot be told apart.
  if (seen === null || now === null) return true;
  return seen.dev === now.dev && seen.ino === now.ino && seen.birth === now.birth;
}

/**
 * Prefix of the directory beside a stale lock directory that elects the
 * one taker of it ({@link takeOverStaleLock}): in the lock's folder, this
 * prefix and a hash of the stale directory's identity. The name says
 * nothing of the path a waiter reached the lock by, so waiters that name
 * one folder by two paths (a link to it, a folder linked above it) claim
 * one takeover. Its name is as long as this whatever the lock is called,
 * so it fits beside a lock whose own name fills the limit.
 */
const LOCK_TAKEOVER_CLAIM_PREFIX = ".o2b-lock-take-";

/**
 * The least stale window `proper-lockfile` judges a lock by: it raises a
 * shorter one to this, and the takeover checks judge by the same window.
 */
const LIBRARY_LEAST_STALE_MS = 2_000;

/** The stale window `proper-lockfile` judges by when given `stale`. */
function libraryStaleMs(stale: number): number {
  return Math.max(stale || 0, LIBRARY_LEAST_STALE_MS);
}

/**
 * Whether a directory last modified at `mtimeNs` is younger than
 * `staleMs`, compared in milliseconds as the library compares (a window
 * of a fractional millisecond count included).
 */
function youngerThan(mtimeNs: bigint, staleMs: number): boolean {
  return Number(mtimeNs / 1_000_000n) >= Date.now() - staleMs;
}

/** The first twelve hex digits of the SHA-256 of `text`. */
function shortHash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 12);
}

/** A look at a lock directory, or null once nothing is there. */
interface LockDirLook {
  /**
   * What names the claim of the directory: its device, inode, birth time
   * and last modification, hashed into a short name (two directories at
   * one name never share all four).
   */
  readonly stamp: string;
  /** When it was last modified, in nanoseconds: the age a lock is judged stale by. */
  readonly mtimeNs: bigint;
}

/** Look at the lock directory at `lockPath`. Throws for every failure but its absence. */
function lookAtLockDir(lockPath: string): LockDirLook | null {
  let st: BigIntStats;
  try {
    st = lstatSync(lockPath, { bigint: true });
  } catch (err) {
    if (codeOf(err) === "ENOENT") return null;
    throw err;
  }
  return {
    stamp: shortHash(`${st.dev}:${st.ino}:${st.birthtimeNs}:${st.mtimeNs}`),
    mtimeNs: st.mtimeNs,
  };
}

/**
 * The stamp of the directory at `path` ({@link LockDirLook.stamp}), or
 * null when nothing is there or it cannot be looked at. Two looks of one
 * stamp are of one directory that nothing modified in between: unlike the
 * identity alone, it tells a directory from a later one the file system
 * gave the same inode where it reports no birth time, and a lock its
 * holder refreshed from the stale one it was.
 */
function stampNow(path: string): string | null {
  try {
    return lookAtLockDir(path)?.stamp ?? null;
  } catch {
    return null;
  }
}

/**
 * Make this caller the one taker of the stale lock directory the claim
 * `claim` is named after, if no other is: the claim is a directory beside
 * the lock, created exclusively, so of two waiters that found the same
 * stale directory one creates it and the other finds it there. A claim
 * found there is another taker's: one at work while it is younger than
 * `staleMs` (a takeover takes a few calls), and one whose taker was
 * killed at work once it is as old as that, which is taken over the way a
 * stale lock is, by removing it and creating it again. The claim's
 * stamp once the caller holds it, null when another taker does.
 */
function claimTakeover(claim: string, staleMs: number): string | null {
  let won = false;
  const make = (): void => {
    try {
      mkdirSync(claim);
      won = true;
    } catch (err) {
      if (codeOf(err) !== "EEXIST") throw err;
    }
  };
  make();
  if (!won) {
    try {
      const seen = lookAtLockDir(claim);
      if (seen === null) return null;
      if (youngerThan(seen.mtimeNs, staleMs)) return null;
      // Removed only while it is still the claim that was judged dead:
      // another taker may have taken it over since that look.
      if (stampNow(claim) === seen.stamp) {
        try {
          rmdirSync(claim);
        } catch (err) {
          if (codeOf(err) !== "ENOENT") throw err;
        }
        make();
      }
    } catch (err) {
      // Gone: its taker is done, and the lock is whoever's create made it.
      if (codeOf(err) === "ENOENT") return null;
      throw err;
    }
  }
  return won ? stampNow(claim) : null;
}

/**
 * Remove the lock directory at `lockPath` that the lock library judged
 * stale, for the one waiter the file system elects.
 *
 * The library's look may be long behind the caller: a waiter stopped
 * between that look and this removal finds, since, the fresh lock another
 * taker made, and removing that made two holders. So the taker looks
 * again, and goes on only while the directory at the name is stale; it
 * claims the takeover of the directory it saw, by a directory created
 * exclusively beside the lock and named after that directory's identity
 * ({@link claimTakeover}), so of the waiters that found the same stale
 * directory one alone removes it; and it removes it, and drops its claim,
 * only while each is still the one it saw, unmodified ({@link stampNow}).
 *
 * What stays open: the directory is still removed by its name. A holder
 * whose lock went stale may release it between the taker's last look and
 * its removal while a newcomer takes the lock in the same instant; that
 * newcomer's directory is then the one removed. It takes a release, a
 * create and a taker within two calls of each other, and no call of
 * Node's file system removes a directory by what it is rather than by its
 * name. For the same reason a taker stopped after its last look for
 * longer than the stale window, long enough for its claim to be taken
 * over, may remove the lock the next taker made, or that taker's claim:
 * like a holder stopped that long, which loses its lock to the age rule,
 * a taker is trusted to finish within the window.
 *
 * A taker killed at work leaves its claim beside the lock. With the stale
 * directory still there, the lock waits until the claim is as old as the
 * stale window and the next taker takes the claim over with the lock;
 * without it, the claim stays as an empty directory nothing reads again,
 * since no directory has that identity twice. Nothing is ever put inside
 * a lock directory, so no state is left that the lock library or an
 * earlier release cannot handle.
 *
 * The removal's own failure (a refusal, a directory that is not empty) is
 * the answer, as the library's removal made it.
 */
function takeOverStaleLock(lockPath: string, staleMs: number): void {
  const stale = lookAtLockDir(lockPath);
  if (stale === null || youngerThan(stale.mtimeNs, staleMs)) return;
  // Named after the directory alone: two paths to one lock elect one taker.
  const claim = join(dirname(lockPath), `${LOCK_TAKEOVER_CLAIM_PREFIX}${stale.stamp}`);
  const mine = claimTakeover(claim, staleMs);
  if (mine === null) return;
  try {
    // Still the directory the claim names, unmodified: its holder may have
    // released or refreshed it meanwhile, or another taker made a new one
    // the file system gave the same inode. A look that fails for another
    // reason is the answer.
    const now = lookAtLockDir(lockPath);
    if (now !== null && now.stamp === stale.stamp) {
      try {
        rmdirSync(lockPath);
      } catch (err) {
        // Released or taken over since the look: nothing is left to remove.
        if (codeOf(err) !== "ENOENT") throw err;
      }
    }
  } finally {
    // Only its own claim is dropped: a taker stopped for long finds that another took it over since.
    if (mine === stampNow(claim)) {
      try {
        rmdirSync(claim);
      } catch {
        // A claim that cannot be removed is left, and taken over once it is as old as the age rule.
      }
    }
  }
}

/**
 * The file system a lock hands to `proper-lockfile`, and what it saw.
 *
 * The library creates the lock directory through `mkdir`, and removes it
 * through `rmdir` on release and `rmdirSync` in its clean-up at the
 * process's exit, each by path. So the directory's identity is read right
 * after the library made it, and a removal before the lock is made (a
 * stale lock the library clears to take it over) is the takeover of
 * {@link takeOverStaleLock} instead of the library's own. An owned lock
 * (`ownsRelease`: the launcher and the lock of a note) also looks before every later removal
 * of its directory whether the one at the path is still that one: when
 * another holder took the lock over, its directory is left in place and
 * the library only forgets the lock.
 */
interface LockFs {
  readonly fs: Record<string, unknown>;
  /** Whether the directory at the lock's path is still the one this lock made. */
  readonly isOwn: () => boolean;
  /**
   * Start one attempt of the library with no directory held: what an
   * earlier attempt made and could not remove (its probe failed, and so did
   * the clean-up) is then another stale lock to the retry, taken over with
   * the checks of {@link takeOverStaleLock}, never removed by its name.
   */
  readonly beginAttempt: () => void;
}

/**
 * A removal of a lock directory the lock code leaves to the file system,
 * by its name.
 */
function plainRemoval(path: fs.PathLike, ...rest: unknown[]): void {
  (fs.rmdirSync as (p: fs.PathLike, ...r: unknown[]) => void)(path, ...rest);
}

/**
 * A call into `node:fs`, read from the module as it runs rather than
 * copied when this module loaded.
 */
function callFs(name: string): (...args: unknown[]) => unknown {
  const into = (fs as unknown as Record<string, ((...call: unknown[]) => unknown) | undefined>)[
    name
  ];
  if (into === undefined) throw new TypeError(`node:fs has no ${name}`);
  return into;
}

/**
 * The calls into `node:fs` as one plain object. A lock layer is made for
 * every take, and copying the module's namespace costs about ten
 * microseconds where copying this costs a fraction of one. The calls the
 * lock library makes are not taken from it: each layer reads them from
 * the module as it runs.
 */
const FS_CALLS: Record<string, unknown> = { ...fs };

function lockFsFor(lockPath: string, stale: number, ownsRelease: boolean): LockFs {
  // The takeover judges by the window the library judges by.
  const staleMs = libraryStaleMs(stale);
  // undefined: not made yet; null: made, on a platform that reports no inode.
  let made: LockDirIdentity | null | undefined;
  /** Whether the library made the lock directory through this layer. */
  let taken = false;
  const isLock = (path: unknown): boolean => resolve(String(path)) === lockPath;
  const isOwn = (): boolean => {
    if (made === undefined) return false;
    try {
      return sameLockDir(made, lockDirIdentity(lockPath));
    } catch {
      return false;
    }
  };
  const record = (path: unknown): void => {
    if (!isLock(path)) return;
    taken = true;
    // Only a lock that looks before its release needs to know its directory.
    if (!ownsRelease) return;
    try {
      made = lockDirIdentity(lockPath);
    } catch {
      made = null;
    }
  };
  /** This layer holds no directory at the lock's name any more. */
  const forget = (): void => {
    taken = false;
    made = undefined;
  };
  const remove = (path: fs.PathLike, ...rest: unknown[]): void => {
    if (!isLock(path)) {
      plainRemoval(path, ...rest);
      return;
    }
    // Before this lock made its directory, the library removes a lock it judged stale.
    if (!taken) {
      takeOverStaleLock(lockPath, staleMs);
      return;
    }
    // The removal of the directory this lock made: its release, or the
    // clean-up of an attempt whose probe of the directory failed, which a
    // caller may retry through this same layer. Either way the layer holds
    // nothing at the name afterwards, and a retry starts with nothing held
    // even when this removal failed ({@link LockFs.beginAttempt}), so a
    // stale lock the retry finds there is taken over with the same checks
    // as at the first attempt.
    // Still open: a takeover between this look and the removal; a path cannot name the folder.
    if (ownsRelease && !isOwn()) {
      forget();
      return;
    }
    try {
      plainRemoval(path, ...rest);
    } catch (err) {
      if (codeOf(err) === "ENOENT") forget();
      throw err;
    }
    forget();
  };
  const lockFs: Record<string, unknown> = {
    ...FS_CALLS,
    // Every call the lock library makes.
    stat: callFs("stat"),
    statSync: callFs("statSync"),
    utimes: callFs("utimes"),
    utimesSync: callFs("utimesSync"),
    realpath: callFs("realpath"),
    realpathSync: callFs("realpathSync"),
    mkdir: (path: fs.PathLike, ...rest: unknown[]): void => {
      const done = rest.pop() as (error: NodeJS.ErrnoException | null) => void;
      (fs.mkdir as (...a: unknown[]) => void)(
        path,
        ...rest,
        (error: NodeJS.ErrnoException | null) => {
          if (error === null) record(path);
          done(error);
        },
      );
    },
    mkdirSync: (path: fs.PathLike, ...rest: unknown[]): unknown => {
      const out = (fs.mkdirSync as (...a: unknown[]) => unknown)(path, ...rest);
      record(path);
      return out;
    },
    rmdir: (path: fs.PathLike, ...rest: unknown[]): void => {
      const done = rest.pop() as (error: unknown) => void;
      let failure: unknown = null;
      try {
        remove(path, ...rest);
      } catch (error) {
        failure = error;
      }
      process.nextTick(done, failure);
    },
    rmdirSync: remove,
  };
  return { fs: lockFs, isOwn, beginAttempt: forget };
}

/** A directory lock that knows the directory it made. */
export interface OwnedDirLock<Release> {
  /**
   * Whether the directory at the lock's path is still the one this lock
   * made when it was taken (device, inode and birth time where the platform
   * reports them; true while it cannot tell).
   */
  readonly isOwn: () => boolean;
  /**
   * Gives the lock up. Its directory is removed only while it is still the
   * one this lock made, here and in the clean-up at the process's exit;
   * another holder's is left in place and the lock only forgotten.
   */
  readonly release: Release;
}

/** {@link lockDir} for a holder that must never remove another holder's lock. */
export async function lockDirOwned(
  target: string,
  options: DirLockWaitOptions,
): Promise<OwnedDirLock<() => Promise<void>>> {
  const owned = lockFsFor(`${resolve(target)}.lock`, options.stale, true);
  const release = await waitForDirLock(target, options, owned);
  return { isOwn: owned.isOwn, release };
}

/** {@link lockDirSync} for a holder that must never remove another holder's lock. */
export function lockDirSyncOwned(
  target: string,
  options: DirLockAttemptOptions,
): OwnedDirLock<() => void> {
  const owned = lockFsFor(`${resolve(target)}.lock`, options.stale, true);
  const release = attemptDirLockSync(target, options, owned);
  return { isOwn: owned.isOwn, release };
}
