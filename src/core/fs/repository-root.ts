/**
 * The name of the repository a directory is in, found by reading files
 * only: no `git` process is started, so a hook may call it.
 *
 * The walk goes up from the directory to the first folder `d` with an
 * entry `.git` (links followed) and stops at the fixed point of `dirname`:
 *
 *  - `.git` is a directory: the name is `basename(d)`;
 *  - `.git` is a regular file of at most 4096 bytes whose first line is
 *    `gitdir: <path>`: the git directory `G` is `<path>` resolved from
 *    `d`. When `G/commondir` is a regular file of at most 4096 bytes, its
 *    first line resolved from `G` is the common directory `C`, and the
 *    name is that of the folder holding `C` when `C` is named `.git` in
 *    any case (a linked worktree of a main repository), else `C`'s own
 *    name without a trailing `.git` in any case (a bare main repository). Without `commondir` (a
 *    submodule, a separate git directory) the name is `basename(d)`;
 *  - anything unreadable or malformed on the way: `basename(d)`, with no
 *    git directory (`gitDir: null`); the project identity takes such a
 *    folder, or one whose git directory is gone, for no repository.
 *
 * `null` when no folder up to the root has a `.git`. Nothing in
 * `reader.ts` is reused: every function there starts `git`.
 */

import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { isPathInside } from "./path-inside.ts";

/** The largest `.git` or `commondir` file read, in bytes. */
const POINTER_MAX_BYTES = 4096;

/** The first line of a regular file of at most {@link POINTER_MAX_BYTES}, or `null`. */
function firstLine(path: string): string | null {
  let fd: number;
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > POINTER_MAX_BYTES) return null;
    // Never blocks on a FIFO swapped in after the check, and reads only a
    // regular file of the size checked.
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch {
    return null;
  }
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.size > POINTER_MAX_BYTES) return null;
    const buffer = Buffer.alloc(POINTER_MAX_BYTES + 1);
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    if (read > POINTER_MAX_BYTES) return null;
    return buffer.toString("utf8", 0, read).split(/\r?\n/, 1)[0] ?? "";
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/** The kind of the `.git` entry in `dir`, links followed: `null` when there is none. */
function gitEntry(dir: string): "dir" | "file" | "other" | null {
  try {
    const stat = statSync(join(dir, ".git"));
    return stat.isDirectory() ? "dir" : stat.isFile() ? "file" : "other";
  } catch {
    return null;
  }
}

/** A repository's name and the folder it is named after. */
export interface RepositoryRoot {
  readonly name: string;
  /**
   * The folder the name is taken from: the folder holding `.git`, the main
   * repository's folder for a linked worktree, the bare repository itself.
   */
  readonly folder: string;
  /** The folder holding the `.git` the walk found: the checkout itself, a linked worktree's own. */
  readonly checkout: string;
  /**
   * The repository's git directory that holds its `config`: the common
   * directory (`.git` of the main working tree, a bare repository), the
   * git directory a submodule's `.git` file names, or `null` when it could
   * not be found by reading files.
   */
  readonly gitDir: string | null;
}

/** The repository root for a folder `d` whose `.git` is a file. */
function rootFromGitFile(d: string): RepositoryRoot {
  const unknown: RepositoryRoot = { name: basename(d), folder: d, checkout: d, gitDir: null };
  const line = firstLine(join(d, ".git"));
  const match = line === null ? null : /^gitdir:\s*(.+?)\s*$/.exec(line);
  if (match === null) return unknown;
  const gitdir = resolve(d, match[1]!);
  const own: RepositoryRoot = { name: basename(d), folder: d, checkout: d, gitDir: gitdir };
  const common = firstLine(join(gitdir, "commondir"));
  if (common === null || common.trim() === "") return own;
  const commonDir = resolve(gitdir, common.trim());
  const name = basename(commonDir);
  if (name.toLowerCase() === ".git") {
    // The main repository's folder, a file system root included (its name
    // is empty, and no caller takes a root for a project).
    const main = dirname(commonDir);
    return { name: basename(main), folder: main, checkout: d, gitDir: commonDir };
  }
  const bare = bareName(name);
  return bare === ""
    ? { ...own, gitDir: commonDir }
    : { name: bare, folder: commonDir, checkout: d, gitDir: commonDir };
}

