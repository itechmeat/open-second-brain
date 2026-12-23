/**
 * The `doors` command with `--by-load-points`. It follows each requested
 * name to its declaration, splits a statement whose names have several
 * homes, judges the combined rewrite by what every load point loads, and
 * keeps the `allow` and `exceptions` lists of the declarations exact.
 *
 * The home of a name is the door that exports the same binding, or the
 * declaring file when that file lies in no declared module. Every
 * statement that cannot move is reported with its reason, and the whole
 * result is checked on the combined graph before anything is written.
 */

import { allowFindings, PERMITTED } from "../boundaries/allow.ts";
import { readCatalogue, type Catalogue } from "../boundaries/catalogue.ts";
import { EDGE_SET_NAMES, EDGE_SETS, fileCycles, type EdgeSetName } from "../boundaries/cycles.ts";
import { readDeclarations, type DeclaredModule } from "../boundaries/declarations.ts";
import { moduleOfPath } from "../boundaries/doors.ts";
import { renderFinding, type Finding } from "../boundaries/gate.ts";
import { buildGraph } from "../boundaries/graph.ts";
import { rawImportOf } from "../boundaries/imports.ts";
import { moduleCycles, plannedModules } from "../boundaries/planned.ts";
import { validateShims, type ShimTargets } from "../boundaries/shims.ts";
import { doorOf, SourceFactsCollector } from "../boundaries/source-facts.ts";
import { compareCodeUnits, type EdgeKind, type ModuleGraph } from "../boundaries/types.ts";
import { SOURCE_PREFIX, unitOf } from "../boundaries/units.ts";
import { TreeFacts } from "./classify.ts";
import { BindingIndex, bindingKey } from "./door-bindings.ts";
import { catalogueWithAllow, declarationText, markdownWithAllow } from "./door-declarations.ts";
import {
  boundaryFault,
  createGuardContext,
  destructuredDynamicNames,
  forbiddenReached,
  hasTopLevelEffect,
  reachOverAll,
  type GuardContext,
} from "./door-guards.ts";
import { fileLoads, keepMocked, loadInputs, type FileLoads } from "./door-load-inputs.ts";
import { keepLoadChanges } from "./door-loads.ts";
import { normalizeFilterPath, withinMatches } from "./door-scope.ts";
import {
  canSplit,
  editOf,
  kindOfNames,
  type MovableStatement,
  type Piece,
  type RequestedName,
} from "./door-statements.ts";
import {
  addedFaults,
  baseReport,
  emptyDoorsReport,
  factsWith,
  findingKey,
  isNewComponent,
  sortKept,
  TextFacts,
  virtualGraph,
} from "./door-verify.ts";
import type { DoorsOptions } from "./doors.ts";
import { isTestSource, mockEdits } from "./references.ts";
import { requestedNames } from "./steps.ts";
import { applyEdits, resolvedPath, specifierSites, type TextEdit } from "./syntax.ts";
import {
  EXIT_INPUT,
  EXIT_OK,
  EXIT_REFUSED,
  FOLLOW_UP,
  sortedUnique,
  type DoorsCandidate,
  type DoorsCandidateKind,
  type DoorsKeepReason,
  type DoorsKept,
  type DoorsMock,
  type DoorsRetargeted,
  type Refusal,
  type Report,
} from "./types.ts";
import { bytesOf, Workspace } from "./workspace.ts";
import { applyChanges } from "./apply.ts";

const CATALOGUE_JSON = "docs/module-catalogue.json";
const CATALOGUE_PAGE = "docs/module-catalogue.md";

/** Where a name goes, or why it cannot go anywhere. */
type Home =
  | { readonly path: string }
  | { readonly stays: true }
  | { readonly kept: DoorsKeepReason };

/** What one run reads of the tree. */
interface Tree {
  readonly root: string;
  readonly workspace: Workspace;
  readonly graph: ModuleGraph;
  readonly collector: SourceFactsCollector;
  readonly modules: ReadonlyArray<DeclaredModule>;
  readonly declared: ReadonlySet<string>;
  readonly doors: ReadonlySet<string>;
  readonly shims: ShimTargets;
  readonly catalogue: Catalogue | null;
  readonly plannedOf: ReadonlyMap<string, string>;
  readonly texts: ReadonlyMap<string, string>;
  readonly loads: ReadonlyMap<string, FileLoads>;
  readonly bindings: BindingIndex;
  readonly statements: ReadonlyArray<ScannedStatement>;
}

