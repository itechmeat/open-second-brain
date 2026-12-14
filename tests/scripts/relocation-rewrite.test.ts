import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { buildGraph } from "../../scripts/boundaries/graph.ts";
import { writeBoundariesTree } from "../helpers/boundaries-tree.ts";
import { readTree, relocationFixtures, snapshotTree } from "../helpers/relocation-tree.ts";

const { tree, plan, run } = relocationFixtures();

const OLD = "src/cli/read.ts";
const NEW = "src/core/sessions/read.ts";
const MOVED = `export const read = 1;\nexport const hidden = 2;\nexport interface Shape { a: number }\nexport const typed = 3;\nexport default read;\n`;
const DOOR = `export { read } from "./read.ts";\nexport type { Shape } from "./read.ts";\nexport type { typed } from "./read.ts";\n`;
const DECLARATION = `{ "layer": "domain", "tier": 1, "allow": [] }\n`;

const USER_BEFORE = [
  `import { read } from "./read.ts";`,
  `import { read as r2, hidden } from "./read.ts";`,
  `import def, { read as r3 } from "./read.ts";`,
  `import * as ns from "./read.ts";`,
  `import type { Shape } from "./read.ts";`,
  `import { type Shape as S2 } from "./read.ts";`,
  `import { typed } from "./read.ts";`,
  `import type { typed as T3 } from "./read.ts";`,
  `export { read as reread } from "./read.ts";`,
  `export * from "./read.ts";`,
  `const lazy = () => import("./read.ts");`,
  `type X = import("./read.ts").Shape;`,
  `import "./read.ts";`,
  ``,
].join("\n");

const DOOR_SPEC = `"../core/sessions/index.ts"`;
const INNER_SPEC = `"../core/sessions/read.ts"`;
const KEPT_USER = `kept on shim: src/cli/user.ts -> ${OLD}`;

/** Statements the door serves: named bindings it forwards unchanged, values as values. */
const SERVED_BEFORE = [
  `import { read } from "./read.ts";`,
  `import { read as r2 } from "./read.ts";`,
  `import type { Shape } from "./read.ts";`,
  `import { type Shape as S2 } from "./read.ts";`,
  `import type { typed as T3 } from "./read.ts";`,
  `export { read as reread } from "./read.ts";`,
  ``,
].join("\n");
const SERVED_AFTER = SERVED_BEFORE.replaceAll(`"./read.ts"`, DOOR_SPEC);

const INSIDE = `import { read } from "../../cli/read.ts";\nexport const inside = read;\n`;
const TEST_FILE = `import { read } from "../src/cli/read.ts";\nimport type { Shape } from "../src/cli/read.ts";\n`;
const SCRIPT = `import { read } from "../src/cli/read.ts";\nexport const s = read;\n`;

function movedTree(declared = true, files: Record<string, string> = {}): string {
  const all: Record<string, string> = {
    [OLD]: MOVED,
    "src/cli/user.ts": USER_BEFORE,
    "src/core/sessions/inner.ts": INSIDE,
    "tests/read.test.ts": TEST_FILE,
    "scripts/tool.ts": SCRIPT,
    "src/core/sessions/index.ts": DOOR,
    ...files,
  };
  if (declared) all["src/core/sessions/module.json"] = DECLARATION;
  const root = tree(all);
  const move = run(root, "move", plan([OLD, NEW]));
  expect(move.report.refusals).toEqual([]);
  return root;
}

function edgesTo(root: string, target: string): string[] {
  const graph = buildGraph(root);
  return [...graph.edges, ...graph.importerEdges]
    .filter((edge) => !edge.external && edge.to === target)
    .map((edge) => edge.from)
    .toSorted();
}

