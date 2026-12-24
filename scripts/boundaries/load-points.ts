/**
 * Load points and the files each loads (rule D6).
 *
 * A load point is one of the three entry files, a `*.ts` file directly
 * in `hooks/`, or the resolved literal target of a dynamic import in a
 * file under `src/` or `hooks/`. Its load set is the point and every file
 * reached from it by static value edges, transitively; a type-only edge
 * is not followed, and a dynamic edge makes its target a load point of
 * its own. A relative specifier that resolves to a file under `src/` or
 * `hooks/` is followed, which the import graph does not do for the edges
 * among hooks: they are collected here through the `visit` callback of
 * the graph's one pass over the files.
 */

import type ts from "typescript-api";

import { exactFileExists } from "./graph.ts";
import { collectImports } from "./imports.ts";
import { resolveSpecifier } from "./resolve.ts";
import { compareCodeUnits, type EdgeKind, type ModuleGraph, type RawImport } from "./types.ts";
import { SOURCE_PREFIX, SOURCE_SUFFIX } from "./units.ts";

/** The entry files that are load points when they exist. */
export const ENTRY_POINTS: ReadonlyArray<string> = [
  "src/cli/main.ts",
  "src/mcp/index.ts",
  "src/openclaw/index.ts",
];

export const HOOKS_PREFIX = "hooks/";
/** The prefix of an external target that names a file of the repository outside `src/`. */
const REPOSITORY_PATH_PREFIX = "./";
const FOLLOWED_PREFIXES: ReadonlyArray<string> = [SOURCE_PREFIX, HOOKS_PREFIX];

/** Whether a repository path lies in the load tree of rule D6 (`src/` or `hooks/`). */
export function isLoadTreePath(path: string): boolean {
  return FOLLOWED_PREFIXES.some((prefix) => path.startsWith(prefix));
}

/** One edge of the load graph, between two files under `src/` or `hooks/`. */
export interface LoadEdge {
  readonly from: string;
  readonly to: string;
  readonly kinds: ReadonlyArray<EdgeKind>;
}

/** The files one load point loads and the files that import it dynamically, each sorted. */
export interface LoadSet {
  readonly files: ReadonlyArray<string>;
  readonly dynamicImporters: ReadonlyArray<string>;
}

/** Load points by path, in code unit order. */
export type LoadListing = ReadonlyMap<string, LoadSet>;

/** Collects the raw imports of every file under `hooks/` through the graph's `visit` callback. */
export class HookImports {
  private readonly raw = new Map<string, ReadonlyArray<RawImport>>();

  readonly visit = (path: string, sourceFile: ts.SourceFile): void => {
    if (path.startsWith(HOOKS_PREFIX)) this.raw.set(path, collectImports(sourceFile).imports);
  };

  /** The files under `hooks/` the pass visited. */
  files(): string[] {
    return [...this.raw.keys()].toSorted(compareCodeUnits);
  }

  /** The resolved edges of the visited hook files to files under `src/` or `hooks/`. */
  edges(root: string, graph: ModuleGraph): LoadEdge[] {
    const sources = new Set(graph.files.map((file) => file.path));
    const exists = exactFileExists(root);
    const edges: LoadEdge[] = [];
    for (const [from, imports] of this.raw) {
      for (const raw of imports) {
        const resolution = resolveSpecifier(from, raw.specifier, sources, exists);
        if ("error" in resolution) continue;
        const to = followedPath(resolution.to, resolution.external);
        if (to !== null) edges.push({ from, to, kinds: [raw.kind] });
      }
    }
    return edges;
  }
}

/** The repository path an edge target names when the load graph follows it, or `null`. */
function followedPath(to: string, external: boolean): string | null {
  if (!external) return to;
  if (!to.startsWith(REPOSITORY_PATH_PREFIX)) return null;
  const path = to.slice(REPOSITORY_PATH_PREFIX.length);
  return FOLLOWED_PREFIXES.some((prefix) => path.startsWith(prefix)) ? path : null;
}

/** The edges of the load graph from source files, out of the import graph. */
function sourceEdges(graph: ModuleGraph): LoadEdge[] {
  const edges: LoadEdge[] = [];
  for (const edge of graph.edges) {
    const to = followedPath(edge.to, edge.external);
    if (to !== null) edges.push({ from: edge.from, to, kinds: edge.kinds });
  }
  return edges;
}

/** Whether a path is a `*.ts` file directly in `hooks/`. */
export function isTopLevelHook(path: string): boolean {
  return (
    path.startsWith(HOOKS_PREFIX) &&
    !path.slice(HOOKS_PREFIX.length).includes("/") &&
    path.endsWith(SOURCE_SUFFIX)
  );
}

function sorted(values: Iterable<string>): string[] {
  return [...new Set(values)].toSorted(compareCodeUnits);
}

/** The load graph: what each file imports as a value, and who opens a file on demand. */
export interface LoadGraph {
  readonly valueNext: ReadonlyMap<string, ReadonlySet<string>>;
  readonly dynamicImporters: ReadonlyMap<string, ReadonlySet<string>>;
}

export function loadGraph(graph: ModuleGraph, hookEdges: ReadonlyArray<LoadEdge>): LoadGraph {
  const valueNext = new Map<string, Set<string>>();
  const dynamicImporters = new Map<string, Set<string>>();
  for (const edge of [...sourceEdges(graph), ...hookEdges]) {
    if (edge.kinds.includes("value")) {
      valueNext.set(edge.from, (valueNext.get(edge.from) ?? new Set()).add(edge.to));
    }
    if (edge.kinds.includes("dynamic")) {
      dynamicImporters.set(edge.to, (dynamicImporters.get(edge.to) ?? new Set()).add(edge.from));
    }
  }
  return { valueNext, dynamicImporters };
}

/**
 * The load points of a tree with the set each loads; `entryPoints` are
 * the entry files that are load points when they exist.
 */
export function loadListing(
  graph: ModuleGraph,
  hookFiles: ReadonlyArray<string>,
  hookEdges: ReadonlyArray<LoadEdge>,
  entryPoints: ReadonlyArray<string> = ENTRY_POINTS,
): LoadListing {
  const { valueNext, dynamicImporters } = loadGraph(graph, hookEdges);
  const sources = new Set(graph.files.map((file) => file.path));
  const points = sorted([
    ...entryPoints.filter((path) => sources.has(path)),
    ...hookFiles.filter(isTopLevelHook),
    ...dynamicImporters.keys(),
  ]);
  const listing = new Map<string, LoadSet>();
  for (const point of points) {
    const reached = new Set([point]);
    const queue = [point];
    while (queue.length > 0) {
      for (const next of valueNext.get(queue.shift()!) ?? []) {
        if (reached.has(next)) continue;
        reached.add(next);
        queue.push(next);
      }
    }
    listing.set(point, {
      files: sorted(reached),
      dynamicImporters: sorted(dynamicImporters.get(point) ?? []),
    });
  }
  return listing;
}
