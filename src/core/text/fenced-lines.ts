/**
 * Which lines of a Markdown body sit inside a fenced code block: the walk
 * the section readers of a Brain page run (`../brain/source-links.ts`
 * re-exports it) and the write-time neutralizer's heading family answers
 * to, one implementation for both.
 */

/**
 * Opening or closing CommonMark code fence: up to three spaces of indent,
 * three or more backticks or tildes. Same rule as the block resolver
 * (`distill/block-resolve.ts`), copied rather than imported so this file
 * does not depend on the distill module.
 */
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** A fence opener that may sit behind list or quote markers. */
const OPEN_FENCE_PREFIX_RE =
  /^((?: {0,3}(?:>[ \t]*|(?:[-+*]|\d{1,9}[.)])[ \t]+))* {0,3})(`{3,}|~{3,})(.*)$/;

/** A closing fence line, capturing its leading indentation. */
const CLOSE_FENCE_PREFIX_RE = /^([ \t]*)(`{3,}|~{3,})[ \t]*$/;

/** True when `line` closes a fence opened by `opener`: same character, at least as long, nothing after it. */
function closesFence(line: string, opener: string): boolean {
  const m = FENCE_RE.exec(line);
  return (
    m !== null &&
    m[1]![0] === opener[0] &&
    m[1]!.length >= opener.length &&
    m[2]!.trim().length === 0
  );
}

/**
 * Which lines sit inside a fenced code block, fence lines included. Only a
 * closed fence is a fence: an opener with no closing line before the end of
 * the body is plain text, as are the lines after it, so caller text that
 * opens a fence and never closes it cannot hide the structure that follows.
 * Two linear passes at most: the single pass that pairs fences, then the
 * unmarking of the one span that can be left open.
 *
 * Exported because the write-time neutralizer's heading family must answer
 * "is this line fenced?" with the exact walk the section readers run - a
 * fourth private copy of the shape is one tilde away from disagreeing.
 */
export function fencedLineMask(lines: ReadonlyArray<string>): boolean[] {
  const mask = Array.from({ length: lines.length }, () => false);
  let fence: string | null = null;
  let openedAt = 0;
  for (const [i, line] of lines.entries()) {
    if (fence !== null) {
      mask[i] = true;
      if (closesFence(line, fence)) fence = null;
      continue;
    }
    const opened = FENCE_RE.exec(line);
    if (opened !== null) {
      fence = opened[1]!;
      openedAt = i;
      mask[i] = true;
    }
  }
  if (fence !== null) mask.fill(false, openedAt);
  return mask;
}

/**
 * Whether `text` ends inside an unclosed fenced code block. Unlike
 * {@link fencedLineMask}, an unclosed fence runs to the end, and a fence
 * inside a list or quote container opens behind its markers and closes at
 * the container's indentation. Indented code (four or more spaces before a
 * fence) is not an opener.
 */
export function endsInsideOpenFence(text: string): boolean {
  let fence: { readonly marker: string; readonly closeIndent: number } | null = null;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (fence === null) {
      const opened = OPEN_FENCE_PREFIX_RE.exec(line);
      if (opened === null) continue;
      const marker = opened[2]!;
      if (marker[0] === "`" && opened[3]!.includes("`")) continue;
      const prefix = opened[1]!;
      fence = {
        marker,
        // A top-level fence closes with up to three spaces; a fenced
        // container closes at its marker's column, plus the same slack.
        closeIndent: prefix.trim() === "" ? 3 : prefix.length + 3,
      };
      continue;
    }
    const closed = CLOSE_FENCE_PREFIX_RE.exec(line);
    if (
      closed !== null &&
      closed[1]!.length <= fence.closeIndent &&
      closed[2]![0] === fence.marker[0] &&
      closed[2]!.length >= fence.marker.length
    ) {
      fence = null;
    }
  }
  return fence !== null;
}
