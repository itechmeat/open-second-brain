/**
 * The lists of the callers under `boundaries/callers/` (rule D7).
 *
 * `<caller>.txt` holds the files of the flat roots and of undeclared units
 * whose names the caller takes, one path per line. `loads.jsonl` holds the
 * loads the gate cannot follow, `{"file","form","count"}`, and the edges
 * between callers that rule Y2 does not judge, `{"file","target"}`. The
 * flat-root files, the loads and the edges are recorded once, with the line
 * `callers flat-roots`, the files of units with the line `callers units`,
 * and all of them only shrink after that.
 * `reasons.jsonl` says why a recorded inner edge of a caller stays; it is
 * written by hand, and the update only removes a line that no longer holds.
 * Two kinds of line follow a change: a count, from a file that is gone to
 * the one new file of the same caller that holds it whole; and a target, by
 * the names it declares (`caller-origins.ts`), which also judges what the
 * declaration of a module records for a caller.
 */

import {
  REQUIRE_VALUE_FORM,
  UNRESOLVED_IMPORT_FORM,
  UNRESOLVED_REQUIRE_FORM,
  type CountedForm,
} from "./caller-loads.ts";
import {
  callerOf,
  isFlatTarget,
  type ByScope,
  type CallerAnalysis,
  type CallerEdge,
  type CallerLoad,
} from "./callers.ts";
import { readList, type ListRead } from "./caller-list-read.ts";
import {
  REASON_FORM,
  readReasons,
  reasonFindings,
  updatedReasons,
  type ReasonsRead,
} from "./caller-reasons.ts";
import type { CallerOrigins, Origin } from "./caller-origins.ts";
import type { Finding, FindingClass } from "./gate.ts";
import { CALLERS_FLAT_LINE, CALLERS_UNITS_LINE } from "./recording.ts";
import { doorOf } from "./source-facts.ts";
import {
  CALLER_LIST_SUFFIX,
  CALLER_LOADS_PATH,
  CALLER_REASONS_PATH,
  CALLERS_DIR,
  isCallerListPath,
  joinLines,
  type BoundariesStore,
} from "./store.ts";
import { compareCodeUnits } from "./types.ts";
import { isCorePath, isSourcePath } from "./units.ts";

const RULE = "D7";
const USE_IMPORT = "use an import";
export const UPDATE = "run bun run boundaries:update -- --base origin/main";
const RESTORE = "restore the file of the base";
/** A path below the installed packages. */
const PACKAGES = /(?:^|\/)node_modules\//;
/** What a finding calls each counted form, and what to do instead. */
const FORMS: Readonly<Record<CountedForm, readonly [what: string, remedy: string]>> = {
  require: ["loads by require", USE_IMPORT],
  "module.require": ["loads by module.require", USE_IMPORT],
  createRequire: ["loads by createRequire", USE_IMPORT],
  "import.meta.require": ["loads by import.meta.require", USE_IMPORT],
  "import-equals": ["loads by import-equals", USE_IMPORT],
  [UNRESOLVED_IMPORT_FORM]: [
    "import() of a path that is no string literal",
    "write the path as a string literal",
  ],
  [UNRESOLVED_REQUIRE_FORM]: [
    "require() of a path that is no relative or package literal",
    "use an import with the path as a string literal",
  ],
  [REQUIRE_VALUE_FORM]: ["uses of require or createRequire other than a plain call", USE_IMPORT],
};

/** One line of `loads.jsonl`. */
type LoadEntry = CallerLoad | CallerEdge;

export interface CallerLists {
  /** For each scope, whether `recorded.txt` holds the line of its first recording. */
  readonly recorded: ByScope<boolean>;
  /** The list of each caller that has a file, by the name of the file. */
  readonly targets: ReadonlyMap<string, ListRead<string>>;
  readonly loads: ListRead<LoadEntry>;
  /** Why a recorded inner edge of a caller stays. */
  readonly reasons: ReasonsRead;
}

const NO_LOADS: ListRead<LoadEntry> = { entries: [], defects: [], unreadable: false };

/** The path of the list of a caller. */
export function callerListPath(caller: string): string {
  return `${CALLERS_DIR}/${caller}${CALLER_LIST_SUFFIX}`;
}

