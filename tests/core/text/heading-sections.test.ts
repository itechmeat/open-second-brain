/**
 * Where a section of a note begins and ends. A read answers it and an edit
 * replaces it, so a line too many or too few damages a page.
 */
import { describe, expect, test } from "bun:test";

import { headingBreadcrumb, noteSections, sectionsNamed } from "../../../src/core/text/index.ts";

const sectionsOf = (text: string, firstLine = 1) => noteSections(text.split("\n"), firstLine);
const spans = (text: string) =>
  sectionsOf(text).map((s) => [headingBreadcrumb(s.path), s.path.at(-1)!.line, s.to - 1]);

describe("noteSections", () => {
  test("a section ends before the next heading of its level or above", () => {
    expect(spans("intro\n# A\none\n## B\ntwo\n### C\n## D\n# E")).toEqual([
      ["A", 2, 7],
      ["A > B", 4, 6],
      ["A > B > C", 6, 6],
      ["A > D", 7, 7],
      ["E", 8, 8],
    ]);
  });

  test("a heading in a comment, and the text of a code span over several lines", () => {
    expect(spans("# A\n<!--\n## draft\n-->\nend\n## B")).toEqual([
      ["A", 1, 6],
      ["A > B", 6, 6],
    ]);
    expect(spans("# A\n<!-- note -->\n## B")).toHaveLength(2);
    // A stray mark of a code span above a heading and one below it.
    expect(spans("# A\nit` is\n## B\nand` so")).toHaveLength(2);
  });

  test("a comment inside a paragraph ends with it, one that begins its line does not", () => {
    // Never closed in its paragraph: text, wherever an end stands below.
    for (const below of ["", "\n-->", "\n\nan arrow --> here"]) {
      expect(spans(`# A\nsee <!-- here\n\n## B${below}`).map(([name]) => name)).toEqual([
        "A",
        "A > B",
      ]);
      expect(spans(`# A\nsee <!-- here\n## B${below}`)).toHaveLength(2);
    }
    expect(spans("# A\nsee <!-- one\n# two --> x\n## B")).toHaveLength(3);
    expect(spans("# A\nsee <!-- one\ntwo --> x\n## B")).toHaveLength(2);
    // At the start of its line it is a block, over blank lines and headings.
    expect(spans("# A\n   <!-- one\n\n## no\n\n--> x\n## B")).toHaveLength(2);
    expect(spans("# A\ntext\n<!-- one\n## no")).toHaveLength(1);
    expect(spans("# A\n<!-->\n## B")).toHaveLength(2);
    // Only `-->` ends a comment of Markdown.
    expect(spans("# A\n<!-- one --!>\n## no\n-->\n## B").map(([name]) => name)).toEqual([
      "A",
      "A > B",
    ]);
    // An end on the line of a fence belongs to the code block.
    expect(spans("# A\nx <!-- y\n~~~ -->\n# no\n~~~\n# B").map(([name]) => name)).toEqual([
      "A",
      "B",
    ]);
    // The second of a line is none of these.
    expect(spans("# A\n<!-- a --> see <!-- b\n\n## B\n-->")).toHaveLength(2);
  });

  test("a comment between two stray marks of a code span is a comment", () => {
    expect(spans("# A\na ` mark\n<!--\n## no\n-->\nand ` one\n## B")).toEqual([
      ["A", 1, 7],
      ["A > B", 7, 7],
    ]);
  });

  test("three marks with text after them on the line open no block", () => {
    expect(spans("# A\n```x``` text\n## B\n```\n# c\n```")).toEqual([
      ["A", 1, 6],
      ["A > B", 3, 6],
    ]);
  });

  test("lines are counted from the line the text begins at", () => {
    const [only] = sectionsOf("# A\none", 5);
    expect([only!.path.at(-1), only!.to]).toEqual([{ line: 5, level: 1, text: "A" }, 7]);
  });

  for (const [name, open, close] of [
    ["backticks", "```", "```"],
    ["tildes", "~~~", "~~~"],
    ["an indented fence", "   ```sh", "  ```"],
    ["a longer fence", "````", "````"],
  ] as const) {
    test(`a line in a code block is no heading: ${name}`, () => {
      expect(spans(`# A\n${open}\n# no\n\`\`\`x\n# no\n${close}\n# B`)).toEqual([
        ["A", 1, 6],
        ["B", 7, 7],
      ]);
    });
  }

  test("a fence that is never closed runs to the end, as a reader shows it", () => {
    expect(spans("# A\n```\n# B")).toEqual([["A", 1, 3]]);
  });

  test("CRLF ends change nothing, in a fence line either", () => {
    const text = "# A\n```\n# no\n```\ntwo\n## B\nthree";
    expect(spans(text.replaceAll("\n", "\r\n"))).toEqual(spans(text));
  });

  test("a mark without a text opens no section", () => {
    expect(spans("# A\n## \nx\n#tag\n    # code\n# B")).toEqual([
      ["A", 1, 5],
      ["B", 6, 6],
    ]);
  });
});

describe("sectionsNamed", () => {
  const text = "# Auth\n## Decisions\n# Search\n## Decisions\n# Read/write\n## #tag";
  const lines = (name: string) =>
    sectionsNamed(sectionsOf(text), name).map((s) => s.path.at(-1)!.line);

  test("by its text, by the end of its path in both forms, with its marks", () => {
    expect(lines("Auth")).toEqual([1]);
    expect(lines("Auth/Decisions")).toEqual([2]);
    expect(lines("Search > Decisions")).toEqual([4]);
    expect(lines("## Decisions")).toEqual([2, 4]);
    expect(lines("  Auth  ")).toEqual([1]);
  });

  test("a name that holds the separator is compared whole", () => {
    expect(lines("Read/write")).toEqual([5]);
    expect(lines("Read/write/#tag")).toEqual([6]);
  });

  test("a part of a name, another case and an empty name find nothing", () => {
    for (const name of ["Decision", "auth", "th/Decisions", "", "##", "write"]) {
      expect(lines(name)).toEqual([]);
    }
  });
});
