/**
 * Task 1.3 of the affected-tests change: indirect consumers. A test that
 * loads, launches or reads a changed file through a helper or product
 * module runs beside its visible importer, an unrelated test stays out,
 * and only a checked proof (an exact literal load, code no test can reach,
 * a disjoint target) discharges an operation.
 */

import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";

import { analyzeFile } from "../../scripts/test-selection/analyze.ts";
import { prefixesOf } from "../../scripts/test-selection/sites.ts";
import { fixtureRepo, type FixtureRepo, testFile } from "../helpers/selection-fixture.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import ts from "typescript-api";

setDefaultTimeout(60_000);

const mint = tempDirs();

const call = (module: string, fn: string, args = ""): string =>
  [
    'import { test } from "bun:test";',
    `import { ${fn} } from ${JSON.stringify(module)};`,
    `test("calls", () => { void ${fn}(${args}); });`,
    "",
  ].join("\n");

const TREE: Record<string, string> = {
  "src/core/target.ts": "export const target = 1;\n",
  "src/cli/main.ts":
    'import { target } from "../core/target.ts";\nexport function main(): number {\n  return target;\n}\n',
  "src/core/runner.ts": [
    'import { spawnSync } from "node:child_process";',
    "export function runAnything(cmd: string[]) {",
    "  return spawnSync(cmd[0]!, cmd.slice(1));",
    "}",
    "export function runGit() {",
    '  return spawnSync("git", ["--version"]);',
    "}",
    "",
  ].join("\n"),
  "src/core/never.ts": [
    'import { spawn } from "node:child_process";',
    "export const value = 1;",
    "function neverCalled() {",
    '  return spawn("bun", ["x", "anything"]);',
    "}",
    "",
  ].join("\n"),
  "src/core/lazy-open.ts":
    "export async function load(name: string) {\n  return import(name);\n}\n",
  "src/core/lazy-fixed.ts": 'export function load() {\n  return require("./target.ts");\n}\n',
  "src/core/reader.ts": [
    'import { readFileSync } from "node:fs";',
    'import { join } from "node:path";',
    "export function readTarget(): string {",
    '  return readFileSync(join(import.meta.dir, "target.ts"), "utf8");',
    "}",
    "",
  ].join("\n"),
  "src/core/scanner.ts": [
    'import { readdirSync } from "node:fs";',
    'import { join } from "node:path";',
    'const ROOT = join(import.meta.dir, "..", "..");',
    "export function scan(name: string): string[] {",
    "  return readdirSync(join(ROOT, name));",
    "}",
    "",
  ].join("\n"),
  "src/core/state.ts":
    "export function home(): string | undefined {\n  return process.env.HOME ?? process.cwd();\n}\n",
  "tests/helpers/spawn-it.ts": [
    'import { spawnSync } from "node:child_process";',
    "export function spawnIt(cmd: string[]) {",
    "  return spawnSync(cmd[0]!, cmd.slice(1));",
    "}",
    "",
  ].join("\n"),
  "tests/helpers/tree-walk.ts": [
    'import { readdirSync } from "node:fs";',
    'import { join } from "node:path";',
    'const ROOT = join(import.meta.dir, "..", "..");',
    "export function walk(name: string): string[] {",
    "  return readdirSync(join(ROOT, name));",
    "}",
    "",
  ].join("\n"),
  "tests/core/target.test.ts": testFile("../../src/core/target.ts"),
  "tests/core/reader.test.ts": call("../../src/core/reader.ts", "readTarget"),
  "tests/core/scanner.test.ts": call("../../src/core/scanner.ts", "scan", '"docs"'),
  "tests/core/scanner-open.test.ts": call("../../src/core/scanner.ts", "scan", "process.argv[2]!"),
  "tests/core/runner.test.ts": call(
    "../../src/core/runner.ts",
    "runAnything",
    "[process.argv[2]!]",
  ),
  "tests/core/git.test.ts": call("../../src/core/runner.ts", "runGit"),
  "tests/core/never.test.ts": testFile("../../src/core/never.ts"),
  "tests/core/lazy-open.test.ts": call("../../src/core/lazy-open.ts", "load", "process.argv[2]!"),
  "tests/core/lazy-fixed.test.ts": call("../../src/core/lazy-fixed.ts", "load"),
  "tests/core/state.test.ts": call("../../src/core/state.ts", "home"),
  "tests/core/cli.test.ts": [
    'import { spawnSync } from "node:child_process";',
    'import { join } from "node:path";',
    'import { test } from "bun:test";',
    'test("runs the CLI", () => { spawnSync(process.execPath, [join(import.meta.dir, "..", "..", "src", "cli", "main.ts")]); });',
    "",
  ].join("\n"),
  "tests/core/shell.test.ts": [
    'import { test } from "bun:test";',
    'import { spawnIt } from "../helpers/spawn-it.ts";',
    'test("runs a shell", () => { spawnIt(["bash", "-c", process.argv[2]!]); });',
    "",
  ].join("\n"),
  "tests/core/walk.test.ts": call("../helpers/tree-walk.ts", "walk", "process.argv[2]!"),
  "tests/core/specifier.test.ts": testFile("../../src/core/target.ts".replace("target", "never")),
  "tests/core/unrelated.test.ts": testFile(),
  "docs/guide.md": "# Guide\n",
};

