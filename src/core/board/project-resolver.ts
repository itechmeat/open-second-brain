/**
 * The board's project resolver (change task-board, WP6; design D27,
 * Context 15 and 21, Limits 13).
 *
 * A card's project without `o2b brain project link`: the linked project,
 * else the git repository named by its verified main working tree, else
 * none. Since change topics-by-project the records, the topics, the scoped
 * rules and the pulse board name a project by the same rule
 * (`project-identity.ts`, which reads files only); the board keeps its own
 * verified git run for the project folder, and names the project the way
 * that module does: the remote's repository name, else the folder's.
 *
 *  1. **Linked.** The pointer step of `projectPlaceOf` (the pointer's
 *     `project` field, else the linked folder's name); when it names a
 *     key, that key with `via: "linked"`. Nothing else is consulted.
 *  2. **Repository.** One `git` run through the reader of the host
 *     (`BoardHost.repositoryLayout`, a second one only when the layout needs
 *     it), and the project directory {@link projectDirOfLayout} names; the
 *     key is `scopedRuleKey` of the repository name its common directory's
 *     remote names (`project-identity.ts`), else of the directory's base
 *     name, a bare repository's losing a trailing `.git`, with
 *     `via: "repository"`.
 *  3. **Not a project.** No repository project when `dir` lies inside the
 *     serving vault, or when the working tree of `dir` or the project
 *     directory is the home folder, a file system root, or lies inside the
 *     vault. Paths are compared by their real paths, case-folded where the
 *     file system folds case.
 *  4. **No directory.** No vault, or a caller below local reach, resolves
 *     nothing (L3).
 *  5. **The key an earlier release gave.** The release before change
 *     topics-by-project keyed a repository by its project directory's base
 *     name and refused only the home folder, a root and the vault. When
 *     that key differs from the one above and the board holds a card of
 *     it, that key is kept: upgrading renames, splits and orphans no
 *     group of cards, and the rule above names only a project the board
 *     holds no card of yet. Nothing is moved.
 *
 * Every call resolves the directory again; nothing is kept (D27.5). A
 * failure or a timeout gives no project, never a guess, and so does a
 * layout whose working tree is not a directory holding `dir` (a path with
 * a line break splits git's answer) and a `.git` file under
 * `core.worktree` that is not a small regular file. The resolver
 * resolves only the directory it is given: the caller decides which
 * directory is verified (D27.5, D27.6).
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
import { basename, dirname, join, resolve } from "node:path";

import { projectPlaceOf, refusedFolder, remoteNameOfGitDir } from "../brain/project-identity.ts";
import { scopedRuleKey } from "../text/index.ts";
import type { TransportReach } from "../paths/index.ts";
import {
  linkConfigPaths,
  requireBoardHost,
  type BoardHost,
  type RepositoryLayoutView,
} from "../paths/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import { readBoardFold, requireBoardStoreSource, type BoardStoreSource } from "./read.ts";
import { isPathInside } from "../fs/index.ts";

/** A card's project as the resolver found it. */
export interface BoardProjectResolution {
  readonly key: string;
  readonly via: "linked" | "repository";
}

/**
 * Whether the board holds a card of project `key` (step 5), asked only when
 * the key an earlier release gave differs from today's: the caller's own
 * answer, or the source of the store whose board is read then.
 */
export type BoardHeldProject =
  | { readonly heldProject: (key: string) => boolean; readonly source?: undefined }
  | { readonly source: BoardStoreSource; readonly heldProject?: undefined };

export type ResolveBoardProjectOptions = BoardHeldProject & {
  /** The caller's reach; below local reach nothing is resolved (L3). */
  readonly reach: TransportReach;
  /**
   * The user's home folder, named by the caller (design D26): the resolver
   * builds no path outside the vault of its own.
   */
  readonly homeDir: string;
  /** The host, whose git reader names the repository of a directory. */
  readonly boardHost: Pick<BoardHost, "environment" | "repositoryLayout">;
  /** The wall-clock budget of the git runs; the host's own when absent. */
  readonly timeoutMs?: number;
  /** The temp roots that are no project (`project-identity.ts`; the system ones when absent). */
  readonly tempRoots?: ReadonlyArray<string>;
};

