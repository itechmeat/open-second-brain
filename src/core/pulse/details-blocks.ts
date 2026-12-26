/**
 * The details of an item as blocks and marks (changes pulse-notices, design
 * D6 "The details of an item as blocks", and pulse-short-titles, design D3
 * to D5; spec `pulse-web` "The details of an item are read as blocks",
 * "Marks inside a line are read at the edges of words", "Links open where
 * they say").
 *
 * Details are plain text of several lines (`text-shape.ts`, shape
 * `plain`). {@link pulseDetailsBlocks} reads the lines an agent wrote as
 * blocks, {@link pulseDetailsSpans} one line of a block as text and marks:
 * a small, safe part of Markdown, so both pages can draw a list, a table
 * or a link. Whatever is none of it stays text as written: no HTML, no
 * image, no other scheme than `https` and `http`. No text is lost: what a
 * page does not show is marks, white space and a code block's language.
 *
 * The rules of the blocks:
 *
 *  - **Lines.** `\r\n` and every line break of the board's one rule
 *    (`PULSE_LINE_BREAK_CHARS`) end a line. A line is kept without the
 *    white space at its ends, except in a code block.
 *  - **Blocks.** A blank line ends a block.
 *  - **Lists.** A line that starts with a list marker is an item, and
 *    consecutive items of one kind form a list: one to three digits and
 *    `.` or `)`, then white space, is an ordered item that keeps the
 *    author's number; `-`, `*` or `•`, then white space, is an unordered
 *    item. A marker two columns or more deeper than the item above it (a
 *    tab counts four) opens a list inside that item, to four levels. A
 *    line under an item that is indented further than the item, or as far
 *    in as it while starting no marker, continues the item as a further
 *    line, so a list indented as a whole stays one list.
 *  - **Code.** Three backticks or more, alone or with one word, to a line
 *    of at least as many backticks; a fence no line ends is text. Indented
 *    under an item, the block belongs to the item.
 *  - **Tables.** A row with a vertical line, under it a line of dashes of
 *    as many cells, then rows until a line without a vertical line. `\|`
 *    is a vertical line inside a cell; a missing cell is empty, and the
 *    text of a cell too many stays in the last one.
 *  - **Headings and quotes.** One to six `#` and white space; `>` and
 *    white space before anything but a digit ("> 5 MB" is a comparison). A
 *    quote holds the other blocks and no further quote.
 *  - **Paragraphs.** Any other line belongs to a paragraph, and a line
 *    break inside a paragraph stays a line break.
 *  - **One line.** A block of one line (a paragraph, or an ordered list of
 *    one item) that holds an inline enumeration is split into the text
 *    before the first marker, as a paragraph when it is not empty, and
 *    one ordered item per marker; the text after the last marker stays in
 *    the last item. The rescue reads a list the author spelt out, not
 *    prose that only passes the markers, so it splits only when the line
 *    holds at least three markers of one spelling, and when the text
 *    before the first marker is empty or ends, after trimming, with a
 *    full stop, a colon, a semicolon, an exclamation mark, a question
 *    mark, an ellipsis or a closing bracket, and, for the full-stop
 *    spelling, no item's text starts with a digit. The markers of an
 *    enumeration are `1)` or `1.` (one spelling throughout), each at the
 *    start of the line or after white space and followed by white space,
 *    counting up by one from 1, each with text of its own. For the
 *    full-stop spelling the character before the white space is not a
 *    digit, so "version 2. 3" and "1.5" are never markers.
 *  - **One item.** A list needs two items: an ordered block of exactly
 *    one item is drawn as a paragraph with its text as written ("1. 5 May
 *    2026", "01. 02. 2026", "1) only one marker"), unless its number goes
 *    on from, or into, a list of two or more: a code block or a text
 *    between two items does not end such a list.
 *
 * The rules of the marks stand at {@link pulseDetailsSpans}, those of an
 * address at {@link addressOf}. The time to read grows with the length of
 * the text: a record that arrived by sync has no upper limit.
 *
 * The web page's script is a file of its own (`web/shell.html`) and holds
 * a mirror of these functions; `tests/core/pulse/web-details.test.ts` holds
 * the two to one table of cases.
 */

import { PULSE_LINE_BREAK_CHARS } from "./constants.ts";

/** A paragraph: its lines, a line break between them. */
export interface PulseDetailsParagraph {
  readonly kind: "paragraph";
  readonly lines: ReadonlyArray<string>;
}

/** An item of an unordered list: its marker as written (`-`, `*` or `•`), its lines and what stands under them. */
export interface PulseDetailsUnorderedItem {
  readonly marker: string;
  readonly lines: ReadonlyArray<string>;
  /** The lists, code blocks and later paragraphs inside the item; absent when it holds none. */
  readonly blocks?: ReadonlyArray<PulseDetailsBlock>;
}

/** An item of an ordered list: its marker as written (`3)`) and its number besides. */
export interface PulseDetailsOrderedItem extends PulseDetailsUnorderedItem {
  readonly number: number;
}

export interface PulseDetailsOrdered {
  readonly kind: "ordered";
  readonly items: ReadonlyArray<PulseDetailsOrderedItem>;
}

export interface PulseDetailsUnordered {
  readonly kind: "unordered";
  readonly items: ReadonlyArray<PulseDetailsUnorderedItem>;
}