let repo: FixtureRepo;

beforeAll(() => {
  repo = fixtureRepo(mint("o2b-reach-"), TREE);
});

function select(path: string): string[] {
  const { plan } = repo.plan({
    base: repo.head(),
    records: [{ status: "M", path, mode: "100644" }],
  });
  expect(plan.mode).toBe("affected");
  return [...plan.selected];
}

describe("a changed source file", () => {
  test("selects its importer and every hidden consumer, and leaves an unrelated test out", () => {
    const got = select("src/core/target.ts");
    // Visible importer, an exact literal load, an exact read and a proven CLI launch of a closure holding it.
    for (const consumer of [
      "tests/core/target.test.ts",
      "tests/core/lazy-fixed.test.ts",
      "tests/core/reader.test.ts",
      "tests/core/cli.test.ts",
    ]) {
      expect(got).toContain(consumer);
    }
    // A computed load, an unbounded launch (product and test-side), a shell and a read of an unknown root.
    for (const consumer of [
      "tests/core/lazy-open.test.ts",
      "tests/core/runner.test.ts",
      "tests/core/shell.test.ts",
      "tests/core/scanner-open.test.ts",
      "tests/core/walk.test.ts",
    ]) {
      expect(got).toContain(consumer);
    }
    // State access is not a launch, an unreachable launch is discharged, a fixed external program reads
    // nothing it is not given, a read proven to name another root is disjoint, and an import
    // specifier naming the tree is no data reference.
    for (const independent of [
      "tests/core/state.test.ts",
      "tests/core/never.test.ts",
      "tests/core/git.test.ts",
      "tests/core/scanner.test.ts",
      "tests/core/specifier.test.ts",
      "tests/core/unrelated.test.ts",
    ]) {
      expect(got).not.toContain(independent);
    }
  });

  test("a different source file does not inherit the exact reader or the exact load", () => {
    const got = select("src/core/state.ts");
    expect(got).toContain("tests/core/state.test.ts");
    expect(got).not.toContain("tests/core/reader.test.ts");
    expect(got).not.toContain("tests/core/lazy-fixed.test.ts");
    expect(got).not.toContain("tests/core/cli.test.ts");
  });
});

describe("a changed test or helper", () => {
  test("a test edit keeps test-side launches and unknown-root reads, and drops a proven CLI launch", () => {
    const got = select("tests/core/target.test.ts");
    expect(got).toContain("tests/core/target.test.ts");
    expect(got).toContain("tests/core/shell.test.ts");
    expect(got).toContain("tests/core/walk.test.ts");
    expect(got).toContain("tests/core/lazy-open.test.ts");
    expect(got).not.toContain("tests/core/cli.test.ts");
    expect(got).not.toContain("tests/core/runner.test.ts");
    expect(got).not.toContain("tests/core/unrelated.test.ts");
  });

  test("a helper edit selects its importer and the same hidden consumers", () => {
    const got = select("tests/helpers/spawn-it.ts");
    expect(got).toContain("tests/core/shell.test.ts");
    expect(got).toContain("tests/core/walk.test.ts");
    expect(got).not.toContain("tests/core/unrelated.test.ts");
  });
});

