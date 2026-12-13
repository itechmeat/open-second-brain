import { describe, expect, test } from "bun:test";

import { parseCatalogue } from "../../scripts/boundaries/catalogue.ts";
import type { CyclesReport } from "../../scripts/boundaries/cycles-form.ts";
import { buildGraph } from "../../scripts/boundaries/graph.ts";
import { plannedModules, proposals } from "../../scripts/boundaries/planned.ts";
import type { ModuleGraph } from "../../scripts/boundaries/types.ts";
import { ROW_A, ROW_B, ROW_C, T, T_PROPOSALS } from "../helpers/boundaries-cycles-fixture.ts";
import { catalogue } from "../helpers/boundaries-modules-fixture.ts";
import { gateFixtures, remove, run, write } from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { treeOf } = gateFixtures(tempDirs());

function cyclesOf(root: string): CyclesReport {
  const result = run(root, ["--cycles", "--json"]);
  expect(result.code).toBe(0);
  expect(result.stderr).toBe("");
  return JSON.parse(result.stdout) as CyclesReport;
}

/** The proposals of a graph under a catalogue text, as JSON. */
function proposalsJson(graph: ModuleGraph, text: string): string {
  const read = parseCatalogue(text);
  if (!("catalogue" in read)) throw new Error(read.error);
  const planned = plannedModules(graph, read.catalogue);
  return JSON.stringify(proposals(graph, planned.moduleOf, planned.order));
}

/** The file proposals of a tree. */
const fileProposals = (files: Record<string, string>) =>
  cyclesOf(treeOf(files)).proposals.filter((proposal) => proposal.level === "file");

