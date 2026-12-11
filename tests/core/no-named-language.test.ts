/**
 * Open Second Brain ties itself to no human language: English is the
 * system language, and the user's language is whatever the user writes.
 * Beyond the shipped source (`english-only.test.ts`), the same holds for
 * the tests, the scripts, the reference documents and the unreleased part
 * of the changelog: a sample in another language is drawn from several
 * scripts in rotation and described by its property ("a non-Latin
 * script"), never as one favoured language.
 *
 * Three rules over every tracked text file in scope:
 *
 *  1. no letter of the one script earlier releases favoured, literal or
 *     written as an escape (`\uXXXX`, `\u{X}`, `\x{X}`);
 *  2. no naming of that language or of its script, in any case;
 *  3. no tag of that language used as an example (quoted, with a region,
 *     or after `language:`).
 *
 * Out of scope: the design records that keep history (`docs/plans/`,
 * `docs/brainstorm/`, `openspec/`, `docs/brand/`), the released sections
 * of `CHANGELOG.md`, binary files and `.apb/`.
 *
 * A file whose behaviour is about that script as such stays on
 * {@link ALLOWED}, with what it may hold and why. This file holds no
 * forbidden sample itself: every word and code point it looks for is
 * built from numbers below.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");

const fromCodes = (...codes: number[]): string => String.fromCodePoint(...codes);

/** The script's name as Unicode spells it, and the language's name and tag, built from code points. */
const SCRIPT_NAME = fromCodes(0x43, 0x79, 0x72, 0x69, 0x6c, 0x6c, 0x69, 0x63);
const LANGUAGE_STEM = fromCodes(0x72, 0x75, 0x73, 0x73, 0x69, 0x61);
const TAG = fromCodes(0x72, 0x75);

/** A letter or mark of the script. */
const SCRIPT_LETTER = new RegExp(`\\p{Script=${SCRIPT_NAME}}`, "u");

/** The language's name (and its country's) or the script's name, any case. */
const NAMING = new RegExp(`${LANGUAGE_STEM}|${SCRIPT_NAME}`, "giu");

/** The tag as an example: quoted alone or with a region, with a region bare, or after `language:`. */
const TAG_USE = new RegExp(
  [
    `(["'\`])${TAG}(?:[-_][A-Za-z]{2})?\\1`,
    `\\b${TAG}[-_]${TAG.toUpperCase()}\\b`,
    `\\blanguage:?\\s+${TAG}\\b`,
  ].join("|"),
  "g",
);

const ESCAPE = /\\u\{([0-9a-fA-F]{1,6})\}|\\u([0-9a-fA-F]{4})|\\x\{([0-9a-fA-F]{1,6})\}/g;

/** Tracked paths left out: history records, the playbook folder, released changelog sections. */
const OUT_OF_SCOPE = [
  "docs/plans/",
  "docs/brainstorm/",
  "docs/brand/",
  "openspec/",
  ".apb/",
] as const;

type Rule = "letter" | "naming" | "tag";

/**
 * The files whose behaviour is about the script as such: what each may
 * hold, how many times, and why. A count, not a pass: a new hit in an
 * allowed file still fails.
 */
const ALLOWED: ReadonlyArray<{
  readonly path: string;
  readonly rule: Rule;
  readonly count: number;
  readonly why: string;
}> = [
  {
    path: "src/core/brain/health/contradiction.ts",
    rule: "naming",
    count: 1,
    why:
      "STANCE_SCRIPTS lists Unicode script property names a caller's negation markers can be " +
      "written in; dropping that script would stop judging text in it with markers a caller passes",
  },
];

interface Hit {
  readonly path: string;
  readonly rule: Rule;
  readonly at: string;
}

/** The part of the changelog still in scope: the `## [Unreleased]` section alone. */
function unreleasedSection(text: string): string {
  const start = text.indexOf("## [Unreleased]");
  if (start < 0) return "";
  const next = text.indexOf("\n## [", start + 1);
  return next < 0 ? text.slice(start) : text.slice(start, next);
}

function trackedTextFiles(): Array<{ readonly path: string; readonly text: string }> {
  const listed = Bun.spawnSync(["git", "ls-files", "-z"], { cwd: ROOT });
  if (listed.exitCode !== 0) throw new Error(`git ls-files failed: ${listed.stderr.toString()}`);
  const out: Array<{ path: string; text: string }> = [];
  for (const path of listed.stdout.toString().split("\0")) {
    if (path === "" || OUT_OF_SCOPE.some((prefix) => path.startsWith(prefix))) continue;
    let bytes: Buffer;
    try {
      bytes = readFileSync(join(ROOT, path));
    } catch {
      continue; // deleted in the working tree, not yet committed
    }
    // A binary file (an icon, an image) holds a NUL byte; it is no text.
    if (bytes.includes(0)) continue;
    const text = bytes.toString("utf8");
    out.push({ path, text: path === "CHANGELOG.md" ? unreleasedSection(text) : text });
  }
  return out;
}

