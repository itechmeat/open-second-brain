/**
 * What `--by-load-points` reads of a tree to judge loads: the statements
 * the runtime loads something for, the load points, what each file does
 * as it runs, and the files the tests mock.
 *
 * Every file outside `src/` and `hooks/` is a load point of its own: a
 * test, a helper and a script are each run by themselves.
 */

import { posix } from "node:path";
import ts from "typescript-api";

import { ENTRY_POINTS, HOOKS_PREFIX, isLoadTreePath } from "../boundaries/load-points.ts";
import { isRelativeSpecifier } from "../boundaries/resolve.ts";
import type { EdgeKind } from "../boundaries/types.ts";
import { ENTRY_FILES } from "./classify.ts";
import type { BindingIndex } from "./door-bindings.ts";
import type { LoadImport, LoadInputs } from "./door-loads.ts";
import type { MovableStatement, RequestedName } from "./door-statements.ts";
import {
  READS_HOST,
  TreeEffects,
  WRITES,
  WRITES_HOST,
  type Effect,
  type Follow,
} from "./load-effects.ts";
import { loadFactsOf, loadingStatements, type LoadingStatement } from "./load-facts.ts";
import { racesOf, type StartFacts } from "./load-starts.ts";
import { isTestSource } from "./references.ts";
import { parseSource, resolvedPath, type SpecifierSite } from "./syntax.ts";

/** Modules the runtime holds itself; loading one shows nothing to the files of the tree. */
const BUILT_IN = /^(node:|bun:|bun$)/;
/** Files that hold data only. */
const DATA_FILE = /\.(json|jsonc|md|sql|toml|txt)$/;
/** A call of `mock.module`, with whatever may stand between its words. */
const MOCK_CALL = /\bmock\b[^;]{0,80}?\.\s*module\b/s;
const FILE_LITERAL = /^\S+\.ts$/;

/** The parts of one file the guards need, read while the graph is built. */
export interface FileLoads {
  readonly loading: ReadonlyArray<LoadingStatement>;
  readonly onDemand: ReadonlyArray<string>;
  readonly starts: StartFacts;
  readonly effect: Effect;
  readonly waits: boolean;
  /** Every literal that could name a mocked file; empty in a file without such a call. */
  readonly mocked: ReadonlyArray<string>;
}

function isSpecifier(node: ts.StringLiteralLike): boolean {
  const { parent } = node;
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) return true;
  if (ts.isLiteralTypeNode(parent)) return true;
  return ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword;
}

function mockedLiterals(path: string, source: ts.SourceFile): string[] {
  if (!isTestSource(path) || !MOCK_CALL.test(source.text)) return [];
  const literals: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) && !isSpecifier(node) && FILE_LITERAL.test(node.text)) {
      literals.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return literals;
}

export function fileLoads(path: string, source: ts.SourceFile): FileLoads {
  const { onDemand, starts, effect, waits } = loadFactsOf(source);
  const loading = loadingStatements(source);
  return { loading, onDemand, starts, effect, waits, mocked: mockedLiterals(path, source) };
}

/** The tree as this module reads it. */
export interface LoadTree {
  readonly texts: ReadonlyMap<string, string>;
  readonly loads: ReadonlyMap<string, FileLoads>;
  readonly bindings: BindingIndex;
}

/** Resolves the specifiers of one tree. */
class Targets {
  private readonly known: ReadonlySet<string>;

  constructor(private readonly tree: LoadTree) {
    this.known = new Set(tree.texts.keys());
  }

  /** What a specifier loads, or `null` for a module of the runtime. */
  of(from: string, specifier: string): LoadImport | null {
    if (BUILT_IN.test(specifier)) return null;
    const target = resolvedPath(from, specifier, this.known);
    if (target !== null && this.known.has(target)) return { to: target, external: false };
    const to = isRelativeSpecifier(specifier) ? `./${target ?? specifier}` : specifier;
    return { to, external: true };
  }

  /** The files that `path` loads on demand. */
  onDemand(path: string): string[] {
    return this.tree.loads.get(path)!.onDemand.flatMap((specifier) => {
      const target = this.of(path, specifier);
      return target === null || target.external ? [] : [target.to];
    });
  }
}

function loadPoints(tree: LoadTree, targets: Targets): string[] {
  const points = new Set([...ENTRY_POINTS, ...ENTRY_FILES].filter((path) => tree.texts.has(path)));
  for (const path of tree.texts.keys()) {
    const isHook = `${posix.dirname(path)}/` === HOOKS_PREFIX;
    if (isHook || !isLoadTreePath(path)) points.add(path);
    for (const target of targets.onDemand(path)) points.add(target);
  }
  return [...points];
}

/** One import edge as it is written. */
interface StaticImport {
  readonly importer: string;
  readonly kind: EdgeKind;
  readonly site: SpecifierSite;
}

