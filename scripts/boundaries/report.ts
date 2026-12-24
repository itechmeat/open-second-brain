/**
 * The progress report of the module boundaries program.
 *
 * The report holds numbers only: no time, no absolute path and no value
 * that depends on the platform, so two runs over one tree give the same
 * bytes. Importers outside `src/` enter only the `importers` figures.
 */

import { collectBreaches } from "./breaches.ts";
import type { CallersInputs } from "./caller-lists.ts";
import { reasonFigures, type ReasonFigures } from "./caller-reasons.ts";
import type { CallerFigures } from "./callers.ts";
import {
  EDGE_SET_NAMES,
  EDGE_SETS,
  fileCycles,
  isTypeOnly,
  unitCycles,
  type EdgeSetName,
} from "./cycles.ts";
import { directionFaults } from "./directions.ts";
import type { CutFigures } from "./cuts.ts";
import type { ModuleFigures } from "./declared.ts";
import { ENTRY_RULE_SHAPES } from "./entries.ts";
import { ruleOfLine } from "./recording.ts";
import type { BoundariesStore } from "./store.ts";
import {
  compareCodeUnits,
  type BoundaryPolicy,
  type ModuleGraph,
  type ProcessUse,
  type SourceFileFacts,
} from "./types.ts";
import {
  BRAIN_UNIT,
  CORE_UNIT,
  isCorePath,
  SOURCE_PREFIX,
  sourceUnitLookup,
  unitOf,
} from "./units.ts";

/** The schema number of the JSON report; it rises when a key is added. */
export const REPORT_SCHEMA = 7;

/** The fixed lines that close the text report. */
export const REPORT_NOTES: ReadonlyArray<string> = [
  "note: uses are counted by syntax inside one file; in an aliased file (aliasedFiles) the count is a lower bound",
  "note: importers outside src/ are counted in importers only",
];

/** The external targets that count a file among `nodeFsImporters`. */
const NODE_FS_SPECIFIERS: ReadonlySet<string> = new Set([
  "node:fs",
  "fs",
  "node:fs/promises",
  "fs/promises",
]);

/** The rules whose breach records the report counts, in report order. */
const REPORTED_RULES = ["L1", "L4", "L5", "D2", "Y2", "C2", "C3"] as const;
type ReportedRule = (typeof REPORTED_RULES)[number];

const DIRECTION_SEPARATOR = "->";
const KEY_SEPARATOR = ".";
const LIST_SEPARATOR = ",";
const EMPTY_VALUE = "-";

export interface FileCycleFigures {
  readonly cycles: number;
  readonly files: number;
  readonly sizes: ReadonlyArray<number>;
}

export interface UnitCycleFigures {
  readonly cycles: number;
  readonly units: number;
  readonly sizes: ReadonlyArray<number>;
}

export interface UseFigures {
  readonly uses: number;
  readonly files: number;
  readonly byForm: Readonly<Record<string, number>>;
}

/** What one caller takes, and why its inner edges stay. */
export type CallerReport = CallerFigures & ReasonFigures;

export interface ModuleReport {
  readonly schema: number;
  readonly treeFiles: number;
  readonly sourceFiles: number;
  readonly units: {
    readonly total: number;
    readonly entry: number;
    readonly flatRoot: number;
    readonly declared: number;
  };
  readonly declarations: { readonly total: number; readonly misplaced: number };
  readonly flatRootFiles: Readonly<Record<string, number>>;
  readonly importers: { readonly files: number; readonly edges: number };
  readonly edges: {
    readonly total: number;
    readonly source: number;
    readonly external: number;
    readonly typeOnly: number;
    readonly runTime: number;
    readonly unresolvedDynamic: number;
  };
  readonly fileCycles: Readonly<Record<EdgeSetName, FileCycleFigures>>;
  readonly unitCycles: Readonly<Record<EdgeSetName, UnitCycleFigures>>;
  readonly unitCyclesWithFlatRoots: Readonly<Record<EdgeSetName, UnitCycleFigures>>;
  readonly directionFaults: {
    readonly total: number;
    readonly byDirection: Readonly<Record<string, number>>;
  };
  readonly reachIn: Readonly<Record<string, number>>;
  readonly processState: { readonly core: UseFigures; readonly entry: UseFigures };
  readonly childProcess: { readonly core: UseFigures; readonly entry: UseFigures };
  readonly aliasedFiles: number;
  readonly loadingForms: UseFigures;
  readonly exportStar: { readonly uses: number; readonly files: number };
  readonly nodeFsImporters: number;
  readonly breaches: Readonly<Record<ReportedRule, number>>;
  readonly errors: number;
  readonly policy: { readonly hostPaths: number };
  readonly baseline: BaselineFigures;
  readonly modules: ModuleFigures;
  readonly cuts: CutFigures;
  readonly callers: Readonly<Record<string, CallerReport>>;
  /** For each scope of rule D7, whether the lists of the callers are recorded. */
  readonly recorded: { readonly flatRoots: boolean; readonly units: boolean };
}

