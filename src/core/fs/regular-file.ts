/**
 * Reads of a session log that is a regular file and nothing else (change
 * task-board; review of WP12, ruling 5). A FIFO, a socket, a device or a
 * directory under a session root is never opened for a read: a FIFO would
 * hold the read until a writer comes. A symlink is followed only to a
 * regular file. The descriptor is opened without waiting
 * (`O_NONBLOCK` where the platform has it) and checked again on the
 * descriptor itself, so a path swapped for a FIFO after the check is not
 * read either. Nothing here writes, and nothing but {@link compareFiles} throws.
 *
 * {@link readOwnRegularFile} follows no link at the file's own name
 * (review of WP18, finding 3): it reads the vault board's files and the vault's plugin
 * lists for "show the board", where a link, a FIFO or a device at the name
 * means the file is not there. {@link readOwnRegularBytes} reads the same
 * way as bytes: the pulse page's packaged shell and icons at the start of
 * its listener.
 *
 * {@link derivedDirIsSymlinked} and {@link readRegularFileNoFollow} guard
 * the machine-local derived state kept inside a vault
 * (`<vault>/.open-second-brain/...`): hook state, the inject cache, the
 * search focus. A vault can arrive from elsewhere (a clone, a synced
 * folder, an archive), so any directory on the way to a derived file may be
 * a symbolic link to a location outside the vault. Readers and writers of
 * derived state ask the first and refuse such a tree, and read the leaf
 * through the second, which never follows a leaf link. Writers replace the
 * leaf by an atomic rename, which swaps a leaf link for a regular file
 * instead of writing through it.
 *
 * {@link compareFiles} compares two files in steps, whatever they are, so
 * that the memory it takes does not grow with them; it throws what a read
 * throws.
 */

import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

