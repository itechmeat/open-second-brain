import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import { collectBreaches } from "../../scripts/boundaries/breaches.ts";
import { fileCycles, unitCycles } from "../../scripts/boundaries/cycles.ts";
import { directionFaults } from "../../scripts/boundaries/directions.ts";
import { buildGraph, type BuildGraphOptions } from "../../scripts/boundaries/graph.ts";
import { resolveSpecifier } from "../../scripts/boundaries/resolve.ts";
import {
  EMPTY_POLICY,
  type BoundaryPolicy,
  type ImportEdge,
  type ModuleGraph,
} from "../../scripts/boundaries/types.ts";
import { BOUNDARIES_TEMP_PREFIX, writeBoundariesTree } from "../helpers/boundaries-tree.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

/** A junction on Windows needs no privilege; a symbolic link elsewhere. */
const DIRECTORY_LINK_TYPE = process.platform === "win32" ? "junction" : "dir";

function treeOf(files: Record<string, string>): string {
  const root = mkTemp(BOUNDARIES_TEMP_PREFIX);
  writeBoundariesTree(root, files);
  return root;
}

function graphOf(files: Record<string, string>, options?: BuildGraphOptions): ModuleGraph {
  return buildGraph(treeOf(files), options);
}

function edge(from: string, to: string, extra: Partial<ImportEdge> = {}): ImportEdge {
  return {
    from,
    to,
    external: false,
    kinds: ["value"],
    forms: ["import-from"],
    exportStar: false,
    ...extra,
  };
}

function policy(extra: Partial<BoundaryPolicy>): BoundaryPolicy {
  return { ...EMPTY_POLICY, ...extra };
}

