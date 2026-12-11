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
 * A lock whose holder is provably gone is taken over at once instead
 * ({@link takeOverAbandoned}): a hook its host killed inside a store
 * write leaves the lock, and the age rule made every writer after it wait
 * out its whole budget for a minute. Proof is the holder record of that
 * very lock directory, written on this machine, naming a process that no
 * longer runs or (on Linux, where a start identity costs one file read) a
 * pid that now names another process. Anything less (no record, one that
 * cannot be read, another machine's, a live process, a process whose start
 * identity cannot be read cheaply) keeps the age rule.
 *
 * The wait is bounded by the shared lock budget
 * (`OPEN_SECOND_BRAIN_LOCK_WAIT_MS`, five seconds by default) and is a
 * blocking sleep, like every other synchronous lock in this tree. The
 * synchronous store work of a long background operation (a dream pass's
 * apply step, its session's take and answer calls) waits up to two
 * minutes instead ({@link withBackgroundLockWait}); the synchronous store
 * work of a hook the host stops after a few seconds waits less
 * ({@link withLockWaitCap}), and every wait of a hook run draws on one
 * allowance (`../lock-wait-allowance.ts`). A holder records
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
import {
  type BigIntStats,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { resolveLockWaitBudgetMs } from "../brain/sync-lockfile.ts";
import { renameWithRetry, sleepSync } from "../fs-atomic.ts";
import { lockDirSync } from "../fs-lock.ts";
import { allowedLockWaitMs, lockWaitAllowanceNote, spendLockWait } from "../lock-wait-allowance.ts";
import { holderLiveness } from "../store-migration/holder-liveness.ts";
import { fileReadStartIdentity } from "../store-migration/process-identity.ts";

/** Age after which a lock directory counts as abandoned by a crashed holder. */
export const STORE_LOCK_STALE_MS = 60_000;

/**
 * How long before the age rule a provably abandoned lock stops being taken
 * over early (at most a quarter of the lock's stale window): from then on
 * the age rule, which every waiter runs inside the lock library, removes
 * it, and an early takeover never runs beside that removal.
 */
const TAKEOVER_MARGIN_MS = 10_000;

/** How often a waiter looks at the holder again after its first look. */
const HOLDER_RECHECK_MS = 100;

/**
 * Age past which a temporary file of a locked file's atomic write counts as
 * abandoned even when its writer's pid runs (the pid may name another
 * process by now): writes take milliseconds, and this is ten times the
 * lock's own stale window.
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

/**
 * A store lock that stayed held past its wait. `holder` names who holds
 * it when the lock records that (`null` when it does not).
 */
export class LockBusyError extends Error {
  readonly code = "ELOCKED";
  readonly path: string;
  readonly holder: string | null;

  constructor(message: string, path: string, holder: string | null, cause: unknown) {
    super(message, { cause });
    this.name = "LockBusyError";
    this.path = path;
    this.holder = holder;
  }
}

/** Whether `err` is a store lock that stayed busy past its wait. */
export function isLockBusy(err: unknown): err is LockBusyError {
  return err instanceof LockBusyError;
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
  /**
   * The lock directory this record belongs to, exactly: its inode and its
   * change time in nanoseconds (`<ino>:<ctimeNs>`). A directory made later
   * at the same path differs in its change time even when it gets the same
   * inode back. Absent in a record of an older release.
   */
  readonly dir?: string;
  /** The machine of the holder, hashed (absent in a record of an older release). */
  readonly host?: string;
  /** The holder's start identity, recorded only where it is one file read (Linux). */
  readonly started?: string | null;
  /** The holder's pid namespace on Linux: its pid means nothing in another one. */
  readonly pidns?: string | null;
}

/** The identity of one lock directory as its holder record names it. */
function dirStamp(st: { readonly ino: bigint; readonly ctimeNs: bigint }): string {
  return `${st.ino}:${st.ctimeNs}`;
}

let ownHost: string | undefined;

/**
 * This machine, as a holder record names it: a short hash of its name, read
 * once per process, so a record that a synced folder carries (the vault's
 * log lock) never spells the machine's name out.
 */
function thisHost(): string {
  if (ownHost === undefined) {
    let name = "";
    try {
      name = hostname();
    } catch {
      // no name: every process of this machine records the same hash
    }
    ownHost = createHash("sha256").update(`o2b-lock-host:${name}`).digest("hex").slice(0, 16);
  }
  return ownHost;
}

let ownPidNamespace: string | null | undefined;

/** This process's pid namespace on Linux (`pid:[<inode>]`), read once; null elsewhere or unreadable. */
function thisPidNamespace(): string | null {
  if (ownPidNamespace === undefined) {
    ownPidNamespace = null;
    if (process.platform === "linux") {
      try {
        ownPidNamespace = readlinkSync("/proc/self/ns/pid");
      } catch {
        // a sandbox that hides it: no early takeover on this machine
      }
    }
  }
  return ownPidNamespace;
}

/**
 * The start identity this process records as a holder: on Linux only, where
 * it is one file read, cached for the process. Elsewhere it would be an
 * external query (PowerShell, `ps`) on every process's first lock, so none
 * is recorded and a live pid there is judged by the age rule alone.
 */
function recordedStartIdentity(): string | null {
  return fileReadStartIdentity(process.pid);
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
 * written, for {@link forgetHolder}, or `null` when none was.
 *
 * The record is also the proof a waiter takes an abandoned lock over by
 * ({@link provablyAbandoned}): it names the lock directory exactly, the
 * machine, and on Linux the holder's start identity and pid namespace.
 * All of it is read once per process or comes from the one `stat` the
 * record always made, so taking a free lock costs nothing more. With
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
    const dir = statSync(lockDirPath(lockTarget), { bigint: true });
    const linux = process.platform === "linux";
    const holder: DirLockHolder = {
      pid: process.pid,
      command: processCommand(),
      at: Date.now(),
      lock: Number(dir.ino),
      dir: dirStamp(dir),
      host: thisHost(),
      started: recordedStartIdentity(),
      ...(linux ? { pidns: thisPidNamespace() } : {}),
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
      sweepAbandonedTemps(lockTarget, sweepWriteTemps);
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

/** `.<name>.<pid>.<ms>.<hex>.tmp`: an atomic write's temporary file (`fs-atomic.ts`, `clock-store.ts`). */
function writeTempPid(name: string, file: string): number | null {
  const prefix = `.${file}.`;
  if (!name.startsWith(prefix) || !name.endsWith(".tmp")) return null;
  const parts = name.slice(prefix.length, -".tmp".length).split(".");
  if (parts.length !== 3 || !/^\d+$/.test(parts[0]!) || !/^\d+$/.test(parts[1]!)) return null;
  if (!/^[0-9a-f]*$/.test(parts[2]!)) return null;
  const pid = Number(parts[0]);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}

/** The age of `path` in milliseconds, or null when it cannot be read. */
function ageMs(path: string): number | null {
  try {
    return Date.now() - statSync(path).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * Remove what killed holders of `lockTarget` left beside it, once per
 * process and lock, while holding the lock, in the one directory read the
 * holder record has always paid (so a lock with nothing to sweep costs
 * nothing more). Never throws.
 *
 *  - A temporary holder record of a holder that died between writing it
 *    and renaming it: older than the takeover age, its process gone.
 *  - A takeover claim left by a waiter killed inside its takeover
 *    ({@link takeOverAbandoned}): older than the takeover age, when no
 *    takeover lasts more than a moment.
 *  - With `writeTemps` (a device-local store lock, {@link withLocalLock},
 *    whose target is the file the lock guards): a temporary file of an
 *    atomic write of that file whose writer is gone (its pid no longer
 *    runs) or that is older than {@link ABANDONED_WRITE_TEMP_MS}. Every
 *    such write runs under this lock, which this process holds now, so no
 *    live writer is about to rename one; the rule would hold without the
 *    lock too, as a live writer's young file is never removed. A file of
 *    this process is never removed.
 */
function sweepAbandonedTemps(lockTarget: string, writeTemps: boolean): void {
  const path = holderPath(lockTarget);
  if (sweptTemps.has(path)) return;
  sweptTemps.add(path);
  const dir = dirname(path);
  const holderPrefix = `${basename(path)}.`;
  const claimPrefix = `${basename(lockDirPath(lockTarget))}${TAKEOVER_CLAIM_INFIX}`;
  const file = basename(resolve(lockTarget));
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const entry = join(dir, name);
    if (name.startsWith(holderPrefix) && name.endsWith(".tmp")) {
      const pid = Number(name.slice(holderPrefix.length).split(".", 1)[0]);
      if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid || pidRuns(pid)) continue;
      const age = ageMs(entry);
      if (age !== null && age >= STORE_LOCK_STALE_MS) unlinkQuietly(entry);
      continue;
    }
    if (name.startsWith(claimPrefix)) {
      const age = ageMs(entry);
      if (age !== null && age >= STORE_LOCK_STALE_MS) rmdirQuietly(entry);
      continue;
    }
    if (!writeTemps) continue;
    const pid = writeTempPid(name, file);
    if (pid === null || pid === process.pid) continue;
    if (!pidRuns(pid)) {
      unlinkQuietly(entry);
      continue;
    }
    const age = ageMs(entry);
    if (age !== null && age >= ABANDONED_WRITE_TEMP_MS) unlinkQuietly(entry);
  }
}

function rmdirQuietly(path: string): void {
  try {
    rmdirSync(path);
  } catch {
    // gone already, or not empty: nothing of ours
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

/** The holder record beside `lockTarget`, parsed, or null when there is none or it cannot be read. */
function readHolderRecord(lockTarget: string): DirLockHolder | null {
  let parsed: Partial<DirLockHolder>;
  try {
    parsed = JSON.parse(readFileSync(holderPath(lockTarget), "utf8")) as Partial<DirLockHolder>;
  } catch {
    // none, refused for a moment, or cut off mid-write by a killed writer
    return null;
  }
  if (
    parsed === null ||
    typeof parsed !== "object" ||
    typeof parsed.pid !== "number" ||
    !Number.isSafeInteger(parsed.pid) ||
    parsed.pid <= 0 ||
    typeof parsed.at !== "number" ||
    typeof parsed.lock !== "number"
  ) {
    return null;
  }
  return {
    pid: parsed.pid,
    command: String(parsed.command ?? ""),
    at: parsed.at,
    lock: parsed.lock,
    ...(typeof parsed.dir === "string" ? { dir: parsed.dir } : {}),
    ...(typeof parsed.host === "string" ? { host: parsed.host } : {}),
    ...(typeof parsed.started === "string" || parsed.started === null
      ? { started: parsed.started }
      : {}),
    ...(typeof parsed.pidns === "string" || parsed.pidns === null ? { pidns: parsed.pidns } : {}),
  };
}

/**
 * Who holds `lockTarget`, as its holder recorded it, or `null` when no
 * record belongs to the lock now held (none written, one being written,
 * or one left by an earlier holder of another lock directory). When its
 * process no longer runs, the description adds the age at which the lock
 * is taken over: a holder this waiter could prove gone was taken over at
 * once ({@link provablyAbandoned}), so one named here could not be (an
 * older release's record, another machine's, or a lock near that age).
 */
export function describeLockHolder(lockTarget: string, now: number = Date.now()): string | null {
  const holder = readHolderRecord(lockTarget);
  if (holder === null) return null;
  try {
    const dir = statSync(lockDirPath(lockTarget), { bigint: true });
    if (holder.dir === undefined ? Number(dir.ino) !== holder.lock : dirStamp(dir) !== holder.dir) {
      return null;
    }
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
 * The lock directory of `lockTarget` (its `<ino>:<ctimeNs>`) when its
 * holder is provably gone, else null. Proof needs all of:
 *
 *  - a holder record that parses and names this very directory (a record
 *    of an earlier directory, one not written yet, one cut off mid-write
 *    by a killed writer, or an older release's without the directory's
 *    identity proves nothing);
 *  - this machine (the record's host), and on Linux this pid namespace: a
 *    pid of another machine or container means nothing here;
 *  - the holder judged by the product's liveness rule
 *    (`store-migration/holder-liveness.ts`): its pid is gone, or on Linux
 *    it is alive with another start identity than the recorded one (pid
 *    reuse). On Windows and macOS the start identity would cost a
 *    PowerShell or `ps` query, so none is recorded or read: a live pid
 *    there is never taken over early, whatever runs under it;
 *  - a directory younger than the age rule minus a margin, so an early
 *    takeover never runs beside the age rule's own removal.
 *
 * Costs a `stat`, a small read and a signal probe (plus, on Linux, one
 * `/proc` read for a live pid); never an external query.
 */
function provablyAbandoned(lockTarget: string, staleMs: number): string | null {
  let st: BigIntStats;
  try {
    st = lstatSync(lockDirPath(lockTarget), { bigint: true });
  } catch {
    return null;
  }
  if (!st.isDirectory()) return null;
  const margin = Math.min(TAKEOVER_MARGIN_MS, staleMs / 4);
  if (Date.now() - Number(st.mtimeMs) >= staleMs - margin) return null;
  const stamp = dirStamp(st);
  const holder = readHolderRecord(lockTarget);
  if (holder === null || holder.dir !== stamp) return null;
  if (holder.host === undefined || holder.host !== thisHost()) return null;
  const linux = process.platform === "linux";
  if (linux) {
    const ns = thisPidNamespace();
    if (ns === null || holder.pidns !== ns) return null;
  }
  // The identity is read only where that is a file read: elsewhere a
  // live pid stays `unknown`, never queried.
  const liveness = holderLiveness(holder.pid, holder.started ?? null, fileReadStartIdentity);
  return liveness === "dead" ? stamp : null;
}

/** Infix of the claim a waiter makes beside a lock directory it takes over. */
const TAKEOVER_CLAIM_INFIX = "-takeover-";

/**
 * Remove the abandoned lock directory of `lockTarget` named by `stamp`, so
 * the caller's next attempt can take the lock. Answers whether it is gone.
 *
 * Of several waiters that judged the same directory abandoned, one
 * removes it: each first creates a claim named after that directory
 * (`<lock>-takeover-<hash of its identity>`, an exclusive `mkdir`), and
 * only the waiter that created it goes on. Under the claim the directory
 * is looked at again and removed only while it is still the abandoned one,
 * so a lock a new holder took in the meantime (a new directory, another
 * identity) is never removed; nobody else removes the abandoned one
 * meanwhile, since its holder is gone and the age rule is a margin away
 * ({@link provablyAbandoned}). The lock itself is then taken by the
 * ordinary exclusive create, which any waiter may win. A waiter killed
 * inside leaves its claim: that directory is then left to the age rule,
 * and the claim is swept later ({@link sweepAbandonedTemps}). Never throws.
 */
function takeOverAbandoned(lockTarget: string, stamp: string): boolean {
  const lockDir = lockDirPath(lockTarget);
  const claim = `${lockDir}${TAKEOVER_CLAIM_INFIX}${createHash("sha256")
    .update(stamp)
    .digest("hex")
    .slice(0, 16)}`;
  try {
    mkdirSync(claim);
  } catch {
    // Another waiter is taking it over, or the claim cannot be made: wait.
    return false;
  }
  try {
    let st: BigIntStats;
    try {
      st = lstatSync(lockDir, { bigint: true });
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === "ENOENT";
    }
    if (dirStamp(st) !== stamp) return false;
    rmdirSync(lockDir);
    return true;
  } catch {
    return false;
  } finally {
    rmdirQuietly(claim);
  }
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
}

/**
 * Take the `proper-lockfile` directory lock of `lockTarget`
 * (`<lockTarget>.lock`), waiting with jittered, growing sleeps while it is
 * held, and return its release. Throws an `ELOCKED` error naming the
 * target when the lock stays held past the budget; a directory that
 * refuses new entries throws `LockDirectoryRefusedError` at once, and any
 * other failure is rethrown as it is.
 *
 * A held lock's holder is looked at on the first refusal and then at most
 * every {@link HOLDER_RECHECK_MS}: one that is provably gone has its lock
 * taken over at once ({@link provablyAbandoned}, {@link takeOverAbandoned}),
 * also when the budget allows no wait at all. The wait never runs past
 * what is left of this process's shared allowance
 * (`../lock-wait-allowance.ts`), and spends from it what it waited.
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
  let lookedAt = Number.NEGATIVE_INFINITY;
  for (let attempt = 0; ; attempt++) {
    let release: () => void;
    try {
      release = lockDirSync(lockTarget, { stale: options.staleMs });
    } catch (err) {
      if (!isLockContention(err)) {
        spendLockWait(now() - started);
        throw err;
      }
      if (Date.now() - lookedAt >= HOLDER_RECHECK_MS) {
        lookedAt = Date.now();
        const abandoned = provablyAbandoned(lockTarget, options.staleMs);
        if (abandoned !== null && takeOverAbandoned(lockTarget, abandoned)) continue;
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
    const written = recordHolder(
      lockTarget,
      options.deadline === undefined ? undefined : { at: options.deadline, now },
      options.sweepWriteTemps === true,
    );
    return () => {
      forgetHolder(lockTarget, written);
      release();
    };
  }
}

/**
 * Run `fn` while holding the device-local lock named by `lockTarget` (a
 * path inside the device-local state directory; the lock directory is
 * `<lockTarget>.lock`). Throws an `ELOCKED` error naming the target when
 * the lock stays held past the wait budget.
 */
export function withLocalLock<T>(lockTarget: string, fn: () => T, budgetMs?: number): T {
  mkdirSync(dirname(lockTarget), { recursive: true });
  const release = acquireDirLock(lockTarget, {
    staleMs: STORE_LOCK_STALE_MS,
    budgetMs: budgetMs ?? storeLockWaitMs(),
    label: "store lock",
    remedy:
      "retry once the other writer finishes, or allow a longer wait with " +
      "OPEN_SECOND_BRAIN_LOCK_WAIT_MS=<milliseconds>",
    sweepWriteTemps: true,
  });
  try {
    return fn();
  } finally {
    release();
  }
}