function serializeLoad(entry: LoadEntry): string {
  return "form" in entry
    ? JSON.stringify({ file: entry.file, form: entry.form, count: entry.count })
    : JSON.stringify({ file: entry.file, target: entry.target });
}

/** The identity of a line: its file and its form or target; a count is no part of it. */
function loadIdentity(entry: LoadEntry): string {
  return "form" in entry
    ? `${entry.file}\u0000form\u0000${entry.form}`
    : `${entry.file}\u0000target\u0000${entry.target}`;
}

function compareLoads(a: LoadEntry, b: LoadEntry): number {
  return compareCodeUnits(loadIdentity(a), loadIdentity(b));
}

function parseLoad(line: string): LoadEntry | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const { file, form, count, target } = value as Record<string, unknown>;
  if (typeof file !== "string" || file === "") return null;
  let entry: LoadEntry;
  if (typeof target === "string" && target !== "") {
    entry = { file, target };
  } else if (
    typeof form === "string" &&
    Object.hasOwn(FORMS, form) &&
    typeof count === "number" &&
    Number.isSafeInteger(count) &&
    count > 0
  ) {
    entry = { file, form: form as CountedForm, count };
  } else {
    return null;
  }
  // The canonical text is the only form: another key, order or space makes it no entry.
  return serializeLoad(entry) === line ? entry : null;
}

function parseTarget(line: string): string | null {
  return isCorePath(line) && isSourcePath(line) ? line : null;
}

/** Read the lists of a store, tolerantly. */
export function readCallerLists(store: BoundariesStore): CallerLists {
  const targets = new Map<string, ListRead<string>>();
  for (const [path, raw] of store.raw) {
    if (!path.endsWith(CALLER_LIST_SUFFIX) || !isCallerListPath(path)) continue;
    const caller = path.slice(CALLERS_DIR.length + 1, -CALLER_LIST_SUFFIX.length);
    targets.set(
      caller,
      readList(raw, parseTarget, (line) => line, "source file under src/core"),
    );
  }
  const loads = store.raw.get(CALLER_LOADS_PATH);
  return {
    recorded: {
      flatRoots: store.recorded.lines.includes(CALLERS_FLAT_LINE),
      units: store.recorded.lines.includes(CALLERS_UNITS_LINE),
    },
    targets,
    loads: loads === undefined ? NO_LOADS : readList(loads, parseLoad, loadIdentity, "entry"),
    reasons: readReasons(store.raw.get(CALLER_REASONS_PATH)),
  };
}

/** Whether the lists hold the scope of a target. */
function recordsTarget({ recorded }: CallerLists, target: string): boolean {
  return isFlatTarget(target) ? recorded.flatRoots : recorded.units;
}

/** The lists of the base and every path it holds. */
export interface CallersBase extends CallerLists {
  readonly inventory: ReadonlySet<string>;
  /** Where the targets the base lacks come from. */
  readonly origins: CallerOrigins;
}

/** What the lists of a run are compared with. */
export interface CallersInputs {
  readonly analysis: CallerAnalysis;
  readonly tree: CallerLists;
  /** Every path of the tree the gate reads. */
  readonly inventory: ReadonlySet<string>;
  /** Only with a base. */
  readonly base: CallersBase | null;
}

function finding(cls: FindingClass, path: string, detail: string, target?: string): Finding {
  return target === undefined
    ? { class: cls, rule: RULE, path, detail }
    : { class: cls, rule: RULE, path, target, detail };
}

/** The defects of form of the lists of the tree. */
export function callerDefects(inputs: CallersInputs): Finding[] {
  const findings: Finding[] = [];
  const malformed = (path: string, { defects, unreadable }: ListRead<unknown>): void => {
    for (const defect of defects) {
      const detail = `${defect}; ${unreadable ? RESTORE : UPDATE}`;
      findings.push({ class: "malformed", rule: null, path, detail });
    }
  };
  for (const [caller, list] of inputs.tree.targets) malformed(callerListPath(caller), list);
  malformed(CALLER_LOADS_PATH, inputs.tree.loads);
  const { reasons } = inputs.tree;
  for (const defect of reasons.defects) {
    const detail = `${defect}; ${reasons.unreadable ? REASON_FORM : UPDATE}`;
    findings.push({ class: "malformed", rule: null, path: CALLER_REASONS_PATH, detail });
  }
  return findings;
}

