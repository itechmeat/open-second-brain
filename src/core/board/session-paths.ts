/**
 * The device-local index of the transcript paths the session lifecycle was
 * handed (change session-log-profiles, design D5; spec board-dream "The
 * transcript path a hook was handed", "The index is a cache the hooks learn
 * again", "The index leaves with the private partition"):
 * `<device state>/board/session-paths.json`, per session id the absolute
 * transcript path the hook payload named and the time of the event that
 * named it:
 *
 * ```
 * { "schema_version": 1, "sessions": { "<session id>": { "path": "<absolute path>", "at": "<ISO second>" } } }
 * ```
 *
 * Paths, session ids and times only, never the text of a session or of a
 * card. Device-local, never synced (the per-store device state, never the
 * vault or the store): a transcript path is this machine's fact, and a store
 * record would sync it to every device and could never be purged from an
 * append-only shard. Written atomically, with mode 0600 in a `board/` folder
 * of mode 0700 on POSIX.
 *
 * A cache the hooks learn again (unlike the scan ledger, which keeps a copy
 * of what it cannot read): an entry is written when the session has none,
 * when its path differs, or when its stamp is older than
 * {@link SESSION_PATHS_REFRESH_MS}; otherwise the event reads the index and
 * writes nothing. At a write, entries older than
 * {@link SESSION_PATHS_MAX_AGE_MS} are dropped and, past
 * {@link SESSION_PATHS_MAX} sessions, the oldest go first. A file that is
 * present and reads as no index (cannot be parsed, not schema 1, past
 * {@link SESSION_PATHS_FILE_MAX_BYTES}, a folder or a FIFO in its place)
 * reads as empty and is replaced at the next write, since nothing in it
 * cannot be learned again from the next hook event. A relative path is
 * refused: the index offers files by path alone, and a relative one would
 * move with the reader's working folder. A session id, a path or a stamp
 * past its bound ({@link SESSION_PATHS_ID_MAX_BYTES},
 * {@link SESSION_PATHS_PATH_MAX_BYTES}, {@link SESSION_PATHS_AT_MAX_BYTES})
 * is refused on the write and dropped on the load, and the cap holds on
 * the load too, the oldest entries dropped (review round 1, finding 5).
 *
 * Where it lies (review round 1, finding 2): the index is neither read nor
 * written when its resolved folder lies inside the vault, the store or the
 * view folder - the rule the HTML page's publisher refuses its page by
 * (`state-destination.ts`), asked of this folder. The clear still removes
 * such a file, and makes no lock there.
 *
 * One lock (review round 1, finding 3): the read-merge-rename of a write
 * and the removal of the clear each run under the directory lock
 * `<device state>/board/session-paths.lock`
 * ({@link sessionPathsLockTarget}), so two hooks cannot merge the same
 * snapshot and lose one's entry, and a hook that passed its held check
 * before the leave cannot bring the index back after it. The lock is
 * waited for within `lockWaitMs` and never longer: a hook's write takes
 * {@link SESSION_PATHS_HOOK_LOCK_WAIT_MS} and, when the lock is not got by
 * then, is skipped (the hooks learn the path again); the leave waits its
 * store budget and fails when the lock stays busy. Under the lock a write
 * asks `held` again before the rename: a board this machine no longer
 * holds writes nothing. The session lifecycle's `held` reads the store's
 * identity files again (`boardStillHeld` in `read.ts`), not the partitions
 * its store handle was made with, since a leave or a loss may have run
 * between the hook's own check and its turn at the lock.
 *
 * The index leaves with the private partition: `partition-leave.ts` calls
 * {@link clearSessionPaths} from the leave of `private` and from the purge
 * that runs when the partition is lost without the store; the leave
 * refuses to answer a clean leave while the file stays (finding 4), and
 * the purge tries again on its next pass. Every function here is
 * fail-soft: the write and the clear answer `false` on any failure, and
 * none throws into the capture.
 */

