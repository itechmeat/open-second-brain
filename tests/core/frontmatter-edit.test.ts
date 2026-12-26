/**
 * The frontmatter editor (change upkeep-data-guards): a writer that changes
 * one field of a page it does not own keeps every other byte, and refuses
 * where it cannot.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  editFrontmatterText,
  editNoteBody,
  editNoteText,
  editPageFrontmatter,
  formatFrontmatter,
  FrontmatterEditError,
  parseFrontmatterText,
  readPageForEdit,
  withLineEndsOf,
  writeEditedPage,
} from "../../src/core/vault.ts";

const RICH =
  "---\n# mine\ntags: [a, b]\nplace:\n  city: Lyon\n  labels: x\nsteps:\n- name: tent\nnote: |\n  one\n  two\nlabels:\n  - k/v\n\n# last\n---\nText.\n";

describe("editFrontmatterText", () => {
  test("sets, adds and removes a field and keeps every other line", () => {
    expect(editFrontmatterText(RICH, { labels: ["k/w", "z"] })).toBe(
      RICH.replace("labels:\n  - k/v\n", "labels: [k/w, z]\n"),
    );
    expect(editFrontmatterText(RICH, { pinned: true })).toBe(
      RICH.replace("# last\n", "# last\npinned: true\n"),
    );
    expect(editFrontmatterText(RICH, { tags: null })).toBe(RICH.replace("tags: [a, b]\n", ""));
    expect(editFrontmatterText(RICH, { tags: ["a", "b"], gone: undefined })).toBe(RICH);
  });

  test("writes what formatFrontmatter would on a page it wrote", () => {
    const meta = { id: "x", tags: ["a", "b: c"], n: "1" };
    for (const text of ["", "Body.\n\nMore."]) {
      const raw = formatFrontmatter(meta, text);
      expect(editFrontmatterText(raw, { n: 2, extra: "e # f" })).toBe(
        formatFrontmatter({ ...meta, n: 2, extra: "e # f" }, text),
      );
      expect(editFrontmatterText(raw, { tags: null }, "New.")).toBe(
        formatFrontmatter({ id: "x", n: "1" }, "New."),
      );
      expect(editFrontmatterText(raw, {}, "")).toBe(formatFrontmatter(meta, ""));
    }
    expect(editFrontmatterText(formatFrontmatter({}, "Body."), { a: "b" })).toBe(
      formatFrontmatter({ a: "b" }, "Body."),
    );
    expect(editFrontmatterText(formatFrontmatter({ a: "b" }, "Body."), { a: null })).toBe(
      formatFrontmatter({}, "Body."),
    );
  });

  test("gives a page without a block one, and keeps line ends and a byte-order mark", () => {
    expect(editFrontmatterText("Just text.\n", { a: "b" })).toBe("---\na: b\n---\n\nJust text.\n");
    expect(editFrontmatterText("\uFEFF---\r\na: b\r\n---\r\nT\r\n", { c: "d" })).toBe(
      "\uFEFF---\r\na: b\r\nc: d\r\n---\r\nT\r\n",
    );
  });

  test("removing the only field of a page keeps its text readable", () => {
    const edited = editFrontmatterText("---\na: b\n---\nText.\n", { a: null });
    expect(parseFrontmatterText(edited)).toEqual([{}, "Text."]);
  });

  test("removing the only field keeps body indentation as code", () => {
    const edited = editFrontmatterText("---\nlabels: [topic/x]\n---\n    code\n", { labels: null });
    expect(edited).toBe("---\n---\n\n    code\n");
    expect(parseFrontmatterText(edited)).toEqual([{}, "code"]);
  });

  test("refuses to replace a field that holds more than the parser reads", () => {
    for (const key of ["place", "steps", "note"]) {
      expect(() => editFrontmatterText(RICH, { [key]: "x" })).toThrow(FrontmatterEditError);
      expect(() => editFrontmatterText(RICH, { [key]: null })).toThrow(FrontmatterEditError);
    }
    for (const line of [
      "k: v # why",
      "k: # why",
      "k: Bob's draft # don't publish",
      "k: 'a' # why",
      "k: Rock, 'n roll # don't publish",
      "k: {a: 1}",
      "k: [{a: 1}]",
      "k:\n  - a # why",
      "k:\n  - 'a' # why",
      "k: &x v",
    ]) {
      expect(() => editFrontmatterText(`---\n${line}\n---\nT\n`, { k: "x" })).toThrow(
        FrontmatterEditError,
      );
    }
  });

  test("replaces a plain or quoted value that only looks like more", () => {
    for (const line of [
      "k: Using {name}",
      "k: 'a # b'",
      "k: [\"a # b\", '{c}']",
      'k:\n  - "[[Issue #12]]"',
    ]) {
      expect(editFrontmatterText(`---\n${line}\n---\nT\n`, { k: "x" })).toBe("---\nk: x\n---\nT\n");
    }
  });

  test("the space around a new text changes nothing, once or twice", () => {
    const page = "---\na: b\n---\n\n    code\n";
    const once = editFrontmatterText(page, {}, "\nNew.\n\n", true);
    expect(once).toBe("---\na: b\n---\n\nNew.\n");
    expect(editFrontmatterText(once, {}, "\nNew.\n\n", true)).toBe(once);
    expect(editFrontmatterText(page, {}, "code\n", true)).toBe(page);
  });

  test("a text made from the page's own keeps the indentation the parser trims off", () => {
    const page = "---\na: b\n---\n\n    see [[Old]]\n";
    const [, text] = parseFrontmatterText(page);
    expect(editFrontmatterText(page, {}, text.replace("Old", "New"))).toBe(
      page.replace("Old", "New"),
    );
  });

  test("refuses when a nested field of the same name would still win", () => {
    expect(() => editFrontmatterText("---\nk: v\np:\n  k: w\n---\n", { k: "x" })).toThrow(
      FrontmatterEditError,
    );
  });

  test("refuses a block that is never closed", () => {
    expect(() => editFrontmatterText("---\na: b\n\nText\n", { c: "d" })).toThrow(
      FrontmatterEditError,
    );
  });
});

/** The fields of a page as a reader of YAML 1.2 sees them. */
function asYaml(page: string): Record<string, unknown> {
  const block = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(page);
  return (block === null ? {} : Bun.YAML.parse(block[1]!)) as Record<string, unknown>;
}

