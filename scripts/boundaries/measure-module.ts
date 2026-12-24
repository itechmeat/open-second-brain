/**
 * The listing of one module of the catalogue (`--measure --module`): its
 * files, the files its row plans outside its root, the `allow` and
 * `exceptions` a declaration needs, the targets a declaration cannot
 * carry, the baseline entries it carries, every incoming importer with
 * its class, the names a door would export, and its level. It reads the
 * tree and writes nothing.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript-api";

import { PERMITTED } from "./allow.ts";
import { CATALOGUE_PATH, type Catalogue, type CatalogueModule, type Layer } from "./catalogue.ts";
import type { ModuleLevel } from "./declared.ts";
import { isForwarding, moduleOfPath } from "./doors.ts";
import type { GateInputs } from "./gate.ts";
import { exactFileExists } from "./graph.ts";
import { importedNames } from "./imported-names.ts";
import {
  moduleLevels,
  PACKAGE_FILES_UNREADABLE,
  shippedPaths,
  type LevelsError,
} from "./levels.ts";
import { plannedModules } from "./planned.ts";
import { resolveSpecifier } from "./resolve.ts";
import { doorOf } from "./source-facts.ts";
import { storeEntries } from "./store.ts";
import { compareCodeUnits } from "./types.ts";
import { SOURCE_PREFIX } from "./units.ts";
import { untilForm } from "./until.ts";

/** The markers of targets a declaration cannot carry, in listing order. */
export const MARKERS = ["inner", "shim", "host", "later"] as const;
export type Marker = (typeof MARKERS)[number];

/** The classes of an incoming importer, in the order the first that applies is taken. */
export const IMPORTER_CLASSES = [
  "planned",
  "development",
  "reachable",
  "forbidden",
  "eligible",
] as const;
export type ImporterClass = (typeof IMPORTER_CLASSES)[number];

/** The level of a row that no declaration holds. */
export const UNDECLARED = "undeclared";
/** The owner of a file no row plans. */
export const UNASSIGNED = "unassigned";

const HOST_LAYERS: ReadonlySet<Layer> = new Set(["host", "composition"]);
/** The layer an importer outside `src/` is judged as when it is not `development`. */
const OUTSIDE_LAYER: Layer = "composition";
const TESTS_PREFIX = "tests/";
const SCRIPTS_PREFIX = "scripts/";

export interface ModuleListing {
  readonly module: string;
  readonly files: ReadonlyArray<string>;
  readonly planned: ReadonlyArray<string>;
  readonly allow: ReadonlyArray<string>;
  readonly exceptions: ReadonlyArray<{ imports: string; owner: string; form: string }>;
  readonly markers: ReadonlyArray<{ marker: Marker; path: string }>;
  readonly carried: ReadonlyArray<{ rule: string; file: string; target?: string }>;
  readonly incoming: ReadonlyArray<{
    from: string;
    to: string;
    kinds: ReadonlyArray<string>;
    class: ImporterClass;
  }>;
  readonly door: ReadonlyArray<{ file: string; name: string; kind: "value" | "type" }>;
  readonly level: { readonly level: string; readonly unmet: ModuleLevel["unmet"] };
}

export type ListingResult =
  | { readonly listing: ModuleListing }
  | { readonly error: LevelsError }
  | { readonly usage: string };

/** The usage message of a module name that no catalogue row holds. */
export function noRowUsage(name: string): string {
  return `--measure: no row of ${CATALOGUE_PATH} names ${name}`;
}

function rowOf(catalogue: Catalogue, name: string): CatalogueModule | undefined {
  return catalogue.modules.find((row) => row.name === name);
}

/** Whether the module `importer` may import the module `target` by layers and catalogue order. */
function mayImport(catalogue: Catalogue, importer: string, target: string): boolean {
  const rows = catalogue.modules;
  const from = rows.findIndex((row) => row.name === importer);
  const to = rows.findIndex((row) => row.name === target);
  return PERMITTED[rows[from]!.layer].has(rows[to]!.layer) && to < from;
}

function sortedUnique<T>(items: ReadonlyArray<T>, key: (item: T) => string): T[] {
  const byKey = new Map(items.map((item) => [key(item), item] as const));
  return [...byKey.keys()].toSorted(compareCodeUnits).map((item) => byKey.get(item)!);
}

/** The files of the row `name`: those under its root, those it plans outside it, and its members. */
export interface RowFiles {
  readonly root: string;
  readonly files: ReadonlyArray<string>;
  readonly planned: ReadonlyArray<string>;
  /** The files under the root, or the planned files of a row whose root does not exist yet. */
  readonly members: ReadonlySet<string>;
}

