/**
 * The pulse page's renderer of record text (design D8; spec `pulse-page`
 * "Agent text on the page is literal"): ordinary punctuation written as
 * written, each fragment of the rule as one code span with its fence and
 * padding, every line-start case, the two kinds, details as blocks under
 * `> ` with the marks an author wrote (change pulse-short-titles, design
 * D6), and the page of scenario A8 read by a CommonMark renderer.
 *
 * The tables are in `tests/fixtures/pulse-render-cases.ts`.
 */
import { describe, expect, test } from "bun:test";

import {
  pulseDetailsBlocks,
  pulseDetailsSpans,
  type PulseDetailsBlock,
  type PulseDetailsSpan,
} from "../../../src/core/pulse/details-blocks.ts";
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
  RUN_BY_A_PLUGIN,
  SPLIT_CONSTRUCTS,
  codeAPluginRuns,
  codeSpansOf,
  commonMarkHtml,
  commonMarkNodes,
  commonMarkTree,
  delimiterRows,
  detailsTree,
  formedNodes,
  outsideSpans,
  pageItem,
  pageSnapshot,
  visibleText,
  withoutSpace,
  type RenderCase,
} from "../../fixtures/pulse-render-cases.ts";
import type { PulseSnapshot } from "../../../src/core/pulse/types.ts";
import {
  DETAILS_CASES,
  FULL_STOP,
  HOSTILE_ADDRESSES,
  LINE_CASES,
  OWNER_SHAPE,
  generatedDetails,
  joinDetailsBlocks,
} from "../pulse/fixtures/details-cases.ts";
import { pulseTextRenderer } from "../../../src/core/view/pulse-render.ts";
import { VIEW_PULSE } from "../../helpers/pulse-operations.ts";
import { renderPulsePage } from "../../helpers/pulse-page.ts";

/** A field a record holds, as the page shows it. */
const renderPulseText = pulseTextRenderer(VIEW_PULSE);

/** Each case as its own row, so a tuple case arrives as one argument. */
const rows = (cases: ReadonlyArray<RenderCase>): ReadonlyArray<readonly [RenderCase]> =>
  cases.map((c) => [c]);

/** `line` with the same marks and plain words: `x` for each run of text, `https://e.fr` for each address. */
const plainMarks = (spans: ReadonlyArray<PulseDetailsSpan>): string =>
  spans
    .map((span) => {
      if (span.kind === "text") return "x";
      if (span.kind === "code") return "`x`";
      if (span.kind === "strong") return `**${plainMarks(span.spans)}**`;
      if (span.kind === "emphasis") return `${span.mark}${plainMarks(span.spans)}${span.mark}`;
      return `[${plainMarks(span.spans)}](https://e.fr)`;
    })
    .join(" ");
const plainLine = (line: string): string => plainMarks(pulseDetailsSpans(line));

/**
 * `value`, details, with the same blocks and marks and plain words. What
 * the page draws for it is the frame the page owns.
 */
const plainLike = (value: string): string => {
  const plain = (block: PulseDetailsBlock): PulseDetailsBlock => {
    if (block.kind === "paragraph") return { ...block, lines: block.lines.map(plainLine) };
    if (block.kind === "heading") return { ...block, text: plainLine(block.text) };
    if (block.kind === "quote") return { ...block, blocks: block.blocks.map(plain) };
    if (block.kind === "code") {
      // Code a plugin would run is written line by line, on the plain page as well.
      const runs = RUN_BY_A_PLUGIN.test(block.lines.join("\n"));
      const line = (written: string) => (!runs ? "x" : written.trim() === "" ? "" : "= x");
      return { ...block, language: "", lines: block.lines.map(line) };
    }
    if (block.kind === "table") {
      // A row of dashes is one on the plain page as well.
      const row = (cells: ReadonlyArray<string>) =>
        cells.map((cell) => (/^:?-+:?$/u.test(cell) ? cell : plainLine(cell)));
      return { ...block, header: row(block.header), rows: block.rows.map(row) };
    }
    const items = block.items.map((item) => ({
      ...item,
      lines: item.lines.map(plainLine),
      ...(item.blocks === undefined ? {} : { blocks: item.blocks.map(plain) }),
    }));
    return { ...block, items } as PulseDetailsBlock;
  };
  return joinDetailsBlocks(pulseDetailsBlocks(value).map(plain));
};

