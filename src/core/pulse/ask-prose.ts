/**
 * What of an agent's last answer, or of the owner's last message, a
 * decision model may read (the pulse ask rule; what leaves the machine),
 * and the fence reading of the question-mark rule.
 *
 * Fail closed on doubt, as one rule in one place: `prepareAskProse`
 * answers either prose it can vouch for or "nothing to send", and it
 * vouches only for a text in this grammar, read on the original lines
 * before anything is removed, so a removal can never create structure:
 *
 *   1. A fence line: up to three spaces, no marker, three or more backticks or tildes; an
 *      opener's info holds no backtick, a closer nothing but white space after its run.
 *   2. An opener is closed by the next line of its mark, as long or longer, alone, at its
 *      column; inside, any other fence-like line, a line left of that column, or the end is doubt.
 *   3. Outside fences, a fence-like run behind a list or quote marker, a tab or four columns is
 *      doubt; quoted lines, the lines after one up to a blank line or a fence (they may continue
 *      it lazily), and lines indented four columns (one column of the white space after a
 *      marker is the marker's, a tab's included) are dropped; the rest is prose.
 *   4. Private markers alternate open and close outside fences, hold no backtick between them,
 *      and leave no fence-like run on their lines once their text is removed.
 *   5. In a paragraph every backtick run is closed by a later run of its length, no backslash
 *      stands before a backtick, and no `<` opens a tag, a comment or a declaration.
 *
 * Anything else is "nothing to send": no model is asked and the
 * question-mark rule alone decides, as on a machine with no model. For a
 * text in the grammar the prose is its paragraphs with private regions and
 * inline code removed (an item token alone in a span is kept, so the model
 * sees that a line names an item); secret-shaped tokens redacted by the
 * product's redactor over the paragraphs as they stand (a value ends with
 * its line, a block of indented value lines is read whole); each
 * paragraph made one line, then redacted again over the whole text in
 * exactly the form that is sent (a label and its value parted by a line
 * break are read as the model reads them, on one line); and only then the
 * whole cut (invariant 6: a cut only ever shortens text that is already
 * sanitised).
 *
 * Every step is a linear scan of characters or lines: no regular
 * expression with a nested or an overlapping repetition handles the
 * message, so a crafted message costs time in proportion to its length,
 * and a message longer than {@link ASK_TEXT_MAX_CHARS} is not read at all.
 * Pure.
 */

import { EGRESS_REDACTION_OPTIONS } from "../egress/guard.ts";
import {
  endsWithLabel,
  labelReadsPastBlankLine,
  PRIVATE_CLOSE_TAG_RE,
  PRIVATE_OPEN_TAG_RE,
  REDACTION_PLACEHOLDER,
  scanRawOutput,
  wordAbsentFrom,
} from "../redactor.ts";
import { TOKEN_PATTERN } from "./resolver.ts";

/** The longest text read at all, in UTF-16 code units; a longer one sends nothing. */
export const ASK_TEXT_MAX_CHARS = 256 * 1024;

/** The longest inline code span tested for an item token. */
const TOKEN_SPAN_MAX = 32;

/** An inline code span that holds one item token, with or without its `=`. */
const INLINE_TOKEN_RE = new RegExp(`^=?${TOKEN_PATTERN}$`, "iu");

const SPACE = 0x20;
const TAB = 0x09;
const QUOTE = 0x3e; // >
const BACKTICK = 0x60;
const TILDE = 0x7e;
const BACKSLASH = 0x5c;

const isBlank = (code: number): boolean => code === SPACE || code === TAB;

/** The column after `code` at column `col`: a tab reaches the next multiple of four. */
const advance = (col: number, code: number): number =>
  code === TAB ? col + 4 - (col % 4) : col + 1;

/** What stands before a line's content: its containers' markers and its indentation. */
interface LinePrefix {
  /** The column after the last container marker and the one space that belongs to it. */
  readonly base: number;
  /** The columns of white space between `base` and the first other character. */
  readonly indent: number;
  /** The index of the first character after the markers and the white space. */
  readonly first: number;
  /** Whether a quote marker (`>`) stands among the markers. */
  readonly quoted: boolean;
  /** How many quote markers stand among the markers. */
  readonly quotes: number;
  /** Whether a list item's marker stands among the markers. */
  readonly listed: boolean;
  /** The columns of white space the raw line opens with, before any marker. */
  readonly lead: number;
}