/** The progress numbers of the baseline: what the files under `boundaries/` hold. */
export interface BaselineFigures {
  readonly recordedRules: number;
  readonly files: number;
  readonly entries: Readonly<Record<string, number>>;
  readonly total: number;
}

/** What the report reads besides the graph and the policy. */
export interface ReportExtras {
  readonly store: BoundariesStore;
  readonly modules: ModuleFigures;
  readonly cuts: CutFigures;
  readonly callers: CallersInputs | null;
}

/** The `modules` key of a tree without a declaration or a shim. */
export const NO_MODULES: ModuleFigures = Object.freeze({
  declared: 0,
  exceptions: 0,
  shims: 0,
  levels: Object.freeze({}),
  graduated: 0,
  invalid: 0,
});

/** The `cuts` key of a tree without a cut list or a proposal. */
export const NO_CUTS: CutFigures = Object.freeze({ listed: 0, module: 0, file: 0, unlisted: 0 });

/**
 * Count the lines of a store it can read: the `rule` lines, the
 * baseline files, and the entries per rule in rule id order, zero
 * included. Nothing is judged.
 */
export function baselineFigures(store: BoundariesStore): BaselineFigures {
  const entries = new Map<string, number>(
    [...ENTRY_RULE_SHAPES.keys()].toSorted(compareCodeUnits).map((rule) => [rule, 0]),
  );
  for (const file of store.baselineFiles) {
    for (const entry of file.entries) increment(entries, entry.rule);
  }
  return {
    recordedRules: store.recorded.lines.filter((line) => ruleOfLine(line) !== null).length,
    files: store.baselineFiles.length,
    entries: Object.fromEntries(entries),
    total: sum(entries.values()),
  };
}

function sum(values: Iterable<number>): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

function sortedRecord(counts: ReadonlyMap<string, number>): Record<string, number> {
  return Object.fromEntries([...counts].toSorted(([a], [b]) => compareCodeUnits(a, b)));
}

function increment(counts: Map<string, number>, key: string, by = 1): void {
  counts.set(key, (counts.get(key) ?? 0) + by);
}

function perSet<T>(figure: (set: EdgeSetName) => T): Record<EdgeSetName, T> {
  return Object.fromEntries(EDGE_SET_NAMES.map((set) => [set, figure(set)])) as Record<
    EdgeSetName,
    T
  >;
}

function sizesOf(components: ReadonlyArray<ReadonlyArray<string>>): number[] {
  return components.map((component) => component.length);
}

function fileCycleFigures(graph: ModuleGraph, set: EdgeSetName): FileCycleFigures {
  const sizes = sizesOf(fileCycles(graph, set));
  return { cycles: sizes.length, files: sum(sizes), sizes };
}

function unitCycleFigures(
  graph: ModuleGraph,
  set: EdgeSetName,
  includeFlatRoots: boolean,
): UnitCycleFigures {
  const sizes = sizesOf(unitCycles(graph, set, { includeFlatRoots }));
  return { cycles: sizes.length, units: sum(sizes), sizes };
}