/** Whether a list of the tree holds a line the update cannot read. */
export function callersUnreadable(inputs: CallersInputs): boolean {
  return (
    inputs.tree.loads.unreadable ||
    inputs.tree.reasons.unreadable ||
    [...inputs.tree.targets.values()].some((l) => l.unreadable)
  );
}

/** The files outside declared modules each caller takes a name of. */
function takenTargets(analysis: CallerAnalysis): Map<string, Set<string>> {
  const taken = new Map(analysis.names.map((name) => [name, new Set<string>()]));
  for (const { caller, target } of analysis.targets) {
    taken.get(caller)!.add(target);
  }
  return taken;
}

function currentLoads(analysis: CallerAnalysis): LoadEntry[] {
  return [...analysis.loads, ...analysis.edges].toSorted(compareLoads);
}

/** What a line records: its count, one for an edge, nothing for a line that is not there. */
function countOfLine(entry: LoadEntry | undefined): number {
  if (entry === undefined) return 0;
  return "form" in entry ? entry.count : 1;
}

/**
 * The counts of the base that follow a moved file, by the identity of
 * the line at the new path. The old file is gone, and exactly one file
 * the base lacks, of the same caller, holds the form with the same
 * count: so no count is split, summed or doubled.
 */
function movedLoads({ analysis, inventory, base }: CallersInputs): Map<string, CallerLoad> {
  const moved = new Map<string, CallerLoad>();
  if (base === null) return moved;
  for (const old of base.loads.entries) {
    if (!("form" in old) || inventory.has(old.file)) continue;
    const heirs = analysis.loads.filter(
      ({ file, form, count }) =>
        form === old.form &&
        count === old.count &&
        callerOf(file) === callerOf(old.file) &&
        !base.inventory.has(file),
    );
    if (heirs.length === 1) moved.set(loadIdentity(heirs[0]!), old);
  }
  return moved;
}

function remedy(owner: string | null): string {
  return owner === null
    ? "no module of the catalogue owns it; have the name added to the door of the module that should"
    : `use the door of ${owner}, its owner, or have the name added there`;
}

/** What no list can hold: code nothing reads, imports of code that is no caller's own, and two callers of one name. */
function forbiddenFindings(analysis: CallerAnalysis): Finding[] {
  return [
    ...analysis.forbidden.map(({ file, target }) =>
      finding(
        "forbidden",
        file,
        PACKAGES.test(target)
          ? "a path into node_modules; import the package by its name"
          : "a caller imports no code of this directory; move the shared code behind the door of a module",
        target,
      ),
    ),
    ...analysis.unread.map((path) =>
      finding("forbidden", path, "code in a file the gate does not read; let its name end in .ts"),
    ),
    ...analysis.ambiguous.map((name) =>
      finding(
        "forbidden",
        `src/${name}`,
        `the entry unit has the name of the caller ${name}; name it otherwise`,
      ),
    ),
  ];
}

/** Where a target comes from that a list of the tree or of the base lacks. */
function originOf({ base }: CallersInputs, caller: string, target: string): Origin {
  return base !== null && recordsTarget(base, target)
    ? base.origins.target(caller, target)
    : { accepted: false, why: "" };
}

/** The end of a refusal: why no line may follow, when the names tell it, and what to do. */
function refusal(why: string, instead: string): string {
  return why === "" ? instead : `${why}; ${instead}`;
}

function targetFindings(inputs: CallersInputs): Finding[] {
  const { analysis, tree } = inputs;
  const findings: Finding[] = [];
  for (const { caller, file, target, through } of analysis.targets) {
    if (!recordsTarget(tree, target)) continue;
    if (tree.targets.get(caller)?.entries.includes(target)) continue;
    const via = through.length === 0 ? "" : `, reached through ${through.join(", ")}`;
    const origin = originOf(inputs, caller, target);
    const next = origin.accepted
      ? `${origin.from}; ${UPDATE}`
      : refusal(origin.why, remedy(analysis.ownerOf(target)));
    findings.push(
      finding("new", file, `the list of ${caller} does not hold this file${via}; ${next}`, target),
    );
  }
  return findings;
}

