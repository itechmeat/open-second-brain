/**
 * An edit of a part of a note as a function from text to text: what it
 * changes, what it refuses, and that every byte outside the place stays.
 */

import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";

import { openNotes, type UpdateNoteOperation } from "../../../../src/core/brain/notes/index.ts";
import { NoteEditError } from "../../../../src/core/paths/index.ts";
import { noteSections } from "../../../../src/core/text/index.ts";

const { editedText } = await openNotes().partEdit();
type NoteEdit = NonNullable<UpdateNoteOperation["edit"]>;

const NOTE = `
Before.

# Auth

## Decisions

Keys expire.

### Open

Who rotates them?

# Search

## Decisions

One index.
`;

function edited(text: string, edit: NoteEdit, allowEmpty = false, eol = "\n"): string {
  return editedText(text, edit, { eol, firstLine: 1, allowEmpty });
}

function refused(text: string, edit: NoteEdit, allowEmpty = false): NoteEditError {
  try {
    edited(text, edit, allowEmpty);
  } catch (err) {
    if (err instanceof NoteEditError) return err;
    throw err;
  }
  throw new Error("the edit was made");
}

describe("replacing a section", () => {
  test("a run of backticks inside a line hides no heading, whatever its length", () => {
    for (const run of ["`", "``", "```", "`````"]) {
      const text = `# A\n\ntext ${run}a\n# H\nb${run} x\n\n# Z\nz\n`;
      const edit: NoteEdit = { mode: "replace_section", section: "A", text: "# A\n\nnew" };
      expect(edited(text, edit)).toBe(`# A\n\nnew\n# H\nb${run} x\n\n# Z\nz\n`);
    }
  });

  test("one of two sections of the same name is found by its path, its subsections go with it", () => {
    const text = "## Decisions\n\nKeys never expire.";
    const whole = "## Decisions\n\nKeys expire.\n\n### Open\n\nWho rotates them?";
    for (const section of ["Auth/Decisions", "Auth > Decisions", "## Auth/Decisions"]) {
      expect(edited(NOTE, { mode: "replace_section", section, text })).toBe(
        NOTE.replace(whole, text),
      );
    }
  });

  test("the blank lines before the next heading stay, whatever the new text ends with", () => {
    const expected = NOTE.replace(
      "# Search\n\n## Decisions\n\nOne index.\n",
      "# Search\n\nNone.\n",
    );
    for (const end of ["", "\n", "\n\n\n", "\n  \n"]) {
      const text = `# Search\n\nNone.${end}`;
      expect(edited(NOTE, { mode: "replace_section", section: "Search", text })).toBe(expected);
      expect(
        edited(NOTE, {
          mode: "replace_section",
          section: "Open",
          text: `### Open\n\nNobody.${end}`,
        }),
      ).toBe(NOTE.replace("Who rotates them?", "Nobody."));
    }
    const last = "# A\n\nb";
    expect(edited(last, { mode: "replace_section", section: "A", text: "# A\n\nc\n" })).toBe(
      "# A\n\nc",
    );
  });

  test("the spaces at the end of the last line belong to the text they stand in", () => {
    const edit: NoteEdit = { mode: "replace_section", section: "A", text: "# A\nnew" };
    expect(edited("# A\nold  \n \n# B\n", edit)).toBe("# A\nnew\n \n# B\n");
    expect(edited("# A\nold\n \n# B\n", { ...edit, text: "# A\nnew  \n" })).toBe(
      "# A\nnew  \n \n# B\n",
    );
  });

  test("spaces on a last line without an end do not indent what is put behind", () => {
    const note = "# A\n\nText.\n\n\n    ";
    expect(edited(note, { mode: "insert_after", section: "A", text: "New." })).toBe(
      `${note}\nNew.`,
    );
  });

  test("a section without text can be filled", () => {
    expect(
      edited("# A\n# B\n", { mode: "replace_section", section: "A", text: "# A\n\nNew.\n" }),
    ).toBe("# A\n\nNew.\n# B\n");
  });

  test("a new text without the heading, or with one of another level, is refused", () => {
    for (const text of ["Keys never expire.", "\n## Decisions\n\nx", "# Decisions\n\nx", "##\nx"]) {
      const error = refused(NOTE, { mode: "replace_section", section: "Auth/Decisions", text });
      expect([error.code, error.details]).toEqual(["section_heading_missing", { level: 2 }]);
    }
    // The heading itself may change its words.
    const renamed = edited(NOTE, { mode: "replace_section", section: "Open", text: "### Closed" });
    expect(renamed).toBe(NOTE.replace("### Open\n\nWho rotates them?", "### Closed"));
  });

  test("an empty text removes the section only where the caller allows it", () => {
    const edit: NoteEdit = { mode: "replace_section", section: "Open", text: " \n" };
    expect(refused(NOTE, edit).code).toBe("blank_overwrite_refused");
    expect(edited(NOTE, edit, true)).toBe(NOTE.replace("### Open\n\nWho rotates them?\n\n", ""));
  });

  test("a name that fits no heading or several is refused with what would fit", () => {
    const missing = refused(NOTE, { mode: "insert_after", section: "Logout", text: "x" });
    expect(missing.code).toBe("section_not_found");
    const several = refused(NOTE, { mode: "insert_after", section: "Decisions", text: "x" });
    expect([several.code, several.details]).toEqual([
      "section_ambiguous",
      {
        headings: [
          { section: "Auth > Decisions", line: 6 },
          { section: "Search > Decisions", line: 16 },
        ],
      },
    ]);
  });
});

