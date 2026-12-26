/**
 * The `doors` command of the relocation tool (design Decision 3): it
 * retargets each statement whose door can serve it to that door and
 * keeps every other statement with a reason. Candidates are fixed
 * from the tree before any edit, every edit is computed in memory and
 * verified against the combined graph before anything is written, and
 * the command needs no plan.
 */

import { readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript-api";

import { readCatalogue } from "../boundaries/catalogue.ts";
import { readDeclarations } from "../boundaries/declarations.ts";
import { moduleOfPath } from "../boundaries/doors.ts";
import { buildGraph } from "../boundaries/graph.ts";
import { specifierImportedName } from "../boundaries/imports.ts";
import { plannedModules } from "../boundaries/planned.ts";
import { validateShims, type ShimTargets } from "../boundaries/shims.ts";
import { doorOf, SourceFactsCollector } from "../boundaries/source-facts.ts";
import {
  compareCodeUnits,
  isMissingDirectoryError,
  type ModuleGraph,
} from "../boundaries/types.ts";
import { SOURCE_PREFIX } from "../boundaries/units.ts";
import { TreeFacts } from "./classify.ts";
import {
  createGuardContext,
  destructuredDynamicNames,
  evaluateStatement,
  srcUnit,
  type GuardCandidate,
  type RequestedNames,
} from "./door-guards.ts";
import {
  sortKept,
  sortRetargets,
  baseReport,
  emptyDoorsReport,
  verifyRetargets,
  type RetargetInternal,
} from "./door-verify.ts";
import { normalizeFilterPath, withinMatches } from "./door-scope.ts";
import { isTestSource, listReferenceCandidates, mockEdits, wholePathFinder } from "./references.ts";
import { requestedNames } from "./steps.ts";
import { parseSource, resolvedPath, specifierSites, type SiteSpan } from "./syntax.ts";
import {
  EXIT_INPUT,
  EXIT_OK,
  EXIT_REFUSED,
  FOLLOW_UP,
  sortedUnique,
  type DoorsCandidate,
  type DoorsKept,
  type DoorsMock,
  type DoorsRetargeted,
  type EditCount,
  type Refusal,
  type Report,
} from "./types.ts";
import { bytesOf, isShimBytes, textOf, Workspace } from "./workspace.ts";
import { applyChanges } from "./apply.ts";

/** What one `doors` run was asked to do. */
export interface DoorsOptions {
  readonly root: string;
  readonly dryRun: boolean;
  readonly fromPaths: ReadonlyArray<string>;
  readonly withinPaths: ReadonlyArray<string>;
}

interface InternalCandidate extends GuardCandidate {
  readonly pure: boolean;
}

interface SiteInfo {
  readonly importer: string;
  readonly line: number;
  readonly site: SiteSpan;
  readonly oldTarget: string | null;
  readonly requested: RequestedNames | null;
  readonly dynamicNames: ReadonlyArray<string> | null;
}

/** What a run reads of the syntax of one file, without holding its tree. */
interface ScannedFile {
  readonly text: string;
  readonly sites: ReadonlyArray<Omit<SiteInfo, "importer" | "oldTarget">>;
  /** Whether a statement exports names in braces, which every forwarder does. */
  readonly exportsNames: boolean;
}

function scanFile(sourceFile: ts.SourceFile, text: string): ScannedFile {
  return {
    text,
    sites: specifierSites(sourceFile).map(({ node, specifier, start, end, quote }) => ({
      line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
      site: { specifier, start, end, quote },
      requested: requestedNames(node),
      dynamicNames: destructuredDynamicNames(node),
    })),
    exportsNames: sourceFile.statements.some(
      (statement) =>
        ts.isExportDeclaration(statement) &&
        statement.exportClause !== undefined &&
        ts.isNamedExports(statement.exportClause),
    ),
  };
}

function readText(workspace: Workspace, path: string): string | null {
  const bytes = workspace.read(path);
  return bytes === null ? null : textOf(bytes);
}

function nativeFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(join(root, ...dir.split("/")), { withFileTypes: true });
    } catch (error) {
      if (isMissingDirectoryError(error)) return;
      throw error;
    }
    for (const entry of entries) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) files.push(path);
    }
  };
  walk("native");
  return files;
}

