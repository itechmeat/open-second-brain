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

/** A heading line: one to six marks at its very start and a space. */
export const HEADING_LINE_RE = /^#{1,6}\s/;

/** A heading with the place of its line: a line number of the note, or a line of a text read again from its chunks. */
export interface HeadingMark {
  readonly line: number;
  readonly level: number;
  readonly text: string;
}

/** The mark of a heading line, or `null` for a heading without a text, which opens no section. */
export function headingMark(raw: string, line: number): HeadingMark | null {
  const hashes = raw.match(/^#{1,6}/);
  const level = hashes ? hashes[0].length : 1;
  const text = raw.replace(/^#{1,6}\s+/, "").trim();
  return text ? { line, level, text } : null;
}

/**
 * The headings in effect at `atLine`, outermost first: replay heading
 * marks at or before the line, maintaining a level-stack (a heading pops
 * every entry at its level or deeper).
 */
export function headingsAt(
  headings: ReadonlyArray<HeadingMark>,
  atLine: number,
): ReadonlyArray<HeadingMark> {
  const stack: HeadingMark[] = [];
  for (const h of headings) {
    if (h.line > atLine) break;
    while (stack.length > 0 && stack[stack.length - 1]!.level >= h.level) stack.pop();
    stack.push(h);
  }
  return stack;
}

/** What joins the headings of a breadcrumb. */
const HEADING_JOIN = " > ";

/** The breadcrumb of a run of headings: their texts joined " > ". */
export function headingBreadcrumb(headings: ReadonlyArray<HeadingMark>): string {
  return headings.map((h) => h.text).join(HEADING_JOIN);
}

/** The section a heading opens, its subsections included. */
export interface HeadingSection {
  /** The headings its lines stand under, outermost first; the last one opens it. */
  readonly path: ReadonlyArray<HeadingMark>;
  /** Its end (exclusive): the next heading of its level or above. */
  readonly to: number;
}

/** The sections `headings` open in a text that ends before the line `end`, one for each and in their order. */
export function headingSections(
  headings: ReadonlyArray<HeadingMark>,
  end: number,
): ReadonlyArray<HeadingSection> {
  const sections: { path: HeadingMark[]; to: number }[] = [];
  let open: typeof sections = [];
  for (const heading of headings) {
    const above = open.filter(({ path }) => path.at(-1)!.level < heading.level);
    for (const ended of open.slice(above.length)) ended.to = heading.line;
    const section = { path: [...(above.at(-1)?.path ?? []), heading], to: end };
    sections.push(section);
    open = [...above, section];
  }
  return sections;
}

/**
 * The sections of the body of a note, whose first line has the number
 * `firstLine`. An edit replaces what this finds, so a line in a code block or
 * in a comment is told by the exact walk of {@link nonProseSpans}; the search
 * index reads an indented or a longer fence more loosely and knows no comment.
 * Only a comment that begins its line reaches over a blank line or a heading;
 * one inside a paragraph, like a code span, ends with it or is plain text.
 */
export function noteSections(
  lines: ReadonlyArray<string>,
  firstLine: number,
): ReadonlyArray<HeadingSection> {
  const text = lines.map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line)).join("\n");
  const { inline, blocks } = walkNonProse(text, true);
  const comments = inline.filter(([start]) => text[start] !== "`");
  const hidden = inOrder([...comments, ...blocks]);
  const headings: HeadingMark[] = [];
  let offset = 0;
  let next = 0;
  let hiddenTo = 0;
  for (const [i, line] of text.split("\n").entries()) {
    for (; next < hidden.length && hidden[next]![0] < offset; next++) {
      hiddenTo = Math.max(hiddenTo, hidden[next]![1]);
    }
    if (offset >= hiddenTo && HEADING_LINE_RE.test(line)) {
      const mark = headingMark(line, firstLine + i);
      if (mark !== null) headings.push(mark);
    }
    offset += line.length + 1;
  }
  return headingSections(headings, firstLine + lines.length);
}

