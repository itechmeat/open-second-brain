/**
 * The shared MCP process's single-instance lock: an exclusive `flock` on
 * the lock file beside its socket, held for the life of the process, and
 * the way a start takes its place with it.
 *
 * `flock` is the operating system's own answer to "is the holder alive":
 * the lock goes with the last descriptor of the open file, so a process
 * that ends in any way (exit, a signal, a crash, out of memory) releases
 * it, and no record of a process id is read to decide (the store's
 * process-identity locks are deliberately not reused here). The descriptor
 * is opened by the runtime, which marks it close-on-exec, so a child the
 * process starts never inherits the lock.
 *
 * Not every failure means a holder. A file system without locks, a full
 * lock table or a folder that cannot be written fail as well, and read as
 * held they would look like a process that runs. A failure is therefore
 * tried again on a fresh file nobody else knows: it is held only when that
 * one can be locked.
 *
 * The runtime has no `flock` of its own, so this calls the C library
 * through `bun:ffi` (`./libc.ts`). Where locks cannot be had the process
 * refuses to start: the forwarder then runs its session as a process of
 * its own.
 *
 * On Windows the lock is that of `LockFileEx` on a handle no child inherits
 * (`./win32.ts`), with the same two answers to a failure. The file is open
 * without leave to remove it, so there a locked file cannot be removed, by
 * its own holder neither.
 */

import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  openSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { loadLibc } from "./libc.ts";

/** A held lock; {@link SharedLock.release} closes its descriptor. */
export interface SharedLock {
  readonly kind: "taken";
  release(): void;
}

/** Another process holds the lock. */
export interface LockHeld {
  readonly kind: "held";
}

/** There is no such lock file, so no process holds it. */
export interface LockAbsent {
  readonly kind: "absent";
}

/** Locks cannot be had here, and why; it says nothing about a holder. */
export interface LockUnavailable {
  readonly kind: "unavailable";
  readonly cause: string;
}

/** `flock(2)`: 0 when the lock was taken. */
export type FlockCall = (fd: number, operation: number) => number;

const LOCK_EX = 2;
const LOCK_NB = 4;

/** How often a lock file that is removed while it is being locked is opened anew. */
const REOPENS = 20;

const HELD: LockHeld = Object.freeze({ kind: "held" });
const ABSENT: LockAbsent = Object.freeze({ kind: "absent" });

const codeOf = (error: unknown): string => (error as NodeJS.ErrnoException).code ?? String(error);

const unavailable = (cause: string): LockUnavailable => ({ kind: "unavailable", cause });

/** Whether a file of `dir` can be locked at all: asked with a file of its own, gone at once. */
function locksWork(dir: string, flock: FlockCall): LockUnavailable | null {
  const probe = join(dir, `.lock-probe-${randomUUID()}`);
  let fd: number;
  try {
    fd = openSync(probe, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL, 0o600);
  } catch (error) {
    return unavailable(`no file can be made in ${dir} (${codeOf(error)})`);
  }
  try {
    unlinkSync(probe);
    return flock(fd, LOCK_EX | LOCK_NB) === 0
      ? null
      : unavailable(`no file in ${dir} can be locked`);
  } finally {
    closeSync(fd);
  }
}

/** Whether `fd` is still the file that lies at `path`. */
function stillAt(fd: number, path: string): boolean {
  try {
    const there = statSync(path);
    const open = fstatSync(fd);
    return there.ino === open.ino && there.dev === open.dev;
  } catch {
    return false; // removed
  }
}

const PASSING_WAIT_MS = 20;

async function lockFileOnWindows(
  path: string,
  create: boolean,
): Promise<SharedLock | LockHeld | LockAbsent | LockUnavailable> {
  const { loadWin32 } = await import("./win32.ts");
  const system = await loadWin32();
  if (system === null) return unavailable("the system library cannot be reached");
  // What an open needs to be there. While it is, a failure may pass: the file is
  // being removed, or a scanner has it. Its number is for the reader alone, since
  // the runtime may call the system before it is asked for.
  const needed = create ? dirname(path) : path;
  const openFile = async (): Promise<ReturnType<typeof system.open>> => {
    for (let opened = 1; ; opened += 1) {
      const answer = system.open(path, create ? "made" : "existing");
      if (typeof answer !== "object") return answer;
      if (!existsSync(needed) || opened === REOPENS) return answer;
      // oxlint-disable-next-line no-await-in-loop -- one try after the other
      await Bun.sleep(PASSING_WAIT_MS);
    }
  };
  const handle = await openFile();
  if (typeof handle === "object") {
    if (!create && !existsSync(path)) return ABSENT;
    return unavailable(`${path} cannot be opened (error ${handle.error})`);
  }
  if (!system.lock(handle)) {
    system.close(handle);
    const dir = dirname(path);
    const probe = join(dir, `.lock-probe-${randomUUID()}`);
    const own = system.open(probe, "momentary");
    if (typeof own === "object") {
      return unavailable(`no file can be made in ${dir} (error ${own.error})`);
    }
    const works = system.lock(own);
    system.close(own);
    return works ? HELD : unavailable(`no file in ${dir} can be locked`);
  }
  let released = false;
  return {
    kind: "taken",
    release() {
      if (released) return;
      released = true;
      system.close(handle);
    },
  };
}

