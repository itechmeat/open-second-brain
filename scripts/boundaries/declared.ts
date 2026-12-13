/**
 * Declared modules and relocation shims in one run of the gate: the
 * findings that cannot be recorded, the breach records of rules D1 and
 * R4, the policy after declarations and shims, the recording lines they
 * require, and how a path succeeds another through a shim or a door.
 */

import { allowFindings } from "./allow.ts";
import { catalogueHostPaths, type Catalogue } from "./catalogue.ts";
import {
  catalogueAgreement,
  declaredHostPaths,
  readDeclarations,
  type DeclaredModule,
} from "./declarations.ts";
import { doorContents, doorEdges, moduleOfPath } from "./doors.ts";
import type { Finding } from "./gate.ts";
import { moduleLine, shimLine } from "./recording.ts";
import { shimCandidates, shimRecords, validateShims } from "./shims.ts";
import { doorOf, type SourceFacts } from "./source-facts.ts";
import type { Succession } from "./successors.ts";
import type { Breach, BoundaryPolicy, ModuleGraph } from "./types.ts";

export interface DeclaredAnalysis {
  readonly modules: ReadonlyArray<DeclaredModule>;
  readonly shims: ReadonlyMap<string, string>;
  readonly policy: BoundaryPolicy;
  /** Doors of declared modules: their ordinary D2 records are dropped. */
  readonly doors: ReadonlySet<string>;
  /** D1 and R4 records. */
  readonly records: ReadonlyArray<Breach>;
  readonly findings: ReadonlyArray<Finding>;
  /** `module` and `shim` lines the tree requires. */
  readonly lines: ReadonlyArray<string>;
  readonly figures: ModuleFigures;
}

/** The `modules` key of the report. */
export interface ModuleFigures {
  readonly declared: number;
  readonly exceptions: number;
  readonly shims: number;
}

/** Analyse the declarations and shims of a tree; `baseInventory` only with a base. */
export function analyseDeclared(
  root: string,
  graph: ModuleGraph,
  facts: ReadonlyMap<string, SourceFacts>,
  catalogue: Catalogue,
  baseInventory: ReadonlySet<string> | null,
): DeclaredAnalysis {
  const findings: Finding[] = [];
  const modules = readDeclarations(root, graph, findings);
  catalogueAgreement(modules, catalogue, findings);
  const shims = validateShims(root, graph, facts, baseInventory, findings);
  const policy: BoundaryPolicy = {
    hostPaths: declaredHostPaths(catalogueHostPaths(catalogue, graph.treeFiles), modules),
    shims: new Set(shims.keys()),
  };
  const records = [...doorEdges(graph, modules, shims, findings), ...shimRecords(graph, shims)];
  const doors = doorContents(root, graph, modules, facts, findings);
  allowFindings(graph, modules, shims, findings);
  return {
    modules,
    shims,
    policy,
    doors,
    records,
    findings,
    lines: [
      ...modules.map((module) => moduleLine(module.name)),
      ...[...shims.keys()].map(shimLine),
    ],
    figures: {
      declared: modules.length,
      exceptions: modules.reduce((sum, module) => sum + module.exceptionCount, 0),
      shims: shimCandidates(facts).length,
    },
  };
}

/**
 * Succession through shims and doors on top of `inner`: `q` succeeds
 * `p` when a validated shim at `p` forwards to `q` (exact, for files and
 * targets), and, for a target, when `q` is the door of the declared
 * module that holds `p` or the target of the shim at `p`.
 */
export function declaredSuccession(inner: Succession, analysis: DeclaredAnalysis): Succession {
  const declared = new Set(analysis.modules.map((module) => module.name));
  const doorRewrite = (oldPath: string, newPath: string): boolean => {
    for (const path of [oldPath, analysis.shims.get(oldPath)]) {
      if (path === undefined) continue;
      const module = moduleOfPath(path, declared);
      if (module !== null && doorOf(module) === newPath) return true;
    }
    return false;
  };
  return {
    exact: (oldPath, newPath, role) =>
      analysis.shims.get(oldPath) === newPath || inner.exact(oldPath, newPath, role),
    succeeds: (oldPath, newPath, role) =>
      analysis.shims.get(oldPath) === newPath ||
      (role === "target" && doorRewrite(oldPath, newPath)) ||
      inner.succeeds(oldPath, newPath, role),
  };
}
