/**
 * Symlink-safe reading primitives of the engine.
 *
 * A partition is a sync folder: anything a peer or the sync tool delivers
 * lands in it, symbolic links included. A reader that followed such a link
 * would hand on records of another partition, or files outside the store,
 * under this partition's name. So every shard and blob the engine reads is
 * opened through {@link openRegularFileForRead}, and an open refuses a
 * vault's reserved store folder that is a link ({@link vaultStoreFolders}).
 */

import {
  type BigIntStats,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readlinkSync,
  realpathSync,
  type Stats,
} from "node:fs";
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";

import { sameDevIno } from "../fs/index.ts";
import { STORE_VAULT_DIR } from "../store/constants.ts";

function errnoCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | null)?.code;
}

/** `lstat`, or `null` when nothing is at `path`. */
function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch (err) {
    if (errnoCode(err) === "ENOENT") return null;
    throw err;
  }
}

/** Whether the last name of `path` is the vault's reserved store folder name. */
function hasVaultStoreName(path: string): boolean {
  const name = basename(path);
  // Case is folded where the default file system ignores it.
  return process.platform === "win32" || process.platform === "darwin"
    ? name.toLowerCase() === STORE_VAULT_DIR
    : name === STORE_VAULT_DIR;
}

/** The separators that end a path on this platform. */
const TRAILING_SEPARATORS = process.platform === "win32" ? /[\\/]+$/ : /\/+$/;

/**
 * `path` without the separators that end it, unless it is a file system
 * root: `lstat` of a name that ends in a separator follows a link to its
 * directory, so a linked folder named that way would pass for a real one.
 */
function withoutTrailingSeparators(path: string): string {
  return path.length > parse(path).root.length ? path.replace(TRAILING_SEPARATORS, "") : path;
}

/** Most links a root configured as an alias is followed through, one by one. */
const ALIAS_HOPS_MAX = 40;

/** The names the alias `root` leads through, one link at a time. */
function aliasHops(root: string): string[] {
  const hops: string[] = [];
  let at = root;
  for (let i = 0; i < ALIAS_HOPS_MAX; i++) {
    let target: string;
    try {
      if (!lstatSync(at).isSymbolicLink()) break;
      target = readlinkSync(at);
    } catch {
      break;
    }
    at = resolve(dirname(at), target);
    hops.push(at);
  }
  return hops;
}

/**
 * The folders of the store at `root` that may not be links because `root`
 * is a vault's reserved store folder: there they arrive with the vault's
 * sync, so a link is no choice of this machine's user. Empty for any other
 * root.
 */
export function vaultStoreFolders(
  given: string,
  partitionFolders: ReadonlyArray<string>,
): string[] {
  const root = withoutTrailingSeparators(given);
  if (hasVaultStoreName(root)) return [root, ...partitionFolders];
  const reserved = aliasHops(root).find(hasVaultStoreName);
  if (reserved !== undefined) return [reserved, ...partitionFolders];
  let real: string;
  try {
    real = realpathSync(root);
  } catch {
    return [];
  }
  return hasVaultStoreName(real) ? [...partitionFolders] : [];
}

/** The first of `folders` that is a symbolic link (on Windows also a junction), or null. */
export function firstLinkedFolder(folders: ReadonlyArray<string>): string | null {
  return folders.find((folder) => lstatOrNull(folder)?.isSymbolicLink() === true) ?? null;
}

/** Why a linked folder of a vault's store is refused, for the open and the write. */
export const VAULT_STORE_LINK_WHY =
  "is a link (or a junction), and the vault's brain store folder and its partition folders, " +
  "which the vault's sync fills, are never opened or written through a link: records would " +
  "go wherever it leads";

/** What to do about a linked folder of a vault's store. */
export const VAULT_STORE_LINK_REMEDY =
  "replace the link with a real folder holding the files it leads to, then start again";

/** `O_NOFOLLOW` where the platform defines it (not on Windows), else 0. */
const NO_FOLLOW: number = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;

/** `O_NONBLOCK` where the platform defines it (not on Windows), else 0. */
const NON_BLOCK: number = (constants as { O_NONBLOCK?: number }).O_NONBLOCK ?? 0;

/**
 * Whether `dir` is `partitionRoot` or inside it and every directory below
 * the partition folder on the way to it is a real directory, by `lstat`.
 * The partition folder itself is the user's choice and may be a link.
 */
function isRealDirBelowPartition(partitionRoot: string, dir: string): boolean {
  const rel = relative(partitionRoot, dir);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return false;
  let current = partitionRoot;
  for (const part of rel === "" ? [] : rel.split(sep)) {
    current = join(current, part);
    const stat = lstatOrNull(current);
    if (stat === null || stat.isSymbolicLink() || !stat.isDirectory()) return false;
  }
  return true;
}

/** The name's `bigint` lstat, or null when it is gone. */
export function lstatBigOrNull(path: string): BigIntStats | null {
  try {
    return lstatSync(path, { bigint: true });
  } catch (err) {
    if (errnoCode(err) === "ENOENT") return null;
    throw err;
  }
}

/** Whether the name `path` still refers to the file `opened` describes, and is no link. */
function nameIsOpenedFile(path: string, opened: BigIntStats): boolean {
  const now = lstatBigOrNull(path);
  return now !== null && !now.isSymbolicLink() && sameDevIno(now, opened);
}

/**
 * Open `path` read-only only when it is a regular file, or `null` when it
 * is not: a symbolic link is never followed and a FIFO swapped in after
 * the `lstat` is never blocked on. A missing file throws `ENOENT`. With
 * `partitionRoot`, the file must also have been reached without a link at
 * any directory below the partition folder.
 */
export function openRegularFileForRead(path: string, partitionRoot?: string): number | null {
  if (!lstatSync(path).isFile()) return null;
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | NO_FOLLOW | NON_BLOCK);
  } catch (err) {
    if (errnoCode(err) === "ELOOP") return null;
    throw err;
  }
  let keep = false;
  try {
    const opened = fstatSync(fd, { bigint: true });
    keep =
      opened.isFile() &&
      (NO_FOLLOW !== 0 || nameIsOpenedFile(path, opened)) &&
      (partitionRoot === undefined || isRealDirBelowPartition(partitionRoot, dirname(path)));
  } finally {
    if (!keep) closeSync(fd);
  }
  return keep ? fd : null;
}