interface ScannedStatement {
  readonly importer: string;
  readonly line: number;
  readonly site: MovableStatement["site"];
  readonly target: string | null;
  readonly kind: EdgeKind;
  readonly names: ReadonlyArray<RequestedName> | null;
}

function readTreeOf(root: string): Tree {
  const collector = new SourceFactsCollector();
  const texts = new Map<string, string>();
  const loads = new Map<string, FileLoads>();
  const parsed: Array<{ path: string; site: MovableStatement["site"]; line: number }> = [];
  const graph = buildGraph(root, {
    visit: (path, sourceFile, text) => {
      collector.visit(path, sourceFile, text);
      texts.set(path, text);
      loads.set(path, fileLoads(path, sourceFile));
      for (const site of specifierSites(sourceFile)) {
        const at = site.node.getStart(sourceFile);
        parsed.push({ path, site, line: sourceFile.getLineAndCharacterOfPosition(at).line + 1 });
      }
    },
  });
  const known = new Set(texts.keys());
  const modules = readDeclarations(root, graph, []);
  const declared = new Set(modules.map((module) => module.name));
  const read = readCatalogue(root);
  const catalogue = "catalogue" in read ? read.catalogue : null;
  return {
    root,
    workspace: new Workspace(root),
    graph,
    collector,
    modules,
    declared,
    doors: new Set([...declared].map(doorOf).filter((path) => known.has(path))),
    shims: validateShims(root, graph, collector.facts, null, []),
    catalogue,
    plannedOf: catalogue === null ? new Map() : plannedModules(graph, catalogue).moduleOf,
    texts,
    loads,
    bindings: new BindingIndex(texts),
    statements: parsed.map(({ path, site, line }) => ({
      importer: path,
      line,
      site,
      target: resolvedPath(path, site.specifier, known),
      kind: rawImportOf(site.node)!.kind,
      names:
        requestedNames(site.node) ??
        destructuredDynamicNames(site.node)?.map((name) => ({ name, type: false })) ??
        null,
    })),
  };
}

/** The doors that export each declaration, with the exported name. */
function servedNames(tree: Tree): Map<string, Array<{ door: string; name: string }>> {
  const served = new Map<string, Array<{ door: string; name: string }>>();
  for (const door of [...tree.doors].toSorted(compareCodeUnits)) {
    for (const name of tree.bindings.names(door)) {
      const binding = tree.bindings.resolve(door, name);
      if (binding === null) continue;
      const key = bindingKey(binding);
      served.set(key, [...(served.get(key) ?? []), { door, name }]);
    }
  }
  return served;
}

/** Whether a path is the `index.ts` of a unit no declaration holds: the door that unit will get. */
function isComingDoor(tree: Tree, path: string): boolean {
  if (!path.startsWith(SOURCE_PREFIX) || moduleOfPath(path, tree.declared) !== null) return false;
  const unit = unitOf(path);
  return unit !== null && path === doorOf(unit);
}

/** Decides where each requested name goes. */
class Homes {
  private readonly served: ReadonlyMap<string, ReadonlyArray<{ door: string; name: string }>>;
  private readonly movable = new Map<string, boolean>();

  constructor(private readonly tree: Tree) {
    this.served = servedNames(tree);
  }

  private doorsOf(target: string, name: string): string[] {
    const binding = this.tree.bindings.resolve(target, name);
    if (binding === null) return [];
    return (this.served.get(bindingKey(binding)) ?? [])
      .filter((entry) => entry.name === name)
      .map((entry) => entry.door);
  }

  /** Whether some export of `path` has another home than `path` for an importer in no module. */
  isCandidate(path: string): boolean {
    const cached = this.movable.get(path);
    if (cached !== undefined) return cached;
    const { tree } = this;
    const module = moduleOfPath(path, tree.declared);
    const candidate =
      !tree.doors.has(path) &&
      (module !== null
        ? tree.doors.has(doorOf(module))
        : tree.shims.has(path) ||
          tree.bindings.names(path).some((name) => {
            const home = this.homeOf(null, path, { name, type: true });
            return "path" in home;
          }));
    this.movable.set(path, candidate);
    return candidate;
  }

