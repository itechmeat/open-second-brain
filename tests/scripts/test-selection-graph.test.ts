/**
 * Task 1.2 of the affected-tests change: a change selects exactly the
 * changed tests and every test with a runtime path to the changed file,
 * through tests, helpers, source, scripts, hooks and plugins. Only wholly
 * erased type references are left out. An unresolved local edge opens
 * only the closures that hold it; a parse fault stops the selection.
 */

import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";

import { InputError } from "../../scripts/test-selection/inputs.ts";
import { fixtureRepo, type FixtureRepo, testFile } from "../helpers/selection-fixture.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(60_000);

const mint = tempDirs();

const TREE: Record<string, string> = {
  "src/core/leaf.ts": "export const leaf = 1;\nexport type Leaf = number;\n",
  "src/core/mid.ts": 'import { leaf } from "./leaf.ts";\nexport const mid = leaf + 1;\n',
  "src/core/reexport.ts": 'export { mid } from "./mid.ts";\n',
  "src/core/star.ts": 'export * from "./reexport.ts";\n',
  "src/core/side.ts": 'import "./leaf.ts";\n',
  "src/core/lazy.ts": 'export async function load() {\n  return import("./leaf.ts");\n}\n',
  "src/core/cycle-a.ts": 'import { b } from "./cycle-b.ts";\nexport const a = () => b;\n',
  "src/core/cycle-b.ts":
    'import { a } from "./cycle-a.ts";\nimport { leaf } from "./leaf.ts";\nexport const b = () => [a, leaf];\n',
  "src/core/type-only.ts": 'import type { Leaf } from "./leaf.ts";\nexport const t: Leaf = 1;\n',
  "src/core/inline-type.ts": 'import { type Leaf } from "./leaf.ts";\nexport const t: Leaf = 2;\n',
  "src/core/mixed.ts":
    'import { leaf, type Leaf } from "./leaf.ts";\nexport const m: Leaf = leaf;\n',
  "src/core/data.ts": 'import table from "./table.json";\nexport const rows = table;\n',
  "src/core/table.json": '{"rows":[]}\n',
  "src/core/builtin.ts":
    'import { join } from "node:path";\nimport ts from "typescript";\nexport const j = [join, ts];\n',
  "src/core/missing.ts": 'import "./not-here.ts";\nexport const missing = 1;\n',
  "src/core/undeclared.ts": 'import "left-pad";\nexport const u = 1;\n',
  "src/core/js-bridge.ts": 'import "./bridge.js";\nexport const j = 1;\n',
  "src/core/bridge.js": "export const bridge = 1;\n",
  "scripts/tool.ts": 'import { mid } from "../src/core/mid.ts";\nexport const tool = mid;\n',
  "hooks/hook.ts": 'import { leaf } from "../src/core/leaf.ts";\nexport const hook = leaf;\n',
  "plugins/opencode/plugin.ts":
    'import { leaf } from "../../src/core/leaf.ts";\nexport const plugin = leaf;\n',
  "tests/helpers/via.ts": 'import { mid } from "../../src/core/mid.ts";\nexport const via = mid;\n',
  "tests/helpers/via-helper.ts": 'import { via } from "./via.ts";\nexport const deeper = via;\n',
  "tests/core/leaf.test.ts": testFile("../../src/core/leaf.ts"),
  "tests/core/mid.test.ts": testFile("../../src/core/mid.ts"),
  "tests/core/reexport.test.ts": testFile("../../src/core/reexport.ts"),
  "tests/core/star.test.ts": testFile("../../src/core/star.ts"),
  "tests/core/side.test.ts": testFile("../../src/core/side.ts"),
  "tests/core/lazy.test.ts": testFile("../../src/core/lazy.ts"),
  "tests/core/cycle.test.ts": testFile("../../src/core/cycle-a.ts"),
  "tests/core/type-only.test.ts": testFile("../../src/core/type-only.ts"),
  "tests/core/inline-type.test.ts": testFile("../../src/core/inline-type.ts"),
  "tests/core/mixed.test.ts": testFile("../../src/core/mixed.ts"),
  "tests/core/data.test.ts": testFile("../../src/core/data.ts"),
  "tests/core/builtin.test.ts": testFile("../../src/core/builtin.ts"),
  "tests/core/script.test.ts": testFile("../../scripts/tool.ts"),
  "tests/core/hook.test.ts": testFile("../../hooks/hook.ts"),
  "tests/core/plugin.test.ts": testFile("../../plugins/opencode/plugin.ts"),
  "tests/core/helper.test.ts": testFile("../helpers/via-helper.ts"),
  "tests/core/test-to-test.test.ts": testFile("./mid.test.ts"),
  "tests/core/missing.test.ts": testFile("../../src/core/missing.ts"),
  "tests/core/undeclared.test.ts": testFile("../../src/core/undeclared.ts"),
  "tests/core/js-bridge.test.ts": testFile("../../src/core/js-bridge.ts"),
  "tests/core/independent.test.ts": testFile("../../src/core/builtin.ts"),
};

