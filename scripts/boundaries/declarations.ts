/**
 * Declarations of modules (rule M1), their agreement with the module
 * catalogue, and the host decision they make for rules C2 and C3.
 *
 * Only a placed `module.json` is a declaration; the unit it lies in is
 * the module. A declaration with a defect of form is still a module for
 * every other rule that needs only its existence, but its fields are
 * not used.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { LAYERS, type Catalogue, type Layer } from "./catalogue.ts";
import type { Finding } from "./gate.ts";
import { compareCodeUnits, type ModuleGraph } from "./types.ts";
import { CORE_PREFIX, SOURCE_PREFIX } from "./units.ts";

const KNOWN_FIELDS: ReadonlySet<string> = new Set([
  "layer",
  "tier",
  "allow",
  "forbidExternal",
  "exceptions",
]);
const REQUIRED_FIELDS = ["layer", "tier", "allow"] as const;
const TIERS: ReadonlySet<unknown> = new Set([0, 1, 2]);
const EXCEPTION_KEYS = ["imports", "until"];
const HOST_LAYERS: ReadonlySet<Layer> = new Set(["host", "composition"]);
const DIRECTORY_SUFFIX = "/";

export interface ModuleException {
  readonly imports: string;
  readonly until: string;
}

/** The fields of a declaration that has no defect of form. */
export interface DeclarationFields {
  readonly layer: Layer;
  readonly tier: number;
  readonly allow: ReadonlyArray<string>;
  /** `null` when the field is absent; an empty list declares it. */
  readonly forbidExternal: ReadonlyArray<string> | null;
  readonly exceptions: ReadonlyArray<ModuleException>;
}

export interface DeclaredModule {
  /** The unit, named by the path of its root relative to `src/`. */
  readonly name: string;
  /** The path of its `module.json`. */
  readonly path: string;
  /** `null` when the declaration has an M1 finding. */
  readonly fields: DeclarationFields | null;
  /** The number of entries of `exceptions` when the text is a readable object with that list. */
  readonly exceptionCount: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isSortedUnique(values: ReadonlyArray<string>): boolean {
  return values.every(
    (value, index) => index === 0 || compareCodeUnits(values[index - 1]!, value) < 0,
  );
}

function listDefect(value: unknown, field: string): string | null {
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string" && entry !== "")) {
    return `${field} is no list of nonempty strings`;
  }
  return isSortedUnique(value)
    ? null
    : `${field} is not sorted in code unit order, each entry once`;
}

function exceptionsDefect(value: unknown): string | null {
  if (!Array.isArray(value)) return "exceptions is no list";
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      Object.keys(entry).length !== EXCEPTION_KEYS.length ||
      !EXCEPTION_KEYS.every((key) => typeof entry[key] === "string" && entry[key] !== "")
    ) {
      return `exceptions holds an entry that is not exactly { "imports", "until" } with nonempty strings`;
    }
  }
  const imports = value.map((entry) => (entry as Record<string, string>)["imports"]!);
  return isSortedUnique(imports) ? null : "exceptions is not sorted by imports, each once";
}

/** The M1 defects of the text of one declaration, given the names of all declared modules. */
function declarationDefects(name: string, value: unknown, declared: ReadonlySet<string>): string[] {
  if (!isRecord(value)) return ["the text is no JSON object"];
  const defects: string[] = [];
  for (const key of Object.keys(value)) {
    if (!KNOWN_FIELDS.has(key)) defects.push(`the field ${key} is not one of the conventions`);
  }
  for (const field of REQUIRED_FIELDS) {
    if (!(field in value)) defects.push(`the field ${field} is missing`);
  }
  if ("layer" in value && !(LAYERS as ReadonlyArray<unknown>).includes(value["layer"])) {
    defects.push(`layer is none of ${LAYERS.join(", ")}`);
  }
  if ("tier" in value && (typeof value["tier"] !== "number" || !TIERS.has(value["tier"]))) {
    defects.push("tier is not the number 0, 1 or 2");
  }
  if ("allow" in value) {
    const defect = listDefect(value["allow"], "allow");
    if (defect !== null) defects.push(defect);
    else {
      for (const entry of value["allow"] as string[]) {
        if (entry === name) defects.push(`allow names the module itself`);
        else if (!declared.has(entry))
          defects.push(`allow names ${entry}, which is no declared module`);
      }
    }
  }
  if ("forbidExternal" in value) {
    const defect = listDefect(value["forbidExternal"], "forbidExternal");
    if (defect !== null) defects.push(defect);
  }
  if ("exceptions" in value) {
    const defect = exceptionsDefect(value["exceptions"]);
    if (defect !== null) defects.push(defect);
  }
  return defects;
}

