/**
 * Where a file uses the names it takes by a static import, and which files
 * it imports for what they do when they load.
 *
 * A caller can take a name from a group behind a door only where it can
 * wait for the group. Two places cannot: code that runs while the file is
 * loaded, and code that no asynchronous function encloses. An inner import
 * that is used in one of them stays for that reason, and this is the
 * definition the gate checks the reason by.
 *
 * Names are compared, not symbols: a local name that hides an imported one
 * counts as a use of the import. Types are not read, they load nothing.
 */

import ts from "typescript-api";

import { isDynamicImport } from "./imports.ts";

/** Where the names of one specifier are used. */
export interface NameUse {
  /**
   * In code that runs while the file is loaded. A re-export is such a use,
   * and so is an import nothing is taken from, static or dynamic: the file is
   * wanted for what it does when it loads.
   */
  readonly atLoad: boolean;
  /** In a function that no asynchronous function encloses. */
  readonly sync: boolean;
}

type Place = "load" | "sync" | "async";

function hasModifier(node: ts.Node, wanted: ts.SyntaxKind): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node)?.some(({ kind }) => kind === wanted) ?? false)
  );
}

/** Whether the initial value of a class member is set for each instance, not for the class. */
function isInstanceField(node: ts.Node): boolean {
  return ts.isPropertyDeclaration(node) && !hasModifier(node, ts.SyntaxKind.StaticKeyword);
}

/** Whether a function is called where it is written, so that its code runs in that place. */
function isCalledInPlace(node: ts.Node): boolean {
  let outer = node.parent;
  let inner = node;
  while (ts.isParenthesizedExpression(outer)) {
    inner = outer;
    outer = outer.parent;
  }
  return ts.isCallExpression(outer) && outer.expression === inner;
}

/** The place of the code inside `node`, which itself stands in `place`. */
function placeInside(node: ts.Node, place: Place): Place {
  if (place === "async") return place;
  if (isInstanceField(node)) return "sync";
  if (!ts.isFunctionLike(node)) return place;
  if (hasModifier(node, ts.SyntaxKind.AsyncKeyword)) return "async";
  return isCalledInPlace(node) ? place : "sync";
}

/** Whether an identifier reads a value, and is not the name of a member or of a declaration. */
function readsValue(node: ts.Identifier): boolean {
  const { parent } = node;
  if (ts.isPropertyAccessExpression(parent)) return parent.expression === node;
  if (ts.isExportSpecifier(parent)) return (parent.propertyName ?? parent.name) === node;
  if (ts.isShorthandPropertyAssignment(parent)) return true;
  if (ts.isBindingElement(parent)) return parent.initializer === node;
  if (ts.isVariableDeclaration(parent) || ts.isParameter(parent))
    return parent.initializer === node;
  return !("name" in parent && parent.name === node);
}

/** The specifier of an `import()` whose value nothing takes: the file is wanted for what it does when it loads. */
function importedForItsWork(expression: ts.Expression): string | null {
  const call = ts.isAwaitExpression(expression) ? expression.expression : expression;
  if (!ts.isCallExpression(call) || !isDynamicImport(call)) return null;
  const [first] = call.arguments;
  return first !== undefined && ts.isStringLiteral(first) ? first.text : null;
}

/** The local names of the static value imports, each with its specifier. */
function valueBindings(statement: ts.ImportDeclaration): string[] {
  const clause = statement.importClause;
  if (clause === undefined || clause.isTypeOnly) return [];
  const names = clause.name === undefined ? [] : [clause.name.text];
  const bindings = clause.namedBindings;
  if (bindings === undefined) return names;
  if (ts.isNamespaceImport(bindings)) return [...names, bindings.name.text];
  return [
    ...names,
    ...bindings.elements.filter((element) => !element.isTypeOnly).map(({ name }) => name.text),
  ];
}

/**
 * The uses of every specifier `sourceFile` imports or gives on statically, or
 * imports for its work alone. The file is parsed with parent nodes.
 */
export function staticNameUses(sourceFile: ts.SourceFile): Map<string, NameUse> {
  const places = new Map<string, Set<Place>>();
  const local = new Map<string, string>();
  const placesOf = (specifier: string): Set<Place> => {
    const known = places.get(specifier) ?? new Set<Place>();
    places.set(specifier, known);
    return known;
  };
  const visit = (node: ts.Node, place: Place): void => {
    if (ts.isImportDeclaration(node)) return;
    // The class an `extends` names is a value, though its node is one of the types.
    if (ts.isHeritageClause(node)) {
      if (node.token === ts.SyntaxKind.ExtendsKeyword && ts.isClassLike(node.parent)) {
        for (const { expression } of node.types) visit(expression, place);
      }
      return;
    }
    if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
      return;
    }
    if (ts.isExportDeclaration(node)) {
      if (node.isTypeOnly) return;
      if (node.moduleSpecifier !== undefined) {
        if (ts.isStringLiteral(node.moduleSpecifier)) {
          const clause = node.exportClause;
          const onlyTypes =
            clause !== undefined &&
            ts.isNamedExports(clause) &&
            clause.elements.length > 0 &&
            clause.elements.every((element) => element.isTypeOnly);
          if (!onlyTypes) placesOf(node.moduleSpecifier.text).add("load");
        }
        return;
      }
    }
    const bare = ts.isExpressionStatement(node) ? importedForItsWork(node.expression) : null;
    if (bare !== null) {
      placesOf(bare).add("load");
      return;
    }
    if (ts.isIdentifier(node)) {
      const specifier = local.get(node.text);
      if (specifier !== undefined && readsValue(node)) placesOf(specifier).add(place);
      return;
    }
    const inside = placeInside(node, place);
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const specifier = statement.moduleSpecifier.text;
    if (statement.importClause === undefined) placesOf(specifier).add("load");
    for (const name of valueBindings(statement)) local.set(name, specifier);
  }
  visit(sourceFile, "load");
  return new Map(
    [...places].map(([specifier, found]) => [
      specifier,
      { atLoad: found.has("load"), sync: found.has("sync") },
    ]),
  );
}
