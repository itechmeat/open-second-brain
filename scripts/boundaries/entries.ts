/**
 * Baseline entries of rule B1 as lines of text, and the files they are
 * filed in.
 *
 * An entry is a breach record. Its line is a JSON object with the keys
 * `rule`, `file` and one of `target`, `external` or `count`, in that
 * order and with no white space. Its identity is its rule, its file
 * and, for an edge, its target with the distinction between a source
 * and an external target; a count is no part of it. The unit an entry
 * is filed under follows from its paths alone, so an entry whose files
 * are gone can still be placed.
 */

export { compareBreaches as compareEntries } from "./breaches.ts";
import type { Breach, StaticRuleId } from "./types.ts";
import { CORE_UNIT, SOURCE_PREFIX, unitOf } from "./units.ts";

/** The directory of the baseline files, relative to the repository root. */
export const BASELINE_DIR = "boundaries/baseline";
/** The extension of a baseline file. */
export const BASELINE_SUFFIX = ".jsonl";

/** The shapes an entry may take. */
export type EntryShape = "target" | "external" | "count";

/**
 * The rules a baseline entry may name, with the shapes each takes. A
 * later rule registers itself here.
 */
export const ENTRY_RULE_SHAPES: ReadonlyMap<StaticRuleId, ReadonlySet<EntryShape>> = new Map<
  StaticRuleId,
  ReadonlySet<EntryShape>
>([
  ["C2", new Set<EntryShape>(["count", "external"])],
  ["C3", new Set<EntryShape>(["count", "external"])],
  ["D1", new Set<EntryShape>(["target"])],
  ["D2", new Set<EntryShape>(["target", "external"])],
  ["L1", new Set<EntryShape>(["count"])],
  ["L4", new Set<EntryShape>(["count"])],
  ["L5", new Set<EntryShape>(["count"])],
  ["R4", new Set<EntryShape>(["target"])],
  ["Y2", new Set<EntryShape>(["target"])],
]);

/** The rules this change enforces on all code and records at the first recording. */
export const ENFORCED_RULES: ReadonlyArray<StaticRuleId> = [
  "C2",
  "C3",
  "D2",
  "L1",
  "L4",
  "L5",
  "Y2",
];

const KEY_ORDER: Readonly<Record<EntryShape, ReadonlyArray<string>>> = {
  target: ["rule", "file", "target"],
  external: ["rule", "file", "external"],
  count: ["rule", "file", "count"],
};

/** The shape of a record. */
export function shapeOf(breach: Breach): EntryShape {
  if (breach.form === "count") return "count";
  return breach.external ? "external" : "target";
}

/** The canonical line of an entry, without its line feed. */
export function serializeEntry(entry: Breach): string {
  if (entry.form === "count") {
    return JSON.stringify({ rule: entry.rule, file: entry.file, count: entry.count });
  }
  return entry.external
    ? JSON.stringify({ rule: entry.rule, file: entry.file, external: entry.target })
    : JSON.stringify({ rule: entry.rule, file: entry.file, target: entry.target });
}

function shapeOfKeys(keys: ReadonlyArray<string>): EntryShape | null {
  for (const [shape, order] of Object.entries(KEY_ORDER) as [EntryShape, string[]][]) {
    if (keys.length === order.length && keys.every((key, index) => key === order[index])) {
      return shape;
    }
  }
  return null;
}

/**
 * The entry a line holds, or `null` when the line is not the canonical
 * line of an entry of a supported rule and shape. A line that parses
 * but is written differently (white space, key order, a repeated key) is
 * no entry either: the canonical text is the only form.
 */
export function parseEntryLine(line: string): Breach | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const shape = shapeOfKeys(Object.keys(record));
  if (shape === null) return null;
  const rule = record["rule"];
  const file = record["file"];
  if (typeof rule !== "string" || typeof file !== "string" || file === "") return null;
  const shapes = ENTRY_RULE_SHAPES.get(rule as StaticRuleId);
  if (shapes === undefined || !shapes.has(shape)) return null;
  let entry: Breach;
  if (shape === "count") {
    const count = record["count"];
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 1) return null;
    entry = { form: "count", rule: rule as StaticRuleId, file, count };
  } else {
    const target = record[shape];
    if (typeof target !== "string" || target === "") return null;
    entry = {
      form: "edge",
      rule: rule as StaticRuleId,
      file,
      target,
      external: shape === "external",
    };
  }
  return serializeEntry(entry) === line ? entry : null;
}

/** The identity of a record: rule, file and, for an edge, the kind and the text of its target. */
export function identityOf(breach: Breach): string {
  if (breach.form === "count") return `${breach.rule}\u0000${breach.file}`;
  return `${breach.rule}\u0000${breach.file}\u0000${breach.external ? "x" : "s"}\u0000${breach.target}`;
}

/**
 * The unit an entry is filed under, from its paths alone: the unit of
 * its file under `src/`; for an importer outside `src/`, the unit of the
 * source target of its edge. `null` when neither gives one.
 */
export function entryUnit(entry: Breach): string | null {
  if (entry.file.startsWith(SOURCE_PREFIX)) return unitOf(entry.file);
  if (entry.form === "edge" && !entry.external && entry.target.startsWith(SOURCE_PREFIX)) {
    return unitOf(entry.target);
  }
  return null;
}

function isPlainComponent(part: string): boolean {
  return part !== "" && part !== "." && part !== "..";
}

/**
 * The unit a baseline file stands for, from the components of its path
 * below `boundaries/baseline/`, or `null` when the path is no unit file
 * by the syntax of rule L3: `<entry>.jsonl`, `core/<name>.jsonl` or
 * `core/brain/<name>.jsonl`.
 */
export function unitOfBaselineComponents(components: ReadonlyArray<string>): string | null {
  const last = components.at(-1);
  if (last === undefined || !last.endsWith(BASELINE_SUFFIX)) return null;
  const parts = [...components.slice(0, -1), last.slice(0, -BASELINE_SUFFIX.length)];
  if (!parts.every(isPlainComponent)) return null;
  if (parts.length === 2 && parts[0] !== CORE_UNIT) return null;
  if (parts.length === 3 && (parts[0] !== CORE_UNIT || parts[1] !== "brain")) return null;
  if (parts.length > 3) return null;
  return parts.join("/");
}

/** The components of the baseline file of a unit below `boundaries/baseline/`. */
export function baselineComponentsOfUnit(unit: string): string[] {
  const parts = unit.split("/");
  return [...parts.slice(0, -1), `${parts.at(-1)!}${BASELINE_SUFFIX}`];
}

/** The repository-relative path of the baseline file of a unit, with forward slashes. */
export function baselinePathOfUnit(unit: string): string {
  return [BASELINE_DIR, ...baselineComponentsOfUnit(unit)].join("/");
}
