/**
 * Atomic file write helper.
 *
 * Writes the payload to a sibling temp file in the same directory, fsyncs it,
 * then renames over the target. An interrupted run leaves either the previous
 * version or the new one — never a half-written hybrid. Mirrors the Python
 * implementation in `set_config_value` and `append_event`.
 *
 * Parent-directory fsync is included so that a crash immediately after the
 * rename still surfaces the new file on remount (POSIX requires fsync of the
 * directory entry to durably persist the rename).
 */

import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fchownSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  type Stats,
  unlinkSync,
  writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import { BRAIN_ROOT_REL, foldSegment, isPathInside, landingPath } from "./fs/index.ts";

/** Whose a file or a folder is. */
export type FileOwner = Pick<Stats, "uid" | "gid">;

export interface AtomicWriteOptions {
  /**
   * File mode for the new inode, whatever the target had. Omitted, a file
   * that exists keeps its own access ({@link keepAccess}) and a new one
   * gets `newFileMode`.
   */
  readonly mode?: number;
  /**
   * Whose the new inode is when the system's administrator writes it for
   * another user, given while it is open and has no name yet. Anyone else
   * may not give a file away, and keeps it.
   */
  readonly ownerForAdministrator?: FileOwner;
  /** Mode of a file that did not exist; 0644 when omitted. */
  readonly newFileMode?: number;
  /**
   * Write through a symbolic link: the link stays and the file it names is
   * replaced ({@link linkedFile}). Off by default, where the rename
   * replaces the link itself by a file.
   */
  readonly followLink?: boolean;
  /**
   * Give the new inode exactly `mode`, past the umask, before its first
   * byte, for callers that keep a file's own permissions. It is created no
   * wider than `mode` either way.
   */
  readonly exactMode?: boolean;
  /**
   * Skip the write when the target already holds byte-identical content. Off
   * by default (a write always happens). When on, an unchanged target is left
   * untouched - no temp file, no rename, no mtime bump - which stops spurious
   * churn in a vault the user is also hand-editing.
   */
  readonly skipIfUnchanged?: boolean;
  /**
   * Compare-before-write. When set, the target must still hold exactly these
   * bytes (a string) or still be absent (`null`), checked before the temp
   * file is made and again right before each attempt at the rename;
   * otherwise the write
   * throws {@link FileDriftError} and the target is left untouched. An empty
   * string and an absent file are different states. `undefined` (the
   * default) keeps the unconditional overwrite.
   *
   * With `null` the finished file is linked into place, so a file made at
   * any moment before that is never replaced. Where no hard link can be made
   * the rename takes its place, and a file made between the last look and
   * that rename is replaced. For a string the window between the
   * final re-read and `rename(2)` stays open: it is the same advisory window
   * `skipIfUnchanged` has, and closing it needs an OS lock that vault sync
   * tools do not honour.
   */
  readonly expectBefore?: string | null;
  /**
   * Runs once the temporary file is written, immediately before each
   * attempt at the rename that publishes it, a retry after a Windows
   * sharing violation included; a throw abandons the write, the temporary
   * file is removed and the target is left untouched. The launcher's
   * steps ask here whether they still hold their lock.
   */
  readonly beforeRename?: () => void;
  /**
   * The target is a file only this program keeps, a cache or a page of its own
   * at a fixed name: one that cannot be read is replaced, since no owner's note
   * stands there.
   */
  readonly ownFile?: boolean;
  /**
   * The rename's retry policy ({@link renameWithRetry}): the platform whose
   * policy applies (the running one by default), and the seams its tests
   * pin it with.
   */
  readonly retry?: RenameRetrySeams;
}

/**
 * How a file that belongs to another program is written (a host's
 * configuration): it may hold keys of other servers, and a person may keep
 * it elsewhere behind a symbolic link. The link stays, an existing file
 * keeps its mode, and a new one is private.
 */
export const HOST_FILE_WRITE: AtomicWriteOptions = Object.freeze({
  followLink: true,
  newFileMode: 0o600,
});

/** Mode of the temporary file until its content is whole, when it replaces an existing file. */
const PRIVATE_MODE = 0o600;

/** Links followed before a chain counts as a loop, the bound Linux uses. */
const LINK_CHAIN_LIMIT = 40;

/**
 * The file a write to `path` lands in: `path` itself, or the end of the
 * chain when it is a symbolic link, wherever that is. A link whose file is
 * absent names the file to create, as opening it for writing would; when
 * the folder of that file is absent too (an unmounted disk, a removed
 * checkout) the write is refused rather than the folder invented.
 *
 * An existing file must also be readable. The caller merges into what it
 * read, and a reader that takes an unreadable file for an empty one would
 * replace everything in it.
 */
function linkedFile(path: string): string {
  let file = path;
  for (let depth = 0; isSymbolicLink(file); depth += 1) {
    if (depth >= LINK_CHAIN_LIMIT) throw new Error(`too many symbolic links at ${path}`);
    // A relative link counts from the real folder it lies in, and the
    // system resolves the folder part: `..` after a linked folder leads out
    // of the folder that link names, not back to where the link lies.
    const to = readlinkSync(file);
    if (namesDirectoryTarget(to)) {
      throw new Error(
        `${path} is a symbolic link whose target "${to}" is written as a directory, ` +
          "not a regular file; nothing was written.",
      );
    }
    const named = isAbsolute(to) ? to : `${realpathSync.native(dirname(file))}/${to}`;
    const folder = dirname(named);
    if (!existsSync(folder)) {
      throw new Error(
        `${path} is a symbolic link to ${named}, whose folder does not exist; nothing was ` +
          "written. Restore the folder or remove the link, then retry.",
      );
    }
    file = join(realpathSync.native(folder), basename(named));
  }
  const stat = statSync(file, { throwIfNoEntry: false });
  if (stat !== undefined) {
    // A device behind the link (`/dev/null`) must not become a file.
    if (!stat.isFile()) throw new Error(`${file} is not a regular file; nothing was written.`);
    accessSync(file, constants.R_OK);
  }
  return file;
}

/**
 * The text of a host's configuration that is about to be changed; empty
 * when there is none. One that exists and cannot be read is an error:
 * taken for an empty one, an uninstall would report entries as removed
 * that are still there.
 */
export function readHostFile(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT" && !hostFileExists(path)) return "";
    throw err;
  }
}

/**
 * Whether a host's configuration is there. One that cannot be looked at (a
 * folder that may not be entered, a link into a folder that is away) is an
 * error: taken for a removed one, an uninstall would forget an install
 * whose entries are still in it.
 */
export function hostFileExists(path: string): boolean {
  return existsSync(linkedFile(path));
}

function isSymbolicLink(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;
}

/**
 * The pieces of a raw symbolic-link target, split at the separators of the
 * running platform. On POSIX a backslash is an ordinary filename character.
 */
const LINK_SEPARATOR = process.platform === "win32" ? /[\\/]/ : "/";

/** `target` split into its path segments, separator rules per platform. */
export function linkTargetParts(target: string): string[] {
  return target.split(LINK_SEPARATOR);
}

/**
 * Whether a symbolic link's raw target names a directory: it ends in a
 * separator or in `.` / `..`. Resolving such a target with `dirname` and
 * `basename` would drop that requirement and let a link to `real/` or
 * `real/.` (where `real` is a regular file) be written as `real`.
 */
