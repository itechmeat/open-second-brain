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

/** Up to three spaces before a blockquote marker, and one optional space after it. */
const QUOTE_PREFIX_RE = /^ {0,3}>[ \t]?/;

/** A list marker and the whitespace after it, preceded by up to three spaces. */
const LIST_MARKER_RE = /^ {0,3}(?:[-+*]|\d{1,9}[.)])[ \t]+/;

/** Indentation before a fence outside a list marker. */
const FENCE_OPEN_INDENT_RE = /^ {0,3}/;

/** A fence opener after its container prefix and optional leaf indent. */
const FENCE_LINE_RE = /^(`{3,}|~{3,})(.*)$/;

/** A closing fence after its container prefix and peeled indentation. */
const FENCE_CLOSE_LINE_RE = /^(`{3,}|~{3,})[ \t]*$/;

/** Columns between tab stops. */
const TAB_STOP = 4;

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

/** Visual columns of `text`, expanding tabs to the next four-column stop. */
function visualColumns(text: string): number {
  let columns = 0;
  for (const ch of text) {
    columns = ch === "\t" ? columns + TAB_STOP - (columns % TAB_STOP) : columns + 1;
  }
  return columns;
}

interface OpenFence {
  /** The opening run of backticks or tildes. */
  readonly marker: string;
  /** Blockquote markers that hold the fence. */
  readonly quoteDepth: number;
  /** Columns after the quote prefix taken by list markers. */
  readonly contentIndent: number;
}

/** The fence a line opens, after quote and list container markers, else null. */
function openFence(line: string): OpenFence | null {
  let rest = line;
  let quoteDepth = 0;
  for (;;) {
    const m = QUOTE_PREFIX_RE.exec(rest);
    if (m === null) break;
    rest = rest.slice(m[0].length);
    quoteDepth += 1;
  }
  let contentIndent = 0;
  for (;;) {
    const m = LIST_MARKER_RE.exec(rest);
    if (m === null) break;
    contentIndent += visualColumns(m[0]);
    rest = rest.slice(m[0].length);
  }
  const indent = FENCE_OPEN_INDENT_RE.exec(rest)![0];
  rest = rest.slice(indent.length);
  const opened = FENCE_LINE_RE.exec(rest);
  if (opened === null) return null;
  const marker = opened[1]!;
  if (marker[0] === "`" && opened[2]!.includes("`")) return null;
  return { marker, quoteDepth, contentIndent };
}

/** `line` after `depth` blockquote markers, or null when a marker is missing. */
function stripQuotes(line: string, depth: number): string | null {
  let rest = line;
  for (let i = 0; i < depth; i += 1) {
    const m = QUOTE_PREFIX_RE.exec(rest);
    if (m === null) return null;
    rest = rest.slice(m[0].length);
  }
  return rest;
}

/**
 * Whether `text` ends inside an unclosed fenced code block. Unlike
 * {@link fencedLineMask}, an unclosed fence runs to the end, a fence opens
 * behind blockquote or list markers and closes at its container's quote
 * depth and indentation, and a container ends when a non-blank line leaves
 * it. Indented code (four or more columns before a fence) is not an opener.
 */
export function endsInsideOpenFence(text: string): boolean {
  let fence: OpenFence | null = null;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (fence !== null) {
      if (line.trim() !== "") {
        const unquoted = stripQuotes(line, fence.quoteDepth);
        if (unquoted !== null) {
          const indent = /^[ \t]*/.exec(unquoted)![0];
          const indentColumns = visualColumns(indent);
          if (fence.contentIndent === 0 || indentColumns >= fence.contentIndent) {
            const leafIndent =
              fence.contentIndent === 0 ? indentColumns : indentColumns - fence.contentIndent;
            const closed = FENCE_CLOSE_LINE_RE.exec(unquoted.slice(indent.length));
            if (
              closed !== null &&
              leafIndent <= 3 &&
              closed[1]![0] === fence.marker[0] &&
              closed[1]!.length >= fence.marker.length
            ) {
              fence = null;
              continue;
            }
            continue;
          }
        }
        // The quote or list container ended before this line.
        fence = null;
      } else {
        continue;
      }
    }
    const opened = openFence(line);
    if (opened !== null) fence = opened;
  }
  return fence !== null;
}
