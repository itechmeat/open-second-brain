/**
 * The mark of a locked page: `locked: true` in the front matter block of the
 * stored file. The shared writers read it there and never from what a caller
 * sends, and refuse the page by name. The writers of notes are held one by
 * one by `locked-page-writers.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { BRAIN_CONFIG_FILE } from "../../../../src/core/brain/path-constants.ts";
import {
  assertPageNotLocked,
  atomicCopyFileSync,
  atomicWriteFileSync,
  atomicWriteText,
  isLockedPage,
  isLockedPageFile,
  lockedPagesUnder,
  LockedPageError,
  UnreadablePageError,
} from "../../../../src/core/fs-atomic.ts";
import { matchFrontmatterBlock } from "../../../../src/core/paths/index.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../../helpers/platform.ts";

let dir: string;
let page: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "o2b-lock-mark-"));
  page = join(dir, "note.md");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const LOCKED = "---\nlocked: true\n---\n\nText.\n";
const OPEN = "---\nlocked: false\n---\n\nText.\n";

/** Each shared writer that replaces the file at `target`, which held `before`. */
const WRITERS: Readonly<Record<string, (target: string, text: string, before: string) => unknown>> =
  {
    atomicWriteFileSync: (target, text) => atomicWriteFileSync(target, text),
    "atomicWriteFileSync with the text it read": (target, text, expectBefore) =>
      atomicWriteFileSync(target, text, { expectBefore }),
    atomicWriteText: (target, text) => atomicWriteText(target, text),
    atomicCopyFileSync: (target, text) => {
      const source = join(dir, "source.txt");
      writeFileSync(source, text);
      return atomicCopyFileSync(source, target);
    },
  };

const thrownBy = (run: () => unknown): unknown => {
  try {
    run();
  } catch (err) {
    return err;
  }
  return undefined;
};

describe("the forms of the mark", () => {
  const forms: ReadonlyArray<readonly [name: string, text: string, locked: boolean]> = [
    ["the plain line", LOCKED, true],
    ["another case", "---\nLocked: TRUE\n---\nText.\n", true],
    ["double quotes", '---\nlocked: "true"\n---\nText.\n', true],
    ["single quotes", "---\n'locked': 'True'\n---\nText.\n", true],
    ["a comment behind it", "---\nlocked: true  # until spring\n---\nText.\n", true],
    ["no space behind the colon", "---\nlocked:true\n---\nText.\n", true],
    ["spaces behind it", "---\nlocked: true  \n---\nText.\n", true],
    ["other fields around it", "---\ntitle: A\nlocked: true\ntags: [a]\n---\nText.\n", true],
    ["CRLF line ends", "---\r\nlocked: true\r\n---\r\n\r\nText.\r\n", true],
    ["a byte order mark", `\uFEFF${LOCKED}`, true],
    ["a byte order mark and CRLF", "\uFEFF---\r\nlocked: true\r\n---\r\nText.\r\n", true],
    ["no line end behind the block", "---\nlocked: true\n---", true],
    ["two lines, one of them true", "---\nlocked: false\nlocked: true\n---\nText.\n", true],
    ["false", OPEN, false],
    ["another word", "---\nlocked: yes\n---\nText.\n", false],
    ["a longer word", "---\nlocked: trueish\n---\nText.\n", false],
    ["a longer name", "---\nunlocked: true\nlocked_by: true\n---\nText.\n", false],
    ["quotes that do not match", "---\nlocked: \"true'\n---\nText.\n", false],
    ["a sign glued to the value", "---\nlocked: true#x\n---\nText.\n", false],
    ["a nested field", "---\ndoor:\n  locked: true\n---\nText.\n", false],
    ["a line of a block text", "---\nnote: |\n  locked: true\n---\nText.\n", false],
    ["the body", "---\ntitle: A\n---\nlocked: true\n", false],
    ["no front matter", "locked: true\n", false],
    ["text before the block", "Text.\n---\nlocked: true\n---\n", false],
    ["a block that is never closed", "---\nlocked: true\n\nText.\n", false],
    ["an empty file", "", false],
    ["only the opening line", "---", false],
  ];

  for (const [name, text, locked] of forms) {
    test(`${name}: ${locked ? "locked" : "open"}`, () => {
      writeFileSync(page, text);
      expect(isLockedPage(page, text)).toBe(locked);
      expect(isLockedPageFile(page)).toBe(locked);
      const thrown = thrownBy(() => atomicWriteFileSync(page, "Changed.\n"));
      expect(thrown instanceof LockedPageError).toBe(locked);
      expect(readFileSync(page, "utf8")).toBe(locked ? text : "Changed.\n");
    });
  }

  test("the block ends where the product ends it", () => {
    const lines = ["---", "--- ", "----", "", "title: A", "locked: true", "Text.", " ---"];
    // Every text of up to four lines behind an opening line.
    let texts: string[] = ["---\n", "--- \n", "----\n", "\n---\n"];
    const all: string[] = [];
    for (let depth = 0; depth < 4; depth++) {
      texts = texts.flatMap((text) => lines.map((line) => `${text}${line}\n`));
      all.push(...texts);
    }
    const differ = all.filter((text) => {
      const block = matchFrontmatterBlock(text)?.block ?? "";
      return isLockedPage(page, text) !== block.split("\n").includes("locked: true");
    });
    expect(all.length).toBeGreaterThan(10_000);
    expect(differ.slice(0, 5)).toEqual([]);
  });

  test("a mark behind a long block is found, with a letter cut by the read", () => {
    for (const pad of [4070, 4071, 4072, 4073, 4074, 20_000]) {
      writeFileSync(page, `---\ntitle: ${"\u00E9".repeat(pad)}\nlocked: true\n---\nText.\n`);
      expect(isLockedPageFile(page)).toBe(true);
    }
  });
});

