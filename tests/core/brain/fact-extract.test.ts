/**
 * Structural fact extraction. After the language-agnostic refactor the
 * extractor keeps only families detectable WITHOUT knowing any human
 * language: url, email, quantity (a number bound to a currency symbol,
 * an ISO-4217 code, or percent). Prose families that needed an English
 * frame (identity, preference, possession, location, confirmation) are
 * gone. Negative fixtures pin precision: code blocks, quoted lines, and
 * bare numbers never extract.
 */

import { fakeCredential } from "../../helpers/fake-credentials.ts";
import { describe, expect, test } from "bun:test";

import { extractFacts, factDedupHash } from "../../../src/core/claims/fact-extract.ts";
import { REDACTION_PLACEHOLDER } from "../../../src/core/redactor.ts";

function families(text: string): string[] {
  return extractFacts(text).map((f) => f.family);
}

/** The text of every url fact, in order. */
function urls(text: string): string[] {
  return extractFacts(text)
    .filter((f) => f.family === "url")
    .map((f) => f.text);
}

describe("extractFacts - structural families (language-neutral)", () => {
  test("url: a bare URL extracts regardless of surrounding language", () => {
    // The whole value, compared exactly: the URL is found and ends where
    // the whitespace does, taking none of the words around it.
    expect(urls("see the writeup at https://example.com/post for details")).toEqual([
      "https://example.com/post",
    ]);
    // A wrapper in another language: same structural signal, same extraction.
    expect(urls("mon site https://example.com tourne sur un hébergement statique")).toEqual([
      "https://example.com",
    ]);
  });

  test("url: what is left of a login link names no page", () => {
    expect(urls(`open https://example.com/${REDACTION_PLACEHOLDER} to sign in`)).toEqual([]);
  });

  test("url: a login link on a host longer than a fact names no page, any other link there does", () => {
    const host = `https://${["a", "b", "c"].map((label) => label.repeat(63)).join(".")}.example`;
    const text = `open https://ann@${host.slice(8)}/${REDACTION_PLACEHOLDER} to sign in`;
    expect(extractFacts(text)).toEqual([]);
    const [page = ""] = urls(`${host}/${REDACTION_PLACEHOLDER} or ${host}/guide`);
    expect(page.length).toBeGreaterThan(0);
    expect(host.startsWith(page)).toBe(true);
  });

  test("email: a bare address extracts regardless of surrounding language", () => {
    const en = extractFacts("ping ada@example.com for anything urgent");
    expect(en.some((f) => f.family === "email" && f.text.includes("ada@example.com"))).toBe(true);
    const fr = extractFacts("Écrivez à ada@example.com pour toute urgence.");
    expect(fr.some((f) => f.family === "email" && f.text.includes("ada@example.com"))).toBe(true);
  });

  test("quantity: currency symbol, ISO code, and percent extract", () => {
    expect(families("the invoice was $1200 this month")).toContain("quantity");
    expect(families("le coût du projet s’élève à $1200")).toContain("quantity");
    expect(families("budget is 3.5 USD per call")).toContain("quantity");
    expect(families("conversion improved to 50% last week")).toContain("quantity");
  });
});

describe("extractFacts - precision (negative fixtures)", () => {
  test("English prose frames no longer extract (families removed)", () => {
    expect(families("Hi, my name is Ada Lovelace and I work here")).toEqual([]);
    expect(families("For diagrams I prefer the blueprint style")).toEqual([]);
    expect(families("my editor is Neovim with a custom config")).toEqual([]);
    expect(families("These days I live in Lisbon")).toEqual([]);
    expect(families("Correct, the production vault is on the VPS")).toEqual([]);
  });

  test("bare numbers without a unit never extract", () => {
    expect(families("we shipped 42 items and ran 7 jobs")).toEqual([]);
    expect(families("version 3 of the api")).toEqual([]);
  });

  test("code blocks never extract", () => {
    const text = [
      "Try this:",
      "```ts",
      'const url = "https://x.dev";',
      "const n = 50;",
      "```",
    ].join("\n");
    expect(families(text)).toEqual([]);
  });

  test("quoted lines never extract", () => {
    expect(families("> reach me at ada@example.com, said the old book")).toEqual([]);
  });

  test("empty and whitespace input", () => {
    expect(extractFacts("")).toEqual([]);
    expect(extractFacts("   \n  ")).toEqual([]);
  });
});

describe("extractFacts - hardening", () => {
  test("a long digit run does not blow up (no quadratic backtracking)", () => {
    const huge = "note " + "1".repeat(100_000);
    const start = performance.now();
    const out = extractFacts(huge);
    const elapsedMs = performance.now() - start;
    // No unit symbol -> not a quantity; and it must finish fast, not hang.
    expect(out.filter((f) => f.family === "quantity")).toHaveLength(0);
    expect(elapsedMs).toBeLessThan(2000);
  });

  test("a URL's userinfo is not extracted as a phantom email", () => {
    const out = extractFacts("login at https://user:pass@host.example.com/path");
    expect(out.some((f) => f.family === "url")).toBe(true);
    expect(out.some((f) => f.family === "email")).toBe(false);
  });

  test("a number inside a URL is not extracted as a phantom quantity", () => {
    const out = extractFacts("open https://x.dev/p?q=foo&n=50USD now");
    expect(out.some((f) => f.family === "url")).toBe(true);
    expect(out.some((f) => f.family === "quantity")).toBe(false);
  });
});

describe("fact dedup hashing", () => {
  test("same fact hashes identically across whitespace and case variants", () => {
    const a = extractFacts("ping ADA@example.com now")[0]!;
    const b = extractFacts("ping   ada@example.com   now")[0]!;
    expect(factDedupHash(a)).toBe(factDedupHash(b));
  });

  test("different families never collide on the same text", () => {
    const url = { family: "url" as const, text: "https://x.dev", line: 1 };
    const email = { family: "email" as const, text: "https://x.dev", line: 1 };
    expect(factDedupHash(url)).not.toBe(factDedupHash(email));
  });

  test("extraction is deterministic", () => {
    const text = "site https://x.dev, mail a@b.dev, cost $5";
    expect(extractFacts(text)).toEqual(extractFacts(text));
  });
});

test("a link with a private part gives no fact: what stands behind it may be its key", () => {
  const key = fakeCredential("a1B2c3D4", "e5F6g7H8", "i9J0k1L2");
  const text = `see https://app.example.com/login/<private>x</private>${key} and https://docs.example.com/a`;
  const facts = extractFacts(text);
  expect(JSON.stringify(facts)).not.toContain(key);
  expect(facts.map((fact) => fact.text)).toEqual(["https://docs.example.com/a"]);
});