/** What joins the headings of a path in a request: the breadcrumb of a search hit, or a slash. */
const SECTION_PATH_JOINS = [HEADING_JOIN, "/"];

/**
 * The sections a request names: by the text of the heading, or by the end of
 * its path. Names are compared whole, so a heading that holds a slash is
 * found by its own text too.
 */
export function sectionsNamed(
  sections: ReadonlyArray<HeadingSection>,
  name: string,
): ReadonlyArray<HeadingSection> {
  const wanted = name.trim().replace(/^#{1,6}\s+/, "");
  if (wanted === "") return [];
  return sections.filter(({ path }) =>
    path.some((_, from) =>
      SECTION_PATH_JOINS.some(
        (join) =>
          path
            .slice(from)
            .map((h) => h.text)
            .join(join) === wanted,
      ),
    ),
  );
}

/** Opening fence with no indentation limit, for code spanning later lines of a list item. */
const INDENTED_FENCE_RE = /^ *(`{3,}|~{3,})(.*)$/;

/** A closing fence with the same indentation allowance as {@link INDENTED_FENCE_RE}. */
const INDENTED_CLOSE_RE = /^ *(`{3,}|~{3,}) *$/;

/** `raw` with tabs expanded to columns and the raw index of each expanded column. */
function expandTabsWithMap(raw: string): {
  readonly text: string;
  readonly rawAt: ReadonlyArray<number>;
} {
  let text = "";
  const rawAt: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === "\t") {
      const width = TAB_STOP - (text.length % TAB_STOP);
      for (let j = 0; j < width; j++) {
        text += " ";
        rawAt.push(i);
      }
    } else {
      text += ch;
      rawAt.push(i);
    }
  }
  rawAt.push(raw.length);
  return { text, rawAt };
}

/** A container a fence sits in: a blockquote, or a list item by its content column. */
type FenceContainer = "quote" | number;

interface OpenFence {
  /** The opening run of backticks or tildes. */
  readonly marker: string;
  /** The containers that hold the fence, outermost first. */
  readonly containers: ReadonlyArray<FenceContainer>;
  /** Expanded-line offset of the opening run. */
  readonly markerStart: number;
  /** Whether a blockquote container is among them. */
  readonly hasQuote: boolean;
}

/** The fence a line opens, after quote and list markers in any order, else null. */
function openFence(line: string, indented = false): OpenFence | null {
  let rest = line;
  const containers: FenceContainer[] = [];
  for (;;) {
    const quote = QUOTE_PREFIX_RE.exec(rest);
    const prefix = quote ?? LIST_MARKER_RE.exec(rest);
    if (prefix === null) break;
    containers.push(quote === null ? prefix[0].length : "quote");
    rest = rest.slice(prefix[0].length);
  }
  const opened = (indented ? INDENTED_FENCE_RE : FENCE_RE).exec(rest);
  if (opened === null) return null;
  const marker = opened[1]!;
  if (marker[0] === "`" && opened[2]!.includes("`")) return null;
  return {
    marker,
    containers,
    markerStart: line.length - rest.length + rest.indexOf(marker),
    hasQuote: containers.includes("quote"),
  };
}

/**
 * What `line` holds inside `containers`, with how many leading characters
 * the containers consumed, or null when it leaves one of them. A blank
 * line stays inside a list item and ends a blockquote.
 */
function restInsideContainers(
  line: string,
  containers: ReadonlyArray<FenceContainer>,
): { readonly rest: string; readonly consumed: number } | null {
  let rest = line;
  let consumed = 0;
  for (const container of containers) {
    if (container === "quote") {
      const quote = QUOTE_PREFIX_RE.exec(rest);
      if (quote === null) return null;
      rest = rest.slice(quote[0].length);
      consumed += quote[0].length;
    } else if (rest.trim() === "") {
      consumed += rest.length;
      rest = "";
    } else {
      if (rest.slice(0, container).trim() !== "") return null;
      rest = rest.slice(container);
      consumed += container;
    }
  }
  return { rest, consumed };
}

