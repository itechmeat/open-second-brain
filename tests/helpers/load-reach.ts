/**
 * What loading a module evaluates, read from its source: its static value
 * imports and every literal dynamic import that runs when a file loads,
 * followed through each source file reached. A dynamic import inside a
 * function runs only when that function is called. Code that runs when a
 * file loads runs every function it calls, constructs or tags, directly or
 * through `call` or `apply`, and constructing a class runs the constructors
 * of its bases as well. The callee is followed to its declaration: a
 * function or class written in place; a name declared in scope as a
 * function, a class, or a variable bound to one, to an object literal or to
 * another such name; a name imported from another source file, by name, as
 * a default or as a namespace, through every re-export and alias; and a
 * member, with a literal key, of a namespace, of an object literal or a
 * static member of a class. Those functions run too, in their own files,
 * and so on to a fixpoint across files.
 *
 * A function reached any other way is not read: a callback handed to
 * another function, whose callee decides when it runs; a member of a value
 * computed at run time, such as an instance, the result of a call or
 * `this`; a member under a computed key or behind an accessor; and a
 * function of a package or of any module without a parsed source.
 */
import { isBuiltin } from "node:module";

import ts from "typescript-api";

import type { ModuleGraph } from "../../scripts/boundaries/types.ts";
import {
  DEFAULT_EXPORT,
  exportedBinding,
  importedBinding,
  isDefaultDeclaration,
  type ModuleBinding,
  specifierTarget,
  unwrapped,
  WHOLE_MODULE,
} from "./module-bindings.ts";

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

/** A namespace import: the exports of the module at `path`. */
class Namespace {
  constructor(readonly path: string) {}
}

/**
 * What an expression stands for where it is written: a function, a class,
 * an object literal or a namespace, or `null` for any other value.
 */
type Value = ts.Node | Namespace | null;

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

function isClassLike(node: ts.Node): node is ts.ClassLikeDeclaration {
  return ts.isClassDeclaration(node) || ts.isClassExpression(node);
}

/** The constructor of `node`, or `null` when it declares none. */
function constructorOf(node: ts.ClassLikeDeclaration): ts.Node | null {
  return node.members.find((member) => ts.isConstructorDeclaration(member)) ?? null;
}

