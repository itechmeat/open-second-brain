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
 * block or loads anything. What the page does form from a record is the
 * blocks and marks of details that `../pulse/details-blocks.ts` read
 * (changes pulse-notices, design D6, and pulse-short-titles, design D6):
 * the page writes them itself, and the text between them by the rule.
 *
 * The rule, as the design states it:
 *
 *  - **Normalise.** `\r\n` and every other line break of the board's one
 *    rule (`\r`, a vertical tab, a form feed, U+0085, U+2028, U+2029)
 *    become `\n`. A
 *    single-line field (`"single-line"`) collapses every run of white
 *    space to one space and is trimmed. Details (`"details"`) are read
 *    as blocks by `pulseDetailsBlocks`, and each line of a block as text
 *    and marks by `pulseDetailsSpans`.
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
 *    delimiter row. The text of a heading and of a cell starts no line.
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
 *    whatever marker the author wrote, and a further line of an item, or a
 *    block inside it, stands under the item's text. The marker is the
 *    page's own, so it is neither a code span nor behind a backslash; the
 *    item's text is written by the rule above. A single-line field is
 *    written behind the page's own prefix (the token of an item line, `- `
 *    of a work line, `## Project: ` of a group), never at the start of a
 *    line.
 *  - **Marks.** Bold and italic keep their author's marks, a named link is
 *    `[text](address)` and a bare one `<address>`, whole. A code block has
 *    a fence longer than any run of backticks in it and no language, since
 *    a plugin of the editor may run a block by its language.
 *  - **Code that runs.** A known plugin takes the text of every `code`
 *    element, a span or a block, trims it, and runs it as a query or a
 *    script when it starts with `=` or `$=`. So no code on the page starts
 *    with them, white space aside, whoever wrote it: in a span, also one
 *    of a fragment, these signs stand before it as character references,
 *    and a block that starts with them is written as one span per line.
 *  - **Addresses.** `$`, `==` and square brackets in the target of a link
 *    are percent-encoded, so the editor reads no math, highlight or embed
 *    in it.
 *    A vertical line in a cell is a character reference outside every
 *    span. Where a line holds marks and two or more `$` or `~`, each of
 *    these is a code span, so no pair forms across the marks.
 *  - **Beside a mark.** A character right outside a mark is a character
 *    reference where a reader of the page would not take the mark for one
 *    beside it ({@link hidesMark}), and so is a caret before a named link,
 *    which would open a footnote.
 *
 * The page's fixed words (states, kinds, the title, the marks) never pass
 * through here. The task board's shared escape (`escapeBoardText`) stays
 * the rule of the board family's pages.
 */

import type { ViewPulseOperations } from "./ports.ts";

type DetailsBlock = ReturnType<ViewPulseOperations["pulseDetailsBlocks"]>[number];
type DetailsSpan = ReturnType<ViewPulseOperations["pulseDetailsSpans"]>[number];
type DetailsItem = Extract<DetailsBlock, { items: unknown }>["items"][number];

/** The kind of a record field: one line, or details of several lines. */
export type PulseTextKind = "single-line" | "details";

/** What a field takes from the pulse board: its line breaks, and the blocks and marks of its details. */
export type PulseTextOperations = Pick<
  ViewPulseOperations,
  "PULSE_LINE_BREAK_CHARS" | "pulseDetailsBlocks" | "pulseDetailsSpans"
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

/**
 * The start of code that is a query or a script to a plugin of the editor,
 * which trims the text of every `code` element, a span or a block, before
 * it looks; and what would be the start once these signs are gone.
 */
const RUN_SIGNS = /^(?:\s*\$?=)+/u;

/**
 * `code` as a code span, no plugin of the editor running it: the signs of
 * {@link RUN_SIGNS} stand before the span as character references.
 */
function codeSpan(code: string): string {
  const signs = RUN_SIGNS.exec(code)?.[0] ?? "";
  const rest = code.slice(signs.length);
  const references = signs
    .trim()
    .replace(WHITE_SPACE, " ")
    .replace(/[$=]/gu, (sign) => `&#${sign.charCodeAt(0)};`);
  return references + (rest.trim() === "" ? "" : fenced(rest));
}

