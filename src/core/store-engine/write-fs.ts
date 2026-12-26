/**
 * Symlink-safe writing primitives of the engine: make a directory under a
 * partition without following a link below the partition folder, and open
 * a shard for appending without following a link at its name. The read
 * side of the same discipline is `safe-fs.ts`.
 */

import { type BigIntStats, closeSync, constants, fstatSync, lstatSync, type Stats } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

import { ensureFolderForOwner, makeFolderForOwner, openForOwner, sameDevIno } from "../fs/index.ts";
import { StoreUnsafePathError } from "./errors.ts";
import {
  firstLinkedFolder,
  lstatBigOrNull,
  vaultStoreFolders,
  VAULT_STORE_LINK_REMEDY,
  VAULT_STORE_LINK_WHY,
} from "./safe-fs.ts";

/** Mode of every directory the store creates: the owner only. */
export const STORE_DIR_MODE = 0o700;

/** Mode of every file the store creates: the owner only. */
export const STORE_FILE_MODE = 0o600;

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

function assertRealDirectory(path: string): void {
  const stat = lstatOrNull(path);
  if (stat === null) return;
  if (stat.isSymbolicLink()) throw new StoreUnsafePathError(path, "is a symbolic link");
  if (!stat.isDirectory()) throw new StoreUnsafePathError(path, "is not a directory");
}

function assertNoVaultStoreLink(folders: ReadonlyArray<string>): void {
  const linked = firstLinkedFolder(folders);
  if (linked !== null) {
    throw new StoreUnsafePathError(linked, VAULT_STORE_LINK_WHY, VAULT_STORE_LINK_REMEDY);
  }
}

/**
 * Make `dir` exist under `partitionRoot` without following any symlink
 * below the partition folder. `dir` must be `partitionRoot` or inside it.
 * In a vault's reserved store folder the store root and the partition
 * folder may not be links either.
 */
export function ensureStoreDir(partitionRoot: string, dir: string): void {
  const rel = relative(partitionRoot, dir);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new StoreUnsafePathError(dir, "is outside the partition folder");
  }
  const vaultFolders = vaultStoreFolders(dirname(partitionRoot), [partitionRoot]);
  assertNoVaultStoreLink(vaultFolders);
  ensureFolderForOwner(partitionRoot, STORE_DIR_MODE);
  assertNoVaultStoreLink(vaultFolders);
  let current = partitionRoot;
  for (const part of rel === "" ? [] : rel.split(sep)) {
    current = join(current, part);
    assertRealDirectory(current);
    try {
      makeFolderForOwner(current, dirname(partitionRoot), STORE_DIR_MODE);
    } catch (err) {
      if (errnoCode(err) !== "EEXIST") throw err;
    }
    assertRealDirectory(current);
  }
}

/** `O_NOFOLLOW` where the platform defines it (not on Windows), else 0. */
const NO_FOLLOW: number = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;

/** Whether the name `path` still refers to the file `opened` describes, and is no link. */
function assertNameIsOpenedFile(path: string, opened: BigIntStats): void {
  const now = lstatBigOrNull(path);
  if (now === null) throw new StoreUnsafePathError(path, "was removed while it was opened");
  if (now.isSymbolicLink()) throw new StoreUnsafePathError(path, "is a symbolic link");
  if (!sameDevIno(now, opened)) {
    throw new StoreUnsafePathError(path, "was replaced while it was opened");
  }
}

/**
 * Open the shard at `path` for appending (read and append, created with
 * mode `0600` when new, for the owner of the store at `root`). Its directory must already have been made by
 * {@link ensureStoreDir}. Throws {@link StoreUnsafePathError} for a
 * symlink, a non-regular file or a file with more than one link.
 */
export function openShardForAppend(path: string, root: string): number {
  const before = lstatOrNull(path);
  if (before?.isSymbolicLink() === true) throw new StoreUnsafePathError(path, "is a symbolic link");
  let fd: number;
  try {
    fd = openForOwner(
      path,
      constants.O_RDWR | constants.O_APPEND | constants.O_CREAT | NO_FOLLOW,
      STORE_FILE_MODE,
      root,
    );
  } catch (err) {
    if (errnoCode(err) === "ELOOP") throw new StoreUnsafePathError(path, "is a symbolic link");
    throw err;
  }
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile()) throw new StoreUnsafePathError(path, "is not a regular file");
    if (stat.nlink > 1n) throw new StoreUnsafePathError(path, `has ${stat.nlink} hard links`);
    if (NO_FOLLOW === 0) assertNameIsOpenedFile(path, stat);
  } catch (err) {
    closeSync(fd);
    throw err;
  }
  return fd;
}