/** Whether the board's reader finds a table in `value`, or a code block, whose lines stand as written. */
const mayHoldDashes = (value: string): boolean =>
  /table|code/u.test(kindsIn(pulseDetailsBlocks(value)));
const kindsIn = (blocks: ReadonlyArray<PulseDetailsBlock>): string =>
  blocks
    .map((block) => {
      if (block.kind === "quote") return kindsIn(block.blocks);
      if (block.kind !== "ordered" && block.kind !== "unordered") return block.kind;
      return block.items.map((item) => kindsIn(item.blocks ?? [])).join(" ");
    })
    .join(" ");

/**
 * What a rendered field must hold, read by CommonMark: no node a record
 * may not form (details: the blocks and marks the board's reader found,
 * each with its text, and nothing more), no table delimiter row the page
 * did not write, no backslash outside a code span.
 */
const checkPlain = (shown: string, kind: "single-line" | "details", text: string): void => {
  if (kind === "details") {
    expect({ text, tree: commonMarkTree(shown) }).toEqual({
      text,
      tree: detailsTree(text, { pulseDetailsBlocks, pulseDetailsSpans }),
    });
    for (const line of shown === "" ? [] : shown.split("\n")) expect(line).toMatch(/^>(?: .*)?$/u);
  } else expect(formedNodes(shown)).toEqual([]);
  if (kind === "single-line" || !mayHoldDashes(text)) expect(delimiterRows(shown)).toEqual([]);
  expect({ text, run: codeAPluginRuns(shown) }).toEqual({ text, run: [] });
  expect(outsideSpans(shown)).not.toContain("\\");
};

const checkCase = (c: RenderCase, kind: "single-line" | "details" = "single-line"): void => {
  const shown = renderPulseText(c.text, kind);
  expect(shown).toBe(c.expected);
  // CommonMark reads details as the blocks and marks of the record, with
  // the record's text in them.
  checkPlain(shown, kind, c.text);
  if (kind === "details") return;
  const html = commonMarkHtml(shown);
  expect(html).toMatch(/^<p>[\s\S]*<\/p>\n$/u);
  // The text the reader sees is the record's, trimmed and on one line.
  expect(visibleText(html).trim()).toBe(c.text.replace(/\s+/gu, " ").trim());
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
    expect(renderPulseText("<b>`x`")).toBe("`` <b>` ``x`` ` ``");
    expect(renderPulseText("**a**")).toBe("`**`a`**`");
  });

  test("a fragment that starts or ends with a backtick gets a space on both sides", () => {
    expect(renderPulseText("`a` b")).toBe("`` ` ``a`` ` `` b");
    expect(renderPulseText("<b>`")).toBe("`` <b>` ``");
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
    const shown = renderPulseText("+ first\n1.second\n> 3 rd\n1000. fourth", "details");
    expect(shown).toBe("> `+` first\n> 1.second\n> `>` 3 rd\n> `1000.` fourth");
  });

  test("a link reference definition is one code span at a line start only", () => {
    const shown = renderPulseText(
      "![x][r]\n[r]: http://e/p.png\nsee [r]: http://e here",
      "details",
    );
    // The reader takes the address out of the definition, so none forms.
    expect(shown).toBe("> `![x][r]`\n> `[r]: `<http://e/p.png>\n> see `[r]`: <http://e> here");
    expect(commonMarkHtml(shown)).not.toMatch(/<img /u);
    expect(renderPulseText("[r]: /p.png")).toBe("`[r]: /p.png`");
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
    expect(shown.split("\n")).toEqual(["> #### Plan", ">", "> - first"]);
    for (const line of shown.split("\n")) expect(line).toMatch(/^>(?: .*)?$/u);
  });

  test("details are not written through the single-line rule", () => {
    expect(renderPulseText("a\nb")).toBe("a b");
    expect(renderPulseText("a\nb", "details")).toBe("> a\n> b");
  });
});

