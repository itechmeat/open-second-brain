/**
 * File handling of view pages for the render protocol (design D7 "No
 * silent loss"): read a page, find the conflict copies a sync tool made of
 * it, and replace it with a new render so that the bytes it replaces are
 * always captured.
 *
 * Replacing a page:
 *
 *  1. the new text goes to a temp file beside the page;
 *  2. the page is read once more; if it changed since the writer checked
 *     it, nothing is replaced and the caller starts over;
 *  3. the page is renamed away to a second temp name. A rename is atomic,
 *     so this captures exactly the bytes that were on disk at that
 *     instant, including an edit a sync tool delivered after step 2;
 *  4. the temp file is linked to the page name, which fails when a sync
 *     tool created the page again in the instant between 3 and 4: that
 *     file is then left as it is and the caller starts over. Where the
 *     filesystem has no hard links, an exclusive write, flushed to disk,
 *     puts the page in place, failing the same way; any other failure
 *     leaves no partial page and puts the captured page back;
 *  5. the temp file is removed, and the captured bytes are returned so the
 *     caller can keep them and ingest an edit they carry; the captured file
 *     is removed only once the caller has stored them.
 *
 * Temp names start with {@link VIEW_TEMP_PREFIX}; they exist for
 * milliseconds, and a sync setup should ignore them.
 */

import { STORE_VAULT_DIR } from "../fs/index.ts";
import { isLockedPageFile, lockedPagesUnder } from "../fs-atomic.ts";
import { READ_NO_FOLLOW_FLAGS, sameDevIno } from "../fs/index.ts";
import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  copyFileSync,
  existsSync,
  lstatSync,
  fstatSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  renameSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import type { BigIntStats } from "node:fs";
import { basename, dirname, extname, join } from "node:path";

import { syncConflictOriginalName } from "../brain/ledger-shards.ts";
import { NO_LINK_CODES } from "../store/blobs.ts";
import { VIEW_PAGE_EXT } from "../paths/index.ts";
import { VIEW_TEMP_PREFIX } from "./constants.ts";

/** A page name that is not a regular file (a symbolic link, a folder): never read through. */
export class NotAPageFileError extends Error {
  readonly code = "ENOTPAGE";
  constructor(path: string) {
    super(`not a regular file, left alone: ${path}`);
    this.name = "NotAPageFileError";
  }
}

/** Open errors of `O_NOFOLLOW` on a symbolic link (`EMLINK` on FreeBSD). */
const LINK_REFUSED_CODES: ReadonlySet<string> = new Set(["ELOOP", "EMLINK"]);

/**
 * The bytes of the regular file at `path`, never following a symbolic
 * link: a sync tool or another process may put a link under a page name
 * after the path was checked. The `lstat` check refuses a link on every
 * platform; where the platform has `O_NOFOLLOW` the open refuses one too,
 * and the opened descriptor is checked again, so a link or a folder
 * swapped in between is never read through.
 */
function readRegular(path: string): Buffer {
  if (!lstatSync(path).isFile()) throw new NotAPageFileError(path);
  let fd: number;
  try {
    fd = openSync(path, READ_NO_FOLLOW_FLAGS);
  } catch (err) {
    if (LINK_REFUSED_CODES.has(errnoCode(err) ?? "")) throw new NotAPageFileError(path);
    throw err;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new NotAPageFileError(path);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** The bytes of a page, or `null` when it does not exist. */
export function readPage(path: string): Buffer | null {
  try {
    return readRegular(path);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw err;
  }
}

function sameBytes(a: Buffer | null, b: Buffer | null): boolean {
  return a === null || b === null ? a === b : a.equals(b);
}

function tempName(dir: string, label: string): string {
  return join(dir, `${VIEW_TEMP_PREFIX}${randomBytes(6).toString("hex")}-${label}${VIEW_PAGE_EXT}`);
}

function removeQuietly(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // already gone
  }
}

function errnoCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | undefined)?.code;
}

/** What a replacement did. */
export type ReplaceOutcome =
  /** The page changed after it was checked; nothing was replaced. */
  | { readonly status: "changed" }
  /** The page is the new text. `replaced`: the bytes it replaced (`null`: there was no page). */
  | ({ readonly status: "placed" } & ReplacedPage)
  /** The page was renamed away, but a new page appeared before the new text could take its name. */
  | ({ readonly status: "lost-race" } & ReplacedPage);

