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
 * {@link SESSION_PATHS_MAX} sessions, the oldest go first; the oldest go
 * first too until the text fits {@link SESSION_PATHS_FILE_MAX_BYTES}, so the
 * writer never leaves a file its own reader refuses (review round 2,
 * finding 14). A file that is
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
 * before the leave cannot bring the index back after it; the clear takes
 * the lock even when no file is there yet, since a first write may hold it
 * before its rename (review round 2, finding 13), except in a folder that
 * refuses the lock's entry, where no write can land either (review round
 * 3). A write has one deadline,
 * {@link SESSION_PATHS_HOOK_BUDGET_MS} from its call for a hook (review
 * round 2, finding 15): the lock's wait, the lock's holder record and the
 * publication spend what is left of it, and once it has passed nothing
 * more starts and the write is skipped (the hooks learn the path again).
 * The leave waits its store budget and fails when the lock stays busy.
 * Under the lock a write asks `held` again before the rename: a board this
 * machine no longer holds writes nothing. The session lifecycle's `held`
 * reads the store's identity files again (`boardStillHeld` in `read.ts`),
 * not the partitions its store handle was made with, since a leave or a
 * loss may have run between the hook's own check and its turn at the lock.
 *
 * What the index protects against (change session-log-profiles, design,
 * "Threat model"): it is a 0600 file of this user's device state, written
 * only by hooks that run as this user. A process that can forge a hook
 * event or write the file already reads every file of that user, so the
 * checks here and in the dream's reader are defence in depth against
 * mistakes, not a boundary against a same-user attacker.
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
import { LockDirectoryRefusedError } from "../fs-lock.ts";
import { requireViewTargetHost, type ViewTargetHost } from "../paths/index.ts";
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

/**
 * The one deadline of a hook's write of the index, taken at its call: the
 * wait for the lock, the lock's holder record and the publication all spend
 * what is left of it, and once it has passed no further step starts and the
 * write is skipped (review round 2, finding 15). A step already running when
 * it passes (one rename, one `fsync`) is not cut short.
 */
export const SESSION_PATHS_HOOK_BUDGET_MS = 250;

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
  /** The view target resolution this machine supplies from its caller. */
  readonly view: ViewTargetHost;
}

