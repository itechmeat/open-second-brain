/**
 * The guards of the `doors` command of the relocation tool (design
 * Decision 3): the fixed order in which a statement is kept, and the
 * reach, load and declaration facts those guards read. Every guard
 * judges one statement alone; the combined check before writing lives
 * in `doors.ts`.
 */

import ts from "typescript-api";

import { matchesForbidden } from "../boundaries/allow.ts";
import { isRunTime } from "../boundaries/cycles.ts";
import type { DeclaredModule } from "../boundaries/declarations.ts";
import { directionFaults } from "../boundaries/directions.ts";
import { moduleOfPath } from "../boundaries/doors.ts";
import { collectImports, isDynamicImport } from "../boundaries/imports.ts";
import { doorOf } from "../boundaries/source-facts.ts";
import type { ShimTargets } from "../boundaries/shims.ts";
import {
  compareCodeUnits,
  type ImportEdge,
  type ModuleGraph,
  type RawImport,
} from "../boundaries/types.ts";
import { SOURCE_PREFIX, unitOf } from "../boundaries/units.ts";
import { isTestSource } from "./references.ts";
import { doorFacts } from "./steps.ts";
import { parseSource, resolvedPath } from "./syntax.ts";
import type { DoorsCandidateKind, DoorsKeepReason } from "./types.ts";
import { textOf, type Workspace } from "./workspace.ts";

/** One candidate a guard judges a statement against. */
export interface GuardCandidate {
  readonly path: string;
  readonly kind: DoorsCandidateKind;
  readonly door: string;
  readonly doorUnit: string;
  /** The shim target, the inner file, or the forwarder file itself. */
  readonly targetFile: string;
  /** For a forwarder: the exported name to the name and door it forwards from. */
  readonly forwarded: ReadonlyMap<string, { readonly doorName: string; readonly door: string }>;
}

/** The names one statement requests, with whether each is a type request. */
export type RequestedNames = ReadonlyArray<{ readonly name: string; readonly type: boolean }>;

/** The outcome of the guards for one statement. */
export type GuardOutcome =
  | { readonly retarget: true; readonly target: string }
  | {
      readonly retarget: false;
      readonly reason: DoorsKeepReason;
      readonly names: ReadonlyArray<string>;
    };

interface Reach {
  readonly files: ReadonlySet<string>;
  readonly externals: ReadonlySet<string>;
}

/** What the guards read of the tree, built once per run. */
export interface GuardContext {
  readonly graph: ModuleGraph;
  readonly workspace: Workspace;
  readonly modules: ReadonlyArray<DeclaredModule>;
  readonly modulesByName: ReadonlyMap<string, DeclaredModule>;
  readonly declaredSet: ReadonlySet<string>;
  readonly shims: ShimTargets;
  readonly plannedOf: ReadonlyMap<string, string>;
  readonly byTarget: ReadonlyMap<string, number>;
  readonly byModule: ReadonlyMap<string, number>;
  readonly runtimeByFrom: ReadonlyMap<string, ReadonlyArray<ImportEdge>>;
  readonly valueByFrom: ReadonlyMap<string, ReadonlyArray<ImportEdge>>;
  readonly edgesByFrom: ReadonlyMap<string, ReadonlyArray<ImportEdge>>;
  readonly allAdjacency: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly plannedAdjacency: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly unresolved: ReadonlySet<string>;
  readonly fileSet: ReadonlySet<string>;
  readonly reachCache: Map<string, Reach>;
  readonly valueReachCache: Map<string, Reach>;
  readonly moduleReachCache: Map<string, Reach>;
  readonly doorForwardsCache: Map<string, ReadonlyMap<string, boolean>>;
  /** The imports of each source file, as the graph read them. */
  readonly importsOf: ReadonlyMap<string, ReadonlyArray<RawImport>>;
  /** Answers that depend on a file, a target or a module alone, each found once per run. */
  readonly targetForwardsCache: Map<string, ReadonlyMap<string, boolean>>;
  readonly unrecordedCache: Map<string, boolean>;
  readonly effectCache: Map<string, boolean>;
  readonly loadCache: Map<string, boolean>;
  readonly unitReachCache: Map<string, ReadonlySet<string>>;
}