/** `fragment` as one code span: its fence, its padding and the fragment. */
function fenced(fragment: string): string {
  const fence = "`".repeat(longestBacktickRun(fragment) + 1);
  // One space on both sides is what a reader takes away.
  const spaced = fragment.startsWith(" ") && fragment.endsWith(" ");
  const padStart = fragment.startsWith("`") || spaced;
  const padEnd = fragment.endsWith("`") || spaced;
  return `${fence}${padStart ? " " : ""}${fragment}${padEnd ? " " : ""}${fence}`;
}

/** The signs that pair across the marks of a line: math, and a strike of some readers. */
const PAIRED_SIGN = /[$~]+/y;

/** Where a text stands: whether it starts a line, and whether signs that pair stand on both sides of a mark. */
interface TextPlace {
  readonly lineStart: boolean;
  readonly pairs: boolean;
}

/** A piece of a written line: a code span of the record's text, or Markdown as it stands. */
interface Piece {
  readonly text: string;
  readonly code: boolean;
}

/** The link and image of {@link FRAGMENTS} where no round bracket closes behind it. */
const UNCLOSED_LINK = /!?\[(?:[^\]]*\](?:\[[^\]]*\]?)?)?/y;
const UNCLOSED_FRAGMENTS = FRAGMENTS.map((expression) =>
  expression.source.startsWith("!?\\[(?:") ? UNCLOSED_LINK : expression,
);

/** The first fragment at `at` in `line`, or `null`: longest at that position. */
function fragmentAt(
  line: string,
  at: number,
  place: TextPlace,
  fragments: ReadonlyArray<RegExp>,
): string | null {
  let found: string | null = null;
  const expressions = [
    ...fragments,
    ...(at === 0 && place.lineStart ? LINE_START : []),
    ...(place.pairs ? [PAIRED_SIGN] : []),
  ];
  for (const expression of expressions) {
    expression.lastIndex = at;
    const match = expression.exec(line);
    if (match !== null && (found === null || match[0].length > found.length)) found = match[0];
  }
  return found;
}

