/**
 * The normalised title (task-board WP8 8.1; design D6.4.1, D7): the one
 * comparison form of a card title, used by the retry identity, the
 * equivalence, the echo check and the join rule. NFC, case folded,
 * whitespace collapsed, punctuation trimmed at the edges; no word lists and
 * no rule of one language, so a title in any script keeps its letters.
 */
import { describe, expect, test } from "bun:test";

import { normaliseTitle } from "../../../src/core/board/normalise.ts";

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

  test("case folding goes past lower-casing: a sharp s and a ligature fold to their letters", () => {
    expect(normaliseTitle("STRASSE renovieren")).toBe(normaliseTitle("straße renovieren"));
    expect(normaliseTitle("ﬁle the report")).toBe("file the report");
  });

  test("case folds in every cased script, not only Latin", () => {
    expect(normaliseTitle("ՎԵՐԱԳՐԻՐ ՎԵՐԼՈՒԾԻՉԸ")).toBe("վերագրիր վերլուծիչը");
    expect(normaliseTitle("ΓΡΑΨΕ ΣΗΜΕΙΩΣΕΙΣ")).toBe(normaliseTitle("γραψε σημειωσεις"));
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
    // Japanese, Chinese, Arabic, Hebrew and Devanagari (with its vowel signs and virama).
    expect(normaliseTitle("移行メモを書く")).toBe("移行メモを書く");
    expect(normaliseTitle("写迁移说明。")).toBe("写迁移说明");
    expect(normaliseTitle("اكتب ملاحظات الترحيل")).toBe("اكتب ملاحظات الترحيل");
    expect(normaliseTitle("כתוב  הערות")).toBe("כתוב הערות");
    expect(normaliseTitle("माइग्रेशन नोट्स लिखें।")).toBe("माइग्रेशन नोट्स लिखें");
  });

  test("symbols are not punctuation: a title that ends in a currency or an emoji keeps it", () => {
    expect(normaliseTitle("pay 5 $")).toBe("pay 5 $");
    expect(normaliseTitle("ship it 🚀")).toBe("ship it 🚀");
  });

  test("a title of punctuation and spaces only normalises to the empty string", () => {
    expect(normaliseTitle(" !?… ")).toBe("");
  });
});