/**
 * The page a replacement captured, under a temp name until its caller
 * settles it: `discard` once its bytes are stored, `undo` or `setAside` when
 * they may not be.
 */
export interface ReplacedPage {
  readonly replaced: Buffer | null;
  readonly discard: () => void;
  /**
   * Put the page back under its name (see {@link takeBack}). Answers the file
   * `keeper` made when a newer save holds the name, else `null`.
   */
  readonly undo: (keeper?: PageKeeper) => string | null;
  /** Lay the page aside through `keeper`; answers the file that holds it. */
  readonly setAside: (keeper?: PageKeeper) => string;
}

/**
 * Gives the captured file `away` of the page at `path` a lasting name, and
 * answers it: {@link keepAsCopy} (the default), a copy the next pass reads,
 * or {@link keepOutOfView}.
 */
export type PageKeeper = (away: string, path: string) => string;

export interface ReplaceHooks {
  /**
   * Called after the re-check and before the page is captured, and again
   * before {@link ReplacedPage} `undo` captures the new text. A seam only
   * so a test can land a sync tool's write in that window, which no test
   * can hit by timing; production never sets it.
   */
  readonly beforeCapture?: (path: string) => void;
}

/**
 * Create `path` with `bytes`, failing with `EEXIST` when a file has that
 * name. A write that fails once the file is created removes it: a partial
 * file of ours never stays under the name.
 */
function writeExclusive(path: string, bytes: Buffer, mode?: number): void {
  const fd = openSync(path, "wx", mode);
  try {
    let written = 0;
    while (written < bytes.length) written += writeSync(fd, bytes, written);
    // On disk before the name points at it: after a power loss a page
    // must never read as an empty or truncated file (a mass edit).
    fsyncSync(fd);
  } catch (err) {
    closeSync(fd);
    removeQuietly(path);
    throw err;
  }
  closeSync(fd);
}

/**
 * Replace the page at `path` with `bytes`, provided it still holds
 * `checked`. The captured old page stays under its temp name until the
 * caller has stored its bytes and calls `discard`, so a crash in between
 * leaves it recoverable in the view folder rather than lost.
 */
export function replacePage(
  path: string,
  bytes: Buffer,
  checked: Buffer | null,
  hooks: ReplaceHooks = {},
): ReplaceOutcome {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true });
  const temp = tempName(dir, "new");
  writeExclusive(temp, bytes);
  try {
    if (!sameBytes(readPage(path), checked)) return { status: "changed" };
    hooks.beforeCapture?.(path);
    const away = tempName(dir, "old");
    let captured = false;
    try {
      renameSync(path, away);
      captured = true;
    } catch (err) {
      if (errnoCode(err) !== "ENOENT") throw err;
    }
    let replaced: Buffer | null = null;
    if (captured) {
      try {
        replaced = readRegular(away);
      } catch (err) {
        // Unreadable right now (an antivirus or indexer holds it): the page
        // goes back under its name, never left away.
        restore(away, path);
        throw err;
      }
    }
    const discard = (): void => removeQuietly(away);
    const undo = (keeper: PageKeeper = keepAsCopy): string | null => {
      hooks.beforeCapture?.(path);
      return captured ? takeBack(away, path, bytes, keeper) : null;
    };
    const setAside = (keeper: PageKeeper = keepAsCopy): string => keeper(away, path);
    const page: ReplacedPage = { replaced, discard, undo, setAside };
    try {
      linkSync(temp, path);
    } catch (err) {
      const code = errnoCode(err);
      if (code === "EEXIST") return { status: "lost-race", ...page };
      if (code === undefined || !NO_LINK_CODES.has(code)) {
        if (replaced !== null) restore(away, path);
        throw err;
      }
      // No hard links here: an exclusive write, flushed before it counts,
      // which fails rather than overwrite a page a sync tool created
      // meanwhile. Any other failure leaves no partial page of ours and
      // puts the captured page back.
      try {
        writeExclusive(path, bytes);
      } catch (writeErr) {
        if (errnoCode(writeErr) === "EEXIST") return { status: "lost-race", ...page };
        if (replaced !== null) restore(away, path);
        throw writeErr;
      }
    }
    return { status: "placed", ...page };
  } finally {
    removeQuietly(temp);
  }
}

/**
 * Put a captured page back when the new text could not be placed for an
 * unexpected reason, and remove the captured name once it is back. When it
 * cannot go back (a page appeared meanwhile: it is newer, kept), the
 * captured bytes stay under their temp name, recoverable.
 */
