import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { listImporterFiles, listTreeFiles } from "../../scripts/boundaries/tree-files.ts";
import type { Breach, ModuleGraph, SourceFileFacts } from "../../scripts/boundaries/types.ts";
import {
  listDeclarations,
  listUnits,
  partitionUnit,
  unitKind,
  unitOf,
} from "../../scripts/boundaries/units.ts";
import { BOUNDARIES_TEMP_PREFIX, writeBoundariesTree } from "../helpers/boundaries-tree.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

describe("unitOf", () => {
  const rows: ReadonlyArray<readonly [string, string, "entry" | "unit" | "flat-root"]> = [
    ["src/cli/main.ts", "cli", "entry"],
    ["src/cli/brain/verbs/log.ts", "cli", "entry"],
    ["src/mcp/tools.ts", "mcp", "entry"],
    ["src/newentry/x.ts", "newentry", "entry"],
    ["src/core/config.ts", "core", "flat-root"],
    ["src/core/notes.json", "core", "flat-root"],
    ["src/core/fs/atomic.ts", "core/fs", "unit"],
    ["src/core/fs/a/b.ts", "core/fs", "unit"],
    ["src/core/fs/module.json", "core/fs", "unit"],
    ["src/core/brain/paths.ts", "core/brain", "flat-root"],
    ["src/core/brain/sessions/read.ts", "core/brain/sessions", "unit"],
    ["src/core/brain/sessions/a/b.ts", "core/brain/sessions", "unit"],
  ];
  for (const [path, unit, kind] of rows) {
    test(`${path} lies in ${unit} (${kind})`, () => {
      expect(unitOf(path)).toBe(unit);
      expect(unitKind(unit)).toBe(kind);
    });
  }

  for (const path of ["src/x.ts", "src/notes.txt"]) {
    test(`${path} lies directly in src/ and has no unit`, () => {
      expect(unitOf(path)).toBeNull();
    });
  }

  test("a path outside src/ is refused by name", () => {
    expect(() => unitOf("tests/a.test.ts")).toThrow("tests/a.test.ts");
  });
});

describe("listUnits", () => {
  test("a unit root that holds only a declaration is a declared unit", () => {
    expect(listUnits(["src/cli/a.ts", "src/core/fs/module.json"])).toEqual([
      { name: "cli", kind: "entry", declared: false, files: 1, sourceFiles: 1 },
      { name: "core/fs", kind: "unit", declared: true, files: 1, sourceFiles: 0 },
    ]);
  });

  test("a file of another extension in a flat root makes the flat root a unit", () => {
    expect(listUnits(["src/core/notes.json"])).toEqual([
      { name: "core", kind: "flat-root", declared: false, files: 1, sourceFiles: 0 },
    ]);
  });
});

describe("listDeclarations", () => {
  test("only a module.json in the root of a unit that is not a flat root is placed", () => {
    expect(
      listDeclarations([
        "src/core/fs/a.ts",
        "src/core/fs/module.json",
        "src/core/module.json",
        "src/core/text/deep/er/module.json",
        "src/module.json",
      ]),
    ).toEqual([
      { path: "src/core/fs/module.json", unit: "core/fs", placed: true },
      { path: "src/core/module.json", unit: "core", placed: false },
      { path: "src/core/text/deep/er/module.json", unit: "core/text", placed: false },
      { path: "src/module.json", unit: null, placed: false },
    ]);
  });
});

function facts(path: string, unit: string): SourceFileFacts {
  return {
    path,
    unit,
    imports: [],
    unresolvedDynamic: 0,
    loadingForms: {},
    exportStars: 0,
    uses: [],
    aliased: false,
  };
}

describe("partitionUnit", () => {
  const graph: ModuleGraph = {
    treeFiles: ["src/cli/a.ts", "src/core/fs/inner.ts"],
    files: [facts("src/cli/a.ts", "cli"), facts("src/core/fs/inner.ts", "core/fs")],
    units: [],
    declarations: [],
    edges: [],
    importers: ["tests/core/fs/atomic.test.ts"],
    importerEdges: [],
    errors: [],
  };

  test("a record of a source file is filed under the unit of that file", () => {
    const breach: Breach = { form: "count", rule: "L1", file: "src/cli/a.ts", count: 2 };
    expect(partitionUnit(breach, graph)).toBe("cli");
  });

  test("a record of a test file is filed under the unit of its target", () => {
    const breach: Breach = {
      form: "edge",
      rule: "D1",
      file: "tests/core/fs/atomic.test.ts",
      target: "src/core/fs/inner.ts",
      external: false,
    };
    expect(partitionUnit(breach, graph)).toBe("core/fs");
  });
});

describe("tree files", () => {
  test("listTreeFiles lists every file under src/, hidden directories included, sorted", () => {
    const root = mkTemp(BOUNDARIES_TEMP_PREFIX);
    writeBoundariesTree(root, {
      "src/core/fs/a/b.ts": "",
      "src/core/.hidden/c.ts": "",
      "src/core/x/page.html": "",
      "src/cli/main.ts": "",
      "tests/node_modules/pkg/index.ts": "",
      "tests/a.test.ts": "",
      "tests/fixture.json": "",
    });
    expect(listTreeFiles(root)).toEqual([
      "src/cli/main.ts",
      "src/core/.hidden/c.ts",
      "src/core/fs/a/b.ts",
      "src/core/x/page.html",
    ]);
  });

  test("listImporterFiles lists the .ts files of the roots that exist and skips node_modules", () => {
    const root = mkTemp(BOUNDARIES_TEMP_PREFIX);
    writeBoundariesTree(root, {
      "src/cli/main.ts": "",
      "tests/node_modules/pkg/index.ts": "",
      "tests/a.test.ts": "",
      "tests/deep/b.test.ts": "",
      "tests/fixture.json": "",
    });
    mkdirSync(join(root, "hooks"));
    expect(listImporterFiles(root, ["hooks", "plugins", "tests"])).toEqual([
      "tests/a.test.ts",
      "tests/deep/b.test.ts",
    ]);
  });
});
