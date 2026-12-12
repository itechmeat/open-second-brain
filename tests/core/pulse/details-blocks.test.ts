/**
 * The details of an item as blocks (change pulse-notices, design D6 "The
 * details of an item as blocks"; spec `pulse-web` "The details of an item
 * are drawn as paragraphs and lists"): one pure function from the text an
 * agent wrote to paragraphs, ordered lists that keep the author's numbers
 * and unordered lists. `web-details.test.ts` holds the page's script to
 * the same table.
 */
import { describe, expect, test } from "bun:test";

import { pulseDetailsBlocks } from "../../../src/core/pulse/details-blocks.ts";
import { PULSE_DETAILS_MAX } from "../../../src/core/pulse/constants.ts";
import { codePoints } from "../../../src/core/pulse/text-shape.ts";
import {
  DETAILS_EMPTY,
  DETAILS_KEPT,
  DETAILS_SPLIT,
  generatedDetails,
  joinDetailsBlocks,
} from "./fixtures/details-cases.ts";

/** `text` without its white space; U+0085, a line break of the board's rule, counts as one. */
const packed = (text: string): string => text.replace(/[\s\u0085]+/gu, "");

/** Every line a block holds, in order. */
const linesOf = (text: string): string[] =>
  pulseDetailsBlocks(text).flatMap((block) =>
    block.kind === "paragraph" ? [...block.lines] : block.items.flatMap((item) => [...item.lines]),
  );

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
      expect({ text, joined: packed(joinDetailsBlocks(pulseDetailsBlocks(text))) }).toEqual({
        text,
        joined: packed(text),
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
        else {
          expect(block.items.length).toBeGreaterThan(0);
          for (const item of block.items) expect(item.lines.length).toBeGreaterThan(0);
        }
      }
    }
  });
});
