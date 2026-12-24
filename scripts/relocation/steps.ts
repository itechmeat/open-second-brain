/**
 * The three steps of rule R3 on a workspace (design Decisions 4 to 6).
 * Every step works in memory; the caller replays the recorded writes.
 */

import ts from "typescript-api";

import { isTypeOnlyClause, specifierImportedName } from "../boundaries/imports.ts";
import { DECLARATION_FILE, SOURCE_PREFIX, unitKind, unitOf } from "../boundaries/units.ts";
import type { ModuleGraph } from "../boundaries/types.ts";
import { movedBytes, shimBytesFor, type TreeFacts } from "./classify.ts";
import {
  disjointEdits,
  isTestSource,
  mockEdits,
  referenceFiles,
  wholePathEdits,
  type ReferenceEdit,
} from "./references.ts";
import {
  applyEdits,
  literalContent,
  parseSource,
  relativeSpecifier,
  resolvedPath,
  shimExportSites,
  specifierSites,
  type SpecifierSite,
  type TextEdit,
} from "./syntax.ts";
import { sortedUnique, type Move, type Plan, type Refusal } from "./types.ts";
import { bytesOf, isShimBytes, textOf, type Workspace } from "./workspace.ts";

/** What one plan would still do to the tree, for the overlap comparison (design Decision 7). */
export interface PendingRun {
  /** Every endpoint pair of the plan, resources included. */
  readonly moves: ReadonlyArray<Move>;
  /** Every file the run would write or delete; empty when the run is refused. */
  readonly touched: ReadonlyArray<string>;
  /** Whether nothing is left to do: every move applied, nothing to write. */
  readonly completed: boolean;
  readonly log: StepLog;
}

/** The pending form of a computed run. */
export function pendingRun(
  moves: ReadonlyArray<Move>,
  refusals: ReadonlyArray<Refusal>,
  workspace: Workspace,
  log: StepLog,
): PendingRun {
  return {
    moves,
    touched: refusals.length > 0 ? [] : workspace.changedPaths(),
    completed: refusals.length === 0 && workspace.operations.length === 0,
    log,
  };
}

/**
 * The overlap refusals of the primary run against the others: one per
 * other run that is not completed and shares an endpoint or a touched
 * file with the primary, named by the first primary move it concerns.
 */
export function overlapRefusals(
  primary: PendingRun,
  others: ReadonlyArray<{ readonly label: string; readonly pending: PendingRun }>,
): Refusal[] {
  if (primary.completed) return [];
  const endpoints = (run: PendingRun): string[] =>
    run.moves.flatMap((move) => [move.from, move.to]);
  const primaryPaths = new Set([...endpoints(primary), ...primary.touched]);
  const refusals: Refusal[] = [];
  for (const { label, pending } of others) {
    if (pending.completed) continue;
    const shared = sortedUnique(
      [...endpoints(pending), ...pending.touched].filter((path) => primaryPaths.has(path)),
    );
    if (shared.length === 0) continue;
    const affected = primary.moves
      .filter((move) => {
        const own = [move.from, move.to, ...(primary.log.touchedBy.get(move.from) ?? [])];
        return own.some((path) => shared.includes(path));
      })
      .map((move) => move.from);
    const from =
      sortedUnique(affected)[0] ?? sortedUnique(primary.moves.map((move) => move.from))[0]!;
    refusals.push({ from, code: "overlap", detail: `${label}: ${shared.join(", ")}` });
  }
  return refusals;
}

/** The note of an importer that `rewrite` leaves on a shim of a declared destination. */
export const KEPT_ON_SHIM = "kept on shim";

/** What a step changed, kept per path and per move. */
export class StepLog {
  readonly replacements = new Map<string, number>();
  readonly touchedBy = new Map<string, Set<string>>();
  readonly notes = new Set<string>();
  /** The importers each moved shim keeps, by the shim's path. */
  readonly kept = new Map<string, Set<string>>();

  count(path: string, count: number, source: string): void {
    this.replacements.set(path, (this.replacements.get(path) ?? 0) + count);
    this.touch(source, path);
  }

  touch(source: string, path: string): void {
    const set = this.touchedBy.get(source) ?? new Set<string>();
    set.add(path);
    this.touchedBy.set(source, set);
  }

  keep(shim: string, importer: string): void {
    const set = this.kept.get(shim) ?? new Set<string>();
    set.add(importer);
    this.kept.set(shim, set);
    this.notes.add(`${KEPT_ON_SHIM}: ${importer} -> ${shim}`);
  }
}

function writeEdited(
  workspace: Workspace,
  log: StepLog,
  path: string,
  text: string,
  edits: ReadonlyArray<TextEdit & { readonly source: string }>,
): void {
  const changed = edits.filter((edit) => text.slice(edit.start, edit.end) !== edit.text);
  if (changed.length === 0) return;
  workspace.write(path, bytesOf(applyEdits(text, changed)));
  const bySource = new Map<string, number>();
  for (const edit of changed) bySource.set(edit.source, (bySource.get(edit.source) ?? 0) + 1);
  for (const [source, count] of bySource) log.count(path, count, source);
}

