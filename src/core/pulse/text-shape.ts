/**
 * The text limits of the pulse board (spec `pulse-board`, "Item
 * texts are bounded", "Answers, reasons, labels and work lines are
 * bounded", "An item has a closed kind and bounded text", "A text that
 * carries a private region is refused"; design D4 "Partition", D8 layer
 * 4).
 *
 * Characters are counted as Unicode code points, and a line break is `\n`
 * or `\r`. Details and answer texts may hold paragraphs, lists, bold,
 * inline code, one fenced code block of at most 20 lines and one table of
 * at most 10 rows and 6 columns (inside a block quote or a list item too),
 * and no heading (also none inside a quote or a list item), image (inline
 * or by reference) or HTML tag (one complete on a line; the page writes
 * every agent text escaped, so a tag split over lines cannot become markup
 * there and is not checked). A summary,
 * a meanwhile text and a work line are one line with no Markdown rule:
 * agents mention code in them (`Promise<void>`), and the page writes every
 * agent text as literal text (design D6), which is their protection.
 *
 * Every caller text is refused when it carries a `<private>` region or
 * the placeholder a stripped one leaves, with the predicate the store's
 * appender uses (`textCarriesPrivateRegion`), so the two cannot drift: a
 * board write is never routed to `private` nor refused for a missing
 * partition, since it is refused here first.
 */

import { textCarriesPrivateRegion } from "../store/private-region.ts";
import {
  PULSE_ANSWER_MAX,
  PULSE_CODE_LINES_MAX,
  PULSE_DETAILS_MAX,
  PULSE_KEY_RE,
  PULSE_LABEL_MAX,
  PULSE_LINE_MAX,
  PULSE_LINES_MAX,
  PULSE_MEANWHILE_MAX,
  PULSE_REASON_MAX,
  PULSE_SUMMARY_MAX,
  PULSE_TABLE_COLUMNS_MAX,
  PULSE_TABLE_ROWS_MAX,
} from "./constants.ts";

/** The kinds of caller text the board checks. */
export type PulseTextKind =
  | "summary"
  | "details"
  | "answer"
  | "meanwhile"
  | "reason"
  | "checkpoint"
  | "label"
  | "line"
  | "key"
  | "date";

/** Why a text was refused, and the field (or the verb's flag) it was in. */
export interface ShapeProblem {
  readonly field: string;
  readonly message: string;
}

/** The limit and the shape of each free text. */
const TEXT_RULES: Readonly<
  Record<Exclude<PulseTextKind, "key" | "date">, { max: number; markdown: boolean }>