describe("resolution and the graph", () => {
  test("a relative specifier with its extension names a source file", () => {
    const graph = graphOf({
      "src/cli/a.ts": `import { b } from "./b.ts";`,
      "src/cli/b.ts": `export const b = 1;`,
    });
    expect(graph.edges).toEqual([edge("src/cli/a.ts", "src/cli/b.ts")]);
    expect(graph.errors).toEqual([]);
  });

  test("a type import and a value import of one file are one edge with both kinds", () => {
    const graph = graphOf({
      "src/cli/a.ts": `import type { B } from "./b.ts";\nimport { b } from "./b.ts";`,
      "src/cli/b.ts": `export type B = 1; export const b = 1;`,
    });
    expect(graph.edges).toEqual([
      edge("src/cli/a.ts", "src/cli/b.ts", { kinds: ["type", "value"] }),
    ]);
  });

  test("a package named like a source path is a different target", () => {
    const graph = graphOf({
      "src/cli/a.ts": `import { b } from "./b.ts";\nimport x from "src/cli/b.ts";`,
      "src/cli/b.ts": `export const b = 1;`,
    });
    expect(graph.edges).toEqual([
      edge("src/cli/a.ts", "src/cli/b.ts"),
      edge("src/cli/a.ts", "src/cli/b.ts", { external: true }),
    ]);
    expect(fileCycles(graph, "all")).toEqual([]);
  });

  test("a specifier without its extension is unresolved", () => {
    const graph = graphOf({
      "src/cli/a.ts": `import { b } from "./b";`,
      "src/cli/b.ts": `export const b = 1;`,
    });
    expect(graph.edges).toEqual([]);
    expect(graph.errors).toEqual([{ code: "unresolved", file: "src/cli/a.ts", detail: "./b" }]);
  });

  test("a source path that differs by letter case is unresolved before the file system is asked", () => {
    const asked: string[] = [];
    const exists = (path: string): boolean => {
      asked.push(path);
      return true;
    };
    expect(
      resolveSpecifier("src/cli/a.ts", "./B.ts", new Set(["src/cli/a.ts", "src/cli/b.ts"]), exists),
    ).toEqual({ error: "unresolved" });
    expect(asked).toEqual([]);
  });

  test("a file outside src/ is an external target with a leading ./", () => {
    const graph = graphOf({
      "src/core/fs/a.ts": `import pkg from "../../../package.json";`,
      "package.json": `{}`,
    });
    expect(graph.edges).toEqual([edge("src/core/fs/a.ts", "./package.json", { external: true })]);
  });

  test("a file outside src/ that differs by letter case is unresolved", () => {
    const graph = graphOf({
      "src/core/fs/a.ts": `import pkg from "../../../Package.json";`,
      "package.json": `{}`,
    });
    expect(graph.errors).toEqual([
      { code: "unresolved", file: "src/core/fs/a.ts", detail: "../../../Package.json" },
    ]);
  });

  test("a directory is unresolved", () => {
    const root = treeOf({ "src/cli/a.ts": `import "./sub";` });
    mkdirSync(join(root, "src", "cli", "sub"));
    expect(buildGraph(root).errors).toEqual([
      { code: "unresolved", file: "src/cli/a.ts", detail: "./sub" },
    ]);
  });

  test("bare specifiers are external targets kept as written", () => {
    const graph = graphOf({
      "src/cli/a.ts": `import { readFileSync } from "node:fs";\nimport lock from "proper-lockfile";`,
    });
    expect(graph.edges).toEqual([
      edge("src/cli/a.ts", "node:fs", { external: true }),
      edge("src/cli/a.ts", "proper-lockfile", { external: true }),
    ]);
  });

  test("a specifier that leaves the repository is reported as such", () => {
    const graph = graphOf({ "src/cli/a.ts": `import "../../../outside.ts";` });
    expect(graph.errors).toEqual([
      { code: "outside-repository", file: "src/cli/a.ts", detail: "../../../outside.ts" },
    ]);
  });

  test("a file directly in src/ has no unit and is no target", () => {
    const graph = graphOf({
      "src/x.ts": `export const x = 1;`,
      "src/cli/a.ts": `import { x } from "../x.ts";`,
    });
    expect(graph.errors).toEqual([
      { code: "unresolved", file: "src/cli/a.ts", detail: "../x.ts" },
      { code: "no-unit", file: "src/x.ts", detail: "file lies directly in src/" },
    ]);
    expect(graph.files.map((facts) => facts.path)).toEqual(["src/cli/a.ts"]);
    expect(graph.treeFiles).toEqual(["src/cli/a.ts", "src/x.ts"]);
  });

  test("importers outside src/ keep only their edges to source files", () => {
    const files = {
      "src/core/fs/a.ts": `export const a = 1;`,
      "src/core/fs/inner.ts": `export const a = 1;`,
      "tests/x.test.ts": `import { a } from "../src/core/fs/inner.ts";\nimport { expect } from "bun:test";\nimport "./missing.ts";`,
    };
    const root = treeOf(files);
    const graph = buildGraph(root);
    expect(graph.importers).toEqual(["tests/x.test.ts"]);
    expect(graph.importerEdges).toEqual([edge("tests/x.test.ts", "src/core/fs/inner.ts")]);
    expect(graph.errors).toEqual([]);
    expect(graph.edges).toEqual([]);

    const none = buildGraph(root, { importerRoots: [] });
    expect(none.importers).toEqual([]);
    expect(none.importerEdges).toEqual([]);
  });

  test("a symbolic link at an inventory root is not followed", () => {
    const outside = treeOf({ "hooks/x.ts": `import "../src/core/fs/a.ts";` });
    const root = treeOf({ "src/core/fs/a.ts": `export const a = 1;` });
    symlinkSync(join(outside, "hooks"), join(root, "hooks"), DIRECTORY_LINK_TYPE);
    expect(buildGraph(root).importers).toEqual([]);

    const linkedSource = mkTemp(BOUNDARIES_TEMP_PREFIX);
    symlinkSync(join(root, "src"), join(linkedSource, "src"), DIRECTORY_LINK_TYPE);
    expect(() => buildGraph(linkedSource)).toThrow("src is a symbolic link");
  });

  test("visit is called once per parsed file with its parsed tree", () => {
    const root = treeOf({
      "src/core/fs/a.ts": `export const a = 1;`,
      "src/core/fs/inner.ts": `export const a = 1;`,
      "tests/x.test.ts": `import { a } from "../src/core/fs/inner.ts";`,
    });
    const seen: string[] = [];
    buildGraph(root, {
      visit: (path, sourceFile, text) => {
        expect(sourceFile.fileName).toBe(path);
        expect(sourceFile.text).toBe(text);
        seen.push(path);
      },
    });
    expect(seen.toSorted()).toEqual([
      "src/core/fs/a.ts",
      "src/core/fs/inner.ts",
      "tests/x.test.ts",
    ]);
  });

  test("no path of the graph holds a backslash", () => {
    const graph = graphOf({
      "src/core/fs/deep/er/a.ts": `import { b } from "../../b.ts";\nimport "./missing.ts";`,
      "src/core/fs/b.ts": `export const b = 1;`,
      "src/core/fs/module.json": `{}`,
      "src/x.ts": ``,
      "tests/deep/x.test.ts": `import { b } from "../../src/core/fs/b.ts";`,
    });
    const paths = [
      ...graph.treeFiles,
      ...graph.files.map((facts) => facts.path),
      ...graph.units.map((unit) => unit.name),
      ...graph.declarations.map((declaration) => declaration.path),
      ...graph.edges.flatMap((e) => [e.from, e.to]),
      ...graph.importers,
      ...graph.importerEdges.flatMap((e) => [e.from, e.to]),
      ...graph.errors.map((error) => error.file),
    ];
    expect(paths.length).toBeGreaterThan(10);
    expect(paths.filter((path) => path.includes("\\"))).toEqual([]);
  });
});

