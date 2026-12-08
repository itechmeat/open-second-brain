/**
 * The one reader that gives a session log's detection head: the first
 * {@link SESSION_DETECT_HEAD_LINES} complete lines within
 * {@link SESSION_DETECT_HEAD_BYTES}, read with the same regular-file rules
 * as `readRegularHead` (`src/core/board/regular-file.ts`) - a FIFO, a
 * socket, a device or a directory is never opened for a read, a symlink is
 * followed only to a regular file. The bytes come from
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

import { readRegularHeadBytes } from "../../board/regular-file.ts";
import { SESSION_DETECT_HEAD_BYTES, SESSION_DETECT_HEAD_LINES } from "./registry.ts";

/**
 * The complete lines of the detection head of the log at `path`; `null`
 * when the log is no regular file or cannot be read. Callers that must
 * tell "cannot be read" apart from "no lines" use this one; every other
 * caller keeps {@link readSessionDetectHead}.
 */
export function tryReadSessionDetectHead(path: string): string[] | null {
  // Read two bytes past the bound: those bytes tell whether the line that
  // reaches the bound ended with a terminator, LF (`\n`, one byte) or CRLF
  // (`\r\n`, two). One byte past the bound saw the `\r` of a CRLF with no
  // `\n` after it and dropped a complete line; a line still open at the
  // bound is dropped either way, since the cut decision needs the `\n`.
  const read = readRegularHeadBytes(path, SESSION_DETECT_HEAD_BYTES + 2, SESSION_DETECT_HEAD_LINES);
  if (read === null) return null;
  // The byte order mark is removed after the cut decision, so a mark
  // padded past the bound still counts as a cut.
  const text = read.bytes.toString("utf8");
  const unmarked = text.startsWith("\uFEFF") ? text.slice(1) : text;
  return completeLines(unmarked, read.atEndOfFile).slice(0, SESSION_DETECT_HEAD_LINES);
}

/** The complete lines of the detection head of the log at `path`; `[]` when it gives none. */
export function readSessionDetectHead(path: string): string[] {
  return tryReadSessionDetectHead(path) ?? [];
}

/** The `\n`-terminated lines of `text`, each stripped of a `\r` terminator. */
function completeLines(text: string, atEndOfFile: boolean): string[] {
  const lines: string[] = [];
  let start = 0;
  while (lines.length < SESSION_DETECT_HEAD_LINES) {
    const nl = text.indexOf("\n", start);
    if (nl < 0) {
      if (atEndOfFile && start < text.length) lines.push(text.slice(start));
      break;
    }
    const line = text.slice(start, nl);
    lines.push(line.endsWith("\r") ? line.slice(0, -1) : line);
    start = nl + 1;
  }
  return lines;
}
