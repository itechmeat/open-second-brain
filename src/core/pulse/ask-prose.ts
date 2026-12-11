/**
 * What of an agent's last answer, or of the owner's last message, a
 * decision model may read (the pulse ask rule; what leaves the machine),
 * and the one fence parser of the end-of-turn ask check.
 *
 * Every step is a linear scan of characters or lines: no regular
 * expression with a nested or an overlapping repetition handles the
 * message, so a crafted message costs time in proportion to its length,
 * and a message longer than {@link ASK_TEXT_MAX_CHARS} is not read at all
 * (nothing is sent for it). The order keeps a cut from ever splitting a
 * structure from what it hides:
 *
 *   1. every `<private>` region is removed from the whole text first, with
 *      the redactor's own parser (an unclosed one removes all after its
 *      opening tag);
 *   2. one pass over the lines marks fenced code (`fencedLineMask`), quoted
 *      lines and every line indented four columns or more (indented code,
 *      or code inside a list item; nested list text goes with it), and
 *      gathers the rest into paragraphs;
 *   3. inline code is removed by whole, equal-length backtick runs (an
 *      item token alone in a span is kept, so the model sees that a line
 *      names an item); a run with no equal closing run removes the rest of
 *      its paragraph;
 *   4. secret-shaped tokens are redacted by the product's redactor over
 *      the whole text, each line as it stands (a label that ends a line
 *      joined with its value on the next), and only then is each
 *      paragraph made one line;
 *   5. only then the cut (invariant 6: every sanitising step runs on the
 *      whole prepared text before any cut, and a cut only ever shortens
 *      text that is already sanitised).
 *
 * When the structure is in doubt, the text is code and stays out. Pure.
 */