/** Everything the load guard reads, for the statements a run may move. */
export function loadInputs(
  tree: LoadTree,
  imports: ReadonlyArray<StaticImport>,
  statements: ReadonlyArray<MovableStatement>,
  hasTopLevelEffect: (path: string) => boolean,
): LoadInputs {
  const targets = new Targets(tree);
  const bySite = new Map(statements.map((statement) => [statement.site.node, statement]));
  const loadedNames = new Map<MovableStatement, ReadonlySet<RequestedName>>();
  const slots = new Map<string, Array<LoadImport | MovableStatement>>();
  for (const [path, { loading }] of tree.loads) {
    const own: Array<LoadImport | MovableStatement> = [];
    for (const { node, specifier, names } of loading) {
      const statement = bySite.get(node);
      if (statement === undefined) {
        const target = targets.of(path, specifier);
        if (target !== null) own.push(target);
        continue;
      }
      own.push(statement);
      loadedNames.set(statement, new Set(statement.names.filter((_, index) => names.has(index))));
    }
    slots.set(path, own);
  }
  const written = new Map<string, Array<LoadImport | MovableStatement>>();
  for (const { importer, kind, site } of imports) {
    const slot = bySite.get(site.node) ?? targets.of(importer, site.specifier);
    if (kind !== "value" || slot === null) continue;
    const own = written.get(importer);
    if (own === undefined) written.set(importer, [slot]);
    else own.push(slot);
  }
  const fileIn = (from: string, specifier: string): string | null => {
    const target = targets.of(from, specifier);
    return target === null || target.external ? null : target.to;
  };
  const follow: Follow = (from, specifier, name) => {
    const target = fileIn(from, specifier);
    const binding = target === null ? null : tree.bindings.resolve(target, name);
    return binding === null ? null : { path: binding.file, name: binding.local };
  };
  const effects = new TreeEffects((path) => {
    const text = tree.texts.get(path);
    return text === undefined ? null : parseSource(path, text);
  }, follow);
  const starts = {
    factsOf: (path: string) => tree.loads.get(path)?.starts,
    fileOf: fileIn,
    follow,
  };
  const known = new Map<string, number>();
  const effectOf = ({ to, external }: LoadImport): number => {
    if (external) return DATA_FILE.test(to) ? 0 : READS_HOST | WRITES_HOST;
    let bits = known.get(to);
    if (bits === undefined) {
      const loads = tree.loads.get(to);
      bits = loads === undefined ? 0 : effects.total(to, loads.effect).bits;
      known.set(to, bits);
    }
    return bits;
  };
  return {
    slots,
    written,
    loadedNames,
    statements,
    points: loadPoints(tree, targets),
    hasEffect: (path) =>
      hasTopLevelEffect(path) || (effectOf({ to: path, external: false }) & WRITES) !== 0,
    onDemand: [...new Set([...tree.texts.keys()].flatMap((path) => targets.onDemand(path)))],
    effectOf,
    waiting: [...tree.loads].filter(([, { waits }]) => waits).map(([path]) => path),
    races: [...tree.loads.keys()].flatMap((path) => racesOf(starts, path)),
  };
}

/**
 * Keep every piece whose names leave a file a test mocks, or come to pass
 * one: `mock.module` reaches exactly the names that pass the file it
 * names, in every file that test loads.
 */
export function keepMocked(tree: LoadTree, statements: ReadonlyArray<MovableStatement>): void {
  const targets = new Targets(tree);
  const byImporter = new Map<string, MovableStatement[]>();
  for (const statement of statements) {
    byImporter.set(statement.importer, [...(byImporter.get(statement.importer) ?? []), statement]);
  }
  for (const [test, { mocked }] of tree.loads) {
    const files = new Set(
      mocked.flatMap((literal) => {
        const path = isRelativeSpecifier(literal) ? targets.of(test, literal)?.to : literal;
        return path !== undefined && tree.texts.has(path) ? [path] : [];
      }),
    );
    if (files.size === 0) continue;
    const loaded = new Set([test]);
    for (const path of loaded) {
      for (const statement of byImporter.get(path) ?? []) {
        for (const piece of statement.pieces) keepIfMocked(tree, statement, piece, files, test);
      }
      for (const { specifier } of tree.loads.get(path)!.loading) {
        const target = targets.of(path, specifier);
        if (target !== null && !target.external) loaded.add(target.to);
      }
      for (const target of targets.onDemand(path)) loaded.add(target);
    }
  }
}

function keepIfMocked(
  tree: LoadTree,
  statement: MovableStatement,
  piece: MovableStatement["pieces"][number],
  files: ReadonlySet<string>,
  test: string,
): void {
  if (piece.kept !== null || statement.kind === "type") return;
  for (const { name, type } of piece.names) {
    if (type) continue;
    const old = tree.bindings.route(statement.oldTarget, name);
    const now = tree.bindings.route(piece.home, name);
    const file = [...files].find((path) => old.has(path) !== now.has(path));
    if (file === undefined) continue;
    piece.kept = { reason: "mock", detail: `${test} mocks ${file}` };
    return;
  }
}
