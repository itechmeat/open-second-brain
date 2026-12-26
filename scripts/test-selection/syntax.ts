/**
 * Syntax predicates of the file analysis: owners and contexts, references,
 * launch and load forms, fixed code and literal shapes.
 */

import ts from "typescript-api";

import { findLocalConst } from "./values.ts";
import {
  BUN_LAUNCH,
  FORK_NAMES,
  INIT,
  type LaunchForm,
  SHELL_NAMES,
  SPAWN_NAMES,
} from "./facts.ts";

export type State = "store" | "exec" | "deferred";

export interface Context {
  /** The declaration this region belongs to. */
  readonly owner: string;
  readonly state: State;
}

export function effectiveOwner(ctx: Context): string {
  return ctx.state === "exec" ? INIT : ctx.owner;
}

export function isFunctionLike(node: ts.Node): boolean {
  return (
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isConstructorDeclaration(node)
  );
}

export function hasStatic(node: ts.Node): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.StaticKeyword)
  );
}

export function bindingNames(name: ts.BindingName, into: string[]): void {
  if (ts.isIdentifier(name)) {
    into.push(name.text);
    return;
  }
  for (const element of name.elements) {
    if (ts.isBindingElement(element)) bindingNames(element.name, into);
  }
}

/** Whether an identifier is a reference rather than a declared name, a member name or a label. */
export function isReference(id: ts.Identifier): boolean {
  const parent = id.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === id) return false;
  if (ts.isQualifiedName(parent)) return false;
  if (ts.isPropertyAssignment(parent) && parent.name === id) return false;
  if (
    (ts.isMethodDeclaration(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isEnumMember(parent)) &&
    parent.name === id
  ) {
    return false;
  }
  if (
    (ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isFunctionExpression(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isClassExpression(parent) ||
      ts.isInterfaceDeclaration(parent) ||
      ts.isTypeAliasDeclaration(parent) ||
      ts.isEnumDeclaration(parent) ||
      ts.isModuleDeclaration(parent) ||
      ts.isTypeParameterDeclaration(parent)) &&
    parent.name === id
  ) {
    return false;
  }
  if (ts.isBindingElement(parent)) return parent.initializer === id;
  if (
    ts.isImportSpecifier(parent) ||
    ts.isExportSpecifier(parent) ||
    ts.isImportClause(parent) ||
    ts.isNamespaceImport(parent) ||
    ts.isImportEqualsDeclaration(parent) ||
    ts.isNamespaceExport(parent)
  ) {
    return false;
  }
  if (
    ts.isLabeledStatement(parent) ||
    ts.isBreakStatement(parent) ||
    ts.isContinueStatement(parent)
  )
    return false;
  if (ts.isJsxAttribute(parent)) return false;
  for (let node: ts.Node | undefined = parent; node !== undefined; node = node.parent) {
    if (ts.isTypeNode(node) && !ts.isTypeQueryNode(node)) return false;
    if (
      ts.isExpressionWithTypeArguments(node) &&
      ts.isHeritageClause(node.parent) &&
      node.parent.token === ts.SyntaxKind.ImplementsKeyword
    )
      return false;
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return false;
    if (ts.isStatement(node) || ts.isSourceFile(node)) break;
  }
  return true;
}

export function isImportMeta(node: ts.Expression): boolean {
  return (
    ts.isMetaProperty(node) &&
    node.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.name.text === "meta"
  );
}

/** Whether a statement is `if (import.meta.main) ...` with no other branch: code that runs only when its file is started. */
export function isMainGuard(statement: ts.Statement): statement is ts.IfStatement {
  return (
    ts.isIfStatement(statement) &&
    statement.elseStatement === undefined &&
    ts.isPropertyAccessExpression(statement.expression) &&
    statement.expression.name.text === "main" &&
    isImportMeta(statement.expression.expression)
  );
}

// `-\S+` covers `--flag` too; a second optional dash made the repetition
// ambiguous, and a run of dashes backtracked exponentially.
const RUNNER_TEXT = /^\s*(?:bun|bunx|node|npx)(?:\.exe)?\s+(?:-\S+\s+)*test\b/;
const RUNNER_SIBLING =
  /^(?:["'`](?:bun|bunx|node|npx)(?:\.exe)?["'`]|.*\b(?:execPath|argv0|bunPath|bunBin|BUN|bun|node)\b.*)$/;

/**
 * Whether a literal can name the test runner in a command: `bun test`
 * as command text, or `test` beside an interpreter in a command list.
 */
export function namesTestRunner(node: ts.Node & { text: string }): boolean {
  if (RUNNER_TEXT.test(node.text)) return true;
  if (node.text !== "test") return false;
  const parent = node.parent;
  if (ts.isArrayLiteralExpression(parent)) {
    return parent.elements.some(
      (element) => (element as ts.Node) !== node && RUNNER_SIBLING.test(element.getText()),
    );
  }
  if (ts.isCallExpression(parent) && parent.arguments.some((arg) => (arg as ts.Node) === node)) {
    return /spawn|exec|run|\$/i.test(parent.expression.getText());
  }
  return false;
}

/** Whether a parent's path through value wrappers ends in a use that cannot launch. */
export function bunAlias(id: ts.Identifier): string | null {
  let outer: ts.Node = id;
  while (
    ts.isParenthesizedExpression(outer.parent) ||
    ts.isAsExpression(outer.parent) ||
    ts.isNonNullExpression(outer.parent) ||
    ts.isSatisfiesExpression(outer.parent) ||
    ts.isTypeAssertionExpression(outer.parent)
  ) {
    outer = outer.parent;
  }
  const parent = outer.parent;
  if (ts.isTypeOfExpression(parent)) return null;
  if (
    ts.isBinaryExpression(parent) &&
    [
      ts.SyntaxKind.EqualsEqualsEqualsToken,
      ts.SyntaxKind.ExclamationEqualsEqualsToken,
      ts.SyntaxKind.EqualsEqualsToken,
      ts.SyntaxKind.ExclamationEqualsToken,
    ].includes(parent.operatorToken.kind)
  ) {
    return null;
  }
  const member =
    ts.isPropertyAccessExpression(parent) && parent.expression === outer
      ? parent.name.text
      : ts.isElementAccessExpression(parent) &&
          parent.expression === outer &&
          ts.isStringLiteralLike(parent.argumentExpression)
        ? parent.argumentExpression.text
        : null;
  if (member === null) return "Bun escapes to another name";
  if (!BUN_LAUNCH.has(member)) return null;
  const use = parent.parent;
  if (
    (ts.isCallExpression(use) && use.expression === parent) ||
    (ts.isTaggedTemplateExpression(use) && use.tag === parent)
  )
    return null;
  return `Bun.${member} escapes to another name`;
}

/**
 * Whether worker code is fixed text: a literal, or a template (directly or
 * through a constant) whose substitutions are the source of local
 * functions, which this pass reads as their own declarations.
 */
export function isFixedCode(node: ts.Expression, sourceFile: ts.SourceFile): boolean {
  if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isStringLiteral(node)) return true;
  if (ts.isTemplateExpression(node)) {
    return node.templateSpans.every((span) => {
      const e = span.expression;
      if (
        ts.isCallExpression(e) &&
        ts.isPropertyAccessExpression(e.expression) &&
        e.expression.name.text === "toString" &&
        ts.isIdentifier(e.expression.expression) &&
        e.arguments.length === 0
      )
        return true;
      if (ts.isNumericLiteral(e) || ts.isStringLiteralLike(e)) return true;
      if (ts.isIdentifier(e)) {
        const init = (findTopConst(sourceFile, e.text) ?? findLocalConst(e, e.text))?.initializer;
        return init !== undefined && (ts.isNumericLiteral(init) || ts.isStringLiteralLike(init));
      }
      return false;
    });
  }
  if (ts.isIdentifier(node)) {
    const local = findTopConst(sourceFile, node.text) ?? findLocalConst(node, node.text);
    const init = local?.initializer;
    return init !== undefined && !ts.isIdentifier(init) && isFixedCode(init, sourceFile);
  }
  return false;
}

/** Whether a callee is `process.chdir`. */
export function isChdir(callee: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(callee) &&
    callee.name.text === "chdir" &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === "process"
  );
}

/** The literal specifier of `mock.module("x", ...)`, which replaces a module for later loads. */
export function mockedModule(call: ts.CallExpression): string | null {
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "module") return null;
  if (!ts.isIdentifier(callee.expression) || callee.expression.text !== "mock") return null;
  const first = call.arguments[0];
  return first !== undefined && ts.isStringLiteralLike(first) ? first.text : null;
}