/** What {@link walkFences} finds in one text. */
interface FenceWalk {
  /** Closed fences, from the opening run to the end of the closing run. */
  readonly spans: Array<[number, number]>;
  /** Fences that a line outside their containers ended, up to that line. */
  readonly left: Array<[number, number]>;
  /** Where the run of the fence that is still open at the end starts, else null. */
  readonly openStart: number | null;
  /** The lines whose fence never closed and which are indented code by the strict reading. */
  readonly stray: ReadonlyArray<number>;
}

/**
 * One line walk over `text` pairing fences. With `indented`, a fence may
 * start after more than three spaces (a fence continued inside a list item);
 * otherwise four or more columns are indented code and open nothing. A line
 * whose offset is in `plain` opens none either.
 * `inline` is given what each line outside a fence holds, as `[from, to)`,
 * and says where what began there ends: a line before that end opens no fence.
 */
function walkFences(
  text: string,
  indented: boolean,
  inline: (from: number, to: number) => number = (from) => from,
  plain: ReadonlySet<number> = new Set(),
): FenceWalk {
  const spans: Array<[number, number]> = [];
  const left: Array<[number, number]> = [];
  const stray: number[] = [];
  const closeRe = indented ? INDENTED_CLOSE_RE : CONTAINED_CLOSE_RE;
  let fence: (OpenFence & { readonly start: number; readonly strayAt: number | null }) | null =
    null;
  let offset = 0;
  let inlineEnd = 0;
  for (const rawLine of text.split("\n")) {
    const raw = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const expanded = expandTabsWithMap(raw);
    if (fence !== null) {
      // A blank line stays inside a list item and ends a blockquote; checking
      // it directly keeps a long run of blank lines linear.
      const inside =
        expanded.text.trim() === ""
          ? fence.hasQuote
            ? null
            : { rest: "", consumed: expanded.text.length }
          : restInsideContainers(expanded.text, fence.containers);
      if (inside !== null) {
        const run = closeRe.exec(inside.rest)?.[1];
        if (run !== undefined && run[0] === fence.marker[0] && run.length >= fence.marker.length) {
          const expandedEnd = inside.consumed + inside.rest.indexOf(run) + run.length;
          spans.push([fence.start, offset + expanded.rawAt[expandedEnd]!]);
          fence = null;
        }
        offset += rawLine.length + 1;
        continue;
      }
      // The line left the fence's containers: its opener never closed.
      left.push([fence.start, offset]);
      if (fence.strayAt !== null) stray.push(fence.strayAt);
      fence = null;
    }
    const opened =
      offset < inlineEnd || plain.has(offset) ? null : openFence(expanded.text, indented);
    if (opened !== null) {
      fence = {
        ...opened,
        start: offset + expanded.rawAt[opened.markerStart]!,
        strayAt: indented && openFence(expanded.text) === null ? offset : null,
      };
    } else {
      inlineEnd = inline(Math.max(offset, inlineEnd), offset + rawLine.length);
    }
    offset += rawLine.length + 1;
  }
  if (fence !== null && fence.strayAt !== null) stray.push(fence.strayAt);
  return { spans, left, openStart: fence === null ? null : fence.start, stray };
}

/**
 * The closed fenced code blocks of `text`, as `[start, end)` spans from the
 * opening run to the end of the closing run. A fence opens after quote and
 * list markers and closes inside the same containers; one that leaves its
 * containers or reaches the end unclosed is not a region. A fence continued
 * at an indentation inside a list item is recognized by its run.
 */
export function closedFencedSpans(text: string): Array<[number, number]> {
  return walkFences(text, true).spans;
}