  homeOf(importer: string | null, target: string, entry: RequestedName): Home {
    const { tree } = this;
    const binding = tree.bindings.resolve(target, entry.name);
    if (binding === null) return { kept: "withheld" };
    const own = importer === null ? null : moduleOfPath(importer, tree.declared);
    const owner = moduleOfPath(binding.file, tree.declared);
    if (own !== null && own === owner) {
      if (binding.file === target) return { stays: true };
      return binding.file === doorOf(own) ? { kept: "boundary" } : this.direct(binding.file, entry);
    }
    const doors = this.doorsOf(target, entry.name);
    if (owner !== null) {
      const door = doorOf(owner);
      if (
        importer !== null &&
        isTestSource(importer) &&
        moduleOfPath(target, tree.declared) === owner
      )
        return { kept: "test-inner" };
      return doors.includes(door) ? this.direct(door, entry) : { kept: "withheld" };
    }
    if (doors.length > 1) return { kept: "withheld" };
    const door = doors[0];
    if (door !== undefined) {
      // The files of the door's own module take the name where it is declared.
      if (own !== null && door === doorOf(own)) return { stays: true };
      return this.direct(door, entry);
    }
    if (binding.file === target || isComingDoor(tree, target)) return { stays: true };
    return this.direct(binding.file, entry);
  }

  /** The home `path` when it exports the name, as a value where a value is asked. */
  private direct(path: string, entry: RequestedName): Home {
    const at = this.tree.bindings.resolve(path, entry.name);
    return at !== null && (entry.type || at.value) ? { path } : { kept: "withheld" };
  }
}

function newlyKept(piece: Piece, reason: DoorsKeepReason, detail?: string): void {
  piece.kept ??= detail === undefined ? { reason } : { reason, detail };
}

/** The pieces of one statement, those without another home left out; `null` when nothing would move. */
function movableStatement(homes: Homes, scanned: ScannedStatement): MovableStatement | null {
  const { importer, line, site, kind } = scanned;
  const oldTarget = scanned.target!;
  const statement = { importer, line, oldTarget, site, kind };
  if (scanned.names === null) {
    const piece: Piece = { home: oldTarget, names: [], kept: { reason: "form" } };
    return { ...statement, names: [], pieces: [piece] };
  }
  const byHome = new Map<string, { home: Home; names: RequestedName[] }>();
  let staying = 0;
  for (const entry of scanned.names) {
    const home = homes.homeOf(importer, oldTarget, entry);
    if ("stays" in home) {
      staying += 1;
      continue;
    }
    const key = "path" in home ? home.path : `\u0000${home.kept}`;
    const known = byHome.get(key) ?? { home, names: [] };
    known.names.push(entry);
    byHome.set(key, known);
  }
  if (byHome.size === 0) return null;
  const pieces = [...byHome.values()].map(({ home, names }): Piece =>
    "path" in home
      ? { home: home.path, names, kept: null }
      : { home: oldTarget, names, kept: { reason: "kept" in home ? home.kept : "withheld" } },
  );
  if (byHome.size + (staying > 0 ? 1 : 0) > 1 && !canSplit(site)) {
    for (const piece of pieces) newlyKept(piece, "form");
  }
  return { ...statement, names: scanned.names, pieces };
}

/** The narrowest edge set an edge of one kind belongs to. */
function setOfKind(kind: EdgeKind): EdgeSetName {
  if (kind === "value") return "value";
  return kind === "dynamic" ? "runTime" : "all";
}

const DIRECTION_SEPARATOR = "\u0000";

/** The directions between planned modules that exist in each edge set. */
function plannedDirections(
  graph: ModuleGraph,
  plannedOf: ReadonlyMap<string, string>,
): Record<EdgeSetName, ReadonlySet<string>> {
  const of = (set: EdgeSetName): ReadonlySet<string> => {
    const found = new Set<string>();
    for (const edge of graph.edges) {
      if (!EDGE_SETS[set](edge)) continue;
      const from = plannedOf.get(edge.from);
      const to = plannedOf.get(edge.to);
      if (from !== undefined && to !== undefined) found.add(`${from}${DIRECTION_SEPARATOR}${to}`);
    }
    return found;
  };
  return { all: of("all"), runTime: of("runTime"), value: of("value") };
}

/** Whether layers and catalogue order let the module `own` import `owner` (rules Y1 and Y3). */
function mayAllow(tree: Tree, own: string, owner: string): boolean {
  const rows = tree.catalogue?.modules ?? [];
  const at = rows.findIndex((row) => row.name === own);
  const before = rows.findIndex((row) => row.name === owner);
  if (at < 0 || before < 0 || before >= at) return false;
  return PERMITTED[rows[at]!.layer].has(rows[before]!.layer);
}

