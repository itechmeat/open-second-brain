/**
 * Every fixed word Open Second Brain writes is English, and the shipped
 * source holds no other language: no table of translated text, no word
 * list, no regular expression that names one language's letters. Text
 * written by people and agents is handled by Unicode property or by an
 * escaped code point range, never by a literal letter of a script.
 *
 * Two rules over every text file of the shipped source:
 *
 *  1. no literal code point of General Category Letter or Mark beyond
 *     ASCII, in code or in a comment (typographic punctuation and symbols
 *     stay allowed);
 *  2. no escape (`\uXXXX`, `\u{X}`, `\x{X}`) that decodes to a letter or
 *     mark of a script other than Latin, Common or Inherited, except as an
 *     endpoint of a character-class range (a script's block, never a word).
 *
 * A word of another language spelled in ASCII letters is beyond either
 * rule: review keeps it out.
 */

import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");

/** The shipped source: product code, hooks, scripts, skills, templates, plugins. */
const ROOTS = ["src", "hooks", "scripts", "skills", "templates", "bin", "plugins", "schemas"];

const SKIPPED: ReadonlySet<string> = new Set(["node_modules", "__pycache__"]);

function* textFiles(dir: string): Generator<{ readonly rel: string; readonly text: string }> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED.has(entry.name)) continue;
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* textFiles(abs);
      continue;
    }
    if (!entry.isFile()) continue;
    const bytes = readFileSync(abs);
    // A binary file (an icon, an image) holds a NUL byte; it is no text.
    if (bytes.includes(0)) continue;
    yield { rel: relative(ROOT, abs).split("\\").join("/"), text: bytes.toString("utf8") };
  }
}

const NON_ASCII_LETTER = /[\p{L}\p{M}]/u;
const NEUTRAL_SCRIPT = /^[\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]$/u;
const ESCAPE = /\\u\{([0-9a-fA-F]{1,6})\}|\\u([0-9a-fA-F]{4})|\\x\{([0-9a-fA-F]{1,6})\}/g;

/** The literal letters and marks beyond ASCII in `text`, as `line: U+XXXX`. */
function literalLetters(text: string): string[] {
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    for (const ch of line) {
      if (ch.codePointAt(0)! > 0x7f && NON_ASCII_LETTER.test(ch)) {
        out.push(`${i + 1}: U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`);
      }
    }
  });
  return out;
}

/** The escapes in `text` that spell a letter of a script other than Latin, outside a range. */
function scriptEscapes(text: string): string[] {
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    for (const match of line.matchAll(ESCAPE)) {
      const cp = Number.parseInt(match[1] ?? match[2] ?? match[3]!, 16);
      if (cp > 0x10ffff) continue;
      const ch = String.fromCodePoint(cp);
      if (!NON_ASCII_LETTER.test(ch) || NEUTRAL_SCRIPT.test(ch)) continue;
      const at = match.index;
      const after = line.slice(at + match[0].length);
      const inRange = line[at - 1] === "-" || /^-\\[ux]/.test(after);
      if (!inRange) out.push(`${i + 1}: ${match[0]}`);
    }
  });
  return out;
}

describe("the shipped source holds no language but English", () => {
  const files = ROOTS.flatMap((root) => [...textFiles(join(ROOT, root))]);

  test("the walk reads the product code", () => {
    expect(files.some((f) => f.rel === "src/core/pulse/i18n.ts")).toBe(true);
    expect(files.some((f) => f.rel.startsWith("skills/"))).toBe(true);
    expect(files.length).toBeGreaterThan(500);
  });

  test("no literal letter or mark beyond ASCII, in code or comments", () => {
    const found = files.flatMap((f) => literalLetters(f.text).map((hit) => `${f.rel}:${hit}`));
    expect(found).toEqual([]);
  });

  test("no escape spells a letter of another script outside a code point range", () => {
    const found = files.flatMap((f) => scriptEscapes(f.text).map((hit) => `${f.rel}:${hit}`));
    expect(found).toEqual([]);
  });
});

describe("the rules themselves", () => {
  test("a literal letter of any script is found; punctuation, symbols and accents-as-escapes are not", () => {
    expect(literalLetters('const a = "\u0434\u0430";')).toEqual(["1: U+0434", "1: U+0430"]);
    expect(literalLetters("// caf\u00e9")).toEqual(["1: U+00E9"]);
    expect(literalLetters("a \u2014 b \u00ab\u00bb \u2192 \u3002 \u061f")).toEqual([]);
    expect(literalLetters(String.raw`const e = "caf\u00e9";`)).toEqual([]);
  });

  test("an escaped word of a non-Latin script is found; a script range and a Latin escape are not", () => {
    expect(scriptEscapes(String.raw`const no = "\u043d\u0435";`)).toEqual([
      String.raw`1: \u043d`,
      String.raw`1: \u0435`,
    ]);
    expect(scriptEscapes(String.raw`const han = /[\u4e00-\u9fff]+/u;`)).toEqual([]);
    expect(scriptEscapes(String.raw`const e = "\u00e9\u0301";`)).toEqual([]);
    expect(scriptEscapes(String.raw`const vs = "\uFE0F";`)).toEqual([]);
  });
});