> = {
  summary: { max: PULSE_SUMMARY_MAX, markdown: false },
  details: { max: PULSE_DETAILS_MAX, markdown: true },
  answer: { max: PULSE_ANSWER_MAX, markdown: true },
  meanwhile: { max: PULSE_MEANWHILE_MAX, markdown: false },
  reason: { max: PULSE_REASON_MAX, markdown: false },
  checkpoint: { max: PULSE_LABEL_MAX, markdown: false },
  label: { max: PULSE_LABEL_MAX, markdown: false },
  line: { max: PULSE_LINE_MAX, markdown: false },
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LINE_BREAK_RE = /[\r\n]/;

/** The number of Unicode code points of `text`. */
export function codePoints(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

/** Whether `value` is a calendar date written `YYYY-MM-DD` that exists. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = DATE_RE.exec(value);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** Whether `value` is an item key. */
export function isPulseKey(value: unknown): value is string {
  return typeof value === "string" && PULSE_KEY_RE.test(value);
}

/**
 * Why the caller text `value` of kind `kind` is refused, naming `field`
 * (the kind itself unless the caller names a property or a flag), or
 * `null` when it is within its limits.
 */
export function textProblem(
  kind: PulseTextKind,
  value: unknown,
  field: string = kind,
): ShapeProblem | null {
  if (typeof value !== "string") return { field, message: `${field} must be a string` };
  if (textCarriesPrivateRegion(value)) {
    return {
      field,
      message:
        `${field} holds a private region (<private> or ***PRIVATE***); the pulse board is ` +
        "shared, so keep private text out of it",
    };
  }
  if (kind === "key") {
    return isPulseKey(value)
      ? null
      : {
          field,
          message: `${field} must be 1 to 64 lower-case letters, digits and hyphens, starting with a letter or digit`,
        };
  }
  if (kind === "date") {
    return isCalendarDate(value)
      ? null
      : { field, message: `${field} must be a calendar date written YYYY-MM-DD` };
  }
  const rule = TEXT_RULES[kind];
  const length = codePoints(value);
  if (length < 1 || length > rule.max) {
    return {
      field,
      message: `${field} must hold 1 to ${rule.max} characters (it holds ${length})`,
    };
  }
  if (!rule.markdown) {
    return LINE_BREAK_RE.test(value) ? { field, message: `${field} must be one line` } : null;
  }
  const shape = markdownShapeProblem(value);
  return shape === null ? null : { field, message: `${field} ${shape}` };
}

/** The work lines of a write, as the caller gave them. */
export interface LinesInput {
  readonly now?: unknown;
  readonly recent?: unknown;
  readonly next?: unknown;
}

/**
 * Why the work lines are refused, naming the place (`lines.now`,
 * `lines.recent[1]`), or `null`. `now` may be `null` or absent (none);
 * `recent` and `next` hold at most three lines each.
 */
export function linesProblem(lines: LinesInput): ShapeProblem | null {
  if (lines.now !== undefined && lines.now !== null) {
    const problem = textProblem("line", lines.now, "lines.now");
    if (problem !== null) return problem;
  }
  for (const part of ["recent", "next"] as const) {
    const list = lines[part];
    if (list === undefined) continue;
    const field = `lines.${part}`;
    if (!Array.isArray(list)) return { field, message: `${field} must be a list of lines` };
    if (list.length > PULSE_LINES_MAX) {
      return { field, message: `${field} holds at most ${PULSE_LINES_MAX} lines` };
    }
    for (const [index, line] of list.entries()) {
      const problem = textProblem("line", line, `${field}[${index}]`);
      if (problem !== null) return problem;
    }
  }
  return null;
}

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const ATX_HEADING_RE = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const SETEXT_UNDERLINE_RE = /^ {0,3}(?:=+|-+)[ \t]*$/;
const LIST_ITEM_RE = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const THEMATIC_BREAK_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const TABLE_DELIMITER_RE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const INLINE_CODE_RE = /(`+)(?:(?!\1)[\s\S])*?\1/g;
/** An image: inline (`![x](url)`), full or collapsed reference (`![x][ref]`, `![x][]`), or shortcut (`![x]`). */
const IMAGE_RE = /!\[[^\]]*\]/;
/** The block quote and list item markers in front of a line's content. */
const CONTAINER_PREFIX_RE = /^(?: {0,3}(?:>[ \t]?|(?:[-*+]|\d{1,9}[.)])[ \t]+))+/;
/** The block quote markers in front of a line's content. */
const QUOTE_PREFIX_RE = /^(?: {0,3}>[ \t]?)+/;

/** The line without its block quote markers, and how many there were. */
function unquoted(line: string): { readonly text: string; readonly depth: number } {
  const prefix = QUOTE_PREFIX_RE.exec(line)?.[0] ?? "";
  return { text: line.slice(prefix.length), depth: prefix.split(">").length - 1 };
}
const HTML_RE = /<\/?[A-Za-z][A-Za-z0-9-]*(?:[ \t][^<>]*)?\/?>|<!--|<![A-Za-z]|<\?/;
/** The line without its block quote and list item markers. */
function unprefixed(line: string): string {
  return line.slice(CONTAINER_PREFIX_RE.exec(line)?.[0].length ?? 0);
}

/** Cells of one table row, its outer pipes dropped. */
function tableCells(line: string): number {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  return text.split(/(?<!\\)\|/).length;
}

/** What a line outside a code block holds that details may not, or `null`. */
function inlineProblem(line: string): string | null {
  const text = line.replace(INLINE_CODE_RE, "");
  if (IMAGE_RE.test(text)) return "may not hold an image";
  if (HTML_RE.test(text)) return "may not hold an HTML tag";
  return null;
}

/**
 * Why a details or answer text is not in the allowed Markdown shape, or
 * `null`. The fence rule is CommonMark's: a fence opens on at most three
 * spaces and a run of three or more backticks (the rest of the line
 * holding no backtick) or tildes, and closes on a run of the same
 * character at least as long followed only by spaces or tabs; an unclosed
 * fence runs to the end.
 */
export function markdownShapeProblem(text: string): string | null {
  const lines = text.split(/\r\n|\r|\n/);
  let fence: { char: string; length: number } | null = null;
  let fences = 0;
  let codeLines = 0;
  let tables = 0;
  let previousIsParagraph = false;
  /** The quote depth of the paragraph line above, which a setext underline must share. */
  let previousDepth = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (fence !== null) {
      const close = FENCE_CLOSE_RE.exec(line);
      if (close !== null && close[1]![0] === fence.char && close[1]!.length >= fence.length) {
        fence = null;
        previousIsParagraph = false;
        continue;
      }
      codeLines += 1;
      if (codeLines > PULSE_CODE_LINES_MAX) {
        return `may hold a fenced code block of at most ${PULSE_CODE_LINES_MAX} lines`;
      }
      continue;
    }
    const open = FENCE_OPEN_RE.exec(line);
    if (open !== null && !(open[1]![0] === "`" && open[2]!.includes("`"))) {
      fences += 1;
      if (fences > 1) return "may hold at most one fenced code block";
      fence = { char: open[1]![0]!, length: open[1]!.length };
      codeLines = 0;
      previousIsParagraph = false;
      continue;
    }
    // A heading inside a block quote or a list item is a heading too.
    if (ATX_HEADING_RE.test(line) || ATX_HEADING_RE.test(line.replace(CONTAINER_PREFIX_RE, "")))
      return "may not hold a heading";
    // A setext underline needs the paragraph above at its own quote depth:
    // `text` then `> ---` is a break in a new quote, `> foo` then `===` is
    // paragraph text (CommonMark's lazy continuation).
    const { text: quoted, depth } = unquoted(line);
    if (previousIsParagraph && depth === previousDepth && SETEXT_UNDERLINE_RE.test(quoted))
      return "may not hold a heading";
    // A shallower line after a paragraph that starts no block of its own is
    // a lazy continuation: the paragraph keeps its depth, so `> foo`, `bar`,
    // `> ===` is a heading inside the quote.
    const lazy =
      previousIsParagraph &&
      depth < previousDepth &&
      quoted.trim() !== "" &&
      !LIST_ITEM_RE.test(quoted) &&
      !THEMATIC_BREAK_RE.test(quoted);
    const next = lines[i + 1];
    // GFM: a table's header row and delimiter row hold the same number of
    // cells. A table inside a block quote or a list item is a table too:
    // both lines are tested without their markers, and the rows that
    // follow, each without its own, count.
    const header = unprefixed(line);
    const delimiter = next === undefined ? "" : unprefixed(next);
    if (
      header.includes("|") &&
      next !== undefined &&
      TABLE_DELIMITER_RE.test(delimiter) &&
      delimiter.includes("-") &&
      tableCells(header) === tableCells(delimiter)
    ) {
      tables += 1;
      if (tables > 1) return "may hold at most one table";
      const columns = Math.max(tableCells(header), tableCells(delimiter));
      let rows = 1;
      let j = i + 2;
      while (j < lines.length) {
        const row = unprefixed(lines[j]!);
        if (row.trim() === "" || !row.includes("|")) break;
        const problem = inlineProblem(lines[j]!);
        if (problem !== null) return problem;
        rows += 1;
        j += 1;
      }
      if (rows > PULSE_TABLE_ROWS_MAX || columns > PULSE_TABLE_COLUMNS_MAX) {
        return (
          `may hold a table of at most ${PULSE_TABLE_ROWS_MAX} rows and ` +
          `${PULSE_TABLE_COLUMNS_MAX} columns`
        );
      }
      const problem = inlineProblem(line);
      if (problem !== null) return problem;
      i = j - 1;
      previousIsParagraph = false;
      continue;
    }
    const problem = inlineProblem(line);
    if (problem !== null) return problem;
    previousIsParagraph = quoted.trim() !== "" && !LIST_ITEM_RE.test(quoted);
    if (!lazy) previousDepth = depth;
  }
  return null;
}
