/**
 * The names of a file's own top level that its code reads as values, by
 * the scopes of the language. A name that a parameter, a block or a
 * function binds again is another name there, and the runtime drops an
 * import that only such a name repeats.
 */

import ts from "typescript-api";

type Scope = ReadonlySet<string>;

/** Whether an identifier stands where a value is read, not a name of a member or a label. */
function isValueUse(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.expression === node;
  if (ts.isPropertyAssignment(parent)) return parent.initializer === node;
  if (ts.isBindingElement(parent)) return parent.initializer === node;
  if (ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent)) return false;
  if (ts.isExportSpecifier(parent)) {
    const exported = parent.parent.parent;
    if (exported.moduleSpecifier !== undefined) return false;
    return (parent.propertyName ?? parent.name) === node && !parent.isTypeOnly;
  }
  if (
    ts.isMethodDeclaration(parent) ||
    ts.isPropertyDeclaration(parent) ||
    ts.isGetAccessor(parent) ||
    ts.isSetAccessor(parent) ||
    ts.isEnumMember(parent)
  ) {
    return parent.name !== node;
  }
  return true;
}

function bind(name: ts.BindingName, scope: Set<string>): void {
  if (ts.isIdentifier(name)) scope.add(name.text);
  else for (const part of name.elements) if (ts.isBindingElement(part)) bind(part.name, scope);
}

function bindList(list: ts.VariableDeclarationList, scope: Set<string>): void {
  for (const { name } of list.declarations) bind(name, scope);
}

const isBlockScoped = (list: ts.VariableDeclarationList): boolean =>
  (list.flags & ts.NodeFlags.BlockScoped) !== 0;

/** The names the statements of one block bind for that block. */
function bindStatements(statements: ReadonlyArray<ts.Statement>, scope: Set<string>): void {
  for (const statement of statements) {
    if (ts.isVariableStatement(statement)) bindList(statement.declarationList, scope);
    else if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isEnumDeclaration(statement) ||
        ts.isModuleDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      scope.add(statement.name.text);
    }
  }
}

/** The `var` names of a function body, which the whole function sees wherever they stand. */
function bindHoisted(node: ts.Node, scope: Set<string>): void {
  if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
  if (ts.isVariableDeclarationList(node) && !isBlockScoped(node)) bindList(node, scope);
  ts.forEachChild(node, (child) => bindHoisted(child, scope));
}

/** The names `node` binds for the code inside it. */
function boundIn(node: ts.Node): Set<string> {
  const scope = new Set<string>();
  if (ts.isFunctionLike(node)) for (const { name } of node.parameters) bind(name, scope);
  if ((ts.isFunctionExpression(node) || ts.isClassExpression(node)) && node.name !== undefined) {
    scope.add(node.name.text);
  }
  if (ts.isBlock(node) || ts.isModuleBlock(node)) bindStatements(node.statements, scope);
  if (ts.isCaseBlock(node))
    for (const { statements } of node.clauses) bindStatements(statements, scope);
  if (ts.isBlock(node) && ts.isFunctionLike(node.parent)) bindHoisted(node, scope);
  if (ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node)) {
    const first = node.initializer;
    if (first !== undefined && ts.isVariableDeclarationList(first)) bindList(first, scope);
  }
  if (ts.isCatchClause(node) && node.variableDeclaration !== undefined) {
    bind(node.variableDeclaration.name, scope);
  }
  return scope;
}

/** The names that some code of the file reads as values of its top level. */
export function valueUses(source: ts.SourceFile): Set<string> {
  const used = new Set<string>();
  const visit = (node: ts.Node, hidden: Scope): void => {
    if (ts.isImportDeclaration(node)) return;
    if (ts.isExportDeclaration(node) && node.isTypeOnly) return;
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
    if (ts.isHeritageClause(node) && node.token === ts.SyntaxKind.ImplementsKeyword) return;
    if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return;
    if (ts.isIdentifier(node)) {
      if (!hidden.has(node.text) && isValueUse(node)) used.add(node.text);
      return;
    }
    const bound = boundIn(node);
    const inside = bound.size === 0 ? hidden : new Set([...hidden, ...bound]);
    ts.forEachChild(node, (child) => visit(child, inside));
  };
  ts.forEachChild(source, (child) => visit(child, new Set()));
  return used;
}