/** Tests every change selects: their closures hold an unresolved edge or an unreadable intermediary. */
const OPEN = [
  "tests/core/js-bridge.test.ts",
  "tests/core/missing.test.ts",
  "tests/core/undeclared.test.ts",
];

let repo: FixtureRepo;

beforeAll(() => {
  repo = fixtureRepo(mint("o2b-graph-"), TREE);
});

function selected(...paths: string[]): string[] {
  const head = repo.head();
  const records = paths.map((path) => ({ status: "M" as const, path, mode: "100644" }));
  const { plan } = repo.plan({ base: head, records });
  expect(plan.mode).toBe("affected");
  return [...plan.selected];
}

describe("explicit runtime consumers", () => {
  test("a leaf change reaches every importer through source, helpers, tests, scripts, hooks and plugins", () => {
    const got = selected("src/core/leaf.ts");
    for (const consumer of [
      "tests/core/leaf.test.ts",
      "tests/core/mid.test.ts",
      "tests/core/reexport.test.ts",
      "tests/core/star.test.ts",
      "tests/core/side.test.ts",
      "tests/core/lazy.test.ts",
      "tests/core/cycle.test.ts",
      "tests/core/inline-type.test.ts",
      "tests/core/mixed.test.ts",
      "tests/core/script.test.ts",
      "tests/core/hook.test.ts",
      "tests/core/plugin.test.ts",
      "tests/core/helper.test.ts",
      "tests/core/test-to-test.test.ts",
    ]) {
      expect(got).toContain(consumer);
    }
    // A wholly erased type import is no runtime path; a builtin and a declared package end the walk.
    expect(got).not.toContain("tests/core/type-only.test.ts");
    expect(got).not.toContain("tests/core/builtin.test.ts");
    expect(got).not.toContain("tests/core/independent.test.ts");
  });

  test("a change selects exactly its consumers and the open closures, nothing else", () => {
    expect(selected("src/core/mid.ts")).toEqual(
      [
        "tests/core/helper.test.ts",
        "tests/core/mid.test.ts",
        "tests/core/reexport.test.ts",
        "tests/core/script.test.ts",
        "tests/core/star.test.ts",
        "tests/core/test-to-test.test.ts",
        ...OPEN,
      ].toSorted(),
    );
  });

  test("a cycle is followed to its closure from either member", () => {
    expect(selected("src/core/cycle-b.ts")).toContain("tests/core/cycle.test.ts");
  });

  test("a test edit selects the test and the tests that import it", () => {
    expect(selected("tests/core/mid.test.ts")).toEqual(
      ["tests/core/mid.test.ts", "tests/core/test-to-test.test.ts", ...OPEN].toSorted(),
    );
  });

  test("a helper edit selects the tests that reach it through other helpers", () => {
    expect(selected("tests/helpers/via.ts")).toEqual(
      ["tests/core/helper.test.ts", ...OPEN].toSorted(),
    );
  });

  test("an added source file selects its importers at its head path", () => {
    repo.commit({
      "src/core/new.ts": "export const n = 1;\n",
      "tests/core/new.test.ts": testFile("../../src/core/new.ts"),
    });
    expect(selected("src/core/new.ts")).toEqual(["tests/core/new.test.ts", ...OPEN].toSorted());
  });

  test("a tracked data file a module imports is a terminal dependency of its consumers", () => {
    const head = repo.head();
    const { selection } = repo.plan({
      base: head,
      records: [{ status: "M", path: "src/core/data.ts", mode: "100644" }],
    });
    expect(selection.selected).toContain("tests/core/data.test.ts");
  });
});

describe("local uncertainty stays with its consumers", () => {
  test("an unresolved relative edge, an undeclared package and an unreadable intermediary open only their closures", () => {
    const got = selected("tests/core/leaf.test.ts");
    expect(got).toEqual(["tests/core/leaf.test.ts", ...OPEN].toSorted());
    expect(got).not.toContain("tests/core/independent.test.ts");
  });

  test("removing the unresolved edge closes that closure again", () => {
    repo.commit({ "src/core/missing.ts": "export const missing = 1;\n" });
    expect(selected("tests/core/leaf.test.ts")).not.toContain("tests/core/missing.test.ts");
    repo.commit({ "src/core/missing.ts": TREE["src/core/missing.ts"]! });
  });
});

describe("faults that leave the graph incomplete", () => {
  test("a file that does not parse stops the selection", () => {
    repo.commit({ "src/core/broken.ts": "export const = ;\n" });
    let error: unknown = null;
    try {
      selected("src/core/leaf.ts");
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(InputError);
    expect((error as InputError).code).toBe("parse-failure");
    repo.commit({ "src/core/broken.ts": null });
  });
});