/** A heading: its marker as written (`##`) and its text. */
export interface PulseDetailsHeading {
  readonly kind: "heading";
  readonly marker: string;
  readonly text: string;
}

/** A code block: its lines as written, and the word behind the fence, which no page shows. */
export interface PulseDetailsCode {
  readonly kind: "code";
  readonly language: string;
  readonly lines: ReadonlyArray<string>;
}

export type PulseDetailsAlign = "left" | "center" | "right" | null;

/** A table: every row has as many cells as the header. */
export interface PulseDetailsTable {
  readonly kind: "table";
  readonly align: ReadonlyArray<PulseDetailsAlign>;
  readonly header: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
}

export interface PulseDetailsQuote {
  readonly kind: "quote";
  readonly blocks: ReadonlyArray<PulseDetailsBlock>;
}

export type PulseDetailsBlock =
  | PulseDetailsParagraph
  | PulseDetailsOrdered
  | PulseDetailsUnordered
  | PulseDetailsHeading
  | PulseDetailsCode
  | PulseDetailsTable
  | PulseDetailsQuote;

export interface PulseDetailsLink {
  readonly kind: "link";
  /** The address as written. */
  readonly target: string;
  /** Whether the address stands alone in the text, with no words of its own. */
  readonly bare: boolean;
  /** The host a browser goes to, when the words may name another; else `null`. */
  readonly host: string | null;
  readonly spans: ReadonlyArray<PulseDetailsSpan>;
}

/** A run of a line: text, or a mark with what it holds ({@link pulseDetailsSpans}). */
export type PulseDetailsSpan =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "strong"; readonly spans: ReadonlyArray<PulseDetailsSpan> }
  | {
      readonly kind: "emphasis";
      readonly mark: string;
      readonly spans: ReadonlyArray<PulseDetailsSpan>;
    }
  | PulseDetailsLink;

/** A paragraph that may still grow. */
interface OpenParagraph {
  kind: "paragraph";
  lines: string[];
}

/** An item while its lines are read; `written` is its first line as it stood. */
interface OpenItem {
  marker: string;
  number: number;
  lines: string[];
  written: string;
  blocks: OpenBlock[];
}

interface OpenList {
  kind: "ordered" | "unordered";
  items: OpenItem[];
}

type OpenBlock =
  | OpenParagraph
  | OpenList
  | PulseDetailsHeading
  | PulseDetailsCode
  | PulseDetailsTable
  | PulseDetailsQuote;

/** A list that may still grow: the blocks it stands among, how far the least indented of its items stands in, and how far the last one does. */
interface OpenLevel {
  list: OpenList;
  into: OpenBlock[];
  indent: number;
  last: number;
}

const LINE_BREAKS = new RegExp(`\\r\\n|[${PULSE_LINE_BREAK_CHARS}]`, "gu");
const ORDERED_LINE = /^(\d{1,3}[.)])\s+(\S.*)$/u;
const UNORDERED_LINE = /^([-*\u2022])\s+(\S.*)$/u;
const HEADING_LINE = /^(#{1,6})\s+(\S.*)$/u;
const QUOTE_LINE = /^>\s+[^\s\d]/u;
const FENCE_LINE = /^(`{3,})\s*([^\s`]*)$/u;
const DELIMITER_CELL = /^:?-+:?$/u;
const INLINE_MARKER = /(^|\s)(\d{1,3})([.)])(?=\s)/gu;
/** What the text before the first marker of an enumeration may end with: nothing, or one of these. */
const INTRO_END = /[.:;!?…)\]}]$/u;
const STARTS_WITH_DIGIT = /^\d/u;
/** How deep lists stand in each other; a deeper line joins the last level. */
const LIST_LEVELS = 4;
/** A line of more cells starts no table. */
const TABLE_COLUMNS = 30;
/**
 * How many cells the tables of one text hold together, the empty ones of
 * short rows among them: more than 1500 characters can write out, so only
 * short rows and a synced record of any length meet the limit.
 */
const TABLE_CELLS = 1000;

/** A marker of an inline enumeration: where it starts, where its text starts, and its spelling. */
interface InlineMarker {
  readonly at: number;
  readonly end: number;
  readonly marker: string;
}

/** Whether the white space before `at` stands behind a digit. */
function digitBeforeSpace(line: string, at: number): boolean {
  let i = at;
  while (i > 0 && /\s/u.test(line[i - 1]!)) i -= 1;
  return i < at && i > 0 && /\d/u.test(line[i - 1]!);
}

/** The markers of `line` that count up from 1 in one spelling (`.` or `)`). */
function inlineMarkers(line: string, spelling: string): InlineMarker[] {
  const found: InlineMarker[] = [];
  for (const match of line.matchAll(INLINE_MARKER)) {
    const at = match.index + match[1]!.length;
    if (match[3] !== spelling || Number(match[2]) !== found.length + 1) continue;
    if (spelling === "." && digitBeforeSpace(line, at)) continue;
    found.push({ at, end: at + match[2]!.length + 1, marker: match[2]! + match[3] });
  }
  return found;
}

/** How many marker-shaped runs of `line` use `spelling`, counting or not. */
function markerShapes(line: string, spelling: string): number {
  let count = 0;
  for (const match of line.matchAll(INLINE_MARKER)) if (match[3] === spelling) count += 1;
  return count;
}

