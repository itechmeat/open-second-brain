/**
 * One answer to "are these the same file on disk?": the device and the
 * inode, as `bigint`.
 *
 * Node's default `Stats` carries `dev` and `ino` as JavaScript numbers.
 * NTFS file ids are 64-bit (a 48-bit record number under a 16-bit sequence
 * number), so on Windows they routinely exceed 2^53, the largest integer a
 * number holds exactly: two different files whose ids differ only in the
 * low bits can read as one, and a check built on that equality can judge
 * two folders the same (a move refused as "the folder would nest inside
 * itself"), or a replaced file as the one that was opened. Every identity
 * comparison goes through here instead, on `{ bigint: true }` stats.
 *
 * An inode of 0 is a filesystem that reports none (some network and FAT
 * volumes): such a file has no identity here, and two of them are never
 * judged the same.
 *
 * The second half of this file is whose a file is: what the system's
 * administrator creates in another user's folder is given to that user.
 */
import {
  closeSync,
  constants,
  existsSync,
  fchownSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";

/** A file's place on disk: its device and its inode, exactly. */
export interface FileIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
}

/** The identity `bigint` stats describe, or null when the filesystem reports no inode. */
export function identityOfStats(stat: {
  readonly dev: bigint;
  readonly ino: bigint;
}): FileIdentity | null {
  return stat.ino === 0n ? null : { dev: stat.dev, ino: stat.ino };
}

/**
 * The identity of the file at `path` (following a symbolic link unless
 * `follow` is false), or null when it is missing, cannot be read or has
 * no inode.
 */
export function pathIdentity(
  path: string,
  options: { readonly follow?: boolean } = {},
): FileIdentity | null {
  try {
    const stat =
      options.follow === false
        ? lstatSync(path, { bigint: true, throwIfNoEntry: false })
        : statSync(path, { bigint: true, throwIfNoEntry: false });
    return stat === undefined ? null : identityOfStats(stat);
  } catch {
    return null;
  }
}

/** The identity of the open descriptor `fd`, or null when it cannot be read or has no inode. */
export function fdIdentity(fd: number): FileIdentity | null {
  try {
    return identityOfStats(fstatSync(fd, { bigint: true }));
  } catch {
    return null;
  }
}

/** Whether `a` and `b` are one file: both known, same device, same inode. */
export function sameIdentity(a: FileIdentity | null, b: FileIdentity | null): boolean {
  return a !== null && b !== null && a.dev === b.dev && a.ino === b.ino;
}

/**
 * Whether two `bigint` stats carry the same device and inode, exactly,
 * an inode of 0 included: for a version or stamp check that also compares
 * size and times, where a filesystem with no inodes must still match the
 * file against itself. A question of identity alone asks
 * {@link sameIdentity}, which never matches two files without an inode.
 */
export function sameDevIno(
  a: { readonly dev: bigint; readonly ino: bigint },
  b: { readonly dev: bigint; readonly ino: bigint },
): boolean {
  return a.dev === b.dev && a.ino === b.ino;
}

/**
 * Whose `folder` is while the administrator writes into it for another
 * user, or null: for everyone else, for the administrator's own folder, on
 * Windows, and for a folder that cannot be looked at.
 */
function servedOwner(folder: string): { readonly uid: number; readonly gid: number } | null {
  if (process.geteuid?.() !== 0) return null;
  try {
    const { uid, gid } = statSync(folder);
    return uid === 0 ? null : { uid, gid };
  } catch {
    return null;
  }
}

/**
 * Give the file just created at `path`, and still open as `fd`, to the owner
 * of `folder` when the administrator made it there for that user. Nothing
 * happens for anyone else, for a file that really lies outside `folder`
 * because a part of its path is a link, and on a system that refuses. Only
 * for a file this call's caller created itself: one that was there before is
 * never given away.
 */
export function giveNewFile(fd: number, path: string, folder: string): void {
  if (servedOwner(folder) === null) return;
  try {
    const served = realpathSync(folder);
    // Asked of the real folder, which `folder` may have been swapped for since.
    const owner = servedOwner(served);
    if (owner === null || placeOfOpen(fd, path)?.startsWith(`${served}${sep}`) !== true) return;
    fchownSync(fd, owner.uid, owner.gid);
  } catch {
    // It stays the administrator's.
  }
}

/**
 * {@link giveNewFile} for a file made under another name, once it stands at
 * `path`: the file there is given only while it is `made`, the one this
 * call's caller created, whatever the name was made to lead to since.
 */
