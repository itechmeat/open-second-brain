/**
 * Verification before writing for the `doors` command (design
 * Decision 3): the in-memory edits of one run are applied to a
 * rebuilt graph and checked with the declaration, direction and
 * cycle checks of the boundary gate. A new finding refuses the run,
 * apart from an orphaned `exceptions` entry, whose first importer
 * statement stays under `declaration` and recomputes.
 */

import { allowFindings } from "../boundaries/allow.ts";
import { EDGE_SET_NAMES, fileCycles } from "../boundaries/cycles.ts";
import type { DeclaredModule } from "../boundaries/declarations.ts";
import { directionFaults } from "../boundaries/directions.ts";
import { moduleOfPath } from "../boundaries/doors.ts";
import { renderFinding, type Finding } from "../boundaries/gate.ts";
import { exactFileExists } from "../boundaries/graph.ts";
import { collectImports } from "../boundaries/imports.ts";
import { moduleCycles } from "../boundaries/planned.ts";
import { collectProcessUses } from "../boundaries/process-uses.ts";
import { resolveSpecifier } from "../boundaries/resolve.ts";
import { validateShims, type ShimTargets } from "../boundaries/shims.ts";
import {
  HOOKS_PREFIX,
  isLoadTreePath,
  loadListing,
  type LoadEdge,
} from "../boundaries/load-points.ts";
import { doorOf, SourceFactsCollector, type SourceFacts } from "../boundaries/source-facts.ts";
import {
  compareCodeUnits,
  type ImportEdge,
  type ModuleGraph,
  type RawImport,
  type SourceFileFacts,
} from "../boundaries/types.ts";
import { SOURCE_PREFIX, unitOf } from "../boundaries/units.ts";
import {
  applyEdits,
  literalContent,
  parseSource,
  relativeSpecifier,
  resolvedPath,
  type SiteSpan,
} from "./syntax.ts";
import type {
  DoorsCandidate,
  DoorsKept,
  DoorsMock,
  DoorsRetargeted,
  EditCount,
  Refusal,
  Report,
} from "./types.ts";

/** One computed retarget of a `doors` run, before verification. */
export interface RetargetInternal {
  readonly importer: string;
  readonly line: number;
  readonly oldTarget: string;
  readonly target: string;
  readonly site: SiteSpan;
  readonly names: ReadonlyArray<string>;
}

/** Apply the retargets of one run to the texts of their importer files, in memory. */
export function editedTextsFor(
  retargets: ReadonlyArray<RetargetInternal>,
  texts: ReadonlyMap<string, string>,
): Map<string, string> {
  const byImporter = new Map<string, Array<{ start: number; end: number; text: string }>>();
  for (const retarget of retargets) {
    byImporter.set(retarget.importer, [
      ...(byImporter.get(retarget.importer) ?? []),
      {
        start: retarget.site.start,
        end: retarget.site.end,
        text: literalContent(
          relativeSpecifier(retarget.importer, retarget.target),
          retarget.site.quote,
        ),
      },
    ]);
  }
  const edited = new Map<string, string>();
  for (const [path, edits] of byImporter) {
    const text = texts.get(path);
    if (text !== undefined) edited.set(path, applyEdits(text, edits));
  }
  return edited;
}

/** What the checks read of one text: its imports and, of a source file, its facts. */
interface ReadText {
  readonly text: string;
  readonly imports: ReadonlyArray<RawImport>;
  readonly file: SourceFileFacts | null;
  readonly source: SourceFacts | null;
}

function readText(path: string, text: string): ReadText {
  const sourceFile = parseSource(path, text);
  const imports = collectImports(sourceFile);
  if (!path.startsWith(SOURCE_PREFIX)) {
    return { text, imports: imports.imports, file: null, source: null };
  }
  const uses = collectProcessUses(sourceFile);
  const collector = new SourceFactsCollector();
  collector.visit(path, sourceFile, text);
  return {
    text,
    imports: imports.imports,
    file: {
      path,
      unit: unitOf(path)!,
      imports: imports.imports,
      unresolvedDynamic: imports.unresolvedDynamic,
      loadingForms: imports.loadingForms,
      exportStars: imports.exportStars,
      uses: uses.uses,
      aliased: uses.aliased,
    },
    source: collector.facts.get(path)!,
  };
}

/**
 * The facts of texts held in memory, parsed once for as long as the text
 * of a path stays the same. One run that checks several states of a tree
 * shares one of these, so each state costs only what it changed.
 */
export class TextFacts {
  private readonly read = new Map<string, ReadText>();