describe("inserting a text", () => {
  test("after a section it stands behind the subsections, before one above the heading", () => {
    expect(
      edited(NOTE, { mode: "insert_after", section: "Auth/Decisions", text: "## New\n\nx" }),
    ).toBe(NOTE.replace("# Search", "## New\n\nx\n\n# Search"));
    expect(edited(NOTE, { mode: "insert_before", section: "Open", text: "Between.\n" })).toBe(
      NOTE.replace("### Open", "Between.\n\n### Open"),
    );
    expect(edited(NOTE, { mode: "insert_after", section: "Search", text: "End." })).toBe(
      `${NOTE}\nEnd.\n`,
    );
  });

  test("one blank line is added only where none stands", () => {
    const insert = (text: string, sent: string, eol = "\n"): string =>
      edited(text, { mode: "insert_after", section: "A", text: sent }, false, eol);
    expect(insert("# A\na\n# B\n", "x")).toBe("# A\na\n\nx\n\n# B\n");
    expect(insert("# A\na\n\n# B\n", "\nx\n\n")).toBe("# A\na\n\n\nx\n\n# B\n");
    expect(insert("# A\r\na\r\n# B\r\n", "x", "\r\n")).toBe("# A\r\na\r\n\r\nx\r\n\r\n# B\r\n");
    expect(insert("# A\na", "x")).toBe("# A\na\n\nx");
    expect(insert("# A\na\n\n\n", "x")).toBe("# A\na\n\n\nx\n");
  });

  test("a text on top stands below the blank line of the front matter", () => {
    const prepend: NoteEdit = { mode: "prepend", text: "Top." };
    expect(edited(NOTE, prepend)).toBe(NOTE.replace("Before.", "Top.\n\nBefore."));
    expect(edited("    code\n", prepend)).toBe("Top.\n\n    code\n");
    expect(edited("", prepend)).toBe("Top.\n");
    expect(edited("\n", prepend)).toBe("\nTop.\n");
  });

  test("a text that says nothing is refused", () => {
    expect(refused(NOTE, { mode: "prepend", text: " \n" }).code).toBe("invalid_operation");
  });
});

describe("replacing an exact text", () => {
  const replace = (find: string, expectedCount: number, text: string): NoteEdit => ({
    mode: "replace_text",
    find,
    expectedCount,
    text,
  });

  test("the count of the places decides, from left to right and without overlap", () => {
    expect(edited(NOTE, replace("## Decisions", 2, "## Choices"))).toBe(
      NOTE.replaceAll("## Decisions", "## Choices"),
    );
    expect(edited("aaaaa", replace("aa", 2, "b"))).toBe("bba");
    // The new text is taken as it is, no sign in it means anything.
    expect(edited("a.a", replace("a", 2, "$&$1"))).toBe("$&$1.$&$1");
    for (const [find, expected, count] of [
      ["nowhere", 1, 0],
      ["## Decisions", 1, 2],
      ["#", 2, 9],
    ] as const) {
      const error = refused(NOTE, replace(find, expected, "x"));
      expect([error.code, error.details]).toEqual([
        "count_mismatch",
        { count, expected_count: expected },
      ]);
    }
  });

  test("whatever the text holds, only the stated count of places is replaced", async () => {
    const some = (max: number, min = 0) =>
      fc.string({ unit: fc.constantFrom("a", "b", "\n"), minLength: min, maxLength: max });
    let made = 0;
    await fc.assert(
      fc.property(some(12), some(2, 1), fc.integer({ min: 1, max: 4 }), (text, find, stated) => {
        const between = text.split(find);
        const count = between.length - 1;
        const edit = replace(find, stated, "c");
        if (count === stated) {
          made += 1;
          expect(edited(text, edit)).toBe(between.join("c"));
        } else {
          expect(refused(text, edit).details).toEqual({ count, expected_count: stated });
        }
      }),
      { numRuns: 1500 },
    );
    expect(made).toBeGreaterThan(100);
  });

  test("a request without a text to find or without a count is refused", () => {
    for (const edit of [replace("", 1, "x"), replace("a", 0, "x"), replace("a", 1.5, "x")]) {
      expect(refused("a", edit).code).toBe("invalid_operation");
    }
  });
});

