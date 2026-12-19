/**
 * The module catalogue, `docs/module-catalogue.json`, as the boundaries
 * program reads it: the planned modules in planned order, and the host
 * decision for rules C2 and C3 that follows from their layers.
 *
 * The catalogue is validated before anything is taken from it. A
 * missing file, text that is no JSON, or a row of the wrong shape is a
 * catalogue error, and no form of the program goes on with it.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { compareCodeUnits } from "./types.ts";
import { SOURCE_PREFIX, unitKind, unitOf } from "./units.ts";

/** The path of the catalogue relative to the repository root. */
export const CATALOGUE_PATH = "docs/module-catalogue.json";

/** The layers of rule Y1. */
export const LAYERS = ["kernel", "storage", "domain", "host", "composition"] as const;
export type Layer = (typeof LAYERS)[number];

const TIERS: ReadonlySet<unknown> = new Set([0, 1, 2]);
const STRING_LIST_FIELDS = ["units", "groups", "allow"] as const;
const DIRECTORY_SUFFIX = "/";
const WILDCARD = "*";

/** One planned module of the catalogue. Other fields of a row are not read. */
export interface CatalogueModule {
  readonly name: string;
  readonly layer: Layer;
  readonly tier: number;
  readonly units: ReadonlyArray<string>;
  readonly groups: ReadonlyArray<string>;
  readonly allow: ReadonlyArray<string>;
}

export interface Catalogue {
  readonly modules: ReadonlyArray<CatalogueModule>;
}

export type CatalogueResult = { readonly catalogue: Catalogue } | { readonly error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonemptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isNonemptyString);
}

/** The defect of one row, or `null` when the row has the shape the program needs. */
function rowDefect(row: unknown): string | null {
  if (!isRecord(row)) return "is no object";
  if (!isNonemptyString(row["name"])) return "has no nonempty string name";
  if (!(LAYERS as ReadonlyArray<unknown>).includes(row["layer"])) {
    return `has a layer that is none of ${LAYERS.join(", ")}`;
  }
  if (typeof row["tier"] !== "number" || !TIERS.has(row["tier"])) {
    return "has a tier that is not the number 0, 1 or 2";
  }
  for (const field of STRING_LIST_FIELDS) {
    if (!isStringList(row[field]))
      return `has a field ${field} that is no list of nonempty strings`;
  }
  return null;
}

/** Validate the parsed text of a catalogue. */
export function parseCatalogue(text: string): CatalogueResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { error: "the text is no JSON" };
  }
  if (!isRecord(value) || !Array.isArray(value["modules"])) {
    return { error: "the catalogue is no object with a modules array" };
  }
  const modules: CatalogueModule[] = [];
  const names = new Set<string>();
  for (const [index, row] of value["modules"].entries()) {
    const defect = rowDefect(row);
    if (defect !== null) return { error: `row ${index} ${defect}` };
    const record = row as Record<string, unknown>;
    // The order of the modules and the assignment of files both key on the name.
    if (names.has(record["name"] as string)) return { error: `row ${index} repeats a module name` };
    names.add(record["name"] as string);
    modules.push({
      name: record["name"] as string,
      layer: record["layer"] as Layer,
      tier: record["tier"] as number,
      units: record["units"] as string[],
      groups: record["groups"] as string[],
      allow: record["allow"] as string[],
    });
  }
  return { catalogue: { modules } };
}

/** Read and validate the catalogue of the tree below `root`. */
export function readCatalogue(root: string): CatalogueResult {
  let text: string;
  try {
    text = readFileSync(join(root, ...CATALOGUE_PATH.split("/")), "utf8");
  } catch {
    return { error: "the file cannot be read" };
  }
  return parseCatalogue(text);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A matcher of one group pattern, written relative to `src/`; `*` matches any run inside one name. */
export function groupPattern(pattern: string): RegExp {
  const source = pattern.split(WILDCARD).map(escapeRegExp).join("[^/]*");
  return new RegExp(`^${source}$`);
}

/** Whether a path under `src/` lies directly in a flat root. */
export function isFlatRootFile(path: string): boolean {
  const unit = unitOf(path);
  return unit !== null && unitKind(unit) === "flat-root";
}

/**
 * The first module in catalogue order one of whose groups matches a
 * flat-root file, or `null`. Patterns are compiled once per catalogue.
 */
export function flatRootClaimant(catalogue: Catalogue): (path: string) => CatalogueModule | null {
  const compiled = catalogue.modules.map((module) => ({
    module,
    patterns: module.groups.map(groupPattern),
  }));
  return (path) => {
    const relative = path.slice(SOURCE_PREFIX.length);
    for (const { module, patterns } of compiled) {
      if (patterns.some((pattern) => pattern.test(relative))) return module;
    }
    return null;
  };
}

/**
 * The host paths of a catalogue over a tree: for every host module, the
 * directory of its own name and of each unit it is fed by; and every
 * flat-root file whose first claimant is a host module. Sorted, each once.
 */
export function catalogueHostPaths(
  catalogue: Catalogue,
  treeFiles: ReadonlyArray<string>,
): string[] {
  const paths = new Set<string>();
  for (const module of catalogue.modules) {
    if (module.layer !== "host") continue;
    paths.add(`${SOURCE_PREFIX}${module.name}${DIRECTORY_SUFFIX}`);
    for (const unit of module.units) paths.add(`${SOURCE_PREFIX}${unit}${DIRECTORY_SUFFIX}`);
  }
  const claimant = flatRootClaimant(catalogue);
  for (const path of treeFiles) {
    if (isFlatRootFile(path) && claimant(path)?.layer === "host") paths.add(path);
  }
  return [...paths].toSorted(compareCodeUnits);
}
