/**
 * The files that a `mock.module` call of a test replaces, for the
 * command `verify-doors`. A mock reaches exactly the names that pass the
 * file it names, so a name that takes another way leaves the mock, or
 * comes under one it did not meet before.
 */

import ts from "typescript-api";

import { fileOf, parsed, type Side } from "./verify-names.ts";

const MOCK_MEMBER = "module";
const MOCK_OBJECT = "mock";
const SOURCE_PREFIX = "src/";
const CODE_LITERAL = /^[^\s]+\.ts$/;

/** What the tests of one tree mock. */
export interface Mocks {
  /** Per file, the tests that mock it. */
  readonly byFile: ReadonlyMap<string, ReadonlySet<string>>;
  /** Calls whose path cannot be read, in a file that names no path either. */
  readonly unreadable: ReadonlyArray<string>;
}

/** The part of a load graph the mocks are judged on. */
export interface MockedLoads {
  targetsOf(path: string): ReadonlyArray<string>;
  readonly onDemand: ReadonlyMap<string, ReadonlyArray<string>>;
}

/** Everything the process of `test` may load, on demand included, and per file who loads it. */
function loadedIn(loads: MockedLoads, test: string): Map<string, Set<string>> {
  const loaders = new Map<string, Set<string>>([[test, new Set()]]);
  for (const path of loaders.keys()) {
    for (const target of [...loads.targetsOf(path), ...(loads.onDemand.get(path) ?? [])]) {
      const known = loaders.get(target);
      if (known === undefined) loaders.set(target, new Set([path]));
      else known.add(path);
    }
  }
  return loaders;
}

/**
 * The reach of every mock before and after a rewrite. A mock holds in the
 * process of its own test alone, so it concerns only what that test loads.
 */
export class MockReach {
  private readonly tests = new Map<string, readonly [LoadedIn, LoadedIn]>();
  private readonly byFile = new Map<string, Set<string>>();

  constructor(mocks: ReadonlyArray<Mocks>, before: MockedLoads, after: MockedLoads) {
    for (const [file, tests] of mocks.flatMap((side) => [...side.byFile])) {
      const known = this.byFile.get(file) ?? new Set();
      this.byFile.set(file, known);
      for (const test of tests) {
        known.add(test);
        if (this.tests.has(test)) continue;
        this.tests.set(test, [loadedIn(before, test), loadedIn(after, test)]);
      }
    }
  }

  /** A test that mocks `file` and may load `importer`, or `undefined`. */
  testOf(file: string, importer: string): string | undefined {
    return [...(this.byFile.get(file) ?? [])].find((test) =>
      this.tests.get(test)!.some((loaded) => loaded.has(importer)),
    );
  }

  /** The mocks whose file some other file than the test loaded before and none loads now. */
  idle(): Array<{ readonly test: string; readonly file: string }> {
    const others = (loaded: LoadedIn, file: string, test: string): boolean =>
      [...(loaded.get(file) ?? [])].some((loader) => loader !== test);
    return [...this.byFile].flatMap(([file, tests]) =>
      [...tests].flatMap((test) => {
        const [before, after] = this.tests.get(test)!;
        return others(before, file, test) && !others(after, file, test) ? [{ test, file }] : [];
      }),
    );
  }
}

type LoadedIn = ReadonlyMap<string, ReadonlySet<string>>;

function isMockCall(node: ts.Node): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === MOCK_MEMBER &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === MOCK_OBJECT
  );
}

/** Whether a literal is the specifier of an import, which names a file to load and not to mock. */
function isImportSpecifier(node: ts.StringLiteralLike): boolean {
  const parent = node.parent;
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) return true;
  if (ts.isLiteralTypeNode(parent)) return true;
  return ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword;
}

/** The files the mocks of `side` replace. */
export function mocksOf(side: Side): Mocks {
  const byFile = new Map<string, Set<string>>();
  const unreadable: string[] = [];
  for (const [path, text] of side.texts) {
    if (path.startsWith(SOURCE_PREFIX) || !/\bmock\b[^;]{0,80}?\.\s*module\b/s.test(text)) continue;
    const source = parsed(path, text);
    const add = (target: string | null): boolean => {
      if (target === null || !side.texts.has(target)) return false;
      byFile.set(target, (byFile.get(target) ?? new Set()).add(path));
      return true;
    };
    const literals: ts.StringLiteralLike[] = [];
    const indirect: ts.CallExpression[] = [];
    const visit = (node: ts.Node): void => {
      if (isMockCall(node)) {
        const first = node.arguments[0];
        if (first !== undefined && ts.isStringLiteralLike(first)) {
          add(fileOf(side, path, first.text));
        } else indirect.push(node);
      } else if (ts.isStringLiteralLike(node) && !isImportSpecifier(node)) literals.push(node);
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (indirect.length === 0) continue;
    // The path stands somewhere else in the file: every path the file names counts as mocked.
    let named = false;
    for (const { text: literal } of literals) {
      if (!CODE_LITERAL.test(literal)) continue;
      const target = literal.startsWith(".") ? fileOf(side, path, literal) : literal;
      named = add(target) || named;
    }
    if (named) continue;
    for (const call of indirect) {
      const { line } = source.getLineAndCharacterOfPosition(call.getStart(source));
      unreadable.push(`${path}:${line + 1}`);
    }
  }
  return { byFile, unreadable };
}