function namesDirectoryTarget(target: string): boolean {
  const last = linkTargetParts(target).at(-1);
  return last === "" || last === "." || last === "..";
}

/**
 * What an existing file at `target` grants, for the file that replaces it;
 * null when there is none, or on Windows, where a mode says only
 * "read-only" and a new file takes the access list of its folder.
 */
function accessOf(target: string): Stats | null {
  if (process.platform === "win32") return null;
  try {
    const stat = statSync(target, { throwIfNoEntry: false });
    return stat?.isFile() === true ? stat : null;
  } catch {
    return null; // Not reachable: the write itself reports why.
  }
}

/**
 * Give the open, still private file `fd` the access of the file it
 * replaces. The group's bits are kept only with the group itself: under
 * another group they would open the file to people the original was closed
 * to. Members of a group that is lost count as "others" from then on, so
 * others keep no right that group did not have. Never past the mode of the
 * original: where a step is refused the file stays narrower. Only an
 * original closed to its own owner opens, to the owner alone: what was just
 * written must be readable to the one who wrote it. An access list
 * is not visible here; where a file has one, the group bits read are the
 * list's mask, and the group receives them.
 */
function keepAccess(fd: number, original: Stats): void {
  let mode = original.mode & 0o777;
  if ((mode & 0o400) === 0) mode |= PRIVATE_MODE;
  const own = fstatSync(fd);
  const sameOwner = own.uid === original.uid && own.gid === original.gid;
  if (
    !sameOwner &&
    !tryChown(fd, original.uid, original.gid) &&
    !tryChown(fd, own.uid, original.gid)
  ) {
    mode &= 0o700 | ((mode >> 3) & 0o007);
  }
  if ((own.mode & 0o777) === mode) return;
  try {
    fchmodSync(fd, mode);
  } catch {
    // A filesystem without modes, or one that refuses: private is safe.
  }
}

function tryChown(fd: number, uid: number, gid: number): boolean {
  try {
    fchownSync(fd, uid, gid);
    return true;
  } catch {
    return false;
  }
}

/**
 * Error codes Windows returns while another process holds the source or
 * the target open without `FILE_SHARE_DELETE`: a sync client (Syncthing,
 * OneDrive), an editor (Obsidian), an antivirus scan, or another `o2b`
 * finishing its read. They clear within milliseconds to seconds.
 */
const WINDOWS_TRANSIENT_RENAME_CODES: ReadonlySet<string> = new Set(["EPERM", "EACCES", "EBUSY"]);

/** Total time {@link renameWithRetry} keeps retrying on Windows. */
export const WINDOWS_RENAME_RETRY_BUDGET_MS = 2_000;

/**
 * Block the calling thread for `ms` milliseconds.
 *
 * Runtime-neutral on purpose: `Atomics.wait` exists in Bun and in Node,
 * while `Bun.sleepSync` does not exist in the Node-targeted OpenClaw
 * bundle - a module that bundle reaches must wait through this.
 */
export function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * `renameSync` that rides out transient Windows sharing violations.
 *
 * On POSIX this IS `renameSync`: `rename(2)` does not care who has the
 * file open. On Windows a rename fails with EPERM/EACCES/EBUSY while any
 * handle without `FILE_SHARE_DELETE` is open on either path, so the call
 * retries with a short backoff for up to two seconds before rethrowing
 * the last error (the same policy graceful-fs applies, with a tighter
 * budget). Any other error is thrown at once.
 *
 * The wait blocks the thread (`Atomics.wait`, portable to the Node-targeted
 * OpenClaw bundle where `Bun.sleepSync` does not exist), inside the MCP
 * server too. A PERMANENT refusal - a read-only target, an ACL - carries the
 * same errno as a sharing violation, so it also spends the whole budget
 * before it is rethrown; two seconds is the price of not failing a write
 * that a sync client would have released a moment later.
 *
 * `seams` exist for tests only: the platform, the rename, the sleep and the
 * clock, so the retry policy is pinned on any host.
 */
export function renameWithRetry(
  from: string,
  to: string,
  seams: RenameRetrySeams = {},
  beforeAttempt?: () => void,
): void {
  const rename = seams.rename ?? ((a: string, b: string) => renameSync(a, b));
  withWindowsSharingRetry(() => rename(from, to), seams, beforeAttempt);
}

/**
 * `unlinkSync` with the same Windows retry as {@link renameWithRetry}: a
 * delete fails with EPERM/EBUSY while another process holds the file open
 * without `FILE_SHARE_DELETE`. POSIX: plain `unlinkSync`.
 */
export function unlinkWithRetry(
  path: string,
  seams: RenameRetrySeams = {},
  beforeAttempt?: () => void,
): void {
  const unlink = seams.unlink ?? ((p: string) => unlinkSync(p));
  withWindowsSharingRetry(() => unlink(path), seams, beforeAttempt);
}

/**
 * Runs `op`, on Windows again while it meets a sharing violation.
 * `beforeAttempt` runs immediately before every attempt, so a check it
 * makes (a lock still held) is never older than the backoff; its throw
 * ends the loop at once and is never retried.
 */
function withWindowsSharingRetry(
  op: () => void,
  seams: RenameRetrySeams,
  beforeAttempt?: () => void,
): void {
  if ((seams.platform ?? process.platform) !== "win32") {
    beforeAttempt?.();
    op();
    return;
  }
  const sleep = seams.sleep ?? sleepSync;
  // The monotonic clock: a wall clock that stands still (a test's frozen
  // clock) or steps back would never spend the budget, and the loop would
  // block its thread for ever.
  const now = seams.now ?? (() => performance.now());
  const deadline = now() + (seams.budgetMs ?? WINDOWS_RENAME_RETRY_BUDGET_MS);
  let delay = 10;
  for (;;) {
    beforeAttempt?.();
    try {
      op();
      return;
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === undefined || !WINDOWS_TRANSIENT_RENAME_CODES.has(code)) throw err;
      if (now() + delay > deadline) throw err;
      sleep(delay);
      delay = Math.min(delay * 2, 250);
    }
  }
}

/** What {@link removeTreeSync} waits for a folder another process still changes. */
const REMOVE_TREE_BUDGET_MS = 2_000;

/**
 * Remove `path` with everything below it, for a caller that reports it as
 * removed or relies on it; absent is a no-op. The return of `rmSync` does not
 * say that: Bun 1.4 stops without an error at an entry another process
 * removed first and leaves the rest, and Bun 1.5 throws `ENOTEMPTY` when one
 * was added. So the path is looked at after each attempt, the removal is
 * repeated for up to two seconds, and one that is still there throws with
 * its name. On Windows a refusal that means another process holds an entry
 * is repeated within the same time and then thrown as it came. Any other
 * refusal is thrown at once.
 *
 * `after` is the error a caller cleans up after: it stays the one that is
 * reported, and a removal that fails is a second line of its message and is
 * not thrown. The other options exist for tests only.
 */
