/**
 * A small abstract evaluator for the values that name files and
 * programs: repository paths, the Bun executable, temporary or home
 * directories, parameters of top-level functions and imported constants.
 *
 * It proves only what syntax shows. Anything it cannot follow is
 * `unknown`, and every caller treats `unknown` conservatively.
 */

import ts from "typescript-api";

import { ROOT_SEGMENTS } from "./facts.ts";

/** A path below the repository root; `null` marks a segment that is not known. */
export interface RepoPath {
  readonly t: "repo";
  readonly segs: ReadonlyArray<string | null>;
}

export type Value =
  | { readonly t: "str"; readonly v: string }
  | RepoPath
  | { readonly t: "exec" }
  | { readonly t: "nonrepo" }
  | { readonly t: "param"; readonly fn: string; readonly i: number }
  | { readonly t: "import"; readonly spec: string; readonly name: string }
  | { readonly t: "arr"; readonly items: ReadonlyArray<Value>; readonly rest: Value | null }
  | { readonly t: "alt"; readonly vs: ReadonlyArray<Value> }
  /** A path whose directory is not known and whose last segment is. */
  | { readonly t: "bin"; readonly name: string }
  /** The value a top-level function returns for these arguments. */
  | {
      readonly t: "call";
      readonly spec: string | null;
      readonly name: string;
      readonly args: ReadonlyArray<Value>;
    }
  /** A path or text operation over values not known yet, done again once they are. */
  | { readonly t: "op"; readonly op: PathOp; readonly parts: ReadonlyArray<Value> }
  /** Text with unknown holes: its fixed fragments, in order. */
  | { readonly t: "text"; readonly fixed: ReadonlyArray<string> }
  | { readonly t: "unknown" };

export type PathOp = "join" | "resolve" | "concat" | "dirname";

/** Whether a value still waits for a parameter, an import or a call to be bound. */
export function isSymbolic(value: Value): boolean {
  switch (value.t) {
    case "param":
    case "import":
    case "call":
    case "op":
      return true;
    case "arr":
      return value.items.some(isSymbolic) || (value.rest !== null && isSymbolic(value.rest));
    case "alt":
      return value.vs.some(isSymbolic);
    default:
      return false;
  }
}

/** Perform an operation once its operands are bound. */
export function applyOp(op: PathOp, parts: ReadonlyArray<Value>): Value {
  switch (op) {
    case "join":
      return joinValues(parts, false);
    case "resolve":
      return joinValues(parts, true);
    case "concat":
      return concat(parts[0] ?? UNKNOWN, parts[1] ?? UNKNOWN);
    case "dirname":
      return dirnameValue(parts[0] ?? UNKNOWN);
  }
}

export const UNKNOWN: Value = { t: "unknown" };
export const NONREPO: Value = { t: "nonrepo" };
export const EXEC: Value = { t: "exec" };
/** The repository root with its last segment unknown: every root. */
export const ANY_REPO: Value = { t: "repo", segs: [null] };

const UNKNOWN_MARK = "\u0001";

/** Path helpers of `node:path` and their meaning here. */
const PATH_MODULES: ReadonlySet<string> = new Set([
  "node:path",
  "path",
  "node:path/posix",
  "path/posix",
  "node:path/win32",
  "path/win32",
]);
const URL_MODULES: ReadonlySet<string> = new Set(["node:url", "url"]);
const OS_MODULES: ReadonlySet<string> = new Set(["node:os", "os"]);
export const FS_MODULES: ReadonlySet<string> = new Set([
  "node:fs",
  "fs",
  "node:fs/promises",
  "fs/promises",
]);

/** Split a path text into segments on either separator, dropping empty and `.` parts. */
function splitSegments(text: string): string[] {
  return text.split(/[\\/]/).filter((part) => part !== "" && part !== ".");
}

/** Normalize segments: `..` pops; popping an unknown or past the root gives `null` or nonrepo. */
function normalize(segs: ReadonlyArray<string | null>): Value {
  const out: Array<string | null> = [];
  for (const seg of segs) {
    if (seg === "..") {
      if (out.length === 0) return NONREPO;
      const last = out.pop();
      if (last === null) return ANY_REPO;
      continue;
    }
    if (seg !== null && seg.includes(UNKNOWN_MARK)) out.push(null);
    else out.push(seg);
  }
  return { t: "repo", segs: out };
}

