/**
 * The pulse page's renderer of record text (design D8; spec `pulse-page`
 * "Agent text on the page is literal"): ordinary punctuation written as
 * written, each fragment of the rule as one code span with its fence and
 * padding, every line-start case, the two kinds, details line by line
 * under `> `, and the page of scenario A8 read by a CommonMark renderer.
 *
 * The tables are in `tests/fixtures/pulse-render-cases.ts`.
 */
import { describe, expect, test } from "bun:test";

import { renderPulsePage } from "../../../src/core/view/pulse-page.ts";
import { renderPulseText } from "../../../src/core/view/pulse-render.ts";
import {
  A8_CONSTRUCTS,
  A8_SUMMARY,
  BACKSLASH_ATTACKS,
  DETAILS,
  FENCES,
  FRAGMENTS,
  HTML_BLOCK_OPENERS,
  LINE_START,
  NORMALISE,
  OBSIDIAN_ONLY,
  ORDINARY,
  SPLIT_CONSTRUCTS,
  codeSpansOf,
  commonMarkHtml,
  commonMarkNodes,
  delimiterRows,
  formedNodes,
  outsideSpans,
  pageItem,
  pageSnapshot,
  visibleText,
  withoutSpace,
  type RenderCase,
} from "../../fixtures/pulse-render-cases.ts";
import type { PulseSnapshot } from "../../../src/core/pulse/types.ts";

/** Each case as its own row, so a tuple case arrives as one argument. */
const rows = (cases: ReadonlyArray<RenderCase>): ReadonlyArray<readonly [RenderCase]> =>
  cases.map((c) => [c]);

/**
 * What a rendered field must hold, read by CommonMark: no node a record
 * may not form (details: their own quote alone), no table delimiter row,
 * no backslash outside a code span.
 */
const checkPlain = (shown: string, kind: "single-line" | "details"): void => {
  expect(formedNodes(shown)).toEqual(kind === "details" && shown !== "" ? ["block_quote"] : []);
  expect(delimiterRows(shown)).toEqual([]);
  expect(outsideSpans(shown)).not.toContain("\\");
};

const checkCase = (c: RenderCase, kind: "single-line" | "details" = "single-line"): void => {
  const shown = renderPulseText(c.text, kind);
  expect(shown).toBe(c.expected);
  checkPlain(shown, kind);
  // CommonMark reads the text as one paragraph (inside the quote for
  // details) whose text is the record's, line by line.
  const html = commonMarkHtml(shown);
  if (kind === "details") {
    expect(
      html === "" || /^<blockquote>\n(?:<p>[\s\S]*<\/p>\n)+<\/blockquote>\n$/u.test(html),
    ).toBe(true);
  } else {
    expect(html).toMatch(/^<p>[\s\S]*<\/p>\n$/u);
  }
  // The text the reader sees is the record's: its lines trimmed and joined.
  const expectedText =
    kind === "details"
      ? c.text
          .split(/\r\n|\r|\n|\u2028|\u2029/u)
          .map((line) => line.trim())
          .join("\n")
          .replace(/^\n+|\n+$/gu, "")
          // Paragraphs of the quote are separate tags: the blank line between them is not text.
          .replace(/\n{2,}/gu, "\n")
      : c.text.replace(/\s+/gu, " ").trim();
  expect(visibleText(html).trim()).toBe(expectedText);
};

describe("ordinary text", () => {
  test.each(rows(ORDINARY))("$name is written as it is", (c) => {
    expect(renderPulseText(c.text)).toBe(c.text);
    // CommonMark shows the characters as typed: no reference decoded, nothing formed.
    checkCase(c);
  });

  test("no backslash stands before ordinary punctuation", () => {
    for (const c of ORDINARY) expect(renderPulseText(c.text)).not.toContain("\\");
  });
});

