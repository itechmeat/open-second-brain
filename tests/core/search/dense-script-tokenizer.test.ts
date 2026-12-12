import { describe, expect, test } from "bun:test";

import {
  expandTextForDenseScriptFts,
  tokenizeDenseScriptText,
} from "../../../src/core/search/dense-script-tokenizer.ts";
import { ideographs } from "../../helpers/unicode-samples.ts";

// Ideographs (Unicode property Ideographic), built from the property: the
// tokenizer splits a run of them into bigrams, and keeps each single
// ideograph as a fallback token.
const [A, B, C, D, E, F] = ideographs(6) as [string, string, string, string, string, string];

describe("search tokens of a script written without word spaces", () => {
  test("preserves mixed ideograph and Latin token invariants", () => {
    const tokens = tokenizeDenseScriptText(`${A}${B}${C}apple${D}${E}`);

    expect(tokens).toContain(`${B}${C}`);
    expect(tokens).toContain("apple");
    expect(tokens).toContain(`${D}${E}`);
    expect(tokens).toContain(D);
    expect(tokens.indexOf("apple")).toBeLessThan(tokens.indexOf(`${D}${E}`));
  });

  test("returns whitespace tokens unchanged when no ideograph or syllable is present", () => {
    expect(tokenizeDenseScriptText("quick brown fox")).toEqual(["quick", "brown", "fox"]);
  });
});

describe("text expanded for the full-text index", () => {
  test("keeps original text and adds the search tokens of its ideographs", () => {
    const text = `${A}${B}${C}${D}${E}${F}`;
    const expanded = expandTextForDenseScriptFts(text);

    expect(expanded).toContain(text);
    expect(expanded).toContain(`${D}${E}`);
    expect(expanded).toContain(`${E}${F}`);
  });
});
