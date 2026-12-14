/**
 * What loading a module evaluates, read from its source: its static value
 * imports and every literal dynamic import that runs when a file loads,
 * followed through each source file reached. A dynamic import inside a
 * function runs only when that function is called. Code that runs when the
 * file loads runs every function it calls, constructs or tags, directly or
 * through `call` or `apply`: one written in place, or one the file declares
 * under the name called, a function declaration, a class, or a variable
 * bound to a function, a class or another such name. Those functions run
 * too, and so on to a fixpoint. A function handed to another function, a
 * callback, counts as deferred: when that callee calls it is not read.
 */
import { posix } from "node:path";

import ts from "typescript";

import type { ModuleGraph } from "../../scripts/boundaries/types.ts";

/** One literal dynamic import of a file. */
export interface DynamicImportSite {
  /** The specifier as written. */
  readonly specifier: string;
  /** It runs when its file loads: outside every function, or in one that code run at load invokes. */
  readonly eager: boolean;
  /** The import call itself. */
  readonly call: ts.CallExpression;
}

/** The methods that call a function where they are written. */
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

/** `node` without the parentheses and the type assertions around it. */
function unwrapped(node: ts.Expression): ts.Expression {
  let inner = node;
  while (
    ts.isParenthesizedExpression(inner) ||
    ts.isAsExpression(inner) ||
    ts.isSatisfiesExpression(inner) ||
    ts.isNonNullExpression(inner)
  ) {
    inner = inner.expression;
  }
  return inner;
}

/** The constructor of `node`, or `null` when it declares none. */
function constructorOf(node: ts.ClassLikeDeclaration): ts.Node | null {
  return node.members.find((member) => ts.isConstructorDeclaration(member)) ?? null;
}

/** Whether `scope`, a function, declares a parameter called `name`. */
function hasParameter(scope: ts.Node, name: string): boolean {
  return (scope as ts.SignatureDeclaration).parameters.some(
    (parameter) => ts.isIdentifier(parameter.name) && parameter.name.text === name,
  );
}

/** The statements of `scope` when it opens a block scope. */
function scopeStatements(scope: ts.Node): ReadonlyArray<ts.Statement> | null {
  return ts.isSourceFile(scope) ||
    ts.isBlock(scope) ||
    ts.isModuleBlock(scope) ||
    ts.isCaseClause(scope) ||
    ts.isDefaultClause(scope)
    ? scope.statements
    : null;
}

/**
 * The function or class `name` refers to where it is written, following
 * variables bound to another name, or `null` when the file does not
 * declare it as one: an import, a parameter or any other value.
 */
function declarationOf(name: ts.Identifier, seen: Set<ts.Node> = new Set()): ts.Node | null {
  for (let scope: ts.Node = name.parent; !ts.isSourceFile(scope); scope = scope.parent) {
    if (isFunctionLike(scope) && hasParameter(scope, name.text)) return null;
    const found = declaredIn(scopeStatements(scope), name.text, seen);
    if (found !== undefined) return found;
  }
  return declaredIn(name.getSourceFile().statements, name.text, seen) ?? null;
}

/**
 * What `statements` declare under `name`: the function or class, `null`
 * for any other value, or `undefined` when they declare no such name.
 */
function declaredIn(
  statements: ReadonlyArray<ts.Statement> | null,
  name: string,
  seen: Set<ts.Node>,
): ts.Node | null | undefined {
  for (const statement of statements ?? []) {
    if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name?.text === name
    ) {
      return statement;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== name) continue;
      const value = declaration.initializer && unwrapped(declaration.initializer);
      if (value === undefined) return null;
      if (ts.isFunctionExpression(value) || ts.isArrowFunction(value)) return value;
      if (ts.isClassExpression(value)) return value;
      if (!ts.isIdentifier(value) || seen.has(declaration)) return null;
      seen.add(declaration);
      return declarationOf(value, seen);
    }
  }
  return undefined;
}

/** The function `node` runs where it is written, when the file declares it, else `null`. */
function invokedFunction(
  node: ts.CallExpression | ts.NewExpression | ts.TaggedTemplateExpression,
): ts.Node | null {
  let callee = unwrapped(ts.isTaggedTemplateExpression(node) ? node.tag : node.expression);
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(callee) &&
    INVOKING_METHODS.has(callee.name.text)
  ) {
    callee = unwrapped(callee.expression);
  }
  const target = ts.isIdentifier(callee) ? declarationOf(callee) : callee;
  if (target === null) return null;
  if (ts.isClassDeclaration(target) || ts.isClassExpression(target)) return constructorOf(target);
  return isFunctionLike(target) ? target : null;
}

/**
 * The literal dynamic imports of `source` that run when it loads: those in
 * code that runs at load, outside every function, and in every function
 * that code runs, followed to a fixpoint.
 */
function importsAtLoad(source: ts.SourceFile): Set<ts.CallExpression> {
  const found = new Set<ts.CallExpression>();
  const running = new Set<ts.Node>([source]);
  const queue: ts.Node[] = [source];
  while (queue.length > 0) {
    const visit = (node: ts.Node): void => {
      if (isLiteralDynamicImport(node)) found.add(node);
      if (
        ts.isCallExpression(node) ||
        ts.isNewExpression(node) ||
        ts.isTaggedTemplateExpression(node)
      ) {
        const fn = invokedFunction(node);
        if (fn !== null && !running.has(fn)) {
          running.add(fn);
          queue.push(fn);
        }
      }
      // A function's body runs only once it is invoked.
      if (!isFunctionLike(node)) ts.forEachChild(node, visit);
    };
    ts.forEachChild(queue.shift()!, visit);
  }
  return found;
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
  const atLoad = importsAtLoad(source);
  const out: DynamicImportSite[] = [];
  const visit = (node: ts.Node): void => {
    if (isLiteralDynamicImport(node)) {
      const specifier = (node.arguments[0] as ts.StringLiteralLike).text;
      out.push({ specifier, eager: atLoad.has(node), call: node });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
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
