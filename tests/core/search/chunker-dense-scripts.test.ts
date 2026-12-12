/**
 * Scripts written without spaces between words must be measured per
 * character, or a whole paragraph counts as one "word" and lands in a
 * single chunk that an embedding provider rejects as oversized (issue
 * #186). And whatever the script, no chunk may exceed `maxTokens` -
 * overlap included.
 *
 * The chunker keys its per-character rule on code point ranges, so the
 * samples are built from Unicode properties in the regions it reads:
 * ideographs, caseless letters at and above U+0E01, U+3041 and U+AC00
 * (scripts written without word spaces), and letters outside the Latin
 * script below U+0E00 (scripts written with word spaces).
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { test, expect } from "bun:test";

import { chunkMarkdown, type ChunkOptions } from "../../../src/core/search/chunker.ts";
import { CORPUS_OPTION_SETS, spaceSeparatedCorpus } from "../../helpers/chunker-corpus.ts";
import {
  caselessLetters,
  codePointsMatching,
  ideographs,
  rightToLeftLetters,
  sentenceTerminalsBeyondAscii,
  wordsOutsideLatin,
} from "../../helpers/unicode-samples.ts";

/** The sentence end of the region U+3000 (one the chunker breaks after). */
const [SENTENCE_END] = sentenceTerminalsBeyondAscii(1, 0x3000) as [string];

/**
 * The first code points of the two regions of the code space that hold
 * ideographs: the first above U+0080 (from U+3400), and the first from
 * U+4E00.
 */
const IDEOGRAPH_REGIONS = [0x80, 0x4e00] as const;

/** Thirty ideographs: a sentence of a script written without word spaces. */
const IDEOGRAPH_SENTENCE = ideographs(30).join("");

/** A single paragraph of ideographs with no whitespace and no line breaks. */
function ideographParagraph(chars: number, punctuate: boolean, from = 0x80): string {
  const sentence = from === 0x80 ? IDEOGRAPH_SENTENCE : ideographs(30, from).join("");
  let out = "";
  while (out.length < chars) out += sentence + (punctuate ? SENTENCE_END : "");
  return out.slice(0, chars);
}

/**
 * A word of caseless letters from U+0E01 (a script written without word
 * spaces), every second letter carrying the first combining mark of that
 * region.
 */
function markedUnspacedWord(): string {
  const letters = caselessLetters(20, 0xe01);
  const [mark] = codePointsMatching(/\p{Mn}/u, 1, 0xe01) as [string];
  return letters.map((l, i) => (i % 2 === 1 ? l + mark : l)).join("");
}

function allWithinCap(text: string, opts: Required<ChunkOptions>): void {
  const r = chunkMarkdown(text, "doc", opts);
  for (const c of r.chunks) {
    expect(c.tokenCount).toBeLessThanOrEqual(opts.maxTokens);
  }
}

/** Every chunk's content, overlap-free, with line breaks removed. */
function bodyText(text: string, opts: ChunkOptions): string {
  return chunkMarkdown(text, "doc", { ...opts, overlapTokens: 0 })
    .chunks.map((c) => c.content)
    .join("")
    .replace(/\n/g, "");
}

test("a paragraph of 9,004 ideographs is split into chunks within the cap", () => {
  for (const from of IDEOGRAPH_REGIONS) {
    const text = ideographParagraph(9004, false, from);
    const r = chunkMarkdown(text, "doc");
    expect(r.chunks.length).toBeGreaterThan(1);
    for (const c of r.chunks) expect(c.tokenCount).toBeLessThanOrEqual(800);
    // Nothing is lost: the bodies, without overlap, rebuild the paragraph.
    expect(bodyText(text, {})).toBe(text);
  }
});

test("each ideograph is measured as its own token", () => {
  for (const from of IDEOGRAPH_REGIONS) {
    const four = ideographs(4, from).join("");
    const r = chunkMarkdown(four, "doc");
    expect(r.chunks[0]?.tokenCount).toBe(4);
    // Mixed text: the Latin word keeps counting as one word.
    const mixed = chunkMarkdown(`${four.slice(0, 2)} sqlite ${four.slice(2)}`, "doc");
    expect(mixed.chunks[0]?.tokenCount).toBe(2 + 1 + 2);
  }
});