/** The guards that judge one piece by itself. */
class PieceGuards {
  private readonly directions: Record<EdgeSetName, ReadonlySet<string>>;
  private readonly fileReach = new Map<string, ReadonlySet<string>>();
  private readonly moduleReach = new Map<string, ReadonlySet<string>>();

  constructor(
    private readonly tree: Tree,
    private readonly ctx: GuardContext,
  ) {
    this.directions = plannedDirections(tree.graph, tree.plannedOf);
  }

  judge(statement: MovableStatement, piece: Piece): void {
    const { importer } = statement;
    const own = moduleOfPath(importer, this.tree.declared);
    const owner = moduleOfPath(piece.home, this.tree.declared);
    if (own !== null && own !== owner && !this.declarationCanFollow(own, owner, piece.home)) {
      newlyKept(piece, "declaration");
    } else if (forbiddenReached(this.ctx, importer, piece.home)) {
      newlyKept(piece, "declaration");
    } else if (own !== null && importer === doorOf(own) && own !== owner) {
      newlyKept(piece, "boundary");
    } else if (boundaryFault(this.ctx, importer, piece.home)) {
      newlyKept(piece, "boundary");
    } else if (this.closesCycle(statement, piece, own !== null && own === owner)) {
      newlyKept(piece, "cycle");
    }
  }

  /** Whether the declaration of `own` covers the home, or a new `allow` entry may. */
  private declarationCanFollow(own: string, owner: string | null, home: string): boolean {
    const fields = this.tree.modules.find((module) => module.name === own)!.fields;
    if (fields === null) return false;
    if (owner === null) {
      const relative = home.slice(SOURCE_PREFIX.length);
      return fields.exceptions.some((entry) => entry.imports === relative);
    }
    return fields.allow.includes(owner) || mayAllow(this.tree, own, owner);
  }

  private closesCycle(statement: MovableStatement, piece: Piece, inside: boolean): boolean {
    if (inside) return false;
    if (this.reachedFrom(piece.home).has(statement.importer)) return true;
    const from = this.tree.plannedOf.get(statement.importer);
    const to = this.tree.plannedOf.get(piece.home);
    if (from === undefined || to === undefined || from === to) return false;
    if (!this.modulesReachedFrom(to).has(from)) return false;
    const set = setOfKind(kindOfNames(statement, piece.names));
    return !this.directions[set].has(`${from}${DIRECTION_SEPARATOR}${to}`);
  }

  private reachedFrom(home: string): ReadonlySet<string> {
    const cached = this.fileReach.get(home);
    if (cached !== undefined) return cached;
    const module = moduleOfPath(home, this.tree.declared);
    const starts =
      module === null
        ? [home]
        : this.tree.graph.files.filter((file) => file.unit === module).map((file) => file.path);
    const reached = reachOverAll(this.ctx, starts);
    this.fileReach.set(home, reached);
    return reached;
  }

  private modulesReachedFrom(module: string): ReadonlySet<string> {
    const cached = this.moduleReach.get(module);
    if (cached !== undefined) return cached;
    const reached = new Set([module]);
    for (const next of reached) {
      for (const target of this.ctx.plannedAdjacency.get(next) ?? []) reached.add(target);
    }
    this.moduleReach.set(module, reached);
    return reached;
  }
}

/** What each declared module imports: other declared modules, and files its `exceptions` name. */
function usedByModule(
  graph: ModuleGraph,
  declared: ReadonlySet<string>,
  shims: ShimTargets,
): Map<string, { modules: Set<string>; files: Set<string> }> {
  const used = new Map(
    [...declared].map((name) => [name, { modules: new Set<string>(), files: new Set<string>() }]),
  );
  for (const edge of graph.edges) {
    if (edge.external || shims.has(edge.from)) continue;
    const from = moduleOfPath(edge.from, declared);
    if (from === null) continue;
    const to = moduleOfPath(edge.to, declared);
    if (to === null) used.get(from)!.files.add(edge.to.slice(SOURCE_PREFIX.length));
    else if (to !== from) used.get(from)!.modules.add(to);
  }
  return used;
}

/**
 * The declarations that follow from the graph after the rewrite: unused
 * entries gone, imported modules in `allow`. Only this graph decides, so
 * a run that finds the imports of an interrupted one already rewritten
 * still finishes its lists. A module that layers or order forbid is not
 * added; the gate names that breach.
 */
