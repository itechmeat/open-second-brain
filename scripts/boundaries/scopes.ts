/**
 * A syntactic binding lookup inside one file.
 *
 * `declaringScope` walks from an identifier up through the nodes that
 * open a scope and returns the first that declares its name. It reads
 * the syntax of the one file only: the temporal dead zone and `with`
 * are not modelled, so a declaration later in the same scope shadows as
 * well. The source file must be parsed with parent pointers.
 */

import ts from "typescript";

/** The names each scope node declares, computed once per node. */
const DECLARED = new WeakMap<ts.Node, ReadonlySet<string>>();

function addBindingNames(name: ts.BindingName, into: Set<string>): void {
  if (ts.isIdentifier(name)) {
    into.add(name.text);
    return;
  }
  for (const element of name.elements) {
    if (ts.isBindingElement(element)) addBindingNames(element.name, into);
  }
}

function addListNames(list: ts.VariableDeclarationList, into: Set<string>): void {
  for (const declaration of list.declarations) addBindingNames(declaration.name, into);
}

function isBlockScopedList(list: ts.VariableDeclarationList): boolean {
  return (list.flags & ts.NodeFlags.BlockScoped) !== 0;
}

/** Whether a node opens a scope of its own for `var` declarations. */
function isVarScope(node: ts.Node): boolean {
  return (
    ts.isFunctionLike(node) ||
    ts.isClassStaticBlockDeclaration(node) ||
    ts.isModuleDeclaration(node)
  );
}

/** The `var` names below `node` that no nested function, static block or namespace contains. */
function addVarNames(node: ts.Node, into: Set<string>): void {
  ts.forEachChild(node, (child) => {
    if (isVarScope(child)) return;
    if (ts.isVariableDeclarationList(child) && !isBlockScopedList(child)) addListNames(child, into);
    addVarNames(child, into);
  });
}

function addImportNames(statement: ts.ImportDeclaration, into: Set<string>): void {
  const clause = statement.importClause;
  if (clause === undefined) return;
  if (clause.name !== undefined) into.add(clause.name.text);
  const bindings = clause.namedBindings;
  if (bindings === undefined) return;
  if (ts.isNamespaceImport(bindings)) into.add(bindings.name.text);
  else for (const element of bindings.elements) into.add(element.name.text);
}

/** The names a list of statements declares directly: lexical declarations, functions, classes, enums, namespaces, imports. */
function addStatementNames(statements: ReadonlyArray<ts.Statement>, into: Set<string>): void {
  for (const statement of statements) {
    if (ts.isVariableStatement(statement)) {
      if (isBlockScopedList(statement.declarationList)) {
        addListNames(statement.declarationList, into);
      }
    } else if (
      ts.isFunctionDeclaration(statement) ||
      ts.isClassDeclaration(statement) ||
      ts.isEnumDeclaration(statement)
    ) {
      if (statement.name !== undefined) into.add(statement.name.text);
    } else if (ts.isModuleDeclaration(statement)) {
      if (ts.isIdentifier(statement.name)) into.add(statement.name.text);
    } else if (ts.isImportDeclaration(statement)) {
      addImportNames(statement, into);
    } else if (ts.isImportEqualsDeclaration(statement)) {
      into.add(statement.name.text);
    }
  }
}

function computeDeclared(node: ts.Node): ReadonlySet<string> | null {
  const names = new Set<string>();
  if (ts.isSourceFile(node) || ts.isModuleBlock(node)) {
    addStatementNames(node.statements, names);
    addVarNames(node, names);
  } else if (ts.isBlock(node)) {
    addStatementNames(node.statements, names);
  } else if (ts.isCaseBlock(node)) {
    for (const clause of node.clauses) addStatementNames(clause.statements, names);
  } else if (ts.isFunctionLike(node)) {
    for (const parameter of node.parameters) addBindingNames(parameter.name, names);
    if (ts.isFunctionExpression(node) && node.name !== undefined) names.add(node.name.text);
    if (ts.isFunctionDeclaration(node) && node.name !== undefined) names.add(node.name.text);
    addVarNames(node, names);
  } else if (ts.isClassStaticBlockDeclaration(node)) {
    addVarNames(node, names);
  } else if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
    const initializer = node.initializer;
    if (initializer !== undefined && ts.isVariableDeclarationList(initializer)) {
      addListNames(initializer, names);
    }
  } else if (ts.isCatchClause(node)) {
    const variable = node.variableDeclaration;
    if (variable !== undefined) addBindingNames(variable.name, names);
  } else if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
    if (node.name !== undefined) names.add(node.name.text);
  } else {
    return null;
  }
  return names;
}

function declaredNames(node: ts.Node): ReadonlySet<string> | null {
  const cached = DECLARED.get(node);
  if (cached !== undefined) return cached;
  const computed = computeDeclared(node);
  if (computed !== null) DECLARED.set(node, computed);
  return computed;
}

/** The nearest scope node that declares the name of `identifier`, or `null` when none does. */
export function declaringScope(identifier: ts.Identifier): ts.Node | null {
  const name = identifier.text;
  for (let node: ts.Node | undefined = identifier.parent; node !== undefined; node = node.parent) {
    if (declaredNames(node)?.has(name) === true) return node;
  }
  return null;
}

/** Whether `identifier` refers to a binding declared in its own file. */
export function resolvesToLocal(identifier: ts.Identifier): boolean {
  return declaringScope(identifier) !== null;
}