describe("cycles", () => {
  test("two files that import each other by value form a cycle under every set", () => {
    const graph = graphOf({
      "src/cli/a.ts": `import { b } from "./b.ts"; export const a = b;`,
      "src/cli/b.ts": `import { a } from "./a.ts"; export const b = a;`,
    });
    const ring = [["src/cli/a.ts", "src/cli/b.ts"]];
    expect(fileCycles(graph, "all")).toEqual(ring);
    expect(fileCycles(graph, "runTime")).toEqual(ring);
    expect(fileCycles(graph, "value")).toEqual(ring);
  });

  test("a cycle closed only by a type import exists under all edges only", () => {
    const graph = graphOf({
      "src/cli/a.ts": `import { b } from "./b.ts"; export type A = 1;`,
      "src/cli/b.ts": `import type { A } from "./a.ts"; export const b = 1;`,
    });
    expect(fileCycles(graph, "all")).toEqual([["src/cli/a.ts", "src/cli/b.ts"]]);
    expect(fileCycles(graph, "runTime")).toEqual([]);
    expect(fileCycles(graph, "value")).toEqual([]);
  });

  test("a cycle closed only by a dynamic import exists under all and run-time edges", () => {
    const graph = graphOf({
      "src/cli/a.ts": `import { b } from "./b.ts"; export const a = 1;`,
      "src/cli/b.ts": `export const b = 1; export async function f() { await import("./a.ts"); }`,
    });
    const ring = [["src/cli/a.ts", "src/cli/b.ts"]];
    expect(fileCycles(graph, "all")).toEqual(ring);
    expect(fileCycles(graph, "runTime")).toEqual(ring);
    expect(fileCycles(graph, "value")).toEqual([]);
  });

  test("a ring with a chord is one cycle, and a self import makes none", () => {
    const graph = graphOf({
      "src/cli/a.ts": `import "./b.ts"; import "./c.ts";`,
      "src/cli/b.ts": `import "./c.ts";`,
      "src/cli/c.ts": `import "./a.ts";`,
      "src/cli/d.ts": `import "./d.ts";`,
    });
    expect(fileCycles(graph, "all")).toEqual([["src/cli/a.ts", "src/cli/b.ts", "src/cli/c.ts"]]);
  });

  test("two units that import each other form a unit cycle with and without flat roots", () => {
    const graph = graphOf({
      "src/core/fs/a.ts": `import "../text/b.ts";`,
      "src/core/text/b.ts": `import "../fs/a.ts";`,
    });
    const ring = [["core/fs", "core/text"]];
    expect(unitCycles(graph, "all")).toEqual(ring);
    expect(unitCycles(graph, "all", { includeFlatRoots: true })).toEqual(ring);
  });

  test("a cycle inside one unit is no unit cycle", () => {
    const graph = graphOf({
      "src/core/fs/a.ts": `import "./b.ts";`,
      "src/core/fs/b.ts": `import "./c.ts";`,
      "src/core/fs/c.ts": `import "./a.ts";`,
    });
    expect(fileCycles(graph, "all")).toHaveLength(1);
    expect(unitCycles(graph, "all")).toEqual([]);
  });

  test("a path that exists only through a flat root is a unit cycle only with flat roots", () => {
    const graph = graphOf({
      "src/core/fs/a.ts": `import "../x.ts";`,
      "src/core/x.ts": ``,
      "src/core/y.ts": `import "./text/b.ts";`,
      "src/core/text/b.ts": `import "../fs/a.ts";`,
    });
    expect(fileCycles(graph, "all")).toEqual([]);
    expect(unitCycles(graph, "all")).toEqual([]);
    expect(unitCycles(graph, "all", { includeFlatRoots: true })).toEqual([
      ["core", "core/fs", "core/text"],
    ]);
  });
});

