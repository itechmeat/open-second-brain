import { describe, expect, test } from "bun:test";

import { collectBreaches } from "../../scripts/boundaries/breaches.ts";
import { parseCatalogue } from "../../scripts/boundaries/catalogue.ts";
import { policyOf } from "../../scripts/boundaries/gate.ts";
import { buildGraph } from "../../scripts/boundaries/graph.ts";
import type { ModuleReport } from "../../scripts/boundaries/report.ts";
import { GATE_TREE } from "../helpers/boundaries-gate-fixture.ts";
import {
  boundariesOf,
  check,
  findingsOf,
  gateFixtures,
  remove,
  run,
  update,
  write,
} from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { treeOf, copyOf } = gateFixtures(tempDirs());

function row(name: string, layer: string, units: string[], groups: string[]): object {
  return { name, layer, tier: 1, units, groups, hypothesis: false, allow: [] };
}

/**
 * A planned host root with no feeding units, a unit fed to a host
 * module, and a flat-root file that a portable module claims before a
 * host module would.
 */
const HOST_CATALOGUE = JSON.stringify({
  modules: [
    row("core/text", "kernel", ["core/text"], ["core/brain/host-a*.ts"]),
    row("core/serving", "host", [], []),
    row("core/machine", "host", ["core/runtime"], ["core/brain/host-*.ts"]),
  ],
});

const HOST_TREE = {
  "docs/module-catalogue.json": HOST_CATALOGUE,
  "src/core/serving/serve.ts": `export const s = [process.env.PORT, Bun.spawn(["x"])];\n`,
  "src/core/runtime/env.ts": `export const e = process.env.HOME;\n`,
  "src/core/brain/host-alpha.ts": `export const a = process.env.A;\n`,
  "src/core/brain/host-beta.ts": `export const b = process.env.B;\n`,
};

describe("host code from the catalogue", () => {
  test("case 16: host paths, and the C2 and C3 records they leave", () => {
    const root = treeOf(HOST_TREE);
    const read = parseCatalogue(HOST_CATALOGUE);
    if (!("catalogue" in read)) throw new Error(read.error);
    const graph = buildGraph(root);
    const policy = policyOf(read.catalogue, graph);
    expect(policy.hostPaths).toEqual([
      "src/core/brain/host-beta.ts",
      "src/core/machine/",
      "src/core/runtime/",
      "src/core/serving/",
    ]);
    const process = collectBreaches(graph, policy).filter(
      (breach) => breach.rule === "C2" || breach.rule === "C3",
    );
    expect(process).toEqual([
      { form: "count", rule: "C2", file: "src/core/brain/host-alpha.ts", count: 1 },
    ]);
    expect(update(root).code).toBe(0);
    expect(check(root).code).toBe(0);
  });

  test("case 17: a host unit made portable gives new C2 findings the update does not record", () => {
    const root = treeOf(HOST_TREE);
    update(root);
    const baseline = boundariesOf(root);
    write(root, {
      "docs/module-catalogue.json": JSON.stringify({
        modules: [
          row("core/text", "kernel", ["core/text"], ["core/brain/host-a*.ts"]),
          row("core/serving", "host", [], []),
          row("core/machine", "host", [], ["core/brain/host-*.ts"]),
        ],
      }),
    });
    const expected = ["new C2 src/core/runtime/env.ts: no entry"];
    expect(check(root).findings).toEqual(expected);
    update(root);
    expect(boundariesOf(root)).toEqual(baseline);
    expect(check(root).findings).toEqual(expected);
  });

  test("a catalogue that makes code host leaves its entries stale", () => {
    const root = treeOf(HOST_TREE);
    update(root);
    write(root, {
      "docs/module-catalogue.json": JSON.stringify({
        modules: [
          row("core/serving", "host", [], []),
          row("core/machine", "host", ["core/runtime"], ["core/brain/host-*.ts"]),
        ],
      }),
    });
    expect(check(root).findings).toEqual(["stale C2 src/core/brain/host-alpha.ts: no breach"]);
  });
});

