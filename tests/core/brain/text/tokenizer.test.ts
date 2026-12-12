import { describe, expect, test } from "bun:test";

import { estimateTokens } from "../../../../src/core/brain/text/tokenizer.ts";
import {
  astralLetters,
  codePointsWhere,
  graphemeOfCodePoints,
  ideographs,
  letterWithLastingMark,
  OUTSIDE_LATIN_LETTER,
  rightToLeftLetters,
  wordsOutsideLatin,
} from "../../../helpers/unicode-samples.ts";

// The heuristic is `ceil(utf8_bytes / 4)`, so tests assert language-
// agnostic invariants (determinism, monotonicity, non-zero on
// non-empty input) plus a handful of computed byte-based ground
// truths. No script-specific magic numbers - the implementation
// must not special-case any human language.

const utf8Len = (s: string) => new TextEncoder().encode(s).length;

// Samples built from Unicode properties, of one to four UTF-8 bytes a
// code point: words of letters outside the Latin script, ideographs, a
// letter with a combining mark, and letters NFKC rewrites (from U+FF61).
const IDEOGRAPHS = ideographs(3, 0x4e00).join("");
const RIGHT_TO_LEFT = rightToLeftLetters(5).join("");
const NFKC_REWRITES = codePointsWhere(
  (ch) => OUTSIDE_LATIN_LETTER.test(ch) && ch.normalize("NFKC") !== ch,
  3,
  0xff61,
).join("");

describe("estimateTokens", () => {
  test("empty input returns 0", () => {
    expect(estimateTokens("")).toBe(0);
  });

  test("matches ceil(utf8_bytes / 4) for ASCII", () => {
    const s = "Use imperative voice";
    expect(estimateTokens(s)).toBe(Math.ceil(utf8Len(s) / 4));
  });

  test("matches ceil(utf8_bytes / 4) for arbitrary multibyte scripts", () => {
    // No script is special-cased: the formula must hold for every
    // input, regardless of which scripts it mixes.
    const samples = [
      "Hello", // Latin ASCII
      "café au lait", // Latin extended (NFC)
      RIGHT_TO_LEFT, // right-to-left letters, two bytes each
      IDEOGRAPHS, // ideographs, three bytes each
      wordsOutsideLatin(1, 5, "caseless", 0xac00)[0]!, // caseless letters, three bytes each
      wordsOutsideLatin(1, 6, "lower")[0]!, // cased letters outside the Latin script
      letterWithLastingMark(0xe01).text, // a letter with a combining mark
      graphemeOfCodePoints(3), // one grapheme of three code points
      NFKC_REWRITES, // letters NFKC rewrites
      astralLetters(2).join(""), // letters of four bytes each
      "🦊🚀", // Emoji
      `Hello ${IDEOGRAPHS} ${RIGHT_TO_LEFT} 🦊`, // Mixed
    ];
    for (const s of samples) {
      expect(estimateTokens(s)).toBe(Math.ceil(utf8Len(s) / 4));
    }
  });

  test("non-empty input always yields at least one token", () => {
    const samples = ["a", IDEOGRAPHS[0]!, "🦊", " ", "."];
    for (const s of samples) {
      expect(estimateTokens(s)).toBeGreaterThanOrEqual(1);
    }
  });

  test("monotonic - concatenating strings can only grow the count", () => {
    const a = "alpha beta gamma";
    const b = " delta epsilon";
    expect(estimateTokens(a + b)).toBeGreaterThanOrEqual(estimateTokens(a));
  });

  test("deterministic across runs", () => {
    const sample = `The quick brown fox jumps over the lazy dog 123 #tag ${IDEOGRAPHS}`;
    expect(estimateTokens(sample)).toBe(estimateTokens(sample));
  });

  test("scales linearly with repetition", () => {
    const single = "word ";
    const x100 = single.repeat(100);
    // 100 repetitions of the same byte sequence yields exactly 100
    // times the byte count, so the heuristic is linear.
    expect(estimateTokens(x100)).toBe(Math.ceil(utf8Len(x100) / 4));
  });

  test("no special-case for any script - equal byte length yields equal count", () => {
    // Construct two inputs in different scripts that share a byte
    // length, then assert the heuristic ignores which script they
    // come from.
    const twoByteScript = wordsOutsideLatin(1, 6, "lower")[0]!;
    const len = utf8Len(twoByteScript);
    const ascii = "x".repeat(len);
    expect(utf8Len(ascii)).toBe(len);
    expect(len).toBe(2 * [...twoByteScript].length);
    expect(estimateTokens(twoByteScript)).toBe(estimateTokens(ascii));
  });
});