  of(path: string, text: string): ReadText {
    const known = this.read.get(path);
    if (known !== undefined && known.text === text) return known;
    const read = readText(path, text);
    this.read.set(path, read);
    return read;
  }
}

/** The graph of the tree with the in-memory edits applied, rebuilt from the edited files. */
export function virtualGraph(
  graph: ModuleGraph,
  edited: ReadonlyMap<string, string>,
  root: string,
  read: TextFacts = new TextFacts(),
): ModuleGraph {
  if (edited.size === 0) return graph;
  const sourceSet = new Set(graph.files.map((file) => file.path));
  const exists = exactFileExists(root);
  const files = graph.files.map((file) => {
    const text = edited.get(file.path);
    return text === undefined ? file : read.of(file.path, text).file!;
  });
  const edges: ImportEdge[] = graph.edges.filter((edge) => !edited.has(edge.from));
  const importerEdges: ImportEdge[] = graph.importerEdges.filter((edge) => !edited.has(edge.from));
  for (const [path, text] of edited) {
    const isSource = sourceSet.has(path);
    const merged = new Map<
      string,
      {
        to: string;
        external: boolean;
        kinds: Set<ImportEdge["kinds"][number]>;
        forms: Set<ImportEdge["forms"][number]>;
        exportStar: boolean;
      }
    >();
    for (const raw of read.of(path, text).imports) {
      const resolution = resolveSpecifier(path, raw.specifier, sourceSet, exists);
      if ("error" in resolution) continue;
      if (!isSource && resolution.external) continue;
      const key = `${resolution.external ? 1 : 0}\u0000${resolution.to}`;
      const entry = merged.get(key) ?? {
        to: resolution.to,
        external: resolution.external,
        kinds: new Set<ImportEdge["kinds"][number]>(),
        forms: new Set<ImportEdge["forms"][number]>(),
        exportStar: false,
      };
      entry.kinds.add(raw.kind);
      entry.forms.add(raw.form);
      entry.exportStar ||= raw.exportStar;
      merged.set(key, entry);
    }
    for (const entry of merged.values()) {
      const edge: ImportEdge = {
        from: path,
        to: entry.to,
        external: entry.external,
        kinds: [...entry.kinds],
        forms: [...entry.forms],
        exportStar: entry.exportStar,
      };
      (isSource ? edges : importerEdges).push(edge);
    }
  }
  return { ...graph, files, edges, importerEdges };
}

export function factsWith(
  original: ReadonlyMap<string, SourceFacts>,
  edited: ReadonlyMap<string, string>,
  read: TextFacts = new TextFacts(),
): Map<string, SourceFacts> {
  const facts = new Map(original);
  for (const [path, text] of edited) {
    const fact = read.of(path, text).source;
    if (fact !== null) facts.set(path, fact);
  }
  return facts;
}

export function findingKey(finding: Finding): string {
  return `${finding.rule ?? ""}\u0000${finding.path}\u0000${finding.target ?? ""}`;
}

function statesOf(retargets: ReadonlyArray<RetargetInternal>): string[] {
  return retargets.map((entry) => `${entry.importer}:${entry.line}`);
}

function faultStatements(edge: ImportEdge, retargets: ReadonlyArray<RetargetInternal>): string[] {
  return statesOf(
    retargets.filter((entry) => entry.importer === edge.from && entry.target === edge.to),
  );
}

function cycleStatements(
  component: ReadonlyArray<string>,
  retargets: ReadonlyArray<RetargetInternal>,
  plannedOf: ReadonlyMap<string, string>,
): string[] {
  const members = new Set(component);
  const files = new Set(component);
  for (const [file, module] of plannedOf) {
    if (members.has(module)) files.add(file);
  }
  return statesOf(
    retargets.filter((entry) => files.has(entry.importer) && files.has(entry.target)),
  );
}

function findingStatements(
  finding: Finding,
  retargets: ReadonlyArray<RetargetInternal>,
  modules: ReadonlyArray<DeclaredModule>,
  declaredSet: ReadonlySet<string>,
): string[] {
  const module = modules.find((candidate) => candidate.path === finding.path);
  if (module !== undefined && finding.target !== undefined) {
    const inModule = retargets.filter(
      (entry) => moduleOfPath(entry.importer, declaredSet) === module.name,
    );
    const toTarget = inModule.filter(
      (entry) => moduleOfPath(entry.target, declaredSet) === finding.target,
    );
    if (toTarget.length > 0) return statesOf(toTarget);
    const fromTarget = retargets.filter(
      (entry) => moduleOfPath(entry.oldTarget, declaredSet) === finding.target,
    );
    if (fromTarget.length > 0) return statesOf(fromTarget);
    if (inModule.length > 0) return statesOf(inModule);
  }
  return statesOf(retargets);
}

