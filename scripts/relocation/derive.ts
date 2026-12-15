/**
 * The derivation of a direct plan from a rules file and the module
 * catalogue (design Decision 4). The rules file fixes destinations,
 * never a list of files; the plan it derives is sorted and refused
 * whole, with nothing written, on a stale rule, a collision, an
 * unplaced file or an occupied destination.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { isFlatRootFile, readCatalogue, type CatalogueModule } from "../boundaries/catalogue.ts";
import { plannedModules } from "../boundaries/planned.ts";
import { isSourcePath, unitOf } from "../boundaries/units.ts";
import { TreeFacts, isPlanSource } from "./classify.ts";
import {
  canonical,
  hasExactKeys,
  isRecord,
  planPathError,
  readDirectPlan,
  resourceIsSourceError,
  validateDirectPlan,
} from "./plan.ts";
import {
  compareCodeUnits,
  type DirectPlan,
  type LocatedEntry,
  type ManualEntry,
  type Move,
  type Refusal,
  type Report,
  type ResourceMove,
} from "./types.ts";
import { EXIT_INPUT, EXIT_OK, EXIT_REFUSED } from "./types.ts";
import { isShimBytes, Workspace } from "./workspace.ts";

interface RulesRow {
  readonly row: string;
  readonly root: string;
}

interface RulesExplicit {
  readonly from: string;
  readonly to: string;
  readonly reason: string;
}

interface RulesHold {
  readonly path: string;
  readonly until: string;
}

interface RulesResource {
  readonly from: string;
  readonly to: string;
}

export interface DeriveRules {
  readonly rows: ReadonlyArray<RulesRow>;
  readonly explicit: ReadonlyArray<RulesExplicit>;
  readonly holds: ReadonlyArray<RulesHold>;
  readonly resources: ReadonlyArray<RulesResource>;
  readonly located: ReadonlyArray<LocatedEntry>;
  readonly manual: ReadonlyArray<ManualEntry>;
}

const RULES_KEYS: ReadonlyArray<string> = [
  "explicit",
  "holds",
  "located",
  "manual",
  "resources",
  "rows",
];
const ROW_KEYS: ReadonlyArray<string> = ["root", "row"];
const EXPLICIT_KEYS: ReadonlyArray<string> = ["from", "reason", "to"];
const HOLD_KEYS: ReadonlyArray<string> = ["path", "until"];
const RESOURCE_KEYS: ReadonlyArray<string> = ["from", "to"];
const LOCATED_KEYS: ReadonlyArray<string> = ["adjusts", "file", "reads"];
const MANUAL_KEYS: ReadonlyArray<string> = ["file", "reason"];

function rootUnitOf(rootDir: string): string | null {
  try {
    return unitOf(`${rootDir}/file.ts`);
  } catch {
    return null;
  }
}

/** Validate the parsed JSON of a rules file. */
export function validateRules(value: unknown): DeriveRules | { readonly error: string } {
  if (!isRecord(value) || !hasExactKeys(value, RULES_KEYS)) {
    return {
      error:
        "a rules file is an object with exactly the keys rows, explicit, holds, resources, located and manual",
    };
  }
  const pairs = (
    entries: unknown,
    keys: ReadonlyArray<string>,
    fields: ReadonlyArray<string>,
  ): Array<Record<string, unknown>> | string => {
    if (!Array.isArray(entries)) return "a rules list is no array";
    const out: Array<Record<string, unknown>> = [];
    for (const entry of entries) {
      if (!isRecord(entry) || !hasExactKeys(entry, keys)) return "a rules entry has wrong keys";
      for (const field of fields) {
        if (field === "adjusts") {
          if (typeof entry[field] !== "boolean") return "adjusts is no boolean";
        } else if (field === "reads") {
          if (
            !Array.isArray(entry[field]) ||
            entry[field].some((read) => typeof read !== "string")
          ) {
            return "reads is no list of strings";
          }
        } else if (field === "reason" || field === "until" || field === "row") {
          if (typeof entry[field] !== "string" || (entry[field] as string).trim() === "") {
            return `${field} is no nonempty string`;
          }
        } else {
          const error = planPathError(entry[field]);
          if (error !== null) return error;
        }
      }
      out.push(entry);
    }
    return out;
  };
  const rows = pairs(value["rows"], ROW_KEYS, ["row", "root"]);
  if (typeof rows === "string") return { error: rows };
  for (const row of rows) {
    if (
      typeof row["root"] !== "string" ||
      !row["root"].startsWith("src/") ||
      rootUnitOf(row["root"] as string) === null
    ) {
      return { error: `${String(row["root"])} is no root under src` };
    }
  }
  const explicit = pairs(value["explicit"], EXPLICIT_KEYS, ["from", "to", "reason"]);
  if (typeof explicit === "string") return { error: explicit };
  const holds = pairs(value["holds"], HOLD_KEYS, ["path", "until"]);
  if (typeof holds === "string") return { error: holds };
  const resources = pairs(value["resources"], RESOURCE_KEYS, ["from", "to"]);
  if (typeof resources === "string") return { error: resources };
  const located = pairs(value["located"], LOCATED_KEYS, ["file", "reads", "adjusts"]);
  if (typeof located === "string") return { error: located };
  for (const entry of located) {
    for (const read of entry["reads"] as string[]) {
      const error = planPathError(read);
      if (error !== null) return { error };
    }
  }
  const manual = pairs(value["manual"], MANUAL_KEYS, ["file", "reason"]);
  if (typeof manual === "string") return { error: manual };
  return {
    rows: rows.map((row) => ({ row: row["row"] as string, root: row["root"] as string })),
    explicit: explicit.map((entry) => ({
      from: entry["from"] as string,
      to: entry["to"] as string,
      reason: entry["reason"] as string,
    })),
    holds: holds.map((entry) => ({
      path: entry["path"] as string,
      until: entry["until"] as string,
    })),
    resources: resources.map((entry) => ({
      from: entry["from"] as string,
      to: entry["to"] as string,
    })),
    located: located.map((entry) => ({
      file: entry["file"] as string,
      reads: entry["reads"] as string[],
      adjusts: entry["adjusts"] as boolean,
    })),
    manual: manual.map((entry) => ({
      file: entry["file"] as string,
      reason: entry["reason"] as string,
    })),
  };
}

