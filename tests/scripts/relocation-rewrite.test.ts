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
const USER_AFTER = [
  `import { read } from ${DOOR_SPEC};`,
  `import { read as r2, hidden } from ${INNER_SPEC};`,
  `import def, { read as r3 } from ${INNER_SPEC};`,
  `import * as ns from ${INNER_SPEC};`,
  `import type { Shape } from ${DOOR_SPEC};`,
  `import { type Shape as S2 } from ${DOOR_SPEC};`,
  `import { typed } from ${INNER_SPEC};`,
  `import type { typed as T3 } from ${DOOR_SPEC};`,
  `export { read as reread } from ${DOOR_SPEC};`,
  `export * from ${INNER_SPEC};`,
  `const lazy = () => import(${INNER_SPEC});`,
  `type X = import(${INNER_SPEC}).Shape;`,
  `import ${INNER_SPEC};`,
  ``,
].join("\n");

const INSIDE = `import { read } from "../../cli/read.ts";\nexport const inside = read;\n`;
const TEST_FILE = `import { read } from "../src/cli/read.ts";\nimport type { Shape } from "../src/cli/read.ts";\n`;
const SCRIPT = `import { read } from "../src/cli/read.ts";\nexport const s = read;\n`;

function movedTree(declared = true): string {
  const files: Record<string, string> = {
    [OLD]: MOVED,
    "src/cli/user.ts": USER_BEFORE,
    "src/core/sessions/inner.ts": INSIDE,
    "tests/read.test.ts": TEST_FILE,
    "scripts/tool.ts": SCRIPT,
    "src/core/sessions/index.ts": DOOR,
  };
  if (declared) files["src/core/sessions/module.json"] = DECLARATION;
  const root = tree(files);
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
  test("every form, statement by statement, between the door and the inner file", () => {
    const root = movedTree();
    const result = run(root, "rewrite", plan([OLD, NEW]));
    expect(result.report.refusals).toEqual([]);
    expect(result.exitCode).toBe(0);
    expect(readTree(root, "src/cli/user.ts")).toBe(USER_AFTER);
    expect(readTree(root, "src/core/sessions/inner.ts")).toBe(
      INSIDE.replace("../../cli/read.ts", "./read.ts"),
    );
    expect(readTree(root, "tests/read.test.ts")).toBe(
      TEST_FILE.replaceAll("../src/cli/read.ts", "../src/core/sessions/read.ts"),
    );
    expect(readTree(root, "scripts/tool.ts")).toBe(
      SCRIPT.replace("../src/cli/read.ts", "../src/core/sessions/read.ts"),
    );
    expect(result.report.notes).toEqual([`inner edge kept: src/cli/user.ts -> ${NEW}`]);
    expect(result.report.edited).toEqual([
      { path: "scripts/tool.ts", replacements: 1 },
      { path: "src/cli/user.ts", replacements: 13 },
      { path: "src/core/sessions/inner.ts", replacements: 1 },
      { path: "tests/read.test.ts", replacements: 2 },
    ]);
    expect(edgesTo(root, OLD)).toEqual([]);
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
    const root = movedTree();
    expect(run(root, "rewrite", plan([OLD, NEW])).exitCode).toBe(0);
    const result = run(root, "remove", plan([OLD, NEW]));
    expect(result.exitCode).toBe(0);
    expect(result.report.removed).toEqual([OLD]);
    expect(readTree(root, NEW)).toBe(MOVED);
  });
});
