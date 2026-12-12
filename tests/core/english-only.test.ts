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
 *  2. no escape (`\uXXXX`, `\u{X}`, `\x{X}`, `\UXXXXXXXX`) that decodes to a letter or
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

/** The shipped source: product code, hooks, scripts, skills, templates, plugins, and the shipped bundle and manifests. */
const ROOTS = [
  "src",
  "hooks",
  "scripts",
  "skills",
  "templates",
  "bin",
  "plugins",
  "schemas",
  "openclaw",
  ".claude-plugin",
  ".codex-plugin",
];

/** The shipped files at the top of the package. */
const ROOT_FILES = ["package.json", "openclaw.plugin.json", "plugin.yaml", "__init__.py"];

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
const ESCAPE =
  /\\u\{([0-9a-fA-F]{1,6})\}|\\u([0-9a-fA-F]{4})|\\x\{([0-9a-fA-F]{1,6})\}|\\U([0-9a-fA-F]{8})/g;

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

/** Whether the escape at `at` stands inside a character class (`[...]`) of `line`. */
function inCharacterClass(line: string, at: number): boolean {
  let open = false;
  for (let i = 0; i < at; i++) {
    const ch = line[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "[") open = true;
    else if (ch === "]") open = false;
  }
  return open;
}

/**
 * The escapes in `text` that spell a letter of a script other than Latin
 * (an escaped surrogate pair read as the one code point it spells),
 * except as an endpoint of a range inside a character class.
 */
function scriptEscapes(text: string): string[] {
  const out: string[] = [];
  text.split("\n").forEach((line, i) => {
    const escapes = [...line.matchAll(ESCAPE)].map((match) => ({
      at: match.index,
      end: match.index + match[0].length,
      text: match[0],
      cp: Number.parseInt(match[1] ?? match[2] ?? match[3] ?? match[4]!, 16),
    }));
    for (let k = 0; k < escapes.length; k++) {
      const escape = escapes[k]!;
      let { cp, end } = escape;
      let spelled = escape.text;
      const next = escapes[k + 1];
      // A high surrogate escape followed at once by a low one spells one code point.
      if (
        cp >= 0xd800 &&
        cp <= 0xdbff &&
        next !== undefined &&
        next.at === end &&
        next.cp >= 0xdc00 &&
        next.cp <= 0xdfff
      ) {
        cp = 0x10000 + (cp - 0xd800) * 0x400 + (next.cp - 0xdc00);
        end = next.end;
        spelled += next.text;
        k++;
      }
      if (cp > 0x10ffff) continue;
      const ch = String.fromCodePoint(cp);
      if (!NON_ASCII_LETTER.test(ch) || NEUTRAL_SCRIPT.test(ch)) continue;
      const after = line.slice(end);
      // An endpoint: a hyphen before or after it, the escape's backslash
      // doubled where the pattern is written inside a string.
      const endpoint = /-\\?$/.test(line.slice(0, escape.at)) || /^-\\{1,2}[ux]/.test(after);
      if (!(endpoint && inCharacterClass(line, escape.at))) out.push(`${i + 1}: ${spelled}`);
    }
  });
  return out;
}

describe("the shipped source holds no language but English", () => {
  const files = [
    ...ROOTS.flatMap((root) => [...textFiles(join(ROOT, root))]),
    ...ROOT_FILES.map((rel) => ({ rel, text: readFileSync(join(ROOT, rel), "utf8") })),
  ];

  test("the walk reads the product code", () => {
    expect(files.some((f) => f.rel === "src/core/pulse/i18n.ts")).toBe(true);
    expect(files.some((f) => f.rel.startsWith("skills/"))).toBe(true);
    expect(files.some((f) => f.rel === "openclaw/index.js")).toBe(true);
    expect(files.some((f) => f.rel === "package.json")).toBe(true);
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
    expect(literalLetters('const a = "\u03bd\u03b1";')).toEqual(["1: U+03BD", "1: U+03B1"]);
    expect(literalLetters("// caf\u00e9")).toEqual(["1: U+00E9"]);
    expect(literalLetters("a \u2014 b \u00ab\u00bb \u2192 \u3002 \u061f")).toEqual([]);
    expect(literalLetters(String.raw`const e = "caf\u00e9";`)).toEqual([]);
  });

  test("an escaped word of a non-Latin script is found; a script range and a Latin escape are not", () => {
    expect(scriptEscapes(String.raw`const no = "\u03bc\u03b7";`)).toEqual([
      String.raw`1: \u03bc`,
      String.raw`1: \u03b7`,
    ]);
    expect(scriptEscapes(String.raw`const han = /[\u4e00-\u9fff]+/u;`)).toEqual([]);
    expect(scriptEscapes(String.raw`const e = "\u00e9\u0301";`)).toEqual([]);
    expect(scriptEscapes(String.raw`const vs = "\uFE0F";`)).toEqual([]);
    // The eight-digit form Python writes.
    expect(scriptEscapes(String.raw`no = "\U000003bc"`)).toEqual([String.raw`1: \U000003bc`]);
    expect(scriptEscapes(String.raw`smile = "\U0001F600"`)).toEqual([]);
  });

  test("an escaped surrogate pair is read as the letter it spells", () => {
    expect(scriptEscapes(String.raw`const label = "\uD840\uDC00";`)).toEqual([
      String.raw`1: \uD840\uDC00`,
    ]);
    expect(scriptEscapes(String.raw`const label = "\u{20000}";`)).toEqual([
      String.raw`1: \u{20000}`,
    ]);
    // A pair that spells a symbol (an emoji) is no letter.
    expect(scriptEscapes(String.raw`const smile = "\uD83D\uDE00";`)).toEqual([]);
  });

  test("a range is excused only inside a character class", () => {
    expect(scriptEscapes(String.raw`const label = "\u4e00-\u4e8c";`)).toEqual([
      String.raw`1: \u4e00`,
      String.raw`1: \u4e8c`,
    ]);
    expect(scriptEscapes(String.raw`const han = /[\u4e00-\u4e8c]/u;`)).toEqual([]);
    expect(scriptEscapes(String.raw`const han = new RegExp("[\\u4e00-\\u4e8c]", "u");`)).toEqual(
      [],
    );
  });
});