/** The imports past a door that a declaration may not record, and the `require` forms none may. */
function doorFindings({ analysis, base }: CallersInputs): Finding[] {
  const findings: Finding[] = [];
  for (const edge of base?.recorded.units ? analysis.innerEdges : []) {
    const module = base!.origins.newModuleOf(edge.target);
    const origin = module === null ? null : base!.origins.inner(edge);
    if (module === null || origin === null || origin.accepted) continue;
    const next = refusal(origin.why, `import ${doorOf(module)} instead`);
    findings.push({
      class: "new",
      rule: "D1",
      path: edge.file,
      target: edge.target,
      detail: `the declaration of ${module} records for a caller only what it took before; ${next}`,
    });
  }
  for (const { file, target, module, door } of analysis.pastDoors) {
    const detail = `a require past the door of ${module}; import ${door} instead`;
    findings.push(finding("new", file, detail, target));
  }
  return findings;
}

/** What to do about a count that is not recorded for its file. */
function loadRemedy(
  load: CallerLoad,
  moved: ReadonlyMap<string, CallerLoad>,
  left: ReadonlyArray<CallerLoad>,
): string {
  const from = moved.get(loadIdentity(load));
  if (from !== undefined) return `the count of ${from.file} moves here; ${UPDATE}`;
  const [, instead] = FORMS[load.form];
  const files = left
    .filter(({ file, form }) => form === load.form && callerOf(file) === callerOf(load.file))
    .map(({ file }) => file);
  if (files.length === 0) return instead;
  return (
    `the count of ${files.join(", ")} is bound to the recorded path and moves only with the whole file; ` +
    `keep the load there, or ${instead}`
  );
}

function loadFindings(inputs: CallersInputs): Finding[] {
  const { analysis, tree, base } = inputs;
  const findings: Finding[] = [];
  const moved = movedLoads(inputs);
  const listed = new Map(tree.loads.entries.map((entry) => [loadIdentity(entry), entry]));
  const current = new Map(currentLoads(analysis).map((entry) => [loadIdentity(entry), entry]));
  /** The recorded counts their files no longer reach. */
  const left = (base?.recorded.flatRoots ? base : tree).loads.entries.filter(
    (entry): entry is CallerLoad =>
      "form" in entry && entry.count > countOfLine(current.get(loadIdentity(entry))),
  );
  for (const [id, entry] of current) {
    const recorded = countOfLine(listed.get(id));
    if (countOfLine(entry) <= recorded) continue;
    findings.push(
      "form" in entry
        ? finding(
            "new",
            entry.file,
            `${entry.count} ${FORMS[entry.form][0]}, ${recorded} recorded; ${loadRemedy(entry, moved, left)}`,
          )
        : finding(
            "new",
            entry.file,
            "an import from another caller that is not recorded; move the shared code below the callers",
            entry.target,
          ),
    );
  }
  for (const [id, entry] of listed) {
    const now = countOfLine(current.get(id));
    if (countOfLine(entry) <= now) continue;
    findings.push(
      finding(
        "stale",
        CALLER_LOADS_PATH,
        `the line ${serializeLoad(entry)} records ${countOfLine(entry)}, the tree holds ${now}; ${UPDATE}`,
      ),
    );
  }
  return findings;
}

function staleTargets({ analysis, tree }: CallersInputs): Finding[] {
  const findings: Finding[] = [];
  const taken = takenTargets(analysis);
  for (const [caller, list] of tree.targets) {
    const path = callerListPath(caller);
    const current = taken.get(caller);
    if (current === undefined) {
      findings.push({
        class: "malformed",
        rule: null,
        path,
        detail: `${caller} is no caller of the tree; ${UPDATE}`,
      });
      continue;
    }
    for (const target of list.entries) {
      if (current.has(target)) continue;
      findings.push(finding("stale", path, `${caller} takes no name of it; ${UPDATE}`, target));
    }
  }
  return findings;
}

