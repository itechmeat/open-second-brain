/**
 * A SQLite database on disk is a set of files: the main file and the
 * siblings SQLite keeps beside it under the same name - the write-ahead
 * log (`-wal`) and its index (`-shm`) in WAL mode, the rollback journal
 * (`-journal`) in DELETE mode. A sibling belongs to the main file whose
 * name it carries, and SQLite finds it by that name alone: a `-wal` left
 * at a path when another database is renamed there is replayed into the
 * newcomer on its next open (committed frames of a writer killed before a
 * checkpoint are exactly that), and a hot `-journal` is rolled back over
 * it. Either corrupts the database that now holds the name.
 *
 * So every place that renames one database over another moves the whole
 * set, through the two functions here, in an order that keeps the live
 * path consistent at every instant a crash can stop it: the live path
 * never holds a main file without its own siblings. Parking the live
 * database moves its main file first and its siblings after (a crash in
 * between leaves siblings with no main file at the live path, and the
 * main file at the parked path, which the crash restore moves back next
 * to them); bringing a parked database back moves the siblings first and
 * the main file last, for the same reason.
 */

import { existsSync } from "node:fs";

import { renameWithRetry, unlinkWithRetry, type RenameRetrySeams } from "./fs-atomic.ts";

/** The files SQLite keeps beside a database, as suffixes of its name. */
export const SQLITE_SIBLING_SUFFIXES: ReadonlyArray<string> = Object.freeze([
  "-wal",
  "-shm",
  "-journal",
]);

/** The siblings present beside `path` (full paths). */
export function sqliteSiblingsPresent(path: string): string[] {
  return SQLITE_SIBLING_SUFFIXES.map((suffix) => path + suffix).filter((p) => existsSync(p));
}

/** Journals that can replay data into the main database at `path`. */
export function sqliteJournalsPresent(path: string): string[] {
  return [`${path}-wal`, `${path}-journal`].filter((p) => existsSync(p));
}

/**
 * Thrown when a set could not be moved. The files already moved were moved
 * back unless {@link SqliteFileSetMoveError.stranded} names some: those
 * stayed at the destination, the main file among them whenever one of its
 * siblings could not be brought back (a main file back at its name without
 * its `-wal` would lose the commits in that log).
 */
export class SqliteFileSetMoveError extends Error {
  constructor(
    message: string,
    /** The file whose move failed. */
    readonly failedPath: string,
    /** Files left at the destination by an undo that could not finish. */
    readonly stranded: ReadonlyArray<string>,
    options?: { readonly cause?: unknown },
  ) {
    super(message, options);
    this.name = "SqliteFileSetMoveError";
  }
}

/**
 * Move the set at `from` to `to` in the given order. When one move fails,
 * the moves already made are undone siblings first and the main file last,
 * and the main file only when every sibling came back: a sibling that
 * cannot be moved back keeps the main file at the destination with it,
 * and the error names what stayed there. A sibling that is gone by the
 * time it is moved is skipped ({@link siblingWentAway}).
 */
function moveInOrder(
  from: string,
  to: string,
  suffixes: ReadonlyArray<string>,
  seams: RenameRetrySeams | undefined,
  beforeRename?: () => void,
): void {
  const moved: string[] = [];
  for (const suffix of suffixes) {
    if (!existsSync(from + suffix)) continue;
    try {
      renameWithRetry(from + suffix, to + suffix, seams, beforeRename);
      moved.push(suffix);
    } catch (err) {
      if (siblingWentAway(from + suffix, suffix, err)) continue;
      const stranded = undoMoves(from, to, moved, seams, beforeRename);
      const strandedText = stranded.map((s) => `${to + s.suffix} (${s.reason})`);
      throw new SqliteFileSetMoveError(
        `could not move ${from + suffix} to ${to + suffix}: ${errorText(err)}` +
          (stranded.length > 0
            ? `; these could not be moved back and stay at: ${strandedText.join(", ")}`
            : moved.length > 0
              ? "; the files already moved were moved back"
              : ""),
        from + suffix,
        stranded.map((s) => to + s.suffix),
        { cause: err },
      );
    }
  }
}

