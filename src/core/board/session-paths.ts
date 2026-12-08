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
 * present and cannot be parsed reads as empty and is replaced at the next
 * write, since nothing in it cannot be learned again from the next hook
 * event. A relative path is refused: the index offers files by path alone,
 * and a relative one would move with the reader's working folder.
 *
 * The index leaves with the private partition: `partition-leave.ts` calls
 * {@link clearSessionPaths} from the leave of `private` and from the purge
 * that runs when the partition is lost without the store. Every function
 * here is fail-soft: the write answers `false` and the clear answers
 * `false` on any failure, and none throws into the capture.
 */

import { chmodSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

import { atomicWriteText } from "../fs-atomic.ts";
import { deviceStateDirFor } from "../store/store-paths.ts";

/** The schema of the index file; a file of another number reads as empty. */
export const SESSION_PATHS_SCHEMA_VERSION = 1;

/** The most sessions the index holds; at a write past it, the oldest go first. */
export const SESSION_PATHS_MAX = 2000;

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

/** `now` as an ISO second (`YYYY-MM-DDTHH:MM:SSZ`), the index's stamp. */
function isoSecond(now: Date): string {
  return `${now.toISOString().slice(0, 19)}Z`;
}

/** The parsed index: per session id, its entry. */
export interface SessionPaths {
  readonly sessions: Readonly<Record<string, SessionPathEntry>>;
}

const EMPTY: SessionPaths = Object.freeze({ sessions: Object.freeze({}) });

/** `<device state>/board/session-paths.json` of the store `storeId`. */
export function sessionPathsPath(storeId: string): string {
  return join(deviceStateDirFor(storeId), "board", "session-paths.json");
}

function entryOf(value: unknown): SessionPathEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const { path, at } = value as { path?: unknown; at?: unknown };
  if (typeof path !== "string" || !isAbsolute(path) || typeof at !== "string") return null;
  if (Number.isNaN(Date.parse(at))) return null;
  return { path, at };
}

/** The parsed index file at `path`; `null` when it cannot be read or parsed. */
function parseIndex(path: string): SessionPaths | null {
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as {
      schema_version?: unknown;
      sessions?: unknown;
    };
    if (value.schema_version !== SESSION_PATHS_SCHEMA_VERSION) return null;
    if (typeof value.sessions !== "object" || value.sessions === null) return null;
    const sessions: Record<string, SessionPathEntry> = {};
    for (const [id, raw] of Object.entries(value.sessions)) {
      const entry = entryOf(raw);
      if (entry === null) continue;
      sessions[id] = entry;
    }
    return { sessions };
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
 * The index of the store `storeId`: empty when the file is absent or cannot
 * be read or parsed (the hooks learn it again), never a throw.
 */
export function readSessionPaths(storeId: string): SessionPaths {
  try {
    const path = sessionPathsPath(storeId);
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
 * `storeId`, stamped at `now`: written when the session has no entry, when
 * its path differs or when its stamp is older than
 * {@link SESSION_PATHS_REFRESH_MS}; otherwise the index is read and left
 * as it is. A relative `path` is refused. Whether the file was written;
 * never throws.
 */
export function recordSessionTranscriptPath(
  storeId: string,
  sessionId: string,
  path: string,
  now: Date = new Date(),
): boolean {
  if (!isAbsolute(path)) return false;
  try {
    const file = sessionPathsPath(storeId);
    const current = absent(file) ? {} : (parseIndex(file)?.sessions ?? {});
    const kept = current[sessionId];
    const stamp = isoSecond(now);
    if (kept !== undefined && kept.path === path) {
      const age = now.getTime() - Date.parse(kept.at);
      if (age < SESSION_PATHS_REFRESH_MS) return false;
    }
    const at = (entry: SessionPathEntry): number => Date.parse(entry.at);
    const sessions: Record<string, SessionPathEntry> = {};
    for (const [id, entry] of Object.entries(current)) {
      if (now.getTime() - at(entry) > SESSION_PATHS_MAX_AGE_MS) continue;
      sessions[id] = entry;
    }
    sessions[sessionId] = { path, at: stamp };
    const ids = Object.keys(sessions);
    if (ids.length > SESSION_PATHS_MAX) {
      const dropped = new Set(
        ids
          .toSorted((a, b) => at(sessions[a]!) - at(sessions[b]!) || (a < b ? -1 : 1))
          .slice(0, ids.length - SESSION_PATHS_MAX),
      );
      for (const id of dropped) delete sessions[id];
    }
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    narrowToOwner(dirname(file));
    const ordered: Record<string, SessionPathEntry> = {};
    for (const id of Object.keys(sessions).toSorted()) ordered[id] = sessions[id]!;
    const text = `${JSON.stringify(
      { schema_version: SESSION_PATHS_SCHEMA_VERSION, sessions: ordered },
      null,
      2,
    )}\n`;
    atomicWriteText(file, text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove the index of the store `storeId`: the leave of `private` and the
 * purge of a lost private partition call it. Whether none is left; never
 * throws.
 */
export function clearSessionPaths(storeId: string): boolean {
  try {
    rmSync(sessionPathsPath(storeId), { force: true });
    return true;
  } catch {
    return false;
  }
}
