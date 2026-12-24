/**
 * The names one file takes from the files it imports, statement by
 * statement: a named binding by its exported name, a default import as
 * `default`, a dynamic import whose awaited value is destructured into a
 * variable by the property names it takes, and a namespace import, a star
 * re-export or any other dynamic import as `*`, which names the whole
 * file. A side-effect import takes none. The source file is parsed with
 * its parent nodes set.
 */

import ts from "typescript-api";

import { isDynamicImport, specifierImportedName } from "./imports.ts";

/** The name that stands for every export of a file. */
export const WHOLE_FILE = "*";
const DEFAULT_NAME = "default";

/** One name a file takes from the file a specifier names. */
export interface ImportedName {
  readonly specifier: string;
  readonly name: string;
  readonly type: boolean;
}

function literal(node: ts.Expression | undefined): string | null {
  return node !== undefined && ts.isStringLiteral(node) ? node.text : null;
}

function leftmost(name: ts.EntityName): string {
  return ts.isIdentifier(name) ? name.text : leftmost(name.left);
}

function declarationNames(node: ts.ImportDeclaration | ts.ExportDeclaration): ImportedName[] {
  const specifier = literal(node.moduleSpecifier);
  if (specifier === null) return [];
  const named = (name: string, type: boolean): ImportedName => ({ specifier, name, type });
  if (ts.isExportDeclaration(node)) {
    const clause = node.exportClause;
    if (clause === undefined || ts.isNamespaceExport(clause)) {
      return [named(WHOLE_FILE, node.isTypeOnly)];
    }
    return clause.elements.map((element) =>
      named(specifierImportedName(element), node.isTypeOnly || element.isTypeOnly),
    );
  }
  const clause = node.importClause;
  if (clause === undefined) return [];
  const names: ImportedName[] = [];
  if (clause.name !== undefined) names.push(named(DEFAULT_NAME, clause.isTypeOnly));
  const bindings = clause.namedBindings;
  if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
    names.push(named(WHOLE_FILE, clause.isTypeOnly));
  } else if (bindings !== undefined) {
    for (const element of bindings.elements) {
      names.push(named(specifierImportedName(element), clause.isTypeOnly || element.isTypeOnly));
    }
  }
  return names;
}

/** The nearest ancestor of `node` that is no parenthesised expression. */
function enclosing(node: ts.Node): ts.Node {
  let parent = node.parent;
  while (ts.isParenthesizedExpression(parent)) parent = parent.parent;
  return parent;
}

/**
 * The property names a literal dynamic import takes when its awaited value
 * initialises an object binding pattern of plain identifier or string
 * keys, or `null` when its names cannot be determined that way.
 */
function destructuredNames(call: ts.CallExpression): string[] | null {
  const awaited = enclosing(call);
  if (!ts.isAwaitExpression(awaited)) return null;
  const declaration = enclosing(awaited);
  if (!ts.isVariableDeclaration(declaration) || !ts.isObjectBindingPattern(declaration.name)) {
    return null;
  }
  const names: string[] = [];
  for (const element of declaration.name.elements) {
    const key = element.propertyName ?? element.name;
    if (
      element.dotDotDotToken !== undefined ||
      !(ts.isIdentifier(key) || ts.isStringLiteral(key))
    ) {
      return null;
    }
    names.push(key.text);
  }
  return names;
}

/** Every name the file takes, in source order. */
export function importedNames(sourceFile: ts.SourceFile): ImportedName[] {
  const names: ImportedName[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      names.push(...declarationNames(node));
    } else if (ts.isImportTypeNode(node)) {
      const argument = node.argument;
      if (ts.isLiteralTypeNode(argument) && ts.isStringLiteral(argument.literal)) {
        const name = node.qualifier === undefined ? WHOLE_FILE : leftmost(node.qualifier);
        names.push({ specifier: argument.literal.text, name, type: true });
      }
    } else if (ts.isCallExpression(node) && isDynamicImport(node)) {
      const specifier = literal(node.arguments[0]);
      if (specifier !== null) {
        for (const name of destructuredNames(node) ?? [WHOLE_FILE]) {
          names.push({ specifier, name, type: false });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return names;
}
