/**
 * The gate and the update of rule B1.
 *
 * The gate compares the breach records of the tree with the baseline
 * under `boundaries/` and, with a base, the baseline with that of the
 * base. The update rewrites the baseline so that it only loses entries,
 * apart from the first recording of a rule and the entries that follow
 * a moved file. Both read the same inputs, built once per run by
 * `gateInputs`, and pair successors with the same function.
 */

import { mkdirSync, readdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { BaseSnapshot } from "./base.ts";
import { collectBreaches } from "./breaches.ts";
import {
  callerDefects,
  callerFindings,
  callersUnreadable,
  readCallerLists,
  UPDATE,
  updatedCallers,
  type CallersInputs,
} from "./caller-lists.ts";
import { CallerOrigins } from "./caller-origins.ts";
import { analyseCallers, CallerFactsCollector, outsideErrors } from "./callers.ts";
import { CATALOGUE_PATH, readCatalogue, type Catalogue } from "./catalogue.ts";
import { cutsFindings, readCuts, updatedCuts, type CutsInputs } from "./cuts.ts";
import { analyseDeclared, declaredSuccession, type DeclaredAnalysis } from "./declared.ts";
import {
  BASELINE_DIR,
  baselinePathOfUnit,
  compareEntries,
  ENFORCED_RULES,
  entryUnit,
  identityOf,
  serializeEntry,
  shapeOf,
} from "./entries.ts";
import { buildGraph, type BuildGraphOptions } from "./graph.ts";
import { plannedModules, proposals } from "./planned.ts";
import {
  CALLERS_FLAT_LINE,
  CALLERS_UNITS_LINE,
  CUTS_LINE,
  isCallersLine,
  isPermanentLine,
  lineOfEntry,
  moduleOfLine,
  ruleLine,
  ruleOfRecordedLine,
} from "./recording.ts";
import { SourceFactsCollector } from "./source-facts.ts";
import {
  CALLERS_DIR,
  CUTS_PATH,
  joinLines,
  parseStore,
  readStore,
  RECORDED_PATH,
  storeEntries,
  storeUnreadable,
  UNSUPPORTED_ENTRY_DEFECT,
  type BoundariesStore,
} from "./store.ts";
import {
  inventorySuccession,
  matchSuccessors,
  type Movable,
  type Succession,
} from "./successors.ts";
import {
  compareCodeUnits,
  EMPTY_POLICY,
  isMissingDirectoryError,
  type Breach,
  type BoundaryPolicy,
  type GraphError,
  type ModuleGraph,
} from "./types.ts";

/** The classes of a finding. */
export type FindingClass =
  | "error"
  | "unrecorded"
  | "malformed"
  | "new"
  | "stale"
  | "grown"
  | "forbidden";

export interface Finding {
  readonly class: FindingClass;
  /** The rule id, or `null` where the finding has none. */
  readonly rule: string | null;
  readonly path: string;
  readonly target?: string;
  readonly detail: string;
}

/** The one line of a finding: `<class> <rule or -> <path>[ -> <target>]: <detail>`. */
export function renderFinding(finding: Finding): string {
  const target = finding.target === undefined ? "" : ` -> ${finding.target}`;
  return `${finding.class} ${finding.rule ?? "-"} ${finding.path}${target}: ${finding.detail}`;
}

/** Everything one run of the gate or the update reads. */
export interface GateInputs {
  readonly root: string;
  readonly graph: ModuleGraph;
  readonly catalogue: Catalogue | null;
  readonly catalogueError: string | null;
  readonly policy: BoundaryPolicy;
  /** The breach records the baseline is compared with. */
  readonly breaches: ReadonlyArray<Breach>;
  readonly store: BoundariesStore;
  readonly base: { readonly snapshot: BaseSnapshot; readonly store: BoundariesStore } | null;
  /** The paths of the tree an entry can name. */
  readonly inventory: ReadonlySet<string>;
  /** Declared modules and shims; `null` when the catalogue cannot be read. */
  readonly declared: DeclaredAnalysis | null;
  /** The lines `recorded.txt` must hold. */
  readonly requiredLines: ReadonlySet<string>;
  /** The cut list and the proposals; `null` when the catalogue cannot be read. */
  readonly cuts: CutsInputs | null;
  /** What the callers take and their lists; `null` when the catalogue cannot be read. */
  readonly callers: CallersInputs | null;
  /**
   * The import errors of the hooks and plugins. Kept apart from those of the
   * graph: the gate and the report refuse them, a measurement does not.
   */
  readonly callerErrors: ReadonlyArray<GraphError>;
  /** The move mapping of `--plan`: a moved path succeeds only its mapped destination. */
  readonly plan: ReadonlyMap<string, string> | null;
}

/** What a caller also reads of every parsed file, through the same pass that builds the graph. */
export type FileVisitor = NonNullable<BuildGraphOptions["visit"]>;

/** Build the graph, the policy and the stores once; `visit` also sees every parsed file. */
export function gateInputs(
  root: string,
  base: BaseSnapshot | null,
  visit?: FileVisitor,
  plan: ReadonlyMap<string, string> | null = null,
): GateInputs {
  const collector = new SourceFactsCollector();
  const callerFacts = new CallerFactsCollector();
  const read = readCatalogue(root);
  const graph = buildGraph(root, {
    visit: (path, sourceFile, text) => {
      collector.visit(path, sourceFile, text);
      callerFacts.visit(path, sourceFile);
      visit?.(path, sourceFile, text);
    },
  });
  const catalogue = "catalogue" in read ? read.catalogue : null;
  const baseStore = base === null ? null : parseStore(base.files);
  const planned = catalogue === null ? null : plannedModules(graph, catalogue);
  const declaredBase =
    base === null || baseStore === null
      ? null
      : { inventory: base.inventory, modules: recordedModules(baseStore) };
  const declared =
    catalogue === null || planned === null
      ? null
      : analyseDeclared(root, graph, collector.facts, catalogue, planned.moduleOf, declaredBase);
  const policy = declared === null ? EMPTY_POLICY : declared.policy;
  const breaches =
    declared === null
      ? []
      : [
          ...collectBreaches(graph, policy).filter(
            (breach) => !(breach.rule === "D2" && declared.doors.has(breach.file)),
          ),
          ...declared.records,
        ].toSorted(compareEntries);
  const store = readStore(root);
  const partial: GateInputs = {
    root,
    graph,
    catalogue,
    catalogueError: "error" in read ? read.error : null,
    policy,
    breaches,
    store,
    base: base === null || baseStore === null ? null : { snapshot: base, store: baseStore },
    inventory: new Set([...graph.treeFiles, ...graph.importers]),
    declared,
    requiredLines: new Set([
      ...ENFORCED_RULES.map(ruleLine),
      CUTS_LINE,
      CALLERS_FLAT_LINE,
      CALLERS_UNITS_LINE,
      ...(declared?.lines ?? []),
    ]),
    cuts: null,
    callers: null,
    callerErrors: outsideErrors(root, graph, callerFacts),
    plan,
  };
  if (planned === null || declared === null) return partial;
  const analysis = analyseCallers(root, graph, callerFacts, {
    declared: new Set(declared.modules.map((module) => module.name)),
    shims: declared.shims,
    records: declared.records,
    moduleOf: planned.moduleOf,
  });
  let successors: ReadonlyMap<string, Breach> | null = null;
  /** Whether an edge follows an entry of the base; the pairs are made only when one is asked for. */
  const inherits = (edge: Breach): boolean => {
    successors ??= successorsOf(partial);
    return successors.has(identityOf(edge));
  };
  const callersBase = baseStore === null ? null : readCallerLists(baseStore);
  return {
    ...partial,
    cuts: {
      proposals: proposals(graph, planned.moduleOf, planned.order),
      tree: readCuts(store),
      treeLines: new Set(store.recorded.lines),
      base:
        baseStore === null
          ? null
          : { cuts: readCuts(baseStore), lines: new Set(baseStore.recorded.lines) },
      succession: successionOf(partial),
    },
    callers: {
      analysis,
      tree: readCallerLists(store),
      inventory: partial.inventory,
      base:
        base === null || baseStore === null || callersBase === null
          ? null
          : {
              ...callersBase,
              inventory: base.inventory,
              origins: new CallerOrigins({
                root,
                analysis,
                snapshot: base,
                lists: callersBase.targets,
                store: baseStore,
                inherits,
              }),
            },
    },
  };
}

/** The modules the `module` lines of a store name. */
function recordedModules(store: BoundariesStore): Set<string> {
  const names = store.recorded.lines.map(moduleOfLine);
  return new Set(names.filter((name): name is string => name !== null));
}

/** Lines of the tree whose module is no longer declared or whose path is no longer a shim. */
function obsoleteLines(inputs: GateInputs): string[] {
  if (inputs.declared === null) return [];
  return inputs.store.recorded.lines.filter(
    (line) => !isPermanentLine(line) && !inputs.requiredLines.has(line),
  );
}

/** What a finding on an import error of a hook or a plugin says to do. */
const CALLER_ERROR_REMEDY = "; write the path of a file of the repository, with its extension";

function errorFindings(inputs: GateInputs): Finding[] {
  const finding = (error: GraphError, remedy = ""): Finding => ({
    class: "error",
    rule: null,
    path: error.file,
    detail: `${error.code} ${error.detail}${remedy}`,
  });
  const findings: Finding[] = [
    ...inputs.graph.errors.map((error) => finding(error)),
    ...inputs.callerErrors.map((error) => finding(error, CALLER_ERROR_REMEDY)),
  ];
  if (inputs.catalogueError !== null) {
    findings.push({
      class: "error",
      rule: null,
      path: CATALOGUE_PATH,
      detail: inputs.catalogueError,
    });
  }
  return findings;
}

/** The next step a finding on a recording line of rule D7 names. */
function lineRemedy(line: string): string {
  return isCallersLine(line) ? `; ${UPDATE}` : "";
}

function malformedFindings(store: BoundariesStore): Finding[] {
  const findings: Finding[] = [];
  const malformed = (path: string, detail: string): void => {
    findings.push({ class: "malformed", rule: null, path, detail });
  };
  for (const defect of store.recorded.defects) malformed(RECORDED_PATH, defect);
  for (const file of store.baselineFiles) {
    for (const defect of file.defects) malformed(file.path, defect);
  }
  const remedy = (path: string): string =>
    path.startsWith(`${CALLERS_DIR}/`) ? "; remove it" : "";
  for (const path of store.unknownFiles) {
    malformed(path, `is no file of boundaries/${remedy(path)}`);
  }
  for (const path of store.unsupportedPaths) {
    malformed(path, `${UNSUPPORTED_ENTRY_DEFECT}${remedy(path)}`);
  }
  return findings;
}

function breachFinding(cls: FindingClass, breach: Breach, detail: string): Finding {
  return breach.form === "edge"
    ? { class: cls, rule: breach.rule, path: breach.file, target: breach.target, detail }
    : { class: cls, rule: breach.rule, path: breach.file, detail };
}

interface Movement extends Movable {
  readonly breach: Breach;
}

function movable(breach: Breach): Movement {
  return {
    breach,
    group: `${breach.rule}\u0000${shapeOf(breach)}`,
    file: breach.file,
    target: breach.form === "edge" ? breach.target : null,
    external: breach.form === "edge" && breach.external,
    count: breach.form === "count" ? breach.count : null,
  };
}

/** Rules whose entries never follow a moved file. */
const FIXED_RULES: ReadonlySet<string> = new Set(["L4"]);

/**
 * Succession with a move plan on top: a moved path succeeds only its
 * mapped destination, by the mapping alone and never by catalogue
 * successors, and a destination succeeds no other path.
 */
function planSuccession(plan: ReadonlyMap<string, string>): Succession {
  return {
    exact: (oldPath, newPath) => oldPath === newPath || plan.get(oldPath) === newPath,
    succeeds: (oldPath, newPath) => oldPath === newPath || plan.get(oldPath) === newPath,
  };
}

/** The succession of a run with a base. */
export function successionOf(inputs: GateInputs): Succession | null {
  if (inputs.base === null) return null;
  const inner = inventorySuccession(inputs.inventory, inputs.base.snapshot.inventory);
  const declared = inputs.declared === null ? inner : declaredSuccession(inner, inputs.declared);
  return inputs.plan === null ? declared : planSuccession(inputs.plan);
}

/**
 * The predecessor entry of the base each current breach inherits, by
 * the identity of the breach. Only entries whose recording line the base
 * holds take part.
 */
export function successorsOf(inputs: GateInputs): Map<string, Breach> {
  const succession = successionOf(inputs);
  if (inputs.base === null || succession === null) return new Map();
  const baseLines = new Set(inputs.base.store.recorded.lines);
  const baseEntries = storeEntries(inputs.base.store).filter((entry) =>
    baseLines.has(lineOfEntry(entry)),
  );
  const baseIds = new Set(baseEntries.map(identityOf));
  const current = new Set(inputs.breaches.map(identityOf));
  const vanished = baseEntries
    .filter((entry) => !current.has(identityOf(entry)) && !FIXED_RULES.has(entry.rule))
    .map(movable);
  const fresh = inputs.breaches
    .filter((breach) => !baseIds.has(identityOf(breach)) && !FIXED_RULES.has(breach.rule))
    .map(movable);
  const pairs = matchSuccessors(vanished, fresh, succession);
  return new Map([...pairs].map(([item, old]) => [identityOf(item.breach), old.breach]));
}

function countOf(breach: Breach): number {
  return breach.form === "count" ? breach.count : 0;
}

/** The findings of the gate, sorted. */
export function checkFindings(inputs: GateInputs): Finding[] {
  const findings: Finding[] = [
    ...errorFindings(inputs),
    ...malformedFindings(inputs.store),
    ...(inputs.declared?.findings ?? []),
    ...(inputs.cuts === null ? [] : cutsFindings(inputs.cuts)),
    ...(inputs.callers === null ? [] : callerFindings(inputs.callers)),
  ];
  const treeLines = new Set(inputs.store.recorded.lines);

  for (const line of obsoleteLines(inputs)) {
    findings.push({
      class: "stale",
      rule: ruleOfRecordedLine(line),
      path: RECORDED_PATH,
      detail: `the line "${line}" names no declared module or validated shim`,
    });
  }
  for (const line of inputs.requiredLines) {
    if (!treeLines.has(line)) {
      findings.push({
        class: "unrecorded",
        rule: ruleOfRecordedLine(line),
        path: RECORDED_PATH,
        detail: `no line "${line}"${lineRemedy(line)}`,
      });
    }
  }

  const entries = new Map(storeEntries(inputs.store).map((entry) => [identityOf(entry), entry]));
  const breaches = new Map(inputs.breaches.map((breach) => [identityOf(breach), breach]));
  for (const [id, breach] of breaches) {
    if (!treeLines.has(lineOfEntry(breach))) continue;
    const entry = entries.get(id);
    if (entry === undefined) findings.push(breachFinding("new", breach, "no entry"));
    else if (countOf(breach) > countOf(entry)) {
      findings.push(
        breachFinding(
          "new",
          breach,
          `${countOf(breach)} breaches, the entry records ${countOf(entry)}`,
        ),
      );
    }
  }
  for (const [id, entry] of entries) {
    const breach = breaches.get(id);
    if (breach === undefined) findings.push(breachFinding("stale", entry, "no breach"));
    else if (countOf(entry) > countOf(breach)) {
      findings.push(
        breachFinding(
          "stale",
          entry,
          `records ${countOf(entry)}, the file holds ${countOf(breach)}`,
        ),
      );
    }
  }

  findings.push(...grownFindings(inputs, entries));
  return sortFindings(findings);
}

function grownFindings(inputs: GateInputs, entries: ReadonlyMap<string, Breach>): Finding[] {
  if (inputs.base === null || !inputs.base.store.recorded.exists) return [];
  const findings: Finding[] = [];
  const treeLines = new Set(inputs.store.recorded.lines);
  const baseLines = new Set(inputs.base.store.recorded.lines);
  for (const line of baseLines) {
    if (isPermanentLine(line) && !treeLines.has(line)) {
      findings.push({
        class: "grown",
        rule: ruleOfRecordedLine(line),
        path: RECORDED_PATH,
        detail: `the base holds the line "${line}"${lineRemedy(line)}`,
      });
    }
  }
  const baseEntries = new Map(
    storeEntries(inputs.base.store).map((entry) => [identityOf(entry), entry]),
  );
  const successors = successorsOf(inputs);
  for (const [id, entry] of entries) {
    if (!baseLines.has(lineOfEntry(entry))) continue;
    const before = baseEntries.get(id) ?? successors.get(id);
    if (before === undefined) {
      findings.push(breachFinding("grown", entry, "the base holds no entry it follows from"));
    } else if (countOf(entry) > countOf(before)) {
      findings.push(
        breachFinding(
          "grown",
          entry,
          `records ${countOf(entry)}, the base allows ${countOf(before)}`,
        ),
      );
    }
  }
  return findings;
}

/** Sort findings by their rendered line, in code unit order. */
export function sortFindings(findings: ReadonlyArray<Finding>): Finding[] {
  return findings.toSorted((a, b) => compareCodeUnits(renderFinding(a), renderFinding(b)));
}

/** The baseline the update writes: the lines of `recorded.txt` and the entries, each once. */
export interface UpdatedBaseline {
  readonly lines: ReadonlyArray<string>;
  readonly entries: ReadonlyArray<Breach>;
}

function capped(breach: Breach, ...limits: ReadonlyArray<Breach | undefined>): Breach {
  if (breach.form !== "count") return breach;
  let count = breach.count;
  for (const limit of limits) if (limit?.form === "count") count = Math.min(count, limit.count);
  return { ...breach, count };
}

/** What the update writes, from the inputs of a run that can be updated. */
export function updatedBaseline(inputs: GateInputs): UpdatedBaseline {
  const obsolete = new Set(obsoleteLines(inputs));
  const treeLines = new Set(inputs.store.recorded.lines.filter((line) => !obsolete.has(line)));
  const lines = new Set(treeLines);
  // A line the base holds is restored, never recorded again from the current breaches.
  const baseLines = new Set(inputs.base?.store.recorded.lines ?? []);
  const first = new Set<string>();
  for (const line of inputs.requiredLines) {
    if (!treeLines.has(line)) {
      lines.add(line);
      if (!baseLines.has(line)) first.add(line);
    }
  }
  const entries = new Map(storeEntries(inputs.store).map((entry) => [identityOf(entry), entry]));
  const successors = successorsOf(inputs);
  const written: Breach[] = [];
  for (const breach of inputs.breaches) {
    const line = lineOfEntry(breach);
    if (first.has(line)) {
      written.push(breach);
      continue;
    }
    if (!lines.has(line)) continue;
    const id = identityOf(breach);
    const entry = entries.get(id);
    const predecessor = successors.get(id);
    if (entry !== undefined) written.push(capped(breach, entry, predecessor));
    else if (predecessor !== undefined) written.push(capped(breach, predecessor));
  }
  return {
    lines: [...lines].toSorted(compareCodeUnits),
    entries: written.toSorted(compareEntries),
  };
}

/** The canonical files of an updated baseline, by repository-relative path. */
export function canonicalFiles(baseline: UpdatedBaseline): Map<string, string> {
  const byUnit = new Map<string, string[]>();
  for (const entry of baseline.entries) {
    const unit = entryUnit(entry)!;
    byUnit.set(unit, [...(byUnit.get(unit) ?? []), serializeEntry(entry)]);
  }
  const files = new Map<string, string>([[RECORDED_PATH, joinLines(baseline.lines)]]);
  for (const [unit, lines] of byUnit) files.set(baselinePathOfUnit(unit), joinLines(lines));
  return files;
}

function nativePath(root: string, path: string): string {
  return join(root, ...path.split("/"));
}

function removeEmptyDirectories(root: string, components: string[]): boolean {
  const dir = join(root, ...components);
  let empty = true;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && removeEmptyDirectories(root, [...components, entry.name])) continue;
    empty = false;
  }
  if (empty) rmdirSync(dir);
  return empty;
}