/** The blocks of a one-line text that holds an inline enumeration, or `null`. */
function inlineEnumeration(line: string): PulseDetailsBlock[] | null {
  // The rescue reads a list the author spelt out: prose that only passes
  // one or two markers stays a paragraph, so the line must hold at least
  // three markers of the spelling.
  const candidates = [
    { markers: inlineMarkers(line, ")"), shapes: markerShapes(line, ")") },
    { markers: inlineMarkers(line, "."), shapes: markerShapes(line, ".") },
  ].filter((set) => set.shapes >= 3 && set.markers.length >= 2);
  if (candidates.length === 0) return null;
  // The spelling whose enumeration starts first.
  candidates.sort((a, b) => a.markers[0]!.at - b.markers[0]!.at);
  const markers = candidates[0]!.markers;
  const items = markers.map((marker, i) => ({
    marker: marker.marker,
    number: i + 1,
    lines: [
      line.slice(marker.end, i + 1 < markers.length ? markers[i + 1]!.at : line.length).trim(),
    ],
  }));
  if (items.some((item) => item.lines[0] === "")) return null;
  // Prose that only passes the markers stays a paragraph: the text before
  // the first marker must introduce the list, and, in the full-stop
  // spelling, no item may start with a number ("1. 5 and 2. 10").
  const intro = line.slice(0, markers[0]!.at).trim();
  if (intro !== "" && !INTRO_END.test(intro)) return null;
  if (
    markers[0]!.marker.endsWith(".") &&
    items.some((item) => STARTS_WITH_DIGIT.test(item.lines[0]!))
  )
    return null;
  const ordered: PulseDetailsBlock = { kind: "ordered", items };
  return intro === "" ? [ordered] : [{ kind: "paragraph", lines: [intro] }, ordered];
}

/** The one line of a block of one line (with its marker, for an ordered item), or `null`. */
function oneLine(block: OpenBlock): string | null {
  if (block.kind === "paragraph") return block.lines.length === 1 ? block.lines[0]! : null;
  if (block.kind !== "ordered" || block.items.length !== 1) return null;
  const item = block.items[0]!;
  if (item.lines.length !== 1 || item.blocks.length > 0) return null;
  return `${item.marker} ${item.lines[0]!}`;
}

/**
 * The lines of an item and the blocks under them. Paragraphs that follow
 * each other are one, since no blank line parts them, and a paragraph
 * right under the lines belongs to the lines.
 */
function itemContent(item: OpenItem): { lines: string[]; blocks: PulseDetailsBlock[] } {
  const lines = item.lines.slice();
  const blocks: PulseDetailsBlock[] = [];
  // The lines a next paragraph goes on with.
  let last: string[] | null = lines;
  for (const block of drawnBlocks(item.blocks, false)) {
    if (block.kind !== "paragraph") {
      blocks.push(block);
      last = null;
    } else if (last === null) {
      last = block.lines.slice();
      blocks.push({ kind: "paragraph", lines: last });
    } else for (const line of block.lines) last.push(line);
  }
  return { lines, blocks };
}

/**
 * The blocks of one level as the pages draw them. An ordered block of one
 * item is a list only when its number goes on from, or into, a list of two
 * or more. With `enumerated`, a block of one line is split at its inline
 * enumeration first.
 */
function drawnBlocks(blocks: ReadonlyArray<OpenBlock>, enumerated: boolean): PulseDetailsBlock[] {
  // The ordered blocks whose numbers go on from one to the next.
  const listed = new Set<OpenBlock>();
  let run: OpenBlock[] = [];
  let next = 0;
  let long = false;
  for (const block of blocks) {
    if (block.kind !== "ordered") continue;
    if (block.items[0]!.number !== next) {
      run = [];
      long = false;
    }
    run.push(block);
    next = block.items[block.items.length - 1]!.number + 1;
    long = long || block.items.length > 1;
    if (!long) continue;
    for (const one of run) listed.add(one);
    run = [];
  }
  return blocks.flatMap((block) => {
    const line = enumerated ? oneLine(block) : null;
    return (line === null ? null : inlineEnumeration(line)) || asDrawn(block, listed.has(block));
  });
}

/**
 * The block as the pages draw it. A list needs two items: an ordered block
 * of exactly one item that is not `listed` is a paragraph with its text as
 * written, so a date like "01. 02. 2026" and a lone "1) only one marker"
 * read as the author wrote them; what stood inside the item follows it.
 */
function asDrawn(block: OpenBlock, listed: boolean): PulseDetailsBlock[] {
  if (block.kind === "ordered" && block.items.length === 1 && !listed) {
    const { lines, blocks } = itemContent(block.items[0]!);
    lines[0] = block.items[0]!.written;
    blocks.unshift({ kind: "paragraph", lines });
    return blocks;
  }
  if (block.kind === "ordered") {
    const items = block.items.map((item) => {
      const { marker, number } = item;
      const { lines, blocks } = itemContent(item);
      return blocks.length === 0 ? { marker, number, lines } : { marker, number, lines, blocks };
    });
    return [{ kind: "ordered", items }];
  }
  if (block.kind === "unordered") {
    const items = block.items.map((item) => {
      const { marker } = item;
      const { lines, blocks } = itemContent(item);
      return blocks.length === 0 ? { marker, lines } : { marker, lines, blocks };
    });
    return [{ kind: "unordered", items }];
  }
  return [block];
}