/**
 * The markers of the list items and quotes a line opens with, in one pass:
 * white space, then `-`, `*` or `+`, or one to nine digits and `.` or `)`,
 * each followed by white space or the line's end, or `>` with one optional
 * space, as many times as they stand.
 */
function linePrefix(line: string): LinePrefix {
  let i = 0;
  let col = 0;
  let base = 0;
  let quotes = 0;
  let listed = false;
  let lead = 0;
  for (let k = 0; k < line.length && isBlank(line.charCodeAt(k)); k += 1)
    lead = advance(lead, line.charCodeAt(k));
  for (;;) {
    let j = i;
    let c = col;
    while (j < line.length && isBlank(line.charCodeAt(j))) c = advance(c, line.charCodeAt(j++));
    const code = j < line.length ? line.charCodeAt(j) : -1;
    if (code === QUOTE) {
      j += 1;
      c += 1;
      // The one space that belongs to the marker is one column, of a tab
      // too: the tab's other columns indent the content.
      base = c;
      if (j < line.length && isBlank(line.charCodeAt(j))) {
        base = c + 1;
        c = advance(c, line.charCodeAt(j++));
      }
      i = j;
      col = c;
      quotes += 1;
      continue;
    }
    let end = -1;
    if (code === 0x2d || code === 0x2a || code === 0x2b) end = j + 1;
    else {
      let k = j;
      while (
        k < line.length &&
        k - j < 9 &&
        line.charCodeAt(k) >= 0x30 &&
        line.charCodeAt(k) <= 0x39
      )
        k += 1;
      const mark = k < line.length ? line.charCodeAt(k) : -1;
      if (k > j && (mark === 0x2e || mark === 0x29)) end = k + 1;
    }
    if (end !== -1 && (end === line.length || isBlank(line.charCodeAt(end)))) {
      c += end - j;
      j = end;
      // As for a quote: one column of the white space after the marker is
      // the marker's, so five columns after it are four of indentation.
      base = c;
      if (j < line.length) {
        base = c + 1;
        c = advance(c, line.charCodeAt(j++));
      }
      i = j;
      col = c;
      listed = true;
      continue;
    }
    return { base, indent: c - base, first: j, quoted: quotes > 0, quotes, listed, lead };
  }
}

/** An open fence: its mark and length, its container's quotes, and its columns. */
interface OpenFence {
  readonly mark: number;
  readonly length: number;
  /** How many quote markers hold the fence: every line inside it carries exactly these. */
  readonly quotes: number;
  /** The opening run's column. */
  readonly lo: number;
  /** The least column the container's content may start at, under any reading. */
  readonly minContent: number;
  /** The rightmost column a closing run may stand at: three past the container's content column. */
  readonly closeMax: number;
}

/**
 * The fence a line opens, else null. The container's content column is
 * unknown for a line with no marker (it may continue a list item), and a
 * marker's width may hold up to four spaces, so every column from
 * `minContent` to `lo` is a possible content column: the fence's own
 * indentation is then `lo` less it, at most three.
 */
function fenceOpening(line: string, prefix: LinePrefix, items: ListItems): OpenFence | null {
  const mark = line.charCodeAt(prefix.first);
  if (mark !== BACKTICK && mark !== TILDE) return null;
  let k = prefix.first;
  while (k < line.length && line.charCodeAt(k) === mark) k += 1;
  const length = k - prefix.first;
  if (length < 3) return null;
  // A backtick fence's info text holds no backtick (CommonMark).
  if (mark === BACKTICK && line.indexOf("`", k) !== -1) return null;
  const lo = prefix.base + prefix.indent;
  const minContent = Math.max(prefix.base, lo - 3);
  // The rightmost content column the container may have: the line's own
  // markers' when it has any, else the deepest list item the lines before
  // left open that reaches no further right than the opening, else the
  // line's own base (the top level, or its quotes). A closing may stand
  // three columns past it. An opening four or more columns right of it
  // may be indented code: then three past the opening, as any reading.
  const content = prefix.listed ? prefix.base : items.contentAtOrLeftOf(lo, prefix);
  const closeMax = lo - content > 3 ? lo + 3 : content + 3;
  return { mark, length, quotes: prefix.quotes, lo, minContent, closeMax };
}

/**
 * The content columns of the list items the lines read so far may have
 * left open, outermost first, at one depth of quotes: a list item's line
 * ends every item whose content starts at or right of its own; a line
 * after a blank line that starts left of an item's content ends that item
 * (a line with no blank line before it may continue a paragraph lazily,
 * so it ends nothing); a line at another depth of quotes ends them all.
 */
