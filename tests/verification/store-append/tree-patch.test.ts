/**
 * The disposable-tree patch applier (`tree-patch.ts`): a patch of a real
 * store file applies to a copy of the closure of its importer, the change
 * is visible through the importer in the copy, the checkout is unchanged,
 * every refusal fires before anything runs and the copy is gone on every
 * outcome.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { HLC_MAX_DRIFT_MS, receiveRaises } from "../../../src/core/store-engine/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { REPO_ROOT } from "./traces.ts";
import {
  applyHunks,
  parseUnifiedDiff,
  PatchError,
  sourceClosure,
  withPatchedTree,
} from "./tree-patch.ts";

const mkTemp = tempDirs();
/** The door entry that reaches the drift constant, wherever it is defined. */
const ENTRY = "src/core/store-engine/index.ts";
const FORMAT = "src/core/store/FORMAT.md";
const DECLARATION = /^export const HLC_MAX_DRIFT_MS = .*;$/;

/** The repository path of the one file that defines the drift constant, and its line. */
function definition(): { readonly path: string; readonly line: number; readonly text: string } {
  const found: Array<{ path: string; line: number; text: string }> = [];
  const files = readdirSync(join(REPO_ROOT, "src", "core"), { recursive: true }) as string[];
  for (const file of files.filter((f) => f.endsWith(".ts"))) {
    const path = `src/core/${file.split("\\").join("/")}`;
    const lines = readFileSync(join(REPO_ROOT, ...path.split("/")), "utf8").split(/\r?\n/);
    lines.forEach((text, i) => {
      if (DECLARATION.test(text)) found.push({ path, line: i + 1, text });
    });
  }
  expect(found.length).toBe(1);
  return found[0]!;
}

