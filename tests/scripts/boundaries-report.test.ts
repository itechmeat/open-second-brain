import { beforeAll, describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

import { cutFigures } from "../../scripts/boundaries/cuts.ts";
import { gateInputs } from "../../scripts/boundaries/gate.ts";
import { buildGraph } from "../../scripts/boundaries/graph.ts";
import { reportModules } from "../../scripts/boundaries/levels.ts";
import {
  buildReport,
  NO_CUTS,
  NO_MODULES,
  renderReportJson,
  renderReportText,
  type ModuleReport,
} from "../../scripts/boundaries/report.ts";
import { parseStore } from "../../scripts/boundaries/store.ts";
import { EMPTY_POLICY, type ModuleGraph } from "../../scripts/boundaries/types.ts";
import { runModuleBoundaries } from "../../scripts/module-boundaries.ts";
import { BOUNDARIES_TEMP_PREFIX, writeBoundariesTree } from "../helpers/boundaries-tree.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

function treeOf(files: Record<string, string>): string {
  const root = mkTemp(BOUNDARIES_TEMP_PREFIX);
  writeBoundariesTree(root, files);
  return root;
}

/** The smallest valid catalogue: no planned module, so no host path. */
const EMPTY_CATALOGUE = { "docs/module-catalogue.json": `{"modules":[]}` };

/** The report of a tree under the policy of its catalogue, as the report form builds it. */
function reportOf(root: string): ModuleReport {
  const inputs = gateInputs(root, null);
  if (inputs.declared === null) throw new Error(inputs.catalogueError ?? "no catalogue");
  const modules = reportModules(inputs);
  if ("error" in modules) throw new Error(modules.error.detail);
  return buildReport(inputs.graph, inputs.policy, {
    store: inputs.store,
    modules: modules.figures,
    cuts: cutFigures(inputs.cuts!.proposals, inputs.cuts!.tree),
    callers: inputs.callers,
  });
}

const TREE_1 = {
  ...EMPTY_CATALOGUE,
  "src/core/a.ts": `export const a = [process.env.A, process.env.B];`,
  "src/core/fs/b.ts": `export * from "./c.ts";\nrequire("x");`,
  "src/core/fs/c.ts": `export const c = 1;`,
  "src/cli/d.ts": `import { e } from "../mcp/e.ts";\nprocess.exit(1);`,
  "src/mcp/e.ts": `export const e = 1;`,
};

const TREE_2 = {
  ...EMPTY_CATALOGUE,
  "src/cli/main.ts": `import { a } from "../core/fs/a.ts"; import type { A } from "../core/fs/a.ts"; import { b } from "../core/fs/b.ts"; import { x } from "../core/x.ts"; export async function load(name: string) { return import(name); }`,
  "src/mcp/tool.ts": `import { a } from "../core/fs/a.ts"; import { readFileSync } from "node:fs"; export const tool = [a, readFileSync];`,
  "src/core/fs/a.ts": `import { t } from "../text/t.ts"; export const a = t; export type A = number;`,
  "src/core/fs/b.ts": `import { spawn } from "node:child_process"; import { t } from "../text/t.ts"; export const b = [spawn, t];`,
  "src/core/fs/module.json": `{}`,
  "src/core/text/t.ts": `import type { A } from "../fs/a.ts"; export const t = 1; export async function later(): Promise<A> { await import("../fs/b.ts"); return 1; }`,
  "src/core/x.ts": `import { y } from "./brain/y.ts"; export const x = y;`,
  "src/core/brain/y.ts": `import { x } from "../x.ts"; export const y = x;`,
  "tests/a.test.ts": `import { a } from "../src/core/fs/a.ts"; import { t } from "../src/core/text/t.ts"; import { expect } from "bun:test";`,
};

const REPORT_1: ModuleReport = {
  schema: 7,
  treeFiles: 5,
  sourceFiles: 5,
  units: { total: 4, entry: 2, flatRoot: 1, declared: 0 },
  declarations: { total: 0, misplaced: 0 },
  flatRootFiles: { core: 1, "core/brain": 0 },
  importers: { files: 0, edges: 0 },
  edges: { total: 2, source: 2, external: 0, typeOnly: 0, runTime: 2, unresolvedDynamic: 0 },
  fileCycles: {
    all: { cycles: 0, files: 0, sizes: [] },
    runTime: { cycles: 0, files: 0, sizes: [] },
    value: { cycles: 0, files: 0, sizes: [] },
  },
  unitCycles: {
    all: { cycles: 0, units: 0, sizes: [] },
    runTime: { cycles: 0, units: 0, sizes: [] },
    value: { cycles: 0, units: 0, sizes: [] },
  },
  unitCyclesWithFlatRoots: {
    all: { cycles: 0, units: 0, sizes: [] },
    runTime: { cycles: 0, units: 0, sizes: [] },
    value: { cycles: 0, units: 0, sizes: [] },
  },
  directionFaults: { total: 1, byDirection: { "cli->mcp": 1 } },
  reachIn: { cli: 0, mcp: 0 },
  processState: {
    core: { uses: 2, files: 1, byForm: { "process.env": 2 } },
    entry: { uses: 1, files: 1, byForm: { "process.exit": 1 } },
  },
  childProcess: {
    core: { uses: 0, files: 0, byForm: {} },
    entry: { uses: 0, files: 0, byForm: {} },
  },
  aliasedFiles: 0,
  loadingForms: { uses: 1, files: 1, byForm: { require: 1 } },
  exportStar: { uses: 1, files: 1 },
  nodeFsImporters: 0,
  breaches: { L1: 1, L4: 1, L5: 0, D2: 1, Y2: 1, C2: 1, C3: 0 },
  errors: 0,
  policy: { hostPaths: 0 },
  baseline: {
    recordedRules: 0,
    files: 0,
    entries: { C2: 0, C3: 0, D1: 0, D2: 0, L1: 0, L4: 0, L5: 0, R4: 0, Y2: 0 },
    total: 0,
  },
  modules: { declared: 0, exceptions: 0, shims: 0, levels: {}, graduated: 0, invalid: 0 },
  cuts: { listed: 0, module: 0, file: 0, unlisted: 0 },
  callers: {
    cli: {
      doorEdges: 0,
      innerByModule: {},
      shimByModule: {},
      listedTargets: { flatRoots: 0, units: 0 },
      listedEdges: { flatRoots: 0, units: 0 },
      listedByOwner: {},
      withoutOwner: 0,
      unresolvedLoads: {},
      entryEdges: 1,
      innerByReason: {},
      innerWithoutReason: 0,
    },
    mcp: {
      doorEdges: 0,
      innerByModule: {},
      shimByModule: {},
      listedTargets: { flatRoots: 0, units: 0 },
      listedEdges: { flatRoots: 0, units: 0 },
      listedByOwner: {},
      withoutOwner: 0,
      unresolvedLoads: {},
      entryEdges: 0,
      innerByReason: {},
      innerWithoutReason: 0,
    },
  },
  recorded: { flatRoots: false, units: false },
};

const TEXT_1 = `schema: 7
treeFiles: 5
sourceFiles: 5
units.total: 4
units.entry: 2
units.flatRoot: 1
units.declared: 0
declarations.total: 0
declarations.misplaced: 0
flatRootFiles.core: 1
flatRootFiles.core/brain: 0
importers.files: 0
importers.edges: 0
edges.total: 2
edges.source: 2
edges.external: 0
edges.typeOnly: 0
edges.runTime: 2
edges.unresolvedDynamic: 0
fileCycles.all.cycles: 0
fileCycles.all.files: 0
fileCycles.all.sizes: -
fileCycles.runTime.cycles: 0
fileCycles.runTime.files: 0
fileCycles.runTime.sizes: -
fileCycles.value.cycles: 0
fileCycles.value.files: 0
fileCycles.value.sizes: -
unitCycles.all.cycles: 0
unitCycles.all.units: 0
unitCycles.all.sizes: -
unitCycles.runTime.cycles: 0
unitCycles.runTime.units: 0
unitCycles.runTime.sizes: -
unitCycles.value.cycles: 0
unitCycles.value.units: 0
unitCycles.value.sizes: -
unitCyclesWithFlatRoots.all.cycles: 0
unitCyclesWithFlatRoots.all.units: 0
unitCyclesWithFlatRoots.all.sizes: -
unitCyclesWithFlatRoots.runTime.cycles: 0
unitCyclesWithFlatRoots.runTime.units: 0
unitCyclesWithFlatRoots.runTime.sizes: -
unitCyclesWithFlatRoots.value.cycles: 0
unitCyclesWithFlatRoots.value.units: 0
unitCyclesWithFlatRoots.value.sizes: -
directionFaults.total: 1
directionFaults.byDirection.cli->mcp: 1
reachIn.cli: 0
reachIn.mcp: 0
processState.core.uses: 2
processState.core.files: 1
processState.core.byForm.process.env: 2
processState.entry.uses: 1
processState.entry.files: 1
processState.entry.byForm.process.exit: 1
childProcess.core.uses: 0
childProcess.core.files: 0
childProcess.core.byForm: -
childProcess.entry.uses: 0
childProcess.entry.files: 0
childProcess.entry.byForm: -
aliasedFiles: 0
loadingForms.uses: 1
loadingForms.files: 1
loadingForms.byForm.require: 1
exportStar.uses: 1
exportStar.files: 1
nodeFsImporters: 0
breaches.L1: 1
breaches.L4: 1
breaches.L5: 0
breaches.D2: 1
breaches.Y2: 1
breaches.C2: 1
breaches.C3: 0
errors: 0
policy.hostPaths: 0
baseline.recordedRules: 0
baseline.files: 0
baseline.entries.C2: 0
baseline.entries.C3: 0
baseline.entries.D1: 0
baseline.entries.D2: 0
baseline.entries.L1: 0
baseline.entries.L4: 0
baseline.entries.L5: 0
baseline.entries.R4: 0
baseline.entries.Y2: 0
baseline.total: 0
modules.declared: 0
modules.exceptions: 0
modules.shims: 0
modules.levels: -
modules.graduated: 0
modules.invalid: 0
cuts.listed: 0
cuts.module: 0
cuts.file: 0
cuts.unlisted: 0
callers.cli: doorEdges 0, innerEdges 0, shimEdges 0, listedTargets.flatRoots 0, listedTargets.units 0, listedEdges.flatRoots 0, listedEdges.units 0, withoutOwner 0, unresolvedLoads 0, entryEdges 1, innerWithoutReason 0
callers.mcp: doorEdges 0, innerEdges 0, shimEdges 0, listedTargets.flatRoots 0, listedTargets.units 0, listedEdges.flatRoots 0, listedEdges.units 0, withoutOwner 0, unresolvedLoads 0, entryEdges 0, innerWithoutReason 0
recorded.flatRoots: false
recorded.units: false
note: uses are counted by syntax inside one file; in an aliased file (aliasedFiles) the count is a lower bound
note: importers outside src/ are counted in importers only
`;

const REPORT_2: ModuleReport = {
  schema: 7,
  treeFiles: 8,
  sourceFiles: 7,
  units: { total: 6, entry: 2, flatRoot: 2, declared: 1 },
  declarations: { total: 1, misplaced: 0 },
  flatRootFiles: { core: 1, "core/brain": 1 },
  importers: { files: 1, edges: 2 },
  edges: { total: 12, source: 10, external: 2, typeOnly: 1, runTime: 9, unresolvedDynamic: 1 },
  fileCycles: {
    all: { cycles: 2, files: 5, sizes: [3, 2] },
    runTime: { cycles: 2, files: 4, sizes: [2, 2] },
    value: { cycles: 1, files: 2, sizes: [2] },
  },
  unitCycles: {
    all: { cycles: 1, units: 2, sizes: [2] },
    runTime: { cycles: 1, units: 2, sizes: [2] },
    value: { cycles: 0, units: 0, sizes: [] },
  },
  unitCyclesWithFlatRoots: {
    all: { cycles: 2, units: 4, sizes: [2, 2] },
    runTime: { cycles: 2, units: 4, sizes: [2, 2] },
    value: { cycles: 1, units: 2, sizes: [2] },
  },
  directionFaults: { total: 0, byDirection: {} },
  reachIn: { cli: 3, mcp: 1 },
  processState: {
    core: { uses: 0, files: 0, byForm: {} },
    entry: { uses: 0, files: 0, byForm: {} },
  },
  childProcess: {
    core: { uses: 1, files: 1, byForm: { "import:child_process": 1 } },
    entry: { uses: 0, files: 0, byForm: {} },
  },
  aliasedFiles: 0,
  loadingForms: { uses: 0, files: 0, byForm: {} },
  exportStar: { uses: 0, files: 0 },
  nodeFsImporters: 1,
  breaches: { L1: 0, L4: 2, L5: 0, D2: 0, Y2: 0, C2: 0, C3: 1 },
  errors: 0,
  policy: { hostPaths: 0 },
  baseline: {
    recordedRules: 0,
    files: 0,
    entries: { C2: 0, C3: 0, D1: 0, D2: 0, L1: 0, L4: 0, L5: 0, R4: 0, Y2: 0 },
    total: 0,
  },
  modules: {
    declared: 1,
    exceptions: 0,
    shims: 0,
    levels: { "core/fs": { level: "invalid", unmet: {} } },
    graduated: 0,
    invalid: 1,
  },
  cuts: { listed: 0, module: 0, file: 0, unlisted: 1 },
  callers: {
    cli: {
      doorEdges: 0,
      innerByModule: { "core/fs": 2 },
      shimByModule: {},
      listedTargets: { flatRoots: 1, units: 0 },
      listedEdges: { flatRoots: 1, units: 0 },
      listedByOwner: {},
      withoutOwner: 1,
      unresolvedLoads: { "import()": 1 },
      entryEdges: 0,
      innerByReason: {},
      innerWithoutReason: 2,
    },
    mcp: {
      doorEdges: 0,
      innerByModule: { "core/fs": 1 },
      shimByModule: {},
      listedTargets: { flatRoots: 0, units: 0 },
      listedEdges: { flatRoots: 0, units: 0 },
      listedByOwner: {},
      withoutOwner: 0,
      unresolvedLoads: {},
      entryEdges: 0,
      innerByReason: {},
      innerWithoutReason: 1,
    },
  },
  recorded: { flatRoots: false, units: false },
};

const TEXT_2 = `schema: 7
treeFiles: 8
sourceFiles: 7
units.total: 6
units.entry: 2
units.flatRoot: 2
units.declared: 1
declarations.total: 1
declarations.misplaced: 0
flatRootFiles.core: 1
flatRootFiles.core/brain: 1
importers.files: 1
importers.edges: 2
edges.total: 12
edges.source: 10
edges.external: 2
edges.typeOnly: 1
edges.runTime: 9
edges.unresolvedDynamic: 1
fileCycles.all.cycles: 2
fileCycles.all.files: 5
fileCycles.all.sizes: 3,2
fileCycles.runTime.cycles: 2
fileCycles.runTime.files: 4
fileCycles.runTime.sizes: 2,2
fileCycles.value.cycles: 1
fileCycles.value.files: 2
fileCycles.value.sizes: 2
unitCycles.all.cycles: 1
unitCycles.all.units: 2
unitCycles.all.sizes: 2
unitCycles.runTime.cycles: 1
unitCycles.runTime.units: 2
unitCycles.runTime.sizes: 2
unitCycles.value.cycles: 0
unitCycles.value.units: 0
unitCycles.value.sizes: -
unitCyclesWithFlatRoots.all.cycles: 2
unitCyclesWithFlatRoots.all.units: 4
unitCyclesWithFlatRoots.all.sizes: 2,2
unitCyclesWithFlatRoots.runTime.cycles: 2
unitCyclesWithFlatRoots.runTime.units: 4
unitCyclesWithFlatRoots.runTime.sizes: 2,2
unitCyclesWithFlatRoots.value.cycles: 1
unitCyclesWithFlatRoots.value.units: 2
unitCyclesWithFlatRoots.value.sizes: 2
directionFaults.total: 0
directionFaults.byDirection: -
reachIn.cli: 3
reachIn.mcp: 1
processState.core.uses: 0
processState.core.files: 0
processState.core.byForm: -
processState.entry.uses: 0
processState.entry.files: 0
processState.entry.byForm: -
childProcess.core.uses: 1
childProcess.core.files: 1
childProcess.core.byForm.import:child_process: 1
childProcess.entry.uses: 0
childProcess.entry.files: 0
childProcess.entry.byForm: -
aliasedFiles: 0
loadingForms.uses: 0
loadingForms.files: 0
loadingForms.byForm: -
exportStar.uses: 0
exportStar.files: 0
nodeFsImporters: 1
breaches.L1: 0
breaches.L4: 2
breaches.L5: 0
breaches.D2: 0
breaches.Y2: 0
breaches.C2: 0
breaches.C3: 1
errors: 0
policy.hostPaths: 0
baseline.recordedRules: 0
baseline.files: 0
baseline.entries.C2: 0
baseline.entries.C3: 0
baseline.entries.D1: 0
baseline.entries.D2: 0
baseline.entries.L1: 0
baseline.entries.L4: 0
baseline.entries.L5: 0
baseline.entries.R4: 0
baseline.entries.Y2: 0
baseline.total: 0
modules.declared: 1
modules.exceptions: 0
modules.shims: 0
modules.levels.core/fs.level: invalid
modules.levels.core/fs.unmet: -
modules.graduated: 0
modules.invalid: 1
cuts.listed: 0
cuts.module: 0
cuts.file: 0
cuts.unlisted: 1
callers.cli: doorEdges 0, innerEdges 2, shimEdges 0, listedTargets.flatRoots 1, listedTargets.units 0, listedEdges.flatRoots 1, listedEdges.units 0, withoutOwner 1, unresolvedLoads 1, entryEdges 0, innerWithoutReason 2
callers.mcp: doorEdges 0, innerEdges 1, shimEdges 0, listedTargets.flatRoots 0, listedTargets.units 0, listedEdges.flatRoots 0, listedEdges.units 0, withoutOwner 0, unresolvedLoads 0, entryEdges 0, innerWithoutReason 1
recorded.flatRoots: false
recorded.units: false
note: uses are counted by syntax inside one file; in an aliased file (aliasedFiles) the count is a lower bound
note: importers outside src/ are counted in importers only
`;

describe("literal reports", () => {
  for (const [name, files, json, text] of [
    ["tree 1", TREE_1, REPORT_1, TEXT_1],
    ["tree 2", TREE_2, REPORT_2, TEXT_2],
  ] as const) {
    test(`${name}: the JSON report is complete`, () => {
      const report = reportOf(treeOf(files));
      expect(JSON.parse(renderReportJson(report))).toEqual(json);
      expect(Object.keys(report)).toEqual(Object.keys(json));
    });

    test(`${name}: the text report is complete`, () => {
      expect(renderReportText(reportOf(treeOf(files)))).toBe(text);
    });
  }

  test("two runs over one tree give identical JSON", () => {
    const root = treeOf(TREE_2);
    const first = renderReportJson(reportOf(root));
    const second = renderReportJson(reportOf(root));
    expect(second).toBe(first);
  });
});

interface Captured {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

function run(root: string, argv: ReadonlyArray<string>): Captured {
  let stdout = "";
  let stderr = "";
  const code = runModuleBoundaries({
    root,
    argv,
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
  });
  return { code, stdout, stderr };
}

const ELAPSED_LINE = /^elapsed: \d+ ms$/;

describe("the entry", () => {
  test("--report --json prints the JSON report only and returns 0, in either order", () => {
    const root = treeOf(TREE_2);
    const result = run(root, ["--report", "--json"]);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual(REPORT_2);
    expect(run(root, ["--json", "--report"])).toEqual(result);
  });

  test("--report prints the text report and one elapsed line", () => {
    const result = run(treeOf(TREE_2), ["--report"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(TEXT_2);
    const lines = result.stderr.split("\n");
    expect(lines.at(-1)).toBe("");
    expect(lines.slice(0, -1)).toHaveLength(1);
    expect(lines[0]).toMatch(ELAPSED_LINE);
  });

  test("an extraction error returns 1, still prints the report and names the error", () => {
    const root = treeOf({ ...EMPTY_CATALOGUE, "src/cli/a.ts": `import "./missing.ts";` });
    const text = run(root, ["--report"]);
    expect(text.code).toBe(1);
    expect(text.stdout).toContain("errors: 1\n");
    const lines = text.stderr.split("\n").filter((line) => line !== "");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("error unresolved src/cli/a.ts: ./missing.ts");
    expect(lines[1]).toMatch(ELAPSED_LINE);

    const json = run(root, ["--report", "--json"]);
    expect(json.code).toBe(1);
    expect(json.stderr).toBe("error unresolved src/cli/a.ts: ./missing.ts\n");
    const errorLines = json.stderr.split("\n").filter((line) => line.startsWith("error "));
    expect(errorLines).toHaveLength((JSON.parse(json.stdout) as ModuleReport).errors);
  });

  for (const argv of [[], ["--json"], ["--report", "--report"], ["--frobnicate"]]) {
    test(`arguments ${JSON.stringify(argv)} print the usage line and return 2`, () => {
      const result = run(treeOf(TREE_1), argv);
      expect(result.code).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.stderr.split("\n").filter((line) => line !== "")).toHaveLength(1);
    });
  }
});

describe("the real repository", () => {
  const repositoryRoot = resolve(import.meta.dir, "..", "..");
  let graph: ModuleGraph;
  let report: ModuleReport;

  beforeAll(() => {
    graph = buildGraph(repositoryRoot, { importerRoots: ["hooks"] });
    report = buildReport(graph, EMPTY_POLICY, {
      store: parseStore(new Map()),
      modules: NO_MODULES,
      cuts: NO_CUTS,
      callers: null,
    });
  }, 30000);

  function independentWalk(): string[] {
    const sourceRoot = join(repositoryRoot, "src");
    return readdirSync(sourceRoot, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) =>
        relative(repositoryRoot, join(entry.parentPath, entry.name)).split(sep).join("/"),
      )
      .toSorted();
  }

  test("no path of the graph holds a backslash", () => {
    const paths = [
      ...graph.treeFiles,
      ...graph.files.map((facts) => facts.path),
      ...graph.units.map((unit) => unit.name),
      ...graph.declarations.map((declaration) => declaration.path),
      ...graph.edges.flatMap((edge) => (edge.external ? [edge.from] : [edge.from, edge.to])),
      ...graph.importers,
      ...graph.importerEdges.flatMap((edge) => [edge.from, edge.to]),
      ...graph.errors.map((error) => error.file),
    ];
    expect(paths.filter((path) => path.includes("\\"))).toEqual([]);
  });

  test("the inventory equals an independent walk of src/", () => {
    expect([...graph.treeFiles]).toEqual(independentWalk());
  });

  test("every .ts file of the walk is parsed or reported without a unit", () => {
    const noUnitSources = graph.errors.filter(
      (error) => error.code === "no-unit" && error.file.endsWith(".ts"),
    ).length;
    const walkSources = independentWalk().filter((path) => path.endsWith(".ts")).length;
    expect(report.sourceFiles + noUnitSources).toBe(walkSources);
  });

  test("every error is counted and carries a known code and a detail", () => {
    expect(report.errors).toBe(graph.errors.length);
    for (const error of graph.errors) {
      expect(["unresolved", "outside-repository", "no-unit"]).toContain(error.code);
      expect(error.detail).not.toBe("");
    }
  });

  test("the edge figures add up", () => {
    expect(report.edges.typeOnly + report.edges.runTime).toBe(report.edges.source);
    expect(report.edges.source + report.edges.external).toBe(report.edges.total);
  });

  test("the unit figures agree with the flat roots", () => {
    const filled = Object.values(report.flatRootFiles).filter((count) => count > 0).length;
    expect(report.units.flatRoot).toBe(filled);
    expect(Number.isInteger(report.units.declared)).toBe(true);
    expect(report.units.declared).toBeGreaterThanOrEqual(0);
    expect(report.units.declared).toBeLessThanOrEqual(report.units.total - report.units.flatRoot);
  });

  test("every cycle entry is consistent with its sizes", () => {
    const entries = [
      ...Object.values(report.fileCycles).map((entry) => ({ ...entry, members: entry.files })),
      ...Object.values(report.unitCycles).map((entry) => ({ ...entry, members: entry.units })),
      ...Object.values(report.unitCyclesWithFlatRoots).map((entry) => ({
        ...entry,
        members: entry.units,
      })),
    ];
    expect(entries).toHaveLength(9);
    for (const entry of entries) {
      expect(entry.members).toBe(entry.sizes.reduce((sum, size) => sum + size, 0));
      expect(entry.cycles).toBe(entry.sizes.length);
      expect(entry.sizes.filter((size) => size < 2)).toEqual([]);
    }
  });

  test("the L4 records equal the files of the flat roots", () => {
    const flatRootFiles = Object.values(report.flatRootFiles).reduce((sum, n) => sum + n, 0);
    expect(report.breaches.L4).toBe(flatRootFiles);
  });

  test("every importer edge runs from hooks/ to a parsed source file", () => {
    const sources = new Set(graph.files.map((facts) => facts.path));
    for (const edge of graph.importerEdges) {
      expect(edge.from.startsWith("hooks/")).toBe(true);
      expect(sources.has(edge.to)).toBe(true);
    }
  });
});
