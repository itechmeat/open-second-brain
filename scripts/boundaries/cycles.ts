/**
 * Cycles as maximal strongly connected components, among files and
 * among units, over the three edge sets.
 *
 * A cycle has at least two members: an edge from a vertex to itself
 * makes none. Components are sorted inside by code unit order, and the
 * list by descending size and then by first member.
 */

import { compareCodeUnits, type ImportEdge, type ModuleGraph } from "./types.ts";
import { FLAT_ROOTS, sourceUnitLookup } from "./units.ts";

export type EdgeSetName = "all" | "runTime" | "value";

/** The names of the three edge sets, in report order. */
export const EDGE_SET_NAMES: ReadonlyArray<EdgeSetName> = ["all", "runTime", "value"];

/** Whether an edge is type-only: its only kind is `type`. */
export function isTypeOnly(edge: ImportEdge): boolean {
  return edge.kinds.length === 1 && edge.kinds[0] === "type";
}

/** Whether an edge carries a run-time kind (`value` or `dynamic`). */
export function isRunTime(edge: ImportEdge): boolean {
  return !isTypeOnly(edge);
}

/** The membership predicate of each edge set over the edges between two source files. */
export const EDGE_SETS: Readonly<Record<EdgeSetName, (edge: ImportEdge) => boolean>> = {
  all: (edge) => !edge.external,
  runTime: (edge) => !edge.external && isRunTime(edge),
  value: (edge) => !edge.external && edge.kinds.includes("value"),
};

interface Frame {
  readonly node: string;
  readonly successors: ReadonlyArray<string>;
  next: number;
}

/**
 * The strongly connected components of more than one node, computed
 * with an explicit stack (Tarjan's algorithm without recursion).
 */
export function stronglyConnected(
  nodes: ReadonlyArray<string>,
  successors: (node: string) => ReadonlyArray<string>,
): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];
  let counter = 0;

  for (const start of nodes) {
    if (index.has(start)) continue;
    const work: Frame[] = [];
    const open = (node: string): void => {
      index.set(node, counter);
      low.set(node, counter);
      counter += 1;
      stack.push(node);
      onStack.add(node);
      work.push({ node, successors: successors(node), next: 0 });
    };
    open(start);
    while (work.length > 0) {
      const frame = work[work.length - 1]!;
      if (frame.next < frame.successors.length) {
        const target = frame.successors[frame.next]!;
        frame.next += 1;
        if (!index.has(target)) open(target);
        else if (onStack.has(target)) {
          low.set(frame.node, Math.min(low.get(frame.node)!, index.get(target)!));
        }
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent !== undefined) {
        low.set(parent.node, Math.min(low.get(parent.node)!, low.get(frame.node)!));
      }
      if (low.get(frame.node) !== index.get(frame.node)) continue;
      const component: string[] = [];
      let member: string;
      do {
        member = stack.pop()!;
        onStack.delete(member);
        component.push(member);
      } while (member !== frame.node);
      if (component.length > 1) components.push(component.toSorted(compareCodeUnits));
    }
  }
  return components.toSorted((a, b) => b.length - a.length || compareCodeUnits(a[0]!, b[0]!));
}

function adjacency(pairs: Iterable<readonly [string, string]>): Map<string, string[]> {
  const sets = new Map<string, Set<string>>();
  for (const [from, to] of pairs) {
    const targets = sets.get(from) ?? new Set<string>();
    targets.add(to);
    sets.set(from, targets);
  }
  return new Map([...sets].map(([from, targets]) => [from, [...targets]]));
}

const NO_SUCCESSORS: ReadonlyArray<string> = [];

/** The cycles among source files over one edge set. */
export function fileCycles(graph: ModuleGraph, set: EdgeSetName): string[][] {
  const member = EDGE_SETS[set];
  const next = adjacency(graph.edges.filter(member).map((edge) => [edge.from, edge.to] as const));
  return stronglyConnected(
    graph.files.map((facts) => facts.path),
    (node) => next.get(node) ?? NO_SUCCESSORS,
  );
}

/**
 * The cycles among units over one edge set. Edges inside one unit are
 * dropped. By default every edge with an end in a flat root is dropped
 * as well; with `includeFlatRoots` each flat root is one vertex.
 */
export function unitCycles(
  graph: ModuleGraph,
  set: EdgeSetName,
  options: { readonly includeFlatRoots?: boolean } = {},
): string[][] {
  const include = options.includeFlatRoots === true;
  const unitOf = sourceUnitLookup(graph);
  const vertex = (unit: string): boolean => include || !FLAT_ROOTS.includes(unit);
  const member = EDGE_SETS[set];
  const pairs: Array<readonly [string, string]> = [];
  for (const edge of graph.edges) {
    if (!member(edge)) continue;
    const from = unitOf(edge.from);
    const to = unitOf(edge.to);
    if (vertex(from) && vertex(to) && from !== to) pairs.push([from, to]);
  }
  const next = adjacency(pairs);
  return stronglyConnected(
    graph.units.map((unit) => unit.name).filter((name) => vertex(name)),
    (node) => next.get(node) ?? NO_SUCCESSORS,
  );
}
