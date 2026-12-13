/**
 * Direction faults of rule Y2: a file under `src/core` that imports a
 * file of an entry unit, or a file of an entry unit that imports a file
 * of another entry unit. Edges of every kind count, type-only included.
 */

import type { BoundaryPolicy, ImportEdge, ModuleGraph } from "./types.ts";
import { isCorePath, sourceUnitLookup, unitKind } from "./units.ts";

/**
 * The edges between two source files that break rule Y2. An edge whose
 * two ends both lie in declared units is left out, and so is an edge
 * whose importing file is a validated shim of `policy`.
 */
export function directionFaults(graph: ModuleGraph, policy: BoundaryPolicy): ImportEdge[] {
  const unitOf = sourceUnitLookup(graph);
  const declared = new Set(graph.units.filter((unit) => unit.declared).map((unit) => unit.name));
  return graph.edges.filter((edge) => {
    if (edge.external || policy.shims.has(edge.from)) return false;
    const from = unitOf(edge.from);
    const to = unitOf(edge.to);
    if (declared.has(from) && declared.has(to)) return false;
    if (unitKind(to) !== "entry") return false;
    return isCorePath(edge.from) || (unitKind(from) === "entry" && from !== to);
  });
}
