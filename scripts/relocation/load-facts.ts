/**
 * What one file does when it loads, read from its syntax alone: the files
 * and packages it loads before it runs, in the order the runtime loads
 * them, and what its top-level code reads and writes
 * (`load-effects.ts`).
 *
 * The runtime drops an import whose names are used as types only,
 * whatever `verbatimModuleSyntax` says: `import { type A }`, a class that
 * only stands in a type, an unused name, one that is only bound again
 * inside a function (`value-uses.ts`). Such a statement loads nothing
 * and is no part of {@link LoadFacts.imports}. An import without a clause
 * or with an empty one always loads.
 */

import ts from "typescript-api";

import { EffectReader, type Effect } from "./load-effects.ts";
import { startFactsOf, type StartFacts } from "./load-starts.ts";
import { valueUses } from "./value-uses.ts";

/** What one file loads and does. */
export interface LoadFacts {
  /** The specifiers loaded before the file runs, in source order, repeats included. */
  readonly imports: ReadonlyArray<string>;
  /** The specifiers of `import()` and `require()` calls, in source order. */
  readonly onDemand: ReadonlyArray<string>;
  /** Which imports on demand may be under way together. */
  readonly starts: StartFacts;
  readonly effect: Effect;
  /** Whether the file waits at its top level, so files after it may run before it ends. */
  readonly waits: boolean;
}

/** One import or export statement the runtime loads a module for. */
export interface LoadingStatement {
  readonly node: ts.ImportDeclaration | ts.ExportDeclaration;
  readonly specifier: string;
  /** The places of the names in braces that make it load; none for a statement of another form. */
  readonly names: ReadonlySet<number>;
}

/** The places of the elements that are loaded for, or `null` when the statement loads nothing. */
function loadedElements(
  statement: ts.ImportDeclaration | ts.ExportDeclaration,
  used: ReadonlySet<string>,
): Set<number> | null {
  const none = new Set<number>();
  let elements: ReadonlyArray<ts.ImportSpecifier | ts.ExportSpecifier>;
  let whole = false;
  if (ts.isImportDeclaration(statement)) {
    const clause = statement.importClause;
    if (clause === undefined) return none;
    if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return null;
    whole = clause.name !== undefined && used.has(clause.name.text);
    const bindings = clause.namedBindings;
    if (bindings === undefined) return whole ? none : null;
    if (ts.isNamespaceImport(bindings)) return whole || used.has(bindings.name.text) ? none : null;
    if (bindings.elements.length === 0) return whole || clause.name === undefined ? none : null;
    elements = bindings.elements;
  } else {
    if (statement.isTypeOnly) return null;
    const clause = statement.exportClause;
    if (clause === undefined || ts.isNamespaceExport(clause) || clause.elements.length === 0) {
      return none;
    }
    elements = clause.elements;
  }
  const loaded = new Set<number>();
  for (const [index, element] of elements.entries()) {
    const isUsed = ts.isExportSpecifier(element) || used.has(element.name.text);
    if (!element.isTypeOnly && isUsed) loaded.add(index);
  }
  return whole || loaded.size > 0 ? loaded : null;
}

/** The import and export statements of a file that load a module, in source order. */
export function loadingStatements(source: ts.SourceFile): LoadingStatement[] {
  const used = valueUses(source);
  return source.statements.flatMap((node) => {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) return [];
    const specifier = literalText(node.moduleSpecifier);
    const names = specifier === null ? null : loadedElements(node, used);
    return names === null ? [] : [{ node, specifier: specifier!, names }];
  });
}

function literalText(node: ts.Expression | undefined): string | null {
  return node !== undefined && ts.isStringLiteral(node) ? node.text : null;
}

/** The facts of one parsed file. The nodes must know their parents. */
export function loadFactsOf(source: ts.SourceFile): LoadFacts {
  const imports = loadingStatements(source).map((statement) => statement.specifier);
  const onDemand: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const loads =
        callee.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(callee) && callee.text === "require");
      const specifier = loads ? literalText(node.arguments[0]) : null;
      if (specifier !== null) onDemand.push(specifier);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const reader = new EffectReader(source);
  const effect = reader.topLevel();
  return { imports, onDemand, starts: startFactsOf(source), effect, waits: reader.waits };
}