/** The use figures of one group of files, over the counts `countsOf` gives each file. */
function useFigures(
  files: ReadonlyArray<SourceFileFacts>,
  countsOf: (facts: SourceFileFacts) => ReadonlyArray<readonly [string, number]>,
): UseFigures {
  const byForm = new Map<string, number>();
  let withUse = 0;
  for (const facts of files) {
    const counts = countsOf(facts).filter(([, count]) => count > 0);
    if (counts.length > 0) withUse += 1;
    for (const [form, count] of counts) increment(byForm, form, count);
  }
  return { uses: sum(byForm.values()), files: withUse, byForm: sortedRecord(byForm) };
}

function ruleUses(rule: ProcessUse["rule"]) {
  return (facts: SourceFileFacts): ReadonlyArray<readonly [string, number]> =>
    facts.uses.filter((use) => use.rule === rule).map((use) => [use.form, use.count] as const);
}

function loadingCounts(facts: SourceFileFacts): ReadonlyArray<readonly [string, number]> {
  return Object.entries(facts.loadingForms);
}

/** The top directory of a path under `src/`. */
function topDirectory(path: string): string {
  return path.slice(SOURCE_PREFIX.length).split("/")[0]!;
}

/** The figures of every caller with the reasons of its inner edges. */
function callerReports({ analysis, tree }: CallersInputs): Record<string, CallerReport> {
  return Object.fromEntries(
    Object.entries(analysis.figures).map(([name, figures]) => [
      name,
      { ...figures, ...reasonFigures(name, tree.reasons, analysis.innerEdges) },
    ]),
  );
}

/** Build the report of `graph` under `policy`. */
export function buildReport(
  graph: ModuleGraph,
  policy: BoundaryPolicy,
  extras: ReportExtras,
): ModuleReport {
  const sourceEdges = graph.edges.filter(EDGE_SETS.all);
  const typeOnly = sourceEdges.filter(isTypeOnly).length;
  const coreFiles = graph.files.filter((facts) => isCorePath(facts.path));
  const entryFiles = graph.files.filter((facts) => !isCorePath(facts.path));

  const flatRootFiles = new Map<string, number>([
    [CORE_UNIT, 0],
    [BRAIN_UNIT, 0],
  ]);
  for (const path of graph.treeFiles) {
    const unit = unitOf(path);
    if (unit !== null && flatRootFiles.has(unit)) increment(flatRootFiles, unit);
  }

  const faults = directionFaults(graph, policy);
  const byDirection = new Map<string, number>();
  for (const edge of faults) {
    increment(
      byDirection,
      `${topDirectory(edge.from)}${DIRECTION_SEPARATOR}${topDirectory(edge.to)}`,
    );
  }

  const unitOfSource = sourceUnitLookup(graph);
  const reach = new Map<string, Set<string>>(
    graph.units.filter((unit) => unit.kind === "entry").map((unit) => [unit.name, new Set()]),
  );
  for (const edge of sourceEdges) {
    // Only entry units have a reach; an edge from a unit under src/core adds to none.
    if (isCorePath(edge.to)) reach.get(unitOfSource(edge.from))?.add(edge.to);
  }

  const breachCounts = new Map<string, number>(REPORTED_RULES.map((rule) => [rule, 0]));
  for (const breach of collectBreaches(graph, policy)) increment(breachCounts, breach.rule);

  const nodeFsImporters = new Set(
    graph.edges
      .filter((edge) => edge.external && NODE_FS_SPECIFIERS.has(edge.to))
      .map((edge) => edge.from),
  );

  return {
    schema: REPORT_SCHEMA,
    treeFiles: graph.treeFiles.length,
    sourceFiles: graph.files.length,
    units: {
      total: graph.units.length,
      entry: graph.units.filter((unit) => unit.kind === "entry").length,
      flatRoot: graph.units.filter((unit) => unit.kind === "flat-root").length,
      declared: graph.units.filter((unit) => unit.declared).length,
    },
    declarations: {
      total: graph.declarations.length,
      misplaced: graph.declarations.filter((declaration) => !declaration.placed).length,
    },
    flatRootFiles: Object.fromEntries(flatRootFiles),
    importers: { files: graph.importers.length, edges: graph.importerEdges.length },
    edges: {
      total: graph.edges.length,
      source: sourceEdges.length,
      external: graph.edges.length - sourceEdges.length,
      typeOnly,
      runTime: sourceEdges.length - typeOnly,
      unresolvedDynamic: sum(graph.files.map((facts) => facts.unresolvedDynamic)),
    },
    fileCycles: perSet((set) => fileCycleFigures(graph, set)),
    unitCycles: perSet((set) => unitCycleFigures(graph, set, false)),
    unitCyclesWithFlatRoots: perSet((set) => unitCycleFigures(graph, set, true)),
    directionFaults: { total: faults.length, byDirection: sortedRecord(byDirection) },
    reachIn: Object.fromEntries([...reach].map(([unit, targets]) => [unit, targets.size])),
    processState: {
      core: useFigures(coreFiles, ruleUses("C2")),
      entry: useFigures(entryFiles, ruleUses("C2")),
    },
    childProcess: {
      core: useFigures(coreFiles, ruleUses("C3")),
      entry: useFigures(entryFiles, ruleUses("C3")),
    },
    aliasedFiles: graph.files.filter((facts) => facts.aliased).length,
    loadingForms: useFigures(graph.files, loadingCounts),
    exportStar: {
      uses: sum(graph.files.map((facts) => facts.exportStars)),
      files: graph.files.filter((facts) => facts.exportStars > 0).length,
    },
    nodeFsImporters: nodeFsImporters.size,
    breaches: Object.fromEntries(breachCounts) as Record<ReportedRule, number>,
    errors: graph.errors.length,
    policy: { hostPaths: policy.hostPaths.length },
    baseline: baselineFigures(extras.store),
    modules: extras.modules,
    cuts: extras.cuts,
    callers: extras.callers === null ? {} : callerReports(extras.callers),
    // No rule judges the units yet, so no list of theirs can be recorded.
    recorded: { flatRoots: extras.callers?.tree.recorded ?? false, units: false },
  };
}