/** How many columns of white space `line` starts with; a tab counts four. */
function columnsBefore(line: string): number {
  const lead = line.length - line.trimStart().length;
  let columns = 0;
  for (let i = 0; i < lead; i += 1) columns += line[i] === "\t" ? 4 : 1;
  return columns;
}

/**
 * For every line that opens a code block the line that ends it, `-1` for
 * every other line. How long a fence a later line can end is known from
 * one pass from the end, so a fence without an end costs no search.
 */
function fenceEnds(lines: ReadonlyArray<string>): number[] {
  const fences = lines.map((raw) => FENCE_LINE.exec(raw.trim()));
  // How many backticks line `i` can end a block with.
  const ending = (i: number): number => {
    const fence = fences[i]!;
    return fence !== null && fence[2] === "" ? fence[1]!.length : 0;
  };
  const later = lines.map(() => 0);
  for (let i = lines.length - 2; i >= 0; i -= 1) later[i] = Math.max(later[i + 1]!, ending(i + 1));
  const ends = lines.map(() => -1);
  for (let i = 0; i < lines.length; i += 1) {
    const fence = fences[i]!;
    if (fence === null || later[i]! < fence[1]!.length) continue;
    let end = i + 1;
    while (ending(end) < fence[1]!.length) end += 1;
    ends[i] = end;
    i = end;
  }
  return ends;
}

/** The code block between two fences: its lines, less the indent of the fence. */
function codeBlock(lines: ReadonlyArray<string>, from: number, end: number): PulseDetailsCode {
  const fence = lines[from]!;
  const lead = fence.length - fence.trimStart().length;
  return {
    kind: "code",
    language: FENCE_LINE.exec(fence.trim())![2]!,
    lines: lines
      .slice(from + 1, end)
      .map((line) => line.slice(Math.min(lead, line.length - line.trimStart().length))),
  };
}

/** The cells of a table's line, or `null` when no vertical line stands in it. */
function tableCells(line: string): string[] | null {
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "\\" && line[i + 1] === "|") {
      cell += "|";
      i += 1;
    } else if (line[i] !== "|") cell += line[i];
    else {
      // The vertical line a row starts with parts nothing.
      if (i > 0) cells.push(cell.trim());
      cell = "";
      if (i === line.length - 1) return cells.length === 0 ? null : cells;
    }
  }
  if (cells.length === 0 && line[0] !== "|") return null;
  cells.push(cell.trim());
  return cells;
}

/** The alignment of a column from its cell of dashes. */
function alignOf(cell: string): PulseDetailsAlign {
  if (cell.endsWith(":")) return cell.startsWith(":") ? "center" : "right";
  return cell.startsWith(":") ? "left" : null;
}

/** How many cells the further tables of a text may hold. */
interface CellRoom {
  cells: number;
}

/**
 * The table whose header is line `from`, with the line behind it, or
 * `null`. One with more cells than there is `room` for is a paragraph of
 * its lines as written.
 */
function tableAt(
  lines: ReadonlyArray<string>,
  from: number,
  room: CellRoom,
): { block: PulseDetailsTable | OpenParagraph; next: number } | null {
  const head = lines[from]!.trim();
  const header = from + 1 < lines.length ? tableCells(head) : null;
  if (header === null || header.length > TABLE_COLUMNS) return null;
  const dashes = tableCells(lines[from + 1]!.trim());
  if (dashes === null || dashes.length !== header.length) return null;
  if (!dashes.every((cell) => DELIMITER_CELL.test(cell))) return null;
  const rows: string[][] = [];
  let next = from + 2;
  for (; next < lines.length; next += 1) {
    const line = lines[next]!.trim();
    // A table whose rows start with a vertical line ends where one does not.
    if (head[0] === "|" && line[0] !== "|") break;
    const cells = tableCells(line);
    if (cells === null) break;
    if (header.length * (next - from) > room.cells) continue;
    const row = cells.slice(0, header.length);
    if (cells.length > header.length)
      row[header.length - 1] = cells.slice(header.length - 1).join(" | ");
    while (row.length < header.length) row.push("");
    rows.push(row);
  }
  const cells = header.length * (next - from - 1);
  if (cells > room.cells) {
    const written = lines.slice(from, next).map((line) => line.trim());
    return { block: { kind: "paragraph", lines: written }, next };
  }
  room.cells -= cells;
  return { block: { kind: "table", align: dashes.map(alignOf), header, rows }, next };
}