function restore(away: string, path: string): void {
  try {
    linkSync(away, path);
  } catch (err) {
    if (errnoCode(err) === "EEXIST") return;
    // No hard links here: an exclusive write of the captured bytes, never
    // a rename, which would replace a page a sync tool created meanwhile.
    try {
      writeExclusive(path, readFileSync(away));
    } catch {
      return; // kept under the temp name
    }
  }
  removeQuietly(away);
}

/**
 * Give the page at `path` back the bytes captured under `away`, in place of
 * `placed`, the text the writer put there. Whatever else stands under the
 * name is a save newer than the captured one: it stays, and `keeper` keeps
 * the captured bytes. Answers the file it made, else `null`.
 */
function takeBack(away: string, path: string, placed: Buffer, keeper: PageKeeper): string | null {
  let current: CapturedPage | null = null;
  try {
    current = capturePage(path);
  } catch {
    // What stands under the name cannot be taken away now: it keeps it.
    return keeper(away, path);
  }
  if (current !== null && !current.bytes.equals(placed)) {
    current.restore();
    if (!current.bytes.equals(readRegular(away))) return keeper(away, path);
    removeQuietly(away);
    return null;
  }
  restore(away, path);
  // Another save took the name in the instant it was free.
  const kept = lstatOrNull(away) !== null ? keeper(away, path) : null;
  current?.discard();
  return kept;
}

