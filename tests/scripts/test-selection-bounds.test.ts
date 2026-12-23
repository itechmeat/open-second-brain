/**
 * What bounds the reach of a test: the guarded main code of a module runs
 * only where the module is started, fixed code that can name nothing but
 * its own process reaches no file, and a computed load below a known
 * folder loads the files of that folder. Every bound is held from both
 * sides: an unrelated test edit leaves the test out, and a change of a
 * file the test does reach selects it.
 */

import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { join } from "node:path";

import { isPlainCode } from "../../scripts/test-selection/plain-code.ts";
import { fixtureRepo, type FixtureRepo, testFile } from "../helpers/selection-fixture.ts";
import { sourcePath, sourceProgram } from "../helpers/source-program.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(60_000);

const mint = tempDirs();

/** A test whose one case runs `body` after `imports`. */
const caseOf = (imports: string[], body: string): string =>
  [
    'import { test } from "bun:test";',
    'import { spawn } from "node:child_process";',
    'import { join } from "node:path";',
    ...imports,
    `test("runs", async () => { ${body} });`,
    "",
  ].join("\n");

const started = (code: string): string =>
  caseOf([], `spawn(process.execPath, ["-e", ${JSON.stringify(code)}]);`);

const TREE: Record<string, string> = {
  "src/core/leaf.ts": "export const leaf = 1;\n",
  "tests/helpers/tool.ts": [
    'import { spawnSync } from "node:child_process";',
    'import { leaf } from "../../src/core/leaf.ts";',
    "export const parse = (text: string) => text.length;",
    "export function run(args: string[]) {",
    "  return spawnSync(args[0]!, args.slice(leaf));",
    "}",
    "if (import.meta.main) {",
    "  run(process.argv.slice(2));",
    "}",
    "",
  ].join("\n"),
  "src/core/loads-leaf.ts": 'import "./leaf.ts";\n',
  "src/core/folder/one.ts": "export const one = 1;\n",
  "src/core/folder/deep/two.ts": "export const two = 2;\n",
  "src/core/beside.ts": "export const beside = 3;\n",
  "tests/core/imports-tool.test.ts": caseOf(
    ['import { parse } from "../helpers/tool.ts";'],
    'parse("x");',
  ),
  "tests/core/calls-tool.test.ts": caseOf(
    ['import { run } from "../helpers/tool.ts";'],
    "run([process.argv[2]!]);",
  ),
  "tests/core/starts-tool.test.ts": caseOf(
    [],
    'spawn(process.execPath, [join(import.meta.dir, "..", "helpers", "tool.ts")]);',
  ),
  "tests/core/plain-child.test.ts": started("setTimeout(() => {}, 1000)"),
  "tests/core/loading-child.test.ts": started('require(process.argv[1] + "/src/core/leaf.ts")'),
  "tests/core/preload-child.test.ts": caseOf(
    [],
    'spawn(process.execPath, ["--preload", join(import.meta.dir, "..", "..", "src", "core", "loads-leaf.ts"), "-e", "0"]);',
  ),
  "tests/core/late-preload-child.test.ts": caseOf(
    [],
    'spawn(process.execPath, ["-e", "0", "--preload", "./src/core/loads-leaf.ts"]);',
  ),
  "tests/core/unproven-flags-child.test.ts": caseOf(
    ["declare const flags: string[];"],
    'spawn(process.execPath, ["-e", "0", ...flags]);',
  ),
  "tests/core/either-flag-child.test.ts": caseOf(
    [],
    'spawn(process.execPath, ["-e", "0", process.argv[2] ? "--preload" : "--smol", "./src/core/loads-leaf.ts"]);',
  ),
  "tests/core/second-code-child.test.ts": caseOf(
    [],
    'spawn(process.execPath, ["-e", "0", "-e", "import(process.argv[1])"]);',
  ),
  "tests/core/clause-load.test.ts": caseOf(
    ['const path = "../../src/core/beside.ts";'],
    "switch (process.argv.length) { case 3: const path = process.argv[2]!; await import(path); }",
  ),
  "tests/core/shadowed-load.test.ts": caseOf(
    ['const path = "../../src/core/beside.ts";'],
    "for (const path of process.argv) await import(path);",
  ),
  "tests/core/folder-load.test.ts": caseOf(
    [],
    'await import(join(import.meta.dir, "..", "..", "src", "core", "folder", process.argv[2]!));',
  ),
  "tests/core/any-load.test.ts": caseOf(
    [],
    'await import(join(import.meta.dir, "..", "..", process.argv[2]!));',
  ),
  "tests/core/compares-path.test.ts": caseOf(
    ['const ROOT = join(import.meta.dir, "..", "..");'],
    "process.argv[2]!.startsWith(ROOT);",
  ),
  "tests/core/hands-path-on.test.ts": caseOf(
    [
      'const ROOT = join(import.meta.dir, "..", "..");',
      "declare const visit: { all(path: string): void };",
    ],
    "visit.all(ROOT);",
  ),
  "tests/core/unrelated.test.ts": testFile(),
  "tests/core/changed.test.ts": testFile(),
};