/** The blocks of `lines`; a quote inside a quote is text. */
function blocksOf(
  lines: ReadonlyArray<string>,
  quotes: boolean,
  room: CellRoom,
): PulseDetailsBlock[] {
  const blocks: OpenBlock[] = [];
  const ends = fenceEnds(lines);
  // What a next line may go on with: the open paragraph, or the open lists, the outermost first.
  let paragraph: string[] | null = null;
  let levels: OpenLevel[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i]!;
    const line = raw.trim();
    if (line === "") {
      paragraph = null;
      levels = [];
      continue;
    }
    const lead = columnsBefore(raw);
    const ordered = ORDERED_LINE.exec(line);
    const marked = ordered !== null ? ordered : UNORDERED_LINE.exec(line);
    // Leave the lists this line stands outside of. A marker between two
    // levels belongs to the inner one, other text to the outer one.
    while (
      levels.length > 1 &&
      lead < levels[levels.length - 1]!.indent &&
      (marked === null || lead < levels[levels.length - 2]!.last + 2)
    )
      levels.pop();
    const level = levels.length === 0 ? null : levels[levels.length - 1]!;
    if (marked !== null) {
      paragraph = null;
      const kind = ordered !== null ? "ordered" : "unordered";
      const number = ordered !== null ? Number.parseInt(marked[1]!, 10) : 0;
      const item: OpenItem = {
        marker: marked[1]!,
        number,
        lines: [marked[2]!],
        written: line,
        blocks: [],
      };
      if (level === null || (lead >= level.last + 2 && levels.length < LIST_LEVELS)) {
        const into =
          level === null ? blocks : level.list.items[level.list.items.length - 1]!.blocks;
        const list: OpenList = { kind, items: [item] };
        into.push(list);
        levels.push({ list, into, indent: lead, last: lead });
        continue;
      }
      level.indent = Math.min(level.indent, lead);
      level.last = lead;
      if (level.list.kind === kind) level.list.items.push(item);
      else {
        level.list = { kind, items: [item] };
        level.into.push(level.list);
      }
      continue;
    }
    const code = ends[i]! < 0 ? null : codeBlock(lines, i, ends[i]!);
    if (code !== null) i = ends[i]!;
    if (level !== null && lead > 0 && lead >= level.indent) {
      const item = level.list.items[level.list.items.length - 1]!;
      const last = item.blocks[item.blocks.length - 1];
      if (code !== null) item.blocks.push(code);
      else if (last === undefined) item.lines.push(line);
      else if (last.kind === "paragraph") last.lines.push(line);
      else item.blocks.push({ kind: "paragraph", lines: [line] });
      continue;
    }
    levels = [];
    const heading = HEADING_LINE.exec(line);
    const table = code === null && heading === null ? tableAt(lines, i, room) : null;
    if (code !== null) blocks.push(code);
    else if (heading !== null)
      blocks.push({ kind: "heading", marker: heading[1]!, text: heading[2]! });
    else if (quotes && QUOTE_LINE.test(line)) {
      const inside: string[] = [];
      for (; i < lines.length && lines[i]!.trim()[0] === ">"; i += 1)
        inside.push(lines[i]!.trimStart().slice(1).replace(/^\s/u, ""));
      i -= 1;
      blocks.push({ kind: "quote", blocks: blocksOf(inside, false, room) });
    } else if (table !== null) {
      blocks.push(table.block);
      i = table.next - 1;
    } else {
      if (paragraph === null) {
        paragraph = [];
        blocks.push({ kind: "paragraph", lines: paragraph });
      }
      paragraph.push(line);
      continue;
    }
    paragraph = null;
  }
  return drawnBlocks(blocks, true);
}

/** The details `text` as blocks, in order; none for a text of white space. */
export function pulseDetailsBlocks(text: string): PulseDetailsBlock[] {
  return blocksOf(text.replace(LINE_BREAKS, "\n").split("\n"), true, { cells: TABLE_CELLS });
}

/** Where a code span, a link or a bare address may start. */
const SPAN_START = /`+|\[|https?:\/{2}/giu;
/** `[text](address)`; round brackets inside the address come in pairs. */
const NAMED_LINK = /\[([^[\]]+)\]\(([^\s()<>"]*(?:\([^\s()<>"]*\)[^\s()<>"]*)*)\)/uy;
/**
 * A bare address up to white space, a quotation mark, an angle bracket, a
 * backtick, or punctuation outside ASCII of a sentence, a quotation or a
 * bracket. A control character is part of it, so that the whole is refused.
 */
const BARE_ADDRESS =
  /(?:[!#$%&'()*+,\-./0-9:;=?@A-Z[\\\]^_a-z{|}~]|(?!\s)\p{Cc}|[^\u0000-\u007f\s\p{Z}\p{Terminal_Punctuation}\p{Pi}\p{Pf}\p{Ps}\p{Pe}\u2014\u2026])+/uy;
/** What a bare address does not end with: the marks of the sentence around it. */
const SENTENCE_MARKS = ".,;:!?'*_~";
const WORD_CHAR = /[\p{L}\p{N}_]/u;
/** A longer address is text. */
const ADDRESS_MAX = 2000;
/** Characters no address holds: unseen ones, and those a browser reads in another way than they look. */
const ADDRESS_REFUSED = /[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\\<>"`{}|^]/u;
/** A control character, a line separator or a direction mark behind its encoding, and a percent sign that encodes nothing. */
const ADDRESS_ENCODED =
  /%(?:[01][0-9a-f]|7f|c2%[89][0-9a-f]|d8%9c|e2%80%(?:8[ef]|a[89a-e])|e2%81%a[6-9]|(?![0-9a-f]{2}))/iu;
