/**
 * The normalised title (task-board WP8 8.1; design D6.4.1, D7): the one
 * comparison form of a card title, used by the retry identity, the
 * equivalence, the echo check and the join rule. NFC, case folded,
 * whitespace collapsed, punctuation trimmed at the edges; no word lists and
 * no rule of one language, so a title in any script keeps its letters.
 */
import { describe, expect, test } from "bun:test";

import { normaliseTitle } from "../../../src/core/board/normalise.ts";
import {
  codePointsWhere,
  graphemeOfCodePoints,
  OUTSIDE_LATIN_LETTER,
  rightToLeftLetters,
  sentenceTerminalsBeyondAscii,
  wordsOutsideLatin,
} from "../../helpers/unicode-samples.ts";

/**
 * A lowercase letter outside the Latin script whose uppercase is more than
 * one code point and lowercases to other letters than itself: lower-casing
 * alone leaves it, case folding does not. Built from Unicode properties.
 */
const [LONG_UPPER] = codePointsWhere(
  (ch) =>
    /\p{Ll}/u.test(ch) &&
    OUTSIDE_LATIN_LETTER.test(ch) &&
    [...ch.toUpperCase()].length > 1 &&
    ch.toUpperCase().toLowerCase().normalize("NFC") !== ch,
  1,
);

describe("normaliseTitle", () => {
  test("two spellings of one title that differ in case and spacing normalise equal", () => {
    expect(normaliseTitle("Write the  migration notes")).toBe("write the migration notes");
    expect(normaliseTitle("write the migration notes")).toBe(
      normaliseTitle("Write the  migration notes"),
    );
  });

  test("NFC: a composed and a decomposed letter are one title", () => {
    const composed = "Café menu";
    const decomposed = "Café menu";
    expect(normaliseTitle(decomposed)).toBe(normaliseTitle(composed));
    expect(normaliseTitle(decomposed)).toBe("café menu");
  });

  test("case folding goes past lower-casing: a letter whose uppercase is longer and a ligature fold to their letters", () => {
    const folded = LONG_UPPER!.toUpperCase().toLowerCase();
    expect(normaliseTitle(`${LONG_UPPER} renew`)).toBe(normaliseTitle(`${folded} renew`));
    expect(normaliseTitle(`${LONG_UPPER!.toUpperCase()} RENEW`)).toBe(`${folded} renew`);
    expect(normaliseTitle("ﬁle the report")).toBe("file the report");
  });

  test("case folds in every cased script, not only Latin", () => {
    // Words of cased letters outside the Latin script, from two regions of
    // the code space, built from Unicode properties.
    for (const from of [0x80, 0x500]) {
      const [first, second] = wordsOutsideLatin(2, 4, "lower", from);
      const upper = `${first!.toUpperCase()} ${second!.toUpperCase()}`;
      expect(normaliseTitle(upper)).toBe(`${first} ${second}`);
      expect(normaliseTitle(upper)).toBe(normaliseTitle(`${first} ${second}`));
    }
  });

  test("whitespace of any kind collapses to one space and the ends are trimmed", () => {
    expect(normaliseTitle("  renew\tthe\n\npolicy now　 ")).toBe("renew the policy now");
  });

  test("punctuation is trimmed at the edges only; inner punctuation is kept", () => {
    expect(normaliseTitle("«Write the notes!»")).toBe("write the notes");
    expect(normaliseTitle("...renew insurance?")).toBe("renew insurance");
    expect(normaliseTitle("rewrite the parser, then the tests.")).toBe(
      "rewrite the parser, then the tests",
    );
    expect(normaliseTitle("todo: fix the build")).toBe("todo: fix the build");
  });

  test("no word lists: fillers, articles and prefixes stay words of the title", () => {
    expect(normaliseTitle("please write the notes")).not.toBe(normaliseTitle("write the notes"));
    expect(normaliseTitle("the report")).not.toBe(normaliseTitle("report"));
    expect(normaliseTitle("TODO write the notes")).toBe("todo write the notes");
  });

  test("titles in scripts without case keep every letter and mark", () => {
    // Built from Unicode properties: ideographs (a script written without
    // word spaces), caseless letters, right-to-left letters, and a caseless
    // letter with combining marks that compose no further; a sentence end
    // beyond ASCII is punctuation, trimmed at the end.
    const unspaced = wordsOutsideLatin(1, 7, "ideograph", 0x4e00)[0]!;
    const [caseless] = wordsOutsideLatin(1, 5, "caseless", 0x3041);
    expect(normaliseTitle(unspaced)).toBe(unspaced);
    expect(normaliseTitle(`${unspaced}${caseless}`)).toBe(`${unspaced}${caseless}`);
    for (const stop of sentenceTerminalsBeyondAscii(4)) {
      expect(normaliseTitle(`${unspaced}${stop}`)).toBe(unspaced);
    }
    const rtl = rightToLeftLetters(12);
    const [a, b, c] = [rtl.slice(0, 4), rtl.slice(4, 8), rtl.slice(8)].map((w) => w.join(""));
    expect(normaliseTitle(`${a} ${b} ${c}`)).toBe(`${a} ${b} ${c}`);
    expect(normaliseTitle(`${a}  ${b}`)).toBe(`${a} ${b}`);
    const marked = graphemeOfCodePoints(3);
    const [next] = wordsOutsideLatin(1, 3, "caseless", 0x900);
    expect(normaliseTitle(`${marked}${next} ${marked}`)).toBe(`${marked}${next} ${marked}`);
  });

  test("symbols are not punctuation: a title that ends in a currency or an emoji keeps it", () => {
    expect(normaliseTitle("pay 5 $")).toBe("pay 5 $");
    expect(normaliseTitle("ship it 🚀")).toBe("ship it 🚀");
  });

  test("a title of punctuation and spaces only normalises to the empty string", () => {
    expect(normaliseTitle(" !?… ")).toBe("");
  });
});
