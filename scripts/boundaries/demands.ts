/**
 * What the code of a caller opens on demand, read from the text.
 *
 * A caller opens a file by a literal `import()` of its own, or by calling
 * a function that holds one: a loader or an opener behind the door of a
 * module, or a helper of another caller. The opener of a module returns a
 * handle whose members each load the files of one group, so of such a
 * function only the members count that the caller names, in a call or as
 * the text argument of one (`groups("reads")`).
 *
 * Names are compared, not types: a caller that names a member of two
 * handles it opens is counted with both. The files a group opens later by
 * itself are not followed, they are the same for every caller.
 */

import ts from "typescript-api";

import { isDynamicImport } from "./imports.ts";
import type { Taken } from "./export-shape.ts";

/** What one piece of code names and opens. */
export interface Scope {
  /** The specifiers of its literal `import()` calls. */
  readonly opened: Set<string>;
  /** The names it uses that can be a function or a constant. */
  readonly names: Set<string>;
  /** The members it calls and the texts it passes to a call. */
  readonly members: Set<string>;
}

/** A function at the top of a file: its own code, and the methods of the handle it returns. */
export interface OpeningFunction {
  readonly own: Scope;
  readonly members: ReadonlyMap<string, Scope>;
}

/** What one file opens on demand, as a whole and by function. */
export interface FileDemands {
  readonly whole: Scope;
  readonly functions: ReadonlyMap<string, OpeningFunction>;
  /** The names it binds by a static import. */
  readonly bindings: ReadonlyMap<string, Taken>;
}

function scope(): Scope {
  return { opened: new Set(), names: new Set(), members: new Set() };
}

/** The name of a member a call names: `a.b()` or `a["b"]()`. */
function calledMember(callee: ts.Expression): string | null {
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  if (ts.isElementAccessExpression(callee) && ts.isStringLiteral(callee.argumentExpression)) {
    return callee.argumentExpression.text;
  }
  return null;
}

/** Whether an identifier stands for a value of the file's scope, and not for a key or a type. */
function isUsedName(node: ts.Identifier): boolean {
  const { parent } = node;
  if (ts.isPropertyAccessExpression(parent)) return parent.expression === node;
  if (ts.isPropertyAssignment(parent) || ts.isMethodDeclaration(parent))
    return parent.name !== node;
  return !ts.isImportSpecifier(parent) && !ts.isTypeReferenceNode(parent);
}

/** Read `node` into `into`; a node `skip` names is left out with all it holds. */
function read(node: ts.Node, into: Scope, skip: (node: ts.Node) => boolean = () => false): void {
  const visit = (current: ts.Node): void => {
    if (skip(current) || ts.isTypeNode(current) || ts.isInterfaceDeclaration(current)) return;
    if (ts.isImportDeclaration(current)) return;
    if (ts.isIdentifier(current)) {
      if (isUsedName(current)) into.names.add(current.text);
    } else if (ts.isCallExpression(current)) {
      const [first] = current.arguments;
      if (isDynamicImport(current)) {
        if (first !== undefined && ts.isStringLiteral(first)) into.opened.add(first.text);
      } else {
        const member = calledMember(current.expression);
        if (member !== null) into.members.add(member);
        for (const argument of current.arguments) {
          if (ts.isStringLiteral(argument)) into.members.add(argument.text);
        }
      }
    }
    ts.forEachChild(current, visit);
  };
  visit(node);
}

function opensNothing({ opened, names }: Scope): boolean {
  return opened.size === 0 && names.size === 0;
}

function openingFunction(body: ts.Node): OpeningFunction {
  const members = new Map<string, Scope>();
  const isMember = (node: ts.Node): node is ts.MethodDeclaration =>
    ts.isMethodDeclaration(node) && ts.isIdentifier(node.name);
  const own = scope();
  read(body, own, isMember);
  const visit = (node: ts.Node): void => {
    if (isMember(node)) {
      const found = scope();
      read(node, found);
      if (!opensNothing(found)) members.set((node.name as ts.Identifier).text, found);
    } else ts.forEachChild(node, visit);
  };
  visit(body);
  return { own, members };
}

/** The functions a file declares at its top, by name. */
function* topFunctions(sourceFile: ts.SourceFile): Generator<[string, ts.Node]> {
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name && statement.body) {
      yield [statement.name.text, statement.body];
    } else if (ts.isVariableStatement(statement)) {
      for (const { name, initializer } of statement.declarationList.declarations) {
        if (ts.isIdentifier(name) && initializer !== undefined) yield [name.text, initializer];
      }
    }
  }
}

function staticBindings(sourceFile: ts.SourceFile, into: Map<string, Taken>): void {
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const clause = statement.importClause;
    const named = clause?.namedBindings;
    if (clause === undefined || clause.isTypeOnly || !named || !ts.isNamedImports(named)) continue;
    for (const element of named.elements) {
      if (element.isTypeOnly) continue;
      into.set(element.name.text, {
        specifier: statement.moduleSpecifier.text,
        name: (element.propertyName ?? element.name).text,
      });
    }
  }
}

/** Read what a file opens on demand; the source file is parsed with its parent nodes set. */
export function fileDemands(sourceFile: ts.SourceFile): FileDemands {
  const whole = scope();
  read(sourceFile, whole);
  const bindings = new Map<string, Taken>();
  staticBindings(sourceFile, bindings);
  const functions = new Map<string, OpeningFunction>();
  for (const [name, body] of topFunctions(sourceFile)) functions.set(name, openingFunction(body));
  return { whole, functions, bindings };
}