export function classifyCp(name: string): { form: LaunchForm; detail: string } | null {
  if (SPAWN_NAMES.has(name)) return { form: "spawn", detail: `child_process.${name}` };
  if (SHELL_NAMES.has(name)) return { form: "shell", detail: `child_process.${name}` };
  if (FORK_NAMES.has(name)) return { form: "fork", detail: `child_process.${name}` };
  return null;
}

export function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

export function hasParamNamed(at: ts.Node, name: string): boolean {
  for (let node: ts.Node | undefined = at.parent; node !== undefined; node = node.parent) {
    if (
      ts.isFunctionLike(node) &&
      node.parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === name)
    )
      return true;
  }
  return false;
}

export function propertyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return null;
}

export function findTopConst(
  sourceFile: ts.SourceFile,
  name: string,
): ts.VariableDeclaration | null {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if ((statement.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name) return declaration;
    }
  }
  return null;
}

export function isModuleSpecifier(node: ts.Node): boolean {
  const parent = node.parent;
  if (parent === undefined) return false;
  if (
    (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) &&
    parent.moduleSpecifier === node
  )
    return true;
  if (ts.isExternalModuleReference(parent)) return true;
  if (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent)) return true;
  if (ts.isCallExpression(parent) && parent.arguments[0] === node) {
    if (parent.expression.kind === ts.SyntaxKind.ImportKeyword) return true;
    const callee = parent.expression;
    if (ts.isIdentifier(callee) && callee.text === "require") return true;
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "require") return true;
    if (
      ts.isPropertyAccessExpression(callee) &&
      callee.name.text === "module" &&
      ts.isIdentifier(callee.expression) &&
      callee.expression.text === "mock"
    )
      return true;
  }
  return false;
}

