/**
 * Every fixed word Open Second Brain writes is English, and the shipped
 * source holds no other language: no table of translated text, no word
 * list, no literal letter beyond ASCII. Text written by people and agents
 * is handled by Unicode property, never by a literal letter.
 *
 * One rule over every text file of the shipped source: no literal code
 * point of General Category Letter or Mark beyond ASCII, in code or in a
 * comment (typographic punctuation and symbols stay allowed). A letter of
 * another script written as an escape, a name of a language or a script,
 * and a language tag used as an example are kept out of every tracked
 * file, the shipped source included, by `no-named-language.test.ts`.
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
});

describe("the rule itself", () => {
  const cp = (...codes: number[]): string => String.fromCodePoint(...codes);

  test("a literal letter of any script is found; punctuation, symbols and escapes are not", () => {
    // A letter outside the Latin script, and an accented Latin letter.
    expect(literalLetters(`const a = "${cp(0x3bd, 0x3b1)}";`)).toEqual(["1: U+03BD", "1: U+03B1"]);
    expect(literalLetters(`// caf${cp(0xe9)}`)).toEqual(["1: U+00E9"]);
    // A dash, guillemets, an arrow and two sentence ends beyond ASCII are no letters.
    expect(
      literalLetters(
        `a ${cp(0x2014)} b ${cp(0xab, 0xbb)} ${cp(0x2192)} ${cp(0x3002)} ${cp(0x61f)}`,
      ),
    ).toEqual([]);
    expect(literalLetters(String.raw`const e = "caf\u00e9";`)).toEqual([]);
  });
});
