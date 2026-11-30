/**
 * The text limits of the pulse board (spec `pulse-board`, "Item
 * texts are bounded", "Answers, reasons, labels and work lines are
 * bounded", "An item has a closed kind and bounded text", "A text that
 * carries a private region is refused"): every limit at its edge and one
 * past it, counted in code points, each refusal naming its field.
 */
import { describe, expect, test } from "bun:test";

import {
  PULSE_ANSWER_MAX,
  PULSE_DETAILS_MAX,
  PULSE_LABEL_MAX,
  PULSE_LINE_MAX,
  PULSE_MEANWHILE_MAX,
  PULSE_REASON_MAX,
  PULSE_SUMMARY_MAX,
} from "../../../src/core/pulse/constants.ts";
import {
  isCalendarDate,
  linesProblem,
  textProblem,
  type PulseTextKind,
} from "../../../src/core/pulse/text-shape.ts";
import { textCarriesPrivateRegion } from "../../../src/core/store/private-region.ts";

const EMOJI = "\u{1F600}";

/** One-line texts and their limits. */
const ONE_LINE: ReadonlyArray<readonly [PulseTextKind, number]> = [
  ["summary", PULSE_SUMMARY_MAX],
  ["meanwhile", PULSE_MEANWHILE_MAX],
  ["reason", PULSE_REASON_MAX],
  ["checkpoint", PULSE_LABEL_MAX],
  ["label", PULSE_LABEL_MAX],
  ["line", PULSE_LINE_MAX],
];

/** Texts in the Markdown shape of details. */
const MARKDOWN: ReadonlyArray<readonly [PulseTextKind, number]> = [
  ["details", PULSE_DETAILS_MAX],
  ["answer", PULSE_ANSWER_MAX],
];

describe("limits", () => {
  test("the limits are those of the spec", () => {
    expect(PULSE_SUMMARY_MAX).toBe(400);
    expect(PULSE_DETAILS_MAX).toBe(1500);
    expect(PULSE_ANSWER_MAX).toBe(1500);
    expect(PULSE_MEANWHILE_MAX).toBe(200);
    expect(PULSE_REASON_MAX).toBe(400);
    expect(PULSE_LABEL_MAX).toBe(60);
    expect(PULSE_LINE_MAX).toBe(200);
  });

  test.each([...ONE_LINE, ...MARKDOWN])(
    "%s passes at its limit and fails one past it",
    (kind, max) => {
      expect(textProblem(kind, "x".repeat(max))).toBeNull();
      const past = textProblem(kind, "x".repeat(max + 1));
      expect(past?.field).toBe(kind);
      expect(past?.message).toContain(String(max));
    },
  );

  test.each([...ONE_LINE, ...MARKDOWN])("%s counts code points", (kind, max) => {
    expect(textProblem(kind, EMOJI.repeat(max))).toBeNull();
    expect(textProblem(kind, EMOJI.repeat(max + 1))?.field).toBe(kind);
  });

  test("a summary of 400 emoji passes and 401 fails", () => {
    expect(textProblem("summary", EMOJI.repeat(400))).toBeNull();
    expect(textProblem("summary", EMOJI.repeat(401))?.field).toBe("summary");
  });

  test.each([...ONE_LINE, ...MARKDOWN])("%s refuses an empty text and a non-string", (kind) => {
    expect(textProblem(kind, "")?.field).toBe(kind);
    expect(textProblem(kind, 5)?.field).toBe(kind);
    expect(textProblem(kind, null)?.field).toBe(kind);
  });

  test.each(ONE_LINE)("%s refuses a line break", (kind) => {
    expect(textProblem(kind, "a\nb")?.field).toBe(kind);
    expect(textProblem(kind, "a\rb")?.field).toBe(kind);
  });

  test.each(MARKDOWN)("%s takes several paragraphs", (kind) => {
    expect(textProblem(kind, "first\r\n\r\nsecond\nthird")).toBeNull();
  });

  test("a refusal names the field it is given", () => {
    expect(textProblem("answer", "x".repeat(1501), "--note")?.field).toBe("--note");
    expect(textProblem("reason", "a\nb", "--reason")?.field).toBe("--reason");
  });
});