/** Nodes that only hold values in place: inside an initializer they run nothing. */
export function isStructural(node: ts.Node): boolean {
  return (
    ts.isObjectLiteralExpression(node) ||
    ts.isArrayLiteralExpression(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isShorthandPropertyAssignment(node) ||
    ts.isSpreadAssignment(node) ||
    ts.isSpreadElement(node) ||
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isIdentifier(node) ||
    ts.isStringLiteralLike(node) ||
    ts.isNumericLiteral(node) ||
    ts.isClassExpression(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword
  );
}

/** The context `node` itself is walked in, given the context of its parent. */
export function enter(node: ts.Node, ctx: Context): Context {
  if (isFunctionLike(node))
    return ctx.state === "exec" ? ctx : { owner: ctx.owner, state: "deferred" };
  if (ts.isPropertyDeclaration(node) || ts.isClassStaticBlockDeclaration(node)) {
    if (ctx.state === "exec") return ctx;
    return hasStatic(node) || ts.isClassStaticBlockDeclaration(node)
      ? { owner: ctx.owner, state: "exec" }
      : { owner: ctx.owner, state: "deferred" };
  }
  if (ctx.state !== "store" || isStructural(node)) return ctx;
  return { owner: ctx.owner, state: "exec" };
}

export function walkClass(
  node: ts.ClassLikeDeclaration,
  name: string,
  walk: (node: ts.Node, ctx: Context) => void,
): void {
  for (const clause of node.heritageClauses ?? []) walk(clause, { owner: INIT, state: "exec" });
  for (const decorator of ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : [])
    walk(decorator, { owner: INIT, state: "exec" });
  for (const member of node.members) {
    if (
      ts.isClassStaticBlockDeclaration(member) ||
      (ts.isPropertyDeclaration(member) && hasStatic(member))
    ) {
      walk(member, { owner: INIT, state: "exec" });
    } else {
      walk(member, { owner: name, state: "deferred" });
    }
  }
}