/** The JSON form: two-space indentation and a final line feed. */
export function renderReportJson(report: ModuleReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

function textLines(prefix: string, value: unknown, into: string[]): void {
  if (Array.isArray(value)) {
    into.push(`${prefix}: ${value.length === 0 ? EMPTY_VALUE : value.join(LIST_SEPARATOR)}`);
    return;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length === 0) into.push(`${prefix}: ${EMPTY_VALUE}`);
    for (const [key, inner] of entries) textLines(`${prefix}${KEY_SEPARATOR}${key}`, inner, into);
    return;
  }
  into.push(`${prefix}: ${String(value)}`);
}

/** The figures of one caller on one line: `<key> <value>` parts, a record as its sum. */
function callerLine(name: string, figures: CallerReport): string {
  const total = (record: Readonly<Record<string, number>>): number => sum(Object.values(record));
  const parts: ReadonlyArray<readonly [string, number]> = [
    ["doorEdges", figures.doorEdges],
    ["innerEdges", total(figures.innerByModule)],
    ["shimEdges", total(figures.shimByModule)],
    ["listedTargets.flatRoots", figures.listedTargets.flatRoots],
    ["listedTargets.units", figures.listedTargets.units],
    ["listedEdges.flatRoots", figures.listedEdges.flatRoots],
    ["listedEdges.units", figures.listedEdges.units],
    ["withoutOwner", figures.withoutOwner],
    ["unresolvedLoads", total(figures.unresolvedLoads)],
    ["entryEdges", figures.entryEdges],
    ...Object.entries(figures.innerByReason).map(
      ([reason, count]) => [`inner.${reason}`, count] as const,
    ),
    ["innerWithoutReason", figures.innerWithoutReason],
  ];
  return `callers.${name}: ${parts.map(([key, value]) => `${key} ${value}`).join(", ")}`;
}

/**
 * The text form: one `<dotted key>: <value>` line per leaf and one line
 * per caller, then the notes.
 */
export function renderReportText(report: ModuleReport): string {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(report)) {
    if (key !== "callers") textLines(key, value, lines);
    else
      for (const [name, figures] of Object.entries(report.callers))
        lines.push(callerLine(name, figures));
  }
  return `${[...lines, ...REPORT_NOTES].join("\n")}\n`;
}