export function removeTreeSync(
  path: string,
  seams: Pick<RenameRetrySeams, "platform" | "sleep" | "now"> & {
    readonly remove?: (path: string) => void;
    readonly after?: unknown;
  } = {},
): void {
  const remove =
    seams.remove ??
    ((p: string) => rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const now = seams.now ?? (() => performance.now());
  const deadline = now() + REMOVE_TREE_BUDGET_MS;
  const windows = (seams.platform ?? process.platform) === "win32";
  let delay = 10;
  try {
    for (;;) {
      let cause: unknown;
      let held = false;
      try {
        remove(path);
        if (lstatSync(path, { throwIfNoEntry: false }) === undefined) return;
      } catch (err) {
        const code = (err as { code?: string } | null)?.code ?? "";
        held = windows && WINDOWS_TRANSIENT_RENAME_CODES.has(code);
        if (code !== "ENOTEMPTY" && !held) throw err;
        cause = err;
      }
      if (now() + delay > deadline) {
        if (held) throw cause;
        throw Object.assign(
          new Error(`${path} was not removed whole: another process keeps changing it`, { cause }),
          { code: "ENOTEMPTY" },
        );
      }
      (seams.sleep ?? sleepSync)(delay);
      delay = Math.min(delay * 2, 250);
    }
  } catch (err) {
    if (seams.after === undefined) throw err;
    if (!(seams.after instanceof Error)) return;
    seams.after.message += `\n${err instanceof Error ? err.message : String(err)}`;
  }
}

/** Test seams of {@link renameWithRetry}. */
export interface RenameRetrySeams {
  readonly platform?: NodeJS.Platform;
  readonly rename?: (from: string, to: string) => void;
  readonly unlink?: (path: string) => void;
  readonly sleep?: (ms: number) => void;
  readonly now?: () => number;
  /**
   * How long to keep retrying on Windows, instead of the default two
   * seconds: for a rename that must not fail over a reader that holds the
   * file for one query (the search index swap).
   */
  readonly budgetMs?: number;
}

/**
 * The id line of a page the human view writer rendered
 * (`view/pages.ts`, `view/topic-pages.ts`), at the start of any line: an
 * owner may have put a property block or a title above it. The writer never
 * indents it, so an indented one is a quotation in a code block.
 */
const VIEW_PAGE_LINE_RE = /^\uFEFF?<!-- open-second-brain-view store=\S+ page=\S.*?-->[ \t]*\r?$/mu;
/** A line that opens or closes a fenced block, with the fence's own characters. */
const FENCE_LINE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/u;

/**
 * Whether `text` is a page of the human view, by the id line the view
 * writer gives it. One quoted in a code block is an example: a note that
 * explains the view stays an ordinary note. Only a block that is closed
 * quotes. A fence that is never closed, or that meets another opening line
 * of its own kind before its end, is one an owner's edit left broken: the
 * line below it is the page's own.
 */
export function isViewPageText(text: string): boolean {
  if (!VIEW_PAGE_LINE_RE.test(text)) return false;
  let fence: string | null = null;
  let quoted = false; // the open block holds an id line
  for (const line of text.split(/\r?\n/u)) {
    const [, mark, rest = ""] = FENCE_LINE_RE.exec(line) ?? [];
    const opens = mark !== undefined && !(mark.startsWith("`") && rest.includes("`"));
    if (fence !== null && mark?.startsWith(fence) === true && rest.trim() === "") {
      fence = null;
      quoted = false;
    } else if (opens && (fence === null || mark.startsWith(fence))) {
      if (quoted) return true;
      fence = mark;
    } else if (VIEW_PAGE_LINE_RE.test(line)) {
      if (fence === null) return true;
      quoted = true;
    }
  }
  return quoted;
}

/**
 * A write refused because its target is a page of the human view. The view
 * reads every change of its pages as the owner's edit, with the owner's
 * authority, so no other writer replaces one, whatever path, link or
 * configuration led to it. The view writer itself does not write here
 * (`view/page-io.ts`).
 */
export class ViewPageWriteError extends Error {
  readonly code = "VIEW_PAGE" as const;
  /** Absolute path of the page. */
  readonly path: string;

  constructor(path: string) {
    super(
      `${basename(path)} is a page of the human view, written by the view writer only: ` +
        "a change there would count as the owner's edit. The write was refused and the page " +
        "left as it is; record the change with the tool of what the page shows",
    );
    this.name = "ViewPageWriteError";
    this.path = path;
  }
}

/** Whether the file at `path` is a page of the human view; an absent or unreadable one is none. */
export function isViewPageFile(path: string): boolean {
  if (!path.toLowerCase().endsWith(".md")) return false;
  try {
    return isViewPageText(readFileSync(path, "utf8"));
  } catch {
    return false; // the write itself says what stands in its way
  }
}

/**
 * The read errors that say no page stands at a path: nothing, a folder, a
 * link to itself, or a name longer than a file can have.
 */
const NO_PAGE_CODES: ReadonlySet<string> = new Set([
  "ENOENT",
  "ENOTDIR",
  "EISDIR",
  "ELOOP",
  "ENAMETOOLONG",
]);

/** The file that makes a folder named `Brain` the brain of a vault. */
const BRAIN_MARK_FILE = "_brain.yaml";

/** The opening line of a front matter block, and what every closing line starts with. */
const FRONT_MATTER_OPEN_RE = /^---[^\S\n]*$/;
const FRONT_MATTER_FENCE = "---";

/**
 * The line by which the owner locks a page: unindented, so a field nested
 * below another one and a line of a block text are none. Without the `u`
 * flag, so that only the ASCII letters of the word match in either case.
 */
const LOCK_MARK_RE = /^(["']?)locked\1\s*:\s*(["']?)true\2(?:\s+#.*)?\s*$/i;

/**
 * Whether the front matter block `text` starts with holds the mark of a
 * locked page; undefined while the block is not closed in `text`, which for
 * a whole page means that it has none. The block ends where
 * `matchFrontmatterBlock` (`paths/frontmatter-block.ts`) ends it, so the
 * mark is read from the lines the product reads the fields from.
 */
function lockMarkIn(text: string): boolean | undefined {
  const start = text.startsWith("\uFEFF") ? 1 : 0;
  const opened = text.indexOf("\n", start);
  const first = text.slice(start, opened === -1 ? undefined : opened);
  if (!FRONT_MATTER_OPEN_RE.test(first)) return false;
  if (opened === -1) return undefined;
  let marked = false;
  for (let from = opened + 1; ;) {
    const end = text.indexOf("\n", from);
    if (from > opened + 1 && text.startsWith(FRONT_MATTER_FENCE, from)) return marked;
    if (end === -1) return undefined;
    marked ||= LOCK_MARK_RE.test(text.slice(from, end));
    from = end + 1;
  }
}

/** Bytes read of a page before its front matter block is known to be longer. */
const HEAD_BYTES = 4096;

/**
 * Whether the file at `path` holds the mark, read no further than its front
 * matter block. Each step reads four times as much, so a block that is never
 * closed is still read in linear time.
 */
function fileHoldsLockMark(path: string): boolean {
  const fd = openSync(path, "r");
  try {
    let head = Buffer.alloc(0);
    for (let size = HEAD_BYTES; ; size *= 4) {
      const chunk = Buffer.allocUnsafe(size);
      const read = readSync(fd, chunk, 0, size, null);
      head = Buffer.concat([head, chunk.subarray(0, read)]);
      const marked = lockMarkIn(head.toString("utf8"));
      if (marked !== undefined || read === 0) return marked === true;
    }
  } finally {
    closeSync(fd);
  }
}

/**
 * Whether the page at `path` is one of the product's own: it lies in a
 * folder `Brain` that holds the file of a brain. The folder is found by the
 * path as it is written and by the real one, and the page must really lie in
 * it, so a link inside `Brain` to a note of the owner is no page of the
 * product. Looked up only for a page that carries the mark or cannot be read.
 */
function isBrainPage(path: string): boolean {
  const real = landingPath(path);
  const brain = foldSegment(BRAIN_ROOT_REL);
  for (const place of new Set([resolve(path), real])) {
    for (let dir = dirname(place); dir !== dirname(dir); dir = dirname(dir)) {
      if (foldSegment(basename(dir)) !== brain) continue;
      if (!existsSync(join(dir, BRAIN_MARK_FILE))) continue;
      if (isPathInside(real, landingPath(dir), process.platform)) return true;
    }
  }
  return false;
}

/**
 * A change refused because the owner locked the page: the front matter of
 * the file says `locked: true`. The mark counts as it stands in the file and
 * never as a caller sends it, so only an edit of the file takes it away. The
 * product's own pages below `Brain/` and the pages of the human view are not
 * covered.
 */
export class LockedPageError extends Error {
  readonly code = "PAGE_LOCKED" as const;
  /** Absolute path of the page, or of the folder that holds it. */
  readonly path: string;

  /** `what` says what is locked, when that is not the page at `path` itself. */
  constructor(path: string, what = `${basename(path)} is locked by its owner`) {
    super(
      `${what} (PAGE_LOCKED), so it was left as it is. To allow the change, take the line \`locked: true\` ` +
        "out of the front matter of the page in an editor, then try again",
    );
    this.name = "LockedPageError";
    this.path = path;
  }
}

/**
 * A change refused because the page is there and cannot be read: whether its
 * owner locked it is not known.
 */
export class UnreadablePageError extends Error {
  readonly path: string;
  /** The code of the failed read (`EACCES`). */
  readonly code: string;

  constructor(path: string, cause: unknown) {
    const code = (cause as NodeJS.ErrnoException | null)?.code ?? "unknown error";
    super(
      `${basename(path)} cannot be read (${code}), so it is not known whether its owner locked ` +
        "it, and it was left as it is. Make it readable, then try again",
      { cause },
    );
    this.name = "UnreadablePageError";
    this.path = path;
    this.code = code;
  }
}

/** Whether `text`, read from the page at `path`, is that of a page its owner locked. */
export function isLockedPage(path: string, text: string): boolean {
  return lockMarkIn(text) === true && !isViewPageText(text) && !isBrainPage(path);
}

/**
 * {@link isLockedPage} for the page at `path`, of which only the front matter
 * is read. No page there is none that is locked. A Windows sharing violation
 * is waited out as `seams` allow.
 *
 * @throws {UnreadablePageError} when the page is there and cannot be read.
 */
export function isLockedPageFile(path: string, seams: RenameRetrySeams = {}): boolean {
  if (!path.toLowerCase().endsWith(".md")) return false;
  let locked = false;
  try {
    withWindowsSharingRetry(() => {
      locked = fileHoldsLockMark(path) && isLockedPage(path, readFileSync(path, "utf8"));
    }, seams);
  } catch (err) {
    if (NO_PAGE_CODES.has((err as NodeJS.ErrnoException | null)?.code ?? "")) return false;
    if (isBrainPage(path)) return false;
    throw new UnreadablePageError(path, err);
  }
  return locked;
}

/**
 * Throw {@link LockedPageError} when the owner locked the page at `path`.
 * For what removes or moves a file, which no writer of this module sees; a
 * caller that holds the text of the page already hands it over.
 *
 * @throws {UnreadablePageError} when the page is there and cannot be read.
 */
export function assertPageNotLocked(path: string, text?: string): void {
  const locked = text === undefined ? isLockedPageFile(path) : isLockedPage(path, text);
  if (locked) throw new LockedPageError(path);
}

/**
 * The pages below `folder` its owner locked, and what there could not be
 * read, each as the path it has on disk, sorted; none when no folder is
 * there. For what moves a folder whole; a link inside it is no page of it.
 */
export function lockedPagesUnder(folder: string): {
  readonly locked: ReadonlyArray<string>;
  readonly unread: ReadonlyArray<string>;
} {
  const locked: string[] = [];
  const unread: string[] = [];
  const walk = (path: string, isFolder: boolean): void => {
    try {
      if (!isFolder) {
        if (isLockedPageFile(path)) locked.push(path);
        return;
      }
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) continue;
        walk(join(path, entry.name), entry.isDirectory());
      }
    } catch (err) {
      if (!NO_PAGE_CODES.has((err as NodeJS.ErrnoException | null)?.code ?? "")) unread.push(path);
    }
  };
  walk(folder, true);
  return { locked: locked.toSorted(), unread: unread.toSorted() };
}

/**
 * Throw when the file at `target` is a page no writer here may replace: one
 * of the human view ({@link ViewPageWriteError}), one its owner locked
 * ({@link LockedPageError}), or one that cannot be read, of which neither is
 * known. A Windows sharing violation (a sync client that holds the page for a
 * moment) is waited out as `seams` allow, and stops the write when it lasts,
 * since the rename would wait it out too and replace the page. On POSIX a
 * page of the product, or a file of the program (`ownFile`), is replaced
 * without read permission: a writer clears its own page that way.
 */
function assertReplaceablePage(
  target: string,
  seams: RenameRetrySeams = {},
  ownFile = false,
): void {
  if (!target.toLowerCase().endsWith(".md")) return;
  let text = "";
  try {
    withWindowsSharingRetry(() => {
      text = readFileSync(target, "utf8");
    }, seams);
  } catch (err) {
    if (NO_PAGE_CODES.has((err as NodeJS.ErrnoException | null)?.code ?? "")) return;
    if ((seams.platform ?? process.platform) === "win32") throw err;
    if (ownFile || isBrainPage(target)) return;
    throw new UnreadablePageError(target, err);
  }
  if (isViewPageText(text)) throw new ViewPageWriteError(target);
  if (isLockedPage(target, text)) throw new LockedPageError(target);
}

/**
 * Atomic overwrite. Returns `true` when it wrote, `false` when
 * `skipIfUnchanged` short-circuited an identical write. An existing file
 * keeps its access unless `mode` names another, and until the rename the
 * temporary file is never open to anyone the original was closed to.
 */
export function atomicWriteFileSync(
  path: string,
  contents: string | Uint8Array,
  opts: AtomicWriteOptions = {},
): boolean {
  const target = opts.followLink === true ? linkedFile(path) : path;
  const expected = opts.expectBefore;
  if (expected !== undefined) assertExpectedBefore(target, expected);
  if (opts.skipIfUnchanged && isUnchanged(target, contents)) return false;
  assertReplaceablePage(target, opts.retry, opts.ownFile);
  withTempFile(
    target,
    (fd) => {
      writeAll(fd, typeof contents === "string" ? Buffer.from(contents, "utf8") : contents);
      const owner = opts.ownerForAdministrator;
      if (owner !== undefined && fstatSync(fd).uid === 0) tryChown(fd, owner.uid, owner.gid);
    },
    (tmpPath) => {
      if (expected === null) {
        opts.beforeRename?.();
        assertExpectedBefore(target, expected);
        try {
          if (linkedInto(tmpPath, target)) return;
        } catch (err) {
          if (!isFileDrift(err)) throw err;
          // A name that is a link to nothing counts as absent, and is replaced.
          assertExpectedBefore(target, expected);
        }
      }
      // POSIX `rename(2)` is atomic and clobbers an existing target — that's
      // exactly the "overwrite" semantic we want. No exclusivity guarantee.
      // Windows `MoveFileEx(REPLACE_EXISTING)` is too, once no reader holds
      // the target; the retry waits that out, and looks again before each
      // attempt.
      renameOverExpected(tmpPath, target, expected, opts.retry, opts.beforeRename);
    },
    opts.mode ?? accessOf(target) ?? opts.newFileMode ?? 0o644,
    undefined,
    opts.exactMode,
  );
  return true;
}

/** Bytes read and written per step of {@link atomicCopyFileSync}, whatever the file's size. */
const COPY_CHUNK_BYTES = 1024 * 1024;

/**
 * Atomic overwrite of `target` with the bytes of the file `source`, copied
 * in steps: the memory it takes does not grow with the file. The temp file
 * beside the target has `mode` before its first byte. With `expectBefore:
 * null` the finished copy is linked into place, so a file made at any moment
 * before that is never replaced. Where the link is refused for any reason but
 * a file that is there (what a file system without hard links answers differs
 * by platform), a rename right after a last look takes its place, and only a
 * file made between those two could be replaced. Returns the SHA-256 (hex) of
 * the bytes written, which tells this copy from a later edit of `target`.
 */
export function atomicCopyFileSync(
  source: string,
  target: string,
  opts: Pick<AtomicWriteOptions, "mode" | "exactMode" | "expectBefore"> = {},
): string {
  const expected = opts.expectBefore;
  if (expected !== undefined) assertExpectedBefore(target, expected);
  assertPageNotLocked(target);
  const written = createHash("sha256");
  const copy = (out: number): void => {
    const from = openSync(source, "r");
    try {
      const chunk = Buffer.allocUnsafe(COPY_CHUNK_BYTES);
      for (;;) {
        const read = readSync(from, chunk, 0, chunk.length, null);
        if (read === 0) return;
        const bytes = chunk.subarray(0, read);
        written.update(bytes);
        writeAll(out, bytes);
      }
    } finally {
      closeSync(from);
    }
  };
  withTempFile(
    target,
    copy,
    (tmpPath) => {
      if (expected === null && linkedInto(tmpPath, target)) return;
      renameOverExpected(tmpPath, target, expected);
    },
    opts.mode ?? accessOf(target) ?? 0o644,
    undefined,
    opts.exactMode,
  );
  return written.digest("hex");
}

/**
 * {@link renameWithRetry} over a target that still holds `expected`. It is
 * read again right before every attempt: the temp write, the fsync and the
 * wait of a retry are the slow part, and an edit that landed during them
 * must not be lost. The read is a part of the attempt, so a Windows sharing
 * violation it meets is waited out like one of the rename.
 */
function renameOverExpected(
  tmpPath: string,
  target: string,
  expected: string | null | undefined,
  seams: RenameRetrySeams = {},
  beforeAttempt?: () => void,
): void {
  const rename = seams.rename ?? renameSync;
  const lookAndRename = (from: string, to: string): void => {
    if (expected !== undefined) assertExpectedBefore(to, expected);
    rename(from, to);
  };
  renameWithRetry(tmpPath, target, { ...seams, rename: lookAndRename }, beforeAttempt);
}

/**
 * Give the finished `tmpPath` the name `target` unless something has it
 * (`FileDriftError`). False when no hard link could be made here.
 */
function linkedInto(tmpPath: string, target: string): boolean {
  try {
    linkSync(tmpPath, target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code === FILE_EXISTS_CODE) {
      throw new FileDriftError(target);
    }
    return false;
  }
  try {
    unlinkWithRetry(tmpPath);
  } catch {
    // the copy is in place; a walk knows the leftover name (`isAtomicWriteTemp`)
  }
  return true;
}

/** Write all of `bytes` at the file position of `fd`. */
function writeAll(fd: number, bytes: Uint8Array): void {
  let written = 0;
  while (written < bytes.byteLength) {
    written += writeSync(fd, bytes, written, bytes.byteLength - written);
  }
}

/**
 * True when `target` exists and already holds byte-identical `contents`. A
 * read error is treated as "changed" so a genuine write still proceeds.
 */
function isUnchanged(target: string, contents: string | Uint8Array): boolean {
  if (!existsSync(target)) return false;
  try {
    return typeof contents === "string"
      ? readFileSync(target, "utf8") === contents
      : readFileSync(target).equals(contents);
  } catch {
    return false;
  }
}

/**
 * Is `target` in the `expected` state: absent for `null`, holding exactly
 * these bytes for a string? The one definition of drift, shared by the
 * write below and by callers that check a batch before writing any of it.
 *
 * Valid UTF-8 is compared byte for byte, so any real edit is drift. Bytes
 * that are not valid UTF-8 can never equal an encoded string, yet the
 * caller's `expected` came from a lossy UTF-8 read of those same bytes; for
 * them the lossy decodings are compared instead, or an untouched legacy file
 * would be refused on every attempt. Known limits of that lossy arm: two
 * different invalid sequences that decode to the same text (0xfe and 0xff
 * both become U+FFFD) are indistinguishable, and so is a valid UTF-8 file
 * whose literal U+FFFD character was replaced by an invalid byte, because
 * the edited file decodes back to the text the caller read. A read error
 * other than "absent" propagates - an
 * unreadable target cannot be shown to be unchanged.
 */
export function fileMatchesExpected(target: string, expected: string | null): boolean {
  let current: Buffer;
  try {
    current = readFileSync(target);
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code !== "ENOENT") throw err;
    return expected === null;
  }
  if (expected === null) return false;
  if (current.equals(Buffer.from(expected, "utf8"))) return true;
  return !isUtf8(current) && current.toString("utf8") === expected;
}

