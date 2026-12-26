/**
 * The table of details texts and the blocks they are drawn as (change
 * pulse-notices, design D6 "The details of an item as blocks"), and the
 * table of lines and their marks (change pulse-short-titles, design D3 to
 * D5), shared by the test of the pure functions, the test that the page's
 * script holds the same functions, and the tests of what the two pages
 * draw.
 */
import type {
  PulseDetailsAlign,
  PulseDetailsBlock,
  PulseDetailsSpan,
  PulseDetailsUnorderedItem,
} from "../../../../src/core/pulse/details-blocks.ts";
import {
  codePointsMatching,
  rightToLeftLetters,
  wordsOutsideLatin,
} from "../../../helpers/unicode-samples.ts";

export interface DetailsCase {
  readonly name: string;
  readonly text: string;
  readonly blocks: ReadonlyArray<PulseDetailsBlock>;
}

/** A paragraph of `lines`. */
export const p = (...lines: string[]): PulseDetailsBlock => ({ kind: "paragraph", lines });

/** An ordered list: each item is its marker as written, then its lines. */
export const ol = (...items: ReadonlyArray<readonly [string, ...string[]]>): PulseDetailsBlock => ({
  kind: "ordered",
  items: items.map(([marker, ...lines]) => ({
    marker,
    number: Number.parseInt(marker, 10),
    lines,
  })),
});

/** An unordered list: each item is its marker as written, then its lines. */
export const ul = (...items: ReadonlyArray<readonly [string, ...string[]]>): PulseDetailsBlock => ({
  kind: "unordered",
  items: items.map(([marker, ...lines]) => ({ marker, lines })),
});

/** An item of a list with the blocks inside it; a marker with a digit makes it an ordered item. */
export const li = (
  marker: string,
  line: string,
  ...blocks: PulseDetailsBlock[]
): PulseDetailsUnorderedItem => ({
  marker,
  ...(/^\d/u.test(marker) ? { number: Number.parseInt(marker, 10) } : {}),
  lines: [line],
  ...(blocks.length > 0 ? { blocks } : {}),
});

/** A list of the items of {@link li}. */
export const nested = (...items: PulseDetailsUnorderedItem[]): PulseDetailsBlock =>
  ({
    kind: "number" in items[0]! ? "ordered" : "unordered",
    items,
  }) as PulseDetailsBlock;

export const h = (marker: string, text: string): PulseDetailsBlock => ({
  kind: "heading",
  marker,
  text,
});

export const pre = (language: string, ...lines: string[]): PulseDetailsBlock => ({
  kind: "code",
  language,
  lines,
});

export const quote = (...blocks: PulseDetailsBlock[]): PulseDetailsBlock => ({
  kind: "quote",
  blocks,
});

/** A table: the alignment of its columns, its header, its rows. */
export const table = (
  align: PulseDetailsAlign[],
  header: string[],
  ...rows: string[][]
): PulseDetailsBlock => ({ kind: "table", align, header, rows });

/**
 * The shape of the text the owner could not read: an intro, seven options
 * written inline as "1) ... 2) ...", and a closing sentence, on one line,
 * in a language other than English.
 */
export const OWNER_SHAPE =
  "Quelle forme doit prendre le rapport : 1) rester tel quel 2) tenir sur une page " +
  "3) être coupé en deux fichiers 4) passer dans un tableau 5) recevoir des graphiques " +
  "6) attendre jusqu'à vendredi 7) disparaître complètement. Écrivez le numéro et je continue.";

const OWNER_BLOCKS: ReadonlyArray<PulseDetailsBlock> = [
  p("Quelle forme doit prendre le rapport :"),
  ol(
    ["1)", "rester tel quel"],
    ["2)", "tenir sur une page"],
    ["3)", "être coupé en deux fichiers"],
    ["4)", "passer dans un tableau"],
    ["5)", "recevoir des graphiques"],
    ["6)", "attendre jusqu'à vendredi"],
    ["7)", "disparaître complètement. Écrivez le numéro et je continue."],
  ),
];

/** Words of right-to-left letters, built from Unicode properties. */
const RTL = Array.from({ length: 6 }, (_, i) =>
  rightToLeftLetters(24)
    .slice(i * 4, i * 4 + 4)
    .join(""),
);

/** Words of caseless letters outside the Latin script, built from Unicode properties. */
const OUTSIDE = wordsOutsideLatin(4, 4, "caseless");