describe("a long text is written in time that grows with its length", () => {
  // Records that arrive by sync have no upper limit; a search to the end
  // from every place would take seconds at this size.
  test.each([
    "[",
    "![",
    "[[",
    "`",
    "` `` ",
    "*a ",
    "https://e.fr/) ",
    "$a",
    "~a",
    "<!-",
    "|",
    "- a\n",
  ])("%j, over and over", (atom) => {
    const text = atom.repeat(100_000 / atom.length);
    const start = performance.now();
    renderPulseText(text);
    renderPulseText(text, "details");
    expect(performance.now() - start).toBeLessThan(1500);
  });

  // Slower rules pass at that length: four times the text takes them sixteen times as long.
  test.each(["[a](", "![a](", "[a][", `https://a.b${FULL_STOP}`])(
    "%j, over and over, at four times the length",
    (atom) => {
      const text = atom.repeat(400_000 / atom.length);
      const start = performance.now();
      renderPulseText(text);
      renderPulseText(text, "details");
      expect(performance.now() - start).toBeLessThan(2500);
    },
  );

  test("a code block a plugin would run, of many lines parted by empty ones", () => {
    const text = `\`\`\`\n=${"\n\nx".repeat(130_000)}\n\`\`\``;
    const start = performance.now();
    renderPulseText(text, "details");
    expect(performance.now() - start).toBeLessThan(2500);
  });
});

/** The lines the renderer writes for the details `text`. */
const shownAs = (text: string): string[] => renderPulseText(text, "details").split("\n");

