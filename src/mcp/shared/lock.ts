/**
 * The shared MCP process's single-instance lock: an exclusive `flock` on
 * the lock file beside its socket, held for the life of the process.
 *
 * `flock` is the operating system's own answer to "is the holder alive":
 * the lock goes with the last descriptor of the open file, so a process
 * that ends in any way (exit, a signal, a crash, out of memory) releases
 * it, and no record of a process id is read to decide (the store's
 * process-identity locks are deliberately not reused here). The descriptor
 * is opened by the runtime, which marks it close-on-exec, so a child the
 * process starts never inherits the lock.
 *
 * The runtime has no `flock` of its own, so this calls the C library
 * through `bun:ffi` (`./libc.ts`). Where the library cannot be opened the lock cannot be
 * taken, and the process refuses to start: the forwarder then runs its
 * session as a process of its own. Linux and macOS only in this stage.
 */

import { closeSync, constants, existsSync, openSync } from "node:fs";

/** A held lock; {@link SharedLock.release} closes its descriptor. */
export interface SharedLock {
  readonly fd: number;
  release(): void;
}

import { loadLibc } from "./libc.ts";

const LOCK_EX = 2;
const LOCK_NB = 4;

/** Why {@link takeSharedLock} did not take the lock. */
export type LockRefusal = "held" | "unavailable";

/**
 * Take the lock at `path` without waiting: the lock, `"held"` when another
 * process holds it, `"unavailable"` when this platform gives no `flock`.
 */
export async function takeSharedLock(path: string): Promise<SharedLock | LockRefusal> {
  const libc = await loadLibc();
  if (libc === null) return "unavailable";
  // Opened for reading and writing, never written: the lock is the flock on
  // the open file, not its content.
  const fd = openSync(path, constants.O_RDWR | constants.O_CREAT, 0o600);
  if (libc.flock(fd, LOCK_EX | LOCK_NB) !== 0) {
    closeSync(fd);
    return "held";
  }
  let released = false;
  return {
    fd,
    release() {
      if (released) return;
      released = true;
      closeSync(fd);
    },
  };
}

/**
 * Take the lock at `path` only when the file is there, without creating
 * it: `"absent"` when there is no such file (no process can hold it), else
 * as {@link takeSharedLock}. For those who look or clear up (`o2b doctor`,
 * `o2b update`), so a look never brings a lock file into being.
 */
export async function takeExistingSharedLock(
  path: string,
): Promise<SharedLock | LockRefusal | "absent"> {
  if (!existsSync(path)) return "absent";
  const libc = await loadLibc();
  if (libc === null) return "unavailable";
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDWR);
  } catch {
    return "absent";
  }
  if (libc.flock(fd, LOCK_EX | LOCK_NB) !== 0) {
    closeSync(fd);
    return "held";
  }
  let released = false;
  return {
    fd,
    release() {
      if (released) return;
      released = true;
      closeSync(fd);
    },
  };
}