let repo: FixtureRepo;

beforeAll(() => {
  repo = fixtureRepo(mint("o2b-bounds-"), TREE);
});

function select(path: string): string[] {
  const { plan } = repo.plan({
    base: repo.head(),
    records: [{ status: "M", path, mode: "100644" }],
  });
  expect(plan.mode).toBe("affected");
  return plan.selected.map((one) => one.slice("tests/core/".length, -".test.ts".length));
}

describe("an unrelated test edit", () => {
  test("selects the tests nothing bounds and leaves the bounded ones out", () => {
    expect(select("tests/core/changed.test.ts").toSorted()).toEqual([
      "any-load",
      "calls-tool",
      "changed",
      "clause-load",
      "either-flag-child",
      "hands-path-on",
      "late-preload-child",
      "loading-child",
      "second-code-child",
      "shadowed-load",
      "starts-tool",
      "unproven-flags-child",
    ]);
  });
});

describe("a bounded test still follows the files it reaches", () => {
  test("the importer and the starter of a module with guarded main code", () => {
    const got = select("src/core/leaf.ts");
    expect(got).toContain("imports-tool");
    expect(got).toContain("starts-tool");
    expect(got).not.toContain("unrelated");
  });

  test("what a preload of fixed code imports, before the code and after it", () => {
    expect(select("src/core/leaf.ts")).toContain("preload-child");
    expect(select("src/core/leaf.ts")).toContain("late-preload-child");
  });

  test.each(["unproven-flags-child", "either-flag-child", "second-code-child"])(
    "what an argument after fixed code may load: %s",
    (name) => {
      expect(select("src/core/leaf.ts")).toContain(name);
    },
  );

  test("a load by a name a nearer binding takes is not bounded by the outer constant", () => {
    expect(select("src/core/folder/one.ts")).toContain("shadowed-load");
    expect(select("src/core/folder/one.ts")).toContain("clause-load");
  });

  test("a change of the started file itself runs everything", () => {
    const { plan } = repo.plan({
      base: repo.head(),
      records: [{ status: "M", path: "tests/helpers/tool.ts", mode: "100644" }],
    });
    expect([plan.mode, plan.reasons.map((reason) => reason.code)]).toEqual([
      "full",
      ["child-entry"],
    ]);
  });

  test("a computed load below a known folder, at any depth and not beside it", () => {
    expect(select("src/core/folder/one.ts")).toContain("folder-load");
    expect(select("src/core/folder/deep/two.ts")).toContain("folder-load");
    expect(select("src/core/beside.ts")).not.toContain("folder-load");
    expect(select("src/core/beside.ts")).toContain("any-load");
  });

  test("a child with fixed code of its own", () => {
    expect(select("tests/core/plain-child.test.ts")).toContain("plain-child");
    expect(select("src/core/beside.ts")).not.toContain("plain-child");
    expect(select("src/core/beside.ts")).toContain("loading-child");
  });
});

describe("fixed code for an interpreter", () => {
  test.each([
    "",
    "0",
    "process.exit(0)",
    "setInterval(() => {}, 1000)",
    "setTimeout(() => process.exit(0), 50);",
    "const held = []; for (let i = 0; i < 3; i += 1) held.push(i); console.log(held.length);",
    "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);",
  ])("reaches nothing: %p", (code) => {
    expect(isPlainCode(code)).toBe(true);
  });

  test.each([
    'import "./x.ts"',
    'import("./x.ts")',
    'export * from "./x.ts"',
    'require("./x.ts")',
    'process.getBuiltinModule("fs")',
    'process["getBuiltinModule"]("fs")',
    "const { getBuiltinModule: load } = process; load('fs')",
    "const own = process; own.getBuiltinModule('fs')",
    'Bun.file("x")',
    'globalThis.Bun.file("x")',
    'fetch("file:///x")',
    // Built from parts so a text scan of the source does not read this test
    // input as a call the module makes.
    ["ev", 'al("x")'].join(""),
    ["Func", 'tion("x")()'].join(""),
    "(() => {}).constructor('x')()",
    "const { constructor: make } = () => {}; make('x')()",
    'const { "constructor": make } = () => {}; make("x")()',
    "(function () { return this; })()",
    "import.meta.dir",
    "module.exports",
    "setTimeout(() => {",
  ])("may reach a file: %p", (code) => {
    expect(isPlainCode(code)).toBe(false);
  });
});

describe("a compiler program of a door test", () => {
  test("names only paths below the source folder", () => {
    expect(sourcePath("src/core/math.ts")).toEndWith(join("src", "core", "math.ts"));
    for (const path of ["tests/core/math.test.ts", "src/../tests/setup.ts", "docs/mcp.md"])
      expect(() => sourcePath(path)).toThrow("is not below src/");
  });

  test("refuses a repository file outside the source folder by name", () => {
    expect(() => sourceProgram([join(import.meta.dir, "..", "setup.ts")])).toThrow(
      /tests.*\.ts is not a file this program may read/,
    );
  });
});
