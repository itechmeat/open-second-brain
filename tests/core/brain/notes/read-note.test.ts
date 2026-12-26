/**
 * Reading a part of a note: which lines come back, with which numbers, and
 * what is refused. The page is read as it stands, without an index.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import * as fc from "fast-check";

import { openNotes, type ReadNotePartInput } from "../../../../src/core/brain/notes/index.ts";
import { CreateNoteError, ReadNoteError } from "../../../../src/core/paths/index.ts";
import { processDirsEnv } from "../../../../src/core/runtime/index.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { tempDirs } from "../../../helpers/temp-dir.ts";

const { readNotePart } = await openNotes().read();
/** How many characters one answer holds. */
const READ_NOTE_MAX_CHARS = 20_000;

const mkTemp = tempDirs();
let vault = "";
afterEach(() => rmSync(vault, { recursive: true, force: true }));

function note(text: string | Uint8Array, path = "Notes/a.md"): void {
  vault = mkTemp("read-note-");
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), text);
}

const read = (part: Partial<ReadNotePartInput> = {}) =>
  readNotePart(vault, {
    path: "Notes/a.md",
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    configPath: join(vault, "no-config.yaml"),
    ...part,
  });

/** The code and the details of the refusal. */
function refused(part: Partial<ReadNotePartInput>): [string, unknown] {
  try {
    read(part);
  } catch (err) {
    if (err instanceof ReadNoteError) return [err.code, err.details];
    if (err instanceof CreateNoteError) return [err.code, null];
    throw err;
  }
  throw new Error("the read was answered");
}

const numbered = (count: number) =>
  Array.from({ length: count }, (_, i) => `line ${i + 1}`).join("\n") + "\n";

describe("a range of lines", () => {
  test("start and count give those lines and what stands around them", () => {
    note(numbered(300));
    const part = read({ lineStart: 120, lineCount: 40 });
    expect(part.lines).toEqual(Array.from({ length: 40 }, (_, i) => `line ${120 + i}`));
    expect([part.lineStart, part.lineEnd, part.totalLines]).toEqual([120, 159, 300]);
    const next = read({ lineStart: 121, lineCount: 40 });
    expect([next.lines[0], next.lines.at(-1)]).toEqual(["line 121", "line 160"]);
  });

  test("a count past the end stops at the last line, and a start past it is refused", () => {
    note(numbered(3));
    expect(read({ lineStart: 3, lineCount: 9 }).lines).toEqual(["line 3"]);
    expect(refused({ lineStart: 4 })).toEqual(["line_past_end", { total_lines: 3 }]);
  });

  test("without a part the note is read from its first line, front matter included", () => {
    note("\uFEFF---\r\ntitle: A\r\n---\r\n\r\ntext");
    expect(read().lines).toEqual(["---", "title: A", "---", "", "text"]);
  });

  test("a note without text has no line, and only a named line is refused", () => {
    note("");
    expect(read()).toMatchObject({ lines: [], lineStart: 1, lineEnd: 0, totalLines: 0 });
    expect(refused({ lineStart: 1 })).toEqual(["line_past_end", { total_lines: 0 }]);
  });

  test("a long answer ends between two lines and says where it ends", () => {
    const line = "x".repeat(READ_NOTE_MAX_CHARS / 4 - 1);
    note(`${Array.from({ length: 9 }, () => line).join("\n")}\n`);
    expect(read({ lineStart: 2 })).toMatchObject({ lineStart: 2, lineEnd: 5, askedEnd: 9 });
    expect(read({ lineStart: 2, lineCount: 4 }).askedEnd).toBeUndefined();
  });

  test("a line longer than an answer is given whole", () => {
    note(`${"x".repeat(READ_NOTE_MAX_CHARS + 1)}\nnext\n`);
    expect(read()).toMatchObject({ lineEnd: 1, askedEnd: 2 });
    expect(read({ lineStart: 2 }).lines).toEqual(["next"]);
  });

  test("reading on from each cut gives every line once", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 0, max: READ_NOTE_MAX_CHARS }), {
          minLength: 1,
          maxLength: 12,
        }),
        async (lengths) => {
          note(lengths.map((n) => "x".repeat(n)).join("\n") + "\n");
          const seen: number[] = [];
          let next: number | undefined = 1;
          while (next !== undefined) {
            const part = read({ lineStart: next });
            seen.push(...part.lines.map((line) => line.length));
            expect(part.lineEnd).toBeGreaterThanOrEqual(next);
            next = part.askedEnd === undefined ? undefined : part.lineEnd + 1;
          }
          expect(seen).toEqual(lengths);
        },
      ),
      { numRuns: 40, seed: 20261225 },
    );
  });
});