describe("details as blocks inside the quote (change pulse-notices, D6)", () => {
  test("the owner's text shape: the intro, an empty quote line, then each option behind its number", () => {
    expect(shownAs(OWNER_SHAPE)).toEqual([
      "> Quelle forme doit prendre le rapport :",
      ">",
      "> 1. rester tel quel",
      "> 2. tenir sur une page",
      "> 3. être coupé en deux fichiers",
      "> 4. passer dans un tableau",
      "> 5. recevoir des graphiques",
      "> 6. attendre jusqu'à vendredi",
      "> 7. disparaître complètement. Écrivez le numéro et je continue.",
    ]);
  });

  test("an ordered item is its author's number and its text on a line of its own", () => {
    expect(shownAs("3) third\n7) seventh\n120. the last")).toEqual([
      "> 3. third",
      "> 7. seventh",
      "> 120. the last",
    ]);
    expect(commonMarkHtml(renderPulseText("3) third\n7) seventh", "details"))).toContain(
      '<ol start="3">',
    );
  });

  test("an unordered item is written with a dash, whatever marker its author wrote", () => {
    expect(shownAs("- a dash\n* a star\n• a bullet")).toEqual([
      "> - a dash",
      "> - a star",
      "> - a bullet",
    ]);
  });

  test("a further line of an item stands under the item's text", () => {
    expect(
      shownAs("1. Keep the key\n   it is in use\n12. Replace it\n   tell both\n- so\n  be it"),
    ).toEqual([
      "> 1. Keep the key",
      ">    it is in use",
      "> 12. Replace it",
      ">     tell both",
      ">",
      "> - so",
      ">   be it",
    ]);
  });

  test("an ordered block of one item is a paragraph, its further lines with it", () => {
    // A list needs two items: the author's text stands as written, so the
    // renderer writes its marker like any other record text.
    expect(shownAs("120. the last\n     more of it")).toEqual([
      "> `120.` the last",
      "> more of it",
    ]);
    expect(shownAs("1. 5 May 2026")).toEqual(["> `1.` 5 May 2026"]);
  });

  test("blocks are separated by one empty quote line, however many blank lines the author wrote", () => {
    expect(shownAs("one\ntwo\n\n\n\nthree\n- item\nfour")).toEqual([
      "> one",
      "> two",
      ">",
      "> three",
      ">",
      "> - item",
      ">",
      "> four",
    ]);
  });

  test("a list marker an author wrote is no backslash and no code span", () => {
    const shown = renderPulseText("Pick:\n1. one\n2) two\n- three\n* four", "details");
    expect(shown).not.toContain("\\");
    expect(codeSpansOf(shown)).toEqual([]);
  });

  test("an item holds its author's marks, and HTML and images stay literal", () => {
    const shown = renderPulseText(
      "- **bold** <b>x</b>\n\n1) [a](http://x) ![i](//e/p.png)\n   <script>",
      "details",
    );
    expect(shown.split("\n")).toEqual([
      "> - **bold** `<b>`x`</b>`",
      ">",
      "> `1)` [a](http://x) `![i](//e/p.png)`",
      "> `<script>`",
    ]);
    expect(commonMarkHtml(shown)).not.toMatch(/<(?:img|b|script)\b/u);
  });

  test("the start of an item's text opens no block inside the item", () => {
    const text = "- # h\n- - nested\n- 1. n\n- > q\n- ---\n1) + p\n   ===\n   ```";
    const shown = renderPulseText(text, "details");
    expect(shown.split("\n")).toEqual([
      "> - `# `h",
      "> - `-` nested",
      "> - `1.` n",
      "> - `>` q",
      "> - `---`",
      ">",
      // The one-item ordered block of the second part is a paragraph, so its
      // lines are the renderer's lines, the author's marker included.
      "> `1)` + p",
      "> &#61;&#61;&#61;",
      "> ```` ``` ````",
    ]);
    expect(formedNodes(shown)).toEqual([
      "block_quote",
      "list",
      "item",
      "item",
      "item",
      "item",
      "item",
    ]);
  });

  test.each(DETAILS_CASES.map((c) => [c.name, c.text] as const))(
    "%s: CommonMark finds the blocks and the text the reader found",
    (_name, text) => {
      checkPlain(renderPulseText(text, "details"), "details", text);
    },
  );

  test.each(LINE_CASES.map((c) => [c.name, c.line] as const))(
    "%s: CommonMark finds the marks the reader found, wherever the line stands",
    (_name, line) => {
      for (const text of [line, `- ${line}\n- x\n  - ${line}`, `# ${line}`, `> ${line}`]) {
        checkPlain(renderPulseText(text, "details"), "details", text);
      }
      const cell = line.replaceAll("|", "\\|");
      const table = `| x | ${cell} |\n|---|---|\n| ${cell} | x |`;
      checkPlain(renderPulseText(table, "details"), "details", table);
    },
  );

  test("generated texts of markers, numbers and marks form what the reader found", () => {
    for (const text of generatedDetails(3000, 23)) {
      checkPlain(renderPulseText(text, "details"), "details", text);
    }
  });

  test("no code on the page is a query or a script to a plugin, at any depth and in either kind", () => {
    const atoms = ["=", "$=", "$", "==", " ", "  ", "\t", "a", "|", "`", "``", "`= ", "`$=a` "]
      .concat(["\n", "\n\n", "\n```\n", "\n  ```\n", "\n- ", "\n  - ", "\n> ", "\n1. a\n2. "])
      .concat([
        "\n| a | b |\n|---|---|\n| ",
        "**",
        "_",
        "[a](https://e.fr/)",
        "https://e.fr/?a== ",
      ]);
    let state = 41;
    const next = (bound: number): number => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return (state >>> 16) % bound;
    };
    let seen = 0;
    for (let i = 0; i < 6000; i += 1) {
      const text = Array.from({ length: 2 + next(12) }, () => atoms[next(atoms.length)]!).join("");
      const summary = renderPulseText(text);
      expect({ text, run: codeAPluginRuns(summary) }).toEqual({ text, run: [] });
      const shown = renderPulseText(text, "details");
      checkPlain(shown, "details", text);
      if (shown.includes("&#61;")) seen += 1;
    }
    expect(seen).toBeGreaterThan(1000);
  });

  test("a code span shows the author's text and no space more", () => {
    // Two backticks around the text and a space on each side: what a reader takes away.
    for (const code of [
      "`abc",
      "abc`",
      "`abc`",
      "` abc",
      "abc `",
      " `abc",
      "abc` ",
      " a`b ",
      "`",
    ]) {
      const html = commonMarkHtml(renderPulseText(`x \`\` ${code} \`\` y`, "details"));
      const shown = [...html.matchAll(/<code>(.*?)<\/code>/gu)].map(([, text]) => text);
      expect({ code, shown }).toEqual({ code, shown: [code] });
    }
  });

  test("the signs of code a plugin would run stay visible, before the rest of the code", () => {
    const html = commonMarkHtml(renderPulseText("a `= 1 + 1` and $=dv.x()$ and ==b=="));
    expect(visibleText(html)).toBe("a `= 1 + 1` and $=dv.x()$ and ==b==");
    expect(visibleText(commonMarkHtml(renderPulseText("`  = 1`", "details"))).trim()).toBe("= 1");
  });

  test.each(HOSTILE_ADDRESSES.map(([name, address]) => [name, address] as const))(
    "%s: the page writes no link to it",
    (_name, address) => {
      const html = commonMarkHtml(renderPulseText(`[Good](${address}) ${address}`, "details"));
      expect(html).not.toMatch(/<a |<img /u);
    },
  );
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

/**
 * Every character of the record is visible, the backslashes included. In
 * details the marks its author wrote are none, which `checkPlain` tells
 * from the text; no backslash is a mark.
 */
const checkVisible = (shown: string, kind: "single-line" | "details", text: string): void => {
  const seen = withoutSpace(visibleText(commonMarkHtml(shown)));
  if (kind === "single-line") expect(seen).toBe(withoutSpace(text));
  else expect(seen.split("\\")).toHaveLength(text.split("\\").length);
};

describe("a backslash never escapes a delimiter the renderer writes", () => {
  test.each(BACKSLASH_ATTACKS.map((text) => [text] as const))("%j stays plain text", (text) => {
    for (const kind of ["single-line", "details"] as const) {
      const shown = renderPulseText(text, kind);
      checkPlain(shown, kind, text);
      checkVisible(shown, kind, text);
    }
  });

  test("a backslash before every fragment shares the fragment's code span", () => {
    const samples = [...FRAGMENTS.flatMap(([, cases]) => cases), ...LINE_START].map((c) => c.text);
    for (const sample of samples) {
      for (const run of ["\\", "\\\\", "\\\\\\"]) {
        const text = `${run}${sample}`;
        for (const kind of ["single-line", "details"] as const) {
          const shown = renderPulseText(text, kind);
          checkPlain(shown, kind, text);
          checkVisible(shown, kind, text);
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

/** `value`, a one-line field, with plain words; U+0085 is white space in a field. */
const plainField = (value: string): string =>
  value.replaceAll("\u0085", " ").trim() === "" ? "" : "x";

/** The nodes of words: what a field may hold on the page, as text or code spans. */
const WORDS = new Set(["text", "code", "softbreak"]);
/** The nodes that load or swallow, whatever block they sit in. */
const LOADS = new Set(["image", "html_inline", "html_block", "linebreak"]);

/** The structure of `markdown` read by CommonMark: every node but words. */
const structureOf = (markdown: string): string[] =>
  commonMarkNodes(markdown).filter((type) => !WORDS.has(type));

/**
 * The page of `snapshot` read by CommonMark holds the same structure as
 * the page of the same records with plain words (so a link stands only
 * where the reader of the details found one), no node that loads or
 * swallows, no table delimiter row but the page's own and no backslash
 * outside a code span.
 */
function checkPage(snapshot: PulseSnapshot, plain: PulseSnapshot): void {
  // The page's own generated-by comment is the one comment the page holds.
  const page = renderPulsePage(snapshot).replace(/^.*\n/u, "");
  expect(structureOf(page)).toEqual(structureOf(renderPulsePage(plain).replace(/^.*\n/u, "")));
  expect(commonMarkNodes(page).filter((type) => LOADS.has(type))).toEqual([]);
  expect(delimiterRows(page)).toEqual(delimiterRows(renderPulsePage(plain)));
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
  "[a](https://e.fr/?b=1)",
  "**",
  "**",
  "a b",
  "\n| a | b |\n|--|--|\n",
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
      filledPage((slot) => plainField(field(slot)), plainLike(`${a}\n${b}`)),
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

  test("no link, image, tag or comment forms from a record, and no heading or list but the details' own", () => {
    // The page's own tags only: one title, the group's heading and the
    // heading of the group outside projects, paragraphs (the item lines),
    // the details' quote, its heading and the list of its one list line, the
    // two work lines' list and the code spans.
    const known = /<\/?(?:h1|h2|h4|p|blockquote|code|ul|li)>/gu;
    expect(html.replace(known, "")).not.toMatch(/<[A-Za-z!/]/u);
    expect(html).not.toMatch(/<(?:a|img|h[56]|ol|script|style|div|b|i|em|strong)\b/u);
    expect(html).not.toContain("<!--");
    expect(html.match(/<h1>/gu)).toHaveLength(1);
    expect(html.match(/<h2>/gu)).toHaveLength(2);
    expect(html).not.toContain("<h3>");
    expect(html.match(/<li>/gu)).toHaveLength(3);
    expect(html).toContain("<blockquote>\n<h4>Plan</h4>\n<ul>\n<li>first</li>\n</ul>");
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

  test("the details are shown block by block under the item", () => {
    const lines = page.split("\n");
    const at = lines.findIndex(
      (line) => line.startsWith("=1 ") && line.includes(": `[x](http://e)`"),
    );
    expect(at).toBeGreaterThan(0);
    expect(lines.slice(at + 1, at + 6)).toEqual([
      "> #### Plan",
      ">",
      "> - first",
      ">",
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