/**
 * Where the unclosed fenced code block that `text` ends in starts, at its
 * opening run, or null when it ends in none. Unlike
 * {@link fencedLineMask}, an unclosed fence runs to the end, a fence opens
 * behind blockquote or list markers and closes inside the same containers,
 * and it ends with a line that leaves one of them. Indented code (four or
 * more columns before a fence) is not an opener. Only the markers on the
 * opening line count as containers: a fence opened on a later line of a list
 * item is read as one outside it.
 */
function openFenceStart(text: string): number | null {
  return walkFences(text, false).openStart;
}

const COMMENT_OPEN = "<!--";
const COMMENT_CLOSE = "-->";

/** What opens a comment or a code span. */
const INLINE_OPENER_RE = /<!--|`+/g;

/** A line that may be a fence. */
const FENCE_RUN_RE = /`{3}|~{3}/;

/** A line that is a heading, whether or not it opens a section. */
const HEADING_BREAK_RE = /^ {0,3}#{1,6}(?:\s|$)/;

/** A line that begins with a comment. */
const COMMENT_LINE_RE = /^ {0,3}<!--/;

/** Whether `line` ends the paragraph above it and belongs to none: a blank line or a fence. */
function isParagraphBreak(line: string): boolean {
  return (
    line.trim() === "" ||
    (FENCE_RUN_RE.test(line) && openFence(expandTabsWithMap(line).text, true) !== null)
  );
}

/** Where each mark that ends a comment begins in `line`, from the left. */
function commentCloses(line: string): number[] {
  const at: number[] = [];
  let next = line.indexOf(COMMENT_CLOSE);
  while (next !== -1) {
    at.push(next);
    next = line.indexOf(COMMENT_CLOSE, next + COMMENT_CLOSE.length);
  }
  return at;
}

/**
 * Where each comment of `text` ends, by its start. One that begins its line
 * ends at the next mark of its end, or with the text. One inside a paragraph
 * ends in it: before a blank line, a fence, a heading or a line that begins
 * with a comment. Without an end there it is no comment.
 */
function commentEnds(text: string): ReadonlyMap<number, number> {
  const ends = new Map<number, number>();
  let below: number | undefined;
  let inParagraph: number | undefined;
  let offset = text.length + 1;
  for (const line of text.split("\n").toReversed()) {
    offset -= line.length + 1;
    const heading = HEADING_BREAK_RE.test(line);
    const breaks = heading || isParagraphBreak(line);
    if (breaks) inParagraph = undefined;
    const marks = commentCloses(line);
    // `<!-->` is a whole comment: its end may begin inside its start.
    const endsFrom = (column: number): void => {
      while (marks.length > 0 && marks.at(-1)! >= column) {
        below = inParagraph = offset + marks.pop()! + COMMENT_CLOSE.length;
      }
    };
    for (const { index } of [...line.matchAll(/<!--/g)].toReversed()) {
      endsFrom(index + 2);
      // Only the one that begins the line; a later one stands in its text.
      const end = /^ {0,3}$/.test(line.slice(0, index)) ? (below ?? text.length) : inParagraph;
      if (end !== undefined) ends.set(offset + index, end);
    }
    endsFrom(0);
    if (breaks || COMMENT_LINE_RE.test(line)) inParagraph = undefined;
  }
  return ends;
}

/**
 * Where each inline code span of `text` ends, by the start of its opening
 * run: after the next run of its length in its paragraph, which a blank line
 * or a fence ends, and with `asBlocks` a heading or a line that begins with a
 * comment too.
 */