describe("rewrite", () => {
  test("inside the module the new path, outside the door, and a mixed importer keeps the shim", () => {
    const root = movedTree();
    const result = run(root, "rewrite", plan([OLD, NEW]));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(USER_BEFORE);
    expect(readTree(root, "src/core/sessions/inner.ts")).toBe(
      INSIDE.replace("../../cli/read.ts", "./read.ts"),
    );
    expect(readTree(root, "tests/read.test.ts")).toBe(
      TEST_FILE.replaceAll("../src/cli/read.ts", "../src/core/sessions/index.ts"),
    );
    expect(readTree(root, "scripts/tool.ts")).toBe(
      SCRIPT.replace("../src/cli/read.ts", "../src/core/sessions/index.ts"),
    );
    expect(result.report.notes).toEqual([KEPT_USER]);
    expect(result.report.edited).toEqual([
      { path: "scripts/tool.ts", replacements: 1 },
      { path: "src/core/sessions/inner.ts", replacements: 1 },
      { path: "tests/read.test.ts", replacements: 2 },
    ]);
    expect(edgesTo(root, OLD)).toEqual(["src/cli/user.ts"]);
  });

  test("an outside importer the door serves in every statement takes the door in each", () => {
    const root = movedTree(true, { "src/cli/user.ts": SERVED_BEFORE });
    const result = run(root, "rewrite", plan([OLD, NEW]));
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(SERVED_AFTER);
    expect(result.report.notes).toEqual([]);
    expect(result.report.edited).toContainEqual({ path: "src/cli/user.ts", replacements: 6 });
    expect(edgesTo(root, OLD)).toEqual([]);
  });

  test.each([
    ["a default import", `import def, { read as r3 } from "./read.ts";`],
    ["a name the door lacks", `import { hidden } from "./read.ts";`],
    ["a value the door forwards only as a type", `import { typed } from "./read.ts";`],
    ["a dynamic import", `const lazy = () => import("./read.ts");`],
    ["a namespace import", `import * as ns from "./read.ts";`],
    ["a star re-export", `export * from "./read.ts";`],
    ["a side-effect import", `import "./read.ts";`],
    ["a type in an import type position", `type X = import("./read.ts").Shape;`],
  ])("one statement with %s keeps every statement of the importer on the shim", (_, blocker) => {
    const text = `import { read } from "./read.ts";\nimport type { Shape } from "./read.ts";\n${blocker}\n`;
    const root = movedTree(true, { "src/cli/user.ts": text });
    const result = run(root, "rewrite", plan([OLD, NEW]));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(text);
    expect(result.report.notes).toEqual([KEPT_USER]);
    expect(edgesTo(root, OLD)).toEqual(["src/cli/user.ts"]);
  });

  test("a value and a type of one name the door forwards only as a type keep the shim", () => {
    const text = `import { typed } from "./read.ts";\nimport type { typed as T } from "./read.ts";\n`;
    const root = movedTree(true, { "src/cli/user.ts": text });
    const result = run(root, "rewrite", plan([OLD, NEW]));
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(text);
    expect(result.report.notes).toEqual([KEPT_USER]);
  });

  test("an importer with only a dynamic import into a declared module keeps the shim", () => {
    const text = `export const lazy = () => import("./read.ts");\n`;
    const root = movedTree(true, { "src/cli/user.ts": text });
    const result = run(root, "rewrite", plan([OLD, NEW]));
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(text);
    expect(result.report.notes).toEqual([KEPT_USER]);
  });

  test("a test and a script follow the rule of an outside source", () => {
    const testText = `import { read } from "../src/cli/read.ts";\nimport { hidden } from "../src/cli/read.ts";\n`;
    const root = movedTree(true, {
      "src/cli/user.ts": SERVED_BEFORE,
      "tests/read.test.ts": testText,
    });
    const result = run(root, "rewrite", plan([OLD, NEW]));
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "tests/read.test.ts")).toBe(testText);
    expect(readTree(root, "scripts/tool.ts")).toBe(
      SCRIPT.replace("../src/cli/read.ts", "../src/core/sessions/index.ts"),
    );
    expect(result.report.notes).toEqual([`kept on shim: tests/read.test.ts -> ${OLD}`]);
    expect(edgesTo(root, OLD)).toEqual(["tests/read.test.ts"]);
  });

  test("a source in the module and a test take the inner file and the door, without a note", () => {
    const root = movedTree(true, { "src/cli/user.ts": SERVED_BEFORE });
    const result = run(root, "rewrite", plan([OLD, NEW]));
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/core/sessions/inner.ts")).toBe(
      INSIDE.replace("../../cli/read.ts", "./read.ts"),
    );
    expect(readTree(root, "tests/read.test.ts")).toBe(
      TEST_FILE.replaceAll("../src/cli/read.ts", "../src/core/sessions/index.ts"),
    );
    expect(result.report.notes).toEqual([]);
    expect(result.report.notes.some((note) => note.startsWith("inner edge kept"))).toBe(false);
  });

  test("an undeclared destination takes the inner path everywhere without notes", () => {
    const root = movedTree(false);
    const result = run(root, "rewrite", plan([OLD, NEW]));
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(
      USER_BEFORE.replaceAll(`"./read.ts"`, INNER_SPEC),
    );
    expect(result.report.notes).toEqual([]);
  });

  test("a dry run reports the same and leaves the edges in place", () => {
    const real = movedTree();
    const preview = movedTree();
    const before = snapshotTree(preview);
    const dry = run(preview, "rewrite", plan([OLD, NEW]), ["--dry-run"]);
    expect(dry.exitCode).toBe(0);
    expect(snapshotTree(preview)).toEqual(before);
    expect(edgesTo(preview, OLD).length).toBeGreaterThan(0);
    const done = run(real, "rewrite", plan([OLD, NEW]));
    expect({ ...dry.report, dryRun: false }).toEqual(done.report);
    expect(dry.report.dryRun).toBe(true);
  });

  test("a shim that still imports the old path fails the check after writing, not the dry run", () => {
    const root = movedTree();
    const late = `// relocation-shim: remove when later\nexport * from "../../cli/read.ts";\n`;
    writeBoundariesTree(root, { "src/core/late/shim.ts": late });
    const dry = run(root, "rewrite", plan([OLD, NEW]), ["--dry-run"]);
    expect(dry.exitCode).toBe(0);
    const result = run(root, "rewrite", plan([OLD, NEW]));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      { from: OLD, code: "still-imported", detail: "src/core/late/shim.ts" },
    ]);
    expect(result.report.edited.length).toBeGreaterThan(0);
    expect(readTree(root, "src/core/late/shim.ts")).toBe(late);
  });

  test("a bare specifier that reads like a path beside the importer is left alone", () => {
    const root = movedTree();
    const bare = `import { read } from "./read.ts";\nimport { other } from "read.ts";\n`;
    writeBoundariesTree(root, { "src/cli/bare.ts": bare });
    const result = run(root, "rewrite", plan([OLD, NEW]));
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/bare.ts")).toBe(bare.replace(`"./read.ts"`, DOOR_SPEC));
    expect(result.report.edited).toContainEqual({ path: "src/cli/bare.ts", replacements: 1 });
  });
});