import { chmodSync, mkdirSync, rmSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

import { isoSecond } from "../brain/time.ts";
import { atomicWriteText } from "../fs-atomic.ts";
import { acquireDirLock, STORE_LOCK_STALE_MS, storeLockWaitMs } from "../store/local-lock.ts";
import { deviceStateDirFor } from "../store/store-paths.ts";

import { isOwnRegularFile, readOwnRegularFile } from "./regular-file.ts";
import { destinationRefused } from "./state-destination.ts";

/** The schema of the index file; a file of another number reads as empty. */
export const SESSION_PATHS_SCHEMA_VERSION = 1;

/** The most sessions the index holds; at a write past it the oldest go first, and on a load the oldest are dropped. */
export const SESSION_PATHS_MAX = 2000;

/** The most bytes the index file may hold; a larger file reads as no index. */
export const SESSION_PATHS_FILE_MAX_BYTES = 1024 * 1024;

/** The most bytes of a session id the index keeps. */
export const SESSION_PATHS_ID_MAX_BYTES = 256;

/** The most bytes of a transcript path the index keeps. */
export const SESSION_PATHS_PATH_MAX_BYTES = 4096;

/** The most bytes of a stamp the index keeps (an ISO second is twenty; a longer one is not read). */
export const SESSION_PATHS_AT_MAX_BYTES = 64;

/** How long a hook's write waits for the index's lock before it is skipped; never longer. */
export const SESSION_PATHS_HOOK_LOCK_WAIT_MS = 250;

/** How old an entry's stamp may be before the next event of its session rewrites it. */
export const SESSION_PATHS_REFRESH_MS = 24 * 60 * 60_000;

/** How old an entry may be before a write drops it. */
export const SESSION_PATHS_MAX_AGE_MS = 30 * 24 * 60 * 60_000;

/** One indexed session: the absolute transcript path its hook named, and when. */
export interface SessionPathEntry {
  readonly path: string;
  /** The time of the event that named the path, an ISO second. */
  readonly at: string;
}

/** The parsed index: per session id, its entry. */
export interface SessionPaths {
  readonly sessions: Readonly<Record<string, SessionPathEntry>>;
}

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
}

/** How a write waits for the lock, and the board it asks again under it. */
export interface SessionPathsWriteOptions {
  /** Whether this machine still holds the board's private partition; asked once more under the lock, before the rename. */
  readonly held: () => boolean;
  /** Longest wait for the index's lock; {@link SESSION_PATHS_HOOK_LOCK_WAIT_MS} when omitted. */
  readonly lockWaitMs?: number;
}

/** How a clear waits for the lock. */
export interface SessionPathsClearOptions {
  /** Longest wait for the index's lock; the store's budget when omitted. */
  readonly lockWaitMs?: number;
}

const EMPTY: SessionPaths = Object.freeze({ sessions: Object.freeze({}) });

/** `<device state>/board/session-paths.json` of the store `storeId`. */
export function sessionPathsPath(storeId: string): string {
  return join(deviceStateDirFor(storeId), "board", "session-paths.json");
}

/** The target of the index's lock: the lock directory is `<target>.lock`, beside the file. */
export function sessionPathsLockTarget(storeId: string): string {
  return join(deviceStateDirFor(storeId), "board", "session-paths");
}

/** Whether the index's folder lies in the vault, the store or the view folder of `home` (links followed). */
function refused(home: SessionPathsHome): boolean {
  return destinationRefused(
    dirname(sessionPathsPath(home.storeId)),
    home.storeRoot,
    home.vault,
    home.configPath,
  );
}

function fits(value: string, maxBytes: number): boolean {
  return value.length > 0 && Buffer.byteLength(value, "utf8") <= maxBytes;
}

