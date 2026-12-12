/**
 * Open Second Brain ties itself to no human language: English is the
 * system language, and the user's language is whatever the user writes.
 * Beyond the shipped source (`english-only.test.ts`), the same holds for
 * the tests, the scripts, the reference documents and the unreleased part
 * of the changelog: a sample in another language is drawn from several
 * scripts in rotation and described by its property ("a non-Latin
 * script"), never as one favoured language.
 *
 * What this guard promises, exactly. It measures one script, the one
 * earlier releases favoured, not a language: a text cannot be told apart
 * by language from its letters, so every language written in that script
 * is kept out with it, as the price of a check that can be computed. Its
 * three rules, over the name and the text of every tracked file in scope:
 *
 *  1. no code point whose Unicode Script is that script, literal (in any
 *     normal form: a decomposed letter keeps its base letter, and a code
 *     point whose compatibility form holds one counts too) or written as
 *     an escape (`\uXXXX`, an escaped surrogate pair, `\u{X}`, `\x{X}`,
 *     `\UXXXXXXXX`, `&#xX;`, `&#N;`, a run of UTF-8 bytes as `\xHH`, `%HH`
 *     or `\ooo`). A combining mark the script shares with others (its
 *     Script_Extensions name the script, its Script does not, as for the
 *     acute accent) is not one of its letters: Latin and Greek text use it;
 *  2. no naming of the one language or of its script (its English name or
 *     its four-letter code), at a word start or a camel-case hump, in any
 *     case; a longer word that holds the name inside it is no naming;
 *  3. no tag of the one language used as an example: quoted alone or with
 *     subtags, bare with a region or script subtag, or after `lang`,
 *     `language` or `locale`, in any case.
 *
 * A file the guard cannot read as text fails it, unless its type is on
 * {@link BINARY_TYPES} (its name is still read). Out of scope are only the
 * records the owner keeps as written: the archived change documents under
 * {@link ARCHIVED}, the old documents of {@link OLD_DOCUMENTS} (each with
 * the most hits it may hold), and the released sections of `CHANGELOG.md`.
 * A source file whose behaviour is about that script as such stays on
 * {@link ALLOWED}, with what it may hold and why.
 *
 * This file holds no forbidden sample itself: every word and code point it
 * looks for is built from numbers below.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync, readlinkSync } from "node:fs";
import { extname, join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");

const fromCodes = (...codes: number[]): string => String.fromCodePoint(...codes);

/** The script's name as Unicode spells it, its ISO 15924 code, and the language's name and tag, built from code points. */
const SCRIPT_NAME = fromCodes(0x43, 0x79, 0x72, 0x69, 0x6c, 0x6c, 0x69, 0x63);
const SCRIPT_CODE = fromCodes(0x43, 0x79, 0x72, 0x6c);
const LANGUAGE_STEM = fromCodes(0x72, 0x75, 0x73, 0x73, 0x69, 0x61);
const TAG = fromCodes(0x72, 0x75);

/** A letter or mark whose Script is the script. */
const SCRIPT_LETTER = new RegExp(`\\p{Script=${SCRIPT_NAME}}`, "u");

/** `word` in any case, as a pattern: `ab` reads `[Aa][Bb]`. */
const anyCase = (word: string): string =>
  [...word].map((ch) => `[${ch.toUpperCase()}${ch.toLowerCase()}]`).join("");

/** `word` with a capital first letter and the rest in any case, as a pattern. */
const hump = (word: string): string => word[0]!.toUpperCase() + anyCase(word.slice(1));

/**
 * The language's name (and its country's) or the script's name, at a word
 * start or a camel-case hump, any case; the script's code as a whole word.
 */
const NAMING = new RegExp(
  [
    `(?<!\\p{L})(?:${anyCase(LANGUAGE_STEM)}|${anyCase(SCRIPT_NAME)})`,
    `(?<=\\p{Ll})(?:${hump(LANGUAGE_STEM)}|${hump(SCRIPT_NAME)})`,
    `(?<![\\p{L}\\p{N}])${anyCase(SCRIPT_CODE)}(?![\\p{L}\\p{N}])`,
  ].join("|"),
  "gu",
);