/** Sort retargets by importer, line and old target. */
export function sortRetargets(retargets: RetargetInternal[]): RetargetInternal[] {
  return retargets.toSorted(
    (a, b) =>
      compareCodeUnits(a.importer, b.importer) ||
      a.line - b.line ||
      compareCodeUnits(a.oldTarget, b.oldTarget),
  );
}

/** Sort kept statements by importer, line and old target. */
export function sortKept(kept: DoorsKept[]): DoorsKept[] {
  return kept.toSorted(
    (a, b) =>
      compareCodeUnits(a.importer, b.importer) ||
      a.line - b.line ||
      compareCodeUnits(a.oldTarget, b.oldTarget),
  );
}

export function isNewComponent(
  component: ReadonlyArray<string>,
  before: ReadonlyArray<ReadonlyArray<string>>,
): boolean {
  return !before.some((other) => component.every((member) => other.includes(member)));
}

function statementList(list: ReadonlyArray<string>): string {
  return list.length === 0 ? "(none)" : list.join(", ");
}

/** What the combined verification reads and returns. */
export interface VerifyArgs {
  readonly root: string;
  readonly graph: ModuleGraph;
  readonly modules: ReadonlyArray<DeclaredModule>;
  readonly declaredSet: ReadonlySet<string>;
  readonly shims: ShimTargets;
  readonly facts: ReadonlyMap<string, SourceFacts>;
  readonly texts: ReadonlyMap<string, string>;
  readonly retargets: ReadonlyArray<RetargetInternal>;
  readonly kept: ReadonlyArray<DoorsKept>;
  readonly plannedOf: ReadonlyMap<string, string>;
}

/** The outcome of the combined verification of one run. */
export interface VerifyResult {
  readonly retargets: RetargetInternal[];
  readonly kept: DoorsKept[];
  readonly refusals: Refusal[];
  readonly edited: ReadonlyMap<string, string>;
}

/**
 * The load sets of the tree: relative specifiers resolve with the same
 * extension-aware lookup as candidate discovery, so extensionless and
 * explicit-extension imports load the same file before and after a
 * retarget.
 */
export function loadSetsOf(
  graph: ModuleGraph,
  texts: ReadonlyMap<string, string>,
  read: TextFacts = new TextFacts(),
): ReturnType<typeof loadListing> {
  const knownFiles = new Set<string>([...graph.files.map((file) => file.path), ...graph.importers]);
  const hookFiles = [...texts.keys()]
    .filter((path) => path.startsWith(HOOKS_PREFIX))
    .toSorted(compareCodeUnits);
  const edges: LoadEdge[] = [];
  const pushEdges = (from: string, imports: ReadonlyArray<RawImport>): void => {
    for (const raw of imports) {
      const to = resolvedPath(from, raw.specifier, knownFiles);
      if (to === null || !knownFiles.has(to) || !isLoadTreePath(to)) continue;
      edges.push({ from, to, kinds: [raw.kind] });
    }
  };
  for (const file of graph.files) pushEdges(file.path, file.imports);
  for (const path of hookFiles) {
    pushEdges(path, read.of(path, texts.get(path)!).imports);
  }
  return loadListing(graph, hookFiles, edges);
}

/** One state of the tree, as the last check of a rewrite reads it. */
export interface CheckedState {
  readonly graph: ModuleGraph;
  readonly texts: ReadonlyMap<string, string>;
  readonly shims: ShimTargets;
}

/**
 * What a finished rewrite must not have added: an import of an entry unit
 * (rule Y2), and a file that a load point did not load (rule D6). Both
 * are judged piece by piece before, so an entry here is a fault of the
 * command.
 */
export function addedFaults(before: CheckedState, after: CheckedState): string[] {
  const faults = ({ graph, shims }: CheckedState): string[] =>
    directionFaults(graph, { hostPaths: [], shims: new Set(shims.keys()) }).map(
      (edge) => `new finding Y2 ${edge.from} -> ${edge.to}`,
    );
  const known = new Set(faults(before));
  const added = faults(after).filter((fault) => !known.has(fault));
  const loadsBefore = loadSetsOf(before.graph, before.texts);
  for (const [point, { files }] of loadSetsOf(after.graph, after.texts)) {
    const old = loadsBefore.get(point);
    if (old === undefined) continue;
    const loaded = new Set(old.files);
    const gained = files.filter((file) => !loaded.has(file));
    if (gained.length > 0) added.push(`new load ${point} adds ${gained.join(", ")}`);
  }
  return added;
}

