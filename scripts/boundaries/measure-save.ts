/**
 * One measurement of a tree for the load rule (D6), and the directory
 * `--measure --save` writes it to: the load listing, the number of files
 * of each load point and of each route of a caller, the import graph
 * between source files, the report, the cycles form and the entries of
 * the cut list. The comparison reads that directory back.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { CATALOGUE_PATH } from "./catalogue.ts";
import { cutFigures, serializeCut } from "./cuts.ts";
import { buildCyclesReport, renderCyclesJson } from "./cycles-form.ts";
import { gateInputs, type GateInputs } from "./gate.ts";
import { reportModules } from "./levels.ts";
import {
  ENTRY_POINTS,
  HookImports,
  loadGraph,
  loadListing,
  type LoadListing,
} from "./load-points.ts";
import { buildReport, renderReportJson } from "./report.ts";
import { DemandCollector, Routes, type LoadNumbers } from "./routes.ts";
import { compareCodeUnits } from "./types.ts";

/** The files of a saved measurement, by role. */
export const SAVED_FILES = {
  loads: "loads.json",
  numbers: "numbers.json",
  graph: "graph.json",
  report: "report.json",
  cycles: "cycles.json",
  cuts: "cuts.jsonl",
} as const;

/** The schema number of the saved load listing and graph. */
export const SAVED_SCHEMA = 1;

/** The inputs of the gate over a tree and its load listing. */
export interface Measurement {
  readonly inputs: GateInputs;
  readonly loads: LoadListing;
  /** The number of files of each load point and of each route, counted when it is asked for. */
  readonly numbers: () => LoadNumbers;
}

/**
 * The measurement of the tree at `root` with `entryPoints` as its entry
 * files, or the error lines that keep it from being faithful.
 */
export function measureTree(
  root: string,
  entryPoints: ReadonlyArray<string> = ENTRY_POINTS,
): { readonly measurement: Measurement } | { readonly errors: ReadonlyArray<string> } {
  const hooks = new HookImports();
  const demands = new DemandCollector();
  const inputs = gateInputs(root, null, (path, sourceFile) => {
    hooks.visit(path, sourceFile);
    demands.visit(path, sourceFile);
  });
  if (inputs.catalogue === null) {
    return { errors: [`error - ${CATALOGUE_PATH}: ${inputs.catalogueError}`] };
  }
  if (inputs.graph.errors.length > 0) {
    return {
      errors: inputs.graph.errors.map(
        (error) => `error ${error.code} ${error.file}: ${error.detail}`,
      ),
    };
  }
  const hookEdges = hooks.edges(root, inputs.graph);
  const loads = loadListing(inputs.graph, hooks.files(), hookEdges, entryPoints);
  const numbers = (): LoadNumbers => {
    const declared = inputs.declared!.modules.map((module) => module.name);
    return new Routes(loadGraph(inputs.graph, hookEdges), demands, declared).numbers(loads);
  };
  return { measurement: { inputs, loads, numbers } };
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Write the measurement of the tree at `root` to `dir`, or give the error lines. */
export function saveMeasurement(
  root: string,
  dir: string,
): { readonly saved: true } | { readonly errors: ReadonlyArray<string> } {
  const measured = measureTree(root);
  if ("errors" in measured) return measured;
  const { inputs, loads, numbers } = measured.measurement;
  const modules = reportModules(inputs);
  if ("error" in modules) {
    return { errors: [`error - ${modules.error.path}: ${modules.error.detail}`] };
  }
  const report = buildReport(inputs.graph, inputs.policy, {
    store: inputs.store,
    modules: modules.figures,
    cuts: cutFigures(inputs.cuts!.proposals, inputs.cuts!.tree),
    callers: inputs.callers,
  });
  const cuts = inputs.cuts!.tree.entries.map(serializeCut);
  mkdirSync(dir, { recursive: true });
  const files: Record<string, string> = {
    [SAVED_FILES.loads]: json({ schema: SAVED_SCHEMA, points: Object.fromEntries(loads) }),
    [SAVED_FILES.numbers]: json(numbers()),
    [SAVED_FILES.graph]: json({
      schema: SAVED_SCHEMA,
      files: inputs.graph.files.map((file) => file.path),
      shims: [...inputs.declared!.shims.keys()].toSorted(compareCodeUnits),
      edges: inputs.graph.edges
        .filter((edge) => !edge.external)
        .map((edge) => ({ from: edge.from, to: edge.to, kinds: edge.kinds })),
    }),
    [SAVED_FILES.report]: renderReportJson(report),
    [SAVED_FILES.cycles]: renderCyclesJson(buildCyclesReport(inputs)),
    [SAVED_FILES.cuts]: cuts.length === 0 ? "" : `${cuts.join("\n")}\n`,
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text, "utf8");
  return { saved: true };
}