/** Throw {@link FileDriftError} unless {@link fileMatchesExpected} holds. */
function assertExpectedBefore(target: string, expected: string | null): void {
  if (!fileMatchesExpected(target, expected)) throw new FileDriftError(target);
}

/** Stable code a {@link FileDriftError} carries, for `isFileDrift`. */
const FILE_DRIFT_CODE = "FILE_DRIFT";

/**
 * A compare-before-write refused: the target no longer holds the bytes (or
 * the absence) the caller read, so writing would overwrite a change the
 * caller never saw. Named like {@link FileAlreadyExistsError}, its sibling
 * refusal for a create.
 */
export class FileDriftError extends Error {
  readonly code: typeof FILE_DRIFT_CODE = FILE_DRIFT_CODE;
  /** Absolute path whose state drifted. */
  readonly path: string;

  constructor(path: string) {
    super(
      `file changed since it was read: ${path}; the write was refused ` +
        "and the file left as it is. Re-read it and retry.",
    );
    this.name = "FileDriftError";
    this.path = path;
  }
}

/** Is `err` a {@link FileDriftError}, directly or nested on `.cause`? */
export function isFileDrift(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth < CAUSE_WALK_LIMIT; depth += 1) {
    if (typeof current !== "object" || current === null) return false;
    if ((current as { readonly code?: unknown }).code === FILE_DRIFT_CODE) return true;
    current = (current as { readonly cause?: unknown }).cause;
  }
  return false;
}