describe("the shared writers", () => {
  for (const [name, write] of Object.entries(WRITERS)) {
    test(`${name} leaves a locked page and says what to do`, () => {
      writeFileSync(page, LOCKED);
      const thrown = thrownBy(() => write(page, OPEN, LOCKED));
      expect(thrown).toBeInstanceOf(LockedPageError);
      const err = thrown as LockedPageError;
      expect(err.code).toBe("PAGE_LOCKED");
      expect(err.path).toBe(page);
      expect(err.message).toContain("note.md");
      expect(err.message).toContain("take the line `locked: true` out");
      expect(err.message).not.toContain(dir);
      expect(readFileSync(page, "utf8")).toBe(LOCKED);
      expect(readdirSync(dir).filter((entry) => entry !== "source.txt")).toEqual(["note.md"]);
    });

    test(`${name} reads the mark from the file, not from the text it is given`, () => {
      writeFileSync(page, OPEN);
      write(page, LOCKED, OPEN);
      expect(readFileSync(page, "utf8")).toBe(LOCKED);
      writeFileSync(page, OPEN);
      write(page, "Text.\n", OPEN);
      expect(readFileSync(page, "utf8")).toBe("Text.\n");
    });

    test.skipIf(CHMOD_CANNOT_DENY)(`${name} leaves a page it cannot read`, () => {
      writeFileSync(page, LOCKED);
      chmodSync(page, 0o000);
      const thrown = thrownBy(() => write(page, OPEN, LOCKED));
      chmodSync(page, 0o644);
      expect(readFileSync(page, "utf8")).toBe(LOCKED);
      expect((thrown as NodeJS.ErrnoException).code).toBe("EACCES");
    });
  }

  test("a missing page is made, and a file that is no page is not asked", () => {
    atomicWriteFileSync(page, LOCKED);
    expect(readFileSync(page, "utf8")).toBe(LOCKED);
    const other = join(dir, "note.txt");
    writeFileSync(other, LOCKED);
    atomicWriteFileSync(other, "Text.\n");
    expect(readFileSync(other, "utf8")).toBe("Text.\n");
    expect(isLockedPageFile(join(dir, "missing.md"))).toBe(false);
  });

  test.skipIf(CHMOD_CANNOT_DENY)("a page that cannot be read is refused by name", () => {
    writeFileSync(page, "Text.\n");
    chmodSync(page, 0o000);
    for (const run of [
      () => assertPageNotLocked(page),
      () => atomicWriteFileSync(page, "Changed.\n"),
    ]) {
      const thrown = thrownBy(run);
      expect(thrown).toBeInstanceOf(UnreadablePageError);
      expect((thrown as Error).message).toContain("note.md cannot be read (EACCES)");
    }
    atomicWriteFileSync(page, "Changed.\n", { ownFile: true });
    chmodSync(page, 0o644);
    expect(readFileSync(page, "utf8")).toBe("Changed.\n");
  });

  test.skipIf(IS_WINDOWS)("a link leads to the mark of the page behind it", () => {
    writeFileSync(page, LOCKED);
    const link = join(dir, "link.md");
    symlinkSync(page, link);
    expect(isLockedPageFile(link)).toBe(true);
    expect(() => atomicWriteText(link, "Text.\n")).toThrow(LockedPageError);
    expect(readFileSync(page, "utf8")).toBe(LOCKED);
  });
});