/**
 * True when the move of sibling `path` failed only because the sibling is
 * gone: SQLite deletes a database's `-shm` and `-wal` when its last
 * connection closes, after checkpointing every commit in the log into the
 * main file (through the handle it holds, so into the main file wherever
 * it was renamed), and a rollback `-journal` when its transaction ends. A
 * reader in another process closing between the presence check and the
 * rename is that case: nothing is left to move and no commit is lost. The
 * main file is never skipped this way.
 */
function siblingWentAway(path: string, suffix: string, err: unknown): boolean {
  return (
    suffix !== "" && (err as NodeJS.ErrnoException | null)?.code === "ENOENT" && !existsSync(path)
  );
}

/** Undo `moved` (suffixes moved from `from` to `to`); returns what stayed at `to`. */
function undoMoves(
  from: string,
  to: string,
  moved: ReadonlyArray<string>,
  seams: RenameRetrySeams | undefined,
  beforeRename?: () => void,
): Array<{ readonly suffix: string; readonly reason: string }> {
  const stranded: Array<{ suffix: string; reason: string }> = [];
  for (const suffix of moved.filter((s) => s !== "").toReversed()) {
    try {
      renameWithRetry(to + suffix, from + suffix, seams, beforeRename);
    } catch (undoErr) {
      stranded.push({ suffix, reason: errorText(undoErr) });
    }
  }
  if (!moved.includes("")) return stranded;
  if (stranded.length > 0) {
    stranded.push({ suffix: "", reason: "kept with its journal" });
    return stranded;
  }
  try {
    renameWithRetry(to, from, seams, beforeRename);
  } catch (undoErr) {
    stranded.push({ suffix: "", reason: errorText(undoErr) });
  }
  return stranded;
}

/**
 * Move the live database at `live` and its siblings aside to `parked`:
 * main file first. Whatever was at `parked` before must have been
 * discarded by the caller (a sibling left there would be adopted by the
 * parked main file). A missing main file moves nothing but the siblings.
 */
export function parkSqliteFileSet(
  live: string,
  parked: string,
  seams?: RenameRetrySeams,
  beforeRename?: () => void,
): void {
  moveInOrder(live, parked, ["", ...SQLITE_SIBLING_SUFFIXES], seams, beforeRename);
}

/**
 * Move a parked database and its siblings back to `live`: siblings first,
 * main file last.
 */
export function unparkSqliteFileSet(
  parked: string,
  live: string,
  seams?: RenameRetrySeams,
  beforeRename?: () => void,
): void {
  moveInOrder(parked, live, [...SQLITE_SIBLING_SUFFIXES, ""], seams, beforeRename);
}

/**
 * Delete the database at `path` with its siblings: siblings first and the
 * main file last. A failure part way can leave the main file without a
 * sibling already deleted (its `-wal`, and the commits in it), so the
 * first failure (ENOENT is not one) is thrown and the caller treats what
 * is left at `path` as incomplete, never as a database to open. The main
 * file is never deleted first: a `-wal` left behind would be replayed
 * into the next database created at `path`.
 */
