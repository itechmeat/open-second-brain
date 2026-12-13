/**
 * Breach records in the two shapes rule B1 gives a baseline entry.
 *
 * A breach that is an import edge is an `edge` record identified by its
 * target, so replacing one forbidden target by another is a new record
 * even when the number of forbidden imports stays the same. Every other
 * breach is a `count` record of its file.
 */

import { isRunTime } from "./cycles.ts";
import { directionFaults } from "./directions.ts";
import {
  CHILD_PROCESS_SPECIFIERS,
  FORM_IMPORT_CHILD_PROCESS,
  FORM_IMPORT_PROCESS,
  PROCESS_SPECIFIERS,
} from "./process-uses.ts";
import {
  compareCodeUnits,
  type Breach,
  type BoundaryPolicy,
  type ImportEdge,
  type ModuleGraph,
  type ProcessUse,
  type SourceFileFacts,
} from "./types.ts";
import { isCorePath, TEST_SUFFIX, unitKind, unitOf } from "./units.ts";

const DIRECTORY_SUFFIX = "/";

/** Whether `path` is host code by `policy`: it equals an entry, or lies below one that ends in `/`. */
export function isHostPath(path: string, policy: BoundaryPolicy): boolean {
  return policy.hostPaths.some((entry) =>
    entry.endsWith(DIRECTORY_SUFFIX) ? path.startsWith(entry) : path === entry,
  );
}

function edgeRecord(rule: Breach["rule"], edge: ImportEdge): Breach {
  return { form: "edge", rule, file: edge.from, target: edge.to, external: edge.external };
}

function countRecord(rule: Breach["rule"], file: string, count: number): Breach {
  return { form: "count", rule, file, count };
}

function usesOf(facts: SourceFileFacts, rule: ProcessUse["rule"], importForm: string): number {
  return facts.uses
    .filter((use) => use.rule === rule && use.form !== importForm)
    .reduce((sum, use) => sum + use.count, 0);
}

/** Sort keys of a record beyond rule and file: `count` before `edge`, then `external` false first, then target. */
function shapeKey(breach: Breach): number {
  return breach.form === "count" ? 0 : 1;
}

function externalKey(breach: Breach): number {
  return breach.form === "edge" && breach.external ? 1 : 0;
}

function targetKey(breach: Breach): string {
  return breach.form === "edge" ? breach.target : "";
}

/** The order of every list of records: rule, file, count before edge, source before external, target. */
export function compareBreaches(a: Breach, b: Breach): number {
  return (
    compareCodeUnits(a.rule, b.rule) ||
    compareCodeUnits(a.file, b.file) ||
    shapeKey(a) - shapeKey(b) ||
    externalKey(a) - externalKey(b) ||
    compareCodeUnits(targetKey(a), targetKey(b))
  );
}

/** The records a baseline of rule B1 would hold for rules L1, L4, L5, D2, Y2, C2 and C3. */
export function collectBreaches(graph: ModuleGraph, policy: BoundaryPolicy): Breach[] {
  const records: Breach[] = [];
  const bound = (path: string): boolean => isCorePath(path) && !isHostPath(path, policy);

  for (const edge of directionFaults(graph, policy)) records.push(edgeRecord("Y2", edge));
  for (const edge of graph.edges) {
    if (edge.exportStar && !policy.shims.has(edge.from)) records.push(edgeRecord("D2", edge));
    if (!edge.external || !bound(edge.from)) continue;
    if (PROCESS_SPECIFIERS.has(edge.to)) records.push(edgeRecord("C2", edge));
    if (CHILD_PROCESS_SPECIFIERS.has(edge.to) && isRunTime(edge)) {
      records.push(edgeRecord("C3", edge));
    }
  }

  for (const facts of graph.files) {
    const loading = Object.values(facts.loadingForms).reduce((sum, count) => sum + count, 0);
    if (loading > 0) records.push(countRecord("L1", facts.path, loading));
    if (!bound(facts.path)) continue;
    const state = usesOf(facts, "C2", FORM_IMPORT_PROCESS);
    if (state > 0) records.push(countRecord("C2", facts.path, state));
    const spawn = usesOf(facts, "C3", FORM_IMPORT_CHILD_PROCESS);
    if (spawn > 0) records.push(countRecord("C3", facts.path, spawn));
  }

  for (const path of graph.treeFiles) {
    const unit = unitOf(path);
    if (unit !== null && unitKind(unit) === "flat-root") records.push(countRecord("L4", path, 1));
    if (path.endsWith(TEST_SUFFIX)) records.push(countRecord("L5", path, 1));
  }
  for (const declaration of graph.declarations) {
    if (!declaration.placed) records.push(countRecord("L5", declaration.path, 1));
  }

  return records.toSorted(compareBreaches);
}
