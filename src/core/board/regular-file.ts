/**
 * Reads of a regular file and nothing else. The bodies are facts of the
 * kernel fs module (`core/fs/regular-file.ts`), re-exported here by name
 * so every importer of the board path keeps its path.
 */

import { readRegularHeadBytes } from "../fs/index.ts";
import { SESSION_DETECT_HEAD_BYTES, SESSION_DETECT_HEAD_LINES } from "../paths/index.ts";

export {
  hashRegularFile,
  hashRegularPrefix,
  isOwnDirectory,
  isOwnRegularFile,
  isRegularFile,
  readOwnRegularBytes,
  readOwnRegularFile,
  readRegularHead,
  readRegularHeadBytes,
  readRegularText,
} from "../fs/index.ts";
export type { BoundedHash, RegularHeadRead } from "../fs/index.ts";

/*
 * The one reader that gives a session log's detection head: the first
 * {@link SESSION_DETECT_HEAD_LINES} complete lines within
 * {@link SESSION_DETECT_HEAD_BYTES}, read with the same regular-file rules
 * as `readRegularHead` (re-exported above) - a FIFO, a socket, a device or
 * a directory is never opened for a read, a symlink is followed only to a
 * regular file. The bytes come from
 * `readRegularHeadBytes`: chunks of 64 KiB over one open descriptor, and
 * the reading stops at the first of twenty newline-terminated lines found,
 * the end of the file, or the byte bound. A leading byte order mark is
 * removed after the cut decision, before any line is examined, as the
 * former `TextDecoder` read did. A last line that ends at the end of the
 * file without a newline is complete and belongs to the head; only a line
 * still open when the byte bound is reached is cut and dropped. That
 * decision is made from the flag the shared reader states - whether its
 * read reached the end of the file on the one open descriptor - before the
 * mark is removed, and no second look at the path takes place. The bytes
 * read are decoded once, so a multi-byte character split between two
 * chunks decodes as itself.
 */

/**
 * The complete lines of the detection head of the log at `path`; `null`
 * when the log is no regular file or cannot be read. Callers that must
 * tell "cannot be read" apart from "no lines" use this one; every other
 * caller keeps {@link readSessionDetectHead}.
 */
export function tryReadSessionDetectHead(path: string): string[] | null {
  // Read two bytes past the bound: those bytes may hold the line
  // terminator only - LF (`\n`, one byte) or CRLF (`\r\n`, two) - of a
  // line whose content ends exactly at the bound. One byte past the bound
  // saw the `\r` of a CRLF with no `\n` after it and dropped a complete
  // line; a line still open at the bound, or one whose content runs one
  // byte past it (`N + 1` bytes and a newline), is dropped either way
  // (review round 1, finding 9): the cut decision needs the `\n`, and
  // the content boundary is enforced by byte offset.
  const read = readRegularHeadBytes(path, SESSION_DETECT_HEAD_BYTES + 2, SESSION_DETECT_HEAD_LINES);
  if (read === null) return null;
  // The byte order mark is removed after the cut decision, so a mark
  // padded past the bound still counts as a cut.
  const bytes = read.bytes;
  const marked = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return completeLines(bytes, marked ? 3 : 0, read.atEndOfFile)
    .map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line))
    .slice(0, SESSION_DETECT_HEAD_LINES);
}

/** The head of the log at `path`; `[]` when it gives none. */
export function readSessionDetectHead(path: string): string[] {
  return tryReadSessionDetectHead(path) ?? [];
}

/**
 * The `\n`-terminated lines, each with its `\r` if it has one, that lie
 * whole within {@link SESSION_DETECT_HEAD_BYTES} of `bytes`: a line's
 * content (terminator aside) must end no later than the bound, counted
 * from the start of `bytes`; a last line that ends at the end of the file
 * without a newline, the file itself within the bound, is one too.
 */
function completeLines(bytes: Buffer, start: number, atEndOfFile: boolean): string[] {
  const lines: string[] = [];
  let from = start;
  while (lines.length < SESSION_DETECT_HEAD_LINES) {
    const nl = bytes.indexOf(0x0a, from);
    if (nl < 0) {
      if (atEndOfFile && from < bytes.length && bytes.length <= SESSION_DETECT_HEAD_BYTES) {
        lines.push(bytes.subarray(from).toString("utf8"));
      }
      break;
    }
    const contentEnd = nl > from && bytes[nl - 1] === 0x0d ? nl - 1 : nl;
    if (contentEnd > SESSION_DETECT_HEAD_BYTES) break;
    lines.push(bytes.subarray(from, nl).toString("utf8"));
    from = nl + 1;
  }
  return lines;
}