export function discardSqliteFileSet(
  path: string,
  seams?: RenameRetrySeams,
  beforeUnlink?: () => void,
): void {
  for (const target of [...SQLITE_SIBLING_SUFFIXES.map((s) => path + s), path]) {
    try {
      unlinkWithRetry(target, seams, beforeUnlink);
    } catch (err) {
      if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") continue;
      throw err;
    }
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/*
 * The set of the search index: the files its store layer itself keeps
 * beside the store file, as one closed list. It is the one definition the
 * snapshot restore's Brain swap (`snapshots/snapshot.ts`), the claim of
 * the search index by the store migration and the writers of those files
 * (`search/build-progress.ts`, `search/store/lifecycle.ts`) read, so a
 * suffix the store layer adds is added here once and all follow it.
 */

/**
 * True where the filesystem compares names without case by default
 * (APFS, HFS+, NTFS), so `Index.sqlite` and `index.sqlite` are one file.
 */
export function foldsCase(platform: NodeJS.Platform): boolean {
  return platform === "darwin" || platform === "win32";
}

/** `name` as the platform compares it. */
export function compareKey(name: string, platform: NodeJS.Platform): string {
  return foldsCase(platform) ? name.toLowerCase() : name;
}

/**
 * The database files the store layer keeps beside the store, as suffixes
 * of its name: the store itself, the reindex staging file (`.new`), the
 * parked previous index (`.bak`, also the restore's outgoing store, and
 * `.old`).
 */
const STORE_DATABASE_SUFFIXES: ReadonlyArray<string> = Object.freeze(["", ".new", ".bak", ".old"]);

/**
 * The progress a running rebuild records beside the store
 * (`build-progress.ts`): a plain file, never journaled.
 */
export const STORE_BUILD_PROGRESS_SUFFIX = ".building.json";

/**
 * A search reading a running rebuild's staging file announces itself with
 * a file `<store>.building.reader-<pid>-<8 hex>` for as long as it holds
 * the file (`build-progress.ts`).
 */
export const STORE_BUILD_READER_PREFIX = ".building.reader-";

/** {@link STORE_BUILD_READER_PREFIX} with its pid and random tail. */
const STORE_BUILD_READER_PATTERN = /^\.building\.reader-\d+-[0-9a-f]{8}$/u;

/**
 * The durable record a swap writes before it parks the store
 * (`store/lifecycle.ts`, `writeParkMarker`): a plain file, never journaled.
 */
export const STORE_PARK_MARKER_SUFFIX = ".parking";

/** The writer lock `proper-lockfile` takes on the store: a directory. */
const STORE_LOCK_SUFFIX = ".lock";

/** The lock a rebuild's write opens take on its staging file (`.new`): a directory. */
const STAGING_LOCK_SUFFIX = ".new.lock";

/** The restore's staged store: `<store>.restore-<pid>-<8 hex>`. */
const STAGED_STORE_PATTERN = /^\.restore-\d+-[0-9a-f]{8}$/u;

/**
 * True for a top-level `Brain/` entry that belongs to the store named
 * `base` when the store sits directly under `Brain/`. A closed list, so a
 * note or directory that merely starts with the store's name is restored
 * like any other entry:
 *
 *   - the store and each database file the store layer derives from it
 *     (`.new`, `.bak`, `.old`), each with its journals (`-wal`, `-shm`,
 *     `-journal`);
 *   - the restore's staged store (`.restore-<pid>-<hex>`) with its
 *     journals;
 *   - the park record a swap writes before it moves the store aside
 *     (`.parking`);
 *   - the progress file of a running rebuild (`.building.json`) and the
 *     files of the searches reading its staging file
 *     (`.building.reader-<pid>-<hex>`);
 *   - the writer lock directories: the store's (`.lock`) and the one a
 *     rebuild takes on its staging file (`.new.lock`), the only
 *     directories in the family.
 *
 * Names compare without case where the platform folds it. A suffix the
 * store layer adds later must be listed here; until it is, the Brain swap
 * treats that file as Brain content.
 */
export function isStoreFamilyEntry(
  name: string,
  base: string,
  isDirectory: boolean,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const key = compareKey(name, platform);
  const stem = compareKey(base, platform);
  if (!key.startsWith(stem)) return false;
  const suffix = key.slice(stem.length);
  if (isDirectory) return suffix === STORE_LOCK_SUFFIX || suffix === STAGING_LOCK_SUFFIX;
  if (
    suffix === STORE_BUILD_PROGRESS_SUFFIX ||
    suffix === STORE_PARK_MARKER_SUFFIX ||
    STORE_BUILD_READER_PATTERN.test(suffix)
  )
    return true;
  // At most one journal suffix comes off: `-wal-shm` is not a journal.
  const journal = SQLITE_SIBLING_SUFFIXES.find((j) => suffix.endsWith(j));
  const file = journal === undefined ? suffix : suffix.slice(0, -journal.length);
  return STORE_DATABASE_SUFFIXES.includes(file) || STAGED_STORE_PATTERN.test(file);
}