/** A BCP 47 subtag after the language: a region, a script or an area code. */
const SUBTAG = "[-_](?:[A-Za-z]{2}|[A-Za-z]{4}|[0-9]{3})";

/** The tag as an example: quoted with any subtags, bare with a subtag, or after `lang`, `language`, `locale`. */
const TAG_USE = new RegExp(
  [
    `(["'\`])${anyCase(TAG)}(?:${SUBTAG})*\\1`,
    `(?<![\\p{L}\\p{N}-])${anyCase(TAG)}[-_](?:${anyCase(TAG)}|${anyCase(SCRIPT_CODE)}|[A-Za-z]{2}(?=[.@])|[0-9]{3})(?![\\p{L}\\p{N}])`,
    `(?<!\\p{L})(?:${anyCase("locale")}|${anyCase("lang")}(?:${anyCase("uage")})?)(?:\\s*[:=]\\s*|\\s+)${anyCase(TAG)}(?![\\p{L}\\p{N}])`,
  ].join("|"),
  "gu",
);

/** A code point written as an escape or a character reference. */
const ESCAPE =
  /\\u\{([0-9a-fA-F]{1,6})\}|\\u([0-9a-fA-F]{4})|\\x\{([0-9a-fA-F]{1,6})\}|\\U([0-9a-fA-F]{8})|&#[xX]([0-9a-fA-F]{1,6});|&#([0-9]{1,7});/g;

/** A run of bytes written one by one: `\xHH`, `%HH` or `\ooo`, read together as UTF-8. */
const BYTE_RUN = /(?:\\x[0-9a-fA-F]{2}|%[0-9a-fA-F]{2}|\\[0-3][0-7]{2})+/g;

/** The archived change documents: history the owner keeps as written. */
const ARCHIVED = "openspec/changes/archive/";

/**
 * Old documents the owner keeps as written ("in old documents like specs:
 * no"): specifications, design plans and brainstorm records of released
 * work, and the superseded playbook versions kept in the repository. Each
 * may hold at most its listed hits per rule, `[letter, naming, tag]`, so a
 * new hit in an old document still fails; a file not listed here, new or
 * old, is in scope. An entry whose file no longer holds a hit is stale and
 * fails until it is dropped.
 */
