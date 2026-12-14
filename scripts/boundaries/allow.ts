/**
 * What a declared module may import (rules M2, M3, Y1 and Y3).
 *
 * `allow` is exactly the set of other declared modules a module
 * imports; an import of a file in no declared module needs an exact
 * entry of `exceptions`; `allow` follows the layers and holds no cycle;
 * no entry of `forbidExternal` is reachable by run-time edges. The
 * forwarding edge of a validated shim is no part of any of these.
 */

import { EDGE_SETS, stronglyConnected } from "./cycles.ts";
import type { DeclaredModule } from "./declarations.ts";
import { isForwarding, moduleOfPath } from "./doors.ts";
import type { Finding } from "./gate.ts";
import type { ShimTargets } from "./shims.ts";
import { compareCodeUnits, type ImportEdge, type ModuleGraph } from "./types.ts";
import { SOURCE_PREFIX } from "./units.ts";
import type { Layer } from "./catalogue.ts";

/** The layers each layer may import (rule Y1). */
export const PERMITTED: Readonly<Record<Layer, ReadonlySet<Layer>>> = {
  kernel: new Set(["kernel"]),
  storage: new Set(["kernel", "storage"]),
  domain: new Set(["kernel", "storage", "domain"]),
  host: new Set(["kernel", "storage", "domain", "host"]),
  composition: new Set(["kernel", "storage", "domain", "host"]),
};

const NODE_PREFIX = "node:";
const RELATIVE_PREFIX = "./";

function forbidden(rule: string, path: string, detail: string, target?: string): Finding {
  return target === undefined
    ? { class: "forbidden", rule, path, detail }
    : { class: "forbidden", rule, path, target, detail };
}

function underOrEqual(target: string, entry: string): boolean {
  return target === entry || target.startsWith(`${entry}/`);
}

/** Whether an external target matches an entry of `forbidExternal`, by whole path component. */
export function matchesForbidden(target: string, entry: string): boolean {
  if (entry.startsWith(NODE_PREFIX)) {
    return underOrEqual(target, entry) || underOrEqual(target, entry.slice(NODE_PREFIX.length));
  }
  if (entry.startsWith(RELATIVE_PREFIX)) {
    let path = entry;
    while (path.length > RELATIVE_PREFIX.length && path.endsWith("/")) path = path.slice(0, -1);
    if (!target.startsWith(RELATIVE_PREFIX)) return false;
    // The repository root itself: every path outside src/ lies under it.
    return path === RELATIVE_PREFIX || underOrEqual(target, path);
  }
  return underOrEqual(target, entry);
}

/**
 * The rules M2, M3, Y1 and Y3 over every declared module. Returns, per
 * module with valid fields, the `imports` of the `exceptions` entries M2
 * accepts: a source file in no declared module that a file of the module
 * imports.
 */