function grownFindings(inputs: CallersInputs): Finding[] {
  const { analysis, tree, base } = inputs;
  if (base === null) return [];
  const findings: Finding[] = [];
  for (const [caller, list] of tree.targets) {
    const before = new Set(base.targets.get(caller)?.entries);
    for (const target of list.entries) {
      if (before.has(target) || !recordsTarget(base, target)) continue;
      const origin = originOf(inputs, caller, target);
      if (origin.accepted) continue;
      const next = refusal(origin.why, `remove it; ${remedy(analysis.ownerOf(target))}`);
      findings.push(
        finding("grown", callerListPath(caller), `the base lacks this line; ${next}`, target),
      );
    }
  }
  if (!base.recorded.flatRoots) return findings;
  const before = new Map<string, LoadEntry>([
    ...base.loads.entries.map((entry): [string, LoadEntry] => [loadIdentity(entry), entry]),
    ...movedLoads(inputs),
  ]);
  for (const entry of tree.loads.entries) {
    const allowed = countOfLine(before.get(loadIdentity(entry)));
    if (countOfLine(entry) <= allowed) continue;
    findings.push(
      finding(
        "grown",
        CALLER_LOADS_PATH,
        `the line ${serializeLoad(entry)} records ${countOfLine(entry)}, the base allows ${allowed}; ${RESTORE}, and ${USE_IMPORT}`,
      ),
    );
  }
  return findings;
}

/** The findings of rule D7; a missing recording line is the gate's own finding. */
export function callerFindings(inputs: CallersInputs): Finding[] {
  return [
    ...callerDefects(inputs),
    ...forbiddenFindings(inputs.analysis),
    ...targetFindings(inputs),
    ...doorFindings(inputs),
    ...(inputs.tree.recorded.flatRoots ? loadFindings(inputs) : []),
    ...staleTargets(inputs),
    ...reasonFindings(inputs.tree.reasons, inputs.analysis.innerEdges, inputs.inventory, UPDATE),
    ...grownFindings(inputs),
  ];
}

/**
 * The files the update writes under `boundaries/callers/`. Without the
 * recording line of a scope in the tree and in the base they hold what the
 * callers take of it now; with it in either, only the lines that still
 * apply, the targets the base accounts for and the counts that follow a
 * moved file.
 */
export function updatedCallers(inputs: CallersInputs): Map<string, string> {
  const { analysis, tree, base } = inputs;
  const first = !tree.recorded.flatRoots && !(base?.recorded.flatRoots ?? false);
  const firstOf = (target: string): boolean =>
    !recordsTarget(tree, target) && (base === null || !recordsTarget(base, target));
  const files = new Map<string, string>();
  for (const [caller, taken] of takenTargets(analysis)) {
    const listed = new Set(tree.targets.get(caller)?.entries);
    const lines = [...taken].filter(
      (target) =>
        listed.has(target) || firstOf(target) || originOf(inputs, caller, target).accepted,
    );
    if (lines.length > 0) {
      files.set(callerListPath(caller), joinLines(lines.toSorted(compareCodeUnits)));
    }
  }
  const listed = new Map(tree.loads.entries.map((entry) => [loadIdentity(entry), entry]));
  const moved = movedLoads(inputs);
  const loads = currentLoads(analysis).flatMap((entry): LoadEntry[] => {
    const id = loadIdentity(entry);
    if (first || moved.has(id)) return [entry];
    const old = listed.get(id);
    if (old === undefined) return [];
    return "form" in entry
      ? [{ ...entry, count: Math.min(entry.count, countOfLine(old)) }]
      : [entry];
  });
  if (loads.length > 0) files.set(CALLER_LOADS_PATH, joinLines(loads.map(serializeLoad)));
  const reasons = updatedReasons(tree.reasons, analysis.innerEdges, inputs.inventory);
  if (reasons !== null) files.set(CALLER_REASONS_PATH, reasons);
  return files;
}

/** One line per caller that the gate prints after its verdict and never judges. */
export function callerSummary({ analysis }: CallersInputs): string {
  return joinLines(
    analysis.names.map((name) => {
      const { listedTargets, listedEdges } = analysis.figures[name]!;
      return (
        `callers ${name}: flat roots ${listedTargets.flatRoots} files, ${listedEdges.flatRoots} edges; ` +
        `units ${listedTargets.units} files, ${listedEdges.units} edges`
      );
    }),
  );
}
