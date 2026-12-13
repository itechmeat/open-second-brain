/**
 * Cycles among the planned modules of the catalogue, and the import
 * edges proposed for cutting.
 *
 * A proposal is decided per edge from the planned order of the
 * catalogue, the kinds of the edge and the cycle its ends lie in, and
 * from nothing else: not from the order in which cycles are found and
 * not from any other cycle.
 */

import { flatRootClaimant, isFlatRootFile, type Catalogue } from "./catalogue.ts";
import {
  EDGE_SET_NAMES,
  EDGE_SETS,
  fileCycles,
  stronglyConnected,
  type EdgeSetName,
} from "./cycles.ts";
import { compareCodeUnits, type ImportEdge, type ModuleGraph } from "./types.ts";
import { unitOf } from "./units.ts";

export type CutLevel = "file" | "module";

/** One import edge proposed for cutting. */
export interface Proposal {
  readonly level: CutLevel;
  readonly set: EdgeSetName;
  readonly from: string;
  readonly to: string;
}

/**
 * The planned module of each source file, by the catalogue: for a file
 * of a unit that is not a flat root, the first module whose name is its
 * unit or whose `units` include it; for a flat-root file, the first
 * module one of whose `groups` matches it. A file with neither has none.
 */
export function plannedModules(
  graph: ModuleGraph,
  catalogue: Catalogue,
): { readonly moduleOf: ReadonlyMap<string, string>; readonly order: ReadonlyMap<string, number> } {
  const order = new Map(catalogue.modules.map((module, index) => [module.name, index] as const));
  const claimant = flatRootClaimant(catalogue);
  const byUnit = new Map<string, string>();
  const moduleOf = new Map<string, string>();
  for (const file of graph.files) {
    if (isFlatRootFile(file.path)) {
      const module = claimant(file.path);
      if (module !== null) moduleOf.set(file.path, module.name);
      continue;
    }
    const unit = unitOf(file.path)!;
    if (!byUnit.has(unit)) {
      const module = catalogue.modules.find(
        (candidate) => candidate.name === unit || candidate.units.includes(unit),
      );
      byUnit.set(unit, module?.name ?? "");
    }
    const name = byUnit.get(unit)!;
    if (name !== "") moduleOf.set(file.path, name);
  }
  return { moduleOf, order };
}

/** The cycles among planned modules over one edge set. */
export function moduleCycles(
  graph: ModuleGraph,
  moduleOf: ReadonlyMap<string, string>,
  set: EdgeSetName,
): string[][] {
  const next = new Map<string, Set<string>>();
  for (const edge of graph.edges) {
    if (!EDGE_SETS[set](edge)) continue;
    const from = moduleOf.get(edge.from);
    const to = moduleOf.get(edge.to);
    if (from === undefined || to === undefined || from === to) continue;
    next.set(from, (next.get(from) ?? new Set()).add(to));
  }
  const nodes = [...new Set(moduleOf.values())].toSorted(compareCodeUnits);
  return stronglyConnected(nodes, (node) => [...(next.get(node) ?? [])]);
}

/** The narrowest edge set an edge between two source files belongs to. */
export function narrowestSet(edge: ImportEdge): EdgeSetName {
  if (EDGE_SETS.value(edge)) return "value";
  return EDGE_SETS.runTime(edge) ? "runTime" : "all";
}

function componentIndex(components: ReadonlyArray<ReadonlyArray<string>>): Map<string, number> {
  const index = new Map<string, number>();
  for (const [position, component] of components.entries()) {
    for (const member of component) index.set(member, position);
  }
  return index;
}

/** Proposals sorted by level, set, importing file and target. */
export function compareProposals(a: Proposal, b: Proposal): number {
  return (
    compareCodeUnits(a.level, b.level) ||
    compareCodeUnits(a.set, b.set) ||
    compareCodeUnits(a.from, b.from) ||
    compareCodeUnits(a.to, b.to)
  );
}

/**
 * Every proposal of a tree. Module level: both ends assigned to
 * different modules of one module cycle over `all`, the importing module
 * first in catalogue order. File level: both ends in one run-time file
 * cycle, and the edge is run-time without a value kind.
 */
export function proposals(
  graph: ModuleGraph,
  moduleOf: ReadonlyMap<string, string>,
  order: ReadonlyMap<string, number>,
): Proposal[] {
  const modules = componentIndex(moduleCycles(graph, moduleOf, "all"));
  const files = componentIndex(fileCycles(graph, "runTime"));
  const found: Proposal[] = [];
  for (const edge of graph.edges) {
    if (!EDGE_SETS.all(edge)) continue;
    const set = narrowestSet(edge);
    const from = moduleOf.get(edge.from);
    const to = moduleOf.get(edge.to);
    if (
      from !== undefined &&
      to !== undefined &&
      from !== to &&
      modules.has(from) &&
      modules.get(from) === modules.get(to) &&
      order.get(from)! < order.get(to)!
    ) {
      found.push({ level: "module", set, from: edge.from, to: edge.to });
    }
    if (
      EDGE_SETS.runTime(edge) &&
      !EDGE_SETS.value(edge) &&
      files.has(edge.from) &&
      files.get(edge.from) === files.get(edge.to)
    ) {
      found.push({ level: "file", set, from: edge.from, to: edge.to });
    }
  }
  return found.toSorted(compareProposals);
}

/** The cycles of the three edge sets, by a function of one set. */
export function perEdgeSet(of: (set: EdgeSetName) => string[][]): Record<EdgeSetName, string[][]> {
  return Object.fromEntries(EDGE_SET_NAMES.map((set) => [set, of(set)])) as Record<
    EdgeSetName,
    string[][]
  >;
}