/** Whether a string is an absolute path on either platform. */
function isAbsoluteText(text: string): boolean {
  return (
    text.startsWith("/") ||
    text.startsWith("\\") ||
    /^[A-Za-z]:[\\/]/.test(text) ||
    text.startsWith("~")
  );
}

function repoText(path: RepoPath): string {
  return path.segs.map((seg) => seg ?? UNKNOWN_MARK).join("/");
}

/** Concatenate two values as text. */
export function concat(a: Value, b: Value): Value {
  if (isSymbolic(a) || isSymbolic(b)) return { t: "op", op: "concat", parts: [a, b] };
  if (a.t === "str" && a.v === "") return b;
  if (b.t === "str" && b.v === "") return a;
  if (a.t === "alt") return alt(a.vs.map((one) => concat(one, b)));
  if (b.t === "alt") return alt(b.vs.map((one) => concat(a, one)));
  if (a.t === "str" && b.t === "str") return { t: "str", v: a.v + b.v };
  if (
    (a.t === "str" || a.t === "text" || a.t === "unknown") &&
    (b.t === "str" || b.t === "text" || b.t === "unknown")
  ) {
    const fixed = [...textFragments(a), ...textFragments(b)];
    return { t: "text", fixed };
  }
  if (a.t === "repo") {
    if (b.t === "str") return normalize(splitSegmentsKeepMark(repoText(a) + b.v));
    if (b.t === "repo" || b.t === "unknown" || b.t === "param" || b.t === "import") {
      return normalize(splitSegmentsKeepMark(`${repoText(a)}${UNKNOWN_MARK}`));
    }
    return UNKNOWN;
  }
  if (a.t === "nonrepo") return NONREPO;
  return UNKNOWN;
}

function textFragments(value: Value): string[] {
  if (value.t === "str") return [value.v];
  if (value.t === "text") return [...value.fixed];
  return [];
}

function splitSegmentsKeepMark(text: string): Array<string | null> {
  return splitSegments(text).map((seg) => (seg === UNKNOWN_MARK ? null : seg));
}

/**
 * A relative path below a base nothing proves: a program name by its last
 * segment, and, when it starts at a repository root directory, also that
 * repository path, since the base can be the repository root.
 */
function belowUnknown(segs: ReadonlyArray<string>): Value {
  const last = segs.at(-1);
  const name: Value = last === undefined || last === ".." ? UNKNOWN : { t: "bin", name: last };
  const first = segs[0];
  return first !== undefined && ROOT_SEGMENTS.has(first) ? alt([name, normalize(segs)]) : name;
}

/** `join` of path segments; `resolve` resets on an absolute argument. */
export function joinValues(parts: ReadonlyArray<Value>, resolveMode: boolean): Value {
  if (parts.some(isSymbolic)) return { t: "op", op: resolveMode ? "resolve" : "join", parts };
  if (parts.length === 0) return resolveMode ? ANY_REPO : { t: "str", v: "." };
  let acc: Value = parts[0]!;
  if (acc.t === "str" && resolveMode && !isAbsoluteText(acc.v)) {
    acc = normalize(splitSegments(acc.v));
  }
  for (const part of parts.slice(1)) {
    if (part.t === "alt") return alt(part.vs.map((one) => joinValues([acc, one], resolveMode)));
    if (acc.t === "alt") {
      acc = alt(acc.vs.map((one) => joinValues([one, part], resolveMode)));
      continue;
    }
    if (part.t === "str") {
      if (resolveMode && isAbsoluteText(part.v)) {
        acc = NONREPO;
        continue;
      }
      if (acc.t === "repo") acc = normalize([...acc.segs, ...splitSegments(part.v)]);
      else if (acc.t === "str") acc = { t: "str", v: `${acc.v}/${part.v}` };
      else if (acc.t === "nonrepo") acc = NONREPO;
      else acc = belowUnknown(splitSegments(part.v));
    } else if (part.t === "repo") {
      acc = resolveMode ? part : acc.t === "repo" ? normalize([...acc.segs, null]) : UNKNOWN;
    } else if (part.t === "nonrepo") {
      acc = resolveMode || acc.t === "nonrepo" ? NONREPO : UNKNOWN;
    } else if (acc.t === "repo") {
      acc = normalize([...acc.segs, null]);
    } else if (acc.t === "nonrepo") {
      acc = NONREPO;
    } else {
      acc = UNKNOWN;
    }
  }
  return acc;
}