export function allowFindings(
  graph: ModuleGraph,
  modules: ReadonlyArray<DeclaredModule>,
  shims: ShimTargets,
  findings: Finding[],
): Map<string, ReadonlySet<string>> {
  const accepted = new Map<string, ReadonlySet<string>>();
  const declared = new Set(modules.map((module) => module.name));
  const byName = new Map(modules.map((module) => [module.name, module]));
  const sources = new Set(graph.files.map((file) => file.path));
  const edgesFrom = new Map<string, ImportEdge[]>();
  for (const edge of graph.edges) {
    edgesFrom.set(edge.from, [...(edgesFrom.get(edge.from) ?? []), edge]);
  }

  for (const module of modules) {
    const fields = module.fields;
    if (fields === null) continue;
    const files = graph.files.filter((file) => moduleOfPath(file.path, declared) === module.name);
    const imported = new Set<string>();
    const excepted = new Set<string>();
    const exceptions = new Set(fields.exceptions.map((entry) => entry.imports));
    for (const file of files) {
      if (file.unresolvedDynamic > 0) {
        findings.push(forbidden("M2", file.path, "the file holds an unresolved dynamic import"));
      }
      for (const edge of edgesFrom.get(file.path) ?? []) {
        if (edge.external || isForwarding(edge, shims)) continue;
        const target = moduleOfPath(edge.to, declared);
        if (target === module.name) continue;
        if (target !== null) {
          imported.add(target);
          continue;
        }
        const relative = edge.to.slice(SOURCE_PREFIX.length);
        if (exceptions.has(relative)) excepted.add(relative);
        else
          findings.push(
            forbidden("M2", edge.from, "no entry of exceptions covers the import", edge.to),
          );
      }
    }
    for (const name of [...imported].toSorted(compareCodeUnits)) {
      if (!fields.allow.includes(name)) {
        findings.push(
          forbidden("M2", module.path, "the module imports it and allow does not list it", name),
        );
      }
    }
    for (const name of fields.allow) {
      if (!imported.has(name)) {
        findings.push(
          forbidden("M2", module.path, "allow lists it and no file of the module imports it", name),
        );
      }
      const other = byName.get(name);
      if (other?.fields === null || other === undefined) continue;
      if (!PERMITTED[fields.layer].has(other.fields.layer)) {
        findings.push(
          forbidden(
            "Y1",
            module.path,
            `a ${fields.layer} module may not import a ${other.fields.layer} module`,
            name,
          ),
        );
      }
    }
    for (const entry of fields.exceptions) {
      const path = `${SOURCE_PREFIX}${entry.imports}`;
      if (!sources.has(path)) {
        findings.push(
          forbidden("M2", module.path, "the exception names no source file", entry.imports),
        );
      } else if (moduleOfPath(path, declared) !== null) {
        findings.push(
          forbidden(
            "M2",
            module.path,
            "the exception names a file of a declared module",
            entry.imports,
          ),
        );
      } else if (!excepted.has(entry.imports)) {
        findings.push(
          forbidden(
            "M2",
            module.path,
            "no file of the module imports the exception",
            entry.imports,
          ),
        );
      }
    }
    accepted.set(module.name, excepted);
    if (fields.forbidExternal !== null) {
      reachFindings(
        graph,
        module,
        fields.forbidExternal,
        files.map((file) => file.path),
        edgesFrom,
        findings,
      );
    }
  }

  const valid = modules.filter((module) => module.fields !== null);
  const components = stronglyConnected(
    valid.map((module) => module.name).toSorted(compareCodeUnits),
    (name) =>
      (byName.get(name)!.fields!.allow as string[]).filter((entry) => byName.get(entry)?.fields),
  );
  for (const component of components) {
    for (const name of component) {
      const others = component.filter((member) => member !== name).join(", ");
      findings.push(forbidden("Y3", byName.get(name)!.path, `allow closes a cycle with ${others}`));
    }
  }
  return accepted;
}

/** Rule M3 for one module: what its run-time edges reach. */
function reachFindings(
  graph: ModuleGraph,
  module: DeclaredModule,
  entries: ReadonlyArray<string>,
  starts: ReadonlyArray<string>,
  edgesFrom: ReadonlyMap<string, ReadonlyArray<ImportEdge>>,
  findings: Finding[],
): void {
  const reached = new Set(starts);
  const queue = [...starts];
  while (queue.length > 0) {
    const path = queue.shift()!;
    for (const edge of edgesFrom.get(path) ?? []) {
      if (!EDGE_SETS.runTime(edge) || reached.has(edge.to)) continue;
      reached.add(edge.to);
      queue.push(edge.to);
    }
  }
  const unresolved = new Set(
    graph.files.filter((file) => file.unresolvedDynamic > 0).map((file) => file.path),
  );
  const firstImporter = new Map<string, string>();
  for (const path of [...reached].toSorted(compareCodeUnits)) {
    if (unresolved.has(path)) {
      findings.push(
        forbidden("M3", module.path, "a reachable file holds an unresolved dynamic import", path),
      );
    }
    for (const edge of edgesFrom.get(path) ?? []) {
      if (!edge.external || edge.kinds.every((kind) => kind === "type")) continue;
      for (const entry of entries) {
        if (matchesForbidden(edge.to, entry) && !firstImporter.has(entry))
          firstImporter.set(entry, path);
      }
    }
  }
  for (const [entry, importer] of firstImporter) {
    findings.push(forbidden("M3", module.path, `reachable through ${importer}`, entry));
  }
}