describe("remove", () => {
  test("a shim with importers is kept and every importer is named", () => {
    const root = movedTree();
    const before = snapshotTree(root);
    const result = run(root, "remove", plan([OLD, NEW]));
    expect(result.exitCode).toBe(1);
    expect(result.report.refusals).toEqual([
      {
        from: OLD,
        code: "still-imported",
        detail: "scripts/tool.ts, src/cli/user.ts, src/core/sessions/inner.ts, tests/read.test.ts",
      },
    ]);
    expect(snapshotTree(root)).toEqual(before);
  });

  test("one remaining test blocks every deletion until its edge is gone", () => {
    const second: [string, string] = ["src/cli/other.ts", "src/core/sessions/other.ts"];
    const root = tree({ [OLD]: MOVED, [second[0]]: `export const o = 1;\n` });
    expect(run(root, "move", plan([OLD, NEW], second)).exitCode).toBe(0);
    writeBoundariesTree(root, { "tests/late.test.ts": `import "../src/cli/other.ts";\n` });
    const before = snapshotTree(root);
    const blocked = run(root, "remove", plan([OLD, NEW], second));
    expect(blocked.exitCode).toBe(1);
    expect(blocked.report.refusals.map((r) => [r.from, r.code, r.detail])).toEqual([
      [second[0], "still-imported", "tests/late.test.ts"],
    ]);
    expect(snapshotTree(root)).toEqual(before);
    rmSync(join(root, "tests", "late.test.ts"));
    const done = run(root, "remove", plan([OLD, NEW], second));
    expect(done.exitCode).toBe(0);
    expect(done.report.removed).toEqual([second[0], OLD]);
    expect(readTree(root, OLD)).toBeNull();
    expect(readTree(root, second[0])).toBeNull();
    const again = run(root, "remove", plan([OLD, NEW], second));
    expect(again.exitCode).toBe(0);
    expect(again.report.moves.map((m) => m.state)).toEqual(["removed", "removed"]);
  });

  test("the full life of a shim ends with no edge to the old path", () => {
    const root = movedTree(true, { "src/cli/user.ts": SERVED_BEFORE });
    expect(run(root, "rewrite", plan([OLD, NEW])).exitCode).toBe(0);
    const result = run(root, "remove", plan([OLD, NEW]));
    expect(result.exitCode).toBe(0);
    expect(result.report.removed).toEqual([OLD]);
    expect(readTree(root, NEW)).toBe(MOVED);
  });
});