/** The answer kept under `key`, computed when it is asked for the first time. */
function once<T>(cache: Map<string, T>, key: string, compute: () => T): T {
  const known = cache.get(key);
  if (known !== undefined) return known;
  const value = compute();
  cache.set(key, value);
  return value;
}

const ALLOWED_ADDED_EXTERNALS: ReadonlySet<string> = new Set([
  "node:crypto",
  "node:fs",
  "node:path",
]);

function countKey(module: string, path: string): string {
  return `${module}\u0000${path}`;
}

/** The unit of a source path, or `null` outside `src/` or directly in it. */
export function srcUnit(path: string): string | null {
  if (!path.startsWith(SOURCE_PREFIX)) return null;
  return unitOf(path);
}

/** Build the guard context of one run. */
export function createGuardContext(args: {
  readonly graph: ModuleGraph;
  readonly workspace: Workspace;
  readonly modules: ReadonlyArray<DeclaredModule>;
  readonly shims: ShimTargets;
  readonly plannedOf: ReadonlyMap<string, string>;
  readonly byTarget: ReadonlyMap<string, number>;
  readonly byModule: ReadonlyMap<string, number>;
}): GuardContext {
  const runtimeByFrom = new Map<string, ImportEdge[]>();
  const valueByFrom = new Map<string, ImportEdge[]>();
  for (const edge of [...args.graph.edges, ...args.graph.importerEdges]) {
    if (!isRunTime(edge)) continue;
    runtimeByFrom.set(edge.from, [...(runtimeByFrom.get(edge.from) ?? []), edge]);
    if (!edge.kinds.includes("value")) continue;
    valueByFrom.set(edge.from, [...(valueByFrom.get(edge.from) ?? []), edge]);
  }
  const edgesByFrom = new Map<string, ImportEdge[]>();
  const allAdjacency = new Map<string, string[]>();
  for (const edge of [...args.graph.edges, ...args.graph.importerEdges]) {
    edgesByFrom.set(edge.from, [...(edgesByFrom.get(edge.from) ?? []), edge]);
    if (edge.external) continue;
    allAdjacency.set(edge.from, [...(allAdjacency.get(edge.from) ?? []), edge.to]);
  }
  const plannedSets = new Map<string, Set<string>>();
  for (const edge of args.graph.edges) {
    if (edge.external) continue;
    const from = args.plannedOf.get(edge.from);
    const to = args.plannedOf.get(edge.to);
    if (from === undefined || to === undefined || from === to) continue;
    plannedSets.set(from, (plannedSets.get(from) ?? new Set()).add(to));
  }
  return {
    graph: args.graph,
    workspace: args.workspace,
    modules: args.modules,
    modulesByName: new Map(args.modules.map((module) => [module.name, module])),
    declaredSet: new Set(args.modules.map((module) => module.name)),
    shims: args.shims,
    plannedOf: args.plannedOf,
    byTarget: args.byTarget,
    byModule: args.byModule,
    runtimeByFrom,
    valueByFrom,
    edgesByFrom,
    allAdjacency,
    plannedAdjacency: new Map(
      [...plannedSets].map(([from, targets]) => [from, [...targets].toSorted(compareCodeUnits)]),
    ),
    unresolved: new Set(
      args.graph.files.filter((file) => file.unresolvedDynamic > 0).map((file) => file.path),
    ),
    fileSet: new Set(args.graph.files.map((file) => file.path)),
    reachCache: new Map(),
    valueReachCache: new Map(),
    moduleReachCache: new Map(),
    doorForwardsCache: new Map(),
    importsOf: new Map(args.graph.files.map((file) => [file.path, file.imports])),
    targetForwardsCache: new Map(),
    unrecordedCache: new Map(),
    effectCache: new Map(),
    loadCache: new Map(),
    unitReachCache: new Map(),
  };
}