function maintained(tree: Tree, after: ModuleGraph, shims: ShimTargets): DeclaredModule[] {
  const now = usedByModule(after, tree.declared, shims);
  return tree.modules.map((module) => {
    const fields = module.fields;
    if (fields === null) return module;
    const is = now.get(module.name)!;
    const allow = sortedUnique(
      [...is.modules].filter(
        (name) => fields.allow.includes(name) || mayAllow(tree, module.name, name),
      ),
    );
    const exceptions = fields.exceptions.filter((entry) => is.files.has(entry.imports));
    if (
      allow.join() === [...fields.allow].join() &&
      exceptions.length === fields.exceptions.length
    ) {
      return module;
    }
    return {
      ...module,
      exceptionCount: exceptions.length,
      fields: { ...fields, allow, exceptions },
    };
  });
}

function editedTexts(
  texts: ReadonlyMap<string, string>,
  statements: ReadonlyArray<MovableStatement>,
): Map<string, string> {
  const edits = new Map<string, TextEdit[]>();
  for (const statement of statements) {
    const edit = editOf(statement);
    if (edit === null) continue;
    edits.set(statement.importer, [...(edits.get(statement.importer) ?? []), edit]);
  }
  return new Map([...edits].map(([path, list]) => [path, applyEdits(texts.get(path)!, list)]));
}

/** The combined result of a run, checked on the graph of the edited tree. */
interface Combined {
  readonly edited: ReadonlyMap<string, string>;
  readonly modules: ReadonlyArray<DeclaredModule>;
  readonly graph: ModuleGraph;
  readonly refusals: ReadonlyArray<Refusal>;
}

function moving(statements: ReadonlyArray<MovableStatement>) {
  return statements.flatMap((statement) =>
    statement.pieces.filter((piece) => piece.kept === null).map((piece) => ({ statement, piece })),
  );
}

/**
 * Check the whole rewrite on its own graph. A piece that takes part in a
 * new cycle or in a new finding of a declaration is kept and the check
 * starts again; a finding no piece explains refuses the run.
 */
function combine(
  tree: Tree,
  statements: ReadonlyArray<MovableStatement>,
  reload: () => void,
): Combined {
  const beforeFindings: Finding[] = [];
  allowFindings(tree.graph, tree.modules, tree.shims, beforeFindings);
  const knownFindings = new Set(beforeFindings.map(findingKey));
  const filesBefore = EDGE_SET_NAMES.map((set) => fileCycles(tree.graph, set));
  const modulesBefore = EDGE_SET_NAMES.map((set) => moduleCycles(tree.graph, tree.plannedOf, set));
  const read = new TextFacts();
  for (;;) {
    const edited = editedTexts(tree.texts, statements);
    const after = virtualGraph(tree.graph, edited, tree.root, read);
    const shims = validateShims(
      tree.root,
      after,
      factsWith(tree.collector.facts, edited, read),
      null,
      [],
    );
    const modules = maintained(tree, after, shims);
    const active = moving(statements);
    let kept = false;
    const keep = (
      chosen: ReadonlyArray<{ statement: MovableStatement; piece: Piece }>,
      reason: DoorsKeepReason,
      detail: string,
    ): boolean => {
      for (const { piece } of chosen) newlyKept(piece, reason, detail);
      kept ||= chosen.length > 0;
      return chosen.length > 0;
    };
    const refusals: Refusal[] = [];
    const refuse = (detail: string): void => {
      refusals.push({ from: "", code: "verification", detail });
    };
    const findings: Finding[] = [];
    allowFindings(after, modules, shims, findings);
    for (const finding of findings) {
      if (knownFindings.has(findingKey(finding))) continue;
      const module = modules.find((entry) => entry.path === finding.path);
      const old = tree.modules.find((entry) => entry.path === finding.path);
      const added = (module?.fields?.allow ?? []).filter(
        (name) => old?.fields?.allow.includes(name) !== true,
      );
      const chosen = active.filter(
        ({ statement, piece }) =>
          moduleOfPath(statement.importer, tree.declared) === module?.name &&
          added.includes(moduleOfPath(piece.home, tree.declared) ?? ""),
      );
      const text = `new finding ${renderFinding(finding)}`;
      if (!keep(chosen, "declaration", text)) refuse(text);
    }
    for (const [index, set] of EDGE_SET_NAMES.entries()) {
      for (const component of fileCycles(after, set)) {
        if (!isNewComponent(component, filesBefore[index]!)) continue;
        const members = new Set(component);
        const text = `new cycle ${set}: ${component.join(", ")}`;
        const chosen = active.filter(
          ({ statement, piece }) => members.has(statement.importer) && members.has(piece.home),
        );
        if (!keep(chosen, "cycle", text)) refuse(text);
      }
      for (const component of moduleCycles(after, tree.plannedOf, set)) {
        if (!isNewComponent(component, modulesBefore[index]!)) continue;
        const members = new Set(component);
        const text = `new module cycle ${set}: ${component.join(", ")}`;
        const chosen = active.filter(({ statement, piece }) => {
          const from = tree.plannedOf.get(statement.importer) ?? "";
          const to = tree.plannedOf.get(piece.home) ?? "";
          return from !== to && members.has(from) && members.has(to);
        });
        if (!keep(chosen, "cycle", text)) refuse(text);
      }
    }
    if (kept) {
      // A kept statement changes the loads of others, so they are judged again.
      reload();
      continue;
    }
    const texts = new Map([...tree.texts, ...edited]);
    for (const fault of addedFaults(tree, { graph: after, texts, shims })) refuse(fault);
    return { edited, modules, graph: after, refusals };
  }
}