export function alt(values: ReadonlyArray<Value>): Value {
  const flat: Value[] = [];
  for (const value of values) {
    if (value.t === "alt") flat.push(...value.vs);
    else flat.push(value);
  }
  const unique = new Map(flat.map((value) => [JSON.stringify(value), value]));
  if (unique.size === 1) return [...unique.values()][0]!;
  return { t: "alt", vs: [...unique.values()] };
}

function dirnameValue(value: Value): Value {
  if (isSymbolic(value)) return { t: "op", op: "dirname", parts: [value] };
  if (value.t === "alt") return alt(value.vs.map(dirnameValue));
  if (value.t === "repo") {
    if (value.segs.length === 0) return NONREPO;
    const last = value.segs[value.segs.length - 1];
    return last === null ? ANY_REPO : { t: "repo", segs: value.segs.slice(0, -1) };
  }
  if (value.t === "str") {
    const parts = value.v.split(/[\\/]/);
    parts.pop();
    return { t: "str", v: parts.join("/") || "." };
  }
  if (value.t === "nonrepo") return NONREPO;
  return UNKNOWN;
}

/** The binding a name has in a file: what an evaluation of the name needs. */
export interface Bindings {
  /** Local name to the module and the imported name (`*` for a namespace, `default`). */
  readonly imports: ReadonlyMap<string, { readonly spec: string; readonly name: string }>;
  /** The directory segments of the file, relative to the repository root. */
  readonly dirSegs: ReadonlyArray<string>;
  /** The file path, relative to the repository root. */
  readonly path: string;
  /** Top-level function declarations and const arrow or function initializers, by name. */
  readonly topFunctions: ReadonlyMap<string, ts.SignatureDeclaration>;
}

/** The imported binding a name stands for, or `null`. */
function importOf(bindings: Bindings, name: string): { spec: string; name: string } | null {
  return bindings.imports.get(name) ?? null;
}

function isPathHelper(bindings: Bindings, callee: ts.Expression): string | null {
  if (ts.isIdentifier(callee)) {
    const imported = importOf(bindings, callee.text);
    if (imported !== null && PATH_MODULES.has(imported.spec)) return imported.name;
    if (imported !== null && URL_MODULES.has(imported.spec)) return `url:${imported.name}`;
    if (imported !== null && OS_MODULES.has(imported.spec)) return `os:${imported.name}`;
    if (imported !== null && FS_MODULES.has(imported.spec)) return `fs:${imported.name}`;
    return null;
  }
  if (ts.isPropertyAccessExpression(callee)) {
    const object = callee.expression;
    const name = callee.name.text;
    if (ts.isIdentifier(object)) {
      const imported = importOf(bindings, object.text);
      if (
        imported !== null &&
        PATH_MODULES.has(imported.spec) &&
        (imported.name === "posix" || imported.name === "win32")
      )
        return name;
      if (imported !== null && (imported.name === "*" || imported.name === "default")) {
        if (PATH_MODULES.has(imported.spec)) return name;
        if (URL_MODULES.has(imported.spec)) return `url:${name}`;
        if (OS_MODULES.has(imported.spec)) return `os:${name}`;
        if (FS_MODULES.has(imported.spec)) return `fs:${name}`;
      }
    }
    if (ts.isPropertyAccessExpression(object) && ts.isIdentifier(object.expression)) {
      const imported = importOf(bindings, object.expression.text);
      if (
        imported !== null &&
        PATH_MODULES.has(imported.spec) &&
        ["posix", "win32"].includes(object.name.text)
      ) {
        return name;
      }
    }
  }
  return null;
}

function isImportMeta(node: ts.Expression): boolean {
  return (
    ts.isMetaProperty(node) &&
    node.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.name.text === "meta"
  );
}

