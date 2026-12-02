/**
 * The lock of the launcher folder (design D2.6).
 *
 * The lock is the `proper-lockfile` directory lock of `fs-lock.ts`, through
 * which every lock of the product goes, so Windows' answer for a lock
 * changing hands is read in one place. It holds the folder `<launcher>.lock`, kept
 * fresh by a heartbeat every half of the stale time, and taken over by
 * the next writer once it is 60 seconds old. A writer that is paused
 * (a stopped process, a sleeping machine) cannot keep the heartbeat, so
 * another writer may take the lock over and publish while the first is
 * still inside its step; the first would finish its synchronous work
 * before it learns of the loss, and publish over the newer result.
 *
 * So the holder writes its token to `<launcher>.lock.owner` as soon as
 * the lock is its own, and asks {@link LauncherLock.holds} immediately
 * before every publication, after the file it publishes is written at its
 * temporary name and right before the rename (the pointer, each script,
 * the list of bin folders and each bin entry), and before an uninstall
 * removes the launcher folder: the lock folder is still the one it made
 * (device and inode, where the platform has them) and the token is still
 * its own. When not, the step gives up without publishing, and the release
 * leaves the other holder's lock whole.
 *
 * The lock folder's identity is read when the lock is taken, right after
 * the folder is made (`lockDirOwned` of `fs-lock.ts`), not when the token
 * is written: a holder paused between the two that resumes after another
 * took the lock over finds a folder that is not its own, and writes no
 * token. The lock folder is removed only while it is still the one this
 * holder made, at its release and in the clean-up at the process's exit.
 * What stays open: a pause of more than the stale time between the
 * folder's creation and that first look, between the look and the token's
 * write, or between the look and the removal; the first may let a holder
 * take another's folder for its own, the second makes both holders give up
 * their writes, and the third removes the other holder's folder.
 */

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { rmSync } from "node:fs";

import { readOwnRegularFile } from "../core/board/regular-file.ts";
import { sleepSync } from "../core/fs-atomic.ts";
import {
  abandonDirLockSync,
  lockDirOwned,
  lockDirSyncOwned,
  type OwnedDirLock,
} from "../core/fs-lock.ts";

/** The owner token is 24 hex characters; a larger file, or one that is not regular, is no token. */
const TOKEN_MAX_BYTES = 256;

/** How long a trigger waits for a held lock: attempts after the first and the sleeps between them. */
export interface LockWait {
  readonly retries: number;
  readonly minTimeout: number;
  readonly maxTimeout: number;
  readonly factor: number;
}

export interface LauncherLock {
  /** Whether the lock is still this process's own, judged now. */
  readonly holds: () => boolean;
  /** Gives the lock up when it is still this process's own; never throws. */
  readonly release: () => Promise<void>;
}

export type LockTaken =
  | { readonly ok: true; readonly lock: LauncherLock }
  | { readonly ok: false; readonly failure: string };

/** The lock folder of `proper-lockfile` and the holder's token beside it. */
export function launcherLockPaths(dir: string): { lock: string; owner: string } {
  return { lock: `${dir}.lock`, owner: `${dir}.lock.owner` };
}

/** A lock taken by {@link takeLauncherLockSync}, given up without waiting. */
export interface LauncherLockSync {
  /** Whether the lock is still this process's own, judged now. */
  readonly holds: () => boolean;
  /** Gives the lock up when it is still this process's own; never throws. */
  readonly release: () => void;
}

export type LockTakenSync =
  | { readonly ok: true; readonly lock: LauncherLockSync }
  | { readonly ok: false; readonly failure: string };

/** Why a lock could not be taken, as the outcome line says it. */
function lockFailure(error: unknown): string {
  const code = (error as NodeJS.ErrnoException).code ?? "";
  return code === "ELOCKED"
    ? "another process holds the launcher's lock"
    : `the launcher's lock could not be taken: ${(error as Error).message ?? String(error)}`;
}

/**
 * The holder's side of a lock it just took: its token written beside the
 * lock folder, the check of {@link LauncherLock.holds}, and `drop`, which
 * removes the token while it is still this holder's and says whether the
 * lock was still this holder's own. `isOwn` says whether the lock folder
 * is still the one this holder made when it took the lock; when it no
 * longer is, the token's name is not touched and the lock is never held.
 */