export interface AtomicWriteTextOptions {
  /** File mode for the new inode. Defaults to private `0o600`. */
  readonly mode?: number;
  /**
   * Pre-write gate: runs against the candidate text BEFORE anything
   * touches the filesystem. A throw aborts the write and leaves the
   * existing target untouched — used by config writers that must never
   * persist a payload their own parser would reject.
   */
  readonly validate?: (candidate: string) => void;
  /**
   * Skip the write when the target already holds byte-identical content.
   * Off by default. The validate hook still runs first so a rejected
   * payload never counts as "unchanged".
   */
  readonly skipIfUnchanged?: boolean;
  /**
   * A time on `now`'s clock (default `Date.now`) past which the rename into
   * place is not started: asked right before every attempt, so a temporary
   * file whose write ran past it is removed, the target is left as it was
   * and the write throws; a Windows sharing violation is retried only
   * until it, never for the rename's own two seconds; and a rename that
   * lands after it counts as written, but the directory flush after it is
   * not started. For a caller with one deadline for a whole short write (a
   * hook's).
   */
  readonly deadline?: { readonly at: number; readonly now?: () => number };
  /** Write through a symbolic link, as {@link AtomicWriteOptions.followLink}. */
  readonly followLink?: boolean;
}

/**
 * Validated atomic overwrite for sensitive text files (configs,
 * schema documents). Same temp-file + fsync + rename pipeline as
 * {@link atomicWriteFileSync}, plus a validation hook and a private
 * default mode. Returns `true` when it wrote, `false` when
 * `skipIfUnchanged` short-circuited an identical write.
 */
