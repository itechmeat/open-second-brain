/**
 * The level of every placed declaration (rules G1 and G2): `invalid`
 * when the gate cannot use its fields, `graduated` when the five
 * conditions of G2 hold, `declared` otherwise, with the count of each
 * unmet condition.
 *
 * 1. Every file the catalogue row plans lies under the module's root.
 * 2. `exceptions` is empty.
 * 3. The baseline holds no entry whose file or importing file lies in the
 *    module, and no entry for an import edge into a file of the module
 *    other than its door whose importing file the package ships.
 * 4. No shim targets a file of the module, and no shim lies under its root.
 * 5. Its contract page exists and its `## Exceptions` section is absent or empty.
 *
 * A file under `src/` ships by rule L5; a file elsewhere ships when
 * `package-files.txt` lists it, which is read only when an entry needs it.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseManifest } from "../package-files.ts";
import type { ModuleCounts, ModuleFigures, ModuleLevel } from "./declared.ts";
import type { GateInputs } from "./gate.ts";
import { pageExceptions } from "./pages.ts";
import { plannedModules } from "./planned.ts";
import { doorOf } from "./source-facts.ts";
import { storeEntries } from "./store.ts";
import type { Breach } from "./types.ts";
import { SOURCE_PREFIX } from "./units.ts";

/** The package file list, relative to the repository root. */
export const PACKAGE_FILES_PATH = "package-files.txt";

/** An input the levels cannot be decided without. */
export interface LevelsError {
  readonly path: string;
  readonly detail: string;
}

export type LevelsResult =
  | { readonly levels: ReadonlyMap<string, ModuleLevel> }
  | { readonly error: LevelsError };

/** The error of a package file list that cannot be read. */
export const PACKAGE_FILES_UNREADABLE: LevelsError = {
  path: PACKAGE_FILES_PATH,
  detail: "the file cannot be read",
};

/** The paths `package-files.txt` lists, or `null` when it cannot be read. */
export function shippedPaths(root: string): ReadonlySet<string> | null {
  try {
    return new Set(parseManifest(readFileSync(join(root, PACKAGE_FILES_PATH), "utf8")).paths);
  } catch {
    return null;
  }
}

function rootOf(name: string): string {
  return `${SOURCE_PREFIX}${name}/`;
}

/**
 * The levels of the placed declarations of a tree whose catalogue could
 * be read, or the input that is missing.
 */
export function moduleLevels(inputs: GateInputs): LevelsResult {
  const declared = inputs.declared!;
  const moduleOf = plannedModules(inputs.graph, inputs.catalogue!).moduleOf;
  const entries = storeEntries(inputs.store);
  let shipped: ReadonlySet<string> | null | undefined;
  const levels = new Map<string, ModuleLevel>();
  for (const module of declared.modules) {
    if (module.fields === null) {
      levels.set(module.name, { level: "invalid", unmet: {} });
      continue;
    }
    const root = rootOf(module.name);
    const inside = (path: string): boolean => path.startsWith(root);
    const door = doorOf(module.name);
    const counted = (entry: Breach): boolean | null => {
      if (inside(entry.file)) return true;
      if (entry.form !== "edge" || entry.external || !inside(entry.target)) return false;
      if (entry.target === door) return false;
      if (entry.file.startsWith(SOURCE_PREFIX)) return true;
      if (shipped === undefined) shipped = shippedPaths(inputs.root);
      return shipped === null ? null : shipped.has(entry.file);
    };
    const unmet: Record<string, number> = {};
    const note = (condition: number, count: number): void => {
      if (count > 0) unmet[String(condition)] = count;
    };
    note(1, [...moduleOf].filter(([path, name]) => name === module.name && !inside(path)).length);
    note(2, module.fields.exceptions.length);
    let breaches = 0;
    for (const entry of entries) {
      const verdict = counted(entry);
      if (verdict === null) {
        return { error: PACKAGE_FILES_UNREADABLE };
      }
      if (verdict) breaches += 1;
    }
    note(3, breaches);
    note(4, [...declared.shims].filter(([path, target]) => inside(path) || inside(target)).length);
    const exceptions = pageExceptions(inputs.root, module.name);
    note(5, exceptions === null ? 1 : exceptions.length);
    levels.set(module.name, {
      level: Object.keys(unmet).length === 0 ? "graduated" : "declared",
      unmet,
    });
  }
  return { levels };
}

/** The `modules` key of the report, from the counts of the analysis and the levels. */
export function moduleFigures(
  counts: ModuleCounts,
  levels: ReadonlyMap<string, ModuleLevel>,
): ModuleFigures {
  const values = [...levels.values()];
  return {
    ...counts,
    levels: Object.fromEntries(levels),
    graduated: values.filter((value) => value.level === "graduated").length,
    invalid: values.filter((value) => value.level === "invalid").length,
  };
}

/** The `modules` key of the report of a tree whose catalogue could be read, or the missing input. */
export function reportModules(
  inputs: GateInputs,
): { readonly figures: ModuleFigures } | { readonly error: LevelsError } {
  const result = moduleLevels(inputs);
  if ("error" in result) return result;
  return { figures: moduleFigures(inputs.declared!.counts, result.levels) };
}