import { EGRESS_REDACTION_OPTIONS } from "../egress/guard.ts";
import {
  PRIVATE_REGION_PLACEHOLDER,
  redactRawOutput,
  stripPrivateRegions,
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

/** An open fence: its mark and length, its container's quotes, and the columns its readings allow. */
interface OpenFence {
  readonly mark: number;
  readonly length: number;
  /** How many quote markers hold the fence: every line inside it carries exactly these. */
  readonly quotes: number;
  /** The opening run's column: no reading lets a closing stand left of it. */
  readonly lo: number;
  /** The last column every reading lets a closing stand in. */
  readonly hi: number;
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
  return { mark, length, quotes: prefix.quotes, lo, hi: minContent + 3, minContent };
}

/** What a line inside an open fence does to it. */
type FenceStep = "content" | "close" | "doubt";

/**
 * What `line` does to the open `fence`, by the invariants of the scanner:
 *
 *   - inside an open fence no container marker is read but the fence's
 *     own quotes: the line must open with exactly the opening's quote
 *     markers (fewer, and the quote, with the fence, may have ended:
 *     doubt), and everything after them is taken raw, a further `>` or a
 *     list marker being code like any other text;
 *   - every column is measured on the raw line, markers and white space
 *     counted, never reset by a marker;
 *   - a line closes the fence only in the context it was opened in: a run
 *     of the same mark, at least as long, alone on its line, at a column
 *     every reading of the container allows (`lo` to `hi`);
 *   - where only some reading closes it (up to `lo` plus three), or the
 *     line stands left of every possible content column (the container,
 *     with the fence, may have ended and a new fence opened), the
 *     structure is in doubt.
 */
function fenceStep(line: string, fence: OpenFence): FenceStep {
  let k = 0;
  let col = 0;
  for (let n = 0; n < fence.quotes; n += 1) {
    while (k < line.length && isBlank(line.charCodeAt(k))) col = advance(col, line.charCodeAt(k++));
    if (k >= line.length || line.charCodeAt(k) !== QUOTE) return "doubt";
    k += 1;
    col += 1;
    if (k < line.length && isBlank(line.charCodeAt(k))) col = advance(col, line.charCodeAt(k++));
  }
  while (k < line.length && isBlank(line.charCodeAt(k))) col = advance(col, line.charCodeAt(k++));
  if (k >= line.length) return "content";
  if (col < fence.minContent) return "doubt";
  if (line.charCodeAt(k) !== fence.mark) return "content";
  let end = k;
  while (end < line.length && line.charCodeAt(end) === fence.mark) end += 1;
  if (end - k < fence.length) return "content";
  while (end < line.length && isBlank(line.charCodeAt(end))) end += 1;
  if (end !== line.length) return "content";
  if (col >= fence.lo && col <= fence.hi) return "close";
  return col <= fence.lo + 3 ? "doubt" : "content";
}

/**
 * Which lines of `lines` are fenced code, fence lines included: the one
 * fence parser of the ask check, for the question-mark rule and for what a
 * decision model may read, in one pass. A fence opens after the markers of
 * the list items and quotes that hold it, at any indentation (an opening
 * indented four columns or more may be indented code; code either way); a
 * backtick fence's info text holds no backtick. It closes only where every
 * reading of its container closes it (`fenceStep`); where the readings
 * disagree the structure is in doubt, and every line from there to the end
 * is code. A fence that never closes runs to the end.
 */
export function fencedLineMask(lines: ReadonlyArray<string>): boolean[] {
  const mask = Array.from({ length: lines.length }, () => false);
  let fence: OpenFence | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (fence !== null) {
      mask[i] = true;
      const step = fenceStep(line, fence);
      if (step === "close") fence = null;
      else if (step === "doubt") {
        mask.fill(true, i);
        break;
      }
      continue;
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

/** The lines of `text`, split at `\r\n`, `\r` or `\n`, in one pass. */
function linesOf(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let k = 0; k < text.length; k += 1) {
    const code = text.charCodeAt(k);
    if (code === 0x0a || code === 0x0d) {
      out.push(text.slice(start, k));
      if (code === 0x0d && text.charCodeAt(k + 1) === 0x0a) k += 1;
      start = k + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

/**
 * The paragraphs of `text` a model may read, before inline code: private
 * regions removed, then fenced code, quoted lines and lines indented four
 * columns or more. Each paragraph is its lines joined by one space.
 */
function paragraphs(text: string): string[] {
  const open = stripPrivateRegions(text).replaceAll(PRIVATE_REGION_PLACEHOLDER, " ");
  const lines = linesOf(open);
  const fenced = fencedLineMask(lines);
  const out: string[] = [];
  let paragraph: string[] = [];
  const flush = (): void => {
    // Its lines stay lines until the redactor has read them: a label and
    // its value stand on one line, and a rule that reads to a line's end
    // must not run on into the next line's text.
    if (paragraph.length > 0) out.push(paragraph.join("\n"));
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (fenced[i] === true || blankLine(line)) {
      flush();
      continue;
    }
    // Measured on the raw line first: a marker never resets it.
    const prefix = linePrefix(line);
    if (prefix.lead >= 4 || prefix.quoted || prefix.indent >= 4) {
      flush();
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return out;
}

/**
 * `paragraph` with its inline code removed, by whole backtick runs: a run
 * opens a span that the next run of exactly its length closes, and a span
 * that is one item token alone stays as its text. A run with no equal
 * closing run removes the rest of the paragraph. Linear: each run's next
 * run of the same length is found in one backward pass.
 */
function withoutInlineCode(paragraph: string): string {
  const runs: Array<{ readonly start: number; readonly end: number }> = [];
  for (let k = 0; k < paragraph.length;) {
    if (paragraph.charCodeAt(k) !== BACKTICK) {
      k += 1;
      continue;
    }
    const start = k;
    while (k < paragraph.length && paragraph.charCodeAt(k) === BACKTICK) k += 1;
    runs.push({ start, end: k });
  }
  if (runs.length === 0) return paragraph;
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
    out.push(paragraph.slice(cursor, open.start));
    if (close === -1) return out.join("");
    const body = paragraph.slice(open.end, runs[close]!.start).trim();
    out.push(body.length <= TOKEN_SPAN_MAX && INLINE_TOKEN_RE.test(body) ? ` ${body} ` : " ");
    cursor = runs[close]!.end;
    r = close + 1;
  }
  out.push(paragraph.slice(cursor));
  return out.join("");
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
 * before any cut (invariant 6): inline code removed from every paragraph,
 * a label that ends a line joined with its value on the next, then the
 * redactor run once over the whole text, each line as it stands; only
 * then is each paragraph made one line. A cut afterwards may only shorten
 * text that is already sanitised. "" when nothing remains, the text is too
 * long to read or the redactor could not scan it whole.
 */
function preparedProse(text: string): string {
  if (text.length > ASK_TEXT_MAX_CHARS) return "";
  const structured = paragraphs(text).map((paragraph) => labelLines(withoutInlineCode(paragraph)));
  if (structured.length === 0) return "";
  const redacted = redactRawOutput(squeezeRuns(structured.join("\n\n")), EGRESS_REDACTION_OPTIONS);
  if (wasScanTruncated(redacted)) return "";
  return redacted
    .split("\n\n")
    .map(oneLine)
    .filter((line) => line !== "")
    .join("\n");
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