const OLD_DOCUMENTS: Readonly<Record<string, readonly [number, number, number]>> = {
  ".apb/playbooks/osb-feature-release/1.1.0/playbook.yaml": [17, 0, 0],
  ".apb/playbooks/osb-feature-release/1.2.0/playbook.yaml": [17, 0, 0],
  ".apb/playbooks/osb-feature-release/1.3.0/playbook.yaml": [17, 0, 0],
  ".apb/playbooks/osb-feature-release/1.4.0/playbook.yaml": [17, 0, 0],
  ".apb/playbooks/osb-feature-release/1.4.1/playbook.yaml": [17, 0, 0],
  "docs/brainstorm/codegraph-mcp-operational-readability/cli-output/prompt.md": [2274, 4, 0],
  "docs/brainstorm/distilled-provenance/plan.md": [0, 1, 0],
  "docs/brainstorm/near-duplicate-defense/plan.md": [0, 1, 0],
  "docs/brainstorm/path-safe-vault-writes/cli-output/prompt.md": [879, 4, 0],
  "docs/brainstorm/self-learning-skill-proposals/plan.md": [0, 1, 0],
  "docs/plans/2026-05-16-brain-search-design.md": [0, 8, 0],
  "docs/plans/2026-05-17-brain-onboarding-quality-design.md": [0, 4, 1],
  "docs/plans/2026-05-17-brain-onboarding-quality-impl.md": [0, 4, 0],
  "docs/plans/2026-05-18-agent-discipline-tail-impl.md": [0, 2, 0],
  "docs/plans/2026-05-18-brain-maturity-impl.md": [36, 0, 0],
  "docs/plans/2026-05-18-v0.10.6-design.md": [0, 2, 0],
  "docs/plans/2026-05-18-v0.10.6-impl.md": [0, 2, 0],
  "docs/plans/2026-05-19-v0.10.8-design.md": [0, 8, 0],
  "docs/plans/2026-05-19-v0.10.8-impl.md": [0, 19, 0],
  "docs/plans/2026-05-20-multi-runtime-install-design.md": [0, 1, 0],
  "docs/plans/2026-05-20-multi-runtime-install-impl.md": [0, 0, 1],
  "openspec/changes/brain-store-and-topics/tasks.md": [0, 1, 0],
  "openspec/changes/pulse-notices/design.md": [319, 3, 8],
  "openspec/changes/pulse-notices/specs/pulse-board/spec.md": [44, 1, 1],
  "openspec/changes/pulse-notices/specs/pulse-page/spec.md": [25, 4, 4],
  "openspec/changes/pulse-notices/specs/pulse-session/spec.md": [81, 2, 2],
  "openspec/changes/pulse-notices/specs/pulse-web/spec.md": [16, 0, 1],
  "openspec/changes/pulse-notices/tasks.md": [11, 4, 7],
  "openspec/changes/pulse-project-names/design.md": [38, 1, 0],
  "openspec/changes/pulse-project-names/specs/pulse-board/spec.md": [57, 2, 1],
  "openspec/changes/pulse-project-names/specs/pulse-session/spec.md": [0, 0, 1],
  "openspec/changes/pulse-project-names/tasks.md": [6, 1, 3],
  "openspec/changes/pulse-project-order/specs/pulse-board/spec.md": [14, 0, 0],
  "openspec/changes/pulse-project-order/tasks.md": [0, 0, 1],
  "openspec/changes/pulse-repair/design.md": [561, 2, 6],
  "openspec/changes/pulse-repair/proposal.md": [0, 0, 1],
  "openspec/changes/pulse-repair/specs/pulse-board/spec.md": [179, 5, 10],
  "openspec/changes/pulse-repair/specs/pulse-page/spec.md": [0, 1, 1],
  "openspec/changes/pulse-repair/specs/pulse-session/spec.md": [0, 1, 1],
  "openspec/changes/pulse-repair/specs/pulse-trigger/spec.md": [0, 1, 1],
  "openspec/changes/pulse-repair/specs/pulse-web/spec.md": [0, 1, 2],
  "openspec/changes/pulse-repair/tasks.md": [0, 0, 5],
  "openspec/changes/pulse-spoken-text/design.md": [4, 1, 0],
  "openspec/changes/pulse-spoken-text/specs/pulse-board/spec.md": [73, 0, 0],
  "openspec/changes/pulse-spoken-text/tasks.md": [0, 0, 1],
  "openspec/changes/stale-session-after-update/design.md": [0, 0, 2],
  "openspec/changes/stale-session-after-update/specs/pulse-owner-asks/spec.md": [0, 1, 1],
  "openspec/changes/stale-session-after-update/tasks.md": [0, 0, 1],
  "openspec/specs/pulse-board/spec.md": [91, 2, 4],
};

/** File types read as binary: their names are checked, their bytes are not. */
const BINARY_TYPES: ReadonlySet<string> = new Set([".png"]);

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
  if (start < 0)
    throw new Error("CHANGELOG.md has no `## [Unreleased]` heading to scope the guard");
  const next = text.indexOf("\n## [", start + 1);
  return next < 0 ? text.slice(start) : text.slice(start, next);
}

/** How a tracked file reads: as text, as a binary of a listed type, or not at all. */
type Read =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "binary" }
  | { readonly kind: "unreadable"; readonly why: string };

const UTF8 = new TextDecoder("utf-8", { fatal: true });

/** The control characters a text file holds raw: tab, line feed, form feed, carriage return. */
const TEXT_CONTROLS: ReadonlySet<number> = new Set([0x09, 0x0a, 0x0c, 0x0d]);

const hexByte = (b: number): string => `0x${b.toString(16).padStart(2, "0")}`;