describe("fragments", () => {
  for (const [group, cases] of FRAGMENTS) {
    describe(group, () => {
      test.each(rows(cases))("$name is one code span", (c) => {
        checkCase(c);
        // The spans are those of the expected text, and each fence is one
        // longer than the longest run of backticks inside its fragment.
        const spans = codeSpansOf(renderPulseText(c.text));
        expect(spans).toEqual(codeSpansOf(c.expected));
        for (const span of spans) {
          const inner = [...span.content.matchAll(/`+/gu)].map((run) => run[0]!.length);
          expect(span.fence).toBe(Math.max(0, ...inner) + 1);
        }
      });
    });
  }
});

describe("code spans", () => {
  test.each(rows(FENCES))("$name: the fence and the padding", (c) => {
    checkCase(c);
    const [span] = codeSpansOf(renderPulseText(c.text));
    const inner = Math.max(0, ...(c.text.match(/`+/gu) ?? []).map((run) => run.length));
    expect(span!.fence).toBe(inner + 1);
  });

  test("the fence is one longer than the longest inner run", () => {
    expect(renderPulseText("x ```a``b``` y")).toBe("x ```` ``` ````a``` `` ```b```` ``` ```` y");
  });

  test("fragments that touch each other share one span", () => {
    expect(renderPulseText("<b>`x`")).toBe("``<b>` ``x`` ` ``");
    expect(renderPulseText("**a**")).toBe("`**`a`**`");
  });

  test("a fragment that starts or ends with a backtick gets a space on that side", () => {
    expect(renderPulseText("`a` b")).toBe("`` ` ``a`` ` `` b");
    expect(renderPulseText("<b>`")).toBe("``<b>` ``");
  });
});

describe("line start", () => {
  test.each(rows(LINE_START))("$name", (c) => {
    checkCase(c);
  });

  test("a marker inside a line is not a line-start case", () => {
    expect(renderPulseText("a - i")).toBe("a - i");
    expect(renderPulseText("a # h")).toBe("a `#` h");
  });

  test("every details line is a line of its own for the rule", () => {
    const shown = renderPulseText("- first\n1. second\n> third", "details");
    expect(shown).toBe("> `-` first\n> `1.` second\n> `>` third");
  });

  test("a link reference definition is one code span at a line start only", () => {
    const shown = renderPulseText(
      "![x][r]\n[r]: http://e/p.png\nsee [r]: http://e here",
      "details",
    );
    expect(shown).toBe("> `![x][r]`\n> `[r]: http://e/p.png`\n> see `[r]`: `http://e` here");
    const html = commonMarkHtml(shown);
    expect(html).not.toMatch(/<a |<img /u);
    expect(html).toContain("[r]: http://e/p.png");
  });
});

describe("normalise", () => {
  test.each(rows(NORMALISE))("$name", (c) => {
    checkCase(c);
  });
});

describe("details", () => {
  test.each(rows(DETAILS))("$name", (c) => {
    checkCase(c, "details");
  });

  test("every line sits under the prefix the renderer owns", () => {
    const shown = renderPulseText("## Plan\n\n- first", "details");
    expect(shown.split("\n")).toEqual(["> `## `Plan", ">", "> `-` first"]);
    for (const line of shown.split("\n")) expect(line).toMatch(/^>(?: .*)?$/u);
  });

  test("details are not written through the single-line rule", () => {
    expect(renderPulseText("a\nb")).toBe("a b");
    expect(renderPulseText("a\nb", "details")).toBe("> a\n> b");
  });
});

describe("an HTML block opener at the start of a line", () => {
  test.each(HTML_BLOCK_OPENERS)("%s opens no block and swallows no line", (opener, written) => {
    checkCase(
      {
        name: opener,
        text: `${opener}\nKeep this visible.`,
        expected: `> ${written}\n> Keep this visible.`,
      },
      "details",
    );
    checkCase({ name: opener, text: opener, expected: written });
  });
});

describe("a backslash never escapes a delimiter the renderer writes", () => {
  test.each(BACKSLASH_ATTACKS.map((text) => [text] as const))("%j stays plain text", (text) => {
    for (const kind of ["single-line", "details"] as const) {
      const shown = renderPulseText(text, kind);
      checkPlain(shown, kind);
      // Every character of the record is visible, the backslashes included.
      expect(withoutSpace(visibleText(commonMarkHtml(shown)))).toBe(withoutSpace(text));
    }
  });

  test("a backslash before every fragment shares the fragment's code span", () => {
    const samples = [...FRAGMENTS.flatMap(([, cases]) => cases), ...LINE_START].map((c) => c.text);
    for (const sample of samples) {
      for (const run of ["\\", "\\\\", "\\\\\\"]) {
        const text = `${run}${sample}`;
        for (const kind of ["single-line", "details"] as const) {
          const shown = renderPulseText(text, kind);
          checkPlain(shown, kind);
          expect(withoutSpace(visibleText(commonMarkHtml(shown)))).toBe(withoutSpace(text));
        }
      }
    }
  });
});

/** A snapshot with every single-line record field set by `field` (by its slot) and the details. */
function filledPage(field: (slot: number) => string, details: string): PulseSnapshot {
  return pageSnapshot([
    {
      project: field(0),
      lines: { now: field(1), recent: [field(2)], next: [field(3)] },
      items: [
        pageItem(field(4), {
          agent: field(5),
          deadline: field(6),
          meanwhile: field(7),
          details,
        }),
        pageItem(field(9), {
          number: "2",
          state: "done",
          waiting: null,
          closed_at: "2026-11-02T09:30:00.000Z",
          answers: [
            { round: 1, text: field(10), authority: "human", at: "2026-11-02T09:30:00.000Z" },
          ],
        }),
      ],
    },
  ]);
}

/**
 * `value` with the same shape and plain words: `x` for each line that is
 * not blank. The line breaks of the board's one rule (a vertical tab, a
 * form feed and U+0085 among them) end a details line and are white space
 * in a field.
 */
const plainLike = (value: string): string =>
  value
    .split(/\r\n|[\n\v\f\r\u0085\u2028\u2029]/u)
    .map((line) => (line.trim() === "" ? "" : "x"))
    .join("\n");
const plainField = (value: string): string =>
  value.replaceAll("\u0085", " ").trim() === "" ? "" : "x";

/** The nodes of words: what a field may hold on the page, as text or code spans. */
const WORDS = new Set(["text", "code", "softbreak"]);
/** The nodes that load, link or swallow, whatever block they sit in. */
const LOADS = new Set(["link", "image", "html_inline", "html_block", "linebreak"]);

/** The structure of `markdown` read by CommonMark: every node but words. */
const structureOf = (markdown: string): string[] =>
  commonMarkNodes(markdown).filter((type) => !WORDS.has(type));

/**
 * The page of `snapshot` read by CommonMark holds the same structure as
 * the page of the same records with plain words, no node that loads,
 * links or swallows, no table delimiter row and no backslash outside a
 * code span.
 */
function checkPage(snapshot: PulseSnapshot, plain: PulseSnapshot): void {
  // The page's own generated-by comment is the one comment the page holds.
  const page = renderPulsePage(snapshot).replace(/^.*\n/u, "");
  expect(structureOf(page)).toEqual(structureOf(renderPulsePage(plain).replace(/^.*\n/u, "")));
  expect(commonMarkNodes(page).filter((type) => LOADS.has(type))).toEqual([]);
  expect(delimiterRows(page)).toEqual([]);
  expect(outsideSpans(page)).not.toContain("\\");
}

/** Markdown's characters and words that combine into constructs, for random text. */
const ATOMS: ReadonlyArray<string> = [
  "\\",
  "\\\\",
  "`",
  "```",
  "[",
  "]",
  "(",
  ")",
  "!",
  "<",
  ">",
  "/",
  "?",
  "&",
  "#",
  ";",
  "*",
  "_",
  "~",
  "=",
  "$",
  "$$",
  "%%",
  "|",
  ":",
  "-",
  ":--",
  "---",
  "+",
  "@",
  "^",
  "{",
  "}",
  '"',
  "'",
  ".",
  "1.",
  "x",
  "1",
  " ",
  " ",
  "\t",
  "\n",
  "\r",
  "\u2028",
  "\u2029",
  "\u0085",
  "\u00a0",
  "http://e",
  "//e/p.png",
  "a@b.co",
  "&copy;",
  "&#35;",
  "<?",
  "<!",
  "<!--",
  "[CDATA[",
  "div",
  "script",
  "[!note]",
  "[^1]",
];

describe("hostile record text on the whole page read by CommonMark", () => {
  const texts = [
    "\\%%![x](https://e/p.png)%%",
    "\\%%hello%% plain sentence *x*",
    "A \\: B",
    "Wait &copy; please.",
    "a | b\n:--- | ---:\nx | y",
    "<?x\nKeep this visible.",
    ...BACKSLASH_ATTACKS,
    ...HTML_BLOCK_OPENERS.map(([opener]) => `${opener}\nKeep this visible.`),
    ...DETAILS.map((c) => c.text),
  ];

  test.each(texts.map((text) => [text] as const))("%j in every field", (text) => {
    checkPage(
      filledPage(() => text, text),
      filledPage(() => plainField(text), plainLike(text)),
    );
  });

  test.each(SPLIT_CONSTRUCTS)("%j and %j in two fields of one line form nothing", (a, b) => {
    // The first half in the fields written first on a line (the agent,
    // the closed item's summary), the second half in the fields after it.
    const first = new Set([0, 1, 3, 5, 9]);
    const field = (slot: number): string => (first.has(slot) ? a : b);
    checkPage(
      filledPage(field, `${a}\n${b}`),
      filledPage((slot) => plainField(field(slot)), "x\nx"),
    );
  });

  test("random text of Markdown's characters in every field forms nothing", () => {
    // A fixed seed: the same texts on every run.
    let seed = 7;
    const next = (bound: number): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 16) % bound;
    };
    const randomText = (): string =>
      Array.from({ length: 1 + next(14) }, () => ATOMS[next(ATOMS.length)]!).join("");
    for (let round = 0; round < 300; round += 1) {
      const fields = Array.from({ length: 11 }, randomText);
      const details = `${randomText()}\n${randomText()}\n${randomText()}`;
      checkPage(
        filledPage((slot) => fields[slot]!, details),
        filledPage((slot) => plainField(fields[slot]!), plainLike(details)),
      );
    }
  });
});

describe("the page of scenario A8 read by CommonMark", () => {
  const summary = A8_SUMMARY;
  const details = '## Plan\n- first\n<img src="x">';
  const snapshot = pageSnapshot([
    {
      project: "<b> #p",
      lines: { now: "Ship *v2* per [the plan](http://e)", recent: ["50% %%done%%"] },
      items: [
        pageItem(summary, { details }),
        pageItem("Fix: the page (v2.2.1). See docs, please.", { number: "2" }),
      ],
    },
  ]);
  const page = renderPulsePage(snapshot);
  // The page's own generated-by comment is the one comment the page holds.
  const html = commonMarkHtml(page.replace(/^.*\n/u, ""));

  test("the ordinary summary is on the page exactly", () => {
    const line = page.split("\n").find((l) => l.includes("Fix: the page"));
    expect(line).toBe(
      "=2 open · question · blocked · agent-1 · since 2026-11-02: Fix: the page (v2.2.1). See docs, please.",
    );
    expect(page).not.toContain("\\");
  });

  test("every construct is fully visible as text", () => {
    const text = visibleText(html);
    for (const construct of [...A8_CONSTRUCTS, "`` `x` ``"]) {
      expect(text).toContain(construct);
    }
    expect(text).toContain("Ship *v2* per [the plan](http://e)");
    expect(text).toContain("50% %%done%%");
  });

  test("no link, image, list, heading, tag or comment forms from a record", () => {
    // The page's own tags only: one title, the group's heading and the
    // heading of the group outside projects, paragraphs (the item lines),
    // the details' quote, the two work lines' list and the code spans.
    const known = /<\/?(?:h1|h2|p|blockquote|code|ul|li)>/gu;
    expect(html.replace(known, "")).not.toMatch(/<[A-Za-z!/]/u);
    expect(html).not.toMatch(/<(?:a|img|h[4-6]|ol|script|style|div|b|i|em|strong)\b/u);
    expect(html).not.toContain("<!--");
    expect(html.match(/<h1>/gu)).toHaveLength(1);
    expect(html.match(/<h2>/gu)).toHaveLength(2);
    expect(html).not.toContain("<h3>");
    expect(html.match(/<li>/gu)).toHaveLength(2);
    // An Obsidian tag is a hash and a word outside any code span.
    expect(outsideSpans(page)).not.toMatch(/(?<![\w&])#[^\s#]/u);
  });

  test("every Obsidian-only construct sits inside a code span", () => {
    const spans = codeSpansOf(page).map((span) => span.content);
    for (const construct of OBSIDIAN_ONLY) {
      expect(spans).toContain(construct);
      expect(outsideSpans(page)).not.toContain(construct);
    }
  });

  test("no backslash stands before punctuation anywhere on the page", () => {
    expect(outsideSpans(page)).not.toContain("\\");
  });

  test("the details are shown line by line under the item", () => {
    const lines = page.split("\n");
    const at = lines.findIndex(
      (line) => line.startsWith("=1 ") && line.includes(": `[x](http://e)`"),
    );
    expect(at).toBeGreaterThan(0);
    expect(lines.slice(at + 1, at + 4)).toEqual([
      "> `## `Plan",
      "> `-` first",
      '> `<img src="x">`',
    ]);
  });

  test("the rule covers every record field on the page", () => {
    expect(page).toContain("## `<b>` `#p`");
    expect(outsideSpans(page.replace(/^.*\n/u, ""))).not.toContain("\\");
    expect(page).toContain("- now: Ship `*`v2`*` per `[the plan](http://e)`");
    expect(page).toContain("- recent: 50% `%%done%%`");
  });
});