const VISIBLE = /[^\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/u;
const DIRECTION_MARK = /\p{Bidi_Control}/u;
/** A name with a full stop in it, a number of four parts, or the machine itself; behind a full stop more may follow ("example.org\u20262026"). */
const HOST_NAME =
  /^(?:(?:[\p{L}\p{N}-]+\.)+\p{L}[\p{L}\p{N}-]+|\d{1,3}(?:\.\d{1,3}){3}|localhost)(?=\.|$)/u;
/** A name without a full stop, which reads as a host before a port of two to five digits alone. */
const PLAIN_NAME = /^\p{L}[\p{L}\p{N}-]*$/u;
/** A number of four parts wherever it stands among full stops. */
const NUMBER_HOST = /(?:^|\.)(\d{1,3}(?:\.\d{1,3}){3})(?=\.|$)/gu;
/** What a reader draws nothing for, control characters other than white space among it. */
const UNSEEN = /(?!\s)\p{Cc}|[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Co}\p{Cn}\p{Cs}]/gu;
/** White space that is no plain space: thin ones beside a full stop look like none. */
const OTHER_SPACE = /[^\P{Z} ]+/gu;
/** What looks like a full stop between two letters, with the unusual spaces beside it: the end of a sentence, and any sign outside ASCII that ends no part of one. */
const FULL_STOPS =
  /\u00a0?(?:(?:\.|(?![\u0000-\u007f])(?:\p{Sentence_Terminal}|(?!\p{Terminal_Punctuation})[\p{Po}\p{S}]))\u00a0?)+/gu;
/** A run of letters, digits and what stands between the parts of a host and its port. */
const HOST_RUN = /[\p{L}\p{N}](?:[\p{L}\p{N}.:-]*[\p{L}\p{N}])?/gu;
/** A host of the sixth version of the protocol. */
const COLON_HOST =
  /(?:^|[^\p{L}\p{N}:])(?=[0-9a-f:]*::|(?:[0-9a-f]+:){7})([0-9a-f:]{2,39})(?![\p{L}\p{N}])/gu;

/** Where an address leads: {@link addressOf}. */
interface PulseDetailsAddress {
  readonly host: string;
  readonly name: string;
  readonly port: string;
  readonly written: string;
}

/**
 * The host a browser goes to for `address`, its name and its port, the one
 * of the scheme included, and the host its letters say, or `null` when it
 * is no link: another scheme than `https` or `http`, more
 * than {@link ADDRESS_MAX} characters, one of {@link ADDRESS_REFUSED}, a
 * user name or a percent sign before the path, or one of
 * {@link ADDRESS_ENCODED}.
 */