describe("a mutated proof restores the broad consumers", () => {
  test("turning the fixed load into a computed one opens it for every change", () => {
    expect(select("src/core/state.ts")).not.toContain("tests/core/lazy-fixed.test.ts");
    repo.commit({
      "src/core/lazy-fixed.ts":
        'export function load(name = "./target.ts") {\n  return require(name);\n}\n',
    });
    expect(select("src/core/state.ts")).toContain("tests/core/lazy-fixed.test.ts");
    repo.commit({ "src/core/lazy-fixed.ts": TREE["src/core/lazy-fixed.ts"]! });
  });

  test("making the unreachable launch reachable restores its consumers", () => {
    expect(select("src/core/state.ts")).not.toContain("tests/core/never.test.ts");
    repo.commit({
      "src/core/never.ts": `${TREE["src/core/never.ts"]!}export const reach = neverCalled;\n`,
    });
    const got = select("src/core/state.ts");
    expect(got).not.toContain("tests/core/never.test.ts");
    repo.commit({ "tests/core/never.test.ts": call("../../src/core/never.ts", "reach") });
    expect(select("src/core/state.ts")).toContain("tests/core/never.test.ts");
  });

  test("a read joined below a root an imported helper computes reaches the file it names", () => {
    expect(select("src/core/target.ts")).not.toContain("tests/core/rooted.test.ts");
    repo.commit({
      "tests/helpers/root.ts":
        "export function getRoot(): string {\n  return process.argv[2]!;\n}\n",
      "tests/core/rooted.test.ts": [
        'import { readFileSync } from "node:fs";',
        'import { join } from "node:path";',
        'import { test } from "bun:test";',
        'import { getRoot } from "../helpers/root.ts";',
        'test("reads", () => { readFileSync(join(getRoot(), "src/core/target.ts")); });',
        "",
      ].join("\n"),
    });
    expect(select("src/core/target.ts")).toContain("tests/core/rooted.test.ts");
    expect(select("src/core/state.ts")).not.toContain("tests/core/rooted.test.ts");
  });

  test("an escaping callback keeps its launch for every holder of the reference", () => {
    repo.commit({
      "tests/core/callback.test.ts": [
        'import { test } from "bun:test";',
        'import { runAnything } from "../../src/core/runner.ts";',
        "const hold = [runAnything];",
        'test("holds", () => { void hold; });',
        "",
      ].join("\n"),
    });
    expect(select("src/core/state.ts")).toContain("tests/core/callback.test.ts");
  });
});