describe("a text that takes in what follows it", () => {
  const OPEN = ["```\nx", "~~~", "<!-- x", "a\n\n````js\n```\n", "- a\n\n<!--"];

  test("a code block or a comment left open is refused in every mode", () => {
    for (const text of OPEN) {
      for (const edit of [
        { mode: "replace_section", section: "Open", text: `### Open\n${text}` },
        { mode: "replace_section", section: "Search", text: `# Search\n${text}` },
        { mode: "insert_before", section: "Open", text },
        { mode: "insert_after", section: "Search", text },
        { mode: "prepend", text },
        { mode: "replace_text", find: "Keys expire.", expectedCount: 1, text: `\n${text}` },
      ] satisfies NoteEdit[]) {
        const error = refused(NOTE, edit);
        expect([error.code, error.message]).toEqual([
          "invalid_operation",
          expect.stringContaining("close it"),
        ]);
      }
    }
    const closed = "```\n# no heading\n```\n\n<!-- # -->";
    expect(edited(NOTE, { mode: "insert_before", section: "Open", text: closed })).toContain(
      closed,
    );
  });

  test("an indented mark that is one only with the next is refused where it hides a heading", () => {
    const note = "# A\n\n# B\n\n    ```\n";
    const text = "    ```";
    expect(refused(note, { mode: "insert_after", section: "A", text }).code).toBe(
      "invalid_operation",
    );
  });

  test("a replaced text that hides a heading below it is refused, one that takes it out is not", () => {
    const note = "# A\n\nfirst mark\n\n# B\n\n-->\n\n# C\n\nmark\n";
    const change = (find: string, text: string, expectedCount = 1): NoteEdit => ({
      mode: "replace_text",
      find,
      expectedCount,
      text,
    });
    // The comment is closed further down, so nothing is left open at the end.
    expect(refused(note, change("first mark", "<!--")).message).toContain("close it");
    expect(refused("# A\nx\n# B\n-->\n", change("x", "<!--")).code).toBe("invalid_operation");
    expect(refused("# A\nx\n# B\n```\n", change("x", "```")).code).toBe("invalid_operation");
    expect(refused("# A\nx\n# B\n-->\n", change("x\n", "<!--\n")).code).toBe("invalid_operation");
    const comment = "<!--\nold\n-->\n# B\ntext\n<!-- c -->\n# C\n";
    expect(refused(comment, change("old\n-->\n", "")).code).toBe("invalid_operation");
    expect(edited("x\n# B\n", change("x\n", ""))).toBe("# B\n");
    // A heading in the place itself, or joined to it, is the caller's to change.
    expect(edited(note, change("# B", "Text."))).toBe(note.replace("# B", "Text."));
    expect(edited("# A\n# B\n# C\n", change("# B\n", ""))).toBe("# A\n# C\n");
    expect(edited("# A\n\n# B\n", change("\n\n#", " #"))).toBe("# A # B\n");
    // Places of another length above keep every other heading.
    expect(edited(note, change("mark", "a longer text\n\n## New\n", 2))).toBe(
      note.replaceAll("mark", "a longer text\n\n## New\n"),
    );
    expect(edited("mark # A\n# mark\n# Z\n", change("mark", "", 2))).toBe(" # A\n# \n# Z\n");
  });

  test("nothing is put behind a code block that is never closed, and it can be closed", () => {
    const note = "# A\n\n```\ncode\n";
    expect(refused(note, { mode: "insert_after", section: "A", text: "x" }).message).toContain(
      "never closed",
    );
    expect(edited(note, { mode: "prepend", text: "x" })).toBe(`x\n\n${note}`);
    const open: NoteEdit = { mode: "replace_section", section: "A", text: "# A\n\n```\nmore" };
    expect(refused(note, open).message).toContain("close it");
    expect(
      edited(note, { mode: "replace_section", section: "A", text: "# A\n\n```\ncode\n```" }),
    ).toBe("# A\n\n```\ncode\n```\n");
    expect(
      edited(note, { mode: "replace_text", find: "code", expectedCount: 1, text: "more" }),
    ).toBe("# A\n\n```\nmore\n");
  });
});

