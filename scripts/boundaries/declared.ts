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
import { untilFindings } from "./until.ts";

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
  readonly counts: ModuleCounts;
}

/** The counts of the `modules` key of the report that the analysis gives. */
export interface ModuleCounts {
  /** Every placed declaration, a declaration with a defect of form included. */
  readonly declared: number;
  readonly exceptions: number;
  readonly shims: number;
}

/** The level of a placed declaration (rules G1 and G2). */
export type Level = "declared" | "graduated" | "invalid";

/** The level of one declaration and the count of each unmet condition of G2, by its number. */
export interface ModuleLevel {
  readonly level: Level;
  readonly unmet: Readonly<Record<string, number>>;
}

/** The `modules` key of the report. */
export interface ModuleFigures extends ModuleCounts {
  /** Each placed declaration with its level, by module name. */
  readonly levels: Readonly<Record<string, ModuleLevel>>;
  readonly graduated: number;
  readonly invalid: number;
}

/** What the analysis reads of the base of a change. */
export interface DeclaredBase {
  readonly inventory: ReadonlySet<string>;
  /** The modules the base's `boundaries/recorded.txt` names. */
  readonly modules: ReadonlySet<string>;
}

/** Analyse the declarations and shims of a tree; `base` only with a base. */
export function analyseDeclared(
  root: string,
  graph: ModuleGraph,
  facts: ReadonlyMap<string, SourceFacts>,
  catalogue: Catalogue,
  moduleOf: ReadonlyMap<string, string>,
  base: DeclaredBase | null,
): DeclaredAnalysis {
  const findings: Finding[] = [];
  const modules = readDeclarations(root, graph, findings);
  catalogueAgreement(modules, catalogue, findings);
  const shims = validateShims(root, graph, facts, base?.inventory ?? null, findings);
  const policy: BoundaryPolicy = {
    hostPaths: declaredHostPaths(catalogueHostPaths(catalogue, graph.treeFiles), modules),
    shims: new Set(shims.keys()),
  };
  const records = [...doorEdges(graph, modules, shims, findings), ...shimRecords(graph, shims)];
  const doors = doorContents(root, graph, modules, facts, findings);
  const accepted = allowFindings(graph, modules, shims, findings);
  untilFindings(
    modules,
    { catalogue, moduleOf, shims, accepted, baseModules: base?.modules ?? null },
    findings,
  );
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
    counts: {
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