describe("the members of every cycle and the proposals", () => {
  test("case 1: --cycles --json on T", () => {
    const report = cyclesOf(treeOf(T));
    const ring = ["src/core/a/ring.ts", "src/core/b/ring.ts", "src/core/c/ring.ts"];
    const pair = ["src/core/c/one.ts", "src/core/c/two.ts"];
    const units = [["core/a", "core/b", "core/c"]];
    expect(report).toEqual({
      schema: 1,
      fileCycles: { all: [ring, pair], runTime: [ring, pair], value: [ring] },
      unitCycles: { all: units, runTime: units, value: units },
      unitCyclesWithFlatRoots: { all: units, runTime: units, value: units },
      moduleCycles: { all: units, runTime: units, value: units },
      unassignedFiles: 1,
      proposals: [...T_PROPOSALS],
      listed: 0,
      unlisted: 5,
    });
    expect(Object.keys(report)).toEqual([
      "schema",
      "fileCycles",
      "unitCycles",
      "unitCyclesWithFlatRoots",
      "moduleCycles",
      "unassignedFiles",
      "proposals",
      "listed",
      "unlisted",
    ]);
  });

  test("case 1: two runs give the same bytes, and the text form states the same", () => {
    const root = treeOf(T);
    const first = run(root, ["--cycles", "--json"]).stdout;
    expect(run(root, ["--cycles", "--json"]).stdout).toBe(first);
    const text = run(root, ["--cycles"]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("moduleCycles.all.1: core/a core/b core/c\n");
    expect(text.stdout).toContain("unassignedFiles: 1\n");
    expect(text.stdout).toContain(
      "proposal: file runTime src/core/c/two.ts -> src/core/c/one.ts\n",
    );
    expect(text.stdout).toEndWith("listed: 0\nunlisted: 5\n");
  });

  test("case 2: a graph given in reverse order gives the same bytes", () => {
    const graph = buildGraph(treeOf(T));
    const reversed: ModuleGraph = {
      ...graph,
      files: graph.files.toReversed(),
      edges: graph.edges.toReversed(),
      units: graph.units.toReversed(),
    };
    const text = catalogue(ROW_A, ROW_B, ROW_C);
    expect(proposalsJson(reversed, text)).toBe(proposalsJson(graph, text));
    expect(proposalsJson(graph, text)).toBe(JSON.stringify(T_PROPOSALS));
  });

  test("case 3: an unrelated cycle leaves every earlier proposal line in place and order", () => {
    const root = treeOf({
      ...T,
      "docs/module-catalogue.json": catalogue(
        ROW_A,
        ROW_B,
        ROW_C,
        { name: "core/d", layer: "domain", units: ["core/d"] },
        { name: "core/e", layer: "domain", units: ["core/e"] },
      ),
      "src/core/d/ring.ts": `import { e } from "../e/ring.ts";\nexport const d = (): number => e;\n`,
      "src/core/e/ring.ts": `import { d } from "../d/ring.ts";\nexport const e = 1;\nexport const viaD = d;\n`,
    });
    const lines = cyclesOf(root).proposals.map((proposal) => JSON.stringify(proposal));
    const earlier = T_PROPOSALS.map((proposal) => JSON.stringify(proposal));
    const positions = earlier.map((line) => lines.indexOf(line));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual(positions.toSorted((a, b) => a - b));
    expect(lines).toContain(
      JSON.stringify({
        level: "module",
        set: "value",
        from: "src/core/d/ring.ts",
        to: "src/core/e/ring.ts",
      }),
    );
  });

  test("case 13: a type-only chord, then a dynamic import on it, then a value import", () => {
    const ring = {
      "docs/module-catalogue.json": catalogue(),
      "src/core/r/r1.ts": `import { r2 } from "./r2.ts";\nimport type { R3 } from "./r3.ts";\nexport const r1 = (x?: R3): unknown => [r2, x];\n`,
      "src/core/r/r2.ts": `export const r2 = 2;\nexport async function later(): Promise<unknown> {\n  return import("./r3.ts");\n}\n`,
      "src/core/r/r3.ts": `import { r1 } from "./r1.ts";\nexport type R3 = number;\nexport const r3 = r1;\n`,
    };
    expect(fileProposals(ring)).toEqual([
      { level: "file", set: "runTime", from: "src/core/r/r2.ts", to: "src/core/r/r3.ts" },
    ]);
    const dynamicChord = {
      ...ring,
      "src/core/r/r1.ts": `import { r2 } from "./r2.ts";\nimport type { R3 } from "./r3.ts";\nexport const r1 = async (x?: R3): Promise<unknown> => [r2, x, await import("./r3.ts")];\n`,
    };
    expect(fileProposals(dynamicChord)).toEqual([
      { level: "file", set: "runTime", from: "src/core/r/r1.ts", to: "src/core/r/r3.ts" },
      { level: "file", set: "runTime", from: "src/core/r/r2.ts", to: "src/core/r/r3.ts" },
    ]);
    const valueChord = {
      ...ring,
      "src/core/r/r1.ts": `import { r2 } from "./r2.ts";\nimport { r3 } from "./r3.ts";\nexport const r1 = async (): Promise<unknown> => [r2, r3, await import("./r3.ts")];\n`,
    };
    expect(fileProposals(valueChord)).toEqual([
      { level: "file", set: "runTime", from: "src/core/r/r2.ts", to: "src/core/r/r3.ts" },
    ]);
  });

  test("case 14: a planned root with no feeding units assigns its files by name", () => {
    const root = treeOf({
      ...T,
      "docs/module-catalogue.json": catalogue(ROW_A, { ...ROW_B, units: [] }, ROW_C),
    });
    const report = cyclesOf(root);
    expect(report.proposals).toEqual([...T_PROPOSALS]);
    expect(report.moduleCycles.all).toEqual([["core/a", "core/b", "core/c"]]);
  });

  test("case 14: an earlier row that feeds a unit wins over the row of its name", () => {
    const graph = buildGraph(treeOf(T));
    const read = parseCatalogue(
      catalogue(ROW_A, { name: "core/early", layer: "domain", units: ["core/b"] }, ROW_B, ROW_C),
    );
    if (!("catalogue" in read)) throw new Error(read.error);
    const planned = plannedModules(graph, read.catalogue);
    expect(planned.moduleOf.get("src/core/b/ring.ts")).toBe("core/early");
    expect(planned.moduleOf.get("src/core/claimed.ts")).toBe("core/b");
    expect(planned.moduleOf.has("src/core/orphan.ts")).toBe(false);
  });
});

describe("exit codes", () => {
  for (const [name, files] of [
    ["an unresolved import", { "src/core/a/broken.ts": `import "./missing.ts";\n` }],
    [
      "an import above the repository",
      { "src/core/a/broken.ts": `import "../../../../outside.ts";\n` },
    ],
    ["a file directly in src/", { "src/x.ts": `export const x = 1;\n` }],
  ] as const) {
    test(`case 15: ${name} exits 1 in text and JSON`, () => {
      const root = treeOf({ ...T, ...files });
      for (const argv of [["--cycles"], ["--cycles", "--json"]]) {
        const result = run(root, argv);
        expect(result.code).toBe(1);
        expect(result.findings.filter((line) => line.startsWith("error "))).toHaveLength(1);
      }
    });
  }

  for (const [name, text] of [
    ["a missing catalogue", null],
    ["a broken catalogue", "{"],
  ] as const) {
    test(`case 15: ${name} exits 1 and prints nothing`, () => {
      const root = treeOf(T);
      if (text === null) remove(root, "docs/module-catalogue.json");
      else write(root, { "docs/module-catalogue.json": text });
      for (const argv of [["--cycles"], ["--cycles", "--json"]]) {
        const result = run(root, argv);
        expect(result.code).toBe(1);
        expect(result.stdout).toBe("");
      }
    });
  }

  for (const argv of [
    ["--cycles", "--base", "HEAD"],
    ["--cycles", "--frobnicate"],
    ["--cycles", "--check"],
    ["--cycles", "--report"],
  ]) {
    test(`case 16: ${JSON.stringify(argv)} is a usage error`, () => {
      const result = run(treeOf(T), argv);
      expect(result.code).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.findings).toHaveLength(1);
      expect(result.findings[0]).toStartWith("usage: ");
    });
  }
});