/** Texts that are drawn as more than one plain paragraph. */
export const DETAILS_SPLIT: ReadonlyArray<DetailsCase> = [
  { name: "the owner's text shape on one line", text: OWNER_SHAPE, blocks: OWNER_BLOCKS },
  {
    name: "an inline enumeration of three markers with no intro",
    text: "1) keep the file 2) rename the file 3) drop the file",
    blocks: [ol(["1)", "keep the file"], ["2)", "rename the file"], ["3)", "drop the file"])],
  },
  {
    name: "an inline enumeration of seven markers after a full stop",
    text:
      "Two ways and five more. 1. Keep the old key 2. Issue a new key 3. Rotate both 4. " +
      "Delegate the choice 5. Ask the owner 6. Sleep on it 7. Flip a coin",
    blocks: [
      p("Two ways and five more."),
      ol(
        ["1.", "Keep the old key"],
        ["2.", "Issue a new key"],
        ["3.", "Rotate both"],
        ["4.", "Delegate the choice"],
        ["5.", "Ask the owner"],
        ["6.", "Sleep on it"],
        ["7.", "Flip a coin"],
      ),
    ],
  },
  {
    name: "a number out of turn stays in the item before it",
    text: "Pick: 1) as in 3) above 2) the other 4) later",
    blocks: [p("Pick:"), ol(["1)", "as in 3) above"], ["2)", "the other 4) later"])],
  },
  {
    name: "a written ordered list with a round bracket",
    text: "Pick one:\n1) the short form\n2) the long form\n3) both",
    blocks: [p("Pick one:"), ol(["1)", "the short form"], ["2)", "the long form"], ["3)", "both"])],
  },
  {
    name: "a written ordered list keeps the author's numbers",
    text: "3. third\n7. seventh\n120. the last",
    blocks: [ol(["3.", "third"], ["7.", "seventh"], ["120.", "the last"])],
  },
  {
    name: "a written unordered list of each marker",
    text: "- a dash\n* a star\n• a bullet",
    blocks: [ul(["-", "a dash"], ["*", "a star"], ["•", "a bullet"])],
  },
  {
    name: "an indented line continues the item above it",
    text: "1. Keep the key\n   it is in use on two machines\n2. Replace it\n\tand tell both",
    blocks: [
      ol(
        ["1.", "Keep the key", "it is in use on two machines"],
        ["2.", "Replace it", "and tell both"],
      ),
    ],
  },
  {
    name: "a list indented as a whole stays a list",
    text: "  - first\n  - second\n    more of the second",
    blocks: [ul(["-", "first"], ["-", "second", "more of the second"])],
  },
  {
    // Both spellings hold three markers; the one that starts first is read.
    name: "an inline enumeration of two spellings takes the one that starts first",
    text: "1. a 2. b 3. c 1) d 2) e 3) f",
    blocks: [ol(["1.", "a"], ["2.", "b"], ["3.", "c 1) d 2) e 3) f"])],
  },
  {
    name: "an enumeration whose markers are followed by a no-break space",
    text: "1)\u00a0one 2)\u00a0two 3)\u00a0three",
    blocks: [ol(["1)", "one"], ["2)", "two"], ["3)", "three"])],
  },
  {
    name: "an enumeration whose markers follow a no-break space",
    text: "Do:\u00a01) one 2) two 3) three",
    blocks: [p("Do:"), ol(["1)", "one"], ["2)", "two"], ["3)", "three"])],
  },
  {
    name: "an inline enumeration after a sentence that ends in a full stop",
    text: "Numbers from the site and the demo. 1) Cut the old key 2) Group the rest 7) Cache nothing",
    blocks: [
      p("Numbers from the site and the demo."),
      ol(["1)", "Cut the old key"], ["2)", "Group the rest 7) Cache nothing"]),
    ],
  },
  {
    name: "an ordered list that starts past one, right after a paragraph",
    text: "Pick one:\n3. third\n7. seventh",
    blocks: [p("Pick one:"), ol(["3.", "third"], ["7.", "seventh"])],
  },
  {
    name: "a list indented as a whole keeps its continuation line",
    text: "  1. Back up the base\n  (the one on db1)\n  2. Restore it",
    blocks: [ol(["1.", "Back up the base", "(the one on db1)"], ["2.", "Restore it"])],
  },
  {
    name: "a tab-indented list whose lines stand as far in as its markers",
    text: "\t1. one\n\ttwo words\n\t2. three",
    blocks: [ol(["1.", "one", "two words"], ["2.", "three"])],
  },
  {
    name: "an unordered list indented as a whole keeps its continuation line",
    text: "  - first\n  second line of first\n  - third",
    blocks: [ul(["-", "first", "second line of first"], ["-", "third"])],
  },
  {
    name: "paragraphs, a blank line between them, and line breaks kept",
    text: "The first line\nthe second line\n\nAnother paragraph",
    blocks: [p("The first line", "the second line"), p("Another paragraph")],
  },
  {
    name: "paragraphs and lists mixed",
    text: "Why:\nthe build is red\n- the lock is stale\n- the cache is cold\nWhat next:\n1) retry\n2) wait\n\nThanks",
    blocks: [
      p("Why:", "the build is red"),
      ul(["-", "the lock is stale"], ["-", "the cache is cold"]),
      p("What next:"),
      ol(["1)", "retry"], ["2)", "wait"]),
      p("Thanks"),
    ],
  },
  {
    name: "numbered items parted by a code block and a text",
    text: "1. first\n2. second\n```\nrun\n```\n3. third\n\n4. fourth\n\nThen:\n5. fifth",
    blocks: [
      ol(["1.", "first"], ["2.", "second"]),
      { kind: "code", language: "", lines: ["run"] },
      ol(["3.", "third"]),
      ol(["4.", "fourth"]),
      p("Then:"),
      ol(["5.", "fifth"]),
    ],
  },
  {
    name: "a single item whose number goes on into a list, inside an item too",
    text: "- a\n  1. one\n  ```\n  run\n  ```\n- b\n\n1. one\n\nand\n\n2. two\n3. three",
    blocks: [
      {
        kind: "unordered",
        items: [
          {
            marker: "-",
            lines: ["a", "1. one"],
            blocks: [{ kind: "code", language: "", lines: ["run"] }],
          },
          { marker: "-", lines: ["b"] },
        ],
      },
      ol(["1.", "one"]),
      p("and"),
      ol(["2.", "two"], ["3.", "three"]),
    ],
  },
  {
    name: "single numbered lines whose numbers go on into no list",
    text: "1. 5 May 2026\n\nand\n\n3. 6 May 2026\n\n5. one\n6. two",
    blocks: [p("1. 5 May 2026"), p("and"), p("3. 6 May 2026"), ol(["5.", "one"], ["6.", "two"])],
  },
  {
    name: "a blank line ends a list, and a list needs two items",
    text: "1) one\n\n2) two",
    blocks: [p("1) one"), p("2) two")],
  },
  {
    name: "an ordered block of one item and an unordered list one after the other",
    text: "1. one\n- dash",
    blocks: [p("1. one"), ul(["-", "dash"])],
  },
  {
    name: "every line break of the board's rule ends a line",
    text: "a\r\nb\rc\vd\fe\u0085f\u2028g\u2029- h",
    blocks: [p("a", "b", "c", "d", "e", "f", "g"), ul(["-", "h"])],
  },
  {
    name: "the ends of a line and blank lines at the ends are dropped",
    text: "\n\n  one  \n\n\n  two\t\n\n",
    blocks: [p("one"), p("two")],
  },
  {
    name: "right-to-left text with an inline enumeration",
    text: `${RTL[0]} ${RTL[1]}: 1) ${RTL[2]} 2) ${RTL[3]} 3) ${RTL[4]}`,
    blocks: [p(`${RTL[0]} ${RTL[1]}:`), ol(["1)", RTL[2]!], ["2)", RTL[3]!], ["3)", RTL[4]!])],
  },
  {
    name: "right-to-left lines and a list",
    text: `${RTL[0]} ${RTL[1]}\n${RTL[0]} ${RTL[2]}\n- ${RTL[5]}`,
    blocks: [p(`${RTL[0]} ${RTL[1]}`, `${RTL[0]} ${RTL[2]}`), ul(["-", RTL[5]!])],
  },
  {
    name: "the inline enumeration of a later paragraph",
    text: "First paragraph\nof two lines\n\nThen: 1) one 2) two 3) three",
    blocks: [
      p("First paragraph", "of two lines"),
      p("Then:"),
      ol(["1)", "one"], ["2)", "two"], ["3)", "three"]),
    ],
  },
  // The blocks of change pulse-short-titles, design D3.
  {
    name: "a list inside an item, to the fourth level, and back out",
    text: "- a\n  - b\n    - c\n      - d\n        - e\n    - f\n  - g\n- h",
    blocks: [
      nested(
        li(
          "-",
          "a",
          nested(
            li("-", "b", nested(li("-", "c", ul(["-", "d"], ["-", "e"])), li("-", "f"))),
            li("-", "g"),
          ),
        ),
        li("-", "h"),
      ),
    ],
  },
  {
    name: "a list inside a numbered item, a tab for its indent",
    text: "1. first\n\t- one\n\t- two\n2. second",
    blocks: [nested(li("1.", "first", ul(["-", "one"], ["-", "two"])), li("2.", "second"))],
  },
  {
    name: "a numbered list inside an item, its line and what stands behind it",
    text: "- first\n    1) one\n       more of one\n    2) two\n  of the first\n- second",
    blocks: [
      nested(
        li("-", "first", ol(["1)", "one", "more of one"], ["2)", "two"]), p("of the first")),
        li("-", "second"),
      ),
    ],
  },
  {
    name: "a marker one column deeper is a sibling, not a list of its own",
    text: "- a\n - b\n- c",
    blocks: [ul(["-", "a"], ["-", "b"], ["-", "c"])],
  },
  {
    name: "a marker one column deeper than the item above it, itself one deeper, is a sibling too",
    text: "- a\n - b\n  - c",
    blocks: [ul(["-", "a"], ["-", "b"], ["-", "c"])],
  },
  {
    name: "a marker behind an inner list, one column deeper than the item that holds it",
    text: "- a\n - b\n     - c\n  - d",
    blocks: [nested(li("-", "a"), li("-", "b", ul(["-", "c"])), li("-", "d"))],
  },
  {
    name: "a marker between two levels stays with the inner list",
    text: "- a\n    - b\n  - c",
    blocks: [nested(li("-", "a", ul(["-", "b"], ["-", "c"])))],
  },
  {
    name: "one number inside an item is text of the item, as written",
    text: "- a\n  2. b\n- c",
    blocks: [ul(["-", "a", "2. b"], ["-", "c"])],
  },
  {
    name: "two kinds of list inside one item",
    text: "- a\n  - b\n  1. c\n  2. d",
    blocks: [nested(li("-", "a", ul(["-", "b"]), ol(["1.", "c"], ["2.", "d"])))],
  },
  {
    name: "one numbered line with a list under it",
    text: "1. Only this\n   - one\n   - two",
    blocks: [p("1. Only this"), ul(["-", "one"], ["-", "two"])],
  },
  {
    name: "a table between two paragraphs, without a blank line",
    text: "Before\n| Part | State | Time |\n|:-----|:-----:|-----:|\n| web | ready | 5 |\n| page | | 12 |\nAfter",
    blocks: [
      p("Before"),
      table(
        ["left", "center", "right"],
        ["Part", "State", "Time"],
        ["web", "ready", "5"],
        ["page", "", "12"],
      ),
      p("After"),
    ],
  },
  {
    name: "a table without the outer lines, a cell missing and a cell too many",
    text: "a | b\n--- | ---\n1 | 2 | 3\n4 |\n\nEnd",
    blocks: [table([null, null], ["a", "b"], ["1", "2 | 3"], ["4", ""]), p("End")],
  },
  {
    name: "a vertical line inside a cell",
    text: "| a |\n|---|\n| x\\|y |",
    blocks: [table([null], ["a"], ["x|y"])],
  },
  {
    name: "a table without rows",
    text: "| a | b |\n|---|---|",
    blocks: [table([null, null], ["a", "b"])],
  },
  {
    name: "a line of dashes of another count makes no table",
    text: "a | b\n---|---|---",
    blocks: [p("a | b", "---|---|---")],
  },
  {
    name: "a code block keeps its lines, blank ones and marks included",
    text: "Run:\n```sh\n$ ls  | wc\n\n  - *x* # y\n```\nDone",
    blocks: [p("Run:"), pre("sh", "$ ls  | wc", "", "  - *x* # y"), p("Done")],
  },
  {
    name: "a longer fence holds a shorter one",
    text: "````\n```\nx\n```\n````",
    blocks: [pre("", "```", "x", "```")],
  },
  {
    name: "a code block inside an item, and the item behind it",
    text: "1. Run\n   ```\n   a\n     b\n   ```\n   then\n2. Stop",
    blocks: [nested(li("1.", "Run", pre("", "a", "  b"), p("then")), li("2.", "Stop"))],
  },
  {
    name: "a fence only a shorter one follows is text",
    text: "`````\nx\n```",
    blocks: [p("`````", "x", "```")],
  },
  {
    name: "an open fence is text and the list behind it a list",
    text: "```js\n- a\n- b",
    blocks: [p("```js"), ul(["-", "a"], ["-", "b"])],
  },
  {
    name: "headings of every level, and lines that only start like one",
    text: "# One\ntext\n###### Six\n####### seven\n#123",
    blocks: [h("#", "One"), p("text"), h("######", "Six"), p("####### seven", "#123")],
  },
  {
    name: "a quote with its own blocks, and no quote inside it",
    text: "They wrote:\n> First line\n>second line\n>\n> - a\n> - b\n> > deeper\nAnd so",
    blocks: [
      p("They wrote:"),
      quote(p("First line", "second line"), ul(["-", "a"], ["-", "b"]), p("> deeper")),
      p("And so"),
    ],
  },
  {
    name: "a code block in a quote keeps the white space at both ends of its lines",
    text: "> ```\n>   x  \n> \t\n> ```",
    blocks: [quote(pre("", "  x  ", "\t"))],
  },
  {
    name: "a heading and a quote under an item are its text",
    text: "- a\n  # b\n  > c",
    blocks: [ul(["-", "a", "# b", "> c"])],
  },
];