function codeSpanEnds(text: string, asBlocks: boolean): ReadonlyMap<number, number> {
  const ends = new Map<number, number>();
  /** The end of the nearest run to the right, by its length. */
  const nearest = new Map<number, number>();
  let offset = text.length + 1;
  for (const rawLine of text.split("\n").toReversed()) {
    offset -= rawLine.length + 1;
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (isParagraphBreak(line)) {
      nearest.clear();
      continue;
    }
    const heading = asBlocks && HEADING_BREAK_RE.test(line);
    if (heading) nearest.clear();
    for (const run of [...line.matchAll(/`+/g)].toReversed()) {
      const start = offset + run.index;
      const close = nearest.get(run[0].length);
      if (close !== undefined) ends.set(start, close);
      nearest.set(run[0].length, start + run[0].length);
    }
    if (heading || (asBlocks && COMMENT_LINE_RE.test(line))) nearest.clear();
  }
  return ends;
}

/** How often {@link nonProseSpans} reads a text again; each time finds more stray lines. */
const MAX_WALKS = 20;

/**
 * The parts of `text` that are no prose, as `[start, end)` spans in order:
 * HTML comments, code spans and fenced blocks. Of these, the one that opens
 * first holds the marks of the others. A comment or a fence that never closes
 * runs to the end, a fence in a list item or a quote to the end of that; an
 * indented line that looks like a fence is one only when it closes.
 */
export function nonProseSpans(text: string): Array<[number, number]> {
  const { inline, blocks } = walkNonProse(text);
  return inOrder([...inline, ...blocks]);
}

function inOrder(spans: Array<[number, number]>): Array<[number, number]> {
  return spans.toSorted(([a], [b]) => a - b);
}

/**
 * The spans of {@link nonProseSpans}: comments and code spans, and the fenced
 * blocks. With `asBlocks` the first two end where a block of Markdown ends
 * them, which tells the headings of a note exactly.
 */
function walkNonProse(
  text: string,
  asBlocks = false,
): {
  readonly inline: Array<[number, number]>;
  readonly blocks: Array<[number, number]>;
} {
  const codeEnds = codeSpanEnds(text, asBlocks);
  const blockEnds = asBlocks ? commentEnds(text) : null;
  const endOfComment = (start: number): number | undefined =>
    blockEnds === null ? commentEnd(text, start) : blockEnds.get(start);
  const openers = [...text.matchAll(INLINE_OPENER_RE)];
  const walk = (plain: ReadonlySet<number>): FenceWalk & { inline: Array<[number, number]> } => {
    const inline: Array<[number, number]> = [];
    let next = 0;
    const pair = (from: number, to: number): number => {
      let at = from;
      for (; next < openers.length && openers[next]!.index < to; next++) {
        const { index, 0: opener } = openers[next]!;
        if (index < at) continue;
        const end = opener === COMMENT_OPEN ? endOfComment(index) : codeEnds.get(index);
        at = end ?? index + opener.length;
        if (end !== undefined) inline.push([index, end]);
      }
      return at;
    };
    return { ...walkFences(text, true, pair, plain), inline };
  };
  const plain = new Set<number>();
  let found = walk(plain);
  for (let walks = 1; found.stray.length > 0 && walks < MAX_WALKS; walks++) {
    for (const line of found.stray) plain.add(line);
    found = walk(plain);
  }
  if (found.stray.length > 0) {
    // Too many to try one by one: from the first of them on, none opens a fence.
    const from = Math.min(...found.stray);
    let offset = 0;
    for (const line of text.split("\n")) {
      if (offset >= from && FENCE_RUN_RE.test(line)) {
        if (openFence(expandTabsWithMap(line).text) === null) plain.add(offset);
      }
      offset += line.length + 1;
    }
    found = walk(plain);
  }
  const blocks = [...found.spans, ...found.left];
  if (found.openStart !== null) blocks.push([found.openStart, text.length]);
  return { inline: found.inline, blocks };
}

/** Where the comment that opens at `start` ends: the end of `text` when it never closes. */
function commentEnd(text: string, start: number): number {
  const close = text.indexOf(COMMENT_CLOSE, start + COMMENT_OPEN.length);
  return close === -1 ? text.length : close + COMMENT_CLOSE.length;
}

/** Whether `text` ends inside an unclosed fenced code block, by the rules of {@link openFenceStart}. */
export function endsInsideOpenFence(text: string): boolean {
  return openFenceStart(text) !== null;
}