function candidateKind(tree: Tree, path: string): DoorsCandidateKind {
  if (tree.shims.has(path)) return "shim";
  if (moduleOfPath(path, tree.declared) !== null) return "inner";
  const own = tree.bindings
    .names(path)
    .some((name) => tree.bindings.resolve(path, name)?.file === path);
  return own ? "mixed forwarder" : "forwarder";
}

function candidateRows(tree: Tree, homes: Homes): DoorsCandidate[] {
  const importers = new Map<string, Set<string>>();
  for (const { importer, target } of tree.statements) {
    if (target === null) continue;
    const known = importers.get(target) ?? new Set<string>();
    known.add(importer);
    importers.set(target, known);
  }
  const rows: DoorsCandidate[] = [];
  for (const path of tree.graph.files.map((file) => file.path)) {
    if (!homes.isCandidate(path)) continue;
    const module = moduleOfPath(path, tree.declared);
    const from = importers.get(path) ?? new Set<string>();
    if (
      module !== null &&
      [...from].every((file) => moduleOfPath(file, tree.declared) === module)
    ) {
      continue;
    }
    const targets = tree.bindings
      .names(path)
      .map((name) => homes.homeOf(null, path, { name, type: true }))
      .flatMap((home) => ("path" in home ? [home.path] : []));
    const kind = candidateKind(tree, path);
    rows.push({
      path,
      kind,
      door: targets.toSorted(compareCodeUnits)[0] ?? "",
      importerCount: from.size,
      forwardedNames: [],
      references: [],
      drained: (kind === "shim" || kind === "forwarder") && from.size === 0,
    });
  }
  return rows;
}

function mocksOf(
  tree: Tree,
  selected: ReadonlySet<string>,
  within: ReadonlyArray<string>,
): DoorsMock[] {
  const moves = new Map([...selected].map((path) => [path, path]));
  const mocks: DoorsMock[] = [];
  for (const [file, text] of tree.texts) {
    if (!isTestSource(file) || !withinMatches(file, within)) continue;
    const exists = (path: string): boolean => tree.workspace.diskKind(path) === "file";
    for (const edit of mockEdits(file, text, moves, exists).edits) {
      mocks.push({
        importer: file,
        line: text.slice(0, edit.start).split("\n").length,
        oldTarget: edit.source,
        specifier: text.slice(edit.start, edit.end),
      });
    }
  }
  return mocks.toSorted((a, b) => compareCodeUnits(a.importer, b.importer) || a.line - b.line);
}

function keptRows(statements: ReadonlyArray<MovableStatement>): DoorsKept[] {
  const rows: DoorsKept[] = [];
  for (const { importer, line, oldTarget, pieces } of statements) {
    for (const { kept, names } of pieces) {
      if (kept === null) continue;
      rows.push({ importer, line, oldTarget, ...kept, names: names.map((entry) => entry.name) });
    }
  }
  return sortKept(rows);
}

