/**
 * The storage side of the board's device-local index of transcript paths
 * (`<device state>/board/session-paths.json`): where the file and its lock
 * lie, the refusal of a folder inside the vault, the store or the view,
 * and the clear that runs when this machine leaves the private partition.
 * The board owner keeps the read and write of the index and re-exports
 * these names for its existing callers.
 */

import { mkdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { LockDirectoryRefusedError } from "../fs-lock.ts";
import { destinationRefused, requireViewTargetHost, type ViewTargetHost } from "../paths/index.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS, storeLockWaitMs } from "./local-lock.ts";
import { deviceStateDirFor } from "./store-paths.ts";

const BOARD_DIR = "board";
const SESSION_PATHS_FILE = "session-paths.json";
const SESSION_PATHS_LOCK_STEM = "session-paths";

/**
 * Where a store's index lives and what it must stay out of: the store's
 * id (it names the device state folder), its root, its vault and the
 * machine config whose view folder is refused too.
 */
export interface SessionPathsHome {
  readonly storeId: string;
  readonly storeRoot: string;
  /** The vault the store serves; `null` on a machine with none. */
  readonly vault: string | null;
  /** The machine config file; omitted, the default one. */
  readonly configPath?: string;
  /** The view target resolution this machine supplies from its caller. */
  readonly view: ViewTargetHost;
}

/** How a clear waits for the lock. */
export interface SessionPathsClearOptions {
  /** Longest wait for the index's lock; the store's budget when omitted. */
  readonly lockWaitMs?: number;
}

/** `<device state>/board/session-paths.json` of the store `storeId`. */
export function sessionPathsPath(storeId: string): string {
  return join(deviceStateDirFor(storeId), BOARD_DIR, SESSION_PATHS_FILE);
}

/** The target of the index's lock: the lock directory is `<target>.lock`, beside the file. */
export function sessionPathsLockTarget(storeId: string): string {
  return join(deviceStateDirFor(storeId), BOARD_DIR, SESSION_PATHS_LOCK_STEM);
}

/**
 * Whether the index's folder lies in the vault, the store or the view
 * folder of `home` (links followed). A read and a write ask it
 * `failClosed`: with a machine config that cannot be read, where the view
 * folder lies is unknown, and the index is neither read nor written. The
 * clear does not: a refused folder is cleared without the lock, and a
 * broken config must not take the leave's lock away from it.
 */
export function sessionPathsFolderRefused(home: SessionPathsHome, failClosed: boolean): boolean {
  return destinationRefused(
    dirname(sessionPathsPath(home.storeId)),
    home.storeRoot,
    home.vault,
    home.configPath,
    home.view,
    { failClosed },
  );
}

/** Whether nothing is at `path`: only a `stat` that answers "no such file" says so. */
export function sessionPathsAbsent(path: string): boolean {
  try {
    statSync(path);
    return false;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/** The codes of a folder that refuses this user new entries (permissions, a read-only mount). */
const UNWRITABLE_FOLDER_CODES: ReadonlySet<string> = new Set(["EACCES", "EPERM", "EROFS"]);

/**
 * What {@link underSessionPathsLock} answers when the lock cannot be made
 * because the index folder refuses new entries
 * ({@link UNWRITABLE_FOLDER_CODES}): no writer can publish an index into
 * that folder either.
 */
const FOLDER_UNWRITABLE: unique symbol = Symbol("index folder unwritable");

/**
 * Run `fn` under the index's lock of `storeId`, waited for within
 * `budgetMs` and never past `deadline` (a write's one deadline, which the
 * lock's holder record spends too); {@link FOLDER_UNWRITABLE} when the
 * lock cannot be made because the folder refuses new entries, `null` when
 * the lock is not got by then or cannot be made for any other reason.
 */
export function underSessionPathsLock<T>(
  storeId: string,
  wait: { readonly budgetMs: number; readonly deadline?: number },
  fn: () => T,
): T | typeof FOLDER_UNWRITABLE | null {
  try {
    mkdirSync(dirname(sessionPathsPath(storeId)), { recursive: true, mode: 0o700 });
  } catch {
    return null;
  }
  let release: () => void;
  try {
    release = acquireDirLock(sessionPathsLockTarget(storeId), {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs: wait.budgetMs,
      ...(wait.deadline !== undefined ? { deadline: wait.deadline } : {}),
      label: "transcript path index lock",
      remedy: "retry once the board's index of transcript paths is no longer being written",
    });
  } catch (err) {
    if (err instanceof LockDirectoryRefusedError && UNWRITABLE_FOLDER_CODES.has(err.code)) {
      return FOLDER_UNWRITABLE;
    }
    return null;
  }
  try {
    return fn();
  } finally {
    release();
  }
}

/**
 * Remove the index of the store of `home`: the leave of `private` and the
 * purge of a lost private partition call it. Under the index's lock, waited
 * for within `options.lockWaitMs` (the store's budget when omitted), so a
 * write in flight finishes first or is refused its turn; a lock that stays
 * busy answers `false` and removes nothing, and the caller tries again. The
 * lock is taken even when no file is there yet (review round 2, finding
 * 13): a hook's first write that passed its held check before the
 * partition went still holds the lock and has not renamed its file into
 * place. Only a missing index folder takes no lock and makes none: a
 * writer makes the folder before it takes the lock, which lives there, and
 * asks `held` only under it, by when both callers have the partition's
 * identity file gone. A file in a refused folder (the vault, the store,
 * the view) is removed without a lock, since nothing is written there.
 * And a folder that refuses the lock's entry to this user (`EACCES`,
 * `EPERM`, `EROFS`; review round 3) answers cleared when no file is
 * there: no writer can publish an index into a folder it cannot write.
 * With a file there it answers `false`, since the file cannot be removed
 * either; any other failure of the lock answers `false` as before.
 * Whether none is left; never throws once its view target host is given:
 * without one it refuses by name ({@link ViewTargetHostMissingError})
 * before anything is read.
 */
export function clearSessionPaths(
  home: SessionPathsHome,
  options: SessionPathsClearOptions = {},
): boolean {
  requireViewTargetHost(home.view, "clearSessionPaths");
  try {
    const file = sessionPathsPath(home.storeId);
    if (sessionPathsFolderRefused(home, false)) {
      rmSync(file, { force: true, recursive: true });
      return sessionPathsAbsent(file);
    }
    if (sessionPathsAbsent(dirname(file))) return true;
    const cleared = underSessionPathsLock(
      home.storeId,
      { budgetMs: options.lockWaitMs ?? storeLockWaitMs() },
      (): boolean => {
        rmSync(file, { force: true, recursive: true });
        return sessionPathsAbsent(file);
      },
    );
    // A folder that refuses the lock refuses a writer's index too: with no
    // file there, nothing is left to clear and none can come.
    if (cleared === FOLDER_UNWRITABLE) return sessionPathsAbsent(file);
    return cleared === true;
  } catch {
    return false;
  }
}