/**
 * Step one for every fresh and moved move: write the destinations,
 * replace the sources with shims, retarget earlier shims (R4) and
 * update the references that are not imports (R5).
 */
export function runMove(
  facts: TreeFacts,
  workspace: Workspace,
  plan: Plan,
  fresh: ReadonlyArray<Move>,
  moving: ReadonlyArray<Move>,
  log: StepLog,
): void {
  for (const move of fresh) {
    const moved = movedBytes(workspace, plan, move);
    if (!("bytes" in moved)) throw new Error(`move: ${move.from} was not checked`);
    workspace.write(move.to, moved.bytes);
    log.touch(move.from, move.to);
  }
  for (const move of fresh) {
    const shim = shimBytesFor(plan, move, workspace.read(move.to)!);
    if (shim === null) throw new Error(`move: ${move.to} is not text`);
    if (workspace.write(move.from, shim)) log.count(move.from, 1, move.from);
  }
  const targets = new Map(moving.map((move) => [move.from, move.to]));
  const planSources = new Set(plan.moves.map((move) => move.from));
  for (const shim of facts.shimFiles(workspace)) {
    if (planSources.has(shim)) continue;
    const text = textOf(workspace.read(shim)!);
    if (text === null) continue;
    const edits: ReferenceEdit[] = [];
    for (const site of shimExportSites(parseSource(shim, text))) {
      const target = resolvedPath(shim, site.specifier);
      const final = target === null ? undefined : targets.get(target);
      if (final === undefined) continue;
      edits.push({
        ...site,
        text: literalContent(relativeSpecifier(shim, final), site.quote),
        source: target!,
      });
    }
    writeEdited(workspace, log, shim, text, edits);
  }
  updateReferences(facts, workspace, targets, log);
  noteDeclarations(facts, workspace, plan, log);
}

function updateReferences(
  facts: TreeFacts,
  workspace: Workspace,
  targets: ReadonlyMap<string, string>,
  log: StepLog,
): void {
  for (const path of referenceFiles(workspace, facts.referenceCandidates())) {
    const bytes = workspace.read(path);
    if (bytes === null || isShimBytes(bytes)) continue;
    const text = textOf(bytes);
    if (text === null) continue;
    const edits: ReferenceEdit[] = targets.size === 0 ? [] : wholePathEdits(text, targets);
    if (isTestSource(path)) {
      const mocks = mockEdits(
        path,
        text,
        targets,
        (candidate) => workspace.diskKind(candidate) === "file",
      );
      edits.push(...mocks.edits);
      for (const location of mocks.unreadable)
        log.notes.add(`unreadable mock argument: ${location}`);
    }
    writeEdited(workspace, log, path, text, disjointEdits(edits));
  }
}

function noteDeclarations(facts: TreeFacts, workspace: Workspace, plan: Plan, log: StepLog): void {
  const named = plan.moves.flatMap((move) => [move.from, move.to]);
  for (const declaration of facts.graph.declarations) {
    const bytes = workspace.original(declaration.path);
    const text = bytes === null ? null : textOf(bytes);
    if (text === null) continue;
    for (const path of named) {
      const short = path.slice("src/".length);
      if (namesPath(text, path) || namesPath(text, short)) {
        log.notes.add(`${declaration.path} names ${path}`);
      }
    }
  }
}

function namesPath(text: string, path: string): boolean {
  return wholePathEdits(text, new Map([[path, path]])).length > 0;
}

/** Every file with an import edge to `target` in either edge list. */
export function importersOf(graph: ModuleGraph, target: string): string[] {
  const found = new Set<string>();
  for (const edge of [...graph.edges, ...graph.importerEdges]) {
    if (!edge.external && edge.to === target) found.add(edge.from);
  }
  return [...found];
}

/** The door of the declared module that holds `path`, with the names it forwards from `path`. */
export interface DoorFacts {
  readonly unit: string;
  readonly door: string;
  readonly declared: boolean;
  readonly forwards: ReadonlyMap<string, boolean>;
}

export function doorFacts(
  workspace: Workspace,
  path: string,
  knownFiles?: ReadonlySet<string>,
): DoorFacts {
  const unit = unitOf(path)!;
  const door = `src/${unit}/index.ts`;
  const declared =
    unitKind(unit) !== "flat-root" &&
    workspace.kind(`src/${unit}/${DECLARATION_FILE}`) === "file" &&
    workspace.kind(door) === "file";
  const forwards = new Map<string, boolean>();
  const text = declared ? textOf(workspace.read(door)!) : null;
  if (text !== null) {
    for (const statement of parseSource(door, text).statements) {
      if (!ts.isExportDeclaration(statement)) continue;
      const literal = statement.moduleSpecifier;
      if (literal === undefined || !ts.isStringLiteral(literal)) continue;
      if (resolvedPath(door, literal.text, knownFiles ?? new Set([path])) !== path) continue;
      const clause = statement.exportClause;
      if (clause === undefined || !ts.isNamedExports(clause)) continue;
      for (const element of clause.elements) {
        if (specifierImportedName(element) !== element.name.text) continue;
        const value = !statement.isTypeOnly && !element.isTypeOnly;
        forwards.set(element.name.text, (forwards.get(element.name.text) ?? false) || value);
      }
    }
  }
  return { unit, door, declared, forwards };
}