/** The class `node` extends, as written, or `null` when it extends none. */
function baseOf(node: ts.ClassLikeDeclaration): ts.Expression | null {
  const clause = node.heritageClauses?.find(
    (candidate) => candidate.token === ts.SyntaxKind.ExtendsKeyword,
  );
  return clause?.types[0]?.expression ?? null;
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

/** The literal text of a member name, or `null` for a computed one. */
function memberName(name: ts.PropertyName): string | null {
  if (ts.isComputedPropertyName(name)) {
    return ts.isStringLiteralLike(name.expression) ? name.expression.text : null;
  }
  return name.text;
}

function isStatic(member: ts.ClassElement): boolean {
  return (ts.getModifiers(member as ts.HasModifiers) ?? []).some(
    (modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword,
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

function specifierOf(call: ts.CallExpression): string {
  return (call.arguments[0] as ts.StringLiteralLike).text;
}

/**
 * Reads load-time code across the files `sourceOf` gives: every function
 * it runs, in any file, to a fixpoint, and the literal dynamic imports that
 * run on the way.
 */
class LoadTimeReader {
  private readonly sources = new Map<string, ts.SourceFile | null>();
  private readonly paths = new Map<ts.SourceFile, string>();
  private readonly running = new Set<ts.Node>();
  private readonly queue: ts.Node[] = [];

  constructor(private readonly sourceOf: (path: string) => ts.SourceFile | null) {}

  /** The parsed source of the file at `path`, read once, so that every node keeps its file. */
  source(path: string): ts.SourceFile | null {
    if (!this.sources.has(path)) {
      const source = this.sourceOf(path);
      this.sources.set(path, source);
      if (source !== null) this.paths.set(source, path);
    }
    return this.sources.get(path)!;
  }

  /** The repository path of the file that holds `node`. */
  pathOf(node: ts.Node): string {
    const file = node.getSourceFile();
    const path = this.paths.get(file);
    if (path === undefined) throw new Error(`load reach: no path for ${file.fileName}`);
    return path;
  }

  /** Marks `code` as run when its file loads. */
  run(code: ts.Node): void {
    if (this.running.has(code)) return;
    this.running.add(code);
    this.queue.push(code);
  }

  /** Reads all code marked to run and what it runs, and returns the dynamic imports that run in it. */
  drain(): ts.CallExpression[] {
    const found: ts.CallExpression[] = [];
    const visit = (node: ts.Node): void => {
      if (isLiteralDynamicImport(node)) found.push(node);
      if (
        ts.isCallExpression(node) ||
        ts.isNewExpression(node) ||
        ts.isTaggedTemplateExpression(node)
      ) {
        for (const fn of this.invoked(node)) this.run(fn);
      }
      // A function's body runs only once it is invoked.
      if (!isFunctionLike(node)) ts.forEachChild(node, visit);
    };
    while (this.queue.length > 0) ts.forEachChild(this.queue.shift()!, visit);
    return found;
  }

  /** The functions `node` runs where it is written. */
  private invoked(
    node: ts.CallExpression | ts.NewExpression | ts.TaggedTemplateExpression,
  ): ts.Node[] {
    const callee = unwrapped(ts.isTaggedTemplateExpression(node) ? node.tag : node.expression);
    const value = this.valueOf(callee, new Set());
    // A member named `call` or `apply` that resolves runs itself; only one
    // that does not is `Function.prototype`'s, which runs its receiver.
    if (
      value === null &&
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(callee) &&
      INVOKING_METHODS.has(callee.name.text)
    ) {
      return this.runs(this.valueOf(unwrapped(callee.expression), new Set()), new Set());
    }
    return this.runs(value, new Set());
  }

  /** What running `value` runs: a function itself, a class its constructor and those of its bases. */
  private runs(value: Value, seen: Set<ts.Node>): ts.Node[] {
    if (value === null || value instanceof Namespace) return [];
    if (isFunctionLike(value)) return [value];
    if (!isClassLike(value) || seen.has(value)) return [];
    seen.add(value);
    const own = constructorOf(value);
    const base = baseOf(value);
    return [
      ...(own === null ? [] : [own]),
      ...(base === null ? [] : this.runs(this.valueOf(base, new Set()), seen)),
    ];
  }

  /** What `expression` stands for where it is written. */
  private valueOf(expression: ts.Expression, seen: Set<ts.Node>): Value {
    const inner = unwrapped(expression);
    if (ts.isIdentifier(inner)) return this.nameValue(inner, seen);
    if (ts.isPropertyAccessExpression(inner)) {
      return this.memberOf(this.valueOf(inner.expression, seen), inner.name.text, seen);
    }
    if (ts.isElementAccessExpression(inner) && ts.isStringLiteralLike(inner.argumentExpression)) {
      return this.memberOf(
        this.valueOf(inner.expression, seen),
        inner.argumentExpression.text,
        seen,
      );
    }
    return isFunctionLike(inner) || isClassLike(inner) || ts.isObjectLiteralExpression(inner)
      ? inner
      : null;
  }

  /** What `name` refers to where it is written: a declaration in scope, else its import. */
  private nameValue(name: ts.Identifier, seen: Set<ts.Node>): Value {
    for (let scope: ts.Node = name.parent; !ts.isSourceFile(scope); scope = scope.parent) {
      if (isFunctionLike(scope) && hasParameter(scope, name.text)) return null;
      const found = this.declaredIn(scopeStatements(scope), name.text, seen);
      if (found !== undefined) return found;
    }
    const source = name.getSourceFile();
    const found = this.declaredIn(source.statements, name.text, seen);
    if (found !== undefined) return found;
    const imported = importedBinding(this.pathOf(name), source, name.text);
    return imported === null ? null : this.bindingValue(imported, seen);
  }

  /**
   * What `statements` declare under `name`: the value it is bound to, or
   * `undefined` when they declare no such name.
   */
  private declaredIn(
    statements: ReadonlyArray<ts.Statement> | null,
    name: string,
    seen: Set<ts.Node>,
  ): Value | undefined {
    for (const statement of statements ?? []) {
      if (
        ((ts.isFunctionDeclaration(statement) && statement.body !== undefined) ||
          ts.isClassDeclaration(statement)) &&
        statement.name?.text === name
      ) {
        return statement;
      }
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.name.text !== name) continue;
        if (declaration.initializer === undefined || seen.has(declaration)) return null;
        seen.add(declaration);
        return this.valueOf(declaration.initializer, seen);
      }
    }
    return undefined;
  }

  /** What a module binding stands for: its declaration, in the file that declares it. */
  private bindingValue(binding: ModuleBinding, seen: Set<ts.Node>): Value {
    if (binding.name === WHOLE_MODULE) return new Namespace(binding.path);
    const declared = exportedBinding(binding.path, binding.name, (path) => this.source(path));
    if (declared === null) return null;
    if (declared.name === WHOLE_MODULE) return new Namespace(declared.path);
    const source = this.source(declared.path);
    if (source === null) return null;
    if (declared.name !== DEFAULT_EXPORT) {
      return this.declaredIn(source.statements, declared.name, seen) ?? null;
    }
    for (const statement of source.statements) {
      if (isDefaultDeclaration(statement)) return statement;
      if (ts.isExportAssignment(statement) && statement.isExportEquals !== true) {
        return this.valueOf(statement.expression, seen);
      }
    }
    return null;
  }

  /** What the member `name` of `value` stands for. */
  private memberOf(value: Value, name: string, seen: Set<ts.Node>): Value {
    if (value instanceof Namespace) return this.bindingValue({ path: value.path, name }, seen);
    if (value === null) return null;
    if (ts.isObjectLiteralExpression(value)) {
      const property = value.properties.findLast(
        (candidate) => candidate.name !== undefined && memberName(candidate.name) === name,
      );
      if (property === undefined) return null;
      if (ts.isPropertyAssignment(property)) return this.valueOf(property.initializer, seen);
      if (ts.isShorthandPropertyAssignment(property)) return this.nameValue(property.name, seen);
      return ts.isMethodDeclaration(property) ? property : null;
    }
    if (!isClassLike(value)) return null;
    const member = value.members.findLast(
      (candidate) =>
        isStatic(candidate) && candidate.name !== undefined && memberName(candidate.name) === name,
    );
    if (member === undefined) return null;
    if (ts.isPropertyDeclaration(member)) {
      return member.initializer === undefined ? null : this.valueOf(member.initializer, seen);
    }
    return ts.isMethodDeclaration(member) ? member : null;
  }
}

/**
 * Every literal dynamic import of the file at `path`, with whether it runs
 * when that file loads: in its own load-time code or in any function that
 * code runs, in any file. The load-time code of the files it imports is
 * {@link loadReach}'s to read.
 */
export function dynamicImportSites(
  path: string,
  sourceOf: (path: string) => ts.SourceFile | null,
): DynamicImportSite[] {
  const reader = new LoadTimeReader(sourceOf);
  const source = reader.source(path);
  if (source === null) throw new Error(`load reach: no parsed source for ${path}`);
  reader.run(source);
  const atLoad = new Set(reader.drain());
  const out: DynamicImportSite[] = [];
  const visit = (node: ts.Node): void => {
    if (isLiteralDynamicImport(node)) {
      out.push({ specifier: specifierOf(node), eager: atLoad.has(node), call: node });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

/** The scheme a Node built-in may be spelled with. */
export const NODE_SCHEME = "node:";

/** An external specifier with a Node built-in spelled the one way, with {@link NODE_SCHEME}. */
function schemedBuiltin(specifier: string): string {
  return !specifier.includes(":") && isBuiltin(specifier)
    ? `${NODE_SCHEME}${specifier}`
    : specifier;
}

/**
 * Every file and external target that loading `start` evaluates: the
 * static value imports and the literal dynamic imports that run when a
 * source file reached loads, through any source file, a Node built-in
 * under its {@link NODE_SCHEME} spelling however it is written. A source
 * file whose source `sourceOf` cannot give is an error, never a silent stop.
 */
export function loadReach(
  graph: ModuleGraph,
  start: string,
  sourceOf: (path: string) => ts.SourceFile | null,
): Set<string> {
  const files = new Set(graph.files.map((file) => file.path));
  const reader = new LoadTimeReader(sourceOf);
  const reached = new Set([start]);
  const queue = [start];
  const reach = (target: string, external: boolean): void => {
    const to = external ? schemedBuiltin(target) : target;
    if (reached.has(to)) return;
    reached.add(to);
    if (!external) queue.push(to);
  };
  while (queue.length > 0) {
    const path = queue.shift()!;
    for (const edge of graph.edges) {
      if (edge.from === path && edge.kinds.includes("value")) reach(edge.to, edge.external);
    }
    const source = reader.source(path);
    if (source === null) throw new Error(`load reach: no parsed source for ${path}`);
    reader.run(source);
    for (const call of reader.drain()) {
      const specifier = specifierOf(call);
      const target = specifierTarget(reader.pathOf(call), specifier);
      if (target === null) reach(specifier, true);
      else reach(target, !files.has(target));
    }
  }
  return reached;
}
