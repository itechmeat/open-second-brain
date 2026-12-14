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

import { HLC_MAX_DRIFT_MS, receiveRaises } from "../../../src/core/store/hlc.ts";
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
/** The legacy entry that reaches the drift constant, wherever it is defined. */
const ENTRY = "src/core/store/hlc.ts";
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
    expect(() => sourceClosure(REPO_ROOT, ["src\\core\\store\\hlc.ts"])).toThrow(PatchError);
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
      () => headerOnly("src\\core\\store\\hlc.ts"),
      /not a relative repository path/,
    ],
    [
      "headers that name two files",
      () =>
        [
          "--- a/src/core/store/hlc.ts",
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
          "--- a/src/core/store/hlc.ts",
          "+++ b/src/core/store/hlc.ts",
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
});