async function lockFile(
  path: string,
  create: boolean,
  call: FlockCall | undefined,
): Promise<SharedLock | LockHeld | LockAbsent | LockUnavailable> {
  if (process.platform === "win32") return await lockFileOnWindows(path, create);
  const flock = call ?? (await loadLibc())?.flock;
  if (flock === undefined) return unavailable(`this system gives no flock (${process.platform})`);
  for (let opened = 0; opened < REOPENS; opened += 1) {
    let fd: number;
    try {
      // Opened for reading and writing, never written: the lock is the
      // flock on the open file, not its content.
      fd = openSync(path, constants.O_RDWR | (create ? constants.O_CREAT : 0), 0o600);
    } catch (error) {
      if (codeOf(error) === "ENOENT" && !create) return ABSENT;
      return unavailable(`${path} cannot be opened (${codeOf(error)})`);
    }
    if (flock(fd, LOCK_EX | LOCK_NB) !== 0) {
      closeSync(fd);
      return locksWork(dirname(path), flock) ?? HELD;
    }
    // A file removed since it was opened (an update clears idle keys, a
    // cleaner old files) locks nobody out: the next start makes a new one.
    if (!stillAt(fd, path)) {
      closeSync(fd);
      continue;
    }
    let released = false;
    return {
      kind: "taken",
      release() {
        if (released) return;
        released = true;
        closeSync(fd);
      },
    };
  }
  return unavailable(`${path} is removed again and again`);
}

/**
 * Take the lock at `path` without waiting. `flock` is a test's own call in
 * place of the C library's.
 */
export async function takeSharedLock(
  path: string,
  flock?: FlockCall,
): Promise<SharedLock | LockHeld | LockUnavailable> {
  const answer = await lockFile(path, true, flock);
  return answer.kind === "absent" ? unavailable(`${path} cannot be made`) : answer;
}

/**
 * Take the lock at `path` only when the file is there, without creating
 * it. For those who look or clear up (`o2b doctor`, `o2b update`), so a
 * look never brings a lock file into being.
 */
export async function takeExistingSharedLock(
  path: string,
  flock?: FlockCall,
): Promise<SharedLock | LockHeld | LockAbsent | LockUnavailable> {
  return await lockFile(path, false, flock);
}

/** How long a start waits for its place, and how often it looks. */
const PLACE_WAIT_MS = 5000;
const PLACE_POLL_MS = 50;

/** What {@link takePlace} asks and where. */
export interface PlaceInput {
  readonly lockPath: string;
  /** One control request to the address of the key: its answer, `null` when nobody answers in time. */
  readonly ask: (request: object, timeoutMs: number) => Promise<Record<string, unknown> | null>;
  /**
   * The start of the watch service: it takes the place of a process a
   * session started. `"stand-in"` is a detached start of it, which leaves to
   * any other start of the watch service.
   */
  readonly watchService: "no" | "yes" | "stand-in";
  readonly log: (line: string) => void;
  /** Test seams: the lock call and the clock. */
  readonly flock?: FlockCall;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
}

/** How a start ended up: with the lock and alone, or why it does not serve. */
export type Place =
  | { readonly kind: "serve"; readonly lock: SharedLock }
  | { readonly kind: "answered"; readonly pid: number | null }
  | { readonly kind: "late" }
  | LockUnavailable;

/**
 * Take the place of the process that accepts sessions, or see it taken.
 *
 * A held lock does not say that somebody serves: a process that stops lets
 * its address go first and its lock a moment later. And a lock that was free
 * does not say that nobody serves: its file may have been removed under a
 * process that goes on. So the address decides, and the lock says who may
 * take it:
 *
 * 1. the lock taken and nobody answers: serve;
 * 2. somebody answers: a session's start leaves; the watch service asks him
 *    to hand over, each process once, and goes on, unless he is the watch
 *    service himself;
 * 3. the lock held and nobody answers: wait.
 *
 * Nobody answers when the address refuses, which it does at once. A process
 * that is there and stays silent takes all the time a question has; it may
 * still accept sessions, so the start leaves it its place, lock or not.
 */
export async function takePlace(input: PlaceInput): Promise<Place> {
  const now = input.now ?? Date.now;
  const sleep = input.sleep ?? ((ms: number) => Bun.sleep(ms));
  const end = now() + PLACE_WAIT_MS;
  const asked = new Set<unknown>();
  let lock: SharedLock | null = null;
  const leave = (place: Place): Place => {
    lock?.release();
    return place;
  };
  for (;;) {
    if (lock === null) {
      // oxlint-disable-next-line no-await-in-loop -- one look after the other
      const answer = await takeSharedLock(input.lockPath, input.flock);
      if (answer.kind === "unavailable") return answer;
      if (answer.kind === "taken") lock = answer;
    }
    const left = (): number => Math.max(1, end - now());
    // oxlint-disable-next-line no-await-in-loop
    const status = await input.ask({ o2b_control: "status" }, left());
    const accepts =
      status !== null && status["draining"] !== true && status["handed_over"] !== true;
    if (!accepts) {
      const silent = status === null && now() >= end - PLACE_POLL_MS;
      if (lock !== null && !silent) return { kind: "serve", lock };
    } else {
      const pid = typeof status["pid"] === "number" ? status["pid"] : null;
      const isWatchService =
        status["held"] === true &&
        (status["stand_in"] !== true || input.watchService === "stand-in");
      if (input.watchService === "no" || isWatchService) return leave({ kind: "answered", pid });
      if (!asked.has(pid)) {
        asked.add(pid);
        // oxlint-disable-next-line no-await-in-loop
        const handed = await input.ask({ o2b_control: "handover" }, left());
        if (handed !== null) {
          input.log(
            `server: pid ${String(handed["pid"])} (${String(handed["version"])}) handed over; ` +
              `it serves its ${String(handed["connections"])} session(s) until they end`,
          );
        }
        continue;
      }
    }
    if (now() >= end) return leave({ kind: "late" });
    // oxlint-disable-next-line no-await-in-loop
    await sleep(PLACE_POLL_MS);
  }
}
