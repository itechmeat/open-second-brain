/**
 * The table of details texts and the blocks they are drawn as (change
 * pulse-notices, design D6 "The details of an item as blocks"), shared by
 * the test of the pure function, the test that the page's script holds the
 * same function, and the tests of what the two pages draw.
 */
import type { PulseDetailsBlock } from "../../../../src/core/pulse/details-blocks.ts";
import { rightToLeftLetters, wordsOutsideLatin } from "../../../helpers/unicode-samples.ts";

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
 * item behind its marker, an item's further lines indented. What the
 * function cut away is white space only.
 */
export function joinDetailsBlocks(blocks: ReadonlyArray<PulseDetailsBlock>): string {
  return blocks
    .map((block) =>
      block.kind === "paragraph"
        ? block.lines.join("\n")
        : block.items.map((item) => `${item.marker} ${item.lines.join("\n    ")}`).join("\n"),
    )
    .join("\n\n");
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