export function giveMovedFile(path: string, made: FileIdentity | null, folder: string): void {
  if (servedOwner(folder) === null) return;
  try {
    // Not blocking: the owner may have put a named pipe at the name meanwhile.
    const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
    const fd = openSync(path, flags);
    try {
      if (sameIdentity(fdIdentity(fd), made)) giveNewFile(fd, path, folder);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Gone or replaced: nothing is given.
  }
}

/** How often the administrator asks for one place; every answer must be the same. */
const PLACE_ASKED = 16;

/**
 * Where the file open as `fd`, opened at `path`, really lies, or null when that cannot
 * be told: it stands there no more, or the file system reports no inode. The path is
 * resolved and looked at in two steps, and its owner can swap a folder for a link
 * between them. So the administrator, who acts on another user's folders, asks many
 * times and believes only one steady answer: a swap has to hit every pair of steps.
 */
export function placeOfOpen(fd: number, path: string): string | null {
  const opened = fdIdentity(fd);
  let place: string | null = null;
  try {
    for (let left = process.geteuid?.() === 0 ? PLACE_ASKED : 1; left > 0; left -= 1) {
      const now = join(realpathSync(dirname(path)), basename(path));
      if (place !== null && now !== place) return null;
      if (!sameIdentity(opened, pathIdentity(now, { follow: false }))) return null;
      place = now;
    }
  } catch {
    return null;
  }
  return place;
}

/**
 * Open `path` with `flags`, which create it when it is missing. A file this
 * call creates belongs to the owner of `folder` ({@link giveNewFile}); one
 * that was there keeps its owner.
 */
export function openForOwner(path: string, flags: number, mode: number, folder: string): number {
  const owner = servedOwner(folder);
  if (owner !== null) {
    try {
      const fd = openSync(path, flags | constants.O_CREAT | constants.O_EXCL, mode);
      giveNewFile(fd, path, folder);
      return fd;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
  return openSync(path, flags, mode);
}

/**
 * `mkdirSync` of the one level `path`, given to the owner of `folder` when
 * the administrator makes it for that user. The owner may put something else
 * at the name meanwhile, so it is given by an open handle that followed no
 * link, and only while it is the folder just made: the administrator's,
 * empty, born since the folder above it last changed, and really below
 * `folder`. Otherwise it stays as it is. Both times are the file system's
 * own, so a server whose clock differs from this machine's changes nothing;
 * a file system that keeps no time of birth reports zero, and the rest
 * decides.
 */
export function makeFolderForOwner(path: string, folder: string, mode?: number): void {
  const owner = servedOwner(folder);
  // The change time, not the modification time: nobody can set it.
  const since = owner === null ? 0 : statSync(dirname(path)).ctimeMs;
  mkdirSync(path, mode === undefined ? undefined : { mode });
  if (owner === null) return;
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    try {
      const made = fstatSync(fd);
      // A folder with folders in it has more than two links.
      const isYoung = made.birthtimeMs === 0 || made.birthtimeMs >= since;
      const isNew = made.uid === 0 && made.nlink <= 2 && isYoung;
      if (isNew && readdirSync(path).length === 0) giveNewFile(fd, path, folder);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Gone or replaced: nothing is given.
  }
}

/**
 * Make the missing folders from `folder` down to `dir`, each for the owner
 * of `folder`, when the administrator writes there for that user. While
 * `folder` is missing itself it is made too, for the owner of the nearest
 * folder above it. For anyone else nothing is made: the caller creates its
 * folders as it always did.
 */
export function makeFoldersForOwner(folder: string, dir: string, mode?: number): void {
  if (process.geteuid?.() !== 0) return;
  let top = folder;
  while (!existsSync(top) && dirname(top) !== top) top = dirname(top);
  if (servedOwner(top) === null) return;
  let at = top;
  for (const part of relative(top, dir).split(sep)) {
    if (part === "..") return;
    at = join(at, part);
    try {
      makeFolderForOwner(at, top, mode);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
}

/**
 * Make `dir` and every missing folder above it. The administrator makes them
 * for the owner of the nearest folder that exists ({@link makeFoldersForOwner}).
 */
export function ensureFolderForOwner(dir: string, mode?: number): void {
  makeFoldersForOwner(dir, dir, mode);
  mkdirSync(dir, mode === undefined ? { recursive: true } : { recursive: true, mode });
}