/** The files of the reference set and of `native/` that name each candidate path whole. */
function referencesOf(
  root: string,
  workspace: Workspace,
  candidatePaths: ReadonlyArray<string>,
): Map<string, string[]> {
  const found = new Map<string, string[]>(candidatePaths.map((path) => [path, []]));
  const spellings = candidatePaths.map((path) => ({
    path,
    short: path.startsWith(SOURCE_PREFIX) ? path.slice(SOURCE_PREFIX.length) : null,
  }));
  const namedIn = wholePathFinder(
    spellings.flatMap(({ path, short }) => (short === null ? [path] : [path, short])),
  );
  const files = sortedUnique([...listReferenceCandidates(root), ...nativeFiles(root)]);
  for (const file of files) {
    const bytes = workspace.read(file);
    if (bytes === null || isShimBytes(bytes)) continue;
    const text = textOf(bytes);
    if (text === null) continue;
    const named = namedIn(text);
    if (named.size === 0) continue;
    for (const { path, short } of spellings) {
      if (named.has(path) || (short !== null && named.has(short))) found.get(path)!.push(file);
    }
  }
  return found;
}

interface ForwarderFacts {
  readonly door: string;
  readonly doorUnit: string;
  readonly forwarded: ReadonlyMap<string, { readonly doorName: string; readonly door: string }>;
  readonly pure: boolean;
}

function bindingNamesOf(name: ts.BindingName, into: string[]): void {
  if (ts.isIdentifier(name)) into.push(name.text);
  else {
    for (const element of name.elements) {
      if (ts.isBindingElement(element)) bindingNamesOf(element.name, into);
    }
  }
}

/** The forwarding facts of one file, or `null` when it forwards no name from a door. */
function detectForwarder(
  path: string,
  text: string,
  doorByPath: ReadonlyMap<string, string>,
  knownFiles: ReadonlySet<string>,
): ForwarderFacts | null {
  const sourceFile = parseSource(path, text);
  const bindingCounts = new Map<string, number>();
  const countBinding = (name: string): void => {
    bindingCounts.set(name, (bindingCounts.get(name) ?? 0) + 1);
  };
  const importBindings = new Map<
    string,
    { readonly doorName: string; readonly door: string; readonly sameName: boolean }
  >();
  const forwardingStatements = new Set<number>();
  sourceFile.statements.forEach((statement, index) => {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const names: string[] = [];
        bindingNamesOf(declaration.name, names);
        for (const name of names) countBinding(name);
      }
    } else if (
      ts.isFunctionDeclaration(statement) ||
      ts.isClassDeclaration(statement) ||
      ts.isEnumDeclaration(statement)
    ) {
      if (statement.name !== undefined) countBinding(statement.name.text);
    } else if (ts.isImportEqualsDeclaration(statement)) {
      countBinding(statement.name.text);
    } else if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (clause?.name !== undefined) countBinding(clause.name.text);
      const bindings = clause?.namedBindings;
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) countBinding(element.name.text);
      } else if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        countBinding(bindings.name.text);
      }
      const specifier = statement.moduleSpecifier;
      if (
        !ts.isStringLiteral(specifier) ||
        bindings === undefined ||
        !ts.isNamedImports(bindings)
      ) {
        return;
      }
      const resolved = resolvedPath(path, specifier.text, knownFiles);
      if (resolved === null || !doorByPath.has(resolved)) return;
      forwardingStatements.add(index);
      for (const element of bindings.elements) {
        importBindings.set(element.name.text, {
          doorName: specifierImportedName(element),
          door: resolved,
          sameName: element.propertyName === undefined,
        });
      }
    }
  });
  const forwarded = new Map<string, { readonly doorName: string; readonly door: string }>();
  sourceFile.statements.forEach((statement, index) => {
    if (!ts.isExportDeclaration(statement)) return;
    if (statement.moduleSpecifier !== undefined) {
      if (!ts.isStringLiteral(statement.moduleSpecifier)) return;
      const resolved = resolvedPath(path, statement.moduleSpecifier.text, knownFiles);
      const clause = statement.exportClause;
      if (resolved === null || !doorByPath.has(resolved)) return;
      if (clause === undefined || !ts.isNamedExports(clause) || clause.elements.length === 0)
        return;
      forwardingStatements.add(index);
      for (const element of clause.elements) {
        forwarded.set(element.name.text, {
          doorName: specifierImportedName(element),
          door: resolved,
        });
      }
      return;
    }
    const clause = statement.exportClause;
    if (clause === undefined || !ts.isNamedExports(clause)) return;
    for (const element of clause.elements) {
      if (element.propertyName !== undefined) continue;
      const binding = importBindings.get(element.name.text);
      if (binding === undefined || !binding.sameName) continue;
      if ((bindingCounts.get(element.name.text) ?? 0) !== 1) continue;
      forwarded.set(element.name.text, { doorName: binding.doorName, door: binding.door });
      forwardingStatements.add(index);
    }
  });
  if (forwarded.size === 0) return null;
  const first = [...forwarded.values()][0]!;
  const pure = sourceFile.statements.every((_, index) => forwardingStatements.has(index));
  return { door: first.door, doorUnit: doorByPath.get(first.door)!, forwarded, pure };
}

