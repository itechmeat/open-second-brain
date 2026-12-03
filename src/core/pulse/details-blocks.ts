/**
 * The details of an item as blocks (change pulse-notices, design D6 "The
 * details of an item as blocks"; spec `pulse-web` "The details of an item
 * are drawn as paragraphs and lists", spec `pulse-page` "The details of an
 * item are drawn as blocks inside their quote").
 *
 * Details are plain text of several lines (`text-shape.ts`, shape
 * `plain`). {@link pulseDetailsBlocks} reads the lines an agent wrote as
 * paragraphs, ordered lists and unordered lists, so both pages can draw
 * options one under the other. It interprets nothing else: no emphasis, no
 * code marks, no links, no headings, no HTML. Every character of the text
 * is in exactly one block, in order; only white space is dropped, at the
 * cuts between lines, markers and blocks.
 *
 * The rules:
 *
 *  - **Lines.** `\r\n` and every line break of the board's one rule
 *    (`PULSE_LINE_BREAK_CHARS`) end a line. A line is kept without the
 *    white space at its ends.
 *  - **Blocks.** A blank line ends a block.
 *  - **Lists.** A line that starts with a list marker is an item, and
 *    consecutive items of one kind form a list: one to three digits and
 *    `.` or `)`, then white space, is an ordered item that keeps the
 *    author's number; `-`, `*` or `•`, then white space, is an unordered
 *    item. A line under an item that is indented further than the line
 *    above it, or as far in as it while starting no marker, continues
 *    the item as a further line, so a list indented as a whole stays one
 *    list.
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
 *    2026", "01. 02. 2026", "1) only one marker").
 *
 * The web page's script is a file of its own (`web/shell.html`) and holds
 * a mirror of this function; `tests/core/pulse/web-details.test.ts` holds
 * the two to one table of cases.
 */

import { PULSE_LINE_BREAK_CHARS } from "./constants.ts";

/** A paragraph: its lines, a line break between them. */
export interface PulseDetailsParagraph {
  readonly kind: "paragraph";
  readonly lines: ReadonlyArray<string>;
}

/** An item of an ordered list: its marker as written (`3)`), its number and its lines. */
export interface PulseDetailsOrderedItem {
  readonly marker: string;
  readonly number: number;
  readonly lines: ReadonlyArray<string>;
}

/** An item of an unordered list: its marker as written (`-`, `*` or `•`) and its lines. */
export interface PulseDetailsUnorderedItem {
  readonly marker: string;
  readonly lines: ReadonlyArray<string>;
}

export interface PulseDetailsOrdered {
  readonly kind: "ordered";
  readonly items: ReadonlyArray<PulseDetailsOrderedItem>;
}

export interface PulseDetailsUnordered {
  readonly kind: "unordered";
  readonly items: ReadonlyArray<PulseDetailsUnorderedItem>;
}

export type PulseDetailsBlock = PulseDetailsParagraph | PulseDetailsOrdered | PulseDetailsUnordered;

/** A block while its lines are read. */
type OpenBlock =
  | { kind: "paragraph"; lines: string[] }
  | {
      kind: "ordered";
      items: Array<{ marker: string; number: number; lines: string[]; written?: string }>;
    }
  | { kind: "unordered"; items: Array<{ marker: string; lines: string[] }> };

const LINE_BREAKS = new RegExp(`\\r\\n|[${PULSE_LINE_BREAK_CHARS}]`, "gu");
const ORDERED_LINE = /^(\d{1,3}[.)])\s+(\S.*)$/u;
const UNORDERED_LINE = /^([-*•])\s+(\S.*)$/u;
const INLINE_MARKER = /(^|\s)(\d{1,3})([.)])(?=\s)/gu;
const DIGIT_BEFORE_SPACE = /\d\s+$/u;
/** What the text before the first marker of an enumeration may end with: nothing, or one of these. */
const INTRO_END = /[.:;!?…)\]}]$/u;
const STARTS_WITH_DIGIT = /^\d/u;

/** A marker of an inline enumeration: where it starts, where its text starts, and its spelling. */
interface InlineMarker {
  readonly at: number;
  readonly end: number;
  readonly marker: string;
}