test("a long paragraph of a script written without word spaces breaks after its sentence end", () => {
  // Ideographs alternating with caseless letters from U+3041, closed by the
  // sentence end of the region U+3000.
  const ideo = ideographs(14);
  const caseless = caselessLetters(14, 0x3041);
  const sentence = ideo.map((ch, i) => ch + caseless[i]).join("") + SENTENCE_END;
  const text = sentence.repeat(120);
  const r = chunkMarkdown(text, "doc", { maxTokens: 200, minTokens: 50, overlapTokens: 0 });
  expect(r.chunks.length).toBeGreaterThan(1);
  for (const c of r.chunks) {
    expect(c.tokenCount).toBeLessThanOrEqual(200);
    expect(c.content.endsWith(SENTENCE_END)).toBe(true);
  }
});

test("ideographs above U+FFFF count once each and are never split", () => {
  // Two UTF-16 code units per ideograph.
  const astral = ideographs(500, 0x20000);
  let text = "";
  for (let i = 0; i < 3000; i++) text += astral[i % 500];
  const r = chunkMarkdown(text, "doc", { maxTokens: 100, minTokens: 10, overlapTokens: 30 });
  expect(r.chunks.length).toBeGreaterThan(1);
  for (const c of r.chunks) {
    expect(c.tokenCount).toBeLessThanOrEqual(100);
    // No lone surrogate at either end of a chunk.
    expect(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(c.content)).toBe(false);
    expect([...c.content.replace(/\n/g, "")].length).toBe(c.tokenCount);
  }
  expect(bodyText(text, { maxTokens: 100, minTokens: 10 })).toBe(text);
});

test("a combining mark after a letter of a script written without word spaces stays with that letter", () => {
  const text = markedUnspacedWord().repeat(200);
  const r = chunkMarkdown(text, "doc", { maxTokens: 64, minTokens: 8, overlapTokens: 16 });
  expect(r.chunks.length).toBeGreaterThan(1);
  for (const c of r.chunks) {
    expect(c.tokenCount).toBeLessThanOrEqual(64);
    for (const line of c.content.split("\n")) expect(/^\p{M}/u.test(line)).toBe(false);
  }
});

test("scripts outside Latin written with word spaces keep counting words, not letters", () => {
  // Cased letters outside Latin and right-to-left letters, all below U+0E00.
  const cased = wordsOutsideLatin(4, 5, "lower");
  const rtl = rightToLeftLetters(20);
  const rtlWords = [0, 1, 2, 3].map((i) => rtl.slice(i * 5, i * 5 + 5).join(""));
  const text = `${rtlWords[0]} ${rtlWords[1]} ${rtlWords[2]}. ${cased[0]} ${cased[1]} ${cased[2]}. ${cased[3]} ${rtlWords[3]}`;
  const r = chunkMarkdown(text, "doc");
  expect(r.chunks[0]?.tokenCount).toBe(text.split(" ").length);
  // A long note in such a script is not fragmented letter by letter.
  const [word] = wordsOutsideLatin(1, 3, "lower") as [string];
  const long = Array.from({ length: 400 }, (_, i) => `${word}${i}`).join(" ");
  const chunks = chunkMarkdown(long, "doc", { maxTokens: 800, minTokens: 100, overlapTokens: 100 });
  expect(chunks.chunks.length).toBe(1);
  expect(chunks.chunks[0]?.tokenCount).toBe(400);
});

// ── the cap invariant ────────────────────────────────────────────────────

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pieces of the generated documents, one per region the chunker reads. */
const UNSPACED_SENTENCE = (() => {
  const ideo = ideographs(8);
  const caseless = caselessLetters(8, 0x3041);
  return ideo.map((ch, i) => ch + caseless[i]).join("") + SENTENCE_END;
})();
const SPACED_UNSPACED_SENTENCE = wordsOutsideLatin(4, 3, "caseless", 0xac00).join(" ") + ".";
const MARKED_UNSPACED_WORD = markedUnspacedWord().slice(0, 18);
const RIGHT_TO_LEFT_NOTE = (() => {
  const rtl = rightToLeftLetters(16);
  return `${rtl.slice(0, 4).join("")} ${rtl.slice(4, 8).join("")}, ${rtl.slice(8, 12).join("")} ${rtl.slice(12).join("")}`;
})();