class ListItems {
  #quotes = 0;
  #contents: number[] = [];
  #afterBlank = false;

  /** Read one line outside a fence. */
  see(line: string, prefix: LinePrefix): void {
    if (blankLine(line)) {
      this.#afterBlank = true;
      return;
    }
    if (prefix.quotes !== this.#quotes) {
      this.#quotes = prefix.quotes;
      this.#contents = [];
    }
    if (prefix.listed) {
      this.#contents = this.#contents.filter((c) => c < prefix.base);
      this.#contents.push(prefix.base);
    } else if (this.#afterBlank) {
      const col = prefix.base + prefix.indent;
      this.#contents = this.#contents.filter((c) => c <= col);
    }
    this.#afterBlank = false;
  }

  /** The deepest open item's content column at or left of `col`, else the line's own base. */
  contentAtOrLeftOf(col: number, prefix: LinePrefix): number {
    if (prefix.quotes === this.#quotes) {
      for (let n = this.#contents.length - 1; n >= 0; n -= 1) {
        const c = this.#contents[n]!;
        if (c <= col && c >= prefix.base) return c;
      }
    }
    return prefix.base;
  }
}

/** What a line inside an open fence does to it: content, its closing, or the fence's end before it. */
type FenceStep = "content" | "close" | "end";

/**
 * What `line` does to the open `fence`, read as its most likely structure
 * (the question-mark rule's reading; the prose preparer reads no further
 * than certainty, `layoutLines`):
 *
 *   - inside an open fence no container marker is read but the fence's
 *     own quotes: a line with fewer of them ends the quote, and the fence
 *     with it, before that line;
 *   - every column is measured on the raw line, markers and white space
 *     counted, never reset by a marker;
 *   - a line left of every possible content column of the container ends
 *     the container, and the fence with it, before that line;
 *   - a run of the same mark, at least as long, alone on its line, closes
 *     the fence from the container's least content column to
 *     `closeMax` (three columns past the content column the lines before
 *     established, `fenceOpening`); further right it is content.
 */
function fenceStep(line: string, fence: OpenFence): FenceStep {
  let k = 0;
  let col = 0;
  for (let n = 0; n < fence.quotes; n += 1) {
    while (k < line.length && isBlank(line.charCodeAt(k))) col = advance(col, line.charCodeAt(k++));
    if (k >= line.length) return "content";
    if (line.charCodeAt(k) !== QUOTE) return "end";
    k += 1;
    col += 1;
    if (k < line.length && isBlank(line.charCodeAt(k))) col = advance(col, line.charCodeAt(k++));
  }
  while (k < line.length && isBlank(line.charCodeAt(k))) col = advance(col, line.charCodeAt(k++));
  if (k >= line.length) return "content";
  if (col < fence.minContent) return "end";
  if (line.charCodeAt(k) !== fence.mark) return "content";
  let end = k;
  while (end < line.length && line.charCodeAt(end) === fence.mark) end += 1;
  if (end - k < fence.length) return "content";
  while (end < line.length && isBlank(line.charCodeAt(end))) end += 1;
  if (end !== line.length) return "content";
  return col <= fence.closeMax ? "close" : "content";
}

/**
 * Which lines of `lines` are fenced code, fence lines included: the fence
 * reading of the question-mark rule, in one pass. A fence opens after the
 * markers of the list items and quotes that hold it, at any indentation
 * (an opening indented four columns or more may be indented code; code
 * either way); a backtick fence's info text holds no backtick. It closes
 * or ends as `fenceStep` reads it, and a fence that never closes runs to
 * the end. What a decision model may read is decided apart, by the
 * stricter grammar of `prepareAskProse`.
 */
export function fencedLineMask(lines: ReadonlyArray<string>): boolean[] {
  const mask = Array.from({ length: lines.length }, () => false);
  const items = new ListItems();
  let fence: OpenFence | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (fence !== null) {
      const step = fenceStep(line, fence);
      if (step !== "end") {
        mask[i] = true;
        if (step === "close") fence = null;
        continue;
      }
      // The container ended before this line: it is read again outside.
      fence = null;
    }
    const prefix = linePrefix(line);
    fence = fenceOpening(line, prefix, items);
    items.see(line, prefix);
    if (fence !== null) mask[i] = true;
  }
  return mask;
}

/** Whether `line` holds nothing but white space. */
function blankLine(line: string): boolean {
  for (let k = 0; k < line.length; k += 1) {
    const code = line.charCodeAt(k);
    if (!isBlank(code) && code !== 0x0d) return false;
  }
  return true;
}