/** The markers of `line` that count up from 1 in one spelling (`.` or `)`). */
function inlineMarkers(line: string, spelling: string): InlineMarker[] {
  const found: InlineMarker[] = [];
  for (const match of line.matchAll(INLINE_MARKER)) {
    const at = match.index + match[1]!.length;
    if (match[3] !== spelling || Number(match[2]) !== found.length + 1) continue;
    if (spelling === "." && DIGIT_BEFORE_SPACE.test(line.slice(0, at))) continue;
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
function inlineEnumeration(line: string): OpenBlock[] | null {
  // The rescue reads a list the author spelt out: prose that only passes
  // one or two markers stays a paragraph, so the line must hold at least
  // three markers of the spelling.
  const candidates = [
    { spelling: ")", markers: inlineMarkers(line, ")"), shapes: markerShapes(line, ")") },
    { spelling: ".", markers: inlineMarkers(line, "."), shapes: markerShapes(line, ".") },
  ].filter((set) => set.shapes >= 3 && set.markers.length >= 2);
  // The spelling whose enumeration starts first.
  candidates.sort((a, b) => a.markers[0]!.at - b.markers[0]!.at);
  const markers = candidates[0]?.markers;
  if (markers === undefined) return null;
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
  const list: OpenBlock = { kind: "ordered", items };
  return intro === "" ? [list] : [{ kind: "paragraph", lines: [intro] }, list];
}

/** The one line of a block of one line (with its marker, for an ordered item), or `null`. */
function oneLine(block: OpenBlock): string | null {
  if (block.kind === "paragraph") return block.lines.length === 1 ? block.lines[0]! : null;
  if (block.kind !== "ordered" || block.items.length !== 1) return null;
  const item = block.items[0]!;
  return item.lines.length === 1 ? `${item.marker} ${item.lines[0]!}` : null;
}

/**
 * A list needs two items: an ordered block of exactly one item is drawn
 * as a paragraph with its text as written, so a date like "01. 02. 2026"
 * and a lone "1) only one marker" read as the author wrote them.
 */
function asDrawn(block: OpenBlock): OpenBlock {
  if (block.kind !== "ordered" || block.items.length !== 1) return block;
  const item = block.items[0]!;
  const first = item.written ?? `${item.marker} ${item.lines[0]!}`;
  return { kind: "paragraph", lines: [first, ...item.lines.slice(1)] };
}

/** The block as the answer holds it: the written line of an item is for the drawing only. */
function toBlock(block: OpenBlock): PulseDetailsBlock {
  if (block.kind !== "ordered") return block;
  return {
    kind: "ordered",
    items: block.items.map(({ marker, number, lines }) => ({ marker, number, lines })),
  };
}

/** The details `text` as paragraphs and lists, in order; none for a text of white space. */
export function pulseDetailsBlocks(text: string): PulseDetailsBlock[] {
  const blocks: OpenBlock[] = [];
  let open: OpenBlock | null = null;
  // How far the marker of the open list's last item is indented.
  let indent = 0;
  for (const raw of text.replace(LINE_BREAKS, "\n").split("\n")) {
    const line = raw.trim();
    if (line === "") {
      open = null;
      continue;
    }
    const lead = raw.length - raw.trimStart().length;
    if (
      open !== null &&
      open.kind !== "paragraph" &&
      (lead > indent ||
        (lead > 0 && lead === indent && !ORDERED_LINE.test(line) && !UNORDERED_LINE.test(line)))
    ) {
      open.items[open.items.length - 1]!.lines.push(line);
      continue;
    }
    const ordered = ORDERED_LINE.exec(line);
    const unordered = ordered === null ? UNORDERED_LINE.exec(line) : null;
    if (ordered !== null) {
      const number = Number.parseInt(ordered[1]!, 10);
      const item = { marker: ordered[1]!, number, lines: [ordered[2]!], written: raw.trim() };
      if (open?.kind === "ordered") open.items.push(item);
      else blocks.push((open = { kind: "ordered", items: [item] }));
    } else if (unordered !== null) {
      const item = { marker: unordered[1]!, lines: [unordered[2]!] };
      if (open?.kind === "unordered") open.items.push(item);
      else blocks.push((open = { kind: "unordered", items: [item] }));
    } else if (open?.kind === "paragraph") {
      open.lines.push(line);
    } else {
      blocks.push((open = { kind: "paragraph", lines: [line] }));
    }
    indent = lead;
  }
  return blocks.flatMap((block) => {
    const line = oneLine(block);
    return ((line === null ? null : inlineEnumeration(line)) ?? [block]).map(asDrawn).map(toBlock);
  });
}