describe("key", () => {
  test.each(["deploy-approval", "a", "0x", "a".repeat(64), "1-2-3"])("%s passes", (key) => {
    expect(textProblem("key", key)).toBeNull();
  });

  test.each(["", "-a", "A", "a_b", "a b", "a".repeat(65), "café"])("%s fails", (key) => {
    expect(textProblem("key", key)?.field).toBe("key");
  });
});

describe("dates", () => {
  test.each(["2026-02-28", "2024-02-29", "2026-12-31", "2026-01-01"])("%s is a date", (date) => {
    expect(isCalendarDate(date)).toBe(true);
    expect(textProblem("date", date, "deadline")).toBeNull();
    expect(textProblem("date", date, "keep_until")).toBeNull();
  });

  test.each(["2026-02-30", "2026-2-1", "2025-02-29", "2026-13-01", "2026-00-10", "20260228", ""])(
    "%s is refused naming the field",
    (date) => {
      expect(isCalendarDate(date)).toBe(false);
      expect(textProblem("date", date, "deadline")?.field).toBe("deadline");
      expect(textProblem("date", date, "keep_until")?.field).toBe("keep_until");
    },
  );
});

/** A Markdown table of `rows` lines (the header counted) and `cols` columns. */
function table(rows: number, cols: number): string {
  const cells = (label: string): string =>
    `| ${Array.from({ length: cols }, (_, i) => `${label}${i}`).join(" | ")} |`;
  const lines = [cells("h"), `|${Array.from({ length: cols }, () => " --- ").join("|")}|`];
  for (let r = 1; r < rows; r++) lines.push(cells(`r${r}c`));
  return lines.join("\n");
}