/** Read every placed declaration of the tree; the M1 findings go to `findings`. */
export function readDeclarations(
  root: string,
  graph: ModuleGraph,
  findings: Finding[],
): DeclaredModule[] {
  const placed = graph.declarations.filter((declaration) => declaration.placed);
  const declared = new Set(placed.map((declaration) => declaration.unit!));
  return placed.map((declaration) => {
    const name = declaration.unit!;
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(join(root, ...declaration.path.split("/")), "utf8"));
    } catch {
      value = undefined;
    }
    const exceptionCount =
      isRecord(value) && Array.isArray(value["exceptions"]) ? value["exceptions"].length : 0;
    const defects = declarationDefects(name, value, declared);
    for (const detail of defects) {
      findings.push({ class: "forbidden", rule: "M1", path: declaration.path, detail });
    }
    if (defects.length > 0 || !isRecord(value)) {
      return { name, path: declaration.path, fields: null, exceptionCount };
    }
    return {
      name,
      path: declaration.path,
      exceptionCount,
      fields: {
        layer: value["layer"] as Layer,
        tier: value["tier"] as number,
        allow: value["allow"] as string[],
        forbidExternal: "forbidExternal" in value ? (value["forbidExternal"] as string[]) : null,
        exceptions: "exceptions" in value ? (value["exceptions"] as ModuleException[]) : [],
      },
    };
  });
}

function sameMembers(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((entry) => right.has(entry));
}

/** A declared module agrees with the catalogue row of its name in layer, tier and `allow`. */
export function catalogueAgreement(
  modules: ReadonlyArray<DeclaredModule>,
  catalogue: Catalogue,
  findings: Finding[],
): void {
  for (const module of modules) {
    if (module.fields === null) continue;
    const row = catalogue.modules.find((candidate) => candidate.name === module.name);
    const differ = (detail: string): void => {
      findings.push({ class: "forbidden", rule: null, path: module.path, detail });
    };
    if (row === undefined) {
      differ(`no row of docs/module-catalogue.json names ${module.name}`);
      continue;
    }
    if (row.layer !== module.fields.layer) differ("the field layer differs from the catalogue row");
    if (row.tier !== module.fields.tier) differ("the field tier differs from the catalogue row");
    if (!sameMembers(row.allow, module.fields.allow)) {
      differ("the field allow differs from the catalogue row");
    }
  }
}

/**
 * The host paths after the declarations: a valid declaration under
 * `src/core` makes its unit host code exactly when its layer is host or
 * composition, whatever the catalogue says of that unit.
 */
export function declaredHostPaths(
  catalogueHost: ReadonlyArray<string>,
  modules: ReadonlyArray<DeclaredModule>,
): string[] {
  const paths = new Set(catalogueHost);
  for (const module of modules) {
    const root = `${SOURCE_PREFIX}${module.name}${DIRECTORY_SUFFIX}`;
    if (module.fields === null || !root.startsWith(CORE_PREFIX)) continue;
    if (HOST_LAYERS.has(module.fields.layer)) paths.add(root);
    else paths.delete(root);
  }
  return [...paths].toSorted(compareCodeUnits);
}