/** A one-line replacement hunk of `path` at `line`. */
function patchOf(path: string, line: number, from: string, to: string): string {
  return [
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${line},1 +${line},1 @@`,
    `-${from}`,
    `+${to}`,
    "",
  ].join("\n");
}

function digest(path: string): string {
  return createHash("sha256")
    .update(readFileSync(join(REPO_ROOT, ...path.split("/"))))
    .digest("hex");
}

describe("a patch of a real store file", () => {
  test("applies to a copy of the closure and is visible there through the importer only", async () => {
    const def = definition();
    const before = digest(def.path);
    const parent = mkTemp("o2b-tree-patch-");
    const patch = patchOf(def.path, def.line, def.text, "export const HLC_MAX_DRIFT_MS = 7;");
    const seen = await withPatchedTree(
      { checkout: REPO_ROOT, entries: [ENTRY], resources: [FORMAT], patch, parent },
      async (tree) => {
        expect(tree.files.has(ENTRY)).toBe(true);
        expect(tree.files.has(def.path)).toBe(true);
        expect(tree.files.has(FORMAT)).toBe(true);
        expect(readdirSync(parent).length).toBe(1);
        const staged = (await import(pathToFileURL(tree.path(ENTRY)).href)) as {
          HLC_MAX_DRIFT_MS: number;
          receiveRaises: typeof receiveRaises;
        };
        return {
          drift: staged.HLC_MAX_DRIFT_MS,
          raises: staged.receiveRaises(
            { physical: 0, counter: 0 },
            { physical: 10, counter: 0 },
            0,
          ),
        };
      },
    );
    expect(seen).toEqual({ drift: 7, raises: false });
    expect(HLC_MAX_DRIFT_MS).toBe(24 * 60 * 60 * 1000);
    expect(receiveRaises({ physical: 0, counter: 0 }, { physical: 10, counter: 0 }, 0)).toBe(true);
    expect(digest(def.path)).toBe(before);
    expect(readdirSync(parent)).toEqual([]);
  });

  test("reads the same with CRLF line endings in the patch", async () => {
    const def = definition();
    const patch = patchOf(
      def.path,
      def.line,
      def.text,
      "export const HLC_MAX_DRIFT_MS = 9;",
    ).replaceAll("\n", "\r\n");
    const drift = await withPatchedTree(
      { checkout: REPO_ROOT, entries: [ENTRY], patch, parent: mkTemp("o2b-tree-patch-") },
      async (tree) =>
        ((await import(pathToFileURL(tree.path(ENTRY)).href)) as { HLC_MAX_DRIFT_MS: number })
          .HLC_MAX_DRIFT_MS,
    );
    expect(drift).toBe(9);
  });
});

describe("the closure", () => {
  test("holds every relative import of each of its files, beyond the entry's directory too", () => {
    const closure = sourceClosure(REPO_ROOT, ["src/core/store/reader.ts"]);
    expect(closure).toContain("src/core/store/reader.ts");
    expect(closure.some((p) => !p.startsWith("src/core/store/"))).toBe(true);
    expect(closure).toEqual([...new Set(closure)].toSorted());
    for (const path of closure) expect(path.startsWith("src/")).toBe(true);
  });

  test("refuses an entry that leaves the tree", () => {
    expect(() => sourceClosure(REPO_ROOT, ["../outside.ts"])).toThrow(PatchError);
    expect(() => sourceClosure(REPO_ROOT, ["src\\core\\store\\fold.ts"])).toThrow(PatchError);
  });
});

/** A patch of `path` with one hunk whose context cannot matter: its path is refused first. */
const headerOnly = (path: string): string =>
  [`--- a/${path}`, `+++ b/${path}`, "@@ -1,1 +1,1 @@", "-a", "+b", ""].join("\n");

describe("a patch is refused before anything runs, and the copy is gone", () => {
  const refusals: ReadonlyArray<readonly [string, () => string, RegExp]> = [
    ["a path that climbs out", () => headerOnly("../outside.ts"), /leaves its tree/],
    ["an absolute path", () => headerOnly("/etc/hosts"), /not a relative repository path/],
    ["a path with a drive", () => headerOnly("C:/x.ts"), /not a relative repository path/],
    [
      "a path with backslashes",
      () => headerOnly("src\\core\\store\\fold.ts"),
      /not a relative repository path/,
    ],
    [
      "headers that name two files",
      () =>
        [
          "--- a/src/core/store/fold.ts",
          "+++ b/src/core/store/torn-line.ts",
          "@@ -1 +1 @@",
          "-a",
          "+b",
          "",
        ].join("\n"),
      /the headers name/,
    ],
    [
      "a hunk whose counts do not match its lines",
      () =>
        [
          "--- a/src/core/store/fold.ts",
          "+++ b/src/core/store/fold.ts",
          "@@ -1,2 +1,2 @@",
          "-a",
          "+b",
          "",
        ].join("\n"),
      /does not match its counts|ends early/,
    ],
    [
      "a hunk whose context is not at its line",
      () => {
        const def = definition();
        return patchOf(def.path, def.line + 1, def.text, "export const HLC_MAX_DRIFT_MS = 7;");
      },
      /does not match/,
    ],
    [
      "a hunk whose context is not in the file",
      () => {
        const def = definition();
        return patchOf(
          def.path,
          def.line,
          "export const NOT_THERE = 1;",
          "export const NOT_THERE = 2;",
        );
      },
      /does not match/,
    ],
    ["a target the copy does not hold", () => headerOnly("README.md"), /does not hold/],
    [
      "an added import that would leave the copy",
      () => {
        const def = definition();
        return patchOf(def.path, def.line, def.text, `${def.text} import "../../cli/dispatch.ts";`);
      },
      /imports \.\.\/\.\.\/cli\/dispatch\.ts/,
    ],
  ];
  for (const [name, patch, message] of refusals) {
    test(name, async () => {
      const parent = mkTemp("o2b-tree-patch-");
      const ran: string[] = [];
      await expect(
        withPatchedTree({ checkout: REPO_ROOT, entries: [ENTRY], patch: patch(), parent }, () => {
          ran.push("use");
        }),
      ).rejects.toThrow(message);
      expect(ran).toEqual([]);
      expect(readdirSync(parent)).toEqual([]);
    });
  }

  test("a throw of the caller removes the copy too", async () => {
    const def = definition();
    const parent = mkTemp("o2b-tree-patch-");
    const patch = patchOf(def.path, def.line, def.text, def.text);
    await expect(
      withPatchedTree({ checkout: REPO_ROOT, entries: [ENTRY], patch, parent }, () => {
        throw new Error("the caller failed");
      }),
    ).rejects.toThrow("the caller failed");
    expect(readdirSync(parent)).toEqual([]);
  });
});

/** A one-hunk patch of `x.ts` replacing its first line, with `body` as the hunk's lines. */
function onePatch(...body: string[]) {
  return parseUnifiedDiff(
    ["--- a/x.ts", "+++ b/x.ts", "@@ -1,1 +1,1 @@", ...body, ""].join("\n"),
  )[0]!;
}
const NO_EOL = "\\ No newline at end of file";

describe("hunks", () => {
  test("keep the file's own CRLF line endings", () => {
    const [file] = parseUnifiedDiff(
      ["--- a/x.ts", "+++ b/x.ts", "@@ -2,1 +2,1 @@", "-b", "+B", ""].join("\n"),
    );
    expect(applyHunks("a\r\nb\r\nc\r\n", file!)).toBe("a\r\nB\r\nc\r\n");
  });

  test("refuse a second hunk that overlaps the first", () => {
    expect(() =>
      parseUnifiedDiff(
        [
          "--- a/x.ts",
          "+++ b/x.ts",
          "@@ -2,2 +2,2 @@",
          " b",
          "-c",
          "+C",
          "@@ -3,1 +3,1 @@",
          "-c",
          "+D",
          "",
        ].join("\n"),
      ),
    ).toThrow(/overlap/);
  });

  test("read a multi-file diff with the metadata git writes before each file", () => {
    const files = parseUnifiedDiff(
      [
        "diff --git a/x.ts b/x.ts",
        "index 1111111..2222222 100644",
        "--- a/x.ts",
        "+++ b/x.ts",
        "@@ -1,1 +1,1 @@",
        "-a",
        "+A",
        "diff --git a/y.ts b/y.ts",
        "index 3333333..4444444 100644",
        "--- a/y.ts",
        "+++ b/y.ts",
        "@@ -1,1 +1,1 @@",
        "-b",
        "+B",
        "",
      ].join("\n"),
    );
    expect(files.map((f) => f.path)).toEqual(["x.ts", "y.ts"]);
    expect(applyHunks("a\n", files[0]!)).toBe("A\n");
    expect(applyHunks("b\n", files[1]!)).toBe("B\n");
    expect(() =>
      parseUnifiedDiff(
        ["--- a/x.ts", "+++ b/x.ts", "@@ -1,1 +1,1 @@", "-a", "+A", "junk", ""].join("\n"),
      ),
    ).toThrow(/unexpected patch line/);
  });

  test("follow the markers of a missing newline at the end of either file", () => {
    expect(applyHunks("a\n", onePatch("-a", "+b", NO_EOL))).toBe("b");
    expect(applyHunks("a", onePatch("-a", NO_EOL, "+b"))).toBe("b\n");
    expect(applyHunks("a", onePatch("-a", NO_EOL, "+b", NO_EOL))).toBe("b");
    expect(applyHunks("a\n", onePatch("-a", "+b"))).toBe("b\n");
    expect(() => applyHunks("a\n", onePatch("-a", NO_EOL, "+b"))).toThrow(/end of the file/);
  });

  test("refuse a marker after a middle context line, with old lines still to come", () => {
    // Against `a\nb\nc\nd` (no final newline) this once applied to
    // `a\nb\nC\nd`: the marker after ` b` claimed the file ended there,
    // and `-c`/`+C` after it were taken anyway.
    const patch = [
      "--- a/x.ts",
      "+++ b/x.ts",
      "@@ -1,3 +1,3 @@",
      " a",
      " b",
      NO_EOL,
      "-c",
      "+C",
      "",
    ].join("\n");
    expect(() => applyHunks("a\nb\nc\nd", parseUnifiedDiff(patch)[0]!)).toThrow(/last line/);
    // The same shape ending at the file's last line: only the
    // marker-must-follow-its-side rule refuses it.
    const tail = [
      "--- a/x.ts",
      "+++ b/x.ts",
      "@@ -1,3 +1,3 @@",
      " a",
      " b",
      NO_EOL,
      "-c",
      "+C",
      "",
    ].join("\n");
    expect(() => applyHunks("a\nb\nc", parseUnifiedDiff(tail)[0]!)).toThrow(/last line/);
  });

  test("refuse a marker in a hunk that is not the file's last", () => {
    // Against `a\nb\nc\nd` this once applied to `A\nb\nc\nD`: the marker
    // in the first hunk claimed the new file ended at its first line.
    const patch = [
      "--- a/x.ts",
      "+++ b/x.ts",
      "@@ -1,1 +1,1 @@",
      "-a",
      "+A",
      NO_EOL,
      "@@ -4,1 +4,1 @@",
      "-d",
      "+D",
      "",
    ].join("\n");
    expect(() => applyHunks("a\nb\nc\nd", parseUnifiedDiff(patch)[0]!)).toThrow(/last hunk/);
  });

  test("refuse a marker whose hunk does not end the file", () => {
    // The marker follows the hunk's last line of its side, but the hunk
    // stops before the file does: the marked line is not the last line.
    expect(() => applyHunks("a\nb\nc", onePatch("-a", "+A", NO_EOL))).toThrow(/last line/);
    expect(() => applyHunks("a\nb\nc", onePatch("-a", NO_EOL, "+A"))).toThrow(/last line/);
  });
});