function entryOf(id: string, value: unknown): SessionPathEntry | null {
  if (!fits(id, SESSION_PATHS_ID_MAX_BYTES)) return null;
  if (typeof value !== "object" || value === null) return null;
  const { path, at } = value as { path?: unknown; at?: unknown };
  if (typeof path !== "string" || !isAbsolute(path) || typeof at !== "string") return null;
  if (!fits(path, SESSION_PATHS_PATH_MAX_BYTES) || !fits(at, SESSION_PATHS_AT_MAX_BYTES))
    return null;
  if (Number.isNaN(Date.parse(at))) return null;
  return { path, at };
}

const stampOf = (entry: SessionPathEntry): number => Date.parse(entry.at);

/** The entries that survive the cap, the oldest dropped first. */
function capped(sessions: Record<string, SessionPathEntry>): Record<string, SessionPathEntry> {
  const ids = Object.keys(sessions);
  if (ids.length <= SESSION_PATHS_MAX) return sessions;
  const dropped = new Set(
    ids
      .toSorted((a, b) => stampOf(sessions[a]!) - stampOf(sessions[b]!) || (a < b ? -1 : 1))
      .slice(0, ids.length - SESSION_PATHS_MAX),
  );
  const kept: Record<string, SessionPathEntry> = {};
  for (const id of ids) if (!dropped.has(id)) kept[id] = sessions[id]!;
  return kept;
}

/**
 * The parsed index file at `path`: `null` when it is no regular file of
 * its own name (a link, a FIFO, a folder), past its size bound, or cannot
 * be read or parsed. `sessions` must be a plain object; an entry whose id,
 * path or stamp runs past its bound is dropped.
 */
function parseIndex(path: string): SessionPaths | null {
  const text = readOwnRegularFile(path, SESSION_PATHS_FILE_MAX_BYTES, { whole: true });
  if (text === null) return null;
  try {
    const value = JSON.parse(text) as { schema_version?: unknown; sessions?: unknown };
    if (value.schema_version !== SESSION_PATHS_SCHEMA_VERSION) return null;
    if (
      typeof value.sessions !== "object" ||
      value.sessions === null ||
      Array.isArray(value.sessions)
    ) {
      return null;
    }
    const sessions: Record<string, SessionPathEntry> = {};
    for (const [id, raw] of Object.entries(value.sessions)) {
      const entry = entryOf(id, raw);
      if (entry !== null) sessions[id] = entry;
    }
    return { sessions: capped(sessions) };
  } catch {
    return null;
  }
}

