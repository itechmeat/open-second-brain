/**
 * The pulse page's renderer of record text (design D8; spec `pulse-page`
 * "Agent text on the page is literal").
 *
 * `renderPulseText(value, kind)` writes one field a record holds (a
 * summary, a work line, the details, the project's name) as the Markdown
 * the page shows: ordinary words with their punctuation as written, no
 * backslash before them, and every fragment that could form a heading,
 * list, table, link, image, embed, HTML tag or block, comment, emphasis,
 * code or a character reference in Obsidian or in CommonMark as one code
 * span. The rule is the same for a record that never passed the write
 * check, so whatever arrived by sync, nothing of it renders, opens a
 * block or loads anything. The one frame the page draws from a record's
 * own lines is the blocks of details (change pulse-notices, design D6):
 * the list lines an author wrote become lists the page writes itself.
 *
 * The rule, as the design states it:
 *
 *  - **Normalise.** `\r\n` and every other line break of the board's one
 *    rule (`\r`, a vertical tab, a form feed, U+0085, U+2028, U+2029)
 *    become `\n`. A
 *    single-line field (`"single-line"`) collapses every run of white
 *    space to one space and is trimmed. Details (`"details"`) are read
 *    as blocks by `pulseDetailsBlocks` (`../pulse/details-blocks.ts`):
 *    paragraphs, ordered lists that keep their author's numbers and
 *    unordered lists, each line without the white space at its ends.
 *  - **Fragments.** On each line, the first match of F1 to F16 below,
 *    leftmost first and longest at a position, non-overlapping, is a
 *    fragment; the search goes on after it. Every backslash is one, so
 *    the page holds no backslash of a record outside a code span.
 *  - **Line start.** At the first character of a line (of the field, and
 *    of the text of a list item behind the marker the page writes; the
 *    page's own prefix stands before it) more expressions apply, for this
 *    position only, so no block opens and no table forms: a heading
 *    marker, a list, quote or table marker, a callout marker, an ordered
 *    item's number, a line of `=` or `-` alone, a run of `$` and a table
 *    delimiter row.
 *  - **Code span.** A fragment is one code span: a fence one backtick
 *    longer than the longest run of backticks inside it (at least one),
 *    with a space inside the fence on a side where the fragment starts or
 *    ends with a backtick (CommonMark keeps a space it does not strip on
 *    both sides, so the backticks stay content). Text between fragments
 *    is written as it is. Fragments that touch each other with no text
 *    between them share one span, since two fences written back to back
 *    would read as one longer run of backticks.
 *  - **Prefixes.** The renderer owns the start of every line it writes:
 *    a details line under `> `, and `>` alone between two blocks. An
 *    ordered item is its author's number, a full stop and its text
 *    (`> 3. text`), an unordered item a dash and its text (`> - text`),
 *    whatever marker the author wrote, and a further line of an item
 *    stands under the item's text. The marker is the page's own, so it is
 *    neither a code span nor behind a backslash; the item's text is
 *    written by the rule above. A single-line field is written behind the
 *    page's own prefix (the token of an item line, `- ` of a work line,
 *    `## Project: ` of a group), never at the start of a line.
 *
 * The page's fixed words (states, kinds, the title, the marks) never pass
 * through here. The task board's shared escape (`escapeBoardText`) stays
 * the rule of the board family's pages.
 */

import type { ViewPulseOperations } from "./ports.ts";

/** The kind of a record field: one line, or details of several lines. */
export type PulseTextKind = "single-line" | "details";

/** What a field takes from the pulse board: its line breaks and the blocks of its details. */
export type PulseTextOperations = Pick<
  ViewPulseOperations,
  "PULSE_LINE_BREAK_CHARS" | "pulseDetailsBlocks"
>;

/** The render of one field ({@link pulseTextRenderer}). */
export type PulseTextRenderer = (value: string, kind?: PulseTextKind) => string;

/**
 * The fragments of a line (design D8, F1 to F16), each anchored where it
 * is tried (`y`): code spans and fences, an HTML comment, raw HTML (a tag
 * closed or cut at the end, a processing instruction, a declaration, a
 * character data section) and an autolink, bare links, an Obsidian embed
 * and wikilink, a CommonMark link and image (inline, reference, collapsed
 * and shortcut forms, and a bracket no other bracket closes), an Obsidian
 * comment, an Obsidian tag, a block identifier, asterisks, underscores
 * outside a word, a highlight, strikethrough and subscript, math, every
 * backslash, a character reference.
 *
 * Every backslash is a fragment (F15), so no backslash of a record ever
 * stands outside a code span: none can escape the opening backtick of a
 * span the renderer writes, end a line as a hard break or vanish as an
 * escape. A backslash right before a fragment shares that fragment's span
 * (fragments that touch share one), and inside a span it is literal.
 */