/** Why a text sends nothing to a model. */
export type AskProseRefusal =
  | "too_long"
  | "unclosed_fence"
  | "nested_fence"
  | "fence_in_container"
  | "indented_fence"
  | "fence_info"
  | "left_of_fence"
  | "private_marker"
  | "backtick_in_private"
  | "unmatched_backtick"
  | "escaped_backtick"
  | "label_in_code"
  | "html"
  | "unscanned"
  | "empty";

/** What `prepareAskProse` answers: prose it vouches for, or nothing to send and why. */
export type PreparedAskProse =
  | { readonly kind: "prose"; readonly text: string }
  | { readonly kind: "nothing"; readonly reason: AskProseRefusal };

/** The lines of `text`, split at `\r\n`, `\r` or `\n`, each with its offset in `text`, in one pass. */
function linesOf(text: string): Array<{ readonly text: string; readonly start: number }> {
  const out: Array<{ readonly text: string; readonly start: number }> = [];
  let start = 0;
  for (let k = 0; k < text.length; k += 1) {
    const code = text.charCodeAt(k);
    if (code === 0x0a || code === 0x0d) {
      out.push({ text: text.slice(start, k), start });
      if (code === 0x0d && text.charCodeAt(k + 1) === 0x0a) k += 1;
      start = k + 1;
    }
  }
  out.push({ text: text.slice(start), start });
  return out;
}

/** The length of the run of backticks or tildes at `at`, 0 when it is shorter than three. */
function fenceRun(line: string, at: number): number {
  const mark = line.charCodeAt(at);
  if (mark !== BACKTICK && mark !== TILDE) return 0;
  let k = at;
  while (k < line.length && line.charCodeAt(k) === mark) k += 1;
  return k - at >= 3 ? k - at : 0;
}

/** Whether `line` holds a tab before `end`. */
function tabBefore(line: string, end: number): boolean {
  for (let k = 0; k < end; k += 1) if (line.charCodeAt(k) === TAB) return true;
  return false;
}

/** What a line is, in the grammar: blank, a fence line, fenced code, dropped, or prose. */
type LineKind = "blank" | "fence" | "code" | "dropped" | "prose";

/** A line outside fences that is neither blank nor a fence line: dropped or prose (grammar rule 3). */
function outsideKind(prefix: LinePrefix): "dropped" | "prose" {
  return prefix.lead >= 4 || prefix.quoted || prefix.indent >= 4 ? "dropped" : "prose";
}

/**
 * The kind of every line of `lines` by grammar rules 1 to 3, or the
 * refusal of the first line the grammar cannot vouch for.
 */
function layoutLines(lines: ReadonlyArray<string>): LineKind[] | AskProseRefusal {
  const kinds: LineKind[] = [];
  let open: { readonly mark: number; readonly length: number; readonly col: number } | null = null;
  // Whether the lines since the last blank line or fence stand in a quote
  // or may continue one lazily: a line with no marker right after a quoted
  // line may be the quote's own text (CommonMark's lazy continuation), and
  // only a blank line or a fence settles that it is not.
  let inQuote = false;
  for (const line of lines) {
    const blank = blankLine(line);
    const prefix = linePrefix(line);
    const run = blank ? 0 : fenceRun(line, prefix.first);
    if (open !== null) {
      if (blank) {
        kinds.push("code");
        continue;
      }
      if (prefix.lead < open.col) return "left_of_fence";
      if (run === 0) {
        kinds.push("code");
        continue;
      }
      const closes =
        line.charCodeAt(prefix.first) === open.mark &&
        run >= open.length &&
        prefix.quotes === 0 &&
        !prefix.listed &&
        prefix.lead === open.col &&
        !tabBefore(line, prefix.first) &&
        blankLine(line.slice(prefix.first + run));
      if (!closes) return "nested_fence";
      kinds.push("fence");
      open = null;
      continue;
    }
    if (blank) {
      inQuote = false;
      kinds.push("blank");
      continue;
    }
    if (run === 0) {
      if (prefix.quoted) inQuote = true;
      kinds.push(inQuote ? "dropped" : outsideKind(prefix));
      continue;
    }
    inQuote = false;
    if (prefix.quotes > 0 || prefix.listed) return "fence_in_container";
    if (prefix.lead > 3 || tabBefore(line, prefix.first)) return "indented_fence";
    const mark = line.charCodeAt(prefix.first);
    if (mark === BACKTICK && line.indexOf("`", prefix.first + run) !== -1) return "fence_info";
    open = { mark, length: run, col: prefix.lead };
    kinds.push("fence");
  }
  return open === null ? kinds : "unclosed_fence";
}