describe("direction faults", () => {
  test("a file under src/core that imports an entry unit is a fault", () => {
    const graph = graphOf({
      "src/core/install/a.ts": `import "../../cli/b.ts";`,
      "src/cli/b.ts": ``,
    });
    expect(directionFaults(graph, EMPTY_POLICY)).toEqual([
      edge("src/core/install/a.ts", "src/cli/b.ts", { forms: ["side-effect"] }),
    ]);
  });

  test("a type-only import across entry units is a fault", () => {
    const graph = graphOf({
      "src/cli/a.ts": `import type { B } from "../mcp/b.ts";`,
      "src/mcp/b.ts": `export type B = 1;`,
    });
    expect(directionFaults(graph, EMPTY_POLICY)).toEqual([
      edge("src/cli/a.ts", "src/mcp/b.ts", { kinds: ["type"] }),
    ]);
  });

  test("an entry unit that imports src/core is no fault", () => {
    const graph = graphOf({ "src/cli/a.ts": `import "../core/fs/b.ts";`, "src/core/fs/b.ts": `` });
    expect(directionFaults(graph, EMPTY_POLICY)).toEqual([]);
  });

  test("an import inside one entry unit is no fault", () => {
    const graph = graphOf({ "src/cli/a.ts": `import "./x/b.ts";`, "src/cli/x/b.ts": `` });
    expect(directionFaults(graph, EMPTY_POLICY)).toEqual([]);
  });

  test("an edge between two declared units is no fault, with one end undeclared it is", () => {
    const files = { "src/cli/a.ts": `import "../mcp/b.ts";`, "src/mcp/b.ts": `` };
    const both = graphOf({ ...files, "src/cli/module.json": `{}`, "src/mcp/module.json": `{}` });
    expect(directionFaults(both, EMPTY_POLICY)).toEqual([]);
    const one = graphOf({ ...files, "src/cli/module.json": `{}` });
    expect(directionFaults(one, EMPTY_POLICY)).toHaveLength(1);
  });

  test("an edge from a validated shim is no fault and stays in the graph", () => {
    const graph = graphOf({
      "src/core/install/a.ts": `import "../../cli/b.ts";`,
      "src/cli/b.ts": ``,
    });
    expect(directionFaults(graph, policy({ shims: new Set(["src/core/install/a.ts"]) }))).toEqual(
      [],
    );
    expect(graph.edges).toHaveLength(1);
  });
});

