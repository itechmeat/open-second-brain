/**
 * The literal dynamic imports of a source file, read from its source, and
 * whether each runs when the file loads. A dynamic import inside a
 * function runs only when that function is called, unless the function
 * runs where it is written: an immediately invoked function expression,
 * called directly or through `call` or `apply`, defers nothing.
 */
import { posix } from "node:path";

import ts from "typescript";

/** One literal dynamic import of a file. */
export interface DynamicImportSite {
  /** The specifier as written. */
  readonly specifier: string;
  /** No deferring function encloses it, so it runs when its file loads. */
  readonly eager: boolean;
  /** The import call itself. */
  readonly call: ts.CallExpression;
}

/** The methods that call a function where it is written. */
const INVOKING_METHODS: ReadonlySet<string> = new Set(["call", "apply"]);

/**
 * The repository path a relative specifier of `from` names, with Windows
 * separators read as forward slashes, or `null` for a package.
 */
export function specifierTarget(from: string, specifier: string): string | null {
  const spelled = specifier.replaceAll("\\", "/");
  if (!spelled.startsWith("./") && !spelled.startsWith("../")) return null;
  return posix.normalize(posix.join(posix.dirname(from), spelled));
}

function isFunctionLike(node: ts.Node): boolean {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  );
}

/** Whether the function `fn` is called where it is written. */
function isImmediatelyInvoked(fn: ts.Node): boolean {
  let callee: ts.Node = fn;
  while (ts.isParenthesizedExpression(callee.parent)) callee = callee.parent;
  const parent = callee.parent;
  if (ts.isCallExpression(parent) && parent.expression === callee) return true;
  return (
    ts.isPropertyAccessExpression(parent) &&
    parent.expression === callee &&
    INVOKING_METHODS.has(parent.name.text) &&
    ts.isCallExpression(parent.parent) &&
    parent.parent.expression === parent
  );
}

function isLiteralDynamicImport(node: ts.Node): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ImportKeyword &&
    node.arguments.length > 0 &&
    ts.isStringLiteralLike(node.arguments[0]!)
  );
}

/** Every literal dynamic import of `source`, with whether it runs when the file loads. */
export function dynamicImportSites(source: ts.SourceFile): DynamicImportSite[] {
  const out: DynamicImportSite[] = [];
  const visit = (node: ts.Node, deferred: boolean): void => {
    if (isLiteralDynamicImport(node)) {
      const specifier = (node.arguments[0] as ts.StringLiteralLike).text;
      out.push({ specifier, eager: !deferred, call: node });
    }
    const inner = deferred || (isFunctionLike(node) && !isImmediatelyInvoked(node));
    ts.forEachChild(node, (child) => visit(child, inner));
  };
  visit(source, false);
  return out;
}
