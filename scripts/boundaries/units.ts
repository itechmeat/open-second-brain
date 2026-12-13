/**
 * Units of rule L3 and declarations of rule L2, from paths alone.
 *
 * A unit is named by the path of its root relative to `src/`. Each top
 * directory of `src/` other than `core` is an entry unit; each directory
 * directly under `src/core` other than `brain`, and each directory
 * directly under `src/core/brain`, is a unit; the files directly in
 * `src/core` and directly in `src/core/brain` form the two flat roots.
 */

import type { Breach, Declaration, ModuleGraph, Unit } from "./types.ts";

export const SOURCE_DIR = "src";
export const SOURCE_PREFIX = `${SOURCE_DIR}/`;
export const SOURCE_SUFFIX = ".ts";
export const TEST_SUFFIX = ".test.ts";
export const DECLARATION_FILE = "module.json";

const CORE_DIR = "core";
const BRAIN_DIR = "brain";
export const CORE_UNIT = CORE_DIR;
export const BRAIN_UNIT = `${CORE_DIR}/${BRAIN_DIR}`;
export const FLAT_ROOTS: ReadonlyArray<string> = [CORE_UNIT, BRAIN_UNIT];

/** The prefix of every path under `src/core`. */
export const CORE_PREFIX = `${SOURCE_PREFIX}${CORE_DIR}/`;

/** Whether a tree file is a source file: its name ends in `.ts`, declaration files included. */
export function isSourcePath(path: string): boolean {
  return path.endsWith(SOURCE_SUFFIX);
}

/** Whether a path lies under `src/core`. */
export function isCorePath(path: string): boolean {
  return path.startsWith(CORE_PREFIX);
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/**
 * The unit of a path under `src/`, of any extension, or `null` for a
 * file directly in `src/`. A path outside `src/` has no unit by
 * definition and is refused.
 */
export function unitOf(path: string): string | null {
  if (!path.startsWith(SOURCE_PREFIX)) {
    throw new Error(`unitOf: ${path} does not lie under ${SOURCE_PREFIX}`);
  }
  const parts = path.slice(SOURCE_PREFIX.length).split("/");
  if (parts.length < 2) return null;
  if (parts[0] !== CORE_DIR) return parts[0]!;
  if (parts.length === 2) return CORE_UNIT;
  if (parts[1] !== BRAIN_DIR) return `${CORE_DIR}/${parts[1]}`;
  if (parts.length === 3) return BRAIN_UNIT;
  return `${BRAIN_UNIT}/${parts[2]}`;
}

/** The kind of a unit, from its name. */
export function unitKind(name: string): Unit["kind"] {
  if (FLAT_ROOTS.includes(name)) return "flat-root";
  return name === CORE_DIR || name.startsWith(`${CORE_DIR}/`) ? "unit" : "entry";
}

function declarationPath(unit: string): string {
  return `${SOURCE_PREFIX}${unit}/${DECLARATION_FILE}`;
}

/** The units of an inventory of all files under `src/`, sorted by name. */
export function listUnits(treeFiles: ReadonlyArray<string>): Unit[] {
  const counts = new Map<string, { files: number; sourceFiles: number }>();
  for (const path of treeFiles) {
    const unit = unitOf(path);
    if (unit === null) continue;
    const count = counts.get(unit) ?? { files: 0, sourceFiles: 0 };
    count.files += 1;
    if (isSourcePath(path)) count.sourceFiles += 1;
    counts.set(unit, count);
  }
  const inventory = new Set(treeFiles);
  return [...counts.keys()].toSorted().map((name) => {
    const kind = unitKind(name);
    return {
      name,
      kind,
      declared: kind !== "flat-root" && inventory.has(declarationPath(name)),
      ...counts.get(name)!,
    };
  });
}

/** One record per tree file named `module.json`, sorted by path. */
export function listDeclarations(treeFiles: ReadonlyArray<string>): Declaration[] {
  return treeFiles
    .filter((path) => baseName(path) === DECLARATION_FILE)
    .toSorted()
    .map((path) => {
      const unit = unitOf(path);
      const placed =
        unit !== null && unitKind(unit) !== "flat-root" && path === declarationPath(unit);
      return { path, unit, placed };
    });
}

/**
 * The unit a breach record is filed under: the unit of its file when
 * that file lies under `src/`, and for a record of an importer outside
 * `src/` the unit of its target source file.
 */
export function partitionUnit(breach: Breach, graph: ModuleGraph): string {
  const own = graph.files.find((facts) => facts.path === breach.file);
  if (own !== undefined) return own.unit;
  const treeUnit = breach.file.startsWith(SOURCE_PREFIX) ? unitOf(breach.file) : null;
  if (treeUnit !== null) return treeUnit;
  if (breach.form === "edge" && !breach.external) {
    const target = graph.files.find((facts) => facts.path === breach.target);
    if (target !== undefined) return target.unit;
  }
  throw new Error(
    `partitionUnit: the ${breach.rule} record of ${breach.file} names no file with a unit`,
  );
}

/**
 * A lookup of the unit of each source file of `graph`. A path that is
 * no source file of the graph is refused by name: every end of an edge
 * between source files is one.
 */
export function sourceUnitLookup(graph: ModuleGraph): (path: string) => string {
  const units = new Map(graph.files.map((facts) => [facts.path, facts.unit]));
  return (path) => {
    const unit = units.get(path);
    if (unit === undefined) throw new Error(`${path} is no source file of the graph`);
    return unit;
  };
}