/** `text` as pieces: every fragment code, the text between them as it is. */
function literalPieces(text: string, place: TextPlace): Piece[] {
  const pieces: Piece[] = [];
  let from = 0;
  let at = 0;
  // Behind the last closing bracket an opening one is a fragment of its own:
  // told here, so a long run of them is not searched to its end each time.
  const closed = text.lastIndexOf("]");
  // The same for the round bracket an address behind a text needs.
  const addressed = text.lastIndexOf(")");
  while (at < text.length) {
    const alone = at > closed ? /^!?\[/u.exec(text.slice(at, at + 2)) : null;
    const fragment =
      alone !== null
        ? alone[0]
        : fragmentAt(text, at, place, at > addressed ? UNCLOSED_FRAGMENTS : FRAGMENTS);
    if (fragment === null) {
      at += 1;
      continue;
    }
    if (at > from) pieces.push({ text: text.slice(from, at), code: false });
    pieces.push({ text: fragment, code: true });
    at += fragment.length;
    from = at;
  }
  if (from < text.length) pieces.push({ text: text.slice(from), code: false });
  return pieces;
}

/**
 * `pieces` as one line. Code pieces that touch share one span: two spans
 * written back to back (`` `<b>``` ` `` ``) would read as one span with a
 * run of three backticks between. In a `cell` a vertical line is a
 * character reference, outside every span.
 */
function writtenLine(pieces: ReadonlyArray<Piece>, cell = false): string {
  let out = "";
  for (let i = 0; i < pieces.length; i += 1) {
    if (!pieces[i]!.code) {
      out += cell ? pieces[i]!.text.replaceAll("|", "&#124;") : pieces[i]!.text;
      continue;
    }
    let code = "";
    for (; i < pieces.length && pieces[i]!.code; i += 1) code += pieces[i]!.text;
    i -= 1;
    out += (cell ? code.split("|") : [code])
      .map((part) => (part === "" ? "" : codeSpan(part)))
      .join("&#124;");
  }
  return out;
}

/** One line with every fragment as a code span. */
function renderLine(line: string): string {
  return writtenLine(literalPieces(line, { lineStart: true, pairs: false }));
}

/**
 * `target` with what the editor could read as an embed, a highlight or
 * math percent-encoded: every dollar sign, the equals signs behind the
 * first of a run, and the square brackets behind the host, which may be a
 * number in brackets.
 */
function quietAddress(target: string): string {
  const host = /^[^/]+\/\/[^/?#]*/u.exec(target)?.[0].length ?? 0;
  return target.replace(/[$[\]]|(?<==)=/gu, (sign, at: number) =>
    at < host && sign !== "$" && sign !== "="
      ? sign
      : `%${sign.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** `target` as the address of a named link: what would read as a character reference is none. */
const linkAddress = (target: string): string =>
  quietAddress(target).replace(/&(?=#?[A-Za-z0-9]+;)/gu, "&amp;");

/** Markdown of the page's own, or text that stands as it is. */
const own = (text: string): Piece => ({ text, code: false });

const LETTER = /\p{L}/u;
const FORMAT_SIGN = /\p{Cf}/u;

/**
 * Whether a reader of the page would take a mark for text because of
 * `outside`, the character beside it, while the reader of the details took
 * it for a mark: a character of two units, of which some readers see half,
 * a format character, which is no punctuation though nobody sees it, and a
 * letter when the text inside the mark ends (`edge`) in a code span
 * the rule wrote. A character reference reads as punctuation there.
 */
const hidesMark = (outside: string, edge: Piece): boolean =>
  outside.length > 1 || FORMAT_SIGN.test(outside) || (edge.code && LETTER.test(outside));

/** Write the first or the last character of `part`, the pieces of a text, as a character reference when `such` holds for it. */
function refer(part: Piece[], side: "first" | "last", such: (char: string) => boolean): void {
  const at = side === "first" ? 0 : part.length - 1;
  const { text, code } = part[at]!;
  // The one character of a text between two marks may be a reference already.
  if (code || text === "") return;
  const char =
    side === "first" ? Array.from(text.slice(0, 2))[0]! : Array.from(text.slice(-2)).pop()!;
  if (!such(char)) return;
  const reference = own(`&#${char.codePointAt(0)};`);
  if (side === "first") part.splice(at, 1, reference, own(text.slice(char.length)));
  else part.splice(at, 1, own(text.slice(0, -char.length)), reference);
}

/** The spans of a line as pieces: the page's own marks, and the text between them by the rule. */
function spanPieces(spans: ReadonlyArray<DetailsSpan>, place: TextPlace): Piece[] {
  const parts = spans.map((span, i): Piece[] => {
    const inside = { ...place, lineStart: place.lineStart && i === 0 && span.kind === "text" };
    if (span.kind === "text") return literalPieces(span.text, inside);
    if (span.kind === "code") return [{ text: span.text, code: true }];
    const pieces = spanPieces(span.spans, inside);
    if (span.kind !== "link") {
      const mark = own(span.kind === "strong" ? "**" : span.mark);
      return [mark, ...pieces, mark];
    }
    const host = span.host === null ? [] : literalPieces(` (${span.host})`, inside);
    if (span.bare) return [own(`<${quietAddress(span.target)}>`), ...host];
    // A bracket and an exclamation mark at the start of a quote would open a callout.
    if (!pieces[0]!.code && pieces[0]!.text.startsWith("!"))
      pieces.splice(0, 1, own("&#33;"), own(pieces[0]!.text.slice(1)));
    return [own("["), ...pieces, own(`](${linkAddress(span.target)})`), ...host];
  });
  const isMark = (i: number): boolean =>
    spans[i]?.kind === "strong" || spans[i]?.kind === "emphasis";
  spans.forEach((span, i) => {
    if (span.kind !== "text") return;
    const next = spans[i + 1];
    // Between the two signs of a mark stands at least one piece.
    if (isMark(i - 1)) refer(parts[i]!, "first", (char) => hidesMark(char, parts[i - 1]!.at(-2)!));
    if (isMark(i + 1)) refer(parts[i]!, "last", (char) => hidesMark(char, parts[i + 1]![1]!));
    else if (next?.kind === "link" && !next.bare) refer(parts[i]!, "last", (char) => char === "^");
  });
  return parts.flat();
}

/** One line of details as Markdown with its marks, by where it stands. */
type LineWriter = (text: string, where?: "line" | "heading" | "cell") => string;

/** The writer of the lines of details by the rules of the pulse board `pulse`. */
function lineWriter(pulse: PulseTextOperations): LineWriter {
  return (text, where = "line") => {
    const spans = pulse.pulseDetailsSpans(text);
    const marked = spans.some((span) => span.kind !== "text");
    const pairs = marked && ["$", "~"].some((sign) => text.split(sign, 3).length === 3);
    return writtenLine(spanPieces(spans, { lineStart: where === "line", pairs }), where === "cell");
  };
}

/** A table as Markdown: its header, the line of dashes, its rows. */
function tableLines(block: Extract<DetailsBlock, { kind: "table" }>, write: LineWriter): string[] {
  const row = (cells: ReadonlyArray<string>): string =>
    `| ${cells.map((cell) => write(cell, "cell")).join(" | ")} |`;
  const dashes = block.align.map((align) => {
    if (align === "center") return ":-:";
    if (align === "right") return "--:";
    return align === "left" ? ":--" : "---";
  });
  return [row(block.header), `| ${dashes.join(" | ")} |`, ...block.rows.map(row)];
}

/** Whether `block` can stand right under a line of text, with no blank line to part the two. */
const joinsText = (block: DetailsBlock): boolean =>
  block.kind === "unordered" || (block.kind === "ordered" && block.items[0]!.number === 1);

/** The lines of a list item under `marker`: the first behind it, the others and its blocks under its text. */
function itemLines(marker: string, item: DetailsItem, write: LineWriter): string[] {
  const under = " ".repeat(marker.length + 1);
  const lines = item.lines.map((line, i) => `${i === 0 ? `${marker} ` : under}${write(line)}`);
  (item.blocks ?? []).forEach((block, i) => {
    if (i > 0 || !joinsText(block)) lines.push("");
    for (const line of blockLines(block, write)) lines.push(line === "" ? "" : under + line);
  });
  return lines;
}

/** The lines of one block of the details, without the prefix of the quote they stand in. */
function blockLines(block: DetailsBlock, write: LineWriter): string[] {
  switch (block.kind) {
    case "paragraph":
      return block.lines.map((line) => write(line));
    case "heading":
      return [`#### ${write(block.text, "heading")}`];
    case "table":
      return tableLines(block, write);
    case "quote":
      return blocksLines(block.blocks, write).map((line) => (line === "" ? ">" : `> ${line}`));
    case "code": {
      if (RUN_SIGNS.test(block.lines.join("\n"))) {
        const last = block.lines.findLastIndex((line) => line.trim() !== "");
        return block.lines.slice(0, last + 1).flatMap((line, i, lines) => {
          if (line.trim() !== "") return [codeSpan(line)];
          // One empty line between two runs of lines, none at the ends.
          return i > 0 && lines[i - 1]!.trim() !== "" ? [""] : [];
        });
      }
      const longest = block.lines.reduce(
        (most, line) => Math.max(most, longestBacktickRun(line)),
        2,
      );
      const fence = "`".repeat(longest + 1);
      return [fence, ...block.lines, fence];
    }
    case "ordered":
      return block.items.flatMap((item) => itemLines(`${item.number}.`, item, write));
    default:
      return block.items.flatMap((item) => itemLines("-", item, write));
  }
}

/** The lines of `blocks`, an empty one between two. */
function blocksLines(blocks: ReadonlyArray<DetailsBlock>, write: LineWriter): string[] {
  return blocks.flatMap((block, i) => [...(i > 0 ? [""] : []), ...blockLines(block, write)]);
}

/** The details `value` as the quote block of its item, block by block. */
function renderDetails(value: string, pulse: PulseTextOperations): string {
  return blocksLines(pulse.pulseDetailsBlocks(value), lineWriter(pulse))
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");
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