/** Whether nothing is at `path`: only a `stat` that answers "no such file" says so. */
function absent(path: string): boolean {
  try {
    statSync(path);
    return false;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/**
 * Run `fn` under the index's lock of `storeId`, waited for within
 * `budgetMs`; `null` when the lock is not got by then or cannot be made.
 */
function underLock<T>(storeId: string, budgetMs: number, fn: () => T): T | null {
  try {
    mkdirSync(dirname(sessionPathsPath(storeId)), { recursive: true, mode: 0o700 });
  } catch {
    return null;
  }
  let release: () => void;
  try {
    release = acquireDirLock(sessionPathsLockTarget(storeId), {
      staleMs: STORE_LOCK_STALE_MS,
      budgetMs,
      label: "transcript path index lock",
      remedy: "retry once the board's index of transcript paths is no longer being written",
    });
  } catch {
    return null;
  }
  try {
    return fn();
  } finally {
    release();
  }
}

/**
 * The index of the store of `home`: empty when the file is absent or reads
 * as no index (the hooks learn it again), and when its folder lies in the
 * vault, the store or the view folder; never a throw.
 */
export function readSessionPaths(home: SessionPathsHome): SessionPaths {
  try {
    if (refused(home)) return EMPTY;
    const path = sessionPathsPath(home.storeId);
    return absent(path) ? EMPTY : (parseIndex(path) ?? EMPTY);
  } catch {
    return EMPTY;
  }
}

/**
 * Take the group's and others' bits off the mode of `dir`, keeping the
 * owner's as they are (POSIX). The scan ledger's own rule, repeated here so
 * this module stays a leaf beside it.
 */
function narrowToOwner(dir: string): void {
  if (process.platform === "win32") return;
  const mode = statSync(dir).mode & 0o777;
  if ((mode & 0o077) !== 0) chmodSync(dir, mode & 0o700);
}

/**
 * Keep `path` as the transcript path of session `sessionId` of the store
 * of `home`, stamped at `now`: written when the session has no entry, when
 * its path differs or when its stamp is older than
 * {@link SESSION_PATHS_REFRESH_MS}; otherwise the index is read and left
 * as it is. A relative `path`, or one past its bound, is refused, as is a
 * session id past its. The whole read-merge-rename runs under the index's
 * lock, waited for within `options.lockWaitMs`; `options.held` is asked
 * again under the lock before the rename. Whether the file was written;
 * never throws.
 */
export function recordSessionTranscriptPath(
  home: SessionPathsHome,
  sessionId: string,
  path: string,
  now: Date = new Date(),
  options: SessionPathsWriteOptions,
): boolean {
  if (!isAbsolute(path)) return false;
  if (!fits(sessionId, SESSION_PATHS_ID_MAX_BYTES) || !fits(path, SESSION_PATHS_PATH_MAX_BYTES)) {
    return false;
  }
  try {
    if (refused(home)) return false;
    const storeId = home.storeId;
    const file = sessionPathsPath(storeId);
    const stamp = isoSecond(now);
    const written = underLock(
      storeId,
      options.lockWaitMs ?? SESSION_PATHS_HOOK_LOCK_WAIT_MS,
      (): boolean => {
        const current = absent(file) ? {} : (parseIndex(file)?.sessions ?? {});
        const kept = current[sessionId];
        if (kept !== undefined && kept.path === path) {
          if (now.getTime() - stampOf(kept) < SESSION_PATHS_REFRESH_MS) return false;
        }
        const sessions: Record<string, SessionPathEntry> = {};
        for (const [id, entry] of Object.entries(current)) {
          if (now.getTime() - stampOf(entry) > SESSION_PATHS_MAX_AGE_MS) continue;
          sessions[id] = entry;
        }
        sessions[sessionId] = { path, at: stamp };
        const dir = dirname(file);
        narrowToOwner(dir);
        const ordered: Record<string, SessionPathEntry> = {};
        for (const id of Object.keys(capped(sessions)).toSorted()) ordered[id] = sessions[id]!;
        const text = `${JSON.stringify(
          { schema_version: SESSION_PATHS_SCHEMA_VERSION, sessions: ordered },
          null,
          2,
        )}\n`;
        // The board is asked again under the lock: a leave that ran since
        // the caller's check must not be undone by this rename.
        if (!options.held()) return false;
        // Something that is no file of its own name at the file's place (a
        // folder, a FIFO) reads as no index and goes before the rename.
        if (!absent(file) && !isOwnRegularFile(file))
          rmSync(file, { force: true, recursive: true });
        atomicWriteText(file, text);
        return true;
      },
    );
    return written === true;
  } catch {
    return false;
  }
}

/**
 * Remove the index of the store of `home`: the leave of `private` and the
 * purge of a lost private partition call it. Under the index's lock, waited
 * for within `options.lockWaitMs` (the store's budget when omitted), so a
 * write in flight finishes first or is refused its turn; a lock that stays
 * busy answers `false` and removes nothing, and the caller tries again. A
 * file in a refused folder (the vault, the store, the view) is removed
 * without a lock, since nothing is written there. Whether none is left;
 * never throws.
 */
export function clearSessionPaths(
  home: SessionPathsHome,
  options: SessionPathsClearOptions = {},
): boolean {
  try {
    const file = sessionPathsPath(home.storeId);
    if (refused(home)) {
      rmSync(file, { force: true, recursive: true });
      return absent(file);
    }
    if (absent(file)) return true;
    const cleared = underLock(
      home.storeId,
      options.lockWaitMs ?? storeLockWaitMs(),
      (): boolean => {
        rmSync(file, { force: true, recursive: true });
        return absent(file);
      },
    );
    return cleared === true;
  } catch {
    return false;
  }
}
