/**
 * The details of an item as blocks (change pulse-notices, design D6 "The
 * details of an item as blocks"; spec `pulse-web` "The details of an item
 * are drawn as paragraphs and lists"): one pure function from the text an
 * agent wrote to paragraphs, ordered lists that keep the author's numbers
 * and unordered lists, since change pulse-short-titles to tables, code,
 * headings, quotes and lists inside lists as well, and a second one from a
 * line to its marks and links. `web-details.test.ts` holds the page's
 * script to the same tables.
 */
import { describe, expect, test } from "bun:test";

import {
  pulseDetailsBlocks,
  pulseDetailsSpans,
  type PulseDetailsBlock,
  type PulseDetailsSpan,
} from "../../../src/core/pulse/details-blocks.ts";
import { PULSE_DETAILS_MAX } from "../../../src/core/pulse/constants.ts";
import { codePoints } from "../../../src/core/pulse/text-shape.ts";
import {
  DETAILS_EMPTY,
  DETAILS_KEPT,
  DETAILS_SPLIT,
  FULL_STOP,
  HOSTILE_ADDRESSES,
  CONTROL_LINKS,
  LINE_CASES,
  generatedDetails,
  joinDetailsBlocks,
  joinDetailsSpans,
  t,
  url,
} from "./fixtures/details-cases.ts";

/**
 * `text` without its white space (U+0085, a line break of the board's rule,
 * counts as one), a run of backticks counting as one of them.
 */
const packed = (text: string): string => text.replace(/[\s\u0085]+/gu, "").replace(/`+/gu, "`");

/** {@link packed} without what draws the tables and quotes of `blocks`, neither of which stands in a list. */
function comparable(text: string, blocks: ReadonlyArray<PulseDetailsBlock>): string {
  const all = blocks.flatMap((b) => (b.kind === "quote" ? [b, ...b.blocks] : [b]));
  const quoted = all.some((b) => b.kind === "quote") ? text.replaceAll(">", "") : text;
  return packed(all.some((b) => b.kind === "table") ? quoted.replace(/[|:\\-]+/gu, "") : quoted);
}

/** Every line of text the blocks hold, in order; code keeps its lines as written and a table its cells. */
const linesIn = (blocks: ReadonlyArray<PulseDetailsBlock>): string[] =>
  blocks.flatMap((block): string[] => {
    if (block.kind === "paragraph") return [...block.lines];
    if (block.kind === "heading") return [block.text];
    if (block.kind === "quote") return linesIn(block.blocks);
    if (block.kind === "code" || block.kind === "table") return [];
    return block.items.flatMap((item) => [...item.lines, ...linesIn(item.blocks ?? [])]);
  });
const linesOf = (text: string): string[] => linesIn(pulseDetailsBlocks(text));

/** A long option behind its number, as an agent writes one inline. */
const option = (n: number): string => `${n}) ${"élément ".repeat(12).trim()}`;

describe("pulseDetailsBlocks", () => {
  test.each(DETAILS_SPLIT.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    expect(pulseDetailsBlocks(c.text)).toEqual([...c.blocks]);
  });

  test.each(DETAILS_KEPT.map((c) => [c.name, c] as const))(
    "%s is not split: one block of one line",
    (_name, c) => {
      const blocks = pulseDetailsBlocks(c.text);
      expect(blocks).toEqual([...c.blocks]);
      expect(blocks).toHaveLength(1);
      expect(linesOf(c.text)).toHaveLength(1);
    },
  );

  test.each(DETAILS_EMPTY.map((c) => [c.name, c] as const))("%s is no block", (_name, c) => {
    expect(pulseDetailsBlocks(c.text)).toEqual([]);
  });

  test("a text of 1500 code points is read whole", () => {
    let text = "Que faut-il choisir :";
    for (let n = 1; codePoints(`${text} ${option(n)}`) <= PULSE_DETAILS_MAX; n += 1) {
      text = `${text} ${option(n)}`;
    }
    text = text.padEnd(PULSE_DETAILS_MAX, "é");
    expect(codePoints(text)).toBe(PULSE_DETAILS_MAX);
    const blocks = pulseDetailsBlocks(text);
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "ordered"]);
    expect(packed(joinDetailsBlocks(blocks))).toBe(packed(text));
  });
});