/** Every hit of the three rules in `text`, as `line: what`. */
function hitsIn(text: string): Array<{ readonly rule: Rule; readonly at: string }> {
  const out: Array<{ rule: Rule; at: string }> = [];
  text.split("\n").forEach((line, i) => {
    const n = i + 1;
    for (const ch of line) {
      if (SCRIPT_LETTER.test(ch)) {
        const cp = ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0");
        out.push({ rule: "letter", at: `${n}: U+${cp}` });
      }
    }
    for (const match of line.matchAll(ESCAPE)) {
      const cp = Number.parseInt(match[1] ?? match[2] ?? match[3]!, 16);
      if (cp <= 0x10ffff && SCRIPT_LETTER.test(String.fromCodePoint(cp))) {
        out.push({ rule: "letter", at: `${n}: ${match[0]}` });
      }
    }
    for (const match of line.matchAll(NAMING))
      out.push({ rule: "naming", at: `${n}: ${match[0]}` });
    for (const match of line.matchAll(TAG_USE)) out.push({ rule: "tag", at: `${n}: ${match[0]}` });
  });
  return out;
}

describe("no human language is favoured in code, tests, scripts and reference documents", () => {
  const files = trackedTextFiles();
  const hits: Hit[] = files.flatMap((f) => hitsIn(f.text).map((h) => ({ path: f.path, ...h })));

  test("the walk reads the tests, the source, the documents and the changelog", () => {
    const paths = new Set(files.map((f) => f.path));
    for (const path of ["src/core/pulse/i18n.ts", "docs/mcp.md", "CHANGELOG.md", "README.md"]) {
      expect(paths.has(path)).toBe(true);
    }
    expect(files.some((f) => f.path.startsWith("tests/"))).toBe(true);
    expect(files.some((f) => f.path.startsWith("docs/plans/"))).toBe(false);
    expect(files.length).toBeGreaterThan(3000);
  });

  test("no file holds the script's letters, names the language or uses its tag, beyond the allowed", () => {
    const found = hits
      .filter((h) => !ALLOWED.some((a) => a.path === h.path && a.rule === h.rule))
      .map((h) => `${h.path}:${h.at} (${h.rule})`);
    expect(found).toEqual([]);
  });

  test.each(ALLOWED.map((a) => [a.path, a.rule, a.count] as const))(
    "%s holds exactly the allowed %s hits (%d)",
    (path, rule, count) => {
      expect(hits.filter((h) => h.path === path && h.rule === rule)).toHaveLength(count);
    },
  );
});

describe("the rules themselves", () => {
  test("a letter of the script is found, literal or escaped; other scripts are not", () => {
    const de = fromCodes(0x434, 0x430);
    expect(hitsIn(`const a = "${de}";`)).toEqual([
      { rule: "letter", at: "1: U+0434" },
      { rule: "letter", at: "1: U+0430" },
    ]);
    const escaped = ["\\u", "0434"].join("");
    expect(hitsIn(`const a = "${escaped}";`)).toEqual([{ rule: "letter", at: `1: ${escaped}` }]);
    expect(hitsIn('const a = "ναι はい café";')).toEqual([]);
    expect(hitsIn(String.raw`const a = "ναι";`)).toEqual([]);
  });

  test("the language's name and the script's name are found in any case", () => {
    const named = `A ${LANGUAGE_STEM.toUpperCase()}N sample in ${SCRIPT_NAME.toLowerCase()}`;
    expect(hitsIn(named).map((h) => h.rule)).toEqual(["naming", "naming"]);
    expect(hitsIn("A sample in a non-Latin script, Greek or Japanese")).toEqual([]);
  });

  test("the tag is found as an example; words holding the two letters are not", () => {
    for (const text of [
      `language: "${TAG}"`,
      `lang: '${TAG}-${TAG.toUpperCase()}'`,
      `Board language: ${TAG}.`,
      `locale ${TAG}_${TAG.toUpperCase()}`,
      `the tag \`${TAG}\``,
    ]) {
      expect(hitsIn(text).map((h) => h.rule)).toEqual(["tag"]);
    }
    for (const text of [
      "run the rule",
      "Board language: de.",
      'lang: "pt-BR"',
      "a truly rural run",
    ]) {
      expect(hitsIn(text)).toEqual([]);
    }
  });

  test("only the unreleased section of the changelog is in scope", () => {
    const log = `# Changelog\n\n## [Unreleased]\n\nNew.\n\n## [1.0.0] - 2026-01-01\n\nOld ${SCRIPT_NAME}.\n`;
    expect(unreleasedSection(log)).toBe("## [Unreleased]\n\nNew.\n");
    expect(hitsIn(unreleasedSection(log))).toEqual([]);
  });
});