describe("a catalogue that cannot be read", () => {
  const valid = row("core/x", "kernel", [], []) as Record<string, unknown>;
  const without = (key: string): object => {
    const copy = { ...valid };
    delete copy[key];
    return copy;
  };
  const catalogues: ReadonlyArray<readonly [string, string | null]> = [
    ["a missing file", null],
    ["text that is no JSON", "{"],
    ["an array at the top", "[]"],
    ["an object without modules", "{}"],
    ["modules that is no array", `{"modules":{}}`],
    ["a row that is no object", `{"modules":[1]}`],
    ...["name", "layer", "tier", "units", "groups", "allow"].map(
      (key) => [`a row without ${key}`, JSON.stringify({ modules: [without(key)] })] as const,
    ),
    ["an empty name", JSON.stringify({ modules: [{ ...valid, name: "" }] })],
    ["an unknown layer", JSON.stringify({ modules: [{ ...valid, layer: "web" }] })],
    ["a tier of 3", JSON.stringify({ modules: [{ ...valid, tier: 3 }] })],
    ["a tier written as text", JSON.stringify({ modules: [{ ...valid, tier: "1" }] })],
    ["units that is no array", JSON.stringify({ modules: [{ ...valid, units: "core/x" }] })],
    ["an empty unit", JSON.stringify({ modules: [{ ...valid, units: [""] }] })],
    ["a group that is no string", JSON.stringify({ modules: [{ ...valid, groups: [1] }] })],
    ["an allow entry that is null", JSON.stringify({ modules: [{ ...valid, allow: [null] }] })],
  ];

  for (const [name, text] of catalogues) {
    test(`case 18: ${name} is an error for check, update and report`, () => {
      const root = treeOf(GATE_TREE);
      if (text === null) remove(root, "docs/module-catalogue.json");
      else write(root, { "docs/module-catalogue.json": text });
      const checked = check(root);
      expect(checked.code).toBe(1);
      expect(findingsOf(checked, "error")).toHaveLength(1);
      expect(findingsOf(checked, "error")[0]).toStartWith("error - docs/module-catalogue.json: ");
      expect(update(root).code).toBe(1);
      expect(boundariesOf(root)).toEqual({});
      for (const argv of [["--report"], ["--report", "--json"]]) {
        const report = run(root, argv);
        expect(report.code).toBe(1);
        expect(report.stdout).toBe("");
        expect(report.findings).toHaveLength(1);
      }
    });
  }

  test("empty lists are valid", () => {
    expect("catalogue" in parseCatalogue(JSON.stringify({ modules: [valid] }))).toBe(true);
  });
});

function reportJson(root: string): ModuleReport {
  const result = run(root, ["--report", "--json"]);
  expect(result.code).toBe(0);
  return JSON.parse(result.stdout) as ModuleReport;
}

describe("the report of the baseline", () => {
  test("a tree without a baseline reports zeros", () => {
    const figures = reportJson(treeOf(GATE_TREE));
    expect(figures.schema).toBe(2);
    expect(figures.baseline).toEqual({
      recordedRules: 0,
      files: 0,
      entries: { C2: 0, C3: 0, D2: 0, L1: 0, L4: 0, L5: 0, Y2: 0 },
      total: 0,
    });
  });

  test("case 23: the report of the recorded tree counts by hand", () => {
    const root = treeOf(GATE_TREE);
    update(root);
    const figures = reportJson(root);
    expect(figures.schema).toBe(2);
    expect(figures.policy).toEqual({ hostPaths: 0 });
    expect(figures.baseline).toEqual({
      recordedRules: 7,
      files: 4,
      entries: { C2: 3, C3: 2, D2: 2, L1: 2, L4: 2, L5: 2, Y2: 2 },
      total: 15,
    });
    const text = run(root, ["--report"]).stdout;
    expect(text).toContain("policy.hostPaths: 0\n");
    expect(text).toContain("baseline.entries.C2: 3\n");
    expect(text).toContain("baseline.total: 15\n");
  });

  test("removing a breach and its entry lowers the total by one, and a stale entry keeps exit 0", () => {
    const root = treeOf(GATE_TREE);
    update(root);
    const recorded = copyOf(root);
    write(root, { "src/core/x/up.ts": `export const up = 1;\n` });
    expect(reportJson(root).baseline.total).toBe(15);
    update(root);
    expect(reportJson(root).baseline.total).toBe(14);
    expect(reportJson(recorded).policy.hostPaths).toBe(0);
  });

  test("the report counts the host paths of the catalogue", () => {
    expect(reportJson(treeOf(HOST_TREE)).policy).toEqual({ hostPaths: 4 });
  });
});