/** Whether the board of `source` holds a card of project `key`; `false` when it cannot be read. */
function configuredBoardHolds(
  vault: string | null,
  source: BoardStoreSource,
): (key: string) => boolean {
  return (key) => {
    try {
      const read = readBoardFold(vault, { source });
      if ("refused" in read) return false;
      return [...read.fold.cards.values()].some((card) => card.project === key);
    } catch {
      return false;
    }
  };
}

/** The real path, or the resolved path when it cannot be resolved. */
function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

/** Whether `a` and `b` are one directory, by real path, case-folded where the platform folds case. */
function samePath(a: string, b: string): boolean {
  const ra = real(a);
  const rb = real(b);
  return isPathInside(ra, rb, process.platform) && isPathInside(rb, ra, process.platform);
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** The largest `.git` file read: `gitdir: ` and a path of any length a platform allows. */
const DOT_GIT_FILE_MAX_BYTES = 8 * 1024;

/**
 * The text of the regular file at `path` when it holds at most `max`
 * bytes, else `null`. A FIFO, a device or a folder is never read: the path
 * is checked first, opened without waiting for a FIFO's writer where the
 * platform has that flag, and checked again on the open handle, so what is
 * read is what was checked (review of WP6 and WP7, finding 4).
 */
function readSmallRegularFile(path: string, max: number): string | null {
  let stat;
  try {
    stat = statSync(path);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size > max) return null;
  let fd: number | null = null;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.size > max) return null;
    const buffer = Buffer.alloc(max + 1);
    const read = readSync(fd, buffer, 0, max + 1, 0);
    return read > max ? null : buffer.subarray(0, read).toString("utf8");
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/**
 * The git directory a checkout names: its `.git` folder, or the `gitdir:`
 * of its `.git` file (a regular file of at most a few KiB) resolved
 * against the checkout; `null` when it has neither.
 */
function checkoutGitDir(checkout: string): string | null {
  const dotGit = join(checkout, ".git");
  if (isDirectory(dotGit)) return dotGit;
  const text = readSmallRegularFile(dotGit, DOT_GIT_FILE_MAX_BYTES);
  if (text === null) return null;
  const match = /^gitdir:\s*(.+?)\s*$/m.exec(text);
  return match === null ? null : resolve(checkout, match[1]!);
}

/**
 * The project directory of a repository layout (design D27.2), or `null`
 * when it cannot be verified:
 *
 *  1. inside a submodule, the submodule's own working tree;
 *  2. in the main working tree (its git directory is the common
 *     directory), that working tree, whatever its metadata folder is
 *     named;
 *  3. in a linked worktree whose common directory is named `.git`, the
 *     folder that holds it, verified to be a directory whose own `.git` is
 *     that common directory;
 *  4. in a linked worktree of a bare repository, the common directory;
 *  5. in a linked worktree with `core.worktree` (a worktree of a
 *     submodule), that checkout, verified to be a directory whose own git
 *     directory is the common directory;
 *  6. otherwise (a linked worktree of a repository whose metadata was
 *     moved), the worktree itself: its main working tree cannot be
 *     verified (Limits 13).
 */
export function projectDirOfLayout(layout: RepositoryLayoutView): string | null {
  if (layout.superproject !== null) return layout.topLevel;
  if (samePath(layout.gitDir, layout.commonDir)) return layout.topLevel;
  if (basename(layout.commonDir).toLowerCase() === ".git") {
    const main = dirname(layout.commonDir);
    return isDirectory(main) && samePath(join(main, ".git"), layout.commonDir) ? main : null;
  }
  if (layout.bare === true) return layout.commonDir;
  if (layout.worktree !== null) {
    const checkout = layout.worktree;
    if (!isDirectory(checkout)) return null;
    const own = checkoutGitDir(checkout);
    return own !== null && samePath(own, layout.commonDir) ? checkout : null;
  }
  return layout.topLevel;
}

/**
 * Whether `path` is no project's directory: the home folder, a file system
 * root, a temp root or inside the vault, as the project identity refuses.
 */
function notAProject(path: string, vault: string, options: ResolveBoardProjectOptions): boolean {
  return refusedFolder(path, vault, {
    homeDir: options.homeDir,
    ...(options.tempRoots !== undefined ? { tempRoots: options.tempRoots } : {}),
  });
}

/**
 * The project of a card written from `dir` (see the module docblock):
 * `{ key, via }`, or `null` for none. Never throws for a directory that
 * cannot be read or a `git` that fails.
 */
export function resolveBoardProject(
  dir: string,
  vault: string | null,
  options: ResolveBoardProjectOptions,
): BoardProjectResolution | null {
  const host = requireBoardHost(options.boardHost, "resolveBoardProject", [
    "environment",
    "repositoryLayout",
  ]);
  if (options.heldProject === undefined) {
    requireBoardStoreSource(options.source, "resolveBoardProject", ["look"]);
  }
  if (vault === null || options.reach !== "local" || privateWithheld()) return null;
  const env = host.environment();
  const pointed = projectPlaceOf(dir, vault, {
    configPaths: linkConfigPaths({ platform: process.platform, home: options.homeDir, env }),
    homeDir: options.homeDir,
    ...(options.tempRoots !== undefined ? { tempRoots: options.tempRoots } : {}),
  });
  if (pointed !== null && (pointed.identity.via === "linked" || pointed.identity.via === "named")) {
    return { key: pointed.identity.key, via: "linked" };
  }
  if (isPathInside(real(dir), real(vault), process.platform)) return null;
  const layout = host.repositoryLayout(
    dir,
    options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs },
  );
  if (layout === null) return null;
  // The working tree git names must be a directory holding `dir`: a path whose
  // name holds a line break splits git's answer, and its first line names
  // another directory (review of WP6 and WP7, finding 3).
  if (
    !isDirectory(layout.topLevel) ||
    !isPathInside(real(dir), real(layout.topLevel), process.platform)
  ) {
    return null;
  }
  const projectDir = projectDirOfLayout(layout);
  if (projectDir === null) return null;
  let name = basename(projectDir);
  // A bare repository's folder loses a trailing `.git` before keying (D27.2 item 4).
  if (layout.bare === true && samePath(projectDir, layout.commonDir)) {
    name = name.replace(/\.git$/i, "");
  }
  const key = currentKey(layout, projectDir, name, vault, options);
  // The key the release before gave (step 5): its refusals, the folder's name.
  const earlier =
    earlierRefused(layout.topLevel, vault, options.homeDir) ||
    earlierRefused(projectDir, vault, options.homeDir)
      ? null
      : scopedRuleKey(name);
  if (earlier !== null && earlier !== key) {
    const held = options.heldProject ?? configuredBoardHolds(vault, options.source);
    if (held(earlier)) return { key: earlier, via: "repository" };
  }
  return key === null ? null : { key, via: "repository" };
}

/** The key of steps 2 and 3: the remote's repository name, else the folder's; `null` for a refused folder. */
function currentKey(
  layout: RepositoryLayoutView,
  projectDir: string,
  name: string,
  vault: string,
  options: ResolveBoardProjectOptions,
): string | null {
  if (notAProject(layout.topLevel, vault, options) || notAProject(projectDir, vault, options)) {
    return null;
  }
  // The remote names the project before the folder does (`project-identity.ts`),
  // so a card and a record written in one repository name one project.
  // A remote whose name gives no key falls back to the folder, as there.
  const remote = remoteNameOfGitDir(layout.commonDir, options.homeDir);
  return (remote === null ? null : scopedRuleKey(remote)) ?? scopedRuleKey(name);
}

/** Whether the release before refused `path`: the home folder, a file system root, inside the vault. */
function earlierRefused(path: string, vault: string, home: string): boolean {
  const realPath = real(path);
  return (
    samePath(realPath, home) ||
    dirname(realPath) === realPath ||
    isPathInside(realPath, real(vault), process.platform)
  );
}