/** The table of `table` with every line behind `prefix` (a quote marker). */
function quotedTable(rows: number, cols: number, prefix = "> "): string {
  return table(rows, cols)
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

/** The table of `table` in a list item: the header after the marker, the rest indented under it. */
function listedTable(rows: number, cols: number): string {
  const [header, ...rest] = table(rows, cols).split("\n");
  return [`- ${header}`, ...rest.map((line) => `  ${line}`)].join("\n");
}

/** A fenced code block holding `lines` lines. */
function fence(lines: number, marker = "```"): string {
  return [marker, ...Array.from({ length: lines }, (_, i) => `line ${i}`), marker].join("\n");
}

describe("details shape", () => {
  test.each([
    ["an ATX heading", "Intro\n\n## Plan\n\ntext"],
    ["an ATX heading of one mark", "# Plan"],
    ["a setext heading with =", "Plan\n===="],
    ["a setext heading with -", "Plan\n----"],
    ["an image", "see ![x](y.png) here"],
    ["a line break tag", "first<br>second"],
    ["a closing tag", "text</div>"],
    ["an HTML comment", "a <!-- note --> b"],
    ["two fenced code blocks", `${fence(2)}\n\ntext\n\n${fence(2)}`],
    ["a code block of 21 lines", fence(21)],
    ["a tilde code block of 21 lines", fence(21, "~~~")],
    [
      "an unclosed code block of 21 lines",
      ["```", ...Array.from({ length: 21 }, () => "x")].join("\n"),
    ],
    ["a table of 11 rows", table(11, 3)],
    ["a table of 7 columns", table(3, 7)],
    ["two tables", `${table(2, 2)}\n\ntext\n\n${table(2, 2)}`],
    // Headings inside a container block: CommonMark renders them as headings.
    ["a heading in a quote", "> # Title"],
    ["a heading in a list item", "- ## Title"],
    ["a heading in a numbered list item", "1. # Title"],
    ["a heading in a nested quote", "> > ### Title"],
    ["a setext heading in a quote", "> foo\n> ==="],
    // A shallower paragraph line is a lazy continuation: the paragraph keeps its depth.
    ["a setext heading in a quote after a lazy continuation line", "> foo\nbar\n> ==="],
    ["a dash underline in a quote after a lazy continuation line", "> foo\nbar\n> ---"],
    ["a setext heading in a nested quote after a lazy line", ">> foo\n> bar\n>> ==="],
    // Reference-style images.
    ["a reference-style image", "see ![x][ref]\n\n[ref]: https://example.com/p.png"],
    ["a collapsed reference image", "see ![x][]\n\n[x]: https://example.com/p.png"],
    ["a shortcut reference image", "see ![x]\n\n[x]: https://example.com/p.png"],
    // A header row and a delimiter row of unequal cells are no table: a setext heading.
    ["a pipe line over a one-cell delimiter", "a | b\n---"],
    // A table inside a container block is a table: its row limit applies.
    ["a quoted table of 12 rows", quotedTable(12, 3)],
    ["a quoted table of 7 columns", quotedTable(3, 7)],
    ["a table of 12 rows in a list item", listedTable(12, 3)],
    ["a table of 12 rows in a nested quote", quotedTable(12, 3, "> > ")],
  ])("%s fails", (_name, details) => {
    expect(textProblem("details", details)?.field).toBe("details");
    expect(textProblem("answer", details)?.field).toBe("answer");
  });

  test.each([
    ["paragraphs", "First paragraph.\n\nSecond paragraph."],
    ["a list", "- one\n- two\n- three"],
    ["a numbered list", "1. one\n2. two"],
    ["bold", "a **bold** word"],
    ["inline code holding a tag", "use `<b>` for bold"],
    ["a code block of 20 lines", fence(20)],
    ["a code block holding a tag and a heading", "```\n<div>\n## not a heading\n```"],
    ["a 3x3 table", table(3, 3)],
    ["a 10x6 table", table(10, 6)],
    ["a quoted table of 3 rows", quotedTable(3, 3)],
    ["a quoted table of 10 rows", quotedTable(10, 3)],
    ["a table of 3 rows in a list item", listedTable(3, 3)],
    // A comparison, also one whose less-than sign ends a line or has no
    // spaces: only a tag complete on one line is refused.
    ["a comparison split over two lines", "a <\nb and c > d"],
    ["a comparison across lines", "Check if x<y before merging\nOtherwise a > b fails"],
    ["a loop condition and an arrow across lines", "Loop while i<n\n\nUpgrade path: v1 -> v2"],
    ["a comparison and a menu path across lines", "Check if x<y\n\nSee Settings > Privacy"],
    ["a less-than sign before a space at a line end", "x <\ny"],
    ["a digit after a less-than sign at a line end", "x <3\ny"],
    ["a less-than sign at a line end in a quote", "> a <\n> b"],
    ["a comparison without spaces", "Check if x<y before merging"],
    ["two comparisons", "Requires a<b and b<c"],
    ["a loop condition", "Loop while i<n"],
    ["a count below a limit", "Count is n<max_retries"],
    ["a comparison with a sum", "Note: a<b+1"],
    ["an exclamation mark after a less-than sign", "Wait: a<! b"],
    ["a tag left open at the text end", "x <b"],
    ["a tag start no later line closes", "x <b\ny"],
    ["a tag start closed only inside a code block", "x <b\n```\ny > z\n```"],
    // A tag split over lines is not checked: the page writes every agent
    // text escaped, so it cannot become markup there.
    ["an image tag split over two lines", "see\n<img\nsrc=x>"],
    ["a tag opened in a list item and closed on the next line", "- x <b\n  class=x> more"],
    ["a tag opened at a line end in a table row", `${table(2, 2)}\n| <img | b |\n| src=x> | b |`],
    ["a thematic break after a blank line", "text\n\n---\n\nmore"],
    ["a comparison", "a < b and c > d"],
    ["a quote", "> quoted text\n> more"],
    ["a list item holding a hash", "- item #2"],
    ["a link", "see [the docs](https://example.com)"],
    // A line that changes quote depth from the paragraph above underlines nothing.
    ["a thematic break in a quote after a paragraph", "text\n> ---"],
    ["equals signs after a quoted paragraph", "> foo\n==="],
    ["a thematic break after a quoted paragraph", "> foo\n---"],
    ["equals signs in a nested quote after a quoted paragraph", "> foo\n> > ==="],
    ["equals signs as a lazy continuation line", "> foo\nbar\n==="],
    ["a thematic break after a lazy continuation line", "> foo\n===\n---"],
    [
      "a paragraph, a list and a small table",
      `Context for the decision.\n\n- first\n- second\n- third\n\n${table(3, 3)}`,
    ],
  ])("%s passes", (_name, details) => {
    expect(textProblem("details", details)).toBeNull();
    expect(textProblem("answer", details)).toBeNull();
  });
});

describe("private regions", () => {
  const SAMPLES = [
    "***PRIVATE***",
    "<private>x</private>",
    "an unclosed <private",
    "<PRIVATE note>",
  ];
  const FIELDS: ReadonlyArray<PulseTextKind> = [
    "summary",
    "details",
    "meanwhile",
    "reason",
    "answer",
    "checkpoint",
    "label",
    "line",
    "key",
  ];

  test.each(SAMPLES)("the store's predicate sees %s", (sample) => {
    expect(textCarriesPrivateRegion(sample)).toBe(true);
  });

  for (const field of FIELDS) {
    test.each(SAMPLES)(`${field} holding %s is refused naming it`, (sample) => {
      const problem = textProblem(field, `note ${sample}`);
      expect(problem?.field).toBe(field);
      if (field !== "key") expect(problem?.message).toContain("private");
    });
  }

  test("a verb flag holding a private region is refused naming the flag", () => {
    expect(textProblem("answer", "<private>the key</private>", "--note")?.field).toBe("--note");
  });

  test("<privateer> is no private region", () => {
    // Only the private predicate could refuse these one-line texts.
    expect(textProblem("reason", "the <privateer> ship")).toBeNull();
    expect(textProblem("summary", "the <privateer> ship")).toBeNull();
  });
});

describe("one-line texts rendered on the page", () => {
  // A summary, a meanwhile text and a work line take no Markdown rule at
  // write time: agents mention code in them, and the page writes every
  // agent text as literal text (tests/core/view/pulse-page.test.ts).
  test.each([["summary"], ["meanwhile"], ["line"]] as const)(
    "%s accepts text that looks like HTML or an image",
    (kind) => {
      for (const value of [
        "Fix Promise<void> return",
        "Map<string> keys",
        "Done![ok]",
        "Pick one ![](https://example.com/p.png?d=1)",
        'Pick one <img src="https://example.com/p.png">',
        "use `<b>` for bold",
        "a < b and c > d",
      ]) {
        expect(textProblem(kind, value)).toBeNull();
      }
    },
  );

  test("a work line that looks like an image passes", () => {
    expect(linesProblem({ recent: ["ok", "![](https://example.com/p.png)"] })).toBeNull();
  });
});

describe("work lines", () => {
  test("lines at their limits pass", () => {
    const line = "y".repeat(200);
    expect(linesProblem({ now: line, recent: [line, line, line], next: [line] })).toBeNull();
    expect(linesProblem({ now: null, recent: [], next: [] })).toBeNull();
    expect(linesProblem({})).toBeNull();
  });

  test("a line past its limit or with a break names its place", () => {
    expect(linesProblem({ now: "y".repeat(201) })?.field).toBe("lines.now");
    expect(linesProblem({ recent: ["ok", "a\nb"] })?.field).toBe("lines.recent[1]");
    expect(linesProblem({ next: ["<private>x</private>"] })?.field).toBe("lines.next[0]");
  });

  test("more than three recent or next lines is refused", () => {
    expect(linesProblem({ recent: ["a", "b", "c", "d"] })?.field).toBe("lines.recent");
    expect(linesProblem({ next: ["a", "b", "c", "d"] })?.field).toBe("lines.next");
  });
});