/** `O_NONBLOCK` where the platform defines it (POSIX); 0 elsewhere. */
const NONBLOCK = (constants as { O_NONBLOCK?: number }).O_NONBLOCK ?? 0;
/** `O_NOFOLLOW` where the platform defines it (POSIX); 0 elsewhere. */
const NOFOLLOW = (constants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0;

/** Whether `path` itself is a regular file: a link is not followed. Never throws. */
export function isOwnRegularFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

/** Whether `path` itself is a directory: a link is not followed. Never throws. */
export function isOwnDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The first `maxBytes` of the regular file at `path` as text, the file
 * itself not a link and nothing waited for; `null` when it is no regular
 * file, a link, cannot be read, or, with `whole`, is larger than
 * `maxBytes`. A link among the folders above it is followed.
 */
export function readOwnRegularFile(
  path: string,
  maxBytes: number,
  options: { readonly whole?: boolean } = {},
): string | null {
  return readOwnRegularBytes(path, maxBytes, options)?.toString("utf8") ?? null;
}

/**
 * The first `maxBytes` of the regular file at `path` as bytes, read as
 * {@link readOwnRegularFile} reads its text: the file itself not a link,
 * nothing waited for, `null` on the same refusals.
 */
export function readOwnRegularBytes(
  path: string,
  maxBytes: number,
  options: { readonly whole?: boolean } = {},
): Buffer | null {
  if (!isOwnRegularFile(path)) return null;
  let fd: number | null = null;
  try {
    fd = openSync(path, constants.O_RDONLY | NONBLOCK | NOFOLLOW);
    const stat = fstatSync(fd);
    if (!stat.isFile()) return null;
    if (options.whole === true && stat.size > maxBytes) return null;
    const want = Math.min(stat.size, maxBytes);
    const buffer = Buffer.alloc(want);
    let offset = 0;
    while (offset < want) {
      const read = readSync(fd, buffer, offset, want - offset, offset);
      if (read === 0) break;
      offset += read;
    }
    return buffer.subarray(0, offset);
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

const CHUNK_BYTES = 1024 * 1024;

/** Whether `path` names a regular file, a symlink followed only to one. Never throws. */
export function isRegularFile(path: string): boolean {
  try {
    const link = lstatSync(path);
    return link.isSymbolicLink() ? statSync(path).isFile() : link.isFile();
  } catch {
    return false;
  }
}

/**
 * The whole regular file at `path` as text, a symlink followed only to a
 * regular file and nothing waited for (a FIFO, a socket, a device or a
 * directory is never opened for a read); `null` when it is no regular
 * file or cannot be read.
 */
export function readRegularText(path: string): string | null {
  const file = openRegularFile(path);
  if (file === null) return null;
  try {
    return readFileSync(file.fd, "utf8");
  } catch {
    return null;
  } finally {
    closeSync(file.fd);
  }
}

/** `path` opened for reading when it is a regular file: its descriptor and size, or `null`. */
function openRegularFile(path: string): { readonly fd: number; readonly size: number } | null {
  if (!isRegularFile(path)) return null;
  let fd: number | null = null;
  try {
    fd = openSync(path, constants.O_RDONLY | NONBLOCK);
    const stat = fstatSync(fd);
    if (stat.isFile()) return { fd, size: stat.size };
  } catch {
    // Not opened, or not looked at: no read.
  }
  if (fd !== null) closeSync(fd);
  return null;
}

/**
 * The head of the regular file at `path` as text: at least `headBytes`
 * (fewer when the file is shorter), and its whole first line when that is
 * longer, up to `firstLineMaxBytes`; `null` when it is no regular file or
 * cannot be read.
 */
export function readRegularHead(
  path: string,
  headBytes: number,
  firstLineMaxBytes: number,
): string | null {
  const file = openRegularFile(path);
  if (file === null) return null;
  try {
    const parts: Buffer[] = [];
    const chunk = Buffer.alloc(64 * 1024);
    let offset = 0;
    let lineEnded = false;
    while (offset < (lineEnded ? headBytes : firstLineMaxBytes)) {
      const want = Math.min(chunk.length, (lineEnded ? headBytes : firstLineMaxBytes) - offset);
      const read = readSync(file.fd, chunk, 0, want, offset);
      if (read === 0) break;
      const piece = Buffer.from(chunk.subarray(0, read));
      lineEnded ||= piece.includes(0x0a);
      parts.push(piece);
      offset += read;
    }
    return Buffer.concat(parts).toString("utf8");
  } catch {
    return null;
  } finally {
    closeSync(file.fd);
  }
}

/**
 * What {@link readRegularHeadBytes} answers: the bytes it read from the
 * one open descriptor, and whether that read reached the end of the file
 * (a head reader needs both - the bytes to decode, the flag to decide
 * whether a trailing line without a newline is complete).
 */
export interface RegularHeadRead {
  /** Every byte the read took from the file, in order. */
  readonly bytes: Buffer;
  /** Whether the read ran into the end of the file rather than a bound. */
  readonly atEndOfFile: boolean;
}

/**
 * Up to `maxBytes` bytes of the regular file at `path`, read in chunks of
 * 64 KiB from the one open descriptor, and stopping at the first of: the
 * file's end, `maxBytes` read, or `maxLines` newline-terminated lines
 * found. The end of the file is stated only by a read that returns 0
 * bytes, so `atEndOfFile` is stated beside the bytes instead of left to a
 * second look at the path: a read smaller than the one asked for is no
 * end, for a file appended to while it is read may answer a short read
 * well before its end. When the loop ends because the byte bound was
 * reached, `atEndOfFile` is `false`; when the line bound ends it, one
 * more read decides. `null` when it is no regular file, a link to
 * something else, or cannot be read. Nothing here throws, and nothing
 * here writes.
 */
export function readRegularHeadBytes(
  path: string,
  maxBytes: number,
  maxLines: number,
): RegularHeadRead | null {
  const file = openRegularFile(path);
  if (file === null) return null;
  try {
    const parts: Buffer[] = [];
    const chunk = Buffer.alloc(64 * 1024);
    let offset = 0;
    let newlines = 0;
    let atEndOfFile = false;
    while (offset < maxBytes && newlines < maxLines) {
      const want = Math.min(chunk.length, maxBytes - offset);
      const read = readSync(file.fd, chunk, 0, want, offset);
      if (read === 0) {
        atEndOfFile = true;
        break;
      }
      const piece = Buffer.from(chunk.subarray(0, read));
      for (let i = piece.indexOf(0x0a); i >= 0; i = piece.indexOf(0x0a, i + 1)) newlines += 1;
      parts.push(piece);
      offset += read;
    }
    // The line bound ended the loop: whether the file also ends there is
    // stated only by a read that returns 0 bytes, so one more read asks.
    if (!atEndOfFile && newlines >= maxLines && offset < maxBytes) {
      const more = readSync(file.fd, chunk, 0, 1, offset);
      if (more === 0) atEndOfFile = true;
    }
    return { bytes: Buffer.concat(parts), atEndOfFile };
  } catch {
    return null;
  } finally {
    closeSync(file.fd);
  }
}

/** What {@link hashRegularFile} answers: the SHA-256 hex, or the size past the bound. */
export type BoundedHash = { readonly hash: string } | { readonly over: number };

/**
 * The SHA-256 hex of the regular file at `path`, read in chunks of a
 * mebibyte; `{ over }` when it holds more than `maxBytes` (at open, or
 * once its reading passes the bound while it grows), with nothing hashed;
 * `null` when it is no regular file or cannot be read.
 */
export function hashRegularFile(path: string, maxBytes: number): BoundedHash | null {
  const file = openRegularFile(path);
  if (file === null) return null;
  try {
    if (file.size > maxBytes) return { over: file.size };
    const hash = createHash("sha256");
    const chunk = Buffer.alloc(CHUNK_BYTES);
    let offset = 0;
    for (;;) {
      const read = readSync(file.fd, chunk, 0, chunk.length, offset);
      if (read === 0) break;
      offset += read;
      if (offset > maxBytes) return { over: offset };
      hash.update(chunk.subarray(0, read));
    }
    return { hash: hash.digest("hex") };
  } catch {
    return null;
  } finally {
    closeSync(file.fd);
  }
}

/**
 * The SHA-256 hex of the first `bytes` bytes of the regular file at
 * `path`, read in chunks of a mebibyte; `{ short }` when it holds fewer
 * (its size then); `null` when it is no regular file or cannot be read.
 * What a board item's recheck compares (`board-item-spec.ts`): bytes
 * appended after them leave the hash as it was.
 */
export function hashRegularPrefix(
  path: string,
  bytes: number,
): { readonly hash: string } | { readonly short: number } | null {
  const file = openRegularFile(path);
  if (file === null) return null;
  try {
    if (file.size < bytes) return { short: file.size };
    const hash = createHash("sha256");
    const chunk = Buffer.alloc(CHUNK_BYTES);
    let offset = 0;
    while (offset < bytes) {
      const read = readSync(file.fd, chunk, 0, Math.min(chunk.length, bytes - offset), offset);
      if (read === 0) return { short: offset };
      hash.update(chunk.subarray(0, read));
      offset += read;
    }
    return { hash: hash.digest("hex") };
  } catch {
    return null;
  } finally {
    closeSync(file.fd);
  }
}

/** The most bytes of each file {@link compareFiles} holds at a time, whatever their size. */
const COMPARE_CHUNK_BYTES = 1024 * 1024;

/** Fill `buffer` from `fd`; the bytes read, fewer only at the end of the file. */
function readChunk(fd: number, buffer: Buffer): Buffer {
  let filled = 0;
  while (filled < buffer.length) {
    const read = readSync(fd, buffer, filled, buffer.length - filled, null);
    if (read === 0) break;
    filled += read;
  }
  return buffer.subarray(0, filled);
}

/**
 * Compare the file `found` with `whole`, in steps: the same bytes, `whole`
 * cut short (its beginning, or that and zeros where a tail was never
 * written), or something else.
 */
export function compareFiles(found: string, whole: string): "same" | "cut" | "other" {
  const one = openSync(found, "r");
  try {
    const two = openSync(whole, "r");
    try {
      // One byte more than a small file holds, so its end shows in one step.
      const step = Math.min(fstatSync(two).size + 1, COMPARE_CHUNK_BYTES);
      const [a, b] = [Buffer.allocUnsafe(step), Buffer.allocUnsafe(step)];
      let zeros = false;
      for (;;) {
        const [bytes, wanted] = [readChunk(one, a), readChunk(two, b)];
        if (bytes.length > wanted.length) return "other";
        let from = 0;
        if (!zeros && !bytes.equals(wanted.subarray(0, bytes.length))) {
          zeros = true;
          from = bytes.findIndex((byte, i) => byte !== wanted[i]);
        }
        if (zeros && bytes.subarray(from).some((byte) => byte !== 0)) return "other";
        if (bytes.length < wanted.length) return "cut";
        if (bytes.length < a.length) return zeros ? "cut" : "same";
      }
    } finally {
      closeSync(two);
    }
  } finally {
    closeSync(one);
  }
}

/** Whether `path` exists and is a symbolic link; `false` when it is absent. */
function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * True when any directory from `<base>/<segments[0]>` down to
 * `<base>/<segments...>` is a symbolic link. `base` itself is trusted: it is
 * the vault (or a location the operator configured), never a name the vault
 * content chose.
 */
export function derivedDirIsSymlinked(base: string, ...segments: readonly string[]): boolean {
  let current = base;
  for (const segment of segments) {
    if (segment.length === 0) continue;
    current = join(current, segment);
    if (isSymlink(current)) return true;
  }
  return false;
}

/** Open flags for a derived-file read: never follow a leaf symlink where the platform can refuse one. */
export const READ_NO_FOLLOW_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

/**
 * Outcome of {@link readRegularFileNoFollow}: the file is `absent`, exists but
 * is `not-regular` (a symbolic link, a directory, a device), could not be read
 * (`unreadable`), or was read (`ok`).
 */
export type NoFollowReadResult =
  | { readonly status: "absent" }
  | { readonly status: "not-regular" }
  | { readonly status: "unreadable" }
  | { readonly status: "ok"; readonly text: string };

/**
 * Read `path` as UTF-8 only when it is a regular file, never following a leaf
 * symbolic link. The `lstat` check refuses a link on every platform; on POSIX
 * the read itself also opens with `O_NOFOLLOW` and re-checks the opened
 * descriptor, so a link swapped in between the two steps is refused too.
 */
export function readRegularFileNoFollow(path: string): NoFollowReadResult {
  try {
    if (!lstatSync(path).isFile()) return { status: "not-regular" };
  } catch {
    return { status: "absent" };
  }
  try {
    const fd = openSync(path, READ_NO_FOLLOW_FLAGS);
    try {
      if (!fstatSync(fd).isFile()) return { status: "not-regular" };
      return { status: "ok", text: readFileSync(fd, "utf8") };
    } finally {
      closeSync(fd);
    }
  } catch {
    return { status: "unreadable" };
  }
}