function retargetedRows(statements: ReadonlyArray<MovableStatement>): DoorsRetargeted[] {
  return moving(statements).map(({ statement, piece }) => ({
    importer: statement.importer,
    line: statement.line,
    oldTarget: statement.oldTarget,
    door: piece.home,
    names: piece.names.map((entry) => entry.name),
  }));
}

/**
 * The `allow` of each catalogue row without a declaration: the modules
 * its files import by the plan. The row of a module without files states
 * a plan and stays.
 */
function undeclaredAllows(tree: Tree, graph: ModuleGraph): Map<string, ReadonlyArray<string>> {
  const rows = tree.catalogue?.modules ?? [];
  const filled = new Set(tree.plannedOf.values());
  const place = new Map(rows.map(({ name, layer }, index) => [name, { layer, index }] as const));
  const imported = new Map(
    rows
      .filter(({ name }) => filled.has(name) && !tree.declared.has(name))
      .map(({ name }) => [name, new Set<string>()]),
  );
  for (const edge of graph.edges) {
    const from = tree.plannedOf.get(edge.from);
    const to = tree.plannedOf.get(edge.to);
    if (from === undefined || to === undefined) continue;
    const [own, other] = [place.get(from)!, place.get(to)!];
    if (other.index >= own.index || !PERMITTED[own.layer].has(other.layer)) continue;
    imported.get(from)?.add(to);
  }
  return new Map(
    [...imported].map(([name, names]) => [name, [...names].toSorted(compareCodeUnits)]),
  );
}

/** Write the changed declarations and the catalogue rows into the workspace. */
function writeDeclarations(
  tree: Tree,
  modules: ReadonlyArray<DeclaredModule>,
  graph: ModuleGraph,
): void {
  const { workspace } = tree;
  const read = (path: string): string | null => {
    const bytes = workspace.read(path);
    return bytes === null ? null : new TextDecoder().decode(bytes);
  };
  const changed = modules.filter((module) => !tree.modules.includes(module));
  for (const module of changed) {
    workspace.write(module.path, bytesOf(declarationText(read(module.path)!, module.fields!)));
  }
  const json = read(CATALOGUE_JSON);
  if (json === null || tree.catalogue === null) return;
  // Every row is computed again, because an interrupted run may have left one behind.
  const allows = undeclaredAllows(tree, graph);
  for (const { name, fields } of modules) if (fields !== null) allows.set(name, fields.allow);
  const { text, rows } = catalogueWithAllow(json, allows);
  if (JSON.stringify(JSON.parse(json)) !== JSON.stringify(JSON.parse(text))) {
    workspace.write(CATALOGUE_JSON, bytesOf(text));
  }
  const page = read(CATALOGUE_PAGE);
  if (page !== null) workspace.write(CATALOGUE_PAGE, bytesOf(markdownWithAllow(page, rows)));
}

interface Outcome {
  readonly exitCode: number;
  readonly report: Report;
  readonly pending: Workspace | null;
}