/** Fix the candidates of the run from the tree before any edit. */
function buildCandidates(args: {
  readonly graph: ModuleGraph;
  readonly workspace: Workspace;
  readonly declaredSet: ReadonlySet<string>;
  readonly candidateUnits: ReadonlySet<string>;
  readonly doorByPath: ReadonlyMap<string, string>;
  readonly shims: ShimTargets;
  readonly importersOf: ReadonlyMap<string, ReadonlySet<string>>;
  readonly scanFiles: ReadonlyArray<string>;
  readonly knownFiles: ReadonlySet<string>;
}): InternalCandidate[] {
  const {
    graph,
    workspace,
    declaredSet,
    candidateUnits,
    doorByPath,
    shims,
    scanFiles,
    knownFiles,
  } = args;
  const importersOf = args.importersOf;
  const byPath = new Map<string, InternalCandidate>();
  const add = (candidate: InternalCandidate): void => {
    if (!byPath.has(candidate.path)) byPath.set(candidate.path, candidate);
  };
  for (const [path, target] of [...shims].toSorted((a, b) => compareCodeUnits(a[0], b[0]))) {
    const doorUnit = srcUnit(target);
    if (doorUnit === null || !candidateUnits.has(doorUnit)) continue;
    add({
      path,
      kind: "shim",
      door: doorOf(doorUnit),
      doorUnit,
      targetFile: target,
      forwarded: new Map(),
      pure: false,
    });
  }
  for (const file of graph.files) {
    const unit = file.unit;
    if (!candidateUnits.has(unit) || file.path === doorOf(unit) || shims.has(file.path)) continue;
    const outside = [...(importersOf.get(file.path) ?? [])].some(
      (importer) => moduleOfPath(importer, declaredSet) !== unit,
    );
    if (!outside) continue;
    add({
      path: file.path,
      kind: "inner",
      door: doorOf(unit),
      doorUnit: unit,
      targetFile: file.path,
      forwarded: new Map(),
      pure: false,
    });
  }
  for (const path of scanFiles) {
    if (byPath.has(path) || moduleOfPath(path, declaredSet) !== null) continue;
    const text = readText(workspace, path);
    if (text === null) continue;
    const facts = detectForwarder(path, text, doorByPath, knownFiles);
    if (facts === null) continue;
    add({
      path,
      kind: facts.pure ? "forwarder" : "mixed forwarder",
      door: facts.door,
      doorUnit: facts.doorUnit,
      targetFile: path,
      forwarded: facts.forwarded,
      pure: facts.pure,
    });
  }
  return [...byPath.values()].toSorted((a, b) => compareCodeUnits(a.path, b.path));
}