export function atomicWriteText(
  path: string,
  candidate: string,
  opts: AtomicWriteTextOptions = {},
): boolean {
  opts.validate?.(candidate);
  const targetPath = opts.followLink === true ? linkedFile(path) : path;
  if (opts.skipIfUnchanged && isUnchanged(targetPath, candidate)) return false;
  const deadline = opts.deadline;
  // The one clock of the deadline: the page read, the rename and the directory flush.
  const clock = deadline?.now ?? Date.now;
  assertReplaceablePage(
    targetPath,
    deadline === undefined ? {} : { now: clock, budgetMs: Math.max(0, deadline.at - clock()) },
  );
  withTempFile(
    targetPath,
    candidate,
    (tmpPath) => {
      if (deadline === undefined) {
        renameWithRetry(tmpPath, targetPath);
        return;
      }
      renameWithRetry(
        tmpPath,
        targetPath,
        { now: clock, budgetMs: Math.max(0, deadline.at - clock()) },
        () => {
          if (clock() >= deadline.at) {
            throw new Error(`the deadline passed before ${targetPath} was renamed into place`);
          }
        },
      );
    },
    opts.mode ?? 0o600,
    // A rename slow enough to pass the deadline still wrote the file: the
    // directory flush after it is not started.
    deadline === undefined ? undefined : () => clock() < deadline.at,
  );
  return true;
}

/**
 * The errno POSIX `link(2)` sets when the destination name is already taken.
 * Named once so the thrown class, the predicate and the cause walk cannot
 * drift apart on three copies of a string literal.
 */
const FILE_EXISTS_CODE = "EEXIST";

/** Bound on how far {@link isFileAlreadyExists} follows the `cause` chain. */
const CAUSE_WALK_LIMIT = 8;

/** Optional detail carried by a {@link FileAlreadyExistsError}. */
export interface FileAlreadyExistsOptions {
  /**
   * Human-readable label for what the caller was creating (`"signal"`,
   * `"dead-end"`). Present only when a wrapper knows the artifact kind;
   * this leaf never does.
   */
  readonly kind?: string;
  /**
   * Path as the message should render it — a vault-relative path where an
   * absolute one would leak the operator's home directory into output.
   * Defaults to `path`, which stays the structured, machine-readable field.
   */
  readonly displayPath?: string;
  /** The underlying failure, normally the native `link(2)` errno error. */
  readonly cause?: unknown;
}

/**
 * A file could not be created because the name was already taken.
 *
 * This lives in the leaf that owns `linkSync` rather than in the vault
 * writer above it, so that recognising a collision never costs an import of
 * `vault.ts`: the losing side of a race is usually a slug allocator or a
 * capture writer that has no business depending on the frontmatter layer.
 *
 * It deliberately carries the SAME errno the kernel does instead of a
 * bespoke code. The rejected alternative was a private code (`"FILE_EXISTS"`)
 * plus a translation at the boundary: every existing consumer of this write
 * path already branches on `err.code === "EEXIST"` (`portability/okf.ts`,
 * `write-session/store.ts`, `notes/create-note.ts`), so a private code would
 * have silently stopped matching in three places while the type-checker
 * stayed quiet. Sharing the errno makes the class strictly additive: `.code`
 * keeps working, and `.path` / `.kind` are new.
 */
export class FileAlreadyExistsError extends Error {
  /** Same errno the native `link(2)` failure carries. */
  readonly code: typeof FILE_EXISTS_CODE = FILE_EXISTS_CODE;
  /** Absolute path that was already taken. */
  readonly path: string;
  /** Artifact label supplied by a wrapper, if any. */
  readonly kind: string | undefined;

  constructor(path: string, opts: FileAlreadyExistsOptions = {}) {
    super(fileAlreadyExistsMessage(opts.displayPath ?? path, opts.kind), { cause: opts.cause });
    this.name = "FileAlreadyExistsError";
    this.path = path;
    this.kind = opts.kind;
  }
}

/**
 * The two message shapes, in one place.
 *
 * The kinded form is byte-identical to the wording `writeFrontmatterAtomic`
 * has thrown since before this class existed, because that string is what
 * CLI verbs and MCP envelopes print; the remedy is deliberately NOT appended
 * there. The kindless form is the one nobody was rendering, so it gets the
 * remedy the project's error convention asks for.
 */
function fileAlreadyExistsMessage(displayPath: string, kind: string | undefined): string {
  if (kind) return `${kind} already exists: ${displayPath}`;
  return (
    `file already exists: ${displayPath}; this create refuses to overwrite. ` +
    "Retry under a different name, or write with overwrite semantics if replacing it is intended."
  );
}

/**
 * Is `err` a "the name was already taken" failure, however it was wrapped?
 *
 * One predicate for every call site, so that no caller has to match on a
 * message, and no caller has to know whether the collision reached it as the
 * typed class, as the raw errno from `link(2)`, or nested one level down on
 * `.cause` because a wrapper re-threw it. The walk is bounded rather than
 * recursive-until-null: a `cause` chain can be made cyclic by a caller, and a
 * hang inside an error handler is a worse failure than a missed match.
 *
 * The class is matched by the same errno test as the native error rather
 * than by a separate `instanceof` branch — see {@link FileAlreadyExistsError}
 * for why it shares the kernel's code.
 */
export function isFileAlreadyExists(err: unknown): boolean {
  return findFileAlreadyExists(err, () => true) !== null;
}