/** Find the `const` declaration of `name` visible at `at`, looking outward through blocks. */
export function findLocalConst(at: ts.Node, name: string): ts.VariableDeclaration | null {
  for (let node: ts.Node | undefined = at.parent; node !== undefined; node = node.parent) {
    const statements =
      ts.isBlock(node) || ts.isSourceFile(node) || ts.isModuleBlock(node) ? node.statements : null;
    if (statements === null) continue;
    for (const statement of statements) {
      if (!ts.isVariableStatement(statement)) continue;
      if ((statement.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === name) return declaration;
      }
    }
  }
  return null;
}

/** Whether a binding name or pattern binds `name`. */
function binds(binding: ts.BindingName, name: string): boolean {
  if (ts.isIdentifier(binding)) return binding.text === name;
  return binding.elements.some((one) => ts.isBindingElement(one) && binds(one.name, name));
}

/**
 * Whether the nearest binding of `name` seen from `at` is one no value is
 * followed through: a `let`, a loop, a `catch`, a `switch` clause or a destructured one. An
 * outer constant of the same name is not what `at` reads then.
 */
function shadowed(at: ts.Node, name: string): boolean {
  for (let node: ts.Node | undefined = at.parent; node !== undefined; node = node.parent) {
    if (ts.isCatchClause(node)) {
      if (node.variableDeclaration !== undefined && binds(node.variableDeclaration.name, name))
        return true;
    } else if (ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      const made = node.initializer;
      if (made !== undefined && ts.isVariableDeclarationList(made))
        if (made.declarations.some((one) => binds(one.name, name))) return true;
    } else if (ts.isFunctionLike(node)) {
      const param = node.parameters.find((one) => binds(one.name, name));
      if (param !== undefined) return !ts.isIdentifier(param.name);
    } else if (ts.isCaseBlock(node)) {
      // `findLocalConst` does not look into a clause: its constant is not followed either.
      for (const statement of node.clauses.flatMap((clause) => [...clause.statements]))
        if (ts.isVariableStatement(statement))
          if (statement.declarationList.declarations.some((one) => binds(one.name, name)))
            return true;
    } else if (ts.isBlock(node) || ts.isSourceFile(node) || ts.isModuleBlock(node)) {
      for (const statement of node.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        const { declarations, flags } = statement.declarationList;
        const found = declarations.find((one) => binds(one.name, name));
        if (found !== undefined)
          return (flags & ts.NodeFlags.Const) === 0 || !ts.isIdentifier(found.name);
      }
    }
  }
  return false;
}

/** The parameter `name` of the enclosing top-level function, as its function name and index. */
function paramOf(
  at: ts.Node,
  name: string,
  bindings: Bindings,
): { fn: string; i: number } | "nested" | null {
  for (let node: ts.Node | undefined = at.parent; node !== undefined; node = node.parent) {
    if (!ts.isFunctionLike(node)) continue;
    const index = node.parameters.findIndex(
      (param) => ts.isIdentifier(param.name) && param.name.text === name,
    );
    if (index < 0) continue;
    for (const [fnName, decl] of bindings.topFunctions) {
      if (decl === node) return { fn: fnName, i: index };
    }
    return "nested";
  }
  return null;
}

/** Evaluate an expression in the context of the file `bindings` describes. */
export class Evaluator {
  private readonly stack = new Set<ts.Node>();
  /** String literals an evaluation consumed as path or program text. */
  readonly consumed = new Set<ts.Node>();

  constructor(private readonly bindings: Bindings) {}

  value(node: ts.Expression): Value {
    if (this.stack.has(node) || this.stack.size > 40) return UNKNOWN;
    this.stack.add(node);
    try {
      return this.evaluate(node);
    } finally {
      this.stack.delete(node);
    }
  }

