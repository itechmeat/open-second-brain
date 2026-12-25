/**
 * The frontmatter editor (change upkeep-data-guards): a writer that changes
 * one field of a page it does not own keeps every other byte, and refuses
 * where it cannot.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  addFrontmatterValue,
  editFrontmatterText,
  editPageFrontmatter,
  formatFrontmatter,
  FrontmatterEditError,
  parseFrontmatterText,
  readPageForEdit,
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

describe("addFrontmatterValue", () => {
  const page = (field: string): string => `---\ntitle: T\n${field}\n---\n\nBody.\n`;

  test.each([
    ["a list over several lines", "visibility: [\n  team,\n  ops,\n]"],
    ["a list that begins on its line", "visibility: [team,\n  ops]"],
    ["a list whose first item holds a bracket", 'visibility: ["a]b",\n  ops]'],
    ["a list whose first line ends in a comment", "visibility: [team, # us]\n  ops]"],
    ["a list of lists that goes on", "visibility: [[[Team]],\n  ops]"],
    ["block text", "visibility: |\n  team"],
    ["folded text", "visibility: >\n  team"],
    ["a map", "visibility: {level: team}"],
  ])("refuses %s rather than drop what it holds", (_, field) => {
    expect(() => addFrontmatterValue(page(field), "visibility", "private")).toThrow(
      FrontmatterEditError,
    );
  });

  test("adds to a list on one line and to one below a comment", () => {
    const added = (field: string): string =>
      addFrontmatterValue(page(field), "visibility", "private");
    expect(added("visibility: [team, ops]")).toBe(page("visibility: [team, ops, private]"));
    expect(added("visibility: # us\n  - team")).toBe(
      page("visibility:\n  # us\n  - team\n  - private"),
    );
  });
});