/** The report rows of the candidates, with counts, references and drained flags. */
function reportCandidates(
  candidates: ReadonlyArray<InternalCandidate>,
  importerCounts: ReadonlyMap<string, number>,
  nameImporters: ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>,
  references: ReadonlyMap<string, ReadonlyArray<string>>,
): DoorsCandidate[] {
  return candidates.map((candidate) => {
    const importerCount = importerCounts.get(candidate.path) ?? 0;
    const isForwarder = candidate.kind === "forwarder" || candidate.kind === "mixed forwarder";
    const perName = nameImporters.get(candidate.path);
    return {
      path: candidate.path,
      kind: candidate.kind,
      door: candidate.door,
      importerCount,
      forwardedNames: isForwarder
        ? [...candidate.forwarded.keys()].toSorted(compareCodeUnits).map((name) => {
            const count = perName?.get(name)?.size ?? 0;
            return { name, importerCount: count, drained: count === 0 };
          })
        : [],
      references: [...(references.get(candidate.path) ?? [])],
      drained:
        candidate.kind === "shim" || candidate.kind === "forwarder" ? importerCount === 0 : false,
    };
  });
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function toReportRetargeted(list: ReadonlyArray<RetargetInternal>): DoorsRetargeted[] {
  return list.map((entry) => ({
    importer: entry.importer,
    line: entry.line,
    oldTarget: entry.oldTarget,
    door: entry.target,
  }));
}

/** The outcome of a run, with the workspace whose edits are still to be written. */
interface DoorsOutcome {
  readonly exitCode: number;
  readonly report: Report;
  readonly pending: Workspace | null;
}

function runDoorsInner(options: DoorsOptions): DoorsOutcome {
  const root = options.root;
  const workspace = new Workspace(root);
  const collector = new SourceFactsCollector();
  // Everything the run needs of a file's syntax is taken in the one parse of
  // the graph; keeping a node would keep the trees of all files at once.
  const scanned = new Map<string, ScannedFile>();
  const graph = buildGraph(root, {
    visit: (path, sourceFile, text) => {
      collector.visit(path, sourceFile, text);
      scanned.set(path, scanFile(sourceFile, text));
    },
  });
  const modules = readDeclarations(root, graph, []);
  const declaredSet = new Set(modules.map((module) => module.name));
  const shims = validateShims(root, graph, collector.facts, null, []);
  const fileSet = new Set(graph.files.map((file) => file.path));
  const candidateUnits = new Set(
    modules.filter((module) => fileSet.has(doorOf(module.name))).map((module) => module.name),
  );
  const doorByPath = new Map([...candidateUnits].map((unit) => [doorOf(unit), unit]));
  const catalogueRead = readCatalogue(root);
  const plannedOf =
    "catalogue" in catalogueRead
      ? plannedModules(graph, catalogueRead.catalogue).moduleOf
      : new Map<string, string>();
  const importersOf = new Map<string, Set<string>>();
  for (const edge of [...graph.edges, ...graph.importerEdges]) {
    if (edge.external) continue;
    importersOf.set(edge.to, (importersOf.get(edge.to) ?? new Set()).add(edge.from));
  }
  const scanFiles = sortedUnique([...graph.files.map((file) => file.path), ...graph.importers]);
  const texts = new Map<string, string>();
  const knownFiles = new Set(scanFiles);
  const sites: SiteInfo[] = [];
  const forwarderFiles = new Set<string>();
  for (const file of scanFiles) {
    const text = readText(workspace, file);
    if (text === null) continue;
    texts.set(file, text);
    const visited = scanned.get(file);
    scanned.delete(file);
    const read = visited?.text === text ? visited : scanFile(parseSource(file, text), text);
    for (const info of read.sites) {
      const oldTarget = resolvedPath(file, info.site.specifier, knownFiles);
      sites.push({ importer: file, oldTarget, ...info });
      if (read.exportsNames && oldTarget !== null && doorByPath.has(oldTarget)) {
        forwarderFiles.add(file);
      }
    }
  }
  const resolvedImporters = new Map<string, Set<string>>();
  for (const { importer, oldTarget } of sites) {
    if (oldTarget === null) continue;
    resolvedImporters.set(oldTarget, (resolvedImporters.get(oldTarget) ?? new Set()).add(importer));
  }
  const allImporters = new Map<string, Set<string>>();
  for (const [path, set] of importersOf) allImporters.set(path, new Set(set));
  for (const [path, set] of resolvedImporters) {
    const merged = allImporters.get(path) ?? new Set<string>();
    for (const file of set) merged.add(file);
    allImporters.set(path, merged);
  }
  const candidates = buildCandidates({
    graph,
    workspace,
    declaredSet,
    candidateUnits,
    doorByPath,
    shims,
    importersOf: allImporters,
    // A forwarder exports names in braces and takes at least one from a door.
    scanFiles: scanFiles.filter((file) => forwarderFiles.has(file)),
    knownFiles,
  });
  const candidateByPath = new Map(candidates.map((candidate) => [candidate.path, candidate]));
  const references = referencesOf(
    root,
    workspace,
    candidates.map((candidate) => candidate.path),
  );
  const byTarget = new Map<string, number>();
  const byModule = new Map<string, number>();
  const nameImporters = new Map<string, Map<string, Set<string>>>();
  const siteImporters = new Map<string, Set<string>>();
  for (const info of sites) {
    const file = info.importer;
    const oldTarget = info.oldTarget;
    if (oldTarget === null) continue;
    siteImporters.set(oldTarget, (siteImporters.get(oldTarget) ?? new Set()).add(file));
    const importerModule = moduleOfPath(file, declaredSet);
    if (importerModule !== null) {
      bump(byTarget, `${importerModule}\u0000${oldTarget}`);
      const oldModule = moduleOfPath(oldTarget, declaredSet);
      if (oldModule !== null) bump(byModule, `${importerModule}\u0000${oldModule}`);
    }
    const candidate = candidateByPath.get(oldTarget);
    if (candidate === undefined) continue;
    if (candidate.kind !== "forwarder" && candidate.kind !== "mixed forwarder") continue;
    const perName = nameImporters.get(oldTarget) ?? new Map<string, Set<string>>();
    nameImporters.set(oldTarget, perName);
    const addName = (name: string): void => {
      perName.set(name, (perName.get(name) ?? new Set()).add(file));
    };
    if (info.requested !== null) {
      for (const entry of info.requested) {
        if (candidate.forwarded.has(entry.name)) addName(entry.name);
      }
    } else if (info.dynamicNames !== null) {
      for (const name of info.dynamicNames) {
        if (candidate.forwarded.has(name)) addName(name);
      }
    } else {
      for (const name of candidate.forwarded.keys()) addName(name);
    }
  }
  // The graph resolves specifiers exactly as written and the statements
  // also by extension and index file, so a candidate counts the importers
  // of both.
  const importerCounts = new Map<string, number>();
  for (const candidate of candidates) {
    const importers = new Set([
      ...(importersOf.get(candidate.path) ?? []),
      ...(siteImporters.get(candidate.path) ?? []),
    ]);
    importerCounts.set(candidate.path, importers.size);
  }
  const reportCandidateRows = reportCandidates(
    candidates,
    importerCounts,
    nameImporters,
    references,
  );
  const fromPaths = [...new Set(options.fromPaths.map(normalizeFilterPath))];
  const withinPaths = options.withinPaths.map(normalizeFilterPath);
  const selectedPaths =
    fromPaths.length === 0
      ? new Set(candidates.map((candidate) => candidate.path))
      : new Set(fromPaths.filter((path) => candidateByPath.has(path)));
  const spent: string[] = [];
  const notCandidates: string[] = [];
  for (const path of fromPaths) {
    if (candidateByPath.has(path)) continue;
    if (workspace.kind(path) === "absent") {
      spent.push(path);
      continue;
    }
    const unit = srcUnit(path);
    if (
      workspace.kind(path) === "file" &&
      unit !== null &&
      declaredSet.has(unit) &&
      path !== doorOf(unit)
    )
      spent.push(path);
    else notCandidates.push(path);
  }
  if (notCandidates.length > 0) {
    const refusals: Refusal[] = notCandidates.toSorted(compareCodeUnits).map((path) => ({
      from: path,
      code: "not-candidate",
      detail: `${path} is not a candidate of the doors command`,
    }));
    return {
      exitCode: EXIT_REFUSED,
      pending: null,
      report: baseReport(options.dryRun, refusals, {
        candidates: reportCandidateRows,
        retargeted: [],
        kept: [],
        mocks: [],
        createdForwarders: [],
        drained: sortedUnique(spent),
        followUps: [],
        edited: [],
      }),
    };
  }
  const selectedMoves = new Map(
    candidates
      .filter((candidate) => selectedPaths.has(candidate.path))
      .map((candidate) => [candidate.path, candidate.path]),
  );
  const mocks: DoorsMock[] = [];
  for (const file of scanFiles) {
    if (!isTestSource(file) || !withinMatches(file, withinPaths)) continue;
    const text = texts.get(file);
    if (text === undefined) continue;
    for (const edit of mockEdits(
      file,
      text,
      selectedMoves,
      (candidate) => workspace.diskKind(candidate) === "file",
    ).edits) {
      mocks.push({
        importer: file,
        line: text.slice(0, edit.start).split("\n").length,
        oldTarget: edit.source,
        specifier: text.slice(edit.start, edit.end),
      });
    }
  }
  mocks.sort((a, b) => compareCodeUnits(a.importer, b.importer) || a.line - b.line);
  const ctx = createGuardContext({
    graph,
    workspace,
    modules,
    shims,
    plannedOf,
    byTarget,
    byModule,
  });
  const examined = new Set<string>();
  let retargets: RetargetInternal[] = [];
  let kept: DoorsKept[] = [];
  for (const info of sites) {
    if (info.oldTarget === null || !selectedPaths.has(info.oldTarget)) continue;
    examined.add(info.oldTarget);
    if (!withinMatches(info.importer, withinPaths)) continue;
    const candidate = candidateByPath.get(info.oldTarget)!;
    const outcome = evaluateStatement(ctx, {
      importer: info.importer,
      candidate,
      requested: info.requested,
      dynamicNames: info.dynamicNames,
    });
    const names =
      info.requested !== null
        ? info.requested.map((entry) => entry.name)
        : [...(info.dynamicNames ?? [])];
    if (outcome.retarget) {
      retargets.push({
        importer: info.importer,
        line: info.line,
        oldTarget: info.oldTarget,
        target: outcome.target,
        site: info.site,
        names,
      });
    } else {
      kept.push({
        importer: info.importer,
        line: info.line,
        oldTarget: info.oldTarget,
        reason: outcome.reason,
        names: [...outcome.names],
      });
    }
  }
  retargets = sortRetargets(retargets);
  kept = sortKept(kept);
  const drainedFrom = sortedUnique([
    ...spent,
    ...fromPaths.filter((path) => candidateByPath.has(path) && !examined.has(path)),
  ]);
  const createdForwardersOf = (edited: ReadonlyMap<string, string>): string[] => {
    const created: string[] = [];
    for (const path of [...edited.keys()].toSorted(compareCodeUnits)) {
      // A forwarder lies outside every declared module by definition.
      if (candidateByPath.has(path) || moduleOfPath(path, declaredSet) !== null) continue;
      const text = edited.get(path)!;
      if (detectForwarder(path, text, doorByPath, knownFiles) !== null) created.push(path);
    }
    return created;
  };
  const verified = verifyRetargets({
    root,
    graph,
    modules,
    declaredSet,
    shims,
    facts: collector.facts,
    texts,
    retargets,
    kept,
    plannedOf,
  });
  retargets = verified.retargets;
  kept = verified.kept;
  const edited = verified.edited;
  const refusals = verified.refusals;
  if (refusals.length > 0) {
    return {
      exitCode: EXIT_REFUSED,
      pending: null,
      report: baseReport(options.dryRun, refusals, {
        candidates: reportCandidateRows,
        retargeted: toReportRetargeted(retargets),
        kept,
        mocks,
        createdForwarders: createdForwardersOf(edited),
        drained: drainedFrom,
        followUps: [],
        edited: [],
      }),
    };
  }
  const counts = new Map<string, number>();
  for (const entry of retargets) counts.set(entry.importer, (counts.get(entry.importer) ?? 0) + 1);
  for (const [path, text] of edited) workspace.write(path, bytesOf(text));
  const editedRows: EditCount[] = workspace
    .changedPaths()
    .map((path) => ({ path, replacements: counts.get(path) ?? 1 }))
    .toSorted((a, b) => compareCodeUnits(a.path, b.path));
  const followUps: string[] = [FOLLOW_UP.format];
  const reachable = new TreeFacts(root, graph).openclawReachable();
  if (editedRows.some((entry) => reachable.has(entry.path))) {
    followUps.push(FOLLOW_UP.openclaw);
  }
  return {
    exitCode: EXIT_OK,
    pending: options.dryRun ? null : workspace,
    report: baseReport(options.dryRun, [], {
      candidates: reportCandidateRows,
      retargeted: toReportRetargeted(retargets),
      kept,
      mocks,
      createdForwarders: createdForwardersOf(edited),
      drained: drainedFrom,
      followUps: sortedUnique(followUps),
      edited: editedRows,
    }),
  };
}

/**
 * Run the `doors` command. Never throws for anything a tree holds; a
 * write that fails throws with the files written so far and the way back.
 */
export function runDoorsCommand(options: DoorsOptions): { exitCode: number; report: Report } {
  let outcome: DoorsOutcome;
  try {
    outcome = runDoorsInner(options);
  } catch (error) {
    const detail = `cannot read the tree: ${(error as Error).message}`;
    return {
      exitCode: EXIT_INPUT,
      report: emptyDoorsReport(options.dryRun, [{ from: "", code: "usage", detail }]),
    };
  }
  const { exitCode, pending, report } = outcome;
  const stopped = pending === null ? null : applyChanges(pending, report);
  if (stopped === null) return { exitCode, report };
  const { refusals, notes } = stopped.report;
  throw new Error([...refusals.map(({ detail }) => detail), ...notes].join("\n"));
}