/**
 * Is `err` a collision on THIS path specifically?
 *
 * The errno alone answers "something already existed", which is a weaker
 * question than most callers are actually asking. A caller that resolves a
 * collision by trying a different NAME - the snapshot run-id ladder in
 * `brain/snapshot-gate.ts` - needs the collision to be about the name it is
 * laddering, because every other EEXIST on the way to that write is a
 * different failure with a different remedy. It read the errno alone until
 * GitHub #167, where `mkdir Brain/.snapshots` failing with EEXIST - the
 * archive DIRECTORY, before any archive was touched - was resolved as
 * "a peer took this run id", laddered through every candidate, and reported
 * as an id exhaustion that had not happened.
 *
 * Kept beside {@link isFileAlreadyExists} rather than in the one module that
 * needs it today, because the two share the whole of their difficulty: the
 * errno constant, the bounded `cause` walk, and the fact that a collision can
 * arrive as the typed class, as the raw errno, or nested under a wrapper.
 * A private copy elsewhere would be a second answer to the same question and
 * would drift from this one.
 *
 * A node in the chain that carries the errno but no `path` does not match:
 * it cannot be shown to be about `path`, and treating "unknown" as "yours"
 * is exactly the assumption that produced the fictional error above. Paths
 * are compared after `resolve`, so a relative and an absolute spelling of
 * the same file agree.
 */
export function isFileAlreadyExistsAt(err: unknown, path: string): boolean {
  const target = resolve(path);
  return (
    findFileAlreadyExists(err, (node) => {
      const found = (node as { readonly path?: unknown }).path;
      return typeof found === "string" && resolve(found) === target;
    }) !== null
  );
}

/**
 * The shared bounded walk behind both predicates: the first node in the
 * `cause` chain that carries the EEXIST errno AND satisfies `accept`, or
 * `null`. Bounded rather than recursive-until-null because a `cause` chain
 * can be made cyclic by a caller, and a hang inside an error handler is a
 * worse failure than a missed match.
 */
function findFileAlreadyExists(err: unknown, accept: (node: object) => boolean): object | null {
  let current: unknown = err;
  for (let depth = 0; depth < CAUSE_WALK_LIMIT; depth += 1) {
    if (typeof current !== "object" || current === null) return null;
    if ((current as NodeJS.ErrnoException).code === FILE_EXISTS_CODE && accept(current)) {
      return current;
    }
    current = (current as { readonly cause?: unknown }).cause;
  }
  return null;
}

/**
 * Like {@link atomicWriteFileSync} but fails with
 * {@link FileAlreadyExistsError} if `target` already exists, atomically.
 * Implemented via `link(2)` instead of
 * `rename(2)` because POSIX `link` returns EEXIST when the destination
 * inode is taken — there is no `rename`-with-no-clobber primitive that's
 * portable.
 *
 * Use this where the caller's "refuse to overwrite" guarantee must be
 * race-free: a plain `existsSync(target) || writeFileSync(...)` is
 * vulnerable to TOCTOU when two processes (CLI + MCP server, concurrent
 * agents) target the same path in parallel.
 *
 * Requires `tmpPath` and `target` to live on the same filesystem, which
 * is guaranteed because the temp file is placed alongside the target.
 *
 * A taken destination is the ONE failure this primitive exists to report,
 * so it leaves as a typed error naming the path rather than as the native
 * errno, whose message is a `link(2)` trace mentioning a temp file the
 * caller never asked for. Every other errno propagates untouched: a full
 * disk or a read-only mount is not a collision and must not be retried as
 * one.
 */
export function atomicCreateFileSyncExclusive(
  target: string,
  contents: string | Uint8Array,
  opts: AtomicCreateExclusiveOptions = {},
): void {
  withTempFile(
    target,
    contents,
    (tmpPath) => {
      try {
        linkSync(tmpPath, target);
      } catch (err) {
        if ((err as NodeJS.ErrnoException | null)?.code === FILE_EXISTS_CODE) {
          throw new FileAlreadyExistsError(target, { cause: err });
        }
        throw err;
      } finally {
        // Always remove the temp inode regardless of whether linkSync
        // succeeded — the temp is an implementation detail.
        try {
          unlinkSync(tmpPath);
        } catch {
          // already gone; ignore
        }
      }
    },
    opts.mode ?? 0o644,
  );
}

/** Options of {@link atomicCreateFileSyncExclusive}. */
export interface AtomicCreateExclusiveOptions {
  /**
   * File mode for the new inode. Defaults to `0o644`, the mode every
   * existing caller was created with; secret-bearing writes (host
   * settings backups) pass `0o600` explicitly.
   */
  readonly mode?: number;
}

/** A copy of a file that is about to change could not be made, so nothing was changed. */
export class HostCopyError extends Error {
  constructor(file: string, why: string, options?: { readonly cause?: unknown }) {
    super(`no copy of ${file} could be made (${why}), so it was left as it is`, options);
    this.name = "HostCopyError";
  }
}

/** Names tried for one copy: `<file>.bak.<ms>`, then `-2`, `-3` and so on. */
const HOST_COPY_ATTEMPTS = 128;

/**
 * The first name beside `file` that `take` could give what is kept of it.
 * `take` answers false for a name that is in use, and is never asked to
 * replace one. An error names `kept`, what the name is for.
 */
function keptBeside(file: string, take: (name: string) => boolean, kept = file): string {
  const base = `${file}.bak.${Date.now()}`;
  for (let attempt = 1; attempt <= HOST_COPY_ATTEMPTS; attempt += 1) {
    const name = attempt === 1 ? base : `${base}-${attempt}`;
    try {
      if (take(name)) return name;
    } catch (err) {
      throw new HostCopyError(kept, (err as Error).message, { cause: err });
    }
  }
  throw new HostCopyError(kept, `${HOST_COPY_ATTEMPTS} names are in use`);
}

/**
 * Write `bytes` into a new private file `copy`; false when the name is in
 * use. Without a hard link, which some file systems lack.
 */
function createCopy(copy: string, bytes: Uint8Array): boolean {
  let fd: number;
  try {
    fd = openSync(copy, "wx", PRIVATE_MODE);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === FILE_EXISTS_CODE) return false;
    throw err;
  }
  try {
    writeAll(fd, bytes);
    fsyncSync(fd);
  } catch (err) {
    closeSync(fd);
    unlinkWithRetry(copy);
    throw err;
  }
  closeSync(fd);
  return true;
}