describe("a section", () => {
  const PAGE = "---\nid: a\n---\n# Plan\n## Decisions\none\n### Auth\ntwo\n\n## Log\nthree\n";

  test("comes with its subsections and ends before the next heading of its level", () => {
    note(PAGE);
    expect(read({ section: "Decisions" })).toMatchObject({
      lines: ["## Decisions", "one", "### Auth", "two", ""],
      lineStart: 5,
      lineEnd: 9,
      section: "Plan > Decisions",
    });
    expect(read({ section: "Auth" }).lines).toEqual(["### Auth", "two", ""]);
    expect(read({ section: "Log" }).lines).toEqual(["## Log", "three"]);
  });

  test("is found the same way with other line ends and a byte order mark", () => {
    note(`\uFEFF${PAGE.replaceAll("\n", "\r\n")}`);
    expect(read({ section: "## Decisions" })).toMatchObject({ lineStart: 5, lineEnd: 9 });
  });

  test("a heading that is not there gives no part of the note", () => {
    note(PAGE);
    expect(refused({ section: "Missing" })).toEqual(["section_not_found", {}]);
    expect(refused({ section: "id: a" })).toEqual(["section_not_found", {}]);
  });

  test("a heading that is there twice is asked for by its path", () => {
    note("# Auth\n## Decisions\na\n# Search\n## Decisions\nb\n");
    expect(refused({ section: "Decisions" })).toEqual([
      "section_ambiguous",
      {
        headings: [
          { section: "Auth > Decisions", line: 2 },
          { section: "Search > Decisions", line: 5 },
        ],
      },
    ]);
    expect(read({ section: "Auth/Decisions" }).lines).toEqual(["## Decisions", "a"]);
    expect(read({ section: "Search > Decisions" }).lines).toEqual(["## Decisions", "b"]);
  });

  test("a refusal lists at most ten of many", () => {
    note("# Same\n".repeat(12));
    const [code, details] = refused({ section: "Same" });
    expect([code, (details as { headings: unknown[] }).headings.length]).toEqual([
      "section_ambiguous",
      10,
    ]);
  });
});

describe("what a read may touch", () => {
  test("a path a note write refuses is refused with the same code", () => {
    note("text\n");
    const outside = mkTemp("read-note-outside-");
    writeFileSync(join(outside, "b.md"), "outside\n");
    expect(refused({ path: "../b.md" })[0]).toBe("invalid_path");
    // A full path of Windows begins with a drive, not with a separator.
    const full = process.platform === "win32" ? "outside_vault" : "invalid_path";
    expect(refused({ path: join(outside, "b.md") })[0]).toBe(full);
    expect(refused({ path: "Notes/a.txt" })[0]).toBe("invalid_path");
  });

  test("a folder and a missing file are both missing; a file that is no text is unreadable", () => {
    note(new Uint8Array([0x61, 0xff, 0x0a]));
    mkdirSync(join(vault, "Notes/folder.md"));
    expect(refused({ path: "Notes/folder.md" })[0]).toBe("target_missing");
    expect(refused({ path: "Notes/none.md" })[0]).toBe("target_missing");
    expect(refused({})[0]).toBe("target_unreadable");
  });

  test("a page the caller may not read answers as one that is not there", () => {
    note("# A\n");
    const withheld = refused({ readable: () => false, section: "A" });
    rmSync(join(vault, "Notes/a.md"));
    expect(refused({ section: "A" })).toEqual(withheld);
  });

  test("a link is judged by the page it leads to as well as by its own path", () => {
    note("# A\n");
    symlinkSync(join(vault, "Notes/a.md"), join(vault, "Notes/link.md"));
    for (const closed of ["Notes/a.md", "Notes/link.md"]) {
      const readable = (rel: string): boolean => rel !== closed;
      expect(refused({ path: "Notes/link.md", readable })[0]).toBe("target_missing");
    }
    expect(read({ path: "Notes/link.md", readable: () => true }).lines).toEqual(["# A"]);
  });

  test("a page the store holds is read from there, whatever file lies beside it", () => {
    note("old\n", "Brain/preferences/pref-a.md");
    const path = "Brain/preferences/pref-a.md";
    expect(read({ path }).lines).toEqual(["old"]);
    expect(read({ path, stored: () => "new\n" }).lines).toEqual(["new"]);
  });

  test("lines, headings, counts and the checksum are those of the text shown", () => {
    note("# Open\nsecret\n## Hidden\nrest\n");
    const shown = (text: string): string => text.replace("secret\n## Hidden", "***\n");
    expect(refused({ shown, section: "Hidden" })).toEqual(["section_not_found", {}]);
    const before = read({ shown });
    expect(before).toMatchObject({ lines: ["# Open", "***", "", "rest"], totalLines: 4 });
    writeFileSync(join(vault, "Notes/a.md"), "# Open\n***\n\nrest\n");
    expect(read().checksum).toBe(before.checksum);
  });

  test("nothing is written, and no index is there", () => {
    note("# A\ntext\n");
    read({ section: "A" });
    expect(readdirSync(vault, { recursive: true }).map(String).toSorted()).toEqual([
      "Notes",
      join("Notes", "a.md"),
    ]);
    expect(existsSync(join(vault, "Brain"))).toBe(false);
  });
});