/**
 * Bring the files under `boundaries/` that the program owns to `files`:
 * delete every other one and the directories that leaves empty first, so
 * that a file or directory name that differs only in letter case is
 * replaced on every file system, then write each file whose bytes differ.
 * Returns the number of files written or deleted.
 */
export function writeFiles(
  root: string,
  current: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, string>,
): number {
  let changed = 0;
  for (const path of current.keys()) {
    if (!files.has(path)) {
      rmSync(nativePath(root, path));
      changed += 1;
    }
  }
  for (const dir of [BASELINE_DIR, CALLERS_DIR]) {
    try {
      removeEmptyDirectories(root, dir.split("/"));
    } catch (error) {
      // No such directory: nothing to remove. Any other failure stops the write.
      if (!isMissingDirectoryError(error)) throw error;
    }
  }
  for (const [path, text] of files) {
    if (current.get(path) === text) continue;
    const target = nativePath(root, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text, "utf8");
    changed += 1;
  }
  return changed;
}

/** The findings that keep the update from writing: errors and lines it cannot read. */
export function refusalFindings(inputs: GateInputs): Finding[] {
  const errors = errorFindings(inputs);
  const cutsUnreadable = inputs.cuts?.tree.unreadable ?? false;
  const listsUnreadable = inputs.callers !== null && callersUnreadable(inputs.callers);
  if (
    errors.length === 0 &&
    !storeUnreadable(inputs.store) &&
    !cutsUnreadable &&
    !listsUnreadable
  ) {
    return [];
  }
  const cuts = inputs.cuts === null ? [] : cutsFindings(inputs.cuts);
  return sortFindings([
    ...errors,
    ...malformedFindings(inputs.store),
    ...cuts.filter((finding) => finding.class === "malformed"),
    ...(inputs.callers === null ? [] : callerDefects(inputs.callers)),
  ]);
}

/** Every file the update writes under `boundaries/`, by repository-relative path. */
export function updatedFiles(inputs: GateInputs): Map<string, string> {
  const files = canonicalFiles(updatedBaseline(inputs));
  const cuts = inputs.cuts === null ? null : updatedCuts(inputs.cuts);
  if (cuts !== null) files.set(CUTS_PATH, cuts);
  if (inputs.callers !== null) {
    for (const [path, text] of updatedCallers(inputs.callers)) files.set(path, text);
  }
  return files;
}