  private evaluate(node: ts.Expression): Value {
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isTypeAssertionExpression(node)
    ) {
      return this.value(node.expression);
    }
    if (ts.isAwaitExpression(node)) return this.value(node.expression);
    if (ts.isStringLiteralLike(node)) {
      this.consumed.add(node);
      return { t: "str", v: node.text };
    }
    if (ts.isTemplateExpression(node)) {
      this.consumed.add(node.head);
      let acc: Value = { t: "str", v: node.head.text };
      for (const span of node.templateSpans) {
        acc = concat(acc, this.value(span.expression));
        this.consumed.add(span.literal);
        acc = concat(acc, { t: "str", v: span.literal.text });
      }
      return acc;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return concat(this.value(node.left), this.value(node.right));
    }
    if (ts.isConditionalExpression(node))
      return alt([this.value(node.whenTrue), this.value(node.whenFalse)]);
    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
    ) {
      return alt([this.value(node.left), this.value(node.right)]);
    }
    if (ts.isArrayLiteralExpression(node)) return this.arrayValue(node);
    if (ts.isIdentifier(node)) return this.identifierValue(node);
    if (ts.isPropertyAccessExpression(node)) return this.memberValue(node);
    if (ts.isElementAccessExpression(node)) return this.elementValue(node);
    if (ts.isCallExpression(node)) return this.callValue(node);
    if (ts.isNewExpression(node)) return this.newValue(node);
    return UNKNOWN;
  }

  private arrayValue(node: ts.ArrayLiteralExpression): Value {
    const items: Value[] = [];
    let rest: Value | null = null;
    for (const element of node.elements) {
      if (ts.isSpreadElement(element)) {
        const spread = this.value(element.expression);
        if (spread.t === "arr" && rest === null) {
          items.push(...spread.items);
          rest = spread.rest;
        } else if (rest === null) {
          rest = spread;
        } else {
          rest = UNKNOWN;
        }
      } else if (rest === null) {
        items.push(this.value(element));
      }
    }
    return { t: "arr", items, rest };
  }

  private identifierValue(node: ts.Identifier): Value {
    const name = node.text;
    if (name === "__dirname") return { t: "repo", segs: this.bindings.dirSegs };
    if (name === "__filename") return { t: "repo", segs: splitSegments(this.bindings.path) };
    if (name === "undefined") return UNKNOWN;
    if (shadowed(node, name)) return UNKNOWN;
    const param = paramOf(node, name, this.bindings);
    if (param === "nested") return UNKNOWN;
    if (param !== null) return { t: "param", fn: param.fn, i: param.i };
    const local = findLocalConst(node, name);
    if (local !== null)
      return local.initializer === undefined ? UNKNOWN : this.value(local.initializer);
    const imported = importOf(this.bindings, name);
    if (imported !== null) return { t: "import", spec: imported.spec, name: imported.name };
    return UNKNOWN;
  }

  private memberValue(node: ts.PropertyAccessExpression): Value {
    const object = node.expression;
    const name = node.name.text;
    if (isImportMeta(object)) {
      if (name === "dir" || name === "dirname") return { t: "repo", segs: this.bindings.dirSegs };
      if (name === "url" || name === "filename" || name === "path") {
        return { t: "repo", segs: splitSegments(this.bindings.path) };
      }
      return UNKNOWN;
    }
    if (ts.isIdentifier(object)) {
      if (object.text === "process" && (name === "execPath" || name === "argv0")) return EXEC;
      if (object.text === "Bun" && name === "argv0") return EXEC;
      if (object.text === "process" && name === "env") return UNKNOWN;
    }
    return UNKNOWN;
  }

  private elementValue(node: ts.ElementAccessExpression): Value {
    const object = node.expression;
    if (
      ts.isPropertyAccessExpression(object) &&
      ts.isIdentifier(object.expression) &&
      object.expression.text === "process" &&
      object.name.text === "argv" &&
      ts.isNumericLiteral(node.argumentExpression) &&
      node.argumentExpression.text === "0"
    ) {
      return EXEC;
    }
    return UNKNOWN;
  }

  private callValue(node: ts.CallExpression): Value {
    const callee = node.expression;
    // `[...].join(sep)`: the items joined as text.
    if (
      ts.isPropertyAccessExpression(callee) &&
      callee.name.text === "join" &&
      !isPathHelper(this.bindings, callee)
    ) {
      const list = this.value(callee.expression);
      const sepNode = node.arguments[0];
      const sep = sepNode === undefined ? ({ t: "str", v: "," } as Value) : this.value(sepNode);
      if (list.t === "arr" && list.rest === null && sep.t === "str") {
        let acc: Value = { t: "str", v: "" };
        for (const [i, item] of list.items.entries()) {
          if (i > 0) acc = concat(acc, sep);
          acc = concat(acc, item);
        }
        return acc;
      }
      return UNKNOWN;
    }
    // `Buffer.from(text, enc).toString(enc2)`: an encoding of fixed text runs what the text says.
    if (
      ts.isPropertyAccessExpression(callee) &&
      callee.name.text === "toString" &&
      ts.isCallExpression(callee.expression)
    ) {
      const inner = callee.expression;
      const from = inner.expression;
      if (
        ts.isPropertyAccessExpression(from) &&
        from.name.text === "from" &&
        ts.isIdentifier(from.expression) &&
        from.expression.text === "Buffer" &&
        inner.arguments[0] !== undefined
      ) {
        const text = this.value(inner.arguments[0]);
        return text.t === "str" || text.t === "text" || isSymbolic(text) ? text : UNKNOWN;
      }
    }
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
      if (callee.expression.text === "process" && callee.name.text === "cwd")
        return { t: "repo", segs: [] };
      if (callee.expression.text === "Bun" && callee.name.text === "which") {
        const first = node.arguments[0];
        if (
          first !== undefined &&
          ts.isStringLiteralLike(first) &&
          (first.text === "bun" || first.text === "node")
        )
          return EXEC;
        return UNKNOWN;
      }
    }
    const helper = isPathHelper(this.bindings, callee);
    if (helper === null) {
      if (ts.isIdentifier(callee)) {
        const args = node.arguments.map((arg) =>
          ts.isSpreadElement(arg) ? UNKNOWN : this.value(arg),
        );
        if (this.bindings.topFunctions.has(callee.text))
          return { t: "call", spec: null, name: callee.text, args };
        const imported = importOf(this.bindings, callee.text);
        if (imported !== null && imported.name !== "*")
          return { t: "call", spec: imported.spec, name: imported.name, args };
      }
      return UNKNOWN;
    }
    const args = node.arguments.map((arg) => (ts.isSpreadElement(arg) ? UNKNOWN : this.value(arg)));
    switch (helper) {
      case "join":
      case "normalize":
        return joinValues(args, false);
      case "resolve":
        return joinValues(args.length === 0 ? [{ t: "repo", segs: [] }] : args, true);
      case "dirname":
        return args[0] === undefined ? UNKNOWN : dirnameValue(args[0]);
      case "url:fileURLToPath":
      case "url:pathToFileURL":
      case "fs:realpathSync":
        return args[0] ?? UNKNOWN;
      case "os:tmpdir":
      case "os:homedir":
      case "fs:mkdtempSync":
      case "fs:mkdtemp":
        return NONREPO;
      default:
        return UNKNOWN;
    }
  }

  private newValue(node: ts.NewExpression): Value {
    if (ts.isIdentifier(node.expression) && node.expression.text === "URL") {
      const args = node.arguments ?? [];
      const relative = args[0];
      const base = args[1];
      if (relative === undefined) return UNKNOWN;
      const rel = this.value(relative);
      if (base === undefined) return rel.t === "repo" ? rel : UNKNOWN;
      const baseValue = this.value(base);
      if (baseValue.t !== "repo" || rel.t !== "str")
        return baseValue.t === "nonrepo" ? NONREPO : UNKNOWN;
      if (isAbsoluteText(rel.v) || /^[a-z]+:/.test(rel.v)) return UNKNOWN;
      return joinValues([dirnameValue(baseValue), rel], false);
    }
    return UNKNOWN;
  }
}

/** Whether a value names something inside the repository. */
export function isRepo(value: Value): value is RepoPath {
  return value.t === "repo";
}

/** The known leading segments of a repository path, joined with `/`. */
export function knownPrefix(path: RepoPath): string {
  const known: string[] = [];
  for (const seg of path.segs) {
    if (
      seg === null ||
      seg.includes("*") ||
      seg.includes("?") ||
      seg.includes("{") ||
      seg.includes("[")
    )
      break;
    known.push(seg);
  }
  return known.join("/");
}

/** Whether every segment of a repository path is known and free of glob characters. */
export function isExactPath(path: RepoPath): boolean {
  return (
    knownPrefix(path)
      .split("/")
      .filter((s) => s !== "").length === path.segs.length && path.segs.length > 0
  );
}

/** A relative string as a path from the working directory, which is the repository root under test. */
export function asRepoPath(value: Value): Value {
  if (value.t === "str") {
    if (value.v === "" || isAbsoluteText(value.v) || /^[a-z]+:/i.test(value.v)) return NONREPO;
    return normalize(splitSegments(value.v));
  }
  return value;
}