/** A text that is one paragraph as written. */
const kept = (name: string, text: string): DetailsCase => ({ name, text, blocks: [p(text)] });

/**
 * Texts the one-line rule must not split: each stays one block of one
 * line, a paragraph as written, the marker included (a list needs two
 * items, decision D6).
 */
export const DETAILS_KEPT: ReadonlyArray<DetailsCase> = [
  kept("a number in the middle of a sentence", "see 3) above"),
  kept("a version number", "version 2. 3"),
  kept("a decimal number", "1.5 2.5 3.5"),
  kept("numbers that do not start at 1", "options 2) second 3) third"),
  kept("numbers that skip", "options 1) first 3) third"),
  kept("a digit before the space of a full-stop marker", "release 3 1. 2. done"),
  kept("markers with nothing between them", "so 1) 2) 3) done"),
  kept("a marker that ends the line", "first 1) one 2)"),
  kept("a marker with no space after it", "1)one 2)two"),
  kept("markers of two spellings", "either 1) one 2. two"),
  kept("a marker inside a word", "a1) one b2) two"),
  kept("a number of four digits", "1000. is not an item"),
  kept("a plus sign", "+ is not a marker here"),
  kept("a comparison", "> 5 MB"),
  kept("a greater-than sign without white space", ">quoted"),
  kept("a tag", "#pulse"),
  kept("a sign alone", "#"),
  kept("a line with one vertical line", "ls | wc"),
  kept("a line with vertical lines on both sides", "| a | b |"),
  kept("a line of dashes with a vertical line", "|---|---|"),
  kept("a rule of dashes", "---"),
  kept("a fence alone", "```"),
  kept("a fence on one line", "```x```"),
  kept("a marker with no text", "-"),
  kept("a marker glued to its text", "-dash 1.dot *star"),
  kept("markup", "<b>x</b> and [a](http://x) and **bold** and `code` and # heading"),
  kept("a reference to markers", "See 1) above and 2) below"),
  kept(
    "a reference to markers in letters outside the Latin script",
    `${OUTSIDE[0]} 1) ${OUTSIDE[1]} 2) ${OUTSIDE[2]}${OUTSIDE[3]}`,
  ),
  kept("a sentence that names two items", "Items 1. and 2. are missing"),
  kept(
    "a sentence in letters outside the Latin script that names two items",
    `${OUTSIDE[0]} 1. ${OUTSIDE[1]} 2. ${OUTSIDE[2]}`,
  ),
  kept("a sentence about steps", "Steps 1. and 2. take an hour"),
  kept("a list of measurements", "1. 5 and 2. 10"),
  kept("a sentence about space", "I have 1. 5 GB free, need 2. 3 GB"),
  kept("a date in May", "1. 5 May 2026"),
  kept("a date written with a leading zero", "01. 02. 2026"),
  {
    name: "one marker only, at the start",
    text: "1) only one marker",
    blocks: [p("1) only one marker")],
  },
  {
    name: "a line that starts at 2",
    text: "2) second 3) third",
    blocks: [p("2) second 3) third")],
  },
  {
    name: "a line that starts at 1 and skips",
    text: "1) first 3) third",
    blocks: [p("1) first 3) third")],
  },
  {
    name: "a dash before an enumeration",
    text: "- either 1) one 2) two",
    blocks: [ul(["-", "either 1) one 2) two"])],
  },
  // Prose that only passes two markers stays a paragraph (the rescue
  // splits a line that holds at least three markers of one spelling).
  kept(
    "a sentence about two headings",
    "Do not rename these headings: 1. Install and 2. Configure are linked from the README.",
  ),
  kept(
    "a sentence about two markers of the grammar",
    "The parser accepts (among others) 1) as an opening marker and 2) as the next marker.",
  ),
  kept("a line of expected output with two markers", "Expected stdout: 1) ready 2) done"),
  kept("an enumeration of two options", "Options are 1) keep the old API 2) migrate now"),
  kept("a deployment list of two counts", "Deployment options: 1. 2 replicas 2. 3 replicas"),
  kept("a choice of two after a dash", "Choose one \u2014 1) keep SQLite 2) switch to Postgres"),
];