function valueAdjacency(graph: ModuleGraph): Map<string, string[]> {
  const next = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (edge.external || !edge.kinds.includes("value")) continue;
    const list = next.get(edge.from) ?? [];
    list.push(edge.to);
    next.set(edge.from, list);
  }
  return next;
}

function valueReachOf(
  next: ReadonlyMap<string, ReadonlyArray<string>>,
  start: string,
): Set<string> {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    for (const target of next.get(queue.shift()!) ?? []) {
      if (seen.has(target)) continue;
      seen.add(target);
      queue.push(target);
    }
  }
  return seen;
}

function loadStatements(
  point: string,
  added: ReadonlyArray<string>,
  graph: ModuleGraph,
  retargets: ReadonlyArray<RetargetInternal>,
): string[] {
  const next = valueAdjacency(graph);
  const reaching = new Map<string, Set<string>>();
  for (const entry of retargets) {
    if (!reaching.has(entry.target)) reaching.set(entry.target, valueReachOf(next, entry.target));
  }
  const causing = retargets.filter(
    (entry) =>
      entry.importer === point || added.some((file) => reaching.get(entry.target)?.has(file)),
  );
  return statesOf(causing.length > 0 ? causing : retargets);
}

/**
 * Verify the computed retargets of one run on the combined graph. An
 * orphaned `exceptions` entry keeps its first importer statement
 * under `declaration` and recomputes; any other new finding, and any
 * retargeted edge from outside a declared module to a non-door file
 * of it, refuses the run.
 */