function addressOf(address: string): PulseDetailsAddress | null {
  if (address.length > ADDRESS_MAX) return null;
  const parts = /^(https?):\/\/([^/?#]+)/iu.exec(address);
  if (parts === null || ADDRESS_REFUSED.test(address) || ADDRESS_ENCODED.test(address)) return null;
  const authority = parts[2]!.toLowerCase();
  if (/[@%]/u.test(authority)) return null;
  try {
    const { host, hostname: name, port } = new URL(address);
    const own = parts[1]!.length === 5 ? "443" : "80";
    const written = authority.endsWith(`:${own}`) ? authority.slice(0, -own.length - 1) : authority;
    return { host, name, port: port || own, written };
  } catch {
    return null;
  }
}

/** The address `text` starts with, without the punctuation of the sentence around it. */
function bareAddress(text: string): string {
  // How many closing brackets of each kind nothing in the address opened.
  let round = 0;
  let square = 0;
  for (const c of text) {
    if (c === ")") round += 1;
    else if (c === "(") round -= 1;
    else if (c === "]") square += 1;
    else if (c === "[") square -= 1;
  }
  let end = text.length;
  for (; end > 0; end -= 1) {
    const c = text[end - 1]!;
    if (c === ")" && round > 0) round -= 1;
    else if (c === "]" && square > 0) square -= 1;
    else if (!SENTENCE_MARKS.includes(c)) break;
  }
  return text.slice(0, end);
}

/** The text of `spans`, without their marks. */
function textOf(spans: ReadonlyArray<PulseDetailsSpan>): string {
  return spans.map((span) => ("spans" in span ? textOf(span.spans) : span.text)).join("");
}

/**
 * `text` as a reader sees it: no unseen character and no mark over a
 * letter, letters of another width as the plain ones, and everything that
 * looks like a full stop as one.
 */
function asSeen(text: string): string {
  return (
    text
      .replace(UNSEEN, "")
      .replace(OTHER_SPACE, "\u00a0")
      .replace(FULL_STOPS, ".")
      .normalize("NFKD")
      // The plain form of a sign may be one more that looks like a full stop.
      .replace(FULL_STOPS, ".")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
  );
}

/**
 * Whether the words of a link hold anything that reads as a host and is
 * not the one the link opens, with or without `www.` before it: a
 * {@link HOST_NAME}, a {@link NUMBER_HOST} behind another word, a name
 * before a port or behind the slashes of a scheme, or a
 * {@link COLON_HOST}.
 */
function namesOtherHost(text: string, { name, port }: PulseDetailsAddress): boolean {
  const seen = asSeen(text);
  const own = name.replace(/^www\./u, "");
  const isOwn = (word: string): boolean => word.replace(/^www\./u, "") === own;
  for (const [run] of seen.matchAll(HOST_RUN)) {
    const parts = run.split(":");
    for (let i = 0; i < parts.length; i += 1) {
      const word = parts[i]!.replace(/^\.|\.$/gu, "");
      const asked = /^\d+(?=\.|$)/u.exec(parts[i + 1] ?? "")?.[0] ?? null;
      const named =
        HOST_NAME.exec(word) ?? (/^\d{2,5}$/u.test(asked ?? "") ? PLAIN_NAME.exec(word) : null);
      if (
        named !== null &&
        (!isOwn(named[0]) || (asked !== null && Number(asked) !== Number(port)))
      )
        return true;
      const rest = named === null ? word : word.slice(named[0].length);
      for (const [, other] of rest.matchAll(NUMBER_HOST)) if (!isOwn(other!)) return true;
    }
  }
  for (const [, word] of seen.matchAll(/:\/{2}([\p{L}\p{N}.-]*[\p{L}\p{N}-])/gu))
    if (!isOwn(word!) && !word!.replace(/^www\./u, "").startsWith(`${own}.`)) return true;
  for (const [, word] of seen.matchAll(COLON_HOST)) if (`[${word}]` !== name) return true;
  return false;
}

/** The named link at `at` of `line` and where it ends, or `null`. */
function namedLinkAt(line: string, at: number): { span: PulseDetailsLink; end: number } | null {
  NAMED_LINK.lastIndex = at;
  const match = NAMED_LINK.exec(line);
  if (match === null) return null;
  const text = match[1]!;
  const target = match[2]!;
  const address = addressOf(target);
  if (address === null || !VISIBLE.test(text) || DIRECTION_MARK.test(text)) return null;
  const spans = spansOf(text, false);
  const misleads = address.host !== address.written || namesOtherHost(textOf(spans), address);
  const host = misleads ? address.host : null;
  return {
    span: { kind: "link", target, bare: false, host, spans },
    end: at + match[0].length,
  };
}

/** A piece of a line: text that may hold marks, or a finished code span or link. */
type Piece = string | PulseDetailsSpan;

/** For every run of backticks of `line`, by its place, the place of the next run of its length. */
function codeEnds(line: string): Map<number, number> {
  const ends = new Map<number, number>();
  const last = new Map<number, number>();
  for (const run of line.matchAll(/`+/gu)) {
    const before = last.get(run[0].length);
    if (before !== undefined) ends.set(before, run.index);
    last.set(run[0].length, run.index);
  }
  return ends;
}

/** The code spans and the links of `line`, and the text between them. */
function piecesOf(line: string, links: boolean): Piece[] {
  const pieces: Piece[] = [];
  const ends = codeEnds(line);
  // What stands before `from` is in `pieces`.
  let from = 0;
  const add = (at: number, end: number, span: PulseDetailsSpan): void => {
    if (at > from) pieces.push(line.slice(from, at));
    pieces.push(span);
    from = end;
  };
  SPAN_START.lastIndex = 0;
  for (let start = SPAN_START.exec(line); start !== null; start = SPAN_START.exec(line)) {
    const at = start.index;
    let next = at + start[0].length;
    // A backtick or a bracket behind a backslash is text, as a mark is.
    const escaped = at > 0 && line[at - 1] === "\\";
    if (start[0][0] === "`" && !escaped) {
      const end = ends.get(at);
      const text = end === undefined ? "" : line.slice(next, end);
      if (end !== undefined && text.trim() !== "") {
        next = end + start[0].length;
        // One space on both sides belongs to the backticks, not to the code.
        const padded = text.startsWith(" ") && text.endsWith(" ");
        add(at, next, { kind: "code", text: padded ? text.slice(1, -1) : text });
      }
    } else if (links && start[0] === "[" && !escaped) {
      const link = namedLinkAt(line, at);
      if (link !== null) {
        next = link.end;
        // An image is no link: it stays text, whole.
        if (at === 0 || line[at - 1] !== "!") add(at, next, link.span);
      }
    } else if (
      links &&
      start[0].length > 1 &&
      start[0][0] !== "`" &&
      !WORD_CHAR.test(charBefore(line, at))
    ) {
      BARE_ADDRESS.lastIndex = at;
      const run = BARE_ADDRESS.exec(line)![0];
      const target = bareAddress(run);
      const address = addressOf(target);
      next = at + (address === null ? run : target).length;
      if (address !== null) {
        const host = address.host === address.written ? null : address.host;
        const spans: PulseDetailsSpan[] = [{ kind: "text", text: target }];
        add(at, next, { kind: "link", target, bare: true, host, spans });
      }
    }
    SPAN_START.lastIndex = next;
  }
  if (from < line.length) pieces.push(line.slice(from));
  return pieces;
}

/** The character that ends at `at` of `text`, whole when it has two units; empty at its start. */
function charBefore(text: string, at: number): string {
  return Array.from(text.slice(Math.max(0, at - 2), at)).pop() || "";
}

/** A mark of bold or italic, and what it may do where it stands. */
interface Mark {
  readonly mark: string;
  readonly opens: boolean;
  readonly closes: boolean;
  role: "text" | "open" | "close";
}

const MARK_RUN = /\*+|_+/gu;
const LETTER_OR_DIGIT = /[\p{L}\p{N}\p{M}]/u;
/** A letter without upper and lower case: words of such letters may stand without spaces. */
const CASELESS_LETTER = /\p{Lo}/u;
const SLASH = /[/\\]/u;
const OPENING = /[\p{Ps}\p{Pi}]/u;
/** What an italic mark stands before: a word, or what opens one. */
const ITALIC_START = /^[\p{L}\p{N}\p{So}\p{Ps}\p{Pi}"'*_@#]/u;
/** What follows the end of an italic text: punctuation, then white space or the end. */
const ITALIC_END = /^[\p{P}\p{S}]{0,4}(?:\s|$)/u;

/** The run `mark` between the character `before` it and the text `after` it. */
function markBetween(mark: string, before: string, after: string): Mark {
  const next = Array.from(after.slice(0, 2))[0] || "";
  // A mark ends right behind what it holds, and not behind a path or an opening bracket.
  const ends = before.trim() !== "" && !SLASH.test(before) && !OPENING.test(before);
  if (mark === "**") {
    // The character outside the mark ends or starts no word, or it and the one inside are letters without spaces.
    const apart = (outside: string, inside: string): boolean =>
      !LETTER_OR_DIGIT.test(outside) ||
      (CASELESS_LETTER.test(outside) && LETTER_OR_DIGIT.test(inside));
    return {
      mark,
      opens: next.trim() !== "" && !SLASH.test(next) && before !== "\\" && apart(before, next),
      closes: ends && apart(next, before),
      role: "text",
    };
  }
  const italic = mark === "*" || mark === "_";
  return {
    mark,
    opens:
      italic && ITALIC_START.test(after) && !LETTER_OR_DIGIT.test(before) && !SLASH.test(before),
    closes: italic && ends && ITALIC_END.test(after),
    role: "text",
  };
}

/**
 * `pieces` with their marks paired: a mark that closes takes the open one
 * of its spelling, and what opened between the two stays text. A spelling
 * is open once at a time, so marks nest three deep and no deeper.
 */
function markedPieces(pieces: ReadonlyArray<Piece>): Array<Piece | Mark> {
  const out: Array<Piece | Mark> = [];
  let open: Mark[] = [];
  pieces.forEach((piece, i) => {
    if (typeof piece !== "string") {
      out.push(piece);
      return;
    }
    let from = 0;
    for (const run of piece.matchAll(MARK_RUN)) {
      const end = run.index + run[0].length;
      // A code span or a link beside a mark counts as a quotation mark: neither white space nor a letter.
      const before = run.index > 0 ? charBefore(piece, run.index) : i > 0 ? "'" : "";
      const after = piece.slice(end, end + 10) || (i + 1 < pieces.length ? "'" : "");
      const mark = markBetween(run[0], before, after);
      if (run.index > from) out.push(piece.slice(from, run.index));
      out.push(mark);
      from = end;
      const at = open.findIndex((o) => o.mark === mark.mark);
      if (mark.closes && at >= 0) {
        open[at]!.role = "open";
        mark.role = "close";
        open = open.slice(0, at);
      } else if (mark.opens) open = open.filter((o) => o.mark !== mark.mark).concat(mark);
    }
    if (from < piece.length) out.push(piece.slice(from));
  });
  return out;
}

/** `line` as spans; the text of a link holds no further link. */
function spansOf(line: string, links: boolean): PulseDetailsSpan[] {
  // The spans of the line, then those of each mark that is open, the innermost last.
  const levels: PulseDetailsSpan[][] = [[]];
  const add = (span: PulseDetailsSpan): void => {
    const into = levels[levels.length - 1]!;
    const last = into[into.length - 1];
    if (span.kind === "text" && last !== undefined && last.kind === "text")
      into[into.length - 1] = { kind: "text", text: last.text + span.text };
    else into.push(span);
  };
  for (const piece of markedPieces(piecesOf(line, links))) {
    if (typeof piece === "string") add({ kind: "text", text: piece });
    else if ("kind" in piece) add(piece);
    else if (piece.role === "text") add({ kind: "text", text: piece.mark });
    else if (piece.role === "open") levels.push([]);
    else {
      const spans = levels.pop()!;
      add(
        piece.mark === "**"
          ? { kind: "strong", spans }
          : { kind: "emphasis", mark: piece.mark, spans },
      );
    }
  }
  return levels[0]!;
}

/**
 * One line of a block as text and marks:
 *
 *  - **Code** stands between two runs of as many backticks, and nothing
 *    inside it is a mark.
 *  - **Links** are `[text](address)` and a bare address, when
 *    {@link addressOf} takes the address. A bare one ends before the
 *    punctuation of the sentence, a closing bracket it did not open among
 *    it. The text of a link has something to see and no direction mark.
 *    When what is seen of it reads as another host than the one the
 *    address opens ({@link namesOtherHost}), or the letters of the address
 *    do, the link carries the host.
 *  - **Bold** is `**x**`, **italic** `*x*` or `_x_`. A mark opens and
 *    closes at the edge of a word only, and italic before a letter, a
 *    digit or what opens a word, so `snake_case`, `*.ts`
 *    and `2*3*4` are text. Longer runs and `__` are no marks.
 *
 * Everything else, a mark without its partner or behind a backslash
 * included, is text.
 */
export function pulseDetailsSpans(line: string): PulseDetailsSpan[] {
  return spansOf(line, true);
}
