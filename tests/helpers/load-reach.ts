/**
 * What loading a module evaluates, read from its source: its static value
 * imports and every literal dynamic import that runs when a file loads,
 * followed through each source file reached. A dynamic import inside a
 * function runs only when that function is called, unless the function
 * runs where it is written: an immediately invoked function expression,
 * called directly or through `call` or `apply`, defers nothing.
 */
import { posix } from "node:path";

import ts from "typescript";

import type { ModuleGraph } from "../../scripts/boundaries/types.ts";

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

/**
 * Every file and external target that loading `start` evaluates: the
 * static value imports and the eager literal dynamic imports of each
 * source file reached, through any source file. A source file whose
 * source `sourceOf` cannot give is an error, never a silent stop.
 */
export function loadReach(
  graph: ModuleGraph,
  start: string,
  sourceOf: (path: string) => ts.SourceFile | null,
): Set<string> {
  const files = new Set(graph.files.map((file) => file.path));
  const reached = new Set([start]);
  const queue = [start];
  const reach = (to: string, external: boolean): void => {
    if (reached.has(to)) return;
    reached.add(to);
    if (!external) queue.push(to);
  };
  while (queue.length > 0) {
    const path = queue.shift()!;
    for (const edge of graph.edges) {
      if (edge.from === path && edge.kinds.includes("value")) reach(edge.to, edge.external);
    }
    const source = sourceOf(path);
    if (source === null) throw new Error(`load reach: no parsed source for ${path}`);
    for (const site of dynamicImportSites(source)) {
      if (!site.eager) continue;
      const target = specifierTarget(path, site.specifier);
      if (target === null) reach(site.specifier, true);
      else reach(target, !files.has(target));
    }
  }
  return reached;
}