export function verifyRetargets(args: VerifyArgs): VerifyResult {
  const { graph, modules, declaredSet, shims, plannedOf } = args;
  const read = new TextFacts();
  const beforeLoads = loadSetsOf(graph, args.texts, read);
  const admittedLoad = (path: string): boolean => {
    const moduleName = moduleOfPath(path, declaredSet);
    if (moduleName === null) return false;
    if (path === doorOf(moduleName)) return true;
    return modules.find((module) => module.name === moduleName)?.fields?.layer === "kernel";
  };
  const beforeFindings: Finding[] = [];
  allowFindings(graph, modules, shims, beforeFindings);
  const beforeAllowKeys = new Set(beforeFindings.map(findingKey));
  const beforePolicy = { hostPaths: [], shims: new Set(shims.keys()) };
  const beforeFaultKeys = new Set(
    directionFaults(graph, beforePolicy).map((edge) => `${edge.from}\u0000${edge.to}`),
  );
  const beforeFileCycles = new Map(EDGE_SET_NAMES.map((set) => [set, fileCycles(graph, set)]));
  const beforeModuleCycles = new Map(
    EDGE_SET_NAMES.map((set) => [set, moduleCycles(graph, plannedOf, set)]),
  );
  let current = [...args.retargets];
  let keptOut = [...args.kept];
  for (;;) {
    const edited = editedTextsFor(current, args.texts);
    const virtual = virtualGraph(graph, edited, args.root, read);
    const mergedTexts = new Map(args.texts);
    for (const [path, text] of edited) mergedTexts.set(path, text);
    const afterLoads = loadSetsOf(virtual, mergedTexts, read);
    const virtualShims = validateShims(
      args.root,
      virtual,
      factsWith(args.facts, edited, read),
      null,
      [],
    );
    const afterFindings: Finding[] = [];
    allowFindings(virtual, modules, virtualShims, afterFindings);
    const newAllow = afterFindings.filter((finding) => !beforeAllowKeys.has(findingKey(finding)));
    const orphans = newAllow
      .filter((finding) => {
        const module = modules.find((candidate) => candidate.path === finding.path);
        return (
          module?.fields !== null &&
          module !== undefined &&
          finding.target !== undefined &&
          module.fields.exceptions.some((entry) => entry.imports === finding.target)
        );
      })
      .toSorted(
        (a, b) =>
          compareCodeUnits(a.path, b.path) || compareCodeUnits(a.target ?? "", b.target ?? ""),
      );
    let progressed = false;
    for (const orphan of orphans) {
      const module = modules.find((candidate) => candidate.path === orphan.path)!;
      const causing = current.filter(
        (entry) =>
          moduleOfPath(entry.importer, declaredSet) === module.name &&
          entry.oldTarget === `${SOURCE_PREFIX}${orphan.target!}`,
      );
      if (causing.length === 0) continue;
      const first = causing[0]!;
      current = current.filter((entry) => entry !== first);
      keptOut = sortKept([
        ...keptOut,
        {
          importer: first.importer,
          line: first.line,
          oldTarget: first.oldTarget,
          reason: "declaration",
          names: [...first.names],
        },
      ]);
      progressed = true;
      break;
    }
    if (progressed) continue;
    const refusals: Refusal[] = [];
    const afterPolicy = { hostPaths: [], shims: new Set(virtualShims.keys()) };
    const newFaults = directionFaults(virtual, afterPolicy).filter(
      (edge) => !beforeFaultKeys.has(`${edge.from}\u0000${edge.to}`),
    );
    for (const finding of newAllow) {
      refusals.push({
        from: "",
        code: "verification",
        detail: `new finding ${renderFinding(finding)}; statements: ${statementList(findingStatements(finding, current, modules, declaredSet))}`,
      });
    }
    for (const [point, set] of afterLoads) {
      const before = beforeLoads.get(point);
      const known = new Set(before?.files ?? []);
      if (before === undefined) {
        for (const entry of current) {
          if (entry.target !== point) continue;
          for (const file of beforeLoads.get(entry.oldTarget)?.files ?? []) known.add(file);
        }
      }
      const added = set.files.filter((file) => !known.has(file) && !admittedLoad(file));
      if (added.length === 0) continue;
      refusals.push({
        from: "",
        code: "verification",
        detail: `new load ${point} adds ${added.join(", ")}; statements: ${statementList(loadStatements(point, added, virtual, current))}`,
      });
    }
    for (const edge of newFaults) {
      refusals.push({
        from: "",
        code: "verification",
        detail: `new finding Y2 ${edge.from} -> ${edge.to}; statements: ${statementList(faultStatements(edge, current))}`,
      });
    }
    for (const set of EDGE_SET_NAMES) {
      for (const component of fileCycles(virtual, set)) {
        if (isNewComponent(component, beforeFileCycles.get(set)!)) {
          refusals.push({
            from: "",
            code: "verification",
            detail: `new cycle ${set}: ${component.join(", ")}; statements: ${statementList(cycleStatements(component, current, plannedOf))}`,
          });
        }
      }
      for (const component of moduleCycles(virtual, plannedOf, set)) {
        if (isNewComponent(component, beforeModuleCycles.get(set)!)) {
          refusals.push({
            from: "",
            code: "verification",
            detail: `new module cycle ${set}: ${component.join(", ")}; statements: ${statementList(cycleStatements(component, current, plannedOf))}`,
          });
        }
      }
    }
    for (const entry of current) {
      const targetModule = moduleOfPath(entry.target, declaredSet);
      if (
        targetModule !== null &&
        entry.target !== doorOf(targetModule) &&
        moduleOfPath(entry.importer, declaredSet) !== targetModule
      ) {
        refusals.push({
          from: entry.oldTarget,
          code: "verification",
          detail: `new D1 edge ${entry.importer} -> ${entry.target}; statements: ${entry.importer}:${entry.line}`,
        });
      }
    }
    return { retargets: current, kept: keptOut, refusals, edited };
  }
}

export function baseReport(
  dryRun: boolean,
  refusals: ReadonlyArray<Refusal>,
  doors: {
    readonly candidates: ReadonlyArray<DoorsCandidate>;
    readonly retargeted: ReadonlyArray<DoorsRetargeted>;
    readonly kept: ReadonlyArray<DoorsKept>;
    readonly mocks: ReadonlyArray<DoorsMock>;
    readonly createdForwarders: ReadonlyArray<string>;
    readonly drained: ReadonlyArray<string>;
    readonly followUps: ReadonlyArray<string>;
    readonly edited: ReadonlyArray<EditCount>;
  },
): Report {
  return {
    command: "doors",
    dryRun,
    moves: [],
    created: [],
    removed: [],
    edited: doors.edited,
    refusals,
    importers: [],
    notes: [],
    followUp: [...doors.followUps],
    candidates: doors.candidates,
    retargeted: doors.retargeted,
    kept: doors.kept,
    mocks: doors.mocks,
    createdForwarders: doors.createdForwarders,
    drained: doors.drained,
    followUps: doors.followUps,
  };
}

export function emptyDoorsReport(dryRun: boolean, refusals: ReadonlyArray<Refusal>): Report {
  return baseReport(dryRun, refusals, {
    candidates: [],
    retargeted: [],
    kept: [],
    mocks: [],
    createdForwarders: [],
    drained: [],
    followUps: [],
    edited: [],
  });
}
