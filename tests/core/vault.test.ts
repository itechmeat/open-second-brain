import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { renderExcerptSection } from "../../src/core/sources/provenance/capture-scope.ts";
import { KEY_VALUE_RE } from "../../src/core/paths/index.ts";
import { LINEAR_CEILING_MS } from "../helpers/linear-time.ts";
import { DEGRADATION_CODE, type DegradationNotice } from "../../src/core/integrity/degradation.ts";
import {
  FrontmatterKeyError,
  extractWikilinks,
  formatFrontmatter,
  listVaultPages,
  parseFrontmatter,
  parseFrontmatterText,
  parseFrontmatterTextWithNotices,
  parseFrontmatterWithNotices,
  writeFrontmatter,
  writeFrontmatterAtomic,
} from "../../src/core/vault.ts";
import { matchFrontmatterBlock } from "../../src/core/paths/index.ts";
import { slugify, titleSlug } from "../../src/core/text/index.ts";
import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { isRemotelyReadable } from "../../src/core/paths/index.ts";
import { remoteDenyVisibilityTokens } from "../../src/core/paths/index.ts";
import { classifyRetrievalTrust } from "../../src/core/rules/trust/retrieval-gate.ts";
import {
  capitalised,
  codePointsMatching,
  composedLetterOutsideLatin,
  graphemeOfCodePoints,
  letterWithLastingMark,
  wordsOutsideLatin,
} from "../helpers/unicode-samples.ts";

/** The real read-scope predicate over a page text's parsed frontmatter. */
function remoteReadable(text: string): boolean {
  const [meta] = parseFrontmatterText(text);
  return isRemotelyReadable(remoteDenyVisibilityTokens(meta), TRANSPORT_REACH.remote);
}
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-vault-test-"));
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe("parseFrontmatter", () => {
  test("extracts simple key/value fields", () => {
    const path = join(tmp, "note.md");
    writeFileSync(path, "---\ntitle: Hello World\ntags: test, example\n---\n\nBody text.\n");
    const [meta, body] = parseFrontmatter(path);
    expect(meta["title"]).toBe("Hello World");
    expect(meta["tags"]).toBe("test, example");
    expect(body).toBe("Body text.");
  });

  test("handles file without frontmatter", () => {
    const path = join(tmp, "note.md");
    writeFileSync(path, "Just a note.");
    const [meta, body] = parseFrontmatter(path);
    expect(meta).toEqual({});
    expect(body).toBe("Just a note.");
  });

  test("parses block-style YAML list into an array", () => {
    // Regression: the frontmatter reader only understood inline arrays
    // (`tags: [a, b]`) and silently dropped block sequences
    // (`tags:\n  - a\n  - b`). Block lists are what Obsidian's Properties
    // editor and several writers emit, so the dropped `tags` surfaced as
    // spurious `signal missing field: tags` errors in `o2b brain doctor`.
    const path = join(tmp, "note.md");
    writeFileSync(
      path,
      "---\nkind: brain-signal\ntags:\n  - brain\n  - brain/signal\n  - brain/topic/foo\ntopic: foo\nsignal: positive\n---\n\nBody.\n",
    );
    const [meta, body] = parseFrontmatter(path);
    expect(meta["kind"]).toBe("brain-signal");
    expect(meta["tags"]).toEqual(["brain", "brain/signal", "brain/topic/foo"]);
    expect(meta["topic"]).toBe("foo");
    expect(meta["signal"]).toBe("positive");
    expect(body).toBe("Body.");
  });

  test("block list with a bare empty dash item is not silently dropped", () => {
    // Regression for the CodeRabbit edge case: an isolated `-` (or `- `)
    // must NOT reset blockKey and drop the rest of the list. The empty
    // item surfaces as an empty-string element, and subsequent items are
    // still captured.
    const path = join(tmp, "note.md");
    writeFileSync(path, "---\ntags:\n  - brain\n  -\n  - brain/signal\n---\n\nBody.\n");
    const [meta] = parseFrontmatter(path);
    expect(meta["tags"]).toEqual(["brain", "", "brain/signal"]);
  });

  test("dash-prefixed string without whitespace is not a list item", () => {
    // `-foo` has no space after the dash, so it must NOT be parsed as a
    // block-list item (only `- foo` / bare `-` count). As a lone line it
    // is simply ignored as a non-key/value line.
    const path = join(tmp, "note.md");
    writeFileSync(path, "---\nkey: value\n-foo\nother: end\n---\n\nBody.\n");
    const [meta] = parseFrontmatter(path);
    expect(meta["key"]).toBe("value");
    expect(meta["other"]).toBe("end");
    expect(meta["-foo"]).toBeUndefined();
  });

  test("block-style list with quoted items parses as strings", () => {
    const path = join(tmp, "note.md");
    writeFileSync(path, '---\ntags:\n  - plain\n  - "needs, comma"\ntitle: Mixed\n---\n\nBody.\n');
    const [meta] = parseFrontmatter(path);
    expect(meta["tags"]).toEqual(["plain", "needs, comma"]);
  });

  test("empty scalar key (no following dash list) round-trips as empty string", () => {
    // A genuine null scalar (`key:` with no block list after it) must
    // stay an empty string, not be misread as a block-sequence header.
    const path = join(tmp, "note.md");
    writeFileSync(path, "---\ntitle: Hello\nsummary:\nbody: A note\n---\n\nBody.\n");
    const [meta] = parseFrontmatter(path);
    expect(meta["summary"]).toBe("");
    expect(meta["body"]).toBe("A note");
  });

  test("block list and inline array interleave correctly", () => {
    const path = join(tmp, "note.md");
    writeFileSync(path, "---\ninline: [x, y]\nblock:\n  - a\n  - b\ntail: end\n---\n\nBody.\n");
    const [meta] = parseFrontmatter(path);
    expect(meta["inline"]).toEqual(["x", "y"]);
    expect(meta["block"]).toEqual(["a", "b"]);
    expect(meta["tail"]).toBe("end");
  });

  test("handles missing file gracefully", () => {
    const [meta, body] = parseFrontmatter("/nonexistent/file.md");
    expect(meta).toEqual({});
    expect(body).toBe("");
  });
});