function bareName(name: string): string {
  return /\.git$/i.test(name) ? name.slice(0, -".git".length) : name;
}

/**
 * The repository `folder` is when it is a bare one, or `null`. No walk finds
 * it: only the `.git` file of a linked worktree leads to it.
 */
export function bareRepositoryRoot(folder: string): RepositoryRoot | null {
  const name = bareName(basename(folder));
  const isBare = name !== "" && gitEntry(folder) === null && firstLine(join(folder, "HEAD"));
  return isBare ? { name, folder, checkout: folder, gitDir: folder } : null;
}

/** The repository root of `dir` (see the module docblock), or `null` when it is in no repository. */
export function repositoryRoot(dir: string): RepositoryRoot | null {
  for (let d = resolve(dir); ; d = dirname(d)) {
    const entry = gitEntry(d);
    if (entry === "dir") {
      return { name: basename(d), folder: d, checkout: d, gitDir: join(d, ".git") };
    }
    if (entry === "other") return { name: basename(d), folder: d, checkout: d, gitDir: null };
    if (entry === "file") return rootFromGitFile(d);
    if (dirname(d) === d) return null;
  }
}

/** The repository name of `dir`, or `null` when it is in no repository. */
export function repositoryRootName(dir: string): string | null {
  return repositoryRoot(dir)?.name ?? null;
}

/**
 * The repository name of `dir` by the rules of the releases before change
 * topics-by-project, or `null` when it is in no repository: the same walk,
 * but a common directory counts as a main repository's `.git` and loses a
 * bare repository's `.git` suffix only in lower case, so a worktree of
 * a bare `Atlas.GIT` is `Atlas.GIT`. Only the keys those releases gave
 * are rebuilt from it (the pulse board's earlier and 2.2.0 keys), never a
 * new project's name.
 */
export function repositoryRootNameBefore(dir: string): string | null {
  for (let d = resolve(dir); ; d = dirname(d)) {
    const entry = gitEntry(d);
    if (entry === "dir" || entry === "other") return basename(d);
    if (entry === "file") return nameFromGitFileBefore(d);
    if (dirname(d) === d) return null;
  }
}

/** {@link repositoryRootNameBefore} of a folder `d` whose `.git` is a file. */
function nameFromGitFileBefore(d: string): string {
  const line = firstLine(join(d, ".git"));
  const match = line === null ? null : /^gitdir:\s*(.+?)\s*$/.exec(line);
  if (match === null) return basename(d);
  const gitdir = resolve(d, match[1]!);
  const common = firstLine(join(gitdir, "commondir"));
  if (common === null || common.trim() === "") return basename(d);
  const commonDir = resolve(gitdir, common.trim());
  const name = basename(commonDir);
  if (name === ".git") return basename(dirname(commonDir)) || basename(d);
  const bare = name.endsWith(".git") ? name.slice(0, -".git".length) : name;
  return bare === "" ? basename(d) : bare;
}

/** The temp roots of this process's system. */
export const systemTempRoots = (): ReadonlyArray<string> => [tmpdir(), "/tmp", "/var/tmp"];

/** Where a folder that is no project's lies. */
export interface NoProjectPlaces {
  readonly homeDir: string;
  readonly tempRoots: ReadonlyArray<string>;
  readonly vault: string | null;
}

/**
 * Whether `folder` is no project's: the home folder, a file system root, a
 * temp root, or inside the vault. Neither a link nor a repository in such a
 * folder names a project.
 */
export function isNoProjectFolder(folder: string, places: NoProjectPlaces): boolean {
  const path = realOrResolved(folder);
  if (dirname(path) === path) return true;
  if ([places.homeDir, ...places.tempRoots].some((place) => isSamePath(path, place))) return true;
  const { vault } = places;
  return vault !== null && isPathInside(path, realOrResolved(vault), process.platform);
}

/** The real path, or the resolved path when it cannot be resolved. */
export function realOrResolved(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

/** Whether the real path `path` is what `other` leads to. */
function isSamePath(path: string, other: string): boolean {
  const real = realOrResolved(other);
  return isPathInside(path, real, process.platform) && isPathInside(real, path, process.platform);
}