describe("whatever the note holds", () => {
  const line = fc.constantFrom(
    "",
    "  ",
    "# A",
    "## B",
    "## B/C",
    "### D ",
    "text  ",
    "    code",
    "- item",
    "```",
    "    ```",
    "~~~js",
    "<!-- x",
    "x -->",
    "> # q",
  );
  const note = fc
    .tuple(fc.array(line, { maxLength: 14 }), fc.constantFrom("\n", "\r\n"), fc.boolean())
    .map(([lines, eol, ended]) => ({ text: lines.join(eol) + (ended ? eol : ""), eol }));

  /** The note cut at the section: its text above, the section, and what follows. */
  function parts(text: string, at: number): { name: string; cut: [string, string, string] } | null {
    const lines = text.split("\n");
    const sections = noteSections(lines, 0);
    const section = sections[at % Math.max(1, sections.length)];
    if (section === undefined) return null;
    const heading = section.path.at(-1)!;
    const above = lines.slice(0, heading.line).map((held) => `${held}\n`);
    const held = lines.slice(heading.line, section.to).join("\n");
    const start = above.join("").length;
    const end = section.to < lines.length ? start + held.length + 1 : text.length;
    return {
      name: section.path.map((h) => h.text).join(" > "),
      cut: [text.slice(0, start), text.slice(start, end), text.slice(end)],
    };
  }

  /** The edit made, or undefined where it is refused by name. */
  function tried(text: string, edit: NoteEdit, eol: string): string | undefined {
    try {
      return edited(text, edit, false, eol);
    } catch (err) {
      if (err instanceof NoteEditError) return undefined;
      throw err;
    }
  }

  test("a section replaced by itself, as it is read, changes nothing", async () => {
    await fc.assert(
      fc.property(note, fc.nat(9), ({ text, eol }, at) => {
        const found = parts(text, at);
        if (found === null) return;
        const { name: section, cut } = found;
        for (const sent of [cut[1], cut[1].replace(/\r?\n$/, "")]) {
          const edit: NoteEdit = { mode: "replace_section", section, text: sent };
          const result = tried(text, edit, eol);
          if (result === undefined) expect(refused(text, edit).code).toBe("section_ambiguous");
          else expect(result).toBe(text);
        }
      }),
      { numRuns: 1500 },
    );
  });

  test("a replacement and an insert keep every byte around them and every other heading", async () => {
    let made = 0;
    await fc.assert(
      fc.property(note, fc.nat(9), ({ text, eol }, at) => {
        const found = parts(text, at);
        if (found === null) return;
        const { name: section, cut } = found;
        const [above, held, below] = cut;
        const headings = (of: string): string[] =>
          noteSections(of.split("\n"), 0).map(({ path }) => path.at(-1)!.text);

        const mark = held.match(/^#+/)![0];
        const next = `${mark} New${eol}${eol}y`;
        const replaced = tried(text, { mode: "replace_section", section, text: next }, eol);
        if (replaced !== undefined) {
          made += 1;
          expect(replaced.startsWith(above + next)).toBe(true);
          expect(replaced.endsWith(below)).toBe(true);
          const between = replaced.slice(
            above.length + next.length,
            replaced.length - below.length,
          );
          expect(between.trim()).toBe("");
          expect(held.endsWith(between)).toBe(true);
          expect(headings(replaced)).toEqual([...headings(above), "New", ...headings(below)]);
        }
        for (const [mode, before, after] of [
          ["insert_before", above, held + below],
          ["insert_after", above + held, below],
        ] as const) {
          const result = tried(text, { mode, section, text: "y" }, eol);
          if (result === undefined) continue;
          made += 1;
          expect(result.startsWith(before)).toBe(true);
          expect(result.endsWith(after)).toBe(true);
          const put = result.slice(before.length, result.length - after.length);
          expect(put.replace(/^(?:\r?\n){0,2}/, "").replace(/(?:\r?\n){0,2}$/, "")).toBe("y");
          expect(headings(result)).toEqual(headings(text));
        }
      }),
      { numRuns: 1500 },
    );
    expect(made).toBeGreaterThan(500);
  });
});
