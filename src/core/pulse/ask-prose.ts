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
 *      doubt; quoted lines and lines indented four columns are dropped; the rest is prose.
 *   4. Private markers alternate open and close outside fences, hold no backtick between them,
 *      and leave no fence-like run on their lines once their text is removed.
 *   5. In a paragraph every backtick run is closed by a later run of its length, no backslash
 *      stands before a backtick, and no `<` opens a tag, a comment or a declaration.
 *
 * Anything else is "nothing to send": no model is asked and the
 * question-mark rule alone decides, as on a machine with no model. For a
 * text in the grammar the prose is its paragraphs with private regions and
 * inline code removed (an item token alone in a span is kept, so the model
 * sees that a line names an item), then secret-shaped tokens redacted by
 * the product's redactor over the whole text, each line as it stands (a
 * label that ends a line joined with its value on the next), and only then
 * each paragraph made one line and the whole cut (invariant 6: a cut only
 * ever shortens text that is already sanitised).
 *
 * Every step is a linear scan of characters or lines: no regular
 * expression with a nested or an overlapping repetition handles the
 * message, so a crafted message costs time in proportion to its length,
 * and a message longer than {@link ASK_TEXT_MAX_CHARS} is not read at all.
 * Pure.
 */

import { EGRESS_REDACTION_OPTIONS } from "../egress/guard.ts";
import {
  PRIVATE_CLOSE_TAG_RE,
  PRIVATE_OPEN_TAG_RE,
  redactRawOutput,
  wasScanTruncated,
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
      if (j < line.length && isBlank(line.charCodeAt(j))) c = advance(c, line.charCodeAt(j++));
      i = j;
      col = c;
      base = c;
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
      if (j < line.length) c = advance(c, line.charCodeAt(j++));
      i = j;
      col = c;
      base = c;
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
}

/**
 * The fence a line opens, else null. The container's content column is
 * unknown for a line with no marker (it may continue a list item), and a
 * marker's width may hold up to four spaces, so every column from
 * `minContent` to `lo` is a possible content column: the fence's own
 * indentation is then `lo` less it, at most three.
 */
function fenceOpening(line: string, prefix: LinePrefix): OpenFence | null {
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
  return { mark, length, quotes: prefix.quotes, lo, minContent };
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
 *     the fence from the container's least content column to three
 *     columns past the opening run; further right it is content.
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
  return col <= fence.lo + 3 ? "close" : "content";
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
    fence = fenceOpening(line, linePrefix(line));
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
      kinds.push("blank");
      continue;
    }
    if (run === 0) {
      kinds.push(outsideKind(prefix));
      continue;
    }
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
 * rule 5).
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
    out.push(body.length <= TOKEN_SPAN_MAX && INLINE_TOKEN_RE.test(body) ? ` ${body} ` : " ");
    cursor = runs[close]!.end;
    r = close + 1;
  }
  out.push(paragraph.slice(cursor));
  return { text: out.join("") };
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
  for (const span of spans) {
    const tick = text.indexOf("`", span.start);
    if (tick !== -1 && tick < span.end) return "backtick_in_private";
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
    // Its lines stay lines until the redactor has read them: a label and
    // its value stand on one line, and a rule that reads to a line's end
    // must not run on into the next line's text.
    const code = withoutInlineCode(paragraph.join("\n"));
    paragraph = [];
    if ("refusal" in code) return code.refusal;
    for (let k = code.text.indexOf("<"); k !== -1; k = code.text.indexOf("<", k + 1))
      if (opensMarkup(code.text, k)) return "html";
    out.push(code.text);
    return null;
  };
  for (let i = 0; i < lines.length; i += 1) {
    if (kinds[i] !== "prose") {
      const refused = flush();
      if (refused !== null) return refused;
      continue;
    }
    paragraph.push(residue(lines[i]!, spans, firstSpan[i]!, true));
  }
  const refused = flush();
  return refused ?? out;
}