function claimLock(
  dir: string,
  isOwn: () => boolean,
): { holds: () => boolean; drop: () => boolean } {
  const { owner } = launcherLockPaths(dir);
  const token = randomBytes(12).toString("hex");
  let claimed = false;
  if (isOwn()) {
    try {
      // The token's name is this holder's now: whatever stands there (a token
      // left behind, a link) is removed, never written through.
      rmSync(owner, { force: true });
      const fd = fs.openSync(owner, TOKEN_FLAGS, 0o600);
      try {
        fs.writeSync(fd, token);
      } finally {
        fs.closeSync(fd);
      }
      claimed = true;
    } catch {
      claimed = false;
    }
  }
  const holds = (): boolean => {
    if (!claimed || !isOwn()) return false;
    try {
      return readOwnRegularFile(owner, TOKEN_MAX_BYTES, { whole: true }) === token;
    } catch {
      return false;
    }
  };
  const drop = (): boolean => {
    const mine = holds();
    if (!claimed) return mine;
    try {
      if (readOwnRegularFile(owner, TOKEN_MAX_BYTES, { whole: true }) === token) {
        rmSync(owner, { force: true });
      }
    } catch {
      // gone with the lock, or another holder's
    }
    return mine;
  };
  return { holds, drop };
}

/**
 * Takes the lock of the launcher folder `dir`, waiting as `wait` says.
 * The token file is written once the lock is held, so no other holder
 * writes it at the same time.
 */
export async function takeLauncherLock(
  dir: string,
  wait: LockWait,
  staleMs: number,
  onCompromised: (error: Error) => void,
): Promise<LockTaken> {
  let owned: OwnedDirLock<() => Promise<void>>;
  try {
    owned = await lockDirOwned(dir, {
      stale: staleMs,
      retries: wait.retries,
      minTimeoutMs: wait.minTimeout,
      maxTimeoutMs: wait.maxTimeout,
      factor: wait.factor,
      onCompromised,
    });
  } catch (error) {
    return { ok: false, failure: `${lockFailure(error)}; nothing was written` };
  }
  const claim = claimLock(dir, owned.isOwn);
  const release = async (): Promise<void> => {
    // A lock that is already gone (taken over as stale, or compromised), or
    // another holder's, is not this process's to remove: it is only
    // forgotten, so neither this call nor the clean-up at the process's
    // exit removes the other holder's lock. A lock taken over after the
    // token was dropped is caught again at the removal itself.
    if (claim.drop()) await owned.release().catch(() => {});
    else abandonDirLockSync(dir);
  };
  return { ok: true, lock: { holds: claim.holds, release } };
}

/**
 * {@link takeLauncherLock} for a synchronous command (`o2b uninstall
 * --remove-cli`): the same lock, token and check, the wait spent in
 * `wait.retries` further attempts, the sleeps between them growing from
 * `wait.minTimeout` by `wait.factor` up to `wait.maxTimeout`, since a
 * synchronous attempt does not retry by itself.
 */
export function takeLauncherLockSync(
  dir: string,
  wait: LockWait,
  staleMs: number,
  onCompromised: (error: Error) => void,
): LockTakenSync {
  let owned: OwnedDirLock<() => void>;
  let delay = wait.minTimeout;
  for (let attempt = 0; ; attempt += 1) {
    try {
      owned = lockDirSyncOwned(dir, { stale: staleMs, onCompromised });
      break;
    } catch (error) {
      const busy = (error as NodeJS.ErrnoException).code === "ELOCKED";
      if (!busy || attempt >= wait.retries) return { ok: false, failure: lockFailure(error) };
      sleepSync(delay);
      delay = Math.min(wait.maxTimeout, delay * wait.factor);
    }
  }
  const claim = claimLock(dir, owned.isOwn);
  const release = (): void => {
    if (!claim.drop()) {
      abandonDirLockSync(dir);
      return;
    }
    try {
      owned.release();
    } catch {
      // already gone
    }
  };
  return { ok: true, lock: { holds: claim.holds, release } };
}

/** Create the token file new, refusing anything already in its place. */
const TOKEN_FLAGS =
  fs.constants.O_WRONLY |
  fs.constants.O_CREAT |
  fs.constants.O_EXCL |
  (fs.constants.O_NOFOLLOW ?? 0);