/** The private regions' tags, as the product's redactor reads them. */
const PRIVATE_OPEN_RE = new RegExp(PRIVATE_OPEN_TAG_RE.source, "gi");
const PRIVATE_CLOSE_RE = new RegExp(PRIVATE_CLOSE_TAG_RE.source, "gi");

/** A private region of the text, `[start, end)`, its tags included. */
interface Span {
  readonly start: number;
  readonly end: number;
}

/**
 * The private regions of `text`, when their tags alternate open and close,
 * every open tag whole (grammar rule 4); else null. Linear: each tag is
 * found once.
 */
function privateSpans(text: string): Span[] | null {
  const tags: Array<{ readonly at: number; readonly end: number; readonly open: boolean }> = [];
  for (const m of text.matchAll(PRIVATE_OPEN_RE)) {
    // A tag cut short by a `<` or the text's end opens a region the
    // redactor runs on, but it is no whole tag.
    if (!m[0].endsWith(">")) return null;
    tags.push({ at: m.index, end: m.index + m[0].length, open: true });
  }
  for (const m of text.matchAll(PRIVATE_CLOSE_RE))
    tags.push({ at: m.index, end: m.index + m[0].length, open: false });
  tags.sort((x, y) => x.at - y.at);
  const spans: Span[] = [];
  for (let k = 0; k < tags.length; k += 2) {
    const opening = tags[k]!;
    const closing = tags[k + 1];
    if (!opening.open || closing === undefined || closing.open) return null;
    spans.push({ start: opening.at, end: closing.end });
  }
  return spans;
}

/**
 * Each line's text with its private parts removed: `separated` puts one
 * space where a part was (so the runs on either side never join), else
 * nothing (what the line reads as, for grammar rule 4).
 */
function residue(
  line: { readonly text: string; readonly start: number },
  spans: ReadonlyArray<Span>,
  from: number,
  separated: boolean,
): string {
  const end = line.start + line.text.length;
  const parts: string[] = [];
  let cursor = line.start;
  for (let s = from; s < spans.length && spans[s]!.start < end; s += 1) {
    const span = spans[s]!;
    if (span.end <= line.start) continue;
    if (span.start > cursor)
      parts.push(line.text.slice(cursor - line.start, span.start - line.start));
    if (separated) parts.push(" ");
    cursor = Math.max(cursor, Math.min(span.end, end));
  }
  if (cursor < end) parts.push(line.text.slice(cursor - line.start));
  return parts.join("");
}

/**
 * `paragraph` with its inline code removed, by whole backtick runs: a run
 * opens a span that the next run of exactly its length closes, and a span
 * that is one item token alone stays as its text; a refusal when a run
 * has no equal closing run or a backslash stands before a run (grammar
 * rule 5), or when a span ends with a label, whose value is the prose
 * after the span.
 * Linear: each run's next run of the same length is found in one backward
 * pass.
 */
function withoutInlineCode(
  paragraph: string,
): { readonly text: string } | { readonly refusal: AskProseRefusal } {
  const runs: Array<{ readonly start: number; readonly end: number }> = [];
  for (let k = 0; k < paragraph.length;) {
    if (paragraph.charCodeAt(k) !== BACKTICK) {
      k += 1;
      continue;
    }
    if (k > 0 && paragraph.charCodeAt(k - 1) === BACKSLASH) return { refusal: "escaped_backtick" };
    const start = k;
    while (k < paragraph.length && paragraph.charCodeAt(k) === BACKTICK) k += 1;
    runs.push({ start, end: k });
  }
  if (runs.length === 0) return { text: paragraph };
  const nextSame: number[] = Array.from({ length: runs.length }, () => -1);
  const lastOfLength = new Map<number, number>();
  for (let r = runs.length - 1; r >= 0; r -= 1) {
    const length = runs[r]!.end - runs[r]!.start;
    nextSame[r] = lastOfLength.get(length) ?? -1;
    lastOfLength.set(length, r);
  }
  // Pieces collected and joined once: nothing built so far is read again.
  const out: string[] = [];
  let cursor = 0;
  for (let r = 0; r < runs.length;) {
    const open = runs[r]!;
    const close = nextSame[r]!;
    if (close === -1) return { refusal: "unmatched_backtick" };
    out.push(paragraph.slice(cursor, open.start));
    const body = paragraph.slice(open.end, runs[close]!.start).trim();
    // A span that ends with a label names the text after it as its value,
    // and so does a credential word in a span with a sign right after it
    // (`` `password` = … ``): removed, the label would be gone and the
    // value sent as prose.
    if (labelInCode(body, paragraph, runs[close]!.end)) return { refusal: "label_in_code" };
    out.push(body.length <= TOKEN_SPAN_MAX && INLINE_TOKEN_RE.test(body) ? ` ${body} ` : " ");
    cursor = runs[close]!.end;
    r = close + 1;
  }
  out.push(paragraph.slice(cursor));
  return { text: out.join("") };
}