/** How long a write may take, and the board it asks again under the lock. */
export interface SessionPathsWriteOptions {
  /** Whether this machine still holds the board's private partition; asked once more under the lock, before the rename. */
  readonly held: () => boolean;
  /**
   * The write's one deadline, in milliseconds from its call: the lock's
   * wait, its holder record and the publication spend what is left of it,
   * and past it the write is skipped; {@link SESSION_PATHS_HOOK_BUDGET_MS}
   * when omitted.
   */
  readonly budgetMs?: number;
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

/**
 * Whether the index's folder lies in the vault, the store or the view
 * folder of `home` (links followed). A read and a write ask it
 * `failClosed`: with a machine config that cannot be read, where the view
 * folder lies is unknown, and the index is neither read nor written. The
 * clear does not: a refused folder is cleared without the lock, and a
 * broken config must not take the leave's lock away from it.
 */
function refused(home: SessionPathsHome, failClosed: boolean): boolean {
  return destinationRefused(
    dirname(sessionPathsPath(home.storeId)),
    home.storeRoot,
    home.vault,
    home.configPath,
    home.view,
    { failClosed },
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

/** The ids of `sessions`, the oldest first: by stamp, then by id. */
function oldestFirst(sessions: Record<string, SessionPathEntry>): string[] {
  return Object.keys(sessions).toSorted(
    (a, b) => stampOf(sessions[a]!) - stampOf(sessions[b]!) || (a < b ? -1 : 1),
  );
}

/** The entries that survive the cap, the oldest dropped first. */
function capped(sessions: Record<string, SessionPathEntry>): Record<string, SessionPathEntry> {
  const ids = Object.keys(sessions);
  if (ids.length <= SESSION_PATHS_MAX) return sessions;
  const dropped = new Set(oldestFirst(sessions).slice(0, ids.length - SESSION_PATHS_MAX));
  const kept: Record<string, SessionPathEntry> = {};
  for (const id of ids) if (!dropped.has(id)) kept[id] = sessions[id]!;
  return kept;
}

/** The index file's text of `sessions`, the ids in order. */
function serialized(sessions: Record<string, SessionPathEntry>): string {
  const ordered: Record<string, SessionPathEntry> = {};
  for (const id of Object.keys(sessions).toSorted()) ordered[id] = sessions[id]!;
  return `${JSON.stringify(
    { schema_version: SESSION_PATHS_SCHEMA_VERSION, sessions: ordered },
    null,
    2,
  )}\n`;
}

/** The bytes one entry takes in {@link serialized}'s text beside others: its block and the `,\n` after it. */
function entryBytes(id: string, entry: SessionPathEntry): number {
  return (
    Buffer.byteLength(
      `    ${JSON.stringify(id)}: {\n      "path": ${JSON.stringify(entry.path)},\n` +
        `      "at": ${JSON.stringify(entry.at)}\n    }`,
      "utf8",
    ) + 2
  );
}

/**
 * The file's text of `sessions` within the cap and within the reader's
 * byte bound ({@link SESSION_PATHS_FILE_MAX_BYTES}): past either the oldest
 * entries go first, so the writer never leaves a file its own reader would
 * refuse and the next write would replace with one entry (review round 2,
 * finding 14). Entries are dropped by their own size until the text fits,
 * and the text is measured again after each round.
 */
function fittedText(all: Record<string, SessionPathEntry>): string {
  const sessions = { ...capped(all) };
  let text = serialized(sessions);
  let over = Buffer.byteLength(text, "utf8") - SESSION_PATHS_FILE_MAX_BYTES;
  const order = oldestFirst(sessions);
  let next = 0;
  while (over > 0 && next < order.length) {
    let freed = 0;
    do {
      const id = order[next]!;
      next += 1;
      freed += entryBytes(id, sessions[id]!);
      delete sessions[id];
    } while (freed < over && next < order.length);
    text = serialized(sessions);
    over = Buffer.byteLength(text, "utf8") - SESSION_PATHS_FILE_MAX_BYTES;
  }
  return text;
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

/** The codes of a folder that refuses this user new entries (permissions, a read-only mount). */
const UNWRITABLE_FOLDER_CODES: ReadonlySet<string> = new Set(["EACCES", "EPERM", "EROFS"]);

/**
 * What {@link underLock} answers when the lock cannot be made because the
 * index folder refuses new entries ({@link UNWRITABLE_FOLDER_CODES}): no
 * writer can publish an index into that folder either.
 */
const FOLDER_UNWRITABLE: unique symbol = Symbol("index folder unwritable");

/**
 * Run `fn` under the index's lock of `storeId`, waited for within
 * `budgetMs` and never past `deadline` (a write's one deadline, which the
 * lock's holder record spends too); {@link FOLDER_UNWRITABLE} when the
 * lock cannot be made because the folder refuses new entries, `null` when
 * the lock is not got by then or cannot be made for any other reason.
 */
function underLock<T>(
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
 * The index of the store of `home`: empty when the file is absent or reads
 * as no index (the hooks learn it again), and when its folder lies in the
 * vault, the store or the view folder; never a throw once its view target
 * host is given: without one it refuses by name
 * ({@link ViewTargetHostMissingError}) before anything is read.
 */
export function readSessionPaths(home: SessionPathsHome): SessionPaths {
  requireViewTargetHost(home.view, "readSessionPaths");
  try {
    if (refused(home, true)) return EMPTY;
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
 * lock; `options.held` is asked again under the lock before the rename.
 * One deadline, `options.budgetMs` from the call, bounds the lock's wait,
 * its holder record and the publication; once it has passed nothing more
 * starts and the write is skipped. The text never passes the reader's byte
 * bound: the oldest entries go first. Whether the file was written; never
 * throws once its view target host is given: without one it refuses by
 * name ({@link ViewTargetHostMissingError}) before anything is read.
 */
export function recordSessionTranscriptPath(
  home: SessionPathsHome,
  sessionId: string,
  path: string,
  now: Date = new Date(),
  options: SessionPathsWriteOptions,
): boolean {
  requireViewTargetHost(home.view, "recordSessionTranscriptPath");
  const deadline = Date.now() + (options.budgetMs ?? SESSION_PATHS_HOOK_BUDGET_MS);
  const passed = (): boolean => Date.now() >= deadline;
  if (!isAbsolute(path)) return false;
  if (!fits(sessionId, SESSION_PATHS_ID_MAX_BYTES) || !fits(path, SESSION_PATHS_PATH_MAX_BYTES)) {
    return false;
  }
  try {
    if (refused(home, true)) return false;
    const storeId = home.storeId;
    const file = sessionPathsPath(storeId);
    const stamp = isoSecond(now);
    const written = underLock(
      storeId,
      { budgetMs: deadline - Date.now(), deadline },
      (): boolean => {
        // The lock's wait and its holder record may have spent the time.
        if (passed()) return false;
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
        const text = fittedText(sessions);
        // The board is asked again under the lock: a leave that ran since
        // the caller's check must not be undone by this rename.
        if (!options.held()) return false;
        if (passed()) return false;
        // Something that is no file of its own name at the file's place (a
        // folder, a FIFO) reads as no index and goes before the rename.
        if (!absent(file) && !isOwnRegularFile(file))
          rmSync(file, { force: true, recursive: true });
        // The rename is not started once the deadline has passed (a slow
        // temporary file), and a sharing violation is retried only until it.
        atomicWriteText(file, text, { deadline: { at: deadline } });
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
    if (refused(home, false)) {
      rmSync(file, { force: true, recursive: true });
      return absent(file);
    }
    if (absent(dirname(file))) return true;
    const cleared = underLock(
      home.storeId,
      { budgetMs: options.lockWaitMs ?? storeLockWaitMs() },
      (): boolean => {
        rmSync(file, { force: true, recursive: true });
        return absent(file);
      },
    );
    // A folder that refuses the lock refuses a writer's index too: with no
    // file there, nothing is left to clear and none can come.
    if (cleared === FOLDER_UNWRITABLE) return absent(file);
    return cleared === true;
  } catch {
    return false;
  }
}
