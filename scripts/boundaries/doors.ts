/**
 * The door of a declared module (rules D1 to D4).
 *
 * A module is entered only through its `index.ts`. An edge from a file
 * of another declared module to an inner file is forbidden; an edge from
 * anywhere else is a D1 record that only an entry tolerates, recorded
 * once when the module is declared. The door holds only named
 * re-exports of files of its own module.
 */

import type { DeclaredModule } from "./declarations.ts";
import type { Finding } from "./gate.ts";
import { exactFileExists } from "./graph.ts";
import { resolveSpecifier } from "./resolve.ts";
import type { ShimTargets } from "./shims.ts";
import { doorOf, type SourceFacts } from "./source-facts.ts";
import type { Breach, ImportEdge, ModuleGraph } from "./types.ts";
import { SOURCE_PREFIX, unitOf } from "./units.ts";

/** The declared module that holds a path, or `null`. */
export function moduleOfPath(path: string, declared: ReadonlySet<string>): string | null {
  if (!path.startsWith(SOURCE_PREFIX)) return null;
  const unit = unitOf(path);
  return unit !== null && declared.has(unit) ? unit : null;
}

/** Whether an edge is the forwarding edge of a validated shim. */
export function isForwarding(edge: ImportEdge, shims: ShimTargets): boolean {
  return !edge.external && shims.get(edge.from) === edge.to;
}

function edgeFinding(rule: string, edge: ImportEdge, detail: string): Finding {
  return { class: "forbidden", rule, path: edge.from, target: edge.to, detail };
}

/** The D1 findings and records of every edge into a declared module past its door. */
export function doorEdges(
  graph: ModuleGraph,
  modules: ReadonlyArray<DeclaredModule>,
  shims: ShimTargets,
  findings: Finding[],
): Breach[] {
  const declared = new Set(modules.map((module) => module.name));
  const treeFiles = new Set(graph.treeFiles);
  for (const module of modules) {
    if (!treeFiles.has(doorOf(module.name))) {
      findings.push({
        class: "forbidden",
        rule: "D1",
        path: module.path,
        detail: "the module has no door",
      });
    }
  }
  const records: Breach[] = [];
  for (const edge of [...graph.edges, ...graph.importerEdges]) {
    if (edge.external) continue;
    const target = moduleOfPath(edge.to, declared);
    if (target === null || edge.to === doorOf(target)) continue;
    const source = moduleOfPath(edge.from, declared);
    if (source === target || isForwarding(edge, shims)) continue;
    if (source !== null) {
      findings.push(
        edgeFinding("D1", edge, `a file of ${source} reaches past the door of ${target}`),
      );
    } else {
      records.push({ form: "edge", rule: "D1", file: edge.from, target: edge.to, external: false });
    }
  }
  return records;
}

/**
 * The D2, D3 and D4 findings of the doors of declared modules. Returns
 * the doors, whose ordinary D2 records the caller drops: a star in a door
 * is only forbidden.
 */
export function doorContents(
  root: string,
  graph: ModuleGraph,
  modules: ReadonlyArray<DeclaredModule>,
  facts: ReadonlyMap<string, SourceFacts>,
  findings: Finding[],
): Set<string> {
  const sources = new Set(graph.files.map((file) => file.path));
  const exists = exactFileExists(root);
  const candidates = new Set(
    [...facts].filter(([, fact]) => fact.shim !== null).map(([path]) => path),
  );
  const doors = new Set<string>();
  for (const module of modules) {
    const door = doorOf(module.name);
    const statements = facts.get(door)?.door;
    if (statements === undefined || statements === null) continue;
    doors.add(door);
    const defect = (rule: string, detail: string): void => {
      findings.push({ class: "forbidden", rule, path: door, detail });
    };
    for (const [index, statement] of statements.entries()) {
      const at = `statement ${index + 1}`;
      if (!statement.reexport) {
        defect("D3", `${at} is no re-export by name`);
        continue;
      }
      if (statement.star) {
        defect("D2", `${at} is a star export`);
        continue;
      }
      if (statement.exportsDefault) defect("D3", `${at} makes default a name of the door`);
      if (statement.inlineType)
        defect("D3", `${at} marks a single name with an inline type modifier`);
      const resolution = resolveSpecifier(door, statement.specifier!, sources, exists);
      if ("error" in resolution || resolution.external) {
        defect(
          "D3",
          `${at} forwards ${statement.specifier}, which is no source file of the module`,
        );
      } else if (resolution.to === door) {
        defect("D3", `${at} forwards the door itself`);
      } else if (moduleOfPath(resolution.to, new Set([module.name])) === null) {
        defect("D3", `${at} forwards ${resolution.to}, which lies outside the module`);
      } else if (candidates.has(resolution.to)) {
        defect("D3", `${at} forwards ${resolution.to}, which is a shim`);
      }
    }
  }
  for (const edge of graph.edges) {
    if (edge.external || edge.from === edge.to) continue;
    const module = moduleOfPath(edge.from, new Set(modules.map((entry) => entry.name)));
    if (module !== null && edge.to === doorOf(module) && edge.from !== doorOf(module)) {
      findings.push(edgeFinding("D4", edge, `a file of ${module} imports its own door`));
    }
  }
  return doors;
}
