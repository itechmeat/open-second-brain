/**
 * Relocation shims (rules R2 and R4).
 *
 * A shim candidate is a source file whose first line starts with the
 * marker. It is a validated shim when its text has the exact form of
 * rule R2, its target is a source file that is no candidate, it forwards
 * a run-time default exactly when its target has one, and, with a base,
 * its path held a source file in the base. Only a validated shim gets
 * the exemptions of rule R2; every import edge to one is an R4 record.
 */

import type { Finding } from "./gate.ts";
import { exactFileExists } from "./graph.ts";
import { resolveSpecifier } from "./resolve.ts";
import type { SourceFacts } from "./source-facts.ts";
import { compareCodeUnits, type Breach, type ModuleGraph } from "./types.ts";
import { SOURCE_PREFIX, SOURCE_SUFFIX } from "./units.ts";

/** The validated shims of a tree, each with the source file it forwards to. */
export type ShimTargets = ReadonlyMap<string, string>;

/** The shim candidates of a tree, sorted. */
export function shimCandidates(facts: ReadonlyMap<string, SourceFacts>): string[] {
  return [...facts]
    .filter(([, fact]) => fact.shim !== null)
    .map(([path]) => path)
    .toSorted(compareCodeUnits);
}

/**
 * Validate every candidate. Each failure is a `forbidden R2` finding;
 * the returned map holds the validated shims.
 */
export function validateShims(
  root: string,
  graph: ModuleGraph,
  facts: ReadonlyMap<string, SourceFacts>,
  baseInventory: ReadonlySet<string> | null,
  findings: Finding[],
): Map<string, string> {
  const candidates = new Set(shimCandidates(facts));
  const sources = new Set(graph.files.map((file) => file.path));
  const exists = exactFileExists(root);
  const shims = new Map<string, string>();
  for (const path of candidates) {
    const shape = facts.get(path)!.shim!;
    const defects = [...shape.defects];
    let target: string | null = null;
    if (shape.specifier !== null) {
      const resolution = resolveSpecifier(path, shape.specifier, sources, exists);
      if ("error" in resolution || resolution.external) {
        defects.push(`the target ${shape.specifier} is no source file under src/`);
      } else if (resolution.to === path) {
        defects.push("the target is the shim itself");
      } else if (candidates.has(resolution.to)) {
        defects.push(`the target ${resolution.to} is a shim candidate`);
      } else {
        target = resolution.to;
        const runTimeDefault = facts.get(target)?.runTimeDefault ?? false;
        if (runTimeDefault && !shape.forwardsDefault) {
          defects.push(`the target has a run-time default that the shim does not forward`);
        } else if (!runTimeDefault && shape.forwardsDefault) {
          defects.push(`the shim forwards a default that the target has not`);
        }
      }
    }
    if (
      baseInventory !== null &&
      !(baseInventory.has(path) && path.startsWith(SOURCE_PREFIX) && path.endsWith(SOURCE_SUFFIX))
    ) {
      defects.push("the base held no source file at this path");
    }
    for (const detail of defects) findings.push({ class: "forbidden", rule: "R2", path, detail });
    if (defects.length === 0 && target !== null) shims.set(path, target);
  }
  return shims;
}

/** One R4 record per import edge, of source files and of importers, whose target is a validated shim. */
export function shimRecords(graph: ModuleGraph, shims: ShimTargets): Breach[] {
  const records: Breach[] = [];
  for (const edge of [...graph.edges, ...graph.importerEdges]) {
    if (edge.external || !shims.has(edge.to)) continue;
    records.push({ form: "edge", rule: "R4", file: edge.from, target: edge.to, external: false });
  }
  return records;
}