describe("parseFrontmatterText after a byte-order mark", () => {
  test("a byte-order mark before the opening fence still opens the block", () => {
    expect(parseFrontmatterText("\ufeff---\nvisibility: private\n---\nbody")).toEqual([
      { visibility: "private" },
      "body",
    ]);
  });
});

describe("parseFrontmatterText on a long run of spaces inside a line", () => {
  const RUN = 64 * 1024;
  for (const [name, line, value] of [
    ["a value", `source: a${" ".repeat(RUN)}b`, `a${" ".repeat(RUN)}b`],
    ["a list", `source: [a${" ".repeat(RUN)}b, c]`, [`a${" ".repeat(RUN)}b`, "c"]],
    ["a value after the run", `source:${" ".repeat(RUN)}b`, "b"],
  ] as const) {
    test(`${name} is read as it stands, in linear time`, () => {
      const started = performance.now();
      const [meta] = parseFrontmatterText(`---\n${line}\n---\nbody`);
      expect(performance.now() - started).toBeLessThan(1000);
      expect(meta).toEqual({ source: value });
    });
  }

  test("a line that is no key line after such a run is refused in linear time", () => {
    const started = performance.now();
    KEY_VALUE_RE.exec(`source:${" ".repeat(RUN)}a\rb`);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  test("the key line keeps its reading", () => {
    for (const [line, value] of [
      ["k: v", "v"],
      ["k:", ""],
      ["k:   ", ""],
      ["k : a b  ", "a b"],
      ["k: v\r", "v"],
      ["k: : x", ": x"],
    ] as const) {
      expect([line, KEY_VALUE_RE.exec(line)?.slice(1)]).toEqual([line, ["k", value]]);
    }
    for (const line of ["k: a\rb", "1k: v", "k v"]) expect(KEY_VALUE_RE.exec(line)).toBeNull();
  });
});

describe("parseFrontmatterText on an unclosed opener", () => {
  test("stays linear on a long run of blank lines after the opening fence", () => {
    const text = `---${"\n".repeat(256 * 1024)}name: kept`;
    const started = performance.now();
    const [meta, body] = parseFrontmatterText(text);
    expect(performance.now() - started).toBeLessThan(LINEAR_CEILING_MS);
    expect(meta).toEqual({});
    expect(body).toBe(text.trim());
  });

  test("blank lines after the opening fence still open the block", () => {
    expect(parseFrontmatterText("---\n\nname: kept\n---\nbody")).toEqual([
      { name: "kept" },
      "body",
    ]);
  });
});

/** The `title` a frontmatter block holding only `title: <scalar>` reads as. */
function titleOf(scalar: string) {
  return parseFrontmatterText(`---\ntitle: ${scalar}\n---\nbody`)[0]["title"];
}

describe("parseFrontmatterText on \\u escapes in a double-quoted scalar", () => {
  test("a \\u escape reads as its code unit", () => {
    expect(titleOf('"a:\\u003ab"')).toBe("a::b");
    expect(titleOf('"x\\u0085y"')).toBe("x\u0085y");
    expect(titleOf('"p\\u2028q\\u2029r\\u0001s"')).toBe("p\u2028q\u2029r\u0001s");
  });

  test("an escaped backslash before u003a reads as a backslash and u003a", () => {
    expect(titleOf('"a\\\\u003ab"')).toBe("a\\u003ab");
  });

  test("a \\u with fewer than four hex digits stays as written", () => {
    expect(titleOf('"a\\u12 b"')).toBe("a\\u12 b");
    expect(titleOf('"a\\u12"')).toBe("a\\u12");
  });

  test("a literal backslash-u value round-trips through formatFrontmatter", () => {
    const value = "C:\\u0041 and \\\\u003a";
    const text = formatFrontmatter({ title: value, tags: [value, "plain"] }, "body");
    const [meta] = parseFrontmatterText(text);
    expect(meta["title"]).toBe(value);
    expect(meta["tags"]).toEqual([value, "plain"]);
    expect(formatFrontmatter(meta, "body")).toBe(text);
  });
});

describe("parseFrontmatterWithNotices", () => {
  test("a dash-prefixed non-list line yields exactly one notice naming the line", () => {
    // `-foo` is pinned above as "simply ignored as a non-key/value line".
    // Ignoring it is still the right control flow; what was missing is the
    // trace. The parse result must stay identical to `parseFrontmatterText`.
    const text = "---\nkey: value\n-foo\nother: end\n---\n\nBody.\n";
    const [meta, body, notices] = parseFrontmatterTextWithNotices(text);
    expect(meta["key"]).toBe("value");
    expect(meta["other"]).toBe("end");
    expect(meta["-foo"]).toBeUndefined();
    expect(body).toBe("Body.");
    expect(notices).toHaveLength(1);
    expect(notices[0]!.code).toBe(DEGRADATION_CODE.frontmatterLineDropped);
    expect(notices[0]!.detail).toContain("-foo");
  });

  test("supported grammar produces no notices at all", () => {
    // The block-list regression from 426d06f8 is SUPPORTED grammar, so it
    // must parse and stay silent. Blank lines and `#` comments are content
    // the format expects to skip and are likewise not drops.
    const text =
      "---\nkind: brain-signal\n\n# a comment\ntags:\n  - brain\n  - brain/signal\n  -\ninline: [x, y]\nsummary:\ntopic: foo\n---\n\nBody.\n";
    const [meta, , notices] = parseFrontmatterTextWithNotices(text);
    expect(meta["tags"]).toEqual(["brain", "brain/signal", ""]);
    expect(meta["inline"]).toEqual(["x", "y"]);
    expect(meta["summary"]).toBe("");
    expect(notices).toEqual([]);
  });

  test("a note with no frontmatter block at all produces no notices", () => {
    const [meta, body, notices] = parseFrontmatterTextWithNotices("Just a note.");
    expect(meta).toEqual({});
    expect(body).toBe("Just a note.");
    expect(notices).toEqual([]);
  });

  test("an orphan block-list item outside any open key is reported", () => {
    // A dash item with no preceding `key:` header has nowhere to land, so
    // the scanner drops it. Today that is structurally silent.
    const text = "---\n- orphan\ntitle: T\n---\n\nBody.\n";
    const [meta, , notices] = parseFrontmatterTextWithNotices(text);
    expect(meta["title"]).toBe("T");
    expect(notices).toHaveLength(1);
    expect(notices[0]!.code).toBe(DEGRADATION_CODE.frontmatterLineDropped);
    expect(notices[0]!.detail).toContain("orphan");
  });

  test("every dropped line is reported, and the notice carries the caller's site and path", () => {
    const text = "---\nkey: value\n-foo\n> folded\ntitle: T\n---\n\nBody.\n";
    const [, , notices] = parseFrontmatterTextWithNotices(text, {
      site: "unit-test",
      path: "notes/a.md",
    });
    expect(notices).toHaveLength(2);
    for (const n of notices) {
      expect(n.site).toBe("unit-test");
      expect(n.path).toBe("notes/a.md");
    }
  });

  test("an unreadable file yields one frontmatter-unreadable notice naming the path", () => {
    const missing = join(tmp, "nope", "gone.md");
    const [meta, body, notices] = parseFrontmatterWithNotices(missing);
    expect(meta).toEqual({});
    expect(body).toBe("");
    expect(notices).toHaveLength(1);
    expect(notices[0]!.code).toBe(DEGRADATION_CODE.frontmatterUnreadable);
    expect(notices[0]!.path).toBe(missing);
  });

  test("the path form attributes line drops to the file it read", () => {
    const path = join(tmp, "note.md");
    writeFileSync(path, "---\nkey: value\n-foo\n---\n\nBody.\n");
    const [meta, , notices] = parseFrontmatterWithNotices(path, { site: "unit-test" });
    expect(meta["key"]).toBe("value");
    expect(notices).toHaveLength(1);
    expect(notices[0]!.path).toBe(path);
    expect(notices[0]!.site).toBe("unit-test");
  });

  test("the two-tuple functions delegate and stay byte-identical", () => {
    const text = "---\nkey: value\n-foo\ntags:\n  - a\n---\n\nBody.\n";
    const [meta, body] = parseFrontmatterText(text);
    const [metaN, bodyN] = parseFrontmatterTextWithNotices(text);
    expect(meta).toEqual(metaN);
    expect(body).toBe(bodyN);

    const path = join(tmp, "note.md");
    writeFileSync(path, text);
    const [fileMeta, fileBody] = parseFrontmatter(path);
    const [fileMetaN, fileBodyN, notices] = parseFrontmatterWithNotices(path);
    expect(fileMeta).toEqual(fileMetaN);
    expect(fileBody).toBe(fileBodyN);
    expect(notices).toHaveLength(1);
  });

  test("a very long dropped line is truncated in the notice detail", () => {
    const long = "x".repeat(500);
    const [, , notices] = parseFrontmatterTextWithNotices(`---\n${long}\n---\n\nBody.\n`);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.detail.length).toBeLessThan(300);
  });
});

describe("writeFrontmatter", () => {
  test("roundtrip preserves title and body", () => {
    const path = join(tmp, "note.md");
    writeFrontmatter(path, { title: "Roundtrip" }, "The body.");
    const [meta, body] = parseFrontmatter(path);
    expect(meta["title"]).toBe("Roundtrip");
    expect(body).toBe("The body.");
  });

  test("serializes lists as inline arrays", () => {
    const path = join(tmp, "note.md");
    writeFrontmatter(path, { title: "Tagged", tags: ["draft", "demo"] }, "Body.");
    const text = readFileSync(path, "utf8");
    expect(text).toContain("tags: [draft, demo]");
  });

  test("quotes list values with special chars", () => {
    const path = join(tmp, "note.md");
    writeFrontmatter(path, { tags: ["plain", "needs, comma"] }, "Body.");
    const text = readFileSync(path, "utf8");
    expect(text).toContain('tags: [plain, "needs, comma"]');
  });

  test("quotes scalars containing colon-space", () => {
    const path = join(tmp, "note.md");
    writeFrontmatter(path, { title: "Hello: world" }, "Body.");
    const text = readFileSync(path, "utf8");
    expect(text).toContain('title: "Hello: world"');
  });

  test("escapes control characters", () => {
    const path = join(tmp, "note.md");
    writeFrontmatter(path, { summary: "line one\nline two" }, "Body.");
    const text = readFileSync(path, "utf8");
    expect(text).toContain('summary: "line one\\nline two"');
  });

  test("inline array with quoted comma round-trips", () => {
    const path = join(tmp, "note.md");
    writeFrontmatter(path, { tags: ["plain", "needs, comma", "third"] }, "Body.");
    const [meta] = parseFrontmatter(path);
    expect(meta["tags"]).toEqual(["plain", "needs, comma", "third"]);
  });

  test("empty inline array round-trips to []", () => {
    const path = join(tmp, "note.md");
    writeFrontmatter(path, { tags: [] as string[] }, "Body.");
    const [meta] = parseFrontmatter(path);
    expect(meta["tags"]).toEqual([]);
  });

  test("double-quoted scalar with quotes round-trips without escape amplification", () => {
    // The formatter escapes `"` to `\"` inside double-quoted scalars;
    // the parser must unescape symmetrically. Before the fix every
    // parse -> format cycle doubled the backslashes, which is how the
    // live vault accumulated \\\\\\" chains in preference frontmatter.
    const path = join(tmp, "note.md");
    const value = 'phrasing like "faisons ainsi :" or "ça me va"';
    writeFrontmatter(path, { principle: value }, "Body.");
    const [meta] = parseFrontmatter(path);
    expect(meta["principle"]).toBe(value);

    // Second cycle: rewrite what we parsed; bytes must be stable.
    const firstBytes = readFileSync(path, "utf8");
    writeFrontmatter(path, { principle: meta["principle"] as string }, "Body.");
    expect(readFileSync(path, "utf8")).toBe(firstBytes);
  });

  test("escaped newline and backslash round-trip through double-quoted scalars", () => {
    const path = join(tmp, "note.md");
    const value = "line one\nline two with backslash \\ and tab\there";
    writeFrontmatter(path, { summary: value }, "Body.");
    const [meta] = parseFrontmatter(path);
    expect(meta["summary"]).toBe(value);
  });

  test("inline array elements with quotes round-trip", () => {
    const path = join(tmp, "note.md");
    const tags = ["plain", 'say "hi"'];
    writeFrontmatter(path, { tags }, "Body.");
    const [meta] = parseFrontmatter(path);
    expect(meta["tags"]).toEqual(tags);
  });
});

describe("slugify", () => {
  test("lowercases and replaces punctuation", () => {
    expect(slugify("Hello, World!")).toBe("hello-world");
  });

  test("empty / punctuation-only inputs fall back to a stable unnamed-<hash>", () => {
    // Every input that slugifies to nothing must land on `unnamed-<hex>` —
    // never a bare `-`, empty string, or traversal-capable name.
    const fallback = /^unnamed-[0-9a-f]{8}$/;
    for (const input of [
      "", // empty
      "   ", // whitespace-only
      "---", // punctuation-only
      "@", // single symbol
      "!!!", // repeated punctuation
      "★ ☆ ☃", // dingbat / geometric symbols
      "🙂🙂", // emoji-only
      "́̈", // bare combining marks (acute + diaeresis)
    ]) {
      expect(slugify(input)).toMatch(fallback);
    }
  });

  test("fallback is stable per-input and distinct across inputs", () => {
    // Same title → same basename (stable across devices / re-slug)...
    expect(slugify("@")).toBe(slugify("@"));
    // ...normalized: leading/trailing whitespace and case do not fork it.
    expect(slugify("  @  ")).toBe(slugify("@"));
    // ...but different punctuation-only titles must not collide on one name.
    expect(slugify("@")).not.toBe(slugify("!!!"));
  });

  test("fallback is idempotent under a second slugify pass", () => {
    const once = slugify("@");
    expect(slugify(once)).toBe(once);
  });

  test("truncates long input to 64 chars", () => {
    expect(slugify("a".repeat(200)).length).toBe(64);
  });
});

describe("titleSlug", () => {
  test("an ASCII title gets exactly the slug slugify gives it", () => {
    for (const title of [
      "Hello, World!",
      "Adopt Bun as the primary runtime",
      "  --Mixed_Case 42 / v2.1--  ",
      "a".repeat(200),
      `${"word ".repeat(20)}tail`,
      "@",
      "",
    ]) {
      expect(titleSlug(title)).toBe(slugify(title));
    }
  });

  test("letters and digits of any script stay", () => {
    // Built from Unicode properties: cased letters outside the Latin
    // script, words written with combining marks that NFC keeps,
    // ideographs, and a decimal digit beyond ASCII.
    const [first, second] = wordsOutsideLatin(2, 4, "lower") as [string, string];
    expect(titleSlug(`${capitalised(first)}-${second} release checklist`)).toBe(
      `${first}-${second}-release-checklist`,
    );
    expect(titleSlug("Café crème brûlée")).toBe("café-crème-brûlée");
    const markedOne = graphemeOfCodePoints(3);
    const markedTwo = letterWithLastingMark().text;
    expect(titleSlug(`${markedOne} ${markedTwo}`)).toBe(`${markedOne}-${markedTwo}`);
    const [left, right] = wordsOutsideLatin(2, 2, "ideograph") as [string, string];
    const [digit] = codePointsMatching(/\p{Nd}/u, 1) as [string];
    expect(titleSlug(`${left} ${right} ${digit}`)).toBe(`${left}-${right}-${digit}`);
  });

  test("composed and decomposed forms give one NFC slug", () => {
    // A letter outside the Latin script that NFD splits into a base and a
    // combining mark, beside an accented Latin letter.
    const { composed: letter, decomposed } = composedLetterOutsideLatin();
    const [tail] = wordsOutsideLatin(1, 3, "lower") as [string];
    const composed = titleSlug(`${letter}${tail} é`);
    expect(titleSlug(`${decomposed}${tail} e\u0301`)).toBe(composed);
    expect(composed).toBe(composed.normalize("NFC"));
  });

  test("a title with no letter or digit falls back to the stable unnamed-<hash>", () => {
    expect(titleSlug("★ ☆")).toMatch(/^unnamed-[0-9a-f]{8}$/);
    expect(titleSlug("★ ☆")).toBe(titleSlug("★ ☆"));
    expect(titleSlug("★ ☆")).not.toBe(titleSlug("🙂"));
  });

  test("a key with only combining marks left (variation selectors) falls back to the hash", () => {
    // U+FE0F is a nonspacing mark: once the symbol before it is dropped,
    // the two titles would share the key "️".
    const heart = titleSlug("❤️");
    const sun = titleSlug("☀️");
    expect(heart).toMatch(/^unnamed-[0-9a-f]{8}$/);
    expect(sun).toMatch(/^unnamed-[0-9a-f]{8}$/);
    expect(heart).not.toBe(sun);
    // A mark beside a letter or digit stays.
    expect(titleSlug("é ️")).toBe("é-️".normalize("NFC"));
  });

  test("a key that is a Windows device name is never a whole basename", () => {
    // Windows reserves these in every folder and with any extension,
    // the superscript-digit COM and LPT ports included.
    const reserved = ["CON", "prn", "Aux", "NUL", "COM1", "com0", "LPT9", "COM¹", "lpt²", "COM³"];
    const device = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/u;
    const slugs = reserved.map((title) => titleSlug(title));
    for (const slug of slugs) {
      expect(device.test(slug)).toBe(false);
      // Still readable, still stable, and a lookup by the slug resolves to it.
      expect(titleSlug(slug)).toBe(slug);
    }
    expect(titleSlug("COM¹")).toMatch(/^com¹-[0-9a-f]{8}$/u);
    expect(titleSlug("con")).toBe(titleSlug("CON"));
    expect(new Set(slugs).size).toBe(reserved.length);
    // A longer name that only starts with one is an ordinary key.
    expect(titleSlug("Console log")).toBe("console-log");
    expect(titleSlug("COM10")).toBe("com10");
  });

  test("it caps at 64 code units without splitting a surrogate pair and is idempotent", () => {
    // A lowercase letter outside the Latin script, one code unit, and two
    // words of such letters; built from Unicode properties.
    const [run, one, two] = wordsOutsideLatin(3, 4, "lower") as [string, string, string];
    const letter = [...run][0]!;
    const long = titleSlug(letter.repeat(200));
    expect(long).toBe(letter.repeat(64));
    const astral = titleSlug(`${"a".repeat(63)}𝐀𝐀`);
    expect(astral).toBe("a".repeat(63));
    for (const title of [`${capitalised(one)}-${two} release`, "Café", "★", "x".repeat(90)]) {
      const once = titleSlug(title);
      expect(titleSlug(once)).toBe(once);
    }
  });
});

describe("extractWikilinks", () => {
  test("simple links", () => {
    expect(extractWikilinks("See [[Target]] and [[Other]] for details.")).toEqual([
      "Target",
      "Other",
    ]);
  });

  test("ignores media file extensions", () => {
    expect(extractWikilinks("Look at ![[photo.png]] and [[concept]].")).toEqual(["concept"]);
  });

  test("ignores code blocks", () => {
    expect(extractWikilinks("```\n[[not-a-link]]\n```\nReal: [[real-link]]")).toEqual([
      "real-link",
    ]);
  });

  test("deduplicates", () => {
    expect(extractWikilinks("[[A]] [[A]] [[B]]")).toEqual(["A", "B"]);
  });

  test("a longer fence is not closed by a shorter backtick run inside it", () => {
    const content = "````\nx ```\n[[Hidden/Note.md]]\n````\nReal: [[real-link]]";
    expect(extractWikilinks(content)).toEqual(["real-link"]);
  });

  test("a stored excerpt never contributes links, whatever backtick runs it holds", () => {
    // The excerpt is fetched text; its wikilinks are quoted content, not
    // edges of the page that stores it.
    for (const excerpt of ["x ```\n[[Secret/Note.md]]\n", "```` [[A]] ``` [[B]]", "`` [[C]] ```"]) {
      expect(extractWikilinks(renderExcerptSection(excerpt))).toEqual([]);
    }
  });

  test("stays linear on long backtick runs", () => {
    const largestExcerpt = renderExcerptSection("`".repeat(65_536));
    for (const content of ["`".repeat(256 * 1024), `${largestExcerpt}\n[[after]]`]) {
      const started = performance.now();
      extractWikilinks(content);
      expect(performance.now() - started).toBeLessThan(LINEAR_CEILING_MS);
    }
    expect(extractWikilinks(`${largestExcerpt}\n[[after]]`)).toEqual(["after"]);
  });

  test("an unclosed backtick run hides no link after it", () => {
    const content = "Intro ```\nsee [[Alpha]] and [[Beta]]\nthen `x` and [[Gamma]]";
    expect(extractWikilinks(content)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(extractWikilinks("Intro ``\nsee [[Alpha]]\nthen `x`")).toEqual(["Alpha"]);
  });

  test("a tilde fence masks its links like a backtick fence", () => {
    expect(extractWikilinks("~~~\n[[in-tilde-fence]]\n~~~\nReal: [[real-link]]")).toEqual([
      "real-link",
    ]);
  });

  test("an escaped opening bracket opens no link", () => {
    // `\[[a]]` is CommonMark for the literal text `[[a]]`; the same
    // odd-backslash-run rule the neutralizer's detector applies, so an
    // enforce-mode write can never leave extractable structure behind.
    expect(extractWikilinks("\\[[a]]")).toEqual([]);
  });

  test("an escaped opening bracket across a newline opens no link", () => {
    expect(extractWikilinks("\\[[a\nb]]")).toEqual([]);
  });

  test("an escaped closing bracket closes no link", () => {
    expect(extractWikilinks("[[a\\]]")).toEqual([]);
    expect(extractWikilinks("[[a\nb\\]]")).toEqual([]);
  });

  test("a link after an even backslash run stays live", () => {
    // `\\` is an escaped backslash, so the `[[` that follows it is not
    // escaped data - the run before the brackets is even.
    expect(extractWikilinks("\\\\[[a]]")).toEqual(["a"]);
  });

  test("an escaped link beside a live one leaves only the live one", () => {
    expect(extractWikilinks("\\[[a]] and [[b]]")).toEqual(["b"]);
  });
});

/**
 * None of these pages carries the reserved visibility token, so the walk
 * answers identically at either reach; the cases that DO turn on it live
 * in `tests/core/vault/list-vault-pages-visibility.test.ts`.
 */
const REACH_AGNOSTIC = TRANSPORT_REACH.local;

describe("listVaultPages", () => {
  test("discovers Markdown files", () => {
    writeFileSync(join(tmp, "page1.md"), "---\ntitle: Alpha\n---\n\nContent.");
    writeFileSync(join(tmp, "page2.md"), "Beta content without frontmatter.");
    const pages = listVaultPages(tmp, { reach: REACH_AGNOSTIC });
    expect(pages.length).toBe(2);
    const titles = pages.map((p) => p.title);
    expect(titles).toContain("Alpha");
    expect(titles).toContain("page2");
  });

  test("skips excluded dirs", () => {
    writeFileSync(join(tmp, "page.md"), "Content.");
    mkdirSync(join(tmp, ".obsidian"));
    writeFileSync(join(tmp, ".obsidian", "hidden.md"), "Hidden.");
    expect(listVaultPages(tmp, { reach: REACH_AGNOSTIC }).length).toBe(1);
  });

  test("skips excluded files (index.md, log.md)", () => {
    writeFileSync(join(tmp, "page.md"), "Content.");
    writeFileSync(join(tmp, "index.md"), "Index.");
    const pages = listVaultPages(tmp, { reach: REACH_AGNOSTIC });
    expect(pages.length).toBe(1);
    expect(pages[0]!.title).toBe("page");
  });

  test("an opt-in notices sink collects dropped frontmatter lines per page", () => {
    writeFileSync(join(tmp, "clean.md"), "---\ntitle: Alpha\ntags:\n  - a\n---\n\nContent.");
    writeFileSync(join(tmp, "odd.md"), "---\ntitle: Beta\n-foo\n---\n\nContent.");
    const notices: DegradationNotice[] = [];
    const pages = listVaultPages(tmp, { notices, reach: REACH_AGNOSTIC });
    // Control flow unchanged: the odd page is still listed.
    expect(pages.length).toBe(2);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.code).toBe(DEGRADATION_CODE.frontmatterLineDropped);
    expect(notices[0]!.path).toBe(join(tmp, "odd.md"));
  });

  test("the notices sink stays empty for a vault with supported grammar only", () => {
    writeFileSync(join(tmp, "clean.md"), "---\ntitle: Alpha\ntags:\n  - a\n---\n\nContent.");
    writeFileSync(join(tmp, "plain.md"), "No frontmatter at all.");
    const notices: DegradationNotice[] = [];
    listVaultPages(tmp, { notices, reach: REACH_AGNOSTIC });
    expect(notices).toEqual([]);
  });

  // chmod cannot deny access on Windows or as root (tests/helpers/platform.ts).
  test.skipIf(CHMOD_CANNOT_DENY)(
    "a directory the walker cannot read is reported instead of vanishing",
    () => {
      writeFileSync(join(tmp, "page.md"), "Content.");
      const locked = join(tmp, "locked");
      mkdirSync(locked);
      writeFileSync(join(locked, "inner.md"), "Inner.");
      chmodSync(locked, 0o000);
      const notices: DegradationNotice[] = [];
      try {
        const pages = listVaultPages(tmp, { notices, reach: REACH_AGNOSTIC });
        // Same control flow as before: the unreadable subtree is skipped.
        expect(pages.length).toBe(1);
        expect(notices).toHaveLength(1);
        expect(notices[0]!.code).toBe(DEGRADATION_CODE.vaultWalkEntrySkipped);
        expect(notices[0]!.path).toBe(locked);
      } finally {
        chmodSync(locked, 0o755);
      }
    },
  );

  test("orders titles with numeric-aware fixed-locale collation", () => {
    // Written in scrambled filename order so the directory listing cannot
    // fake the assertion: the sort itself must decide the output order.
    writeFileSync(join(tmp, "b.md"), "---\ntitle: note 2\n---\n\nContent.");
    writeFileSync(join(tmp, "a.md"), "---\ntitle: note 10\n---\n\nContent.");
    writeFileSync(join(tmp, "d.md"), "---\ntitle: Café\n---\n\nContent.");
    writeFileSync(join(tmp, "c.md"), "---\ntitle: Cafe\n---\n\nContent.");
    writeFileSync(join(tmp, "e.md"), "---\ntitle: note 1\n---\n\nContent.");
    const titles = listVaultPages(tmp, { reach: REACH_AGNOSTIC }).map((p) => p.title);
    // Numeric: "note 2" precedes "note 10", which a lexicographic read
    // gets backwards. Adjacent accent grouping: "Café" sorts beside "Cafe".
    // The order is a property of the listing, not of the host, because the
    // collation is fixed-locale - a bare `localeCompare` answers to
    // whatever default locale the machine runs under.
    expect(titles).toEqual(["Cafe", "Café", "note 1", "note 2", "note 10"]);
  });
});

describe("formatFrontmatter refuses a key the parser could not read back", () => {
  // The emitter escaped VALUES but emitted KEYS raw, so a key carrying a
  // newline emitted extra frontmatter lines. Because `update_note` merges
  // `{...existing, ...caller}` and the scanner is last-wins, that let a
  // caller override a frontmatter key it was not asked to touch. The
  // guarantee belongs at the emitter so every writer inherits it.
  for (const [label, key] of [
    ["a newline", "title\nowner"],
    ["a carriage return", "title\rowner"],
    ["a colon", "ti:tle"],
    ["a leading digit", "1title"],
    ["a space", "my title"],
    ["an empty key", ""],
  ] as const) {
    test(`${label} is refused`, () => {
      expect(() => formatFrontmatter({ [key]: "v" }, "body")).toThrow(FrontmatterKeyError);
    });
  }

  test("a conforming key still round-trips through the parser", () => {
    const text = formatFrontmatter({ title: "T", owner_name: "a-b", x2: "v" }, "body");
    const [meta] = parseFrontmatterText(text);
    expect(meta).toEqual({ title: "T", owner_name: "a-b", x2: "v" });
  });

  test("the refusal fires before any byte reaches disk", () => {
    const path = join(tmp, "note.md");
    expect(() => writeFrontmatter(path, { "a\nb: c": "v" }, "body")).toThrow(FrontmatterKeyError);
    expect(existsSync(path)).toBe(false);
  });
});

function ageMtime(path: string): number {
  const past = Date.now() / 1000 - 60;
  utimesSync(path, past, past);
  return statSync(path).mtimeMs;
}

/**
 * mtime stability on the overwrite branch (p4-silent-failure-hardening,
 * Task 6). `writeFrontmatterAtomic` goes through the atomic rename
 * pipeline, which lands a fresh inode on every call: a re-render that
 * produced the exact bytes already on disk still bumped the file's
 * mtime, and every mtime consumer downstream (recency ranking, validity
 * windows, vault-delta counts) read that phantom bump as a change. The
 * overwrite branch now skips byte-identical targets and reports whether
 * it wrote.
 */
describe("writeFrontmatterAtomic mtime stability", () => {
  test("an overwrite of identical content leaves the mtime alone and reports no write", () => {
    const path = join(tmp, "note.md");
    writeFrontmatterAtomic(path, { title: "T" }, "body", { overwrite: true });
    const mtime = ageMtime(path);

    const wrote = writeFrontmatterAtomic(path, { title: "T" }, "body", { overwrite: true });

    expect(wrote).toBe(false);
    expect(statSync(path).mtimeMs).toBe(mtime);
    expect(readFileSync(path, "utf8")).toContain("body");
  });

  test("an overwrite of changed content still rewrites and reports the write", () => {
    const path = join(tmp, "note.md");
    writeFrontmatterAtomic(path, { title: "T" }, "body", { overwrite: true });
    const mtime = ageMtime(path);

    const wrote = writeFrontmatterAtomic(path, { title: "T" }, "body2", { overwrite: true });

    expect(wrote).toBe(true);
    expect(statSync(path).mtimeMs).toBeGreaterThan(mtime);
    expect(readFileSync(path, "utf8")).toContain("body2");
  });

  test("the exclusive create is untouched by the gate and reports its write", () => {
    const path = join(tmp, "fresh.md");
    const wrote = writeFrontmatterAtomic(path, { title: "T" }, "body");
    expect(wrote).toBe(true);
    expect(existsSync(path)).toBe(true);
    // The no-overwrite branch keeps its collision semantics: it refuses,
    // it does not compare and skip.
    expect(() => writeFrontmatterAtomic(path, { title: "T" }, "other")).toThrow();
  });
});

describe("matchFrontmatterBlock on an empty frontmatter block", () => {
  // GitHub issue 401: `formatFrontmatter({}, body)` writes `---\n---\n\n<body>`,
  // and the pre-401 pattern could not read that pair back, so the body was
  // hidden, the next append added a second empty pair, and the one after
  // was refused as lossy. The empty rule reads back exactly what the
  // emitter writes and nothing that merely looks like a pair.
  test.each([
    [
      "an empty pair over a body",
      "---\n---\n\n# Example\n\nSome text.\n",
      "",
      "\n# Example\n\nSome text.\n",
    ],
    [
      "an empty pair with a --- rule later in the body",
      "---\n---\n\n# Example\n\nSome text.\n\n---\n\nMore text.\n",
      "",
      "\n# Example\n\nSome text.\n\n---\n\nMore text.\n",
    ],
    [
      "a note already damaged by an earlier release: the second pair is body",
      "---\n---\n\n---\n---\n\n# Example\n",
      "",
      "\n---\n---\n\n# Example\n",
    ],
    [
      "a sloppy close keeps its block",
      "---\ntitle: a\n---junk\nbody\n",
      "title: a",
      "junk\nbody\n",
    ],
    ["a four-dash line is not a close fence", "---\n----\nbody\n", null, null],
    [
      "a key line right after the pair keeps its two-line block",
      "---\n---x: 1\ntitle: a\n---\nbody\n",
      "---x: 1\ntitle: a",
      "body\n",
    ],
    ["an empty pair at the end of the text", "---\n---", "", ""],
    ["trailing spaces on both fences, text end after the closer", "---  \n---  \n", "", ""],
    [
      "CRLF fences with a blank line before the body",
      "---\r\n---\r\n\r\nbody\r\n",
      "",
      "\r\nbody\r\n",
    ],
    ["the empty block ends at its closer's own line end", "---\n---\n\n  x", "", "\n  x"],
  ])("%s", (_label, text, block, rest) => {
    const match = matchFrontmatterBlock(text);
    if (block === null) {
      expect(match).toBeNull();
      return;
    }
    expect(match).not.toBeNull();
    expect(match!.block).toBe(block);
    expect(text.slice(match!.length)).toBe(rest!);
    expect(match!.length).toBe(text.length - rest!.length);
  });

  test("a pair followed straight by a key line is not an empty block", () => {
    // The page's effective visibility is what it has always been here: the
    // block is `---\nvisibility: private`, line 1 is dropped with a notice,
    // and the value still resolves. No blank line after the pair means no
    // empty block.
    const text = "---\n---\nvisibility: private\n---\nsecret\n";
    const match = matchFrontmatterBlock(text);
    expect(match).not.toBeNull();
    expect(match!.block).toBe("---\nvisibility: private");
    const [meta, body, notices] = parseFrontmatterTextWithNotices(text);
    expect(meta["visibility"]).toBe("private");
    expect(body).toBe("secret");
    expect(notices).toHaveLength(1);
    expect(notices[0]!.code).toBe(DEGRADATION_CODE.frontmatterLineDropped);
  });

  test("an empty block parses to an empty map and its body, with no notices", () => {
    const [meta, body, notices] = parseFrontmatterTextWithNotices("---\n---\n\nbody\n");
    expect([meta, body, notices]).toEqual([{}, "body", []]);
  });

  test("a long run of blank or space lines after an unclosed opener stays linear", () => {
    // The empty rule's opener takes horizontal whitespace only, like the
    // main pattern's, so neither re-scans the run once per line.
    for (const pad of ["\n".repeat(50_000), " ".repeat(50_000)]) {
      const started = performance.now();
      expect(matchFrontmatterBlock(`---\n${pad}`)).toBeNull();
      expect(performance.now() - started).toBeLessThan(LINEAR_CEILING_MS);
    }
  });

  test("a long run of blank or space lines BEFORE the closer stays linear", () => {
    // Decision 3 of issue 401's review: the run then a fence, so the
    // timed path actually reaches the second fence instead of failing at
    // the opener - the lazy body must not rescan the run per line.
    // Blank lines are body lines (the run minus one newline is the
    // block); a run of spaces is horizontal-only before the closer's
    // newline, so no block closes and the answer is null - also linear.
    const blankText = `---\n${"\n".repeat(50_000)}---\nbody\n`;
    const started = performance.now();
    const blank = matchFrontmatterBlock(blankText);
    expect(blank).not.toBeNull();
    expect(blank!.block).toBe("\n".repeat(49_999));
    expect(blankText.slice(blank!.length)).toBe("body\n");
    expect(performance.now() - started).toBeLessThan(LINEAR_CEILING_MS);

    const spaceStarted = performance.now();
    expect(matchFrontmatterBlock(`---\n${" ".repeat(50_000)}---\nbody\n`)).toBeNull();
    expect(performance.now() - spaceStarted).toBeLessThan(LINEAR_CEILING_MS);
  });
});

describe("an ambiguous empty pair keeps its boundary keys (issue 401 review)", () => {
  // A page whose text after an empty fence pair holds key lines before a
  // later fence - typically imported Markdown whose template wrapped a
  // YAML document that already carried its own `---` - reads both as an
  // empty block and, the old way, as a block carrying those keys. The
  // old reading wins whenever it yields any key: nothing a filter reads
  // (visibility, provenance, an owner, a status) is lost, so a remote
  // read cannot turn from denied to allowed, an export block cannot
  // lapse, and a quarantined page stays quarantined.
  const ambiguous =
    "---\n---\n\nvisibility: private\norigin_channel: mcp-tool\ncontent_class: prompt-derived\n---\nsecret\n";

  test("the three-key pair keeps all three keys and its remote read stays denied", () => {
    const match = matchFrontmatterBlock(ambiguous);
    expect(match).not.toBeNull();
    expect(match!.block).toBe(
      "---\n\nvisibility: private\norigin_channel: mcp-tool\ncontent_class: prompt-derived",
    );
    expect(ambiguous.slice(match!.length)).toBe("secret\n");
    const [meta, body] = parseFrontmatterTextWithNotices(ambiguous);
    expect(meta).toEqual({
      visibility: "private",
      origin_channel: "mcp-tool",
      content_class: "prompt-derived",
    });
    expect(body).toBe("secret");
    expect(remoteReadable(ambiguous)).toBe(false);
  });

  test("an indented boundary key, which the parser reads after trimming, keeps the old reading too", () => {
    const text = "---\n---\n\n  visibility: private\n---\nsecret\n";
    expect(parseFrontmatterTextWithNotices(text)[0]).toEqual({ visibility: "private" });
    expect(remoteReadable(text)).toBe(false);
  });

  test("the same shape with only access: private denies the remote read too", () => {
    const text = "---\n---\n\naccess: private\n---\nsecret\n";
    const match = matchFrontmatterBlock(text);
    expect(match).not.toBeNull();
    expect(match!.block).toBe("---\n\naccess: private");
    const [meta, body] = parseFrontmatterTextWithNotices(text);
    expect(meta).toEqual({ access: "private" });
    expect(body).toBe("secret");
    expect(remoteReadable(text)).toBe(false);
  });

  test.each([
    [
      "a setext heading after the pair holds no key line: the pair is empty",
      "---\n---\n\nTitle\n---\ntext",
      "",
      "\nTitle\n---\ntext",
    ],
    [
      "any key line after the pair keeps the old reading, not only a boundary key",
      "---\n---\n\ntitle: x\n---\ntext",
      "---\n\ntitle: x",
      "text",
    ],
  ])("%s", (_label, text, block, rest) => {
    const match = matchFrontmatterBlock(text);
    expect(match).not.toBeNull();
    expect(match!.block).toBe(block);
    expect(text.slice(match!.length)).toBe(rest);
  });

  test("an owner claim after the pair keeps the owner key a shared export blocks on", () => {
    const text = "---\n---\n\nowner: alice\n---\nsecret\n";
    const [meta, body] = parseFrontmatterTextWithNotices(text);
    expect(meta).toEqual({ owner: "alice" });
    expect(body).toBe("secret");
  });

  test("a quarantine status after the pair keeps the page quarantined", () => {
    const text = "---\n---\n\nstatus: quarantine\n---\nsecret\n";
    const [meta, body] = parseFrontmatterTextWithNotices(text);
    expect(meta).toEqual({ status: "quarantine" });
    expect(body).toBe("secret");
    expect(classifyRetrievalTrust(meta).quarantined).toBe(true);
  });

  test("the ambiguous page still appends like any frontmatter page", () => {
    // Today's reading includes today's write behaviour: the page parses
    // with its keys, so an append rewrites a real frontmatter block and
    // never nests a second empty pair.
    const path = join(tmp, "Ambiguous.md");
    writeFileSync(path, ambiguous, "utf8");
    writeFrontmatter(path, parseFrontmatterText(ambiguous)[0], "secret\n\nappended");
    const written = readFileSync(path, "utf8");
    const [meta, body] = parseFrontmatterTextWithNotices(written);
    expect(meta).toMatchObject({ visibility: "private" });
    expect(body).toContain("appended");
    expect(written.split("---\n---\n\n").length - 1).toBe(0);
  });
});

describe("parseFrontmatterText round-trips what formatFrontmatter writes", () => {
  test.each([
    [{}, ""],
    [{}, "plain"],
    [{ visibility: "private" }, "plain"],
    [{}, "a\n\n---\n\nb"],
    [{}, "---\nvisibility: private\n---\ntext"],
    [{}, "---\n---\n\nbody"],
    [{}, "---"],
  ])("map %j, body %j", (map, body) => {
    const [fields, text] = parseFrontmatterText(formatFrontmatter(map, body));
    // The fields alone: a body that opens with a head of its own leaves a verdict beside them.
    expect([Object.fromEntries(Object.entries(fields)), text]).toEqual([map, body]);
  });
});