describe("the pages of the product", () => {
  const inFolder = (folder: string, config: boolean): string => {
    const brain = join(dir, folder);
    mkdirSync(join(brain, "topics"), { recursive: true });
    if (config) writeFileSync(join(brain, BRAIN_CONFIG_FILE), "version: 1\n");
    const inside = join(brain, "topics", "note.md");
    writeFileSync(inside, LOCKED);
    return inside;
  };

  test("a page of a brain is not covered by the mark", () => {
    const inside = inFolder("Brain", true);
    expect(isLockedPageFile(inside)).toBe(false);
    atomicWriteFileSync(inside, "Text.\n");
    expect(readFileSync(inside, "utf8")).toBe("Text.\n");
  });

  test("a folder named Brain that is no brain holds notes", () => {
    const inside = inFolder("Brain", false);
    expect(isLockedPageFile(inside)).toBe(true);
    expect(() => atomicWriteFileSync(inside, "Text.\n")).toThrow(LockedPageError);
  });

  test("another folder that holds a file of that name is no brain", () => {
    expect(isLockedPageFile(inFolder("Notes", true))).toBe(true);
  });

  test.skipIf(IS_WINDOWS)("a link inside the brain to a note is the note", () => {
    inFolder("Brain", true);
    writeFileSync(page, LOCKED);
    const link = join(dir, "Brain", "topics", "link.md");
    symlinkSync(page, link);
    expect(isLockedPageFile(link)).toBe(true);
  });

  test("a page of the human view is not covered by the mark", () => {
    const text = `${LOCKED}<!-- open-second-brain-view store=s page=rules -->\n`;
    writeFileSync(page, text);
    expect(isLockedPageFile(page)).toBe(false);
    expect(() => assertPageNotLocked(page)).not.toThrow();
  });
});

test("the locked pages below a folder are listed, hidden ones and deep ones too", () => {
  for (const [rel, text] of [
    ["a.md", LOCKED],
    ["open.md", OPEN],
    ["note.txt", LOCKED],
    [".hidden/b.md", LOCKED],
    ["deep/er/c.MD", LOCKED],
  ] as const) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  if (!IS_WINDOWS) symlinkSync(join(dir, "a.md"), join(dir, "link.md"));
  expect(lockedPagesUnder(dir)).toEqual({
    locked: [join(dir, ".hidden", "b.md"), join(dir, "a.md"), join(dir, "deep", "er", "c.MD")],
    unread: [],
  });
  expect(lockedPagesUnder(join(dir, "none"))).toEqual({ locked: [], unread: [] });
});

test.skipIf(CHMOD_CANNOT_DENY)("a page and a folder that cannot be read are named apart", () => {
  writeFileSync(page, LOCKED);
  mkdirSync(join(dir, "shut"));
  chmodSync(page, 0o000);
  chmodSync(join(dir, "shut"), 0o000);
  const found = lockedPagesUnder(dir);
  chmodSync(join(dir, "shut"), 0o700);
  expect(found).toEqual({ locked: [], unread: [page, join(dir, "shut")] });
});

test("a sharing violation of the read is waited out, and one that lasts is refused", () => {
  writeFileSync(page, LOCKED);
  const open = fs.openSync;
  let refusals = 2;
  const spy = spyOn(fs, "openSync").mockImplementation(((path: string, flags: string) => {
    if (path === page && refusals-- > 0) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
    return open(path, flags);
  }) as typeof fs.openSync);
  let clock = 0;
  const seams = {
    platform: "win32" as const,
    sleep: (ms: number) => void (clock += ms),
    now: () => clock,
  };
  try {
    expect(isLockedPageFile(page, seams)).toBe(true);
    expect(clock).toBeGreaterThan(0);
    refusals = Number.POSITIVE_INFINITY;
    expect(() => isLockedPageFile(page, seams)).toThrow(UnreadablePageError);
  } finally {
    spy.mockRestore();
  }
});