describe("editNoteText", () => {
  // Texts a reader of YAML would take for something else, among any others.
  const text = fc.oneof(
    fc.constantFrom(
      "42",
      "-7",
      "+1",
      "007",
      "1e3",
      "1.5E-3",
      ".5",
      "5.",
      "0x1F",
      "0o17",
      ".inf",
      "-.INF",
      ".nan",
      "true",
      "False",
      "null",
      "~",
      "",
      "- item",
      "-",
      "a: b",
      "a #b",
      "[x]",
      "{x}",
      '"x"',
      "it's",
      "caf\u00e9",
      "a\u2028b",
      "\uFEFF",
      "2026-01-31",
    ),
    fc.string({ maxLength: 12 }),
    fc.string({ unit: "binary", maxLength: 6 }),
    fc.stringMatching(/^[-+.0-9eExo_]{1,6}$/),
  );
  const value = fc.oneof(
    text,
    fc.boolean(),
    fc.integer(),
    fc.double({ noNaN: true, noDefaultInfinity: true }).map((n) => (n === 0 ? 0 : n)),
    fc.array(text, { maxLength: 4 }),
  );

  test("a text stays a text and a number a number, alone and in a list", async () => {
    await fc.assert(
      fc.property(value, fc.constantFrom("Text.\n", "---\na: b\n---\nText.\n"), (sent, page) => {
        const edited = editNoteText(page, { code: sent });
        const expected = page.startsWith("---") ? { a: "b", code: sent } : { code: sent };
        expect(asYaml(edited)).toEqual(expected);
        // The same value again finds nothing to write.
        expect(editNoteText(edited, { code: sent })).toBe(edited);
      }),
      { numRuns: 1500 },
    );
  });

  test("words an older reader of YAML takes for a truth value are quoted, a date is not", () => {
    for (const word of ["yes", "No", "on", "OFF"]) {
      expect(editNoteText("T\n", { code: word })).toContain(`code: "${word}"\n`);
      expect(editNoteText("T\n", { code: [word] })).toContain(`code: ["${word}"]\n`);
    }
    expect(editNoteText("T\n", { due: "2026-01-31", n: 42, done: false })).toContain(
      "due: 2026-01-31\nn: 42\ndone: false\n",
    );
  });

  test("a character YAML allows in no page is written by its number", () => {
    const sent = "a\u0000b\u001bc\u0085d\u2028e\uFEFFf";
    const edited = editNoteText("T\n", { code: sent });
    expect(edited).toBe('---\ncode: "a\\u0000b\\u001bc\\u0085d\\u2028e\\ufefff"\n---\n\nT\n');
    expect(parseFrontmatterText(edited)[0]).toEqual({ code: sent });
  });

  test("a field whose type alone differs is written, also in a list of lines", () => {
    const page = (line: string): string => `---\na: b\n${line}\nz: 1\n---\nT\n`;
    expect(editNoteText(page("code: 42"), { code: "42" })).toBe(page('code: "42"'));
    expect(editNoteText(page('code: "42"'), { code: 42 })).toBe(page("code: 42"));
    expect(editNoteText(page("code: 42"), { code: 42 })).toBe(page("code: 42"));
    expect(editNoteText(page("code: '42'"), { code: "42" })).toBe(page("code: '42'"));
    expect(editNoteText(page("code: true"), { code: "true" })).toBe(page('code: "true"'));
    for (const number of ["1e3", "0x1F", "0o17", ".5", ".inf", "~"]) {
      expect(editNoteText(page(`code: ${number}`), { code: number })).toBe(
        page(`code: "${number}"`),
      );
    }
    expect(editNoteText(page("code: [x, 42]"), { code: ["x", "42"] })).toBe(
      page('code: [x, "42"]'),
    );
    expect(editNoteText(page("code:\n  - x\n  - 42"), { code: ["x", "42"] })).toBe(
      page('code: [x, "42"]'),
    );
    const quoted = page('code:\n  - x\n  - "42"');
    expect(editNoteText(quoted, { code: ["x", "42"] })).toBe(quoted);
  });

  test("a value the parser reads from a nested line is no field to write", () => {
    expect(editNoteText(RICH, { city: "Lyon" })).toBe(RICH);
  });

  test("a removed field leaves every other line, and a field that is not there changes nothing", () => {
    expect(editNoteText(RICH, { tags: null })).toBe(RICH.replace("tags: [a, b]\n", ""));
    expect(editNoteText(RICH, { gone: null })).toBe(RICH);
    expect(() => editNoteText("---\na: b # why\n---\nT\n", { a: null })).toThrow(
      FrontmatterEditError,
    );
    expect(() => editNoteText(RICH, { place: null })).toThrow(FrontmatterEditError);
  });

  test("whatever stands around it, a removed field takes its own line and no other", async () => {
    const name = fc.constantFrom("a", "b_c", "Due", "x-1");
    const plain = fc.constantFrom("1", "yes", '"q: #"', "[a, 'b']", "caf\u00e9", "2026-01-31", "");
    const rich = fc.constantFrom("v # why", "|\n  text", "\n  k: v", "{k: v}");
    const other = fc.constantFrom("# mine", "zone:\n  k: v", 'title:   "T"', "");
    const around = fc.array(other, { maxLength: 3 });
    const taken = { removed: 0, refused: 0 };
    await fc.assert(
      fc.property(
        name,
        fc.oneof(plain, rich),
        around,
        around,
        fc.constantFrom("\n", "\r\n"),
        (field, value, before, after, end) => {
          const page = (lines: ReadonlyArray<string>): string =>
            ["---", ...before, ...lines, ...after, "last: 1", "---", "", "T", ""]
              .join("\n")
              .replaceAll("\n", end);
          const whole = page([`${field}: ${value}`]);
          if (/[#|{]|^\n/u.test(value.replace('"q: #"', ""))) {
            taken.refused += 1;
            expect(() => editNoteText(whole, { [field]: null })).toThrow(FrontmatterEditError);
          } else {
            taken.removed += 1;
            expect(editNoteText(whole, { [field]: null })).toBe(page([]));
          }
        },
      ),
      { numRuns: 1000 },
    );
    expect(Math.min(taken.removed, taken.refused)).toBeGreaterThan(100);
  });

  test("the last field takes its block along, unless the text would be read as fields", () => {
    expect(editNoteText("---\na: b\n---\n\nText.\n", { a: null })).toBe("Text.\n");
    expect(editNoteText("\uFEFF---\r\na: b\r\n---\r\nT\r\n", { a: null })).toBe("\uFEFFT\r\n");
    const kept = editNoteText("---\na: b\n---\n\n---\nc: d\n---\nT\n", { a: null });
    expect(kept).toBe("---\n---\n\n---\nc: d\n---\nT\n");
    expect(editNoteText(kept, { e: "f" })).toBe("---\ne: f\n---\n\n---\nc: d\n---\nT\n");
  });

  test("the last field that goes leaves the indentation of the text below it", () => {
    const code = "    code\n    more\n";
    for (const blank of ["", "\n", "\n\n"]) {
      expect(editNoteText(`---\na: b\n---\n${blank}${code}`, { a: null })).toBe(code);
    }
  });

  test("a page without a block gets none for a new text", () => {
    expect(editNoteText("Old.\n", {}, "New.")).toBe("New.\n");
    expect(parseFrontmatterText(editNoteText("Old.\n", {}, "---\na: b\n---\nT"))).toEqual([
      {},
      "---\na: b\n---\nT",
    ]);
  });
});

describe("editNoteBody", () => {
  const line = fc.constantFrom("", " ", "    code", "Text.", "---", "a: b", "# caf\u00e9");
  const lines = fc.array(line, { maxLength: 6 });
  const eol = fc.constantFrom("\n", "\r\n");
  const head = fc.constantFrom("", "---\na: b\n# mine\nn:  1\n---\n", "---\n---\n\n");

  test("keeps the block and every byte in front of what is added, or refuses", async () => {
    await fc.assert(
      fc.property(fc.boolean(), head, lines, eol, (marked, block, held, end) => {
        const page = (marked ? "\uFEFF" : "") + (block + held.join("\n")).replaceAll("\n", end);
        const fields = parseFrontmatterText(page.replace("\uFEFF", ""))[0];
        let edited: string;
        try {
          expect(editNoteBody(page, (text) => text)).toBe(page);
          edited = editNoteBody(page, (text) => `${text}${end}added${end}`);
        } catch (err) {
          expect(err).toBeInstanceOf(FrontmatterEditError);
          return;
        }
        const pair = `---${end}---${end}${end}`;
        const bare = page.replace("\uFEFF", "");
        const after = edited.replace("\uFEFF", "");
        const added = `${end}added${end}`;
        // An empty pair reads as one only with a blank line below it.
        const below = bare === pair.trim() ? [bare + end + added] : [];
        expect([bare + added, pair + bare + added, ...below]).toContain(after);
        expect(edited.startsWith("\uFEFF")).toBe(marked);
        expect(parseFrontmatterText(after)[0]).toEqual(fields);
      }),
      { numRuns: 1000 },
    );
  });

  test("the indentation of the first line belongs to the text", () => {
    const seen: string[] = [];
    editNoteBody("---\na: b\n---\n\n    code\n", (text) => {
      seen.push(text);
      return text;
    });
    expect(seen[0]!.trimStart()).toBe("code\n");
    expect(seen[0]).toEndWith("    code\n");
  });

  test("a text below a block without a line end after it starts on a line of its own", () => {
    expect(editNoteBody("---\na: b\n---", () => "Text.\n")).toBe("---\na: b\n---\nText.\n");
    expect(editNoteBody("---\r\na: b\r\n---", () => "Text.\r\n")).toBe(
      "---\r\na: b\r\n---\r\nText.\r\n",
    );
  });

  test("a text that would be read as fields gets an empty pair above it", () => {
    expect(editNoteBody("Text.\n", () => "---\na: b\n---\nText.\n")).toBe(
      "---\n---\n\n---\na: b\n---\nText.\n",
    );
    expect(() => editNoteBody("---\na: b\nText.\n", () => "New.")).toThrow("no closing line");
  });

  test("a text that begins with an open fence stays one that can be edited again", () => {
    const once = editNoteBody("Text.\n", () => "---\nText.\n");
    expect(once).toBe("---\n---\n\n---\nText.\n");
    expect(editNoteBody(once, (text) => `Top.\n${text}`)).toContain("Top.\n");
    // Below an empty pair too, whose blank line an edit may take away.
    const pair = editNoteBody("---\n---\n", () => "Text.\n");
    expect(pair).toBe("---\n---\n\nText.\n");
    expect(editNoteBody(pair, () => "New.\n")).toBe("---\n---\n\nNew.\n");
    expect(() => editNoteText("---\na: b\n---\n\n---\nText.\n", { a: null })).not.toThrow();
    const kept = editNoteText("---\na: b\n---\n\n---\nText.\n", { a: null });
    expect(editNoteText(kept, { c: "d" })).toContain("c: d\n");
  });

  test("a text takes the line ends of its page only where the page has one kind", () => {
    expect(withLineEndsOf("a\r\nb\r\n", "x\ny\r\nz")).toBe("x\r\ny\r\nz");
    for (const page of ["a\nb\r\n", "a\r\nb\n", "\na\r\n", "a\n", "a", ""]) {
      expect(withLineEndsOf(page, "x\ny\r\nz")).toBe("x\ny\r\nz");
    }
  });
});

describe("editing a page on disk", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "o2b-frontmatter-edit-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("a page that cannot be read as text is left alone, and the error names no path", () => {
    const page = join(dir, "Latin.md");
    const bytes = Buffer.from("---\na: \xe9\n---\n", "latin1");
    writeFileSync(page, bytes);
    for (const path of [page, join(dir, "Missing.md")]) {
      let message = "";
      try {
        editPageFrontmatter(path, { b: "c" });
      } catch (err) {
        expect(err).toBeInstanceOf(FrontmatterEditError);
        message = (err as Error).message;
      }
      expect(message).not.toBe("");
      expect(message).not.toContain(dir);
    }
    expect(readFileSync(page)).toEqual(bytes);
  });

  test("a page changed since it was read is left alone", () => {
    const page = join(dir, "Page.md");
    writeFileSync(page, "one\n");
    const raw = readPageForEdit(page);
    writeFileSync(page, "two\n");
    expect(() => writeEditedPage(page, raw, "three\n")).toThrow(FrontmatterEditError);
    expect(readFileSync(page, "utf8")).toBe("two\n");
  });

  test("an unchanged edit still refuses a page changed since it was read", () => {
    const page = join(dir, "Page.md");
    writeFileSync(page, "one\n");
    const raw = readPageForEdit(page);
    writeFileSync(page, "two\n");
    expect(() => writeEditedPage(page, raw, raw)).toThrow(FrontmatterEditError);
    expect(readFileSync(page, "utf8")).toBe("two\n");
  });
});