/** Texts that are no block at all. */
export const DETAILS_EMPTY: ReadonlyArray<DetailsCase> = [
  { name: "an empty text", text: "", blocks: [] },
  { name: "white space only", text: " \n\t\n\u2028 ", blocks: [] },
];

export const DETAILS_CASES: ReadonlyArray<DetailsCase> = [
  ...DETAILS_SPLIT,
  ...DETAILS_KEPT,
  ...DETAILS_EMPTY,
];

/**
 * The blocks as one text again: a block per paragraph of the text, a list
 * item behind its marker, its further lines two columns in and a list
 * inside it four. What the function cut away is white space, the outer
 * lines of a table and what makes no difference in a fence.
 */
export function joinDetailsBlocks(blocks: ReadonlyArray<PulseDetailsBlock>): string {
  return blocks.map(joinBlock).join("\n\n");
}

/** `text` with `indent` before each of its lines. */
const indented = (indent: string, text: string): string => text.replace(/^/gmu, indent);

function joinBlock(block: PulseDetailsBlock): string {
  if (block.kind === "paragraph") return block.lines.join("\n");
  if (block.kind === "heading") return `${block.marker} ${block.text}`;
  if (block.kind === "quote") return indented("> ", joinDetailsBlocks(block.blocks));
  if (block.kind === "code") {
    const longest = Math.max(
      2,
      ...(block.lines.join("\n").match(/`+/gu) ?? []).map((r) => r.length),
    );
    const fence = "`".repeat(longest + 1);
    return [fence + block.language, ...block.lines, fence].join("\n");
  }
  if (block.kind === "table") {
    const dashes = { left: ":--", center: ":-:", right: "--:" };
    return [block.header, block.align.map((a) => (a === null ? "---" : dashes[a])), ...block.rows]
      .map((cells) => `| ${cells.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`)
      .join("\n");
  }
  return block.items
    .map((item) =>
      [
        `${item.marker} ${item.lines.join("\n  ")}`,
        ...(item.blocks ?? []).map((inner) =>
          indented(
            inner.kind === "ordered" || inner.kind === "unordered" ? "    " : "  ",
            joinBlock(inner),
          ),
        ),
      ].join("\n"),
    )
    .join("\n");
}

/** A line and the spans it is read as. */
export interface LineCase {
  readonly name: string;
  readonly line: string;
  readonly spans: ReadonlyArray<PulseDetailsSpan>;
}

export const t = (text: string): PulseDetailsSpan => ({ kind: "text", text });
export const c = (text: string): PulseDetailsSpan => ({ kind: "code", text });

type Inside = string | PulseDetailsSpan;
const inside = (spans: ReadonlyArray<Inside>): PulseDetailsSpan[] =>
  spans.map((span) => (typeof span === "string" ? t(span) : span));

export const b = (...spans: Inside[]): PulseDetailsSpan => ({
  kind: "strong",
  spans: inside(spans),
});
export const em = (mark: string, ...spans: Inside[]): PulseDetailsSpan => ({
  kind: "emphasis",
  mark,
  spans: inside(spans),
});
/** A bare address, with the host the page adds when the letters say another. */
export const url = (target: string, host: string | null = null): PulseDetailsSpan => ({
  kind: "link",
  target,
  bare: true,
  host,
  spans: [t(target)],
});
export const link = (
  target: string,
  spans: Inside[],
  host: string | null = null,
): PulseDetailsSpan => ({ kind: "link", target, bare: false, host, spans: inside(spans) });

const line = (name: string, text: string, ...spans: Inside[]): LineCase => ({
  name,
  line: text,
  spans: inside(spans),
});

/** The end of a sentence beyond ASCII that is no compatibility form of a full stop: a browser reads the first as one. */
export const FULL_STOP = String.fromCodePoint(0x3002);

/** Control characters that are no white space: a reader draws nothing for them. */
const CONTROLS = "\u0000\u0007\u001b\u001f\u007f\u0080\u0085\u009f";

/** Links whose words show `good.fr` around a control character; without it a part is their own host. */
export const CONTROL_LINKS: ReadonlyArray<string> = [...CONTROLS].flatMap((sign) => [
  `[goo${sign}d.fr](https://d.fr)`,
  `[good${sign}.${sign}fr](https://d.fr)`,
]);

/** Texts that look like a host or an address, whatever is between their letters. */
const LOOKALIKES: ReadonlyArray<readonly [string, string]> = [
  ...[0x3002, 0xff0e, 0xff61, 0x2024, 0xb7, 0x387, 0x2219].map(
    (dot) =>
      [`a host with the dot U+${dot.toString(16)}`, `good${String.fromCodePoint(dot)}fr`] as const,
  ),
  ["a host with a zero width space", "good.\u200bfr"],
  ["a host with a soft hyphen", "go\u00adod.fr"],
  ["a host with thin spaces beside its dot", "good\u200a\u200a.\u2009fr"],
  ["a host with a mark over a letter", "good.f\u0332r"],
  ["a host in wide letters", `${String.fromCodePoint(0xff47)}ood.${String.fromCodePoint(0xff46)}r`],
  ["a host behind another word", "see:good.fr"],
  ["a mail address", "a@good.fr"],
  ["a number for a host", "192.168.0.1"],
  ["a number for a host and a path", "(192.168.0.1:80/x)"],
  ["an address of the sixth version", "::1 or fe80::1"],
  ["the machine itself", "localhost:7857"],
  ["the machine itself in a sentence", "Open Localhost now"],
  ["a name with a port", "router:8080"],
  ["an address with a name alone", "https://router/x"],
  ["the host of the link and another one", "evil.test or good.fr"],
  ["a host and a number behind an ellipsis", "good.fr\u20262026"],
  ["an address and a number behind an arrow", "https://good.fr\u21972"],
  ["a host and a number behind a full stop", "good.fr.2"],
  ["a number for a host and one more behind it", "192.168.0.1\u20265"],
  ["the machine itself and a number behind it", "localhost\u20262"],
  ["a name with a port and a number behind it", "router:8080\u20262"],
  ["an address with a name alone and a number behind it", "https://router\u20262"],
  ["an address with a name alone and a full stop", "https://router."],
  ["the host of the link and a number for a host behind it", "evil.test\u202610.0.0.1"],
  ["the same behind the port of the link", "evil.test:443\u202610.0.0.1"],
  ["a number for a host behind another word", "voir\u202610.0.0.1"],
];

/** Link texts of plain words, numbers and signs: nothing in them reads as a host. */
const WORDS: ReadonlyArray<string> = [
  "open the reply",
  "Lire la suite\u2026",
  "l\u2019été, à 12:30:45",
  "version 2.4 and 2.4.1",
  "50 %, 9 \u20ac, n\u00b0 5",
  "and/or (a, b)",
  "std::vector",
  "point:3",
  "Done. Next",
  "26.12.2026",
];

/** Lines with marks (design D4, D5). */
export const LINES_MARKED: ReadonlyArray<LineCase> = [
  line(
    "bold, italic of both spellings and code",
    "**a b** *c* _d_ `e`",
    b("a b"),
    " ",
    em("*", "c"),
    " ",
    em("_", "d"),
    " ",
    c("e"),
  ),
  line(
    "bold around code, a link and italic",
    "**x `*y*` [z](https://e.fr) *w*.**",
    b("x ", c("*y*"), " ", link("https://e.fr", ["z"]), " ", em("*", "w"), "."),
  ),
  line(
    "marks beside punctuation",
    '(*a*), «**b**»; "_c_"!',
    "(",
    em("*", "a"),
    "), «",
    b("b"),
    '»; "',
    em("_", "c"),
    '"!',
  ),
  line(
    "bold and italic around the same words",
    "**_a_** _**b**_",
    b(em("_", "a")),
    " ",
    em("_", b("b")),
  ),
  line(
    "a sign of two units right beside a mark",
    "\u{1F600}_a_ _b_\u{1F600} \u{1F600}**(c)**",
    "\u{1F600}",
    em("_", "a"),
    " ",
    em("_", "b"),
    "\u{1F600} \u{1F600}",
    b("(c)"),
  ),
  line(
    "bold beside letters without spaces, a tag and an address without a scheme at its ends",
    `**${OUTSIDE[0]} #tag**${OUTSIDE[1]} ${OUTSIDE[2]}**www.e.fr**`,
    b(`${OUTSIDE[0]} #tag`),
    `${OUTSIDE[1]} ${OUTSIDE[2]}`,
    b("www.e.fr"),
  ),
  line("the later of two open marks is the one that closes", "*a *b*", "*a ", em("*", "b")),
  line("a mark another one closes over stays text", "**a *b** c*", b("a *b"), " c*"),
  line(
    "an emoji and a number in italic",
    "*\u{1F600} ok* *15 %*",
    em("*", "\u{1F600} ok"),
    " ",
    em("*", "15 %"),
  ),
  line("code with a longer fence and with padding", "``a`b`` `` `c` ``", c("a`b"), " ", c("`c`")),
  line(
    "a named link",
    "See [the page](https://e.fr/a?b=1&c=2#d).",
    "See ",
    link("https://e.fr/a?b=1&c=2#d", ["the page"]),
    ".",
  ),
  line(
    "a named link whose address has brackets",
    "[a](https://e.fr/x_(y))",
    link("https://e.fr/x_(y)", ["a"]),
  ),
  line(
    "marks in the text of a link",
    "[**a** `b`](http://e.fr)",
    link("http://e.fr", [b("a"), " ", c("b")]),
  ),
  line(
    "an address in the text of a link is no second link",
    "[https://e.fr/a](https://e.fr/a)",
    link("https://e.fr/a", ["https://e.fr/a"]),
  ),
  line(
    "a bare address and the full stop behind it",
    "At https://e.fr/a.",
    "At ",
    url("https://e.fr/a"),
    ".",
  ),
  line(
    "a bare address in round brackets that has some of its own",
    "(see https://e.fr/a_(b)). Next",
    "(see ",
    url("https://e.fr/a_(b)"),
    "). Next",
  ),
  line(
    "bare addresses before a comma, a quotation mark, an ellipsis and in bold",
    'https://a.fr/b, "http://c.fr" «https://d.fr» https://e.fr… **https://f.fr/**',
    url("https://a.fr/b"),
    ', "',
    url("http://c.fr"),
    '" «',
    url("https://d.fr"),
    "» ",
    url("https://e.fr"),
    "… ",
    b(url("https://f.fr/")),
  ),
  line(
    "marks inside an address are part of it",
    "https://e.fr/a_b_c/*d*/~e?f=g*h",
    url("https://e.fr/a_b_c/*d*/~e?f=g*h"),
  ),
  line(
    "a scheme in capitals and a port",
    "HTTPS://E.fr:8443/A https://e.fr:443/",
    url("HTTPS://E.fr:8443/A"),
    " ",
    url("https://e.fr:443/"),
  ),
  line("letters beyond ASCII in the path", "https://e.fr/été", url("https://e.fr/été")),
  line(
    "a host the letters do not show",
    "https://é.fr/ http://2130706433/",
    url("https://é.fr/", "xn--9ca.fr"),
    " ",
    url("http://2130706433/", "127.0.0.1"),
  ),
  line(
    "a text that names another host",
    "[www.good.fr/login](https://evil.test/x)",
    link("https://evil.test/x", ["www.good.fr/login"], "evil.test"),
  ),
  line(
    "a text that names the host, with www or without it",
    "[e.fr](https://e.fr/) [e.fr](https://www.e.fr/) [www.E.fr:443/a](https://e.fr/)",
    link("https://e.fr/", ["e.fr"]),
    " ",
    link("https://www.e.fr/", ["e.fr"]),
    " ",
    link("https://e.fr/", ["www.E.fr:443/a"]),
  ),
  line(
    "a text that names another port of the host",
    "[e.fr:8443](https://e.fr/) [e.fr:443](http://e.fr/) [localhost:7857](http://localhost/) [e.fr:8](https://e.fr/) [e.fr:0443](https://e.fr/)",
    link("https://e.fr/", ["e.fr:8443"], "e.fr"),
    " ",
    link("http://e.fr/", ["e.fr:443"], "e.fr"),
    " ",
    link("http://localhost/", ["localhost:7857"], "localhost"),
    " ",
    link("https://e.fr/", ["e.fr:8"], "e.fr"),
    " ",
    link("https://e.fr/", ["e.fr:0443"]),
  ),
  line(
    "a text that names the port the link opens, and the host with a number behind it",
    "[e.fr:8443](https://e.fr:8443/) [e.fr:80](http://e.fr/) [e.fr\u20262026](https://e.fr/)",
    link("https://e.fr:8443/", ["e.fr:8443"]),
    " ",
    link("http://e.fr/", ["e.fr:80"]),
    " ",
    link("https://e.fr/", ["e.fr\u20262026"]),
  ),
  line(
    "a text that names a host above the one it opens",
    "[e.fr](https://a.e.fr/)",
    link("https://a.e.fr/", ["e.fr"], "a.e.fr"),
  ),
  line(
    "marks and code inside the name of another host",
    "[good.**fr**/login](https://evil.test/x) [good._fr_](https://evil.test) [good.`fr`](https://evil.test)",
    link("https://evil.test/x", ["good.", b("fr"), "/login"], "evil.test"),
    " ",
    link("https://evil.test", ["good.", em("_", "fr")], "evil.test"),
    " ",
    link("https://evil.test", ["good.", c("fr")], "evil.test"),
  ),
  ...LOOKALIKES.map(([name, text]) =>
    line(name, `[${text}](https://evil.test)`, link("https://evil.test", [text], "evil.test")),
  ),
  ...WORDS.map((text) =>
    line(
      `words that name no host: ${JSON.stringify(text)}`,
      `[${text}](https://evil.test)`,
      link("https://evil.test", [text]),
    ),
  ),
  line(
    "the host of the link behind a control character",
    "[goo\u0007d.fr](https://d.fr)",
    link("https://d.fr", ["goo\u0007d.fr"], "d.fr"),
  ),
  line("brackets around a link", "[[a](https://e.fr)]", "[", link("https://e.fr", ["a"]), "]"),
];

/** Lines that are text and nothing else (design D4, D5). */
export const LINES_PLAIN: ReadonlyArray<LineCase> = (
  [
    ["names with underscores", "snake_case_name and __init__.py and _private"],
    ["patterns of file names", "*.ts and *.js in src/**/*.ts, tests/*"],
    ["formulas", "2*3*4 = 24, a * b * c, 2**8, x ** y ** z"],
    ["arguments", "f(*args, **kwargs) and **kw, **kw2"],
    ["a mark with no partner", "**a and *b and _c and `d"],
    ["runs that are no mark", "***a*** __b__ ____ ****"],
    ["marks with white space inside", "** a ** * b * _ c _"],
    ["a mark in the middle of a word", "un**bold**ed a*b*c"],
    ["a mark that ends before a file extension", "*foo*.ts"],
    ["a mark behind a backslash", "\\*a* and \\**b** and \\`c` and \\[d](/e)"],
    ["backticks around nothing", "`` ` ` ```."],
    ["HTML", '<b>x</b> <img src="p.png" onerror="x()"> &amp; <!-- c -->'],
    ["an image", "![a](https://e.fr/p.png) ![](x.png)"],
    [
      "other addresses",
      "[x](javascript:alert(1)) [x](data:text/html,x) [x](//e.fr) [x](/a) [x](mailto:a@e.fr)",
    ],
    ["other schemes", "ftp://e.fr file:///etc javascript:alert(1) obsidian://open www.e.fr"],
    ["a scheme inside a word", "xhttps://e.fr éhttp://e.fr"],
    ["a scheme and nothing else", "https:// http://, https:///e.fr"],
    ["a reference and a footnote", "[a][b] [a] [^1] [[note]]"],
    ["a strike, a highlight and math", "~~a~~ ==b== $c$"],
  ] as const
).map(([name, text]) => line(name, text, text));

/** The encoded form of a code point's bytes. */
const encoded = (codePoint: number): string => encodeURIComponent(String.fromCodePoint(codePoint));

/** A letter that is drawn as nothing. */
const [FILLER] = codePointsMatching(/(?=\p{Default_Ignorable_Code_Point})\p{L}/u, 1);

/** Addresses that hide where they go or hold what no address holds: never a link (design D5). */
export const HOSTILE_ADDRESSES: ReadonlyArray<readonly [string, string]> = [
  ["a control character", "https://e.fr/a\u0007b"],
  ["a zero width space", "https://e.fr/a\u200bb"],
  ["a soft hyphen in the host", "https://e\u00advil.fr/"],
  ["a word joiner", "https://e.fr/\u2060x"],
  ["a letter no font shows", `https://e.fr/${FILLER}x`],
  ["a variation selector", "https://e.fr/\ufe0fx"],
  ["a tag character", "https://e.fr/\u{e0061}x"],
  ["a private character", "https://e.fr/\ue000"],
  ["half a character", "https://e.fr/\ud83d"],
  ...[0x61c, 0x200e, 0x200f, 0x202a, 0x202e, 0x2066, 0x2069].flatMap(
    (mark) =>
      [
        [`a direction mark U+${mark.toString(16)}`, `https://e.fr/${String.fromCodePoint(mark)}x`],
        [`an encoded direction mark U+${mark.toString(16)}`, `https://e.fr/${encoded(mark)}x`],
      ] as const,
  ),
  ["an encoded line feed", "https://e.fr/%0aSet-Cookie:x"],
  ["an encoded carriage return", "https://e.fr/%0D"],
  ["an encoded zero", "https://e.fr/%00"],
  ["an encoded delete", "https://e.fr/%7F"],
  ["an encoded next line", `https://e.fr/${encoded(0x85)}`],
  ["an encoded line separator", `https://e.fr/${encoded(0x2028)}`],
  ["an encoded mark behind a byte that is none", "https://e.fr/%ff%e2%80%ae"],
  ["a percent sign that encodes nothing", "https://e.fr/100%"],
  ["a percent sign before other letters", "https://e.fr/%zz"],
  ["a percent sign in the host", "https://e%2efr/"],
  ["a user name", "https://good.fr@evil.test/"],
  ["a user name and a password", "https://a:b@evil.test/"],
  ["a backslash", "https://good.fr\\@evil.test/"],
  ["a backslash in the path", "https://e.fr/a\\b"],
  ["a curly bracket", "https://e.fr/{x}"],
  ["a vertical line", "https://e.fr/a|b"],
  ["a caret", "https://e.fr/a^b"],
  ["a port that is none", "https://e.fr:x/"],
  ["a bracket in the host", "https://[e.fr/"],
  ["more than two thousand characters", `https://e.fr/${"a".repeat(2000)}`],
];

export const LINE_CASES: ReadonlyArray<LineCase> = [...LINES_MARKED, ...LINES_PLAIN];

/** The spans as one line again. */
export function joinDetailsSpans(spans: ReadonlyArray<PulseDetailsSpan>): string {
  return spans
    .map((span) => {
      if (span.kind === "text") return span.text;
      if (span.kind === "code") return `\`${span.text}\``;
      const text = joinDetailsSpans(span.spans);
      if (span.kind === "strong") return `**${text}**`;
      if (span.kind === "emphasis") return `${span.mark}${text}${span.mark}`;
      return span.bare ? text : `[${text}](${span.target})`;
    })
    .join("");
}

/** Texts built from a fixed seed out of words, markers, numbers and white space. */
export function generatedDetails(count: number, seed = 11): string[] {
  const atoms = [
    "word",
    wordsOutsideLatin(1, 4, "lower")[0]!,
    RTL[0]!,
    "1)",
    "2)",
    "3)",
    "1.",
    "2.",
    "10.",
    "-",
    "*",
    "•",
    "1.5",
    "v2.",
    "(a)",
    "x",
    " ",
    " ",
    "  ",
    "\t",
    "\n",
    "\n",
    "\n\n",
    "\r\n",
    "\u2028",
    "\u2029",
    "\u00a0",
    "\u0085",
    "<b>",
    "[a](b)",
    // The marks of change pulse-short-titles.
    "\n  ",
    "\n    ",
    "\n  - ",
    "\n      1) ",
    "\n```\n",
    "\n> ",
    "\n# ",
    "\n| a | b |\n|---|:-:|\n| ",
    "|",
    "**",
    "_",
    "`",
    "``",
    "\\",
    "$",
    "~",
    "=",
    ">",
    "#",
    "(",
    ")",
    "]",
    "!",
    "https://e.fr/a",
    "[a b](https://e.fr/c)",
    "[g.fr](http://e.fr)",
  ];
  let state = seed;
  const next = (bound: number): number => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 16) % bound;
  };
  return Array.from({ length: count }, () =>
    Array.from({ length: 1 + next(24) }, () => atoms[next(atoms.length)]!).join(
      next(3) === 0 ? "" : " ",
    ),
  );
}