function runInner(options: DoorsOptions): Outcome {
  const tree = readTreeOf(options.root);
  const homes = new Homes(tree);
  const candidates = candidateRows(tree, homes);
  const candidatePaths = new Set(candidates.map((candidate) => candidate.path));
  const from = [...new Set(options.fromPaths.map(normalizeFilterPath))];
  const within = options.withinPaths.map(normalizeFilterPath);
  const spent: string[] = [];
  const refused: Refusal[] = [];
  for (const path of from) {
    if (candidatePaths.has(path)) continue;
    const module = path.startsWith(SOURCE_PREFIX) ? moduleOfPath(path, tree.declared) : null;
    const kind = tree.workspace.kind(path);
    if (kind === "absent" || (kind === "file" && module !== null && path !== doorOf(module))) {
      spent.push(path);
    } else {
      const detail = `${path} is not a candidate of the doors command`;
      refused.push({ from: path, code: "not-candidate", detail });
    }
  }
  const selected = from.length === 0 ? candidatePaths : new Set(from);
  const blank = {
    candidates,
    retargeted: [],
    kept: [],
    mocks: [],
    createdForwarders: [],
    drained: sortedUnique(spent),
    followUps: [],
    edited: [],
  };
  if (refused.length > 0) {
    const refusals = refused.toSorted((a, b) => compareCodeUnits(a.from, b.from));
    const report = baseReport(options.dryRun, refusals, blank);
    return { exitCode: EXIT_REFUSED, pending: null, report };
  }
  const guards = new PieceGuards(
    tree,
    createGuardContext({
      graph: tree.graph,
      workspace: tree.workspace,
      modules: tree.modules,
      shims: tree.shims,
      plannedOf: tree.plannedOf,
      byTarget: new Map(),
      byModule: new Map(),
    }),
  );
  const statements: MovableStatement[] = [];
  const examined = new Set<string>();
  for (const scanned of tree.statements) {
    if (scanned.target === null || !selected.has(scanned.target)) continue;
    examined.add(scanned.target);
    if (!withinMatches(scanned.importer, within)) continue;
    const own = moduleOfPath(scanned.importer, tree.declared);
    if (
      scanned.names === null &&
      own !== null &&
      own === moduleOfPath(scanned.target, tree.declared)
    )
      continue;
    const statement = movableStatement(homes, scanned);
    if (statement === null) continue;
    for (const piece of statement.pieces) if (piece.kept === null) guards.judge(statement, piece);
    statements.push(statement);
  }
  statements.sort(
    (a, b) =>
      compareCodeUnits(a.importer, b.importer) || a.line - b.line || a.site.start - b.site.start,
  );
  keepMocked(tree, statements);
  const inputs = loadInputs(
    tree,
    tree.statements,
    statements,
    memo((path: string) => hasTopLevelEffect(tree.workspace, path)),
  );
  const judgeLoads = (): void => keepLoadChanges(inputs);
  judgeLoads();
  const { edited, modules, graph, refusals } = combine(tree, statements, judgeLoads);
  const retargeted = retargetedRows(statements);
  const shared = {
    ...blank,
    retargeted,
    kept: keptRows(statements),
    mocks: mocksOf(tree, selected, within),
    createdForwarders: sortedUnique(
      moving(statements)
        .filter(
          ({ statement, piece }) =>
            rawImportOf(statement.site.node)!.form === "re-export" &&
            moduleOfPath(statement.importer, tree.declared) === null &&
            !candidatePaths.has(statement.importer) &&
            tree.doors.has(piece.home),
        )
        .map(({ statement }) => statement.importer),
    ),
    drained: sortedUnique([
      ...spent,
      ...from.filter((path) => candidatePaths.has(path) && !examined.has(path)),
    ]),
  };
  if (refusals.length > 0) {
    const report = baseReport(options.dryRun, refusals, shared);
    return { exitCode: EXIT_REFUSED, pending: null, report };
  }
  const { workspace } = tree;
  for (const [path, text] of edited) workspace.write(path, bytesOf(text));
  writeDeclarations(tree, modules, graph);
  const counts = new Map<string, number>();
  for (const { importer } of retargeted) counts.set(importer, (counts.get(importer) ?? 0) + 1);
  const changed = workspace.changedPaths();
  const reachable = new TreeFacts(tree.root, tree.graph).openclawReachable();
  const report = baseReport(options.dryRun, [], {
    ...shared,
    edited: changed
      .map((path) => ({ path, replacements: counts.get(path) ?? 1 }))
      .toSorted((a, b) => compareCodeUnits(a.path, b.path)),
    followUps: [
      FOLLOW_UP.format,
      ...(changed.length > 0 ? [FOLLOW_UP.boundaries, FOLLOW_UP.boundariesCheck] : []),
      ...(changed.length > 0 && tree.catalogue !== null ? [FOLLOW_UP.catalogue] : []),
      ...(changed.some((path) => reachable.has(path)) ? [FOLLOW_UP.openclaw] : []),
    ],
  });
  return { exitCode: EXIT_OK, pending: options.dryRun ? null : workspace, report };
}

function memo(of: (path: string) => boolean): (path: string) => boolean {
  const known = new Map<string, boolean>();
  return (path) => {
    const cached = known.get(path);
    if (cached !== undefined) return cached;
    const value = of(path);
    known.set(path, value);
    return value;
  };
}

/** Run the option. Never throws for anything a tree holds. */
export function runDoorsByLoadPoints(options: DoorsOptions): { exitCode: number; report: Report } {
  let outcome: Outcome;
  try {
    outcome = runInner(options);
  } catch (error) {
    const detail = `cannot read the tree: ${(error as Error).message}`;
    return {
      exitCode: EXIT_INPUT,
      report: emptyDoorsReport(options.dryRun, [{ from: "", code: "usage", detail }]),
    };
  }
  const { exitCode, pending, report } = outcome;
  const stopped = pending === null ? null : applyChanges(pending, report);
  return stopped ?? { exitCode, report };
}