/** Reads `bytes` of `path` as text, or says why it cannot. Fails closed: no file is skipped silently. */
function readAs(path: string, bytes: Uint8Array): Read {
  if (BINARY_TYPES.has(extname(path).toLowerCase())) return { kind: "binary" };
  const bom = bytes.length >= 2 ? (bytes[0]! << 8) | bytes[1]! : -1;
  if (bom === 0xfffe || bom === 0xfeff) {
    const encoding = bom === 0xfffe ? "utf-16le" : "utf-16be";
    try {
      return { kind: "text", text: new TextDecoder(encoding, { fatal: true }).decode(bytes) };
    } catch {
      return { kind: "unreadable", why: `not ${encoding}` };
    }
  }
  // A text file writes a control character as an escape. A raw one (a NUL,
  // a 0x04) is how text in another encoding reads as UTF-8: UTF-16 without
  // a mark puts a NUL beside every ASCII letter and 0x04 beside every
  // letter of the script.
  const control = bytes.findIndex((b) => (b < 0x20 && !TEXT_CONTROLS.has(b)) || b === 0x7f);
  if (control >= 0) return { kind: "unreadable", why: `control byte ${hexByte(bytes[control]!)}` };
  try {
    return { kind: "text", text: UTF8.decode(bytes) };
  } catch {
    return { kind: "unreadable", why: "not UTF-8" };
  }
}

interface Tracked {
  readonly path: string;
  readonly read: Read;
}