describe("every character of the text is in exactly one block, in order", () => {
  const texts = [
    ...DETAILS_SPLIT.map((c) => c.text),
    ...DETAILS_KEPT.map((c) => c.text),
    ...DETAILS_EMPTY.map((c) => c.text),
    ...generatedDetails(600),
  ];

  test("joining the blocks gives the text back, white space at the cuts aside", () => {
    for (const text of texts) {
      const blocks = pulseDetailsBlocks(text);
      expect({ text, joined: comparable(joinDetailsBlocks(blocks), blocks) }).toEqual({
        text,
        joined: comparable(text, blocks),
      });
    }
  });

  test("a line of a block is a run of the text, trimmed and never empty", () => {
    for (const text of texts) {
      for (const line of linesOf(text)) {
        expect({ text, line, whole: text.includes(line) }).toEqual({ text, line, whole: true });
        expect(line).toBe(line.trim());
        expect(line).not.toBe("");
        expect(line).not.toMatch(/[\n\v\f\r\u0085\u2028\u2029]/u);
      }
    }
  });

  test("the blocks of the joined text are the blocks of the text", () => {
    for (const c of DETAILS_SPLIT) {
      expect(pulseDetailsBlocks(joinDetailsBlocks(c.blocks))).toEqual([...c.blocks]);
    }
  });

  test("no block is empty and two paragraphs never touch without a cut", () => {
    for (const text of texts) {
      for (const block of pulseDetailsBlocks(text)) {
        if (block.kind === "paragraph") expect(block.lines.length).toBeGreaterThan(0);
        else if (block.kind === "quote") expect(block.blocks.length).toBeGreaterThan(0);
        else if (block.kind === "table") {
          for (const row of [block.align, ...block.rows]) {
            expect(row).toHaveLength(block.header.length);
          }
        } else if (block.kind === "ordered" || block.kind === "unordered") {
          expect(block.items.length).toBeGreaterThan(0);
          for (const item of block.items) expect(item.lines.length).toBeGreaterThan(0);
        }
      }
    }
  });
});

describe("the size of a table", () => {
  const table = (columns: number, rows: number, row = "|a".repeat(columns)): string =>
    ["|a".repeat(columns), "|-".repeat(columns), ...Array(rows).fill(row)].join("\n");
  const cellsOf = (blocks: ReadonlyArray<PulseDetailsBlock>): number =>
    blocks.reduce((sum, block) => {
      if (block.kind === "quote") return sum + cellsOf(block.blocks);
      return block.kind === "table" ? sum + block.header.length * (block.rows.length + 1) : sum;
    }, 0);

  test("a table of 30 rows and 8 columns is one, and so is one of 1000 cells", () => {
    expect(cellsOf(pulseDetailsBlocks(table(8, 30)))).toBe(248);
    expect(cellsOf(pulseDetailsBlocks(table(10, 99)))).toBe(1000);
  });

  test("a table of more cells is text, whole, and what follows it is read on", () => {
    const text = table(10, 100);
    expect(pulseDetailsBlocks(`${text}\n\n- b`)).toEqual([
      { kind: "paragraph", lines: text.split("\n") },
      { kind: "unordered", items: [{ marker: "-", lines: ["b"] }] },
    ]);
  });

  test("short rows count whole, and the tables of one text count together, those of a quote too", () => {
    expect(cellsOf(pulseDetailsBlocks(table(30, 40, "|a")))).toBe(0);
    const many = `${table(30, 15, "|a")}\n\n`.repeat(300);
    expect(cellsOf(pulseDetailsBlocks(many))).toBeLessThanOrEqual(1000);
    expect(cellsOf(pulseDetailsBlocks(many))).toBeGreaterThan(0);
    const quoted = `${"> a\n> \n".concat(table(30, 15, "|a").replace(/^/gmu, "> "))}\n\n`;
    expect(cellsOf(pulseDetailsBlocks(quoted.repeat(300)))).toBeLessThanOrEqual(1000);
  });
});

