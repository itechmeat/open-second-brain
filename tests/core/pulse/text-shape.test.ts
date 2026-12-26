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
import { caselessLetters, codePointsOf, codePointsWhere } from "../../helpers/unicode-samples.ts";

/**
 * The letters that are default-ignorable (General Category L and the
 * Unicode property Default_Ignorable_Code_Point), built from those
 * properties: a summary of them alone shows nothing.
 */
const IGNORABLE_LETTERS = codePointsWhere(
  (ch) => /\p{L}/u.test(ch) && /\p{Default_Ignorable_Code_Point}/u.test(ch),
  4,
);

/** Visible caseless letters of the block that holds the first default-ignorable letter. */
const VISIBLE_BESIDE_IGNORABLE = caselessLetters(
  2,
  IGNORABLE_LETTERS[0]!.codePointAt(0)! & ~0xff,
).join("");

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

/** The plain texts of several lines. */
const MARKDOWN: ReadonlyArray<readonly [PulseTextKind, number]> = [
  ["details", PULSE_DETAILS_MAX],
  ["answer", PULSE_ANSWER_MAX],
];

describe("limits", () => {
  test("the limits are those of the spec", () => {
    expect(PULSE_SUMMARY_MAX).toBe(120);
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

  test("a summary of 120 emoji passes and 121 fails", () => {
    expect(textProblem("summary", EMOJI.repeat(120))).toBeNull();
    expect(textProblem("summary", EMOJI.repeat(121))?.field).toBe("summary");
  });

  test("a refused long summary is told in one sentence where the rest belongs (change pulse-short-titles)", () => {
    expect(textProblem("summary", "x".repeat(121))?.message).toBe(
      "summary must hold 1 to 120 characters (it holds 121): keep only the essence in it and put the rest into details",
    );
    // An empty one has no rest, and no other field is given the advice.
    expect(textProblem("summary", "")?.message).toBe(
      "summary must hold 1 to 120 characters (it holds 0)",
    );
    expect(textProblem("meanwhile", "x".repeat(201))?.message).toBe(
      "meanwhile must hold 1 to 200 characters (it holds 201)",
    );
  });

  test("a quotation in a summary is no reason to refuse it: names stand in quotation marks", () => {
    expect(textProblem("summary", 'Merged: the change "Short titles" and «Notes»')).toBeNull();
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

describe("a summary holds a visible character (change pulse-notices)", () => {
  test.each([
    ["one space", " "],
    ["a tab", "\t"],
    ["a no-break space", " "],
    ["three spaces", "   "],
    ["a mix of spaces", " \t   "],
    ["a zero-width space", "​"],
    ["a combining grapheme joiner", "\u034F"],
    ["a variation selector", "\uFE0F"],
    ...IGNORABLE_LETTERS.map(
      (letter) => [`the default-ignorable letter ${codePointsOf(letter)}`, letter] as const,
    ),
    ["a tag character", "\u{E0061}"],
    ["a supplementary variation selector", "\u{E0100}"],
    [
      "a mix of default-ignorable characters",
      `\u034F\uFE0F${IGNORABLE_LETTERS.join("")}\u{E0061}\u{E0100}`,
    ],
  ])("a summary of %s is refused naming summary", (_name, blank) => {
    expect(textProblem("summary", blank)).toEqual({
      field: "summary",
      message: "summary must hold a visible character",
    });
  });

  test("the refusal names the field it is given", () => {
    expect(textProblem("summary", "  ", "--summary")).toEqual({
      field: "--summary",
      message: "--summary must hold a visible character",
    });
  });

  test("a summary of one visible character is accepted, also with white space around it", () => {
    expect(textProblem("summary", ".")).toBeNull();
    expect(textProblem("summary", "  .  ")).toBeNull();
    expect(textProblem("summary", EMOJI)).toBeNull();
  });

  test.each(["ok\uFE0F", "👩\u200D💻", VISIBLE_BESIDE_IGNORABLE])(
    "a visible summary %s permits default-ignorable characters beside its text",
    (summary) => expect(textProblem("summary", summary)).toBeNull(),
  );

  test("a summary of no character and of too many keep their refusals", () => {
    expect(textProblem("summary", "")?.message).toContain("1 to 120");
    expect(textProblem("summary", " ".repeat(121))?.message).toContain("1 to 120");
  });

  test.each(["details", "answer", "meanwhile", "reason", "checkpoint", "label", "line"] as const)(
    "%s keeps its rule: white space only is accepted",
    (kind) => {
      expect(textProblem(kind, " ")).toBeNull();
      expect(textProblem(kind, " \t ")).toBeNull();
    },
  );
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

/** A fenced code block holding `lines` lines. */
function fence(lines: number, marker = "```"): string {
  return [marker, ...Array.from({ length: lines }, (_, i) => `line ${i}`), marker].join("\n");
}

describe("details and answers are plain text", () => {
  // No Markdown contract: whatever a line holds is recorded, and the page
  // writes it as literal text (tests/core/view/pulse-render.test.ts).
  test.each([
    ["an ATX heading", "Intro\n\n## Plan\n\ntext"],
    ["an image", "see ![x](y.png) here"],
    ["a reference image and its definition", "see ![x][r]\n\n[r]: https://example.com/p.png"],
    ["an HTML tag", "first<br>second"],
    ["an HTML comment", "a <!-- note --> b"],
    ["a fenced code block of 21 lines", fence(21)],
    ["two fenced code blocks", `${fence(2)}\n\ntext\n\n${fence(2)}`],
    ["a table of 11 rows", table(11, 3)],
    ["two tables", `${table(2, 2)}\n\ntext\n\n${table(2, 2)}`],
    ["a heading in a quote", "> # Title"],
    ["a comparison without spaces", "Check if x<y before merging"],
    ["an image tag split over two lines", "see\n<img\nsrc=x>"],
  ])("%s is recorded", (_name, text) => {
    expect(textProblem("details", text)).toBeNull();
    expect(textProblem("answer", text)).toBeNull();
  });

  test.each(MARKDOWN)("%s of 1500 characters passes and 1501 is refused", (kind, max) => {
    expect(max).toBe(1500);
    expect(textProblem(kind, "x".repeat(1500))).toBeNull();
    const past = textProblem(kind, "x".repeat(1501));
    expect(past?.field).toBe(kind);
    expect(past?.message).toContain("1500");
  });

  test("a non-string and a private region are still refused", () => {
    expect(textProblem("details", 5)?.field).toBe("details");
    expect(textProblem("answer", "<private>x</private>")?.field).toBe("answer");
    expect(textProblem("details", "x\ny\nz")).toBeNull();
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