/** The run-time reach of `starts` over edges already limited to run-time ones. */
function computeRunTimeReach(
  edgesFrom: ReadonlyMap<string, ReadonlyArray<ImportEdge>>,
  starts: ReadonlyArray<string>,
): Reach {
  const files = new Set<string>(starts);
  const externals = new Set<string>();
  const queue = [...starts];
  while (queue.length > 0) {
    const path = queue.shift()!;
    for (const edge of edgesFrom.get(path) ?? []) {
      if (edge.external) externals.add(edge.to);
      else if (!files.has(edge.to)) {
        files.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  return { files, externals };
}

function runtimeReach(ctx: GuardContext, starts: ReadonlyArray<string>): Reach {
  const key = starts.toSorted(compareCodeUnits).join("\u0000");
  const cached = ctx.reachCache.get(key);
  if (cached !== undefined) return cached;
  const reach = computeRunTimeReach(ctx.runtimeByFrom, starts);
  ctx.reachCache.set(key, reach);
  return reach;
}

function valueReach(ctx: GuardContext, starts: ReadonlyArray<string>): Reach {
  const key = starts.toSorted(compareCodeUnits).join("\u0000");
  const cached = ctx.valueReachCache.get(key);
  if (cached !== undefined) return cached;
  const reach = computeRunTimeReach(ctx.valueByFrom, starts);
  ctx.valueReachCache.set(key, reach);
  return reach;
}

function moduleReach(ctx: GuardContext, moduleName: string): Reach {
  const cached = ctx.moduleReachCache.get(moduleName);
  if (cached !== undefined) return cached;
  const starts = ctx.graph.files
    .filter((file) => moduleOfPath(file.path, ctx.declaredSet) === moduleName)
    .map((file) => file.path);
  const reach = runtimeReach(ctx, starts);
  ctx.moduleReachCache.set(moduleName, reach);
  return reach;
}

/** Every file reached from `starts` over edges of any kind, the starts included. */
export function reachOverAll(
  ctx: GuardContext,
  starts: ReadonlyArray<string>,
): ReadonlySet<string> {
  const seen = new Set<string>(starts);
  const queue = [...starts];
  while (queue.length > 0) {
    const path = queue.shift()!;
    for (const next of ctx.allAdjacency.get(path) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

function setForward(into: Map<string, boolean>, name: string, value: boolean): void {
  into.set(name, (into.get(name) ?? false) || value);
}

function bindingTexts(name: ts.BindingName, into: string[]): void {
  if (ts.isIdentifier(name)) into.push(name.text);
  else
    for (const element of name.elements)
      if (ts.isBindingElement(element)) bindingTexts(element.name, into);
}

function collectDefinedExports(statement: ts.Statement, into: Map<string, boolean>): void {
  const modifiers = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []) : [];
  if (!modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) return;
  if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
    setForward(into, statement.name.text, false);
  } else if (
    ts.isFunctionDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    ts.isEnumDeclaration(statement)
  ) {
    if (statement.name !== undefined) setForward(into, statement.name.text, true);
  } else if (ts.isVariableStatement(statement)) {
    const names: string[] = [];
    for (const declaration of statement.declarationList.declarations)
      bindingTexts(declaration.name, names);
    for (const name of names) setForward(into, name, true);
  }
}

function collectStarExports(
  ctx: GuardContext,
  path: string,
  seen: Set<string>,
  into: Map<string, boolean>,
): void {
  if (seen.has(path)) return;
  seen.add(path);
  const bytes = ctx.workspace.read(path);
  const text = bytes === null ? null : textOf(bytes);
  if (text === null) return;
  for (const statement of parseSource(path, text).statements) {
    if (ts.isExportDeclaration(statement)) {
      collectExportClause(statement, path, seen, into, ctx, true);
    } else {
      collectDefinedExports(statement, into);
    }
  }
}

function collectExportClause(
  statement: ts.ExportDeclaration,
  fromPath: string,
  seen: Set<string>,
  into: Map<string, boolean>,
  ctx: GuardContext,
  star: boolean,
): void {
  const clause = statement.exportClause;
  const literal = statement.moduleSpecifier;
  if (literal === undefined || !ts.isStringLiteral(literal)) {
    if (clause !== undefined && ts.isNamedExports(clause)) {
      for (const element of clause.elements) {
        if (star && element.name.text === "default") continue;
        setForward(into, element.name.text, !statement.isTypeOnly && !element.isTypeOnly);
      }
    }
    return;
  }
  if (clause === undefined) {
    const target = resolvedPath(fromPath, literal.text, ctx.fileSet);
    if (target !== null) collectStarExports(ctx, target, seen, into);
  } else if (ts.isNamespaceExport(clause)) {
    setForward(into, clause.name.text, true);
  } else {
    for (const element of clause.elements) {
      if (star && element.name.text === "default") continue;
      setForward(into, element.name.text, !statement.isTypeOnly && !element.isTypeOnly);
    }
  }
}

function doorForwardsTotal(ctx: GuardContext, doorUnit: string): ReadonlyMap<string, boolean> {
  const cached = ctx.doorForwardsCache.get(doorUnit);
  if (cached !== undefined) return cached;
  const forwards = new Map<string, boolean>();
  const door = doorOf(doorUnit);
  const bytes = ctx.workspace.read(door);
  const text = bytes === null ? null : textOf(bytes);
  if (text !== null) {
    const seen = new Set<string>([door]);
    for (const statement of parseSource(door, text).statements) {
      if (ts.isExportDeclaration(statement)) {
        collectExportClause(statement, door, seen, forwards, ctx, false);
      } else {
        collectDefinedExports(statement, forwards);
      }
    }
  }
  ctx.doorForwardsCache.set(doorUnit, forwards);
  return forwards;
}

/** The names of a `const { ... } = await import("...")` destructuring, or `null`. */
export function destructuredDynamicNames(node: ts.Node): string[] | null {
  if (!ts.isCallExpression(node) || !isDynamicImport(node)) return null;
  const awaited = node.parent;
  if (awaited === undefined || !ts.isAwaitExpression(awaited)) return null;
  const declaration = awaited.parent;
  if (!ts.isVariableDeclaration(declaration) || declaration.initializer !== awaited) return null;
  if (!ts.isObjectBindingPattern(declaration.name)) return null;
  const list = declaration.parent;
  if (!ts.isVariableDeclarationList(list)) return null;
  if ((list.flags & ts.NodeFlags.Const) === 0) return null;
  const names: string[] = [];
  for (const element of declaration.name.elements) {
    if (
      element.dotDotDotToken !== undefined ||
      element.propertyName !== undefined ||
      element.initializer !== undefined ||
      !ts.isIdentifier(element.name)
    ) {
      return null;
    }
    names.push(element.name.text);
  }
  return names.length === 0 ? null : names;
}

/** Whether retargeting to `newTarget` would need a change of a declaration. */
function declarationNeeded(
  ctx: GuardContext,
  importer: string,
  candidate: GuardCandidate,
  newTarget: string,
  newModule: string,
): boolean {
  const importerModuleName = moduleOfPath(importer, ctx.declaredSet);
  if (importerModuleName !== null) {
    const module = ctx.modulesByName.get(importerModuleName)!;
    if (module.fields === null) {
      if (newModule !== importerModuleName) return true;
    } else {
      const fields = module.fields;
      if (newModule !== importerModuleName && !fields.allow.includes(newModule)) return true;
      const oldModule = moduleOfPath(candidate.path, ctx.declaredSet);
      if (
        oldModule !== null &&
        oldModule !== newModule &&
        oldModule !== importerModuleName &&
        fields.allow.includes(oldModule) &&
        (ctx.byModule.get(countKey(importerModuleName, oldModule)) ?? 0) === 1
      ) {
        return true;
      }
      if (candidate.path.startsWith(SOURCE_PREFIX)) {
        const relative = candidate.path.slice(SOURCE_PREFIX.length);
        if (
          fields.exceptions.some((entry) => entry.imports === relative) &&
          (ctx.byTarget.get(countKey(importerModuleName, candidate.path)) ?? 0) === 1
        ) {
          return true;
        }
      }
    }
  }
  return forbiddenReached(ctx, importer, newTarget);
}

/** Whether a declared module that reaches `importer` would reach an entry of its `forbidExternal` through `newTarget`. */
export function forbiddenReached(ctx: GuardContext, importer: string, newTarget: string): boolean {
  const newReach = runtimeReach(ctx, [newTarget]);
  for (const module of ctx.modules) {
    const entries = module.fields?.forbidExternal;
    if (entries === undefined || entries === null || entries.length === 0) continue;
    const before = moduleReach(ctx, module.name);
    const reachesImporter =
      moduleOfPath(importer, ctx.declaredSet) === module.name || before.files.has(importer);
    if (!reachesImporter) continue;
    for (const entry of entries) {
      const added = [...newReach.externals].some(
        (target) =>
          matchesForbidden(target, entry) &&
          ![...before.externals].some((t) => matchesForbidden(t, entry)),
      );
      if (added) return true;
    }
    for (const file of newReach.files) {
      if (!before.files.has(file) && ctx.unresolved.has(file)) return true;
    }
  }
  return false;
}

/** Whether the edge from `importer` to `newTarget` is a direction fault of rule Y2. */
export function boundaryFault(ctx: GuardContext, importer: string, newTarget: string): boolean {
  if (!importer.startsWith(SOURCE_PREFIX)) return false;
  const fake: ModuleGraph = {
    ...ctx.graph,
    edges: [
      {
        from: importer,
        to: newTarget,
        external: false,
        kinds: ["value"],
        forms: ["import-from"],
        exportStar: false,
      },
    ],
  };
  const policy = { hostPaths: [], shims: new Set(ctx.shims.keys()) };
  return directionFaults(fake, policy).length > 0;
}

/** The requested names the door does not forward under the same name and kind. */
function withheldNames(
  ctx: GuardContext,
  candidate: GuardCandidate,
  requested: RequestedNames,
): string[] {
  const isForwarder = candidate.kind === "forwarder" || candidate.kind === "mixed forwarder";
  const forwards = isForwarder
    ? doorForwardsTotal(ctx, candidate.doorUnit)
    : once(
        ctx.targetForwardsCache,
        candidate.targetFile,
        () => doorFacts(ctx.workspace, candidate.targetFile, ctx.fileSet).forwards,
      );
  const missing: string[] = [];
  for (const { name, type } of requested) {
    if (isForwarder) {
      const forwarded = candidate.forwarded.get(name);
      if (
        forwarded === undefined ||
        forwarded.door !== candidate.door ||
        forwarded.doorName !== name
      ) {
        if (!missing.includes(name)) missing.push(name);
        continue;
      }
    }
    const forwarded = forwards.get(name);
    if ((forwarded === undefined || (!type && !forwarded)) && !missing.includes(name)) {
      missing.push(name);
    }
  }
  return missing;
}

function isEffectFreeInitializer(node: ts.Expression): boolean {
  return (
    ts.isStringLiteral(node) ||
    ts.isNumericLiteral(node) ||
    ts.isBigIntLiteral(node) ||
    ts.isRegularExpressionLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword ||
    ts.isIdentifier(node) ||
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node)
  );
}

function hasDecorators(node: ts.Node): boolean {
  return ts.canHaveDecorators(node) && (ts.getDecorators(node) ?? []).length > 0;
}

/**
 * Whether defining the class runs code: a decorator, a base class that
 * is no plain name, a computed member name, a static block or a static
 * initializer.
 */
function classHasEffect(node: ts.ClassDeclaration): boolean {
  if (hasDecorators(node)) return true;
  for (const clause of node.heritageClauses ?? []) {
    if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
    if (clause.types.some((type) => !ts.isIdentifier(type.expression))) return true;
  }
  for (const member of node.members) {
    if (ts.isClassStaticBlockDeclaration(member)) return true;
    if (member.name !== undefined && ts.isComputedPropertyName(member.name)) return true;
    if (hasDecorators(member)) return true;
    if (
      ts.isFunctionLike(member) &&
      member.parameters.some((parameter) => hasDecorators(parameter))
    ) {
      return true;
    }
    if (
      ts.isPropertyDeclaration(member) &&
      member.initializer !== undefined &&
      (ts.getModifiers(member) ?? []).some(
        (modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword,
      )
    ) {
      return true;
    }
  }
  return false;
}

function statementHasEffect(statement: ts.Statement): boolean {
  if (ts.isImportDeclaration(statement)) return statement.importClause === undefined;
  if (ts.isExportDeclaration(statement)) return false;
  if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) return false;
  if (ts.isFunctionDeclaration(statement)) return false;
  if (ts.isClassDeclaration(statement)) return classHasEffect(statement);
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.some(
      (declaration) =>
        declaration.initializer !== undefined &&
        (!ts.isIdentifier(declaration.name) || !isEffectFreeInitializer(declaration.initializer)),
    );
  }
  return true;
}

/** Whether a file holds a top-level statement with an effect. */
export function hasTopLevelEffect(workspace: Workspace, path: string): boolean {
  const bytes = workspace.read(path);
  if (bytes === null) return false;
  const text = textOf(bytes);
  if (text === null) return true;
  return parseSource(path, text).statements.some(statementHasEffect);
}

/**
 * Whether a file outside `src/` holds a run-time import the graph does
 * not record. The graph keeps only the edges of such a file to source
 * files, so a helper beside it or a package it loads is out of sight of
 * the reach; a `node:` built-in may be dropped and counts as recorded.
 */
function hasUnrecordedImport(ctx: GuardContext, path: string): boolean {
  const bytes = ctx.workspace.read(path);
  const text = bytes === null ? null : textOf(bytes);
  if (text === null) return true;
  const recorded = ctx.edgesByFrom.get(path) ?? [];
  const isSource = ctx.fileSet.has(path);
  const imports = ctx.importsOf.get(path) ?? collectImports(parseSource(path, text)).imports;
  return imports.some((raw) => {
    if (raw.kind === "type" || raw.specifier.startsWith("node:")) return false;
    const target = resolvedPath(path, raw.specifier, ctx.fileSet);
    if (target !== null && ctx.fileSet.has(target)) {
      return !recorded.some(
        (edge) => !edge.external && edge.to === target && edge.kinds.includes(raw.kind),
      );
    }
    if (!isSource) return true;
    const joined = resolvedPath(path, raw.specifier);
    const identity = joined === null ? raw.specifier : `./${joined}`;
    return !recorded.some(
      (edge) => edge.external && edge.to === identity && edge.kinds.includes(raw.kind),
    );
  });
}

/** Whether retargeting to the door changes what loads only inside the door module. */
function loadOk(ctx: GuardContext, candidate: GuardCandidate): boolean {
  return once(ctx.loadCache, candidate.path, () => computeLoadOk(ctx, candidate));
}

function computeLoadOk(ctx: GuardContext, candidate: GuardCandidate): boolean {
  const doorReach = valueReach(ctx, [candidate.door]);
  const oldReach = valueReach(ctx, [candidate.path]);
  for (const file of doorReach.files) {
    if (!oldReach.files.has(file) && srcUnit(file) !== candidate.doorUnit) return false;
  }
  for (const target of doorReach.externals) {
    if (!oldReach.externals.has(target) && !ALLOWED_ADDED_EXTERNALS.has(target)) return false;
  }
  for (const file of oldReach.files) {
    if (once(ctx.unrecordedCache, file, () => hasUnrecordedImport(ctx, file))) return false;
    if (
      !doorReach.files.has(file) &&
      once(ctx.effectCache, file, () => hasTopLevelEffect(ctx.workspace, file))
    ) {
      return false;
    }
  }
  for (const target of oldReach.externals) {
    if (!doorReach.externals.has(target) && !target.startsWith("node:")) return false;
  }
  return true;
}

/** Whether retargeting to the door would close a file or planned-module cycle. */
function cycleNeeded(ctx: GuardContext, candidate: GuardCandidate, importer: string): boolean {
  const reach = once(ctx.unitReachCache, candidate.doorUnit, () => {
    const files = ctx.graph.files.filter((file) => file.unit === candidate.doorUnit);
    return reachOverAll(
      ctx,
      files.map((file) => file.path),
    );
  });
  if (reach.has(importer)) return true;
  const doorPlanned = ctx.plannedOf.get(candidate.door);
  const importerPlanned = ctx.plannedOf.get(importer);
  if (doorPlanned === undefined || importerPlanned === undefined) return false;
  if (doorPlanned === importerPlanned) return false;
  const seen = new Set<string>([doorPlanned]);
  const queue = [doorPlanned];
  while (queue.length > 0) {
    const module = queue.shift()!;
    for (const next of ctx.plannedAdjacency.get(module) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen.has(importerPlanned);
}

function kept(reason: DoorsKeepReason, names: ReadonlyArray<string>): GuardOutcome {
  return { retarget: false, reason, names };
}

/**
 * Judge one statement in the fixed order of design Decision 3. A file
 * of the target module that imports its own shim is judged by the
 * `form` and `declaration` guards only and retargets to the shim
 * target by its direct path.
 */
export function evaluateStatement(
  ctx: GuardContext,
  input: {
    readonly importer: string;
    readonly candidate: GuardCandidate;
    readonly requested: RequestedNames | null;
    readonly dynamicNames: ReadonlyArray<string> | null;
  },
): GuardOutcome {
  const candidate = input.candidate;
  const names = (input.requested ?? []).map((entry) => entry.name);
  const nameList = input.requested !== null ? names : [...(input.dynamicNames ?? [])];
  const isTest = isTestSource(input.importer);
  if (isTest && candidate.kind === "inner") {
    return kept("test-inner", nameList);
  }
  const requestedList: RequestedNames | null =
    input.requested ??
    (input.dynamicNames === null
      ? null
      : input.dynamicNames.map((name) => ({ name, type: false })));
  if (requestedList === null) {
    return kept("form", []);
  }
  const importerUnit = srcUnit(input.importer);
  if (candidate.kind !== "shim" && importerUnit !== null && importerUnit === candidate.doorUnit) {
    return kept("boundary", nameList);
  }
  if (candidate.kind === "shim" && importerUnit !== null && importerUnit === candidate.doorUnit) {
    if (
      declarationNeeded(ctx, input.importer, candidate, candidate.targetFile, candidate.doorUnit)
    ) {
      return kept("declaration", nameList);
    }
    const targetModule = moduleOfPath(candidate.targetFile, ctx.declaredSet);
    if (
      candidate.targetFile === candidate.door &&
      input.importer !== candidate.door &&
      targetModule === candidate.doorUnit
    ) {
      return kept("boundary", nameList);
    }
    return { retarget: true, target: candidate.targetFile };
  }
  if (declarationNeeded(ctx, input.importer, candidate, candidate.door, candidate.doorUnit)) {
    return kept("declaration", nameList);
  }
  const importerModuleName = moduleOfPath(input.importer, ctx.declaredSet);
  if (
    importerModuleName !== null &&
    input.importer === doorOf(importerModuleName) &&
    moduleOfPath(candidate.door, ctx.declaredSet) !== importerModuleName
  ) {
    return kept("boundary", nameList);
  }
  if (boundaryFault(ctx, input.importer, candidate.door)) {
    return kept("boundary", nameList);
  }
  const missing = withheldNames(ctx, candidate, requestedList);
  if (missing.length > 0) {
    return kept("withheld", missing);
  }
  if (!loadOk(ctx, candidate)) {
    return kept("load", nameList);
  }
  if (cycleNeeded(ctx, candidate, input.importer)) {
    return kept("cycle", nameList);
  }
  return { retarget: true, target: candidate.door };
}