/**
 * A sign of a label after any white space, line breaks included, read from
 * where it is set ({@link RegExp.lastIndex}). The white space after one
 * span ends at the next character that is none, before the next span's
 * backtick at the latest, so the readings of a paragraph's spans never
 * overlap and cost one pass over it.
 */
const SIGN_AHEAD_RE = /\s*(=>|[:=])/uy;

/**
 * Whether an inline code span with `body`, its closing run ending at `after`
 * of `paragraph`, holds a label whose value is the prose after it: the body
 * ends with a label, or a sign follows the span, after any white space of
 * its paragraph, and the body read with that sign does.
 */
function labelInCode(body: string, paragraph: string, after: number): boolean {
  if (endsWithLabel(body, EGRESS_REDACTION_OPTIONS)) return true;
  SIGN_AHEAD_RE.lastIndex = after;
  const sign = SIGN_AHEAD_RE.exec(paragraph);
  return sign !== null && endsWithLabel(`${body}${sign[1]}`, EGRESS_REDACTION_OPTIONS);
}

/** Whether a `<` at `at` of `text` opens a tag, a comment or a declaration (grammar rule 5). */
function opensMarkup(text: string, at: number): boolean {
  const next = text.charCodeAt(at + 1);
  return (
    next === 0x2f || // /
    next === 0x21 || // !
    next === 0x3f || // ?
    (next >= 0x41 && next <= 0x5a) ||
    (next >= 0x61 && next <= 0x7a)
  );
}

/**
 * The paragraphs of `text` a model may read, inline code and private
 * regions removed, each its lines joined by a line break; or the refusal
 * of the first thing the grammar cannot vouch for.
 */
function vouchedParagraphs(text: string): string[] | AskProseRefusal {
  const lines = linesOf(text);
  const kinds = layoutLines(lines.map((line) => line.text));
  if (typeof kinds === "string") return kinds;
  const spans = privateSpans(text);
  if (spans === null) return "private_marker";
  // The lines a private region's tags stand on, and no backtick inside one.
  const tagged = new Set<number>();
  let at = 0;
  // The next backtick at or after each region's start, found once and kept
  // while the regions pass it: each search starts where the last ended.
  let tick = -1;
  for (const span of spans) {
    if (tick !== -2 && tick < span.start) tick = text.indexOf("`", span.start);
    if (tick === -1) tick = -2;
    if (tick >= 0 && tick < span.end) return "backtick_in_private";
    while (lines[at + 1] !== undefined && lines[at + 1]!.start <= span.start) at += 1;
    tagged.add(at);
    let last = at;
    while (lines[last + 1] !== undefined && lines[last + 1]!.start < span.end) last += 1;
    tagged.add(last);
  }
  // The first region that may touch each line, found by one sweep.
  const firstSpan: number[] = [];
  let s = 0;
  for (const line of lines) {
    while (s < spans.length && spans[s]!.end <= line.start) s += 1;
    firstSpan.push(s);
  }
  for (const i of tagged) {
    const kind = kinds[i];
    if (kind !== "prose" && kind !== "dropped") return "private_marker";
    // A removal never makes a fence line: the line keeps the kind it was read as.
    const bare = residue(lines[i]!, spans, firstSpan[i]!, false);
    if (!blankLine(bare) && fenceRun(bare, linePrefix(bare).first) > 0) return "private_marker";
  }
  const out: string[] = [];
  let paragraph: string[] = [];
  const flush = (): AskProseRefusal | null => {
    if (paragraph.length === 0) return null;
    // An inline code span may run over the paragraph's lines: they are
    // read together, and made one line only after the span is removed.
    const code = withoutInlineCode(paragraph.join("\n"));
    paragraph = [];
    if ("refusal" in code) return code.refusal;
    for (let k = code.text.indexOf("<"); k !== -1; k = code.text.indexOf("<", k + 1))
      if (opensMarkup(code.text, k)) return "html";
    out.push(code.text);
    return null;
  };
  // A prose line that ends with a label: the lines after it, up to a blank
  // line, are its value, whatever they are read as, and none is sent. A
  // label the redactor reads on past a blank line (`password=`, `Bearer`)
  // with no line after it before one names the next paragraph instead. The
  // label keeps the placeholder as its value, so no later reading takes the
  // next paragraph (joined after a line break) for the value it lost.
  let valueRuns = false;
  let pastBlank = false;
  let taken = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (valueRuns) {
      if (!blankLine(lines[i]!.text)) {
        taken = true;
        continue;
      }
      if (pastBlank && !taken) continue;
      valueRuns = false;
    }
    if (kinds[i] !== "prose") {
      const refused = flush();
      if (refused !== null) return refused;
      continue;
    }
    const line = residue(lines[i]!, spans, firstSpan[i]!, true);
    valueRuns = endsWithLabel(line, EGRESS_REDACTION_OPTIONS);
    pastBlank = valueRuns && labelReadsPastBlankLine(line, EGRESS_REDACTION_OPTIONS);
    taken = false;
    paragraph.push(valueRuns ? `${line.trimEnd()} ${REDACTION_PLACEHOLDER}` : line);
  }
  const refused = flush();
  return refused ?? out;
}