/** Whether `code` is white space a line is made one line over. */
const isWhite = (code: number): boolean =>
  code === SPACE || code === TAB || code === 0x0a || code === 0x0d || code === 0x0c;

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
 * `paragraph`'s lines, a line that ends in a separator (`:` or `=`, a label
 * waiting for its value) joined with the next one, so the redactor reads a
 * label and its value on one line. No other lines are joined: a line the
 * redactor reads to its end must not run on into unrelated text. Linear.
 */
function labelLines(paragraph: string): string {
  const lines = paragraph.split("\n");
  // The last character other than white space emitted so far, kept as
  // lines are appended: each line is read once, from its own end, and
  // nothing emitted is read again (a line of white space alone keeps it).
  let last = lastOther(lines[0]!, -1);
  const out: string[] = [lines[0]!];
  for (let k = 1; k < lines.length; k += 1) {
    out.push(last === 0x3a || last === 0x3d ? " " : "\n", lines[k]!);
    last = lastOther(lines[k]!, last);
  }
  return out.join("");
}

/**
 * `text` with every run of spaces and tabs inside a line made one space,
 * each line's leading white space kept (at most three columns: a line
 * indented more is not prose), in one pass. The redactor's rule for a
 * `key: value` line takes time that grows with the square of a run of
 * white space after the colon; the redaction itself reads no run's
 * length, so the runs are made one space before it reads the text.
 */
function squeezeRuns(text: string): string {
  const out: string[] = [];
  let k = 0;
  let lineStart = true;
  while (k < text.length) {
    const code = text.charCodeAt(k);
    if (code === 0x0a) {
      out.push("\n");
      lineStart = true;
      k += 1;
      continue;
    }
    if (isBlank(code)) {
      const start = k;
      while (k < text.length && isBlank(text.charCodeAt(k))) k += 1;
      out.push(lineStart ? text.slice(start, k) : " ");
      continue;
    }
    const start = k;
    while (k < text.length && text.charCodeAt(k) !== 0x0a && !isBlank(text.charCodeAt(k))) k += 1;
    out.push(text.slice(start, k));
    lineStart = false;
  }
  return out.join("");
}

/** The last character of `line` that is not white space, else `fallback`. */
function lastOther(line: string, fallback: number): number {
  for (let k = line.length - 1; k >= 0; k -= 1) {
    const code = line.charCodeAt(k);
    if (!isBlank(code)) return code;
  }
  return fallback;
}

/**
 * The prose of `text` a model may read, whole, every sanitising step done
 * before any cut (invariant 6), or nothing to send and why: the grammar
 * of the module docblock first, on the original lines; then inline code
 * and private regions removed from every paragraph, a label that ends a
 * line joined with its value on the next, the redactor run once over the
 * whole text, each line as it stands; only then is each paragraph made
 * one line. A cut afterwards may only shorten text that is already
 * sanitised. Nothing to send also when nothing remains, the text is too
 * long to read or the redactor could not scan it whole. Pure, never
 * throws.
 */
export function prepareAskProse(text: string): PreparedAskProse {
  try {
    if (text.length > ASK_TEXT_MAX_CHARS) return { kind: "nothing", reason: "too_long" };
    const vouched = vouchedParagraphs(text);
    if (!Array.isArray(vouched)) return { kind: "nothing", reason: vouched };
    if (vouched.length === 0) return { kind: "nothing", reason: "empty" };
    const redacted = redactRawOutput(
      squeezeRuns(vouched.map(labelLines).join("\n\n")),
      EGRESS_REDACTION_OPTIONS,
    );
    if (wasScanTruncated(redacted)) return { kind: "nothing", reason: "unscanned" };
    const prose = redacted
      .split("\n\n")
      .map(oneLine)
      .filter((line) => line !== "")
      .join("\n");
    return prose === "" ? { kind: "nothing", reason: "empty" } : { kind: "prose", text: prose };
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