describe("breaches", () => {
  const TREE_1 = {
    "src/core/a.ts": `export const a = [process.env.A, process.env.B];`,
    "src/core/fs/b.ts": `export * from "./c.ts";\nrequire("x");`,
    "src/core/fs/c.ts": `export const c = 1;`,
    "src/cli/d.ts": `import { e } from "../mcp/e.ts";\nprocess.exit(1);`,
    "src/mcp/e.ts": `export const e = 1;`,
  };

  test("the records of a tree come in the order of rule, file and shape", () => {
    expect(collectBreaches(graphOf(TREE_1), EMPTY_POLICY)).toEqual([
      { form: "count", rule: "C2", file: "src/core/a.ts", count: 2 },
      {
        form: "edge",
        rule: "D2",
        file: "src/core/fs/b.ts",
        target: "src/core/fs/c.ts",
        external: false,
      },
      { form: "count", rule: "L1", file: "src/core/fs/b.ts", count: 1 },
      { form: "count", rule: "L4", file: "src/core/a.ts", count: 1 },
      { form: "edge", rule: "Y2", file: "src/cli/d.ts", target: "src/mcp/e.ts", external: false },
    ]);
  });

  test("a forbidden import replaced by another is a new record", () => {
    const before = graphOf({ "src/core/fs/a.ts": `import { spawn } from "node:child_process";` });
    const after = graphOf({ "src/core/fs/a.ts": `import { spawn } from "child_process";` });
    expect(collectBreaches(before, EMPTY_POLICY)).toEqual([
      {
        form: "edge",
        rule: "C3",
        file: "src/core/fs/a.ts",
        target: "node:child_process",
        external: true,
      },
    ]);
    expect(collectBreaches(after, EMPTY_POLICY)).toEqual([
      {
        form: "edge",
        rule: "C3",
        file: "src/core/fs/a.ts",
        target: "child_process",
        external: true,
      },
    ]);
  });

  test("an import of the process module is an edge record beside the count records", () => {
    const graph = graphOf({
      "src/core/fs/a.ts": `import "node:process";\nBun.spawn(c);\nprocess.env;`,
    });
    expect(collectBreaches(graph, EMPTY_POLICY)).toEqual([
      { form: "count", rule: "C2", file: "src/core/fs/a.ts", count: 1 },
      {
        form: "edge",
        rule: "C2",
        file: "src/core/fs/a.ts",
        target: "node:process",
        external: true,
      },
      { form: "count", rule: "C3", file: "src/core/fs/a.ts", count: 1 },
    ]);
  });

  test("host paths remove the C2 and C3 records of the files they cover", () => {
    const graph = graphOf(TREE_1);
    const c2 = (hostPaths: ReadonlyArray<string>) =>
      collectBreaches(graph, policy({ hostPaths })).filter((breach) => breach.rule === "C2");
    expect(c2(["src/core/a.ts"])).toEqual([]);
    expect(c2(["src/core/"])).toEqual([]);
    expect(c2(["src/core/fs/"])).toHaveLength(1);
  });

  test("a validated shim produces no D2 record and keeps its counts", () => {
    const graph = graphOf(TREE_1);
    const breaches = collectBreaches(graph, policy({ shims: new Set(["src/core/fs/b.ts"]) }));
    expect(breaches.filter((breach) => breach.rule === "D2")).toEqual([]);
    expect(breaches.filter((breach) => breach.rule === "L1")).toHaveLength(1);
    expect(graph.files.find((facts) => facts.path === "src/core/fs/b.ts")?.exportStars).toBe(1);
  });

  test("files of a flat root, misplaced declarations and tests under src/ are records", () => {
    const graph = graphOf({
      "src/core/notes.json": `{}`,
      "src/core/brain/module.json": `{}`,
      "src/core/fs/deep/module.json": `{}`,
      "src/core/fs/module.json": `{}`,
      "src/core/fs/x.test.ts": ``,
    });
    expect(collectBreaches(graph, EMPTY_POLICY)).toEqual([
      { form: "count", rule: "L4", file: "src/core/brain/module.json", count: 1 },
      { form: "count", rule: "L4", file: "src/core/notes.json", count: 1 },
      { form: "count", rule: "L5", file: "src/core/brain/module.json", count: 1 },
      { form: "count", rule: "L5", file: "src/core/fs/deep/module.json", count: 1 },
      { form: "count", rule: "L5", file: "src/core/fs/x.test.ts", count: 1 },
    ]);
  });
});