/** Whether `code` is white space a line is made one line over. */
const isWhite = (code: number): boolean =>
  code === SPACE ||
  code === TAB ||
  code === 0x0a ||
  code === 0x0b ||
  code === 0x0c ||
  code === 0x0d;

/**
 * `text` with every run of white space made one space, and no end white
 * space, in one pass: the runs of other characters are collected as
 * slices and joined once.
 */
function oneLine(text: string): string {
  const words: string[] = [];
  let k = 0;
  while (k < text.length) {
    while (k < text.length && isWhite(text.charCodeAt(k))) k += 1;
    const start = k;
    while (k < text.length && !isWhite(text.charCodeAt(k))) k += 1;
    if (k > start) words.push(text.slice(start, k));
  }
  return words.join(" ");
}

/**
 * `text` as the first run of the redactor reads it: form feeds, vertical
 * tabs and carriage returns made spaces, every line's end white space
 * dropped, and blank lines in a row made one. One pass over the lines.
 */
function laidOut(text: string): string {
  const out: string[] = [];
  let blank = false;
  for (const raw of text.replace(/[\v\f\r]/gu, " ").split("\n")) {
    const line = raw.trimEnd();
    if (line === "") {
      if (blank) continue;
      blank = true;
    } else blank = false;
    out.push(line);
  }
  return out.join("\n");
}

/** The count of spaces and tabs a line opens with. */
function indentOf(line: string): number {
  let k = 0;
  while (k < line.length && (line.charCodeAt(k) === SPACE || line.charCodeAt(k) === TAB)) k += 1;
  return k;
}

/** Whether a line ends with a hidden value: the placeholder, in quotes or bare. */
function endsHidden(line: string): boolean {
  const end = line.endsWith('"') || line.endsWith("'") ? line.slice(0, -1) : line;
  return end.endsWith(REDACTION_PLACEHOLDER);
}

/**
 * `text` (the first run's result) without the lines that continue a hidden
 * value: after a line that ends with the placeholder, every following line
 * indented deeper than it, up to a blank line. The redactor reads a value
 * on its label's line to the end of that line; a line indented under it is
 * more of the value to a reader who joins the lines (a plain value folded
 * over lines, a list item's text wrapped under it), and joined to the
 * placeholder it would stand as the value's visible rest. Dropped, never
 * sent. One pass over the lines.
 */
function withoutContinuations(text: string): string {
  const out: string[] = [];
  let under = -1;
  for (const line of text.split("\n")) {
    if (under >= 0 && line !== "" && indentOf(line) > under) continue;
    out.push(line);
    under = line !== "" && endsHidden(line) ? indentOf(line) : -1;
  }
  return out.join("\n");
}

/** The paragraphs of `text`: its runs of lines that are not blank. */
function paragraphsOf(text: string): string[] {
  const out: string[] = [];
  let paragraph: string[] = [];
  for (const line of linesOf(text)) {
    if (blankLine(line.text)) {
      if (paragraph.length > 0) out.push(paragraph.join("\n"));
      paragraph = [];
    } else paragraph.push(line.text);
  }
  if (paragraph.length > 0) out.push(paragraph.join("\n"));
  return out;
}