function trackedFiles(): Tracked[] {
  const listed = Bun.spawnSync(["git", "ls-files", "-s", "-z"], { cwd: ROOT });
  if (listed.exitCode !== 0) throw new Error(`git ls-files failed: ${listed.stderr.toString()}`);
  const out: Tracked[] = [];
  for (const entry of listed.stdout.toString().split("\0")) {
    if (entry === "") continue;
    const tab = entry.indexOf("\t");
    const mode = entry.slice(0, entry.indexOf(" "));
    const path = entry.slice(tab + 1);
    if (path.startsWith(ARCHIVED)) continue;
    if (mode === "120000") {
      // A symbolic link: its blob is the target path, which is its text.
      out.push({ path, read: { kind: "text", text: readlinkSync(join(ROOT, path)) } });
      continue;
    }
    if (mode !== "100644" && mode !== "100755") {
      out.push({ path, read: { kind: "unreadable", why: `git mode ${mode}` } });
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = readFileSync(join(ROOT, path));
    } catch (error) {
      // Deleted in the working tree and not yet committed; any other error fails.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    const read = readAs(path, bytes);
    // Only the changelog's unreleased section is in scope; a missing heading throws.
    out.push({
      path,
      read:
        path === "CHANGELOG.md" && read.kind === "text"
          ? { kind: "text", text: unreleasedSection(read.text) }
          : read,
    });
  }
  return out;
}

const hex = (cp: number): string => `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;

/** Whether `ch` is a letter of the script, as written or in its compatibility form. */
function ofScript(ch: string): boolean {
  if (SCRIPT_LETTER.test(ch)) return true;
  if (ch.charCodeAt(0) < 0x80) return false;
  const folded = ch.normalize("NFKC");
  return folded !== ch && [...folded].some((c) => SCRIPT_LETTER.test(c));
}

/** The code point an escape match spells, an escaped surrogate pair read as one. */
function escapes(line: string): Array<{ readonly cp: number; readonly text: string }> {
  const found = [...line.matchAll(ESCAPE)].map((m) => ({
    at: m.index,
    end: m.index + m[0].length,
    text: m[0],
    cp: Number.parseInt(
      m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6]!,
      m[6] === undefined ? 16 : 10,
    ),
  }));
  const out: Array<{ cp: number; text: string }> = [];
  for (let k = 0; k < found.length; k++) {
    const one = found[k]!;
    const next = found[k + 1];
    if (
      one.cp >= 0xd800 &&
      one.cp <= 0xdbff &&
      next !== undefined &&
      next.at === one.end &&
      next.cp >= 0xdc00 &&
      next.cp <= 0xdfff
    ) {
      out.push({
        cp: 0x10000 + (one.cp - 0xd800) * 0x400 + (next.cp - 0xdc00),
        text: one.text + next.text,
      });
      k++;
      continue;
    }
    out.push({ cp: one.cp, text: one.text });
  }
  return out;
}

/** The bytes a byte run spells. */
function runBytes(run: string): Uint8Array {
  const bytes: number[] = [];
  for (const m of run.matchAll(/\\x([0-9a-fA-F]{2})|%([0-9a-fA-F]{2})|\\([0-3][0-7]{2})/g)) {
    bytes.push(m[3] === undefined ? Number.parseInt(m[1] ?? m[2]!, 16) : Number.parseInt(m[3], 8));
  }
  return Uint8Array.from(bytes);
}

const LENIENT_UTF8 = new TextDecoder("utf-8");

/** Every hit of the three rules in `text`, as `line: what`. */
function hitsIn(text: string): Array<{ readonly rule: Rule; readonly at: string }> {
  const out: Array<{ rule: Rule; at: string }> = [];
  text.split("\n").forEach((line, i) => {
    const n = i + 1;
    for (const ch of line) {
      if (ofScript(ch)) out.push({ rule: "letter", at: `${n}: ${hex(ch.codePointAt(0)!)}` });
    }
    for (const { cp, text: written } of escapes(line)) {
      if (cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) && ofScript(String.fromCodePoint(cp))) {
        out.push({ rule: "letter", at: `${n}: ${written}` });
      }
    }
    for (const match of line.matchAll(BYTE_RUN)) {
      if ([...LENIENT_UTF8.decode(runBytes(match[0]))].some(ofScript)) {
        out.push({ rule: "letter", at: `${n}: ${match[0]}` });
      }
    }
    for (const match of line.matchAll(NAMING))
      out.push({ rule: "naming", at: `${n}: ${match[0]}` });
    for (const match of line.matchAll(TAG_USE)) out.push({ rule: "tag", at: `${n}: ${match[0]}` });
  });
  return out;
}

/** The hits of a file: its name, then its text when it reads as text. */
function hitsOf(file: Tracked): Hit[] {
  const named = hitsIn(file.path).map((h) => ({
    path: file.path,
    rule: h.rule,
    at: `name ${h.at.slice(h.at.indexOf(" ") + 1)}`,
  }));
  if (file.read.kind !== "text") return named;
  return [...named, ...hitsIn(file.read.text).map((h) => ({ path: file.path, ...h }))];
}

const RULES: readonly Rule[] = ["letter", "naming", "tag"];

describe("no human language is favoured in code, tests, scripts and reference documents", () => {
  const files = trackedFiles();
  const hits: Hit[] = files.flatMap(hitsOf);
  const inScope = (h: Hit): boolean => !Object.hasOwn(OLD_DOCUMENTS, h.path);

  test("the walk reads the tests, the source, the documents, the plans and the changelog", () => {
    const paths = new Set(files.map((f) => f.path));
    for (const path of [
      "src/core/pulse/i18n.ts",
      "docs/mcp.md",
      "CHANGELOG.md",
      "README.md",
      "docs/brand/banner-open-second-brain-apb.svg",
    ]) {
      expect(paths.has(path)).toBe(true);
    }
    expect(files.some((f) => f.path.startsWith("tests/"))).toBe(true);
    expect(files.some((f) => f.path.startsWith("docs/plans/"))).toBe(true);
    expect(files.some((f) => f.path.startsWith("docs/brainstorm/"))).toBe(true);
    expect(files.some((f) => f.path.startsWith("openspec/specs/"))).toBe(true);
    expect(files.some((f) => f.path.startsWith(ARCHIVED))).toBe(false);
    expect(files.length).toBeGreaterThan(4000);
  });

  test("every tracked file reads as text, or is a binary of a listed type", () => {
    const unread = files.flatMap((f) =>
      f.read.kind === "unreadable" ? [`${f.path}: ${f.read.why}`] : [],
    );
    expect(unread).toEqual([]);
  });

  test("no file holds the script's letters, names the language or uses its tag, beyond the allowed", () => {
    const found = hits
      .filter(inScope)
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

  test.each(Object.entries(OLD_DOCUMENTS))(
    "the old document %s holds no more hits than listed, and some",
    (path, ceiling) => {
      const counts = RULES.map(
        (rule) => hits.filter((h) => h.path === path && h.rule === rule).length,
      );
      expect(counts.map((count, i) => count <= ceiling[i]!)).toEqual([true, true, true]);
      expect(counts.some((count) => count > 0)).toBe(true);
    },
  );
});

describe("the rules themselves", () => {
  const escape = (...parts: string[]): string => parts.join("");

  test("a letter of the script is found, literal or escaped in every written form", () => {
    const de = fromCodes(0x434, 0x430);
    expect(hitsIn(`const a = "${de}";`)).toEqual([
      { rule: "letter", at: "1: U+0434" },
      { rule: "letter", at: "1: U+0430" },
    ]);
    for (const written of [
      escape("\\u", "0434"),
      escape("\\u{", "434}"),
      escape("\\x{", "434}"),
      escape("\\U", "00000434"),
      escape("&#x", "434;"),
      escape("&#", "1076;"),
      // An astral letter of the script, as an escaped surrogate pair.
      escape("\\u", "D838", "\\u", "DC30"),
    ]) {
      expect(hitsIn(`const a = "${written}";`)).toEqual([{ rule: "letter", at: `1: ${written}` }]);
    }
    // The letter's UTF-8 bytes written one by one, as `\x`, as percent-encoding, as octal.
    for (const written of [
      escape("\\x", "d0", "\\x", "b4"),
      escape("%", "D0", "%", "B4"),
      escape("\\", "320", "\\", "264"),
    ]) {
      expect(hitsIn(`const a = "${written}";`)).toEqual([{ rule: "letter", at: `1: ${written}` }]);
    }
  });

  test("a letter of the script is found in its decomposed form and in every language the script writes", () => {
    const decomposed = fromCodes(0x439).normalize("NFD");
    expect(decomposed).toHaveLength(2);
    expect(hitsIn(decomposed).map((h) => h.at)).toEqual(["1: U+0438"]);
    // Letters other languages of the script use alone: a script, not a language, is kept out.
    expect(hitsIn(fromCodes(0x457, 0x452, 0x4d9)).map((h) => h.rule)).toEqual([
      "letter",
      "letter",
      "letter",
    ]);
  });

  test("other scripts, their escapes and a combining mark the script shares are not its letters", () => {
    expect(hitsIn('const a = "ναι はい café Café Ά";')).toEqual([]);
    expect(hitsIn(String.raw`const a = "να \U0001F600 \xc3\xa9 %C3%A9 &#x3bd; &#955;";`)).toEqual(
      [],
    );
    expect(hitsIn("printf('%5d%5d', a, b); // 100%DE complete")).toEqual([]);
  });

  test("a file's name is read like its text", () => {
    const named = {
      path: `docs/${LANGUAGE_STEM}n-notes.md`,
      read: { kind: "text", text: "" },
    } as const;
    expect(hitsOf(named).map((h) => h.at)).toEqual([`name ${LANGUAGE_STEM}`]);
    const lettered = { path: `tests/${fromCodes(0x434)}.md`, read: { kind: "binary" } } as const;
    expect(hitsOf(lettered).map((h) => h.at)).toEqual(["name U+0434"]);
  });

  test("the language's name and the script's name and code are found in any case, at a word start or a hump", () => {
    const upper = LANGUAGE_STEM.toUpperCase();
    const capital = LANGUAGE_STEM[0]!.toUpperCase() + LANGUAGE_STEM.slice(1);
    for (const text of [
      `A ${upper}N sample`,
      `a ${SCRIPT_NAME.toLowerCase()} sample`,
      `const is${capital}n = true;`,
      `const non_${LANGUAGE_STEM}n = 1;`,
      `the ${SCRIPT_CODE} code`,
    ]) {
      expect(hitsIn(text).map((h) => h.rule)).toEqual(["naming"]);
    }
    // A longer word holding the name inside it is another word.
    for (const text of [
      `P${LANGUAGE_STEM}n history`,
      `P${upper}N`,
      `${SCRIPT_CODE.toLowerCase()}ic`,
      "A sample in a non-Latin script, Greek or Japanese",
    ]) {
      expect(hitsIn(text)).toEqual([]);
    }
  });

  test("the tag is found as an example in any case and with any subtag; words holding the two letters are not", () => {
    const up = TAG.toUpperCase();
    for (const text of [
      `language: "${TAG}"`,
      `"${up}"`,
      `"${up[0]}${TAG[1]}"`,
      `lang: '${TAG}-${up}'`,
      `"${TAG}-${TAG}"`,
      `"${TAG}-001"`,
      `"${TAG}-Latn"`,
      `Board language: ${TAG}.`,
      `Language: ${up}`,
      `lang: ${TAG}`,
      `locale=${TAG}`,
      `locale ${TAG}_${up}`,
      `LANG=${TAG}_${up}.UTF-8`,
      `the tag \`${TAG}\``,
    ]) {
      expect(hitsIn(text).map((h) => h.rule)).toEqual(["tag"]);
    }
    // A script subtag also names the script.
    expect(hitsIn(`"${TAG}-${SCRIPT_CODE}"`).map((h) => h.rule)).toEqual(["naming", "tag"]);
    for (const text of [
      "run the rule",
      "Board language: de.",
      'lang: "pt-BR"',
      "a truly rural run",
      "the language rules",
      `"${TAG}e"`,
      `gu${TAG}-ji`,
    ]) {
      expect(hitsIn(text)).toEqual([]);
    }
  });

  test("a file that is no text fails closed; a listed binary type and marked UTF-16 do not", () => {
    const bytes = (...b: number[]): Uint8Array => Uint8Array.from(b);
    expect(readAs("a.ts", bytes(0x61, 0x00, 0x62))).toEqual({
      kind: "unreadable",
      why: "control byte 0x00",
    });
    expect(readAs("a.md", bytes(0x61, 0xff, 0x62))).toEqual({
      kind: "unreadable",
      why: "not UTF-8",
    });
    // UTF-16 without a byte order mark: a NUL beside an ASCII letter, 0x04 beside a letter of the script.
    expect(readAs("a.md", bytes(0x61, 0x00)).kind).toBe("unreadable");
    expect(readAs("a.md", bytes(0x34, 0x04, 0x30, 0x04))).toEqual({
      kind: "unreadable",
      why: "control byte 0x04",
    });
    expect(readAs("a.md", bytes(0x61, 0x09, 0x0d, 0x0a, 0x0c)).kind).toBe("text");
    expect(readAs("icon.png", bytes(0x89, 0x50, 0x00))).toEqual({ kind: "binary" });
    const marked = readAs("a.md", bytes(0xff, 0xfe, 0x34, 0x04, 0x30, 0x04));
    expect(marked.kind).toBe("text");
    expect(hitsIn((marked as { text: string }).text).map((h) => h.rule)).toEqual([
      "letter",
      "letter",
    ]);
  });

  test("only the unreleased section of the changelog is in scope, and a changelog without it fails", () => {
    const log = `# Changelog\n\n## [Unreleased]\n\nNew.\n\n## [1.0.0] - 2026-01-01\n\nOld ${SCRIPT_NAME}.\n`;
    expect(unreleasedSection(log)).toBe("## [Unreleased]\n\nNew.\n");
    expect(hitsIn(unreleasedSection(log))).toEqual([]);
    expect(() => unreleasedSection(`# Changelog\n\n## [1.0.0]\n\nOld ${SCRIPT_NAME}.\n`)).toThrow(
      /no `## \[Unreleased\]` heading/u,
    );
  });
});