const FRAGMENTS: ReadonlyArray<RegExp> = [
  /`+/y,
  /<!--(?:(?!-->)[\s\S])*(?:-->|$)/y,
  /<(?:\/?[A-Za-z]|![A-Za-z]|!\[CDATA\[|\?)[^<>]*>?|<[^\s<>]+>/y,
  /(?:https?|obsidian|mailto):\S+|www\.\S+/y,
  /!?\[\[[^\]]*\]\]/y,
  /!?\[(?:[^\]]*\](?:\([^)]*\)|\[[^\]]*\]?)?)?/y,
  /%%[\s\S]*?(?:%%|$)/y,
  /(?<![\w&])#[^\s#]*/y,
  /\^[A-Za-z0-9-]+/y,
  /\*+/y,
  /(?<![A-Za-z0-9])_+|_+(?![A-Za-z0-9])/y,
  /==+/y,
  /~~+|~[^~\s][^~]*~/y,
  /\$\$?[^$\s][^$]*\$/y,
  /\\+/y,
  /&(?:#[0-9]+|#[xX][0-9A-Fa-f]+|[A-Za-z][A-Za-z0-9]*);/y,
];

/**
 * The fragments that count at the first character of a line only (design
 * D8 line start, and the link reference definition of F6, which CommonMark
 * reads at a line start only): a heading marker with the space that
 * follows it, a list, quote or table marker, a callout marker, an ordered
 * item's number, a line of `=` or `-` alone, a run of `$` (Obsidian's
 * display math), a table delimiter row (a line of pipes, colons, hyphens
 * and spaces with a hyphen in it, whole), and a definition `[label]:` with
 * its destination and title. The marker sits inside a code span, so no
 * block opens and no table forms; its characters remain visible.
 */
const LINE_START: ReadonlyArray<RegExp> = [
  /^#{1,6}(?=\s|$)\s?/y,
  /^[->|+]/y,
  /^\[![^\]]*\]/y,
  /^[0-9]+[.)](?=\s|$)/y,
  /^(?:=+|-+)\s*$/y,
  /^\$+/y,
  /^(?=[^\n]*-)[|:-][|:\- \t]*$/y,
  /^\[[^\]]*\]:[ \t]*(?:<[^<>\s]*>|[^\s]+)?(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?/y,
];

/**
 * The line breaks a field may hold: `\r\n`, and every character of the
 * board's one rule (`PULSE_LINE_BREAK_CHARS`), among them the Unicode line
 * and paragraph separators, which a JavaScript `.` does not cross (a parser
 * that reads a line with one, as the CommonMark reference does for a fence,
 * would see the line end there), so none stays inside a written line.
 */
const lineBreaks = (chars: string): RegExp => new RegExp(`\\r\\n|[${chars}]`, "gu");
const WHITE_SPACE = /\s+/gu;

/** The longest run of backticks in `fragment`, zero when it holds none. */
function longestBacktickRun(fragment: string): number {
  let longest = 0;
  for (const match of fragment.matchAll(/`+/gu)) longest = Math.max(longest, match[0].length);
  return longest;
}

/** `fragment` as one code span: its fence, its padding and the fragment. */
function codeSpan(fragment: string): string {
  const fence = "`".repeat(longestBacktickRun(fragment) + 1);
  const spacesOnly = fragment.trim() === "";
  const padStart = fragment.startsWith("`") || spacesOnly;
  const padEnd = fragment.endsWith("`") || spacesOnly;
  return `${fence}${padStart ? " " : ""}${fragment}${padEnd ? " " : ""}${fence}`;
}

/** The first fragment at `at` in `line`, or `null`: longest at that position. */
function fragmentAt(line: string, at: number, lineStart: boolean): string | null {
  let found: string | null = null;
  const expressions = lineStart ? [...FRAGMENTS, ...LINE_START] : FRAGMENTS;
  for (const expression of expressions) {
    expression.lastIndex = at;
    const match = expression.exec(line);
    if (match !== null && (found === null || match[0].length > found.length)) found = match[0];
  }
  return found;
}

/**
 * The fragment at `at`, with every fragment that begins exactly where it
 * ends: two spans written back to back (`` `<b>``` ` `` ``) would read as
 * one span with a run of three backticks between, so fragments with no
 * text between them share one code span.
 */
function fragmentFrom(line: string, at: number): string | null {
  let fragment = fragmentAt(line, at, at === 0);
  if (fragment === null) return null;
  let end = at + fragment.length;
  for (
    let next = fragmentAt(line, end, false);
    next !== null;
    next = fragmentAt(line, end, false)
  ) {
    fragment += next;
    end += next.length;
  }
  return fragment;
}

/** One line with every fragment as a code span. */
function renderLine(line: string): string {
  let out = "";
  let at = 0;
  while (at < line.length) {
    const fragment = fragmentFrom(line, at);
    if (fragment === null) {
      out += line[at];
      at += 1;
      continue;
    }
    out += codeSpan(fragment);
    at += fragment.length;
  }
  return out;
}

/** The lines of a list item under `marker`: the first behind it, the others under its text. */
function itemLines(marker: string, lines: ReadonlyArray<string>): string[] {
  const under = " ".repeat(marker.length + 1);
  return lines.map((line, i) => `> ${i === 0 ? `${marker} ` : under}${renderLine(line)}`);
}

/** The details `value` as the quote block of its item, block by block. */
function renderDetails(value: string, pulse: PulseTextOperations): string {
  const out: string[] = [];
  for (const block of pulse.pulseDetailsBlocks(value)) {
    if (out.length > 0) out.push(">");
    if (block.kind === "paragraph") {
      for (const line of block.lines) out.push(`> ${renderLine(line)}`);
    } else if (block.kind === "ordered") {
      for (const item of block.items) out.push(...itemLines(`${item.number}.`, item.lines));
    } else {
      for (const item of block.items) out.push(...itemLines("-", item.lines));
    }
  }
  return out.join("\n");
}

/**
 * The render of a field by the rules of the pulse board `pulse`: `value`,
 * a field a record holds, as the page shows it. A single-line
 * field comes back on one line; details come back as the quote block of
 * the item, every line under `> ` and `>` alone between two blocks, and
 * as an empty string when nothing is left of them.
 */
export function pulseTextRenderer(pulse: PulseTextOperations): PulseTextRenderer {
  const breaks = lineBreaks(pulse.PULSE_LINE_BREAK_CHARS);
  return (value, kind = "single-line") =>
    kind === "details"
      ? renderDetails(value, pulse)
      : renderLine(value.replace(breaks, "\n").replace(WHITE_SPACE, " ").trim());
}