describe("pulseDetailsSpans", () => {
  test.each(LINE_CASES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    expect(pulseDetailsSpans(c.line)).toEqual([...c.spans]);
  });

  test("an empty line has no spans", () => {
    expect(pulseDetailsSpans("")).toEqual([]);
  });

  test.each(HOSTILE_ADDRESSES.map(([name, address]) => [name, address] as const))(
    "%s: no link opens it, named or bare",
    (_name, address) => {
      const links = (spans: ReadonlyArray<PulseDetailsSpan>): PulseDetailsSpan[] =>
        spans.filter((span) => span.kind !== "text");
      expect(links(pulseDetailsSpans(`See ${address} now`))).toEqual([]);
      expect(links(pulseDetailsSpans(`[x](${address})`))).toEqual([]);
      expect(joinDetailsSpans(pulseDetailsSpans(`[x](${address})`))).toBe(`[x](${address})`);
    },
  );

  test("a control character in the words of a link hides no host, and white space parts them", () => {
    const hostOf = (text: string) => pulseDetailsSpans(text).map((s) => "host" in s && s.host);
    for (const text of CONTROL_LINKS)
      expect({ text, host: hostOf(text) }).toEqual({ text, host: ["d.fr"] });
    expect(hostOf("[voir\td.fr](https://d.fr)")).toEqual([null]);
  });

  test("a link text nobody sees, or with a direction mark, hides no address", () => {
    for (const text of ["\u200b", " ", "a\u202eb"]) {
      expect(pulseDetailsSpans(`[${text}](https://e.fr)`)).toEqual([
        t(`[${text}](`),
        url("https://e.fr"),
        t(")"),
      ]);
    }
  });

  test("the marks joined again give the line back, for generated lines as well", () => {
    for (const line of generatedDetails(1500, 23).flatMap((text) => text.split("\n"))) {
      expect({ line, joined: packed(joinDetailsSpans(pulseDetailsSpans(line))) }).toEqual({
        line,
        joined: packed(line),
      });
    }
  });

  test("marks nest a few levels deep, however often they open", () => {
    const depth = (spans: ReadonlyArray<PulseDetailsSpan>): number =>
      Math.max(0, ...spans.map((s) => ("spans" in s ? 1 + depth(s.spans) : 0)));
    const open = "**a *b _c ".repeat(400);
    expect(depth(pulseDetailsSpans(`${open}d_ d* d**`))).toBe(3);
  });
});

/**
 * Reading grows with the length of the text and no faster: a record that
 * arrived by sync has no upper limit. Four times the text may take four
 * times as long; a rule that looks at the rest of the text from every
 * place would take sixteen times as long, seconds at this size.
 */
describe("a long text is read in time that grows with its length", () => {
  const LENGTH = 100_000;

  // Slower rules pass at that length: four times the text takes them sixteen times as long.
  test.each([`https://a.b${FULL_STOP}`, `[a](https://e.fr)${FULL_STOP}`, "a|b\n-|-\n", "-|-\n"])(
    "%j, over and over, at four times the length",
    (atom) => {
      const text = atom.repeat(Math.ceil((4 * LENGTH) / atom.length));
      const start = performance.now();
      for (const line of linesIn(pulseDetailsBlocks(text))) pulseDetailsSpans(line);
      pulseDetailsSpans(text);
      expect(performance.now() - start).toBeLessThan(2500);
    },
  );

  test.each(
    [
      "a",
      "[",
      "[a](",
      "[a](https://e.fr/(",
      "`",
      "` `` ",
      "`a``b",
      "*a ",
      "**a *b _c ",
      "a* ",
      "https://",
      "https://e.fr/) ",
      "https://e.fr/)))",
      "[\u2009\u2009\u2009](https://e.fr)",
      `[${":".repeat(300)}](https://e.fr) `,
      "(".repeat(50) + ")",
      "a.",
      "[a.a.a.](https://e.fr) ",
      "|",
      "|\n",
      "| a ",
      "a|b\n-|-\n",
      "```\n",
      "```\n````\n",
      "`".repeat(60) + "\n",
      "- a\n",
      "- a\n  1. b\n  c\n",
      "  - a\n    - b\n",
      "\t",
      "> a\n",
      "> > ",
      "# ",
      "1. ",
      "1)     ",
      "1 2 3 ",
      "\u00a0",
      "%",
      "https://e.fr/%",
      "\\|",
    ].map((atom) => [JSON.stringify(atom.slice(0, 24)), atom] as const),
  )("%s, over and over", (_name, atom) => {
    const text = atom.repeat(Math.ceil(LENGTH / atom.length));
    const start = performance.now();
    const read = (blocks: ReadonlyArray<PulseDetailsBlock>): void => {
      for (const line of linesIn(blocks)) pulseDetailsSpans(line);
    };
    read(pulseDetailsBlocks(text));
    pulseDetailsSpans(text);
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