/** The files of the row `name` in `graph`, with the owners of `moduleOf`. */
export function rowFiles(
  graph: GateInputs["graph"],
  moduleOf: ReadonlyMap<string, string>,
  name: string,
): RowFiles {
  const root = `${SOURCE_PREFIX}${name}/`;
  const files = graph.files.map((file) => file.path).filter((path) => path.startsWith(root));
  const planned = [...moduleOf]
    .filter(([path, owner]) => owner === name && !path.startsWith(root))
    .map(([path]) => path)
    .toSorted(compareCodeUnits);
  return { root, files, planned, members: new Set(files.length > 0 ? files : planned) };
}

/** The listing of the catalogue row `name` over the tree of `inputs`. */
export function moduleListing(inputs: GateInputs, name: string): ListingResult {
  const catalogue = inputs.catalogue!;
  const declared = inputs.declared!;
  const row = rowOf(catalogue, name);
  if (row === undefined) {
    return { usage: noRowUsage(name) };
  }
  const { graph } = inputs;
  const { moduleOf } = plannedModules(graph, catalogue);
  const { root, files, planned, members } = rowFiles(graph, moduleOf, name);
  const declaration = declared.modules.find((module) => module.name === name);
  const layer = declaration?.fields?.layer ?? row.layer;
  const declaredNames = new Set(declared.modules.map((module) => module.name));

  const allow = new Set<string>();
  const exceptions: Array<{ imports: string; owner: string; form: string }> = [];
  const markers: Array<{ marker: Marker; path: string }> = [];
  const untilInputs = { catalogue, moduleOf, shims: declared.shims };
  for (const edge of graph.edges) {
    if (!members.has(edge.from) || edge.external || members.has(edge.to)) continue;
    if (isForwarding(edge, declared.shims)) continue;
    const target = moduleOfPath(edge.to, declaredNames);
    if (target !== null) {
      allow.add(target);
      if (edge.to !== doorOf(target)) markers.push({ marker: "inner", path: edge.to });
      if (rowOf(catalogue, target) !== undefined && !mayImport(catalogue, name, target)) {
        markers.push({ marker: "later", path: edge.to });
      }
      continue;
    }
    const owner = moduleOf.get(declared.shims.get(edge.to) ?? edge.to);
    const form = untilForm(name, edge.to, untilInputs)!;
    exceptions.push({
      imports: edge.to.slice(SOURCE_PREFIX.length),
      owner: owner ?? UNASSIGNED,
      form,
    });
    const ownerLayer = owner === undefined ? null : rowOf(catalogue, owner)!.layer;
    if (declared.shims.has(edge.to)) markers.push({ marker: "shim", path: edge.to });
    else if (ownerLayer === "host" && !HOST_LAYERS.has(layer)) {
      markers.push({ marker: "host", path: edge.to });
    } else if (owner !== undefined && owner !== name && !mayImport(catalogue, name, owner)) {
      markers.push({ marker: "later", path: edge.to });
    }
  }

  const carried = storeEntries(inputs.store)
    .filter((entry) => entry.file.startsWith(root) || members.has(entry.file))
    .map((entry) =>
      entry.form === "edge"
        ? { rule: entry.rule, file: entry.file, target: entry.target }
        : { rule: entry.rule, file: entry.file },
    );

  const incoming = incomingImporters(inputs, name, members, moduleOf);
  if ("error" in incoming) return incoming;
  const door = doorNames(inputs, members, incoming.lines);

  let level: ModuleListing["level"] = { level: UNDECLARED, unmet: {} };
  if (declaration !== undefined) {
    const levels = moduleLevels(inputs);
    if ("error" in levels) return levels;
    level = levels.levels.get(name)!;
  }

  return {
    listing: {
      module: name,
      files,
      planned,
      allow: [...allow].toSorted(compareCodeUnits),
      exceptions: sortedUnique(exceptions, (entry) => entry.imports),
      markers: sortedUnique(
        markers,
        (entry) => `${MARKERS.indexOf(entry.marker)}\u0000${entry.path}`,
      ),
      carried: sortedUnique(
        carried,
        (entry) => `${entry.rule}\u0000${entry.file}\u0000${entry.target ?? ""}`,
      ),
      incoming: incoming.lines,
      door,
      level,
    },
  };
}