/**
 * The prose of `text` a model may read, whole, every sanitising step done
 * before any cut (invariant 6), or nothing to send and why: the grammar
 * of the module docblock first, on the original lines; then inline code
 * and private regions removed from every paragraph. The redactor runs
 * twice. First over the paragraphs as they stand, their line breaks,
 * indentation and the blank lines between them kept, so a value is read
 * to the end of its own line and a block of indented value lines is read
 * whole, blank lines inside it included; a quoted value that never closes
 * keeps an unfinished placeholder, and the lines indented under a hidden
 * value are dropped, so joined to it neither stands as the rest of the
 * value. Then each paragraph is made one line, as it is sent, and the redactor runs again over the whole text in
 * exactly the form that leaves the machine, so no step after it can join
 * a label and a value it read apart (a model reads a label and a value
 * parted by a line break as one line); a value the first run hid stays
 * hidden and ends where it ended. A cut afterwards may only shorten text
 * that is already sanitised. Nothing to send also when nothing remains,
 * the text is too long to read or the redactor could not scan it whole.
 * Pure, never throws.
 */
export function prepareAskProse(text: string): PreparedAskProse {
  try {
    if (text.length > ASK_TEXT_MAX_CHARS) return { kind: "nothing", reason: "too_long" };
    const vouched = vouchedParagraphs(text);
    if (!Array.isArray(vouched)) return { kind: "nothing", reason: vouched };
    // The truncation flag of each scan, not a marker searched for in the
    // result: the text itself may name the marker.
    // White space a line is made one line over is a space here too, no
    // line ends in white space, and blank lines in a row are one (they
    // mean no more), so a label whose value stands after a line break is
    // read with no value on its line, never with a blank one hidden: its
    // value is then read by the second run, on one line.
    // A placeholder the answer itself holds is read as the word it is, not
    // as a value this run hid: it stands in for a word the answer does not
    // hold, and is put back once the hidden values are known.
    const joined = vouched.join("\n\n");
    // Stars around the word, as around the placeholder, so a label glued
    // after it is still glued after a character that ends a word.
    const held = `*${wordAbsentFrom(joined, "q7held")}*`;
    const laid = scanRawOutput(
      laidOut(joined.replaceAll(REDACTION_PLACEHOLDER, held)),
      EGRESS_REDACTION_OPTIONS,
    );
    if (laid.truncated) return { kind: "nothing", reason: "unscanned" };
    // Every run of white space one space: the form that is sent.
    const lines = paragraphsOf(
      withoutContinuations(laid.text).replaceAll(held, REDACTION_PLACEHOLDER),
    )
      .map(oneLine)
      .filter((line) => line !== "");
    if (lines.length === 0) return { kind: "nothing", reason: "empty" };
    const scanned = scanRawOutput(lines.join("\n"), EGRESS_REDACTION_OPTIONS);
    if (scanned.truncated) return { kind: "nothing", reason: "unscanned" };
    return scanned.text === ""
      ? { kind: "nothing", reason: "empty" }
      : { kind: "prose", text: scanned.text };
  } catch {
    return { kind: "nothing", reason: "unscanned" };
  }
}

/** The prose of `text` a model may read, whole; "" for nothing to send. */
function preparedProse(text: string): string {
  const prepared = prepareAskProse(text);
  return prepared.kind === "prose" ? prepared.text : "";
}

/**
 * The closing part of the prose a model may read of a last answer (as
 * `closingProse`) and its last line whole, before any cut (what the
 * end-of-turn check tests for an item's token, so a cut never hides a
 * token the line names), from one preparation. Pure, never throws.
 */
export function closingParts(
  message: string,
  maxChars: number,
): { readonly closing: string; readonly lastLine: string } {
  const prose = preparedProse(message);
  const points = [...prose];
  return {
    closing: points.length <= maxChars ? prose : points.slice(-maxChars).join(""),
    lastLine: prose.slice(prose.lastIndexOf("\n") + 1),
  };
}

/**
 * The prose a model may read of a last answer, only its closing part, cut
 * from the start so the last lines survive (an ask stands at the end of an
 * answer). Pure, never throws.
 */
export function closingProse(message: string, maxChars: number): string {
  return closingParts(message, maxChars).closing;
}

/**
 * The prose a model may read of the owner's last message, only its head,
 * cut at the end; null when nothing remains. Pure, never throws.
 */
export function openingProse(message: string | null, maxChars: number): string | null {
  if (message === null) return null;
  const points = [...preparedProse(message)];
  if (points.length === 0) return null;
  return points.length <= maxChars ? points.join("") : points.slice(0, maxChars).join("");
}