/** The bytes of `file`, null when there is none. */
function bytesOf(file: string): Buffer | null {
  try {
    return readFileSync(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * Run `change`, which may change the file of a host at `path`, with the
 * bytes from before kept in a copy beside it, for a link beside the file it
 * names. Returns the path of the copy, or null when the bytes stayed equal
 * and the copy was taken away again. A copy that cannot be made stops the
 * change.
 */
export function withHostCopy(path: string, change: () => void): string | null {
  const file = linkedFile(path);
  const before = bytesOf(file);
  if (before === null) {
    change();
    return null;
  }
  const copy = keptBeside(file, (kept) => createCopy(kept, before));
  const unchanged = (): boolean => {
    try {
      return bytesOf(file)?.equals(before) === true;
    } catch {
      // What cannot be read any more is not what stood there.
      return false;
    }
  };
  try {
    change();
  } catch (err) {
    // A file another program changed meanwhile was not changed here.
    if (isFileDrift(err) || unchanged()) {
      unlinkWithRetry(copy);
      throw err;
    }
    throw new Error(`${(err as Error).message}; ${file} as it was before is kept at ${copy}`, {
      cause: err,
    });
  }
  if (!unchanged()) return copy;
  unlinkWithRetry(copy);
  return null;
}

/**
 * Give the file of a host at `path` the text `next`, or remove it for
 * null, with the bytes from before kept beside it ({@link withHostCopy}).
 * Returns the path of the copy; null when there was no file, or when it
 * already holds `next` and nothing was written, or when `path` was a link
 * and only the link was removed or replaced: the file it names stays as it is.
 *
 * `expectBefore` is the text the caller read, as {@link readHostFile} gives
 * it: empty also stands for no file. Without it whatever is there now is
 * replaced.
 */
export function replaceHostFile(
  path: string,
  next: string | null,
  opts: AtomicWriteOptions = HOST_FILE_WRITE,
): string | null {
  const file = opts.followLink === true ? linkedFile(path) : path;
  const present = bytesOf(file);
  const read = opts.expectBefore;
  const expectBefore = read === "" && present === null ? null : read;
  if (expectBefore !== undefined) assertExpectedBefore(file, expectBefore);
  if (next === null ? present === null : present?.equals(Buffer.from(next, "utf8")) === true) {
    return null;
  }
  return withHostCopy(file, () => {
    if (next !== null) {
      atomicWriteFileSync(file, next, { ...opts, expectBefore });
      return;
    }
    if (expectBefore !== undefined) assertExpectedBefore(file, expectBefore);
    unlinkWithRetry(path);
  });
}

/**
 * Take what stands at `path`, a folder for one, out of the way of a file of
 * ours: it gets a name of its own beside it, or beside `place` where a host
 * reads everything in that folder. The name is returned.
 */
export function moveAside(path: string, place = path): string {
  const take = (name: string): boolean => {
    if (lstatSync(name, { throwIfNoEntry: false }) !== undefined) return false;
    renameWithRetry(path, name);
    return true;
  };
  return keptBeside(place, take, path);
}

/** The longest file name common file systems take, in bytes. */
const NAME_MAX_BYTES = 255;

/**
 * Internal helper: write `contents` (bytes, or a step that writes them to
 * the open file) to a sibling temp file (atomic + fsynced),
 * then call `commit` to attach the temp inode to the final path. The temp
 * file is unlinked on any failure; durability fsync of the parent directory
 * is best-effort after a successful commit, and skipped when `flushDir`
 * answers `false` (a caller whose deadline passed during the commit).
 * `access` is the mode of the file, or the existing file whose access it
 * takes over; then it is private until its content is whole.
 */
function withTempFile(
  target: string,
  contents: string | Uint8Array | ((fd: number) => void),
  commit: (tmpPath: string) => void,
  access: number | Stats,
  flushDir?: () => boolean,
  exactMode = false,
): void {
  const dir = dirname(target);
  mkdirSync(dir, { recursive: true });

  // pid + ms timestamp alone collide when two writes for the same target
  // hit within the same millisecond (concurrent writers bypassing the
  // lockfile path). The random suffix makes openSync(..., "wx") safely
  // unique even in that race.
  const suffix = `.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  const named = `.${basename(target)}${suffix}`;
  // A target whose name leaves no room for the suffix is staged under a fixed one.
  const tmpName = Buffer.byteLength(named) <= NAME_MAX_BYTES ? named : `.long-name${suffix}`;
  const tmpPath = join(dir, tmpName);

  let fd: number | null = null;
  let committed = false;
  try {
    fd = openSync(tmpPath, "wx", typeof access === "number" ? access : PRIVATE_MODE);
    if (exactMode && typeof access === "number" && (fstatSync(fd).mode & 0o7777) !== access) {
      fchmodSync(fd, access);
    }
    if (typeof contents === "function") contents(fd);
    else writeAll(fd, typeof contents === "string" ? Buffer.from(contents, "utf8") : contents);
    if (typeof access !== "number") keepAccess(fd, access);
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    commit(tmpPath);
    committed = true;
    if (flushDir !== undefined && !flushDir()) return;

    // Durably persist the new directory entry by fsyncing the parent dir.
    // Node has no portable directory fsync; on Linux the open-O_RDONLY trick works.
    try {
      const dfd = openSync(dir, "r");
      try {
        fsyncSync(dfd);
      } finally {
        closeSync(dfd);
      }
    } catch {
      // Directory fsync is a best-effort durability optimization.
      // Failure on platforms that don't support it (rare) is not fatal —
      // the rename/link itself is already atomic at the inode level.
    }
  } catch (err) {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore
      }
    }
    if (!committed) {
      try {
        unlinkSync(tmpPath);
      } catch {
        // tmp file may not exist if openSync failed
      }
    }
    throw err;
  }
}

/**
 * Whether `name` is a temporary file an atomic write of this module is
 * making (`.<target>.<pid>.<ms>.<hex>.tmp`): transient, renamed onto its
 * target or removed when the write ends, so a walk over a folder that
 * writers are using never reads it as data.
 */
export function isAtomicWriteTemp(name: string): boolean {
  return ATOMIC_TEMP_RE.test(name);
}

const ATOMIC_TEMP_RE = /^\..+\.\d+\.\d+\.[0-9a-f]*\.tmp$/;

/** The writer token between a target's name and `.tmp`: a pid, or a freshen claim token. */
const WRITER_TEMP_TOKEN_RE = /\.(?:\d+|fr-[0-9a-f-]+)$/;

/**
 * The names of the file a temporary file of one of this product's
 * writers is renamed onto, or none when `name` is no such temp file. The
 * one place that knows those names:
 *
 *  - an atomic write of this module, `.<target>.<pid>.<ms>.<hex>.tmp`;
 *  - a writer that stages beside its target, `<target>.tmp` (the
 *    secret stores, the maintenance journal compaction),
 *    `<target>.<pid>.tmp` (a lane page's archive copy) and
 *    `<target>.fr-<uuid>.tmp` (the search freshen claim).
 *
 * Each such file is transient and holds no data of its own: the file it
 * becomes is read once it is there. A caller treats it as its target
 * would be treated only when something claims that target, so an unknown
 * `.tmp` file stays unknown.
 */
export function writerTempOriginals(name: string): string[] {
  if (ATOMIC_TEMP_RE.test(name)) {
    return [name.slice(1).replace(/\.\d+\.\d+\.[0-9a-f]*\.tmp$/, "")];
  }
  if (!name.endsWith(".tmp") || name.length <= ".tmp".length) return [];
  const target = name.slice(0, -".tmp".length);
  const out = [target];
  if (WRITER_TEMP_TOKEN_RE.test(target)) out.push(target.replace(WRITER_TEMP_TOKEN_RE, ""));
  return out.filter((n) => n !== "");
}

/** The suffix of the sibling a lock writer creates beside the file it holds (`<target>.lock`). */
export const LOCK_SIBLING_SUFFIX = ".lock";

/**
 * The name of the file a `<target>.lock` sibling would be the lock of
 * (`sync-lockfile.ts`, the self-heal workers' claims, a metrics append),
 * or null when `name` does not have that form. The name alone does not
 * say the file is a lock: a person's `notes.md.lock` has it too
 * (`brain/snapshot-transient.ts` asks for more).
 */
export function lockSiblingOriginal(name: string): string | null {
  if (!name.endsWith(LOCK_SIBLING_SUFFIX) || name.length <= LOCK_SIBLING_SUFFIX.length) return null;
  return name.slice(0, -LOCK_SIBLING_SUFFIX.length);
}