/** Every importer outside the module with an edge into it, each edge with its importer's class. */
function incomingImporters(
  inputs: GateInputs,
  name: string,
  members: ReadonlySet<string>,
  moduleOf: ReadonlyMap<string, string>,
): { readonly lines: ModuleListing["incoming"] } | { readonly error: LevelsError } {
  const { graph } = inputs;
  const catalogue = inputs.catalogue!;
  const edges = [...graph.edges, ...graph.importerEdges].filter(
    (edge) => !edge.external && members.has(edge.to) && !members.has(edge.from),
  );
  const next = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (!edge.external) next.set(edge.from, [...(next.get(edge.from) ?? []), edge.to]);
  }
  const reached = new Set(members);
  const queue = [...members];
  while (queue.length > 0) {
    for (const to of next.get(queue.shift()!) ?? []) {
      if (reached.has(to)) continue;
      reached.add(to);
      queue.push(to);
    }
  }
  const cut = new Set(
    inputs.cuts!.tree.entries.filter((entry) => members.has(entry.to)).map((entry) => entry.from),
  );
  const outsideMayImport = PERMITTED[OUTSIDE_LAYER].has(rowOf(catalogue, name)!.layer);
  let shipped: ReadonlySet<string> | null | undefined;
  const classOf = (from: string): ImporterClass | null => {
    if (moduleOf.get(from) === name) return "planned";
    if (from.startsWith(TESTS_PREFIX)) return "development";
    if (from.startsWith(SCRIPTS_PREFIX)) {
      if (shipped === undefined) shipped = shippedPaths(inputs.root);
      if (shipped === null) return null;
      if (!shipped.has(from)) return "development";
    }
    if (reached.has(from)) return "reachable";
    const owner = moduleOf.get(from);
    if (
      cut.has(from) ||
      (owner !== undefined && !mayImport(catalogue, owner, name)) ||
      (!from.startsWith(SOURCE_PREFIX) && !outsideMayImport)
    ) {
      return "forbidden";
    }
    return "eligible";
  };
  const lines: Array<ModuleListing["incoming"][number]> = [];
  for (const edge of edges) {
    const cls = classOf(edge.from);
    if (cls === null) return { error: PACKAGE_FILES_UNREADABLE };
    lines.push({ from: edge.from, to: edge.to, kinds: edge.kinds, class: cls });
  }
  return {
    lines: lines.toSorted(
      (a, b) => compareCodeUnits(a.from, b.from) || compareCodeUnits(a.to, b.to),
    ),
  };
}

/** The names the `eligible` importers take from the files of the module. */
function doorNames(
  inputs: GateInputs,
  members: ReadonlySet<string>,
  incoming: ModuleListing["incoming"],
): Array<ModuleListing["door"][number]> {
  const sources = new Set(inputs.graph.files.map((file) => file.path));
  const exists = exactFileExists(inputs.root);
  const importers = new Set(
    incoming.filter((line) => line.class === "eligible").map((line) => line.from),
  );
  const names: Array<ModuleListing["door"][number]> = [];
  for (const importer of importers) {
    const text = readFileSync(join(inputs.root, ...importer.split("/")), "utf8");
    const sourceFile = ts.createSourceFile(
      importer,
      text,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    for (const taken of importedNames(sourceFile)) {
      const resolution = resolveSpecifier(importer, taken.specifier, sources, exists);
      if ("error" in resolution || resolution.external || !members.has(resolution.to)) continue;
      names.push({ file: resolution.to, name: taken.name, kind: taken.type ? "type" : "value" });
    }
  }
  return sortedUnique(names, (entry) => `${entry.file}\u0000${entry.name}\u0000${entry.kind}`);
}

/** The text form: one line per fact, in the order of the listing's keys. */
export function renderListingText(listing: ModuleListing): string {
  const lines = [
    ...listing.files.map((path) => `file ${path}`),
    ...listing.planned.map((path) => `planned ${path}`),
    ...listing.allow.map((name) => `allow ${name}`),
    ...listing.exceptions.map((entry) => `exception ${entry.imports} ${entry.owner} ${entry.form}`),
    ...listing.markers.map((entry) => `${entry.marker} ${entry.path}`),
    ...listing.carried.map((entry) =>
      [
        `carried ${entry.rule} ${entry.file}`,
        ...(entry.target === undefined ? [] : [entry.target]),
      ].join(" "),
    ),
    ...listing.incoming.map(
      (entry) => `incoming ${entry.from} ${entry.to} ${entry.kinds.join(",")} ${entry.class}`,
    ),
    ...listing.door.map((entry) => `door ${entry.file} ${entry.name} ${entry.kind}`),
    `level ${listing.level.level}`,
    ...Object.entries(listing.level.unmet).map(
      ([condition, count]) => `unmet ${condition} ${count}`,
    ),
  ];
  return `${lines.join("\n")}\n`;
}

/** The JSON form: two-space indentation and a final line feed. */
export function renderListingJson(listing: ModuleListing): string {
  return `${JSON.stringify(listing, null, 2)}\n`;
}
