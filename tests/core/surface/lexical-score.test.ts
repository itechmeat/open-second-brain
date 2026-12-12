import { test, expect } from "bun:test";

import { tokenize, scoreDescriptors } from "../../../src/core/surface/lexical-score.ts";
import type { SurfaceDescriptor } from "../../../src/core/surface/descriptor.ts";
import { ideographs } from "../../helpers/unicode-samples.ts";

/**
 * Ideographs from U+4E00, the block the bigram pass keys on, built from
 * the Unicode property Ideographic: a script written without word spaces.
 */
const [A, B, C, D, E, F, G, H, X, Y] = ideographs(10, 0x4e00) as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

function d(name: string, description: string, tags: string[] = []): SurfaceDescriptor {
  return Object.freeze({
    kind: "tool" as const,
    name,
    description,
    group: "test",
    tags: Object.freeze(tags),
  });
}

const CORPUS = [
  d("brain_search", "Hybrid keyword and semantic vault search.", ["search", "recall"]),
  d("brain_feedback", "Record one Brain taste signal into the inbox.", ["memory", "signal"]),
  d("vault_health", "Run vault, config, and plugin manifest health checks.", ["diagnostics"]),
  d("schema_inspect", "Inspect Brain schema vocabulary and graph.", ["schema"]),
];

test("tokenize lowercases, splits punctuation, drops 1-char tokens", () => {
  expect(tokenize("Hybrid keyword+semantic, X search!")).toEqual([
    "hybrid",
    "keyword",
    "semantic",
    "search",
  ]);
});

test("a run of ideographs longer than 2 chars also emits overlapping bigrams", () => {
  // Ideographs carry no spaces, so a query that ends in a run only matches
  // a skill trigger of that run if both share the run's bigrams.
  expect(tokenize(`${A}${B}${C}${D}`)).toEqual([
    `${A}${B}`,
    `${B}${C}`,
    `${C}${D}`,
    `${A}${B}${C}${D}`,
  ]);
});

test("a 2-char token of ideographs is kept whole without extra bigrams", () => {
  expect(tokenize(`${A}${B}`)).toEqual([`${A}${B}`]);
});

test("bigrams come only from the span of ideographs in a mixed token, not across the boundary", () => {
  // A spaceless mixed token of "gbrain" and two ideographs should share the
  // ideograph bigram with a query, but must NOT emit the cross-script
  // window of "n" and the first ideograph (inert noise that inflates term
  // frequency / document length).
  expect(tokenize(`gbrain${A}${B}`)).toEqual([`${A}${B}`, `gbrain${A}${B}`]);
});

test("a 2-char run of ideographs embedded in a longer mixed token still emits its bigram", () => {
  // Gated by the run of ideographs, not the total token length: the run
  // yields its bigram even though the token as a whole is > 2 chars of
  // mostly ASCII.
  expect(tokenize(`ab${A}${B}cd`)).toEqual([`${A}${B}`, `ab${A}${B}cd`]);
});

test("ASCII tokenization is unaffected by the ideograph bigram pass", () => {
  expect(tokenize("Hello World")).toEqual(["hello", "world"]);
});

test("bigram overlap of ideographs lets a spaceless query match a tag token", () => {
  const corpus = [
    d("doc_a", "documentation", [`${A}${B}${C}${D}`]),
    d("doc_b", "documentation", [`${E}${F}${G}${H}`]),
  ];
  const ranked = scoreDescriptors(`${X}${Y}${A}${B}${C}${D}`, corpus);
  expect(ranked).toHaveLength(1);
  expect(ranked[0]!.descriptor.name).toBe("doc_a");
});

test("query matching a description ranks that descriptor first", () => {
  const ranked = scoreDescriptors("semantic vault search", CORPUS);
  expect(ranked[0]!.descriptor.name).toBe("brain_search");
  expect(ranked[0]!.score).toBeGreaterThan(0);
});

test("a name-token match outranks a description-only match", () => {
  const corpus = [
    d("alpha_tool", "useful for searching widget catalogs", []),
    d("widget_tool", "a generic helper", []),
  ];
  const ranked = scoreDescriptors("widget", corpus);
  expect(ranked[0]!.descriptor.name).toBe("widget_tool");
});

test("zero-score descriptors are filtered out", () => {
  const ranked = scoreDescriptors("nonexistent-term-xyz", CORPUS);
  expect(ranked).toHaveLength(0);
});

test("empty query and empty corpus return empty rankings", () => {
  expect(scoreDescriptors("", CORPUS)).toHaveLength(0);
  expect(scoreDescriptors("   ", CORPUS)).toHaveLength(0);
  expect(scoreDescriptors("search", [])).toHaveLength(0);
});

test("ties break by descriptor name ascending (deterministic)", () => {
  const corpus = [d("zz_same", "identical body text", []), d("aa_same", "identical body text", [])];
  const ranked = scoreDescriptors("identical body", corpus);
  expect(ranked.map((r) => r.descriptor.name)).toEqual(["aa_same", "zz_same"]);
});

test("scoring is reproducible across calls", () => {
  const a = scoreDescriptors("brain schema", CORPUS);
  const b = scoreDescriptors("brain schema", CORPUS);
  expect(a.map((r) => `${r.descriptor.name}:${r.score.toFixed(6)}`)).toEqual(
    b.map((r) => `${r.descriptor.name}:${r.score.toFixed(6)}`),
  );
});

test("tag tokens contribute to the score", () => {
  const corpus = [d("plain_tool", "does things", []), d("tagged_tool", "does things", ["recall"])];
  const ranked = scoreDescriptors("recall", corpus);
  expect(ranked).toHaveLength(1);
  expect(ranked[0]!.descriptor.name).toBe("tagged_tool");
});