describe("loading forms, anchors and segments", () => {
  const facts = (text: string) =>
    analyzeFile(
      "src/core/x.ts",
      ts.createSourceFile("src/core/x.ts", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS),
    );

  test.each([
    ["require with a computed name", "export function f(n: string) { return require(n); }"],
    [
      "module.require with a computed name",
      "export function f(n: string) { return module.require(n); }",
    ],
    [
      "import.meta.require with a computed name",
      "export function f(n: string) { return import.meta.require(n); }",
    ],
    [
      "a createRequire alias",
      'import { createRequire as make } from "node:module";\nexport function f(n: string) { return make(import.meta.url)(n); }',
    ],
    ["a dynamic import of a computed name", "export function f(n: string) { return import(n); }"],
    [
      "a shadowed require",
      'export function f(require: (n: string) => unknown) { return require("./y.ts"); }',
    ],
    ["import-equals of a computed module", "import x = globalThis.thing;"],
  ])("%s is an open load", (_name, text) => {
    expect(facts(text).openLoads.length).toBeGreaterThan(0);
  });

  test.each([
    ["require", 'export function f() { return require("./y.ts"); }'],
    [
      "createRequire bound to this file",
      'import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);\nexport function f() { return require("./y.ts"); }',
    ],
    ["a literal dynamic import", 'export function f() { return import("./y.ts"); }'],
  ])("an exact literal %s is a runtime edge", (_name, text) => {
    const found = facts(text);
    expect(found.openLoads).toEqual([]);
    expect(found.edges.some((edge) => edge.spec === "./y.ts")).toBe(true);
  });

  test.each([
    ["Bun.spawn", "export function f(c: string[]) { return Bun.spawn(c); }"],
    ["Bun.spawnSync", "export function f(c: string[]) { return Bun.spawnSync({ cmd: c }); }"],
    ["Bun.$", "export function f() { return Bun.$`echo hi`; }"],
    ["an aliased Bun", "const B = Bun;\nexport function f(c: string[]) { return B.spawn(c); }"],
    [
      "a child_process namespace",
      'import * as cp from "node:child_process";\nexport function f(c: string) { return cp.execSync(c); }',
    ],
    [
      "a child_process alias",
      'import { spawn } from "child_process";\nconst run = spawn;\nexport function f() { return run; }',
    ],
  ])("%s is a launch", (_name, text) => {
    expect(facts(text).launches.length).toBeGreaterThan(0);
  });

  test("state access alone is no launch", () => {
    expect(
      facts("export const a = [process.env.HOME, process.cwd(), process.argv];").launches,
    ).toEqual([]);
  });

  test.each([
    [
      "import.meta.dir",
      'import { readFileSync } from "node:fs";\nimport { join } from "node:path";\nexport const f = () => readFileSync(join(import.meta.dir, "..", "..", "tests"));',
      "tests",
    ],
    [
      "import.meta.url",
      'import { readFileSync } from "node:fs";\nimport { fileURLToPath } from "node:url";\nexport const f = () => readFileSync(fileURLToPath(new URL("../../docs/a.md", import.meta.url)));',
      "docs/a.md",
    ],
    [
      "__dirname",
      'import { readdirSync } from "node:fs";\nimport { join } from "node:path";\nexport const f = () => readdirSync(join(__dirname, "..", "..", "openspec"));',
      "openspec",
    ],
    [
      "process.cwd() with a backslash template",
      'import { readdirSync } from "node:fs";\nexport const f = () => readdirSync(`${process.cwd()}\\\\src`);',
      "src",
    ],
    [
      "a relative literal",
      'import { existsSync } from "node:fs";\nexport const f = () => existsSync("tests/core");',
      "tests/core",
    ],
  ])("a read anchored by %s names its root", (_name, text, prefix) => {
    const found = facts(text);
    const target = found.observations[0]?.target;
    if (target?.t !== "repo")
      throw new Error(`the read is not anchored: ${JSON.stringify(target)}`);
    expect(target.segs.join("/").startsWith(prefix)).toBe(true);
  });

  test.each([
    [
      "a glob stored before its scan",
      'const glob = new Bun.Glob("**/*.ts");\nexport const f = () => [...glob.scanSync("src")];',
      ["src"],
    ],
    [
      "a glob stored before its scan with a cwd",
      'const glob = new Bun.Glob("core/*.ts");\nexport const f = () => [...glob.scanSync({ cwd: "src" })];',
      ["src/core"],
    ],
    [
      "a path joined below an unknown root",
      'import { readFileSync } from "node:fs";\nimport { join } from "node:path";\nexport const f = () => readFileSync(join(process.argv[2]!, "src/core/target.ts"));',
      ["src/core/target.ts"],
    ],
    [
      "segments joined one by one below an unknown root",
      'import { readFileSync } from "node:fs";\nimport { join } from "node:path";\nexport const f = () => readFileSync(join(process.argv[2]!, "src", "core", "target.ts"));',
      ["src/core/target.ts"],
    ],
  ])("%s keeps its repository read", (_name, text, prefixes) => {
    const found = facts(text).observations.flatMap((site) => prefixesOf(site.target));
    expect(found.toSorted()).toEqual(prefixes);
  });

  test("a glob stored and only matched reads nothing", () => {
    const found = facts(
      'const glob = new Bun.Glob("**/*.ts");\nexport const f = (p: string) => glob.match(p);',
    );
    expect(found.observations.flatMap((site) => prefixesOf(site.target))).toEqual([]);
  });

  test("lone directory names count in literals and template fragments, import specifiers do not", () => {
    const found = facts(
      'import "../../tests/x.ts";\nexport const a = ["src", `docs\\\\x`, "openspec/y", "notes"];',
    );
    expect([...(found.segments.get("a") ?? [])].toSorted()).toEqual(["docs", "openspec", "src"]);
    expect(found.segments.get("<init>")).toBeUndefined();
  });
});