/** The time and a random mark, as the name of a set-aside copy carries them. */
function copyStamp(): string {
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]|\..*$/gu, "")
    .replace("T", "-");
  return `${stamp}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

/**
 * Name the captured file `away` a conflict copy of the page at `path`, the
 * way a sync tool does. It keeps its temp name when no copy can be made.
 * Answers the name it has then.
 */
function keepAsCopy(away: string, path: string): string {
  const ext = extname(path);
  const copy = join(dirname(path), `${basename(path, ext)}.sync-conflict-${copyStamp()}${ext}`);
  restore(away, copy);
  return lstatOrNull(away) === null ? copy : away;
}

/**
 * A {@link PageKeeper} that moves the captured file into `dir`, a folder of
 * this device's own state, readable by its owner alone: no sync tool carries
 * it and no pass reads it. When it cannot, the file keeps its temp name in
 * the view folder, which no pass reads either.
 */
export function keepOutOfView(dir: string): PageKeeper {
  return (away, path) => {
    const ext = extname(path);
    const held = join(dir, `${basename(path, ext)}-${copyStamp()}${ext}`);
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeExclusive(held, readRegular(away), 0o600);
    } catch {
      return away;
    }
    removeQuietly(away);
    return held;
  };
}

/** A page taken out of its name, its bytes captured, until the caller settles it. */
export interface CapturedPage {
  readonly bytes: Buffer;
  /** Remove the captured file, once its bytes are stored or known to be the writer's own. */
  readonly discard: () => void;
  /** Put the page back under its name (a new page under that name is newer and kept). */
  readonly restore: () => void;
}

/**
 * Take the page at `path` away from its name for removal: one atomic
 * rename captures exactly the bytes on disk at that instant, an edit a
 * sync tool delivered a moment before included. `null` when there is no
 * page. The captured file keeps a temp name until the caller discards or
 * restores it, so a crash in between leaves it recoverable.
 */
export function capturePage(path: string): CapturedPage | null {
  const away = tempName(dirname(path), "old");
  try {
    renameSync(path, away);
  } catch (err) {
    if (errnoCode(err) === "ENOENT" || errnoCode(err) === "ENOTDIR") return null;
    throw err;
  }
  let bytes: Buffer;
  try {
    bytes = readRegular(away);
  } catch (err) {
    if (err instanceof NotAPageFileError) putBackOther(away, path);
    else restore(away, path);
    throw err;
  }
  return { bytes, discard: () => removeQuietly(away), restore: () => restore(away, path) };
}

/**
 * Put a captured name that is not a regular file (a folder, a symbolic
 * link) back under its name, never replacing a name that exists now: a
 * link is made again (which fails on an existing name) and never followed,
 * a folder is renamed back (a rename never replaces a file or a non-empty
 * folder), and anything else only while the name is free. When it cannot
 * go back it stays under its temp name, nothing lost.
 */
function putBackOther(away: string, path: string): void {
  try {
    const stat = lstatSync(away);
    if (stat.isSymbolicLink()) {
      symlinkSync(readlinkSync(away), path);
      removeQuietly(away);
    } else if (stat.isDirectory() || lstatOrNull(path) === null) {
      renameSync(away, path);
    }
  } catch {
    // kept under the temp name
  }
}

/**
 * Conflict copies a sync tool made of the page at `path`: Syncthing's
 * `<name>.sync-conflict-<stamp>.md`, and the `<name> (conflicted copy ...).md`
 * form other sync clients use. The names are recognised in one place
 * (`brain/ledger-shards.ts`, `syncConflictOriginalName`): a user's own
 * `about-me (conflict notes).md` is not a copy of the page. `listed`, when
 * given, is the folder's listing the caller already holds, so a writer
 * that places many pages in one folder lists it once.
 */
export function conflictCopies(path: string, listed?: ReadonlyArray<string>): string[] {
  const dir = dirname(path);
  const stem = basename(path, VIEW_PAGE_EXT).toLowerCase();
  let names: ReadonlyArray<string>;
  if (listed !== undefined) names = listed;
  else {
    try {
      names = readdirSync(dir);
    } catch {
      return [];
    }
  }
  const own = `${stem}${VIEW_PAGE_EXT}`;
  return names
    .filter((name) => {
      const lower = name.toLowerCase();
      if (!lower.endsWith(VIEW_PAGE_EXT) || lower.startsWith(VIEW_TEMP_PREFIX)) return false;
      // Matched on the lowercased name: a stamp spelled in capitals is a copy too.
      return syncConflictOriginalName(lower) === own;
    })
    .toSorted()
    .map((name) => join(dir, name));
}

/**
 * Move what the user keeps in a topic folder (companion files beside the
 * writer's pages) into the folder the topic moved to, when a rename moved
 * its page. `skip` names the writer's own pages; temp files and names the
 * new folder already has stay where they are; `only`, when given, limits
 * the move to those names. Best effort: a file that cannot move, and a page
 * its owner locked with the folder that holds it, stay in the old folder,
 * which is then kept.
 */
export function moveCompanions(
  fromDir: string,
  toDir: string,
  skip: ReadonlySet<string>,
  only?: ReadonlySet<string>,
): void {
  for (const name of listCompanions(fromDir, skip)) {
    if (only !== undefined && !only.has(name)) continue;
    if (holdsLockedPage(join(fromDir, name))) continue;
    try {
      mkdirSync(toDir, { recursive: true });
      moveNoReplace(join(fromDir, name), join(toDir, name));
    } catch {
      // left in the old folder
    }
  }
}

/** Whether the file or folder at `path` holds a page its owner locked, or one that cannot be read. */
function holdsLockedPage(path: string): boolean {
  try {
    if (isLockedPageFile(path)) return true;
    const { locked, unread } = lockedPagesUnder(path);
    return locked.length + unread.length > 0;
  } catch {
    return true;
  }
}

/**
 * The companion names in `dir` (none when it cannot be read): every name
 * but `skip`, temp files and the brain store's reserved folder (a view
 * folder at the vault root never carries the store along).
 */
export function listCompanions(dir: string, skip: ReadonlySet<string>): string[] {
  try {
    return readdirSync(dir).filter(
      (n) => !skip.has(n) && !n.startsWith(VIEW_TEMP_PREFIX) && n !== STORE_VAULT_DIR,
    );
  } catch {
    return [];
  }
}

/**
 * Whether two stats are one version of one file: same file (device and
 * inode as bigint, `fs-identity.ts`), same size, same modification time.
 */
function sameVersion(a: BigIntStats, b: BigIntStats | null): boolean {
  return b !== null && sameDevIno(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs;
}

/** The sha256 of the file at `path` (not followed through a link), or null when it cannot be read. */
function sumOf(path: string): string | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, READ_NO_FOLLOW_FLAGS);
    const hash = createHash("sha256");
    const chunk = Buffer.allocUnsafe(64 * 1024);
    for (;;) {
      const n = readSync(fd, chunk, 0, chunk.length, null);
      if (n === 0) return hash.digest("hex");
      hash.update(chunk.subarray(0, n));
    }
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

function lstatOrNull(path: string): BigIntStats | null {
  try {
    return lstatSync(path, { bigint: true });
  } catch {
    return null;
  }
}

/**
 * Move `from` to `to` without ever replacing a `to` that exists, even one
 * a sync tool creates in the same instant: a file is linked to its new
 * name (which fails on an existing name) and then unlinked, or, where the
 * file system has no hard links, copied exclusively; a folder is renamed
 * only onto no name (a rename may replace an empty folder, never a file
 * or a non-empty folder). A symbolic link is left where it is.
 *
 * A move that cannot finish is taken back: when the old name holds another
 * version by the time it would be removed (a sync tool delivered a newer
 * one), or cannot be removed (Windows reports a file another program
 * holds as `EPERM`, the same code as "no hard links"), the new name is
 * taken back and the file stays where it was. Neither name is ever
 * unlinked live: each is first renamed to a temp name, and only the
 * version checked is removed there, so a version a sync tool delivers
 * under either name meanwhile is put back, never deleted. One case is
 * left: a file another program holds open against deletion can be linked
 * but neither name can then be removed, so it stays under both names
 * until that program lets go.
 */
function moveNoReplace(from: string, to: string): void {
  const stat = lstatSync(from, { bigint: true });
  if (stat.isSymbolicLink()) return;
  if (stat.isDirectory()) {
    if (existsSync(to)) return;
    renameSync(from, to);
    return;
  }
  // The version this move put under the new name: the source itself for a
  // link, the copy as written otherwise. A copy is also known by the sum
  // of its bytes, taken right after it was written: on a volume with no
  // hard links (FAT, exFAT) an edit saved in place at the same size inside
  // one tick of the clock (2 s on FAT) keeps inode, size and mtime, so the
  // stat alone cannot tell the copy, or the source, from an edit of it.
  // A link shares the file, so there is nothing to tell apart.
  let placed = stat;
  let placedSum: string | null = null;
  try {
    linkSync(from, to);
  } catch (err) {
    const code = errnoCode(err);
    if (code === undefined || !NO_LINK_CODES.has(code)) throw err;
    copyFileSync(from, to, fsConstants.COPYFILE_EXCL);
    placed = lstatSync(to, { bigint: true });
    placedSum = sumOf(to);
    if (placedSum === null) {
      // The copy cannot be read back: it is no proof of anything.
      removeIfVersion(to, placed, null);
      return;
    }
  }
  const copied = placedSum !== null;
  const now = lstatOrNull(from);
  if (now === null) return; // gone meanwhile: the new name holds the only copy
  if (!sameVersion(stat, now)) {
    removeIfVersion(to, placed, placedSum);
    return;
  }
  const away = tempName(dirname(from), "move");
  try {
    renameSync(from, away);
  } catch (err) {
    if (errnoCode(err) === "ENOENT") return; // gone meanwhile, as above
    removeIfVersion(to, placed, placedSum);
    throw err;
  }
  // The source is removed only when it still is what the new name was
  // made from: its stat for a link, and for a copy its bytes as well. An
  // edit of the copy meanwhile does not matter here: the copy keeps it.
  if (sameVersion(stat, lstatOrNull(away)) && (!copied || sumOf(away) === placedSum)) {
    removeQuietly(away);
    return;
  }
  // A newer version took the old name between the check and the rename:
  // it goes back under that name, and the move is taken back.
  restore(away, from);
  removeIfVersion(to, placed, placedSum);
}

/**
 * Remove `path` only while it is still the version `ours` (the name this
 * move created): it is renamed to a temp name first and checked there, so
 * a file a sync tool put under the name meanwhile is put back, not removed.
 * A copy (`oursSum` set) must also still hold the bytes it was written
 * with: an edit of it in place keeps its stat inside one clock tick, and is
 * put back, never removed on stat equality alone. `null` for a copy whose
 * bytes could not be read back: then the stat decides, as nothing was read.
 */
function removeIfVersion(path: string, ours: BigIntStats, oursSum: string | null): void {
  const away = tempName(dirname(path), "back");
  try {
    renameSync(path, away);
  } catch {
    return; // gone already
  }
  if (sameVersion(ours, lstatOrNull(away)) && (oursSum === null || sumOf(away) === oursSum)) {
    removeQuietly(away);
  } else {
    restore(away, path);
  }
}

/** Remove a page folder once nothing is left in it; a folder with anything in it stays. */
export function removeEmptyFolder(dir: string): void {
  try {
    rmdirSync(dir);
  } catch {
    // not empty, or already gone
  }
}