const PIECES = [
  () => ideographParagraph(40, true),
  () => UNSPACED_SENTENCE,
  () => SPACED_UNSPACED_SENTENCE,
  () => MARKED_UNSPACED_WORD,
  () => String.fromCodePoint(0x20000, 0x2a6d6, 0x2b740),
  () => "the quick brown fox jumps over the lazy dog",
  () => RIGHT_TO_LEFT_NOTE,
  () => "emoji 🙂👍🏽 and café",
];

/** A deterministic mixed-script document: headings, lists, code, one-line walls. */
function generatedDocument(seed: number): string {
  const rand = mulberry32(seed);
  const pick = () => PIECES[Math.floor(rand() * PIECES.length)]!();
  const blocks: string[] = [];
  if (seed % 3 === 0)
    blocks.push(
      `---\ntitle: ${pick()}\nsummary: ${Array.from({ length: 60 }, pick).join("")}\n---`,
    );
  const count = 3 + Math.floor(rand() * 12);
  for (let b = 0; b < count; b++) {
    const kind = rand();
    const len = 1 + Math.floor(rand() * (rand() < 0.3 ? 300 : 20));
    const run = () => Array.from({ length: len }, pick).join(rand() < 0.5 ? "" : " ");
    if (kind < 0.15) blocks.push(`## ${run().slice(0, 400)}`);
    else if (kind < 0.3)
      blocks.push(Array.from({ length: 1 + (len % 6) }, () => `- ${run()}`).join("\n"));
    else if (kind < 0.4) blocks.push("```\n" + run() + "\n" + run() + "\n```");
    else blocks.push(Array.from({ length: 1 + (len % 4) }, run).join("\n"));
  }
  return blocks.join("\n\n");
}

for (const overlapTokens of [0, 100]) {
  test(`no chunk exceeds maxTokens (overlap ${overlapTokens}) over generated mixed-script documents`, () => {
    for (let seed = 1; seed <= 40; seed++) {
      const text = generatedDocument(seed);
      allWithinCap(text, { maxTokens: 800, minTokens: 100, overlapTokens });
      allWithinCap(text, {
        maxTokens: 150,
        minTokens: 20,
        overlapTokens: Math.min(overlapTokens, 60),
      });
    }
  });
}

test("overlap alone never pushes a chunk over the cap", () => {
  // Long single-line paragraphs: the old overlap took a whole line "whatever
  // it costs" and prepended it, so the next chunk started over budget.
  const line = Array.from({ length: 700 }, (_, i) => `w${i}`).join(" ");
  const text = `${line}\n\n${line}\n\n${line}`;
  allWithinCap(text, { maxTokens: 800, minTokens: 100, overlapTokens: 100 });
  const r = chunkMarkdown(text, "doc", { maxTokens: 800, minTokens: 100, overlapTokens: 100 });
  // Overlap is still carried, just bounded: chunk two opens with the tail of chunk one.
  expect(r.chunks[1]?.content.startsWith("w600 ")).toBe(true);
});

// ── the space-separated path is unchanged ────────────────────────────────

interface BaselineEntry {
  readonly options: number;
  readonly doc: number;
  readonly withinCap: boolean;
  readonly digest: string;
}

test("space-separated notes chunk exactly as before the fix", () => {
  const baseline = JSON.parse(
    readFileSync(
      join(import.meta.dir, "../../fixtures/chunker/space-separated-baseline.json"),
      "utf8",
    ),
  ) as { entries: BaselineEntry[] };
  const corpus = spaceSeparatedCorpus();
  let pinned = 0;
  for (const e of baseline.entries) {
    const opts = CORPUS_OPTION_SETS[e.options]!;
    const r = chunkMarkdown(corpus[e.doc]!, `note-${e.doc}`, opts);
    const digest = createHash("sha256").update(JSON.stringify(r.chunks)).digest("hex");
    if (e.withinCap) {
      // Output that already respected the cap is byte-identical, hashes and all.
      expect({ doc: e.doc, options: e.options, digest }).toEqual({
        doc: e.doc,
        options: e.options,
        digest: e.digest,
      });
      pinned++;
    } else {
      // Output that broke the cap changes, and now respects it.
      for (const c of r.chunks) expect(c.tokenCount).toBeLessThanOrEqual(opts.maxTokens);
    }
  }
  expect(pinned).toBeGreaterThan(50);
});
