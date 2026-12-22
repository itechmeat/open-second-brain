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
const QUOTE_PREFIX_RE = /^ {0,3}> ?/;

/**
 * A list marker and the spaces up to its content, preceded by up to three
 * spaces. Five or more spaces after the marker are one space and indented code.
 */
const LIST_MARKER_RE = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?: {1,4}(?! )| )/;

/** A closing fence after its container prefix. */
const CONTAINED_CLOSE_RE = /^ {0,3}(`{3,}|~{3,}) *$/;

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

/** `line` with every tab replaced by the spaces up to its next tab stop. */
function expandTabs(line: string): string {
  let out = "";
  for (const ch of line) {
    out += ch === "\t" ? " ".repeat(TAB_STOP - (out.length % TAB_STOP)) : ch;
  }
  return out;
}

/** A container a fence sits in: a blockquote, or a list item by its content column. */
type FenceContainer = "quote" | number;

interface OpenFence {
  /** The opening run of backticks or tildes. */
  readonly marker: string;
  /** The containers that hold the fence, outermost first. */
  readonly containers: ReadonlyArray<FenceContainer>;
}

/** The fence a line opens, after quote and list markers in any order, else null. */
function openFence(line: string): OpenFence | null {
  let rest = line;
  const containers: FenceContainer[] = [];
  for (;;) {
    const quote = QUOTE_PREFIX_RE.exec(rest);
    const prefix = quote ?? LIST_MARKER_RE.exec(rest);
    if (prefix === null) break;
    containers.push(quote === null ? prefix[0].length : "quote");
    rest = rest.slice(prefix[0].length);
  }
  const opened = FENCE_RE.exec(rest);
  if (opened === null) return null;
  const marker = opened[1]!;
  if (marker[0] === "`" && opened[2]!.includes("`")) return null;
  return { marker, containers };
}

/**
 * What `line` holds inside `containers`, or null when it leaves one of
 * them. A blank line stays inside a list item and ends a blockquote.
 */
function insideContainers(line: string, containers: ReadonlyArray<FenceContainer>): string | null {
  let rest = line;
  for (const container of containers) {
    if (container === "quote") {
      const quote = QUOTE_PREFIX_RE.exec(rest);
      if (quote === null) return null;
      rest = rest.slice(quote[0].length);
    } else if (rest.trim() === "") {
      rest = "";
    } else {
      if (rest.slice(0, container).trim() !== "") return null;
      rest = rest.slice(container);
    }
  }
  return rest;
}

/**
 * Whether `text` ends inside an unclosed fenced code block. Unlike
 * {@link fencedLineMask}, an unclosed fence runs to the end, a fence opens
 * behind blockquote or list markers and closes inside the same containers,
 * and it ends with a line that leaves one of them. Indented code (four or
 * more columns before a fence) is not an opener. Only the markers on the
 * opening line count as containers: a fence opened on a later line of a list
 * item is read as one outside it.
 */
export function endsInsideOpenFence(text: string): boolean {
  let fence: OpenFence | null = null;
  for (const rawLine of text.split("\n")) {
    const line = expandTabs(rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine);
    if (fence !== null) {
      const inside = insideContainers(line, fence.containers);
      if (inside !== null) {
        const run = CONTAINED_CLOSE_RE.exec(inside)?.[1];
        if (run !== undefined && run[0] === fence.marker[0] && run.length >= fence.marker.length) {
          fence = null;
        }
        continue;
      }
    }
    fence = openFence(line);
  }
  return fence !== null;
}
