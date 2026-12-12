import { describe, expect, test } from "bun:test";

import {
  astralLetters,
  capitalised,
  caselessLetters,
  casedLettersOutsideLatin,
  codePointsMatching,
  codePointsOf,
  composedLetterOutsideLatin,
  graphemeOfCodePoints,
  ideographs,
  letterWithLastingMark,
  lettersOutsideLatin,
  OUTSIDE_LATIN_LETTER,
  rightToLeftLetters,
  sentenceTerminalsBeyondAscii,
  wordsOutsideLatin,
} from "./unicode-samples.ts";

const graphemes = (text: string): number =>
  [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].length;

describe("samples built from Unicode properties", () => {
  test("letters outside the Latin script are letters, none of them Latin, and NFC keeps them", () => {
    const letters = lettersOutsideLatin(12);
    expect(new Set(letters).size).toBe(12);
    for (const ch of letters) {
      expect(/\p{L}/u.test(ch)).toBe(true);
      expect(/\p{Script=Latin}/u.test(ch)).toBe(false);
      expect(ch.normalize("NFC")).toBe(ch);
    }
  });

  test("cased pairs map both ways and carry no decomposition", () => {
    for (const { upper, lower } of casedLettersOutsideLatin(10)) {
      expect(OUTSIDE_LATIN_LETTER.test(upper)).toBe(true);
      expect(upper.toLowerCase()).toBe(lower);
      expect(lower.toUpperCase()).toBe(upper);
      expect(upper.normalize("NFD")).toBe(upper);
      expect(lower.normalize("NFKC")).toBe(lower);
    }
  });

  test("caseless letters and ideographs have no case", () => {
    for (const ch of [...caselessLetters(8), ...ideographs(8)]) {
      expect(ch.toUpperCase()).toBe(ch);
      expect(ch.toLowerCase()).toBe(ch);
      expect(OUTSIDE_LATIN_LETTER.test(ch)).toBe(true);
    }
    for (const ch of ideographs(8)) expect(/\p{Ideographic}/u.test(ch)).toBe(true);
    for (const ch of caselessLetters(8)) expect(/\p{Ideographic}/u.test(ch)).toBe(false);
  });

  test("words are distinct, of the asked length, and of the asked kind", () => {
    const lower = wordsOutsideLatin(3, 4);
    expect(new Set(lower).size).toBe(3);
    for (const w of lower) {
      expect([...w]).toHaveLength(4);
      expect(w.toLowerCase()).toBe(w);
      expect(w.toUpperCase()).not.toBe(w);
    }
    for (const w of wordsOutsideLatin(2, 3, "upper")) expect(w.toUpperCase()).toBe(w);
    for (const w of wordsOutsideLatin(2, 3, "caseless")) expect(w.toUpperCase()).toBe(w);
    const [word] = wordsOutsideLatin(1, 3);
    expect(capitalised(word!)).not.toBe(word);
    expect(capitalised(word!).toLowerCase()).toBe(word!);
  });

  test("a composed letter decomposes into a base and a mark, and NFC composes it back", () => {
    const { composed, decomposed } = composedLetterOutsideLatin();
    expect([...composed]).toHaveLength(1);
    expect([...decomposed].length).toBeGreaterThanOrEqual(2);
    expect(/\p{M}/u.test(decomposed)).toBe(true);
    expect(decomposed.normalize("NFC")).toBe(composed);
  });

  test("a letter with a lasting mark keeps both code points under NFC and NFKC, in one grapheme", () => {
    for (const from of [0x80, 0x900]) {
      const { base, mark, text } = letterWithLastingMark(from);
      expect(text).toBe(base + mark);
      expect(/\p{Mn}/u.test(mark)).toBe(true);
      expect(text.normalize("NFC")).toBe(text);
      expect(text.normalize("NFKC")).toBe(text);
      expect(graphemes(text)).toBe(1);
    }
  });

  test("a grapheme of several code points is one grapheme of distinct code points", () => {
    for (const n of [2, 3, 4]) {
      const g = graphemeOfCodePoints(n);
      expect([...g]).toHaveLength(n);
      expect(new Set(g).size).toBe(n);
      expect(graphemes(g)).toBe(1);
      expect(g.normalize("NFC")).toBe(g);
    }
  });

  test("astral letters take two code units each", () => {
    for (const ch of astralLetters(3)) {
      expect(ch).toHaveLength(2);
      expect([...ch]).toHaveLength(1);
      expect(OUTSIDE_LATIN_LETTER.test(ch)).toBe(true);
    }
  });

  test("sentence terminals are beyond ASCII and carry the property", () => {
    for (const ch of sentenceTerminalsBeyondAscii(5)) {
      expect(ch.codePointAt(0)!).toBeGreaterThan(0x7f);
      expect(/\p{Sentence_Terminal}/u.test(ch)).toBe(true);
    }
  });

  test("right-to-left letters come from the right-to-left range", () => {
    for (const ch of rightToLeftLetters(5)) {
      const cp = ch.codePointAt(0)!;
      expect(cp >= 0x590 && cp <= 0x8ff).toBe(true);
    }
  });

  test("the samples do not move: the first ones are fixed code points", () => {
    expect(codePointsOf(lettersOutsideLatin(2).join(""))).toBe("U+0370 U+0371");
    expect(codePointsOf(codePointsMatching(/\p{Sentence_Terminal}/u, 1).join(""))).toBe("U+0589");
    expect(() => codePointsMatching(/\p{Lu}/u, 1, 0x10fff0)).toThrow(/only 0 code points/u);
  });
});