function gitFiles(root: string, args: ReadonlyArray<string>): string[] | null {
  const proc = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (proc.status !== 0) return null;
  return proc.stdout
    .split("\0")
    .filter((path) => path !== "")
    .toSorted(compareCodeUnits);
}

/**
 * The tracked files of the tree at `root`, by the index. A tree that is
 * no git repository falls back to every file below it, so a synthetic
 * tree derives the same way.
 */
export function trackedFiles(root: string): string[] {
  return gitFiles(root, ["ls-files", "-z"]) ?? walkAll(root);
}

/**
 * The repository files of a working tree: tracked plus untracked and
 * not ignored. Ignored files are not repository paths and never count.
 */
export function workingFiles(root: string): string[] {
  return gitFiles(root, ["ls-files", "-co", "--exclude-standard", "-z"]) ?? walkAll(root);
}

/** Every file below `root`, `node_modules` and `.git` aside, sorted. */
export function walkAll(root: string): string[] {
  const files: string[] = [];
  const walkLocal = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(join(root, ...dir.split("/").filter((part) => part !== "")), {
        withFileTypes: true,
      });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) walkLocal(path);
      else if (entry.isFile()) files.push(path);
    }
  };
  walkLocal("");
  return files.toSorted(compareCodeUnits);
}

function lastSegment(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** The unit a root names, and the row of the rules file that names that root. */
function ownerAfter(
  to: string,
  catalogueRows: ReadonlyArray<CatalogueModule>,
  rules: DeriveRules,
): string {
  let unit: string | null = null;
  try {
    unit = unitOf(to);
  } catch {
    unit = null;
  }
  if (unit !== null) {
    const hit = catalogueRows.find((row) => row.name === unit || row.units.includes(unit));
    if (hit !== undefined) return hit.name;
    const ruled = rules.rows.find((row) => rootUnitOf(row.root) === unit);
    if (ruled !== undefined) return ruled.row;
  }
  return "unassigned";
}

export interface DeriveOutcome {
  readonly plan: DirectPlan;
  readonly notes: ReadonlyArray<string>;
}

/** Derive the plan of `rules` on the tree at `root`, or name every refusal. */
export function derivePlan(
  root: string,
  rules: DeriveRules,
): DeriveOutcome | { readonly refusals: ReadonlyArray<Refusal> } | { readonly error: string } {
  const read = readCatalogue(root);
  if ("error" in read) return { error: `docs/module-catalogue.json: ${read.error}` };
  const catalogue = read.catalogue;
  const facts = new TreeFacts(root);
  const moduleOf = plannedModules(facts.graph, catalogue).moduleOf;
  const allFiles = trackedFiles(root);
  const tracked = new Set(allFiles);
  const below = (dir: string): string[] => allFiles.filter((path) => path.startsWith(`${dir}/`));
  const refusals: Refusal[] = [];
  const workspace = new Workspace(root);
  const shims = new Set(
    facts.graph.files
      .map((file) => file.path)
      .filter((path) => {
        const bytes = workspace.original(path);
        return bytes !== null && isShimBytes(bytes);
      }),
  );
  const sourceFiles = facts.graph.files.map((file) => file.path).filter(isPlanSource);

  const rowsByName = new Map(rules.rows.map((row) => [row.row, row]));
  for (const row of rules.rows) {
    if (!catalogue.modules.some((candidate) => candidate.name === row.row)) {
      refusals.push({ from: row.row, code: "stale-rule", detail: `no catalogue row ${row.row}` });
    }
  }
  // A row has one root: a second entry would place its files by the
  // order of the rules, not by the rules.
  const rootsOf = new Map<string, Set<string>>();
  for (const row of rules.rows) {
    rootsOf.set(row.row, (rootsOf.get(row.row) ?? new Set()).add(row.root));
  }
  for (const [row, roots] of rootsOf) {
    if (roots.size > 1) {
      refusals.push({
        from: row,
        code: "collision",
        detail: `${row} has two roots: ${[...roots].toSorted(compareCodeUnits).join(", ")}`,
      });
    }
  }

  const held = new Set<string>();
  for (const hold of rules.holds) {
    const matched: string[] = [];
    if (tracked.has(hold.path) && isPlanSource(hold.path)) matched.push(hold.path);
    matched.push(...below(hold.path).filter(isPlanSource));
    if (matched.length === 0) {
      refusals.push({ from: hold.path, code: "stale-rule", detail: `${hold.path} does not exist` });
    }
    for (const file of matched) held.add(file);
  }

  const explicitDest = new Map<string, string>();
  const explicitFroms = new Set<string>();
  for (const entry of rules.explicit) {
    explicitFroms.add(entry.from);
    if (tracked.has(entry.from) && isPlanSource(entry.from)) {
      if (shims.has(entry.from)) continue;
      const seen = explicitDest.get(entry.from);
      if (seen !== undefined && seen !== entry.to) {
        refusals.push({
          from: entry.from,
          code: "collision",
          detail: `${entry.from} has two destinations`,
        });
      } else explicitDest.set(entry.from, entry.to);
      continue;
    }
    const under = below(entry.from).filter(isPlanSource);
    if (under.length === 0) {
      refusals.push({
        from: entry.from,
        code: "stale-rule",
        detail: `${entry.from} matches no source file`,
      });
      continue;
    }
    for (const file of under) {
      if (shims.has(file)) continue;
      const dest = `${entry.to}/${file.slice(entry.from.length + 1)}`;
      const seen = explicitDest.get(file);
      if (seen !== undefined && seen !== dest) {
        refusals.push({ from: file, code: "collision", detail: `${file} has two destinations` });
      } else explicitDest.set(file, dest);
    }
  }

  const moves = new Map<string, string>();
  for (const file of sourceFiles) {
    if (shims.has(file)) continue;
    const explicit = explicitDest.get(file);
    if (explicit !== undefined) {
      if (held.has(file)) {
        refusals.push({ from: file, code: "collision", detail: `${file} is held and moved` });
      } else moves.set(file, explicit);
    }
  }
  for (const row of rules.rows) {
    const catalogueRow = catalogue.modules.find((candidate) => candidate.name === row.row);
    if (catalogueRow === undefined) continue;
    const rootUnit = rootUnitOf(row.root)!;
    const rootLast = lastSegment(row.root);
    for (const file of sourceFiles) {
      if (moduleOf.get(file) !== row.row || shims.has(file)) continue;
      if (file.startsWith(`${row.root}/`) || moves.has(file) || held.has(file)) continue;
      if (isFlatRootFile(file)) {
        moves.set(file, `${row.root}/${lastSegment(file)}`);
        continue;
      }
      const unit = unitOf(file) ?? "";
      if (unit === rootUnit || !catalogueRow.units.includes(unit)) {
        refusals.push({
          from: file,
          code: "unplaced",
          detail: `${file} lies outside ${row.root} and no rule moves or holds it`,
        });
        continue;
      }
      let segment = lastSegment(unit);
      const prefix = `${rootLast}-`;
      if (segment.startsWith(prefix) && segment.length > prefix.length) {
        segment = segment.slice(prefix.length);
      }
      const relative = file.slice(`src/${unit}/`.length);
      moves.set(file, `${row.root}/${segment}/${relative}`);
    }
  }

  const resources: ResourceMove[] = [];
  const takeResource = (from: string, to: string): void => {
    const source = [from, to].find(isSourcePath);
    if (source === undefined) resources.push({ from, to });
    else refusals.push({ from, code: "resource", detail: resourceIsSourceError(source) });
  };
  for (const entry of rules.resources) {
    if (tracked.has(entry.from)) {
      takeResource(entry.from, entry.to);
      continue;
    }
    const under = below(entry.from);
    if (under.length === 0) {
      refusals.push({
        from: entry.from,
        code: "stale-rule",
        detail: `${entry.from} matches no file`,
      });
      continue;
    }
    for (const file of under) {
      takeResource(file, `${entry.to}/${file.slice(entry.from.length + 1)}`);
    }
  }

  const byDestination = new Map<string, string>();
  const claim = (from: string, to: string): void => {
    const other = byDestination.get(to);
    if (other !== undefined && other !== from) {
      refusals.push({ from, code: "collision", detail: `${from} and ${other} share ${to}` });
    } else byDestination.set(to, from);
  };
  for (const [from, to] of moves) claim(from, to);
  for (const resource of resources) claim(resource.from, resource.to);

  const sources = new Set([...moves.keys(), ...resources.map((resource) => resource.from)]);
  for (const [from, to] of [...moves.entries()].map(([f, t]) => [f, t] as const)) {
    if (!sources.has(to) && existsSync(join(root, ...to.split("/")))) {
      refusals.push({ from, code: "occupied", detail: `${to} already exists` });
    }
  }
  for (const resource of resources) {
    if (!sources.has(resource.to) && existsSync(join(root, ...resource.to.split("/")))) {
      refusals.push({
        from: resource.from,
        code: "occupied",
        detail: `${resource.to} already exists`,
      });
    }
  }

  const located: LocatedEntry[] = [];
  for (const entry of rules.located) {
    if (!tracked.has(entry.file)) {
      refusals.push({
        from: entry.file,
        code: "stale-rule",
        detail: `${entry.file} does not exist`,
      });
    }
    const reads: string[] = [];
    for (const read of entry.reads) {
      if (tracked.has(read)) reads.push(read);
      else {
        const under = below(read);
        if (under.length > 0) reads.push(...under);
        else {
          refusals.push({ from: read, code: "stale-rule", detail: `${read} does not exist` });
          reads.push(read);
        }
      }
    }
    located.push({ file: entry.file, reads, adjusts: entry.adjusts });
  }
  const manual: ManualEntry[] = [];
  for (const entry of rules.manual) {
    if (!tracked.has(entry.file)) {
      refusals.push({
        from: entry.file,
        code: "stale-rule",
        detail: `${entry.file} does not exist`,
      });
    }
    manual.push(entry);
  }

  if (refusals.length > 0) {
    return {
      refusals: refusals.toSorted(
        (a, b) => compareCodeUnits(a.from, b.from) || compareCodeUnits(a.code, b.code),
      ),
    };
  }

  const sortedMoves: Move[] = [...moves.entries()]
    .map(([from, to]) => ({ from, to }))
    .toSorted((a, b) => compareCodeUnits(a.from, b.from));
  const sortedResources = resources.toSorted((a, b) => compareCodeUnits(a.from, b.from));
  const plan: DirectPlan = {
    moves: sortedMoves,
    resources: sortedResources,
    located: located.toSorted((a, b) => compareCodeUnits(a.file, b.file)),
    manual: manual.toSorted((a, b) => compareCodeUnits(a.file, b.file)),
  };
  const notes: string[] = [];
  for (const shim of [...shims].toSorted(compareCodeUnits)) {
    const owner = moduleOf.get(shim);
    const listed =
      (owner !== undefined && rowsByName.has(owner)) ||
      rules.rows.some((row) => shim.startsWith(`${row.root}/`)) ||
      [...explicitFroms].some((from) => shim === from || shim.startsWith(`${from}/`));
    if (listed) notes.push(`shim ${shim}`);
  }
  for (const move of sortedMoves) {
    const before = moduleOf.get(move.from) ?? "unassigned";
    const after = ownerAfter(move.to, catalogue.modules, rules);
    if (before !== after) notes.push(`owner ${move.from} ${before} -> ${after}`);
  }
  return { plan, notes: notes.toSorted(compareCodeUnits) };
}

function firstDifference(fresh: DirectPlan, committed: DirectPlan): string {
  const lists: Array<[string, ReadonlyArray<unknown>, ReadonlyArray<unknown>]> = [
    ["moves", fresh.moves, committed.moves],
    ["resources", fresh.resources, committed.resources],
    ["located", fresh.located, committed.located],
    ["manual", fresh.manual, committed.manual],
  ];
  for (const [name, freshList, committedList] of lists) {
    const length = Math.max(freshList.length, committedList.length);
    for (let index = 0; index < length; index += 1) {
      const a = freshList[index];
      const b = committedList[index];
      if (canonical(a) !== canonical(b)) {
        const entry = a ?? b;
        const from =
          isRecord(entry) && typeof entry["from"] === "string"
            ? entry["from"]
            : isRecord(entry) && typeof entry["file"] === "string"
              ? entry["file"]
              : "";
        return `${name}[${index}] ${from}: derived ${canonical(a)} committed ${canonical(b)}`;
      }
    }
  }
  return "the plans differ";
}

/** What one derivation was asked to do. */
export interface DeriveOptions {
  readonly root: string;
  readonly rulesFile: string;
  readonly outFile: string | null;
  readonly checkFile: string | null;
}

function deriveReport(
  refusals: ReadonlyArray<Refusal>,
  moves: ReadonlyArray<Move>,
  notes: ReadonlyArray<string>,
): Report {
  return {
    command: "derive",
    dryRun: false,
    moves: moves.map((move) => ({ ...move, state: "fresh" as const })),
    created: [],
    removed: [],
    edited: [],
    refusals: [...refusals],
    importers: [],
    notes: [...notes],
    followUp: [],
  };
}

/** Run the derivation command. Never throws for a rules file or a tree. */
export function runDerive(options: DeriveOptions): { exitCode: number; report: Report } {
  const fail = (
    code: Refusal["code"],
    detail: string,
    exit: number,
  ): { exitCode: number; report: Report } => ({
    exitCode: exit,
    report: deriveReport([{ from: "", code, detail }], [], []),
  });
  let rulesValue: unknown;
  try {
    rulesValue = JSON.parse(readFileSync(options.rulesFile, "utf8")) as unknown;
  } catch (error) {
    return fail("plan-invalid", `${options.rulesFile}: ${(error as Error).message}`, EXIT_INPUT);
  }
  const rules = validateRules(rulesValue);
  if ("error" in rules)
    return fail("plan-invalid", `${options.rulesFile}: ${rules.error}`, EXIT_INPUT);
  let outcome:
    | DeriveOutcome
    | { readonly refusals: ReadonlyArray<Refusal> }
    | { readonly error: string };
  try {
    outcome = derivePlan(options.root, rules);
  } catch (error) {
    return fail("usage", `cannot read the tree: ${(error as Error).message}`, EXIT_INPUT);
  }
  if ("error" in outcome) return fail("usage", outcome.error, EXIT_INPUT);
  if ("refusals" in outcome) {
    return { exitCode: EXIT_REFUSED, report: deriveReport(outcome.refusals, [], []) };
  }
  if (options.checkFile !== null) {
    const committed = readDirectPlan(options.checkFile);
    if ("error" in committed) {
      return {
        exitCode: EXIT_INPUT,
        report: deriveReport(
          [{ from: "", code: "plan-invalid", detail: `${options.checkFile}: ${committed.error}` }],
          outcome.plan.moves,
          outcome.notes,
        ),
      };
    }
    if (canonical(outcome.plan) !== canonical(committed.plan)) {
      return {
        exitCode: EXIT_REFUSED,
        report: deriveReport(
          [
            {
              from: "",
              code: "plan-invalid",
              detail: `first difference ${firstDifference(outcome.plan, committed.plan)}`,
            },
          ],
          outcome.plan.moves,
          outcome.notes,
        ),
      };
    }
    return { exitCode: EXIT_OK, report: deriveReport([], outcome.plan.moves, outcome.notes) };
  }
  const valid = validateDirectPlan(outcome.plan);
  if ("error" in valid) return fail("plan-invalid", valid.error, EXIT_INPUT);
  if (options.outFile !== null) {
    mkdirSync(dirname(options.outFile), { recursive: true });
    writeFileSync(options.outFile, `${JSON.stringify(valid.plan, null, 2)}\n`, "utf8");
  }
  return { exitCode: EXIT_OK, report: deriveReport([], valid.plan.moves, outcome.notes) };
}