/** The names a static statement requests, with whether each is a type, or `null` when it is not eligible for the door. */
export function requestedNames(node: ts.Node): Array<{ name: string; type: boolean }> | null {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    const bindings = clause?.namedBindings;
    if (clause === undefined || clause.name !== undefined || bindings === undefined) return null;
    if (!ts.isNamedImports(bindings) || bindings.elements.length === 0) return null;
    const wholeType = isTypeOnlyClause(clause);
    return bindings.elements.map((element) => ({
      name: specifierImportedName(element),
      type: wholeType || element.isTypeOnly,
    }));
  }
  if (ts.isExportDeclaration(node)) {
    const clause = node.exportClause;
    if (clause === undefined || !ts.isNamedExports(clause) || clause.elements.length === 0) {
      return null;
    }
    return clause.elements.map((element) => ({
      name: specifierImportedName(element),
      type: node.isTypeOnly || element.isTypeOnly,
    }));
  }
  return null;
}

/** Whether the door forwards every requested name unchanged, values as values. */
function serves(
  door: DoorFacts,
  names: ReadonlyArray<{ name: string; type: boolean }> | null,
): boolean {
  return (
    names !== null &&
    names.every(({ name, type }) => {
      const forwarded = door.forwards.get(name);
      return forwarded !== undefined && (type || forwarded);
    })
  );
}

/** Whether a file lies in the unit `unit`; a file outside `src/` lies in none. */
function liesIn(path: string, unit: string): boolean {
  return path.startsWith(SOURCE_PREFIX) && unitOf(path) === unit;
}

/** One statement of an importer that names a moved shim. */
interface NamedSite {
  readonly site: SpecifierSite;
  readonly source: string;
  readonly door: DoorFacts;
}

/**
 * Step two (rule R3): rewrite every importer of a moved shim. A move
 * into an undeclared unit, and an importer inside the declared module
 * that holds the new path, take the new path. An importer outside that
 * module takes its door in every statement naming a moved file of the
 * module when the door serves each of them, and otherwise changes none
 * of them and is kept on the shim.
 */
export function runRewrite(
  graph: ModuleGraph,
  workspace: Workspace,
  moved: ReadonlyArray<Move>,
  log: StepLog,
): void {
  const targets = new Map(moved.map((move) => [move.from, move.to]));
  const doors = new Map(moved.map((move) => [move.from, doorFacts(workspace, move.to)]));
  const importers = new Set(moved.flatMap((move) => importersOf(graph, move.from)));
  for (const importer of [...importers].toSorted()) {
    const bytes = workspace.read(importer);
    if (bytes === null || isShimBytes(bytes)) continue;
    const text = textOf(bytes);
    if (text === null) continue;
    const edits: ReferenceEdit[] = [];
    const edit = (named: NamedSite, target: string): void => {
      edits.push({
        ...named.site,
        text: literalContent(relativeSpecifier(importer, target), named.site.quote),
        source: named.source,
      });
    };
    const outside = new Map<string, NamedSite[]>();
    for (const site of specifierSites(parseSource(importer, text))) {
      const source = resolvedPath(importer, site.specifier);
      const to = source === null ? undefined : targets.get(source);
      if (to === undefined) continue;
      const named: NamedSite = { site, source: source!, door: doors.get(source!)! };
      if (!named.door.declared || liesIn(importer, named.door.unit)) edit(named, to);
      else outside.set(named.door.unit, [...(outside.get(named.door.unit) ?? []), named]);
    }
    for (const sites of outside.values()) {
      if (sites.every((named) => serves(named.door, requestedNames(named.site.node)))) {
        for (const named of sites) edit(named, named.door.door);
      } else {
        for (const named of sites) log.keep(named.source, importer);
      }
    }
    writeEdited(workspace, log, importer, text, edits);
  }
}

/** The importers of each moved shim that still import it. */
export function remainingImporters(
  graph: ModuleGraph,
  moved: ReadonlyArray<Move>,
): Map<string, string[]> {
  const remaining = new Map<string, string[]>();
  for (const move of moved) {
    const importers = importersOf(graph, move.from).toSorted();
    if (importers.length > 0) remaining.set(move.from, importers);
  }
  return remaining;
}

/** Step three: delete the moved shims. */
export function runRemove(workspace: Workspace, moved: ReadonlyArray<Move>, log: StepLog): void {
  for (const move of moved) {
    workspace.delete(move.from);
    log.touch(move.from, move.from);
  }
}
