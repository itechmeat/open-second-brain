/**
 * Whether the moment a file runs at can matter to another file, read from
 * its top-level code. Two files may change places when neither writes
 * what the other reads or writes.
 *
 * What a file can share with another one lies in three places, and they
 * are kept apart: the state of the tree (the variables, tables and
 * registries of its files), the state of the host (the global object, the
 * process, the disk, a package, a module of the runtime), and the platform
 * (its name in `process.platform` and the `constants` of a module of the
 * runtime). A package does not import the tree and does not change the
 * platform, so it touches the second of them only.
 *
 * Every piece of code writes all places unless its syntax proves less.
 * These classes are proved, by name:
 *
 * - declarations, literals, operators, and reads of names. A read of
 *   another file's name reads the tree, a read of a global reads the host.
 * - the functions of {@link PURE_GLOBALS}, {@link HOST_MODULES} and
 *   {@link METHODS}: each returns a value that depends on its arguments and
 *   its receiver only, and changes nothing that existed before the call.
 * - a change of an object the same code has just made
 *   ({@link CHANGES_FIRST}, {@link CHANGING_METHODS}, an assignment to its
 *   property, a match with a pattern): nobody else holds it yet. What a
 *   plain function returns is no such object, because it can be one the
 *   function keeps.
 * - `Object.freeze` of an object somebody else holds: no reader sees a
 *   difference, only code that writes the object, so it counts as a read.
 *   Code that asks whether an object is frozen is not proved.
 * - the text of a function of the file itself (`toString`).
 * - a call of a function or a constructor of the tree does what its body
 *   does; the body is read by the same rules, and a name it reads outside
 *   itself reads the tree.
 *
 * The proof rests on four facts. Accessors, iterators and conversions of
 * the tree change no shared state. No object of the tree names a function
 * of its own as one of {@link METHODS}, except {@link SHARED_METHODS}.
 * A value has the type its declaration states, as the type check holds
 * it. No package replaces a function of the language itself or changes the
 * platform.
 */

import ts from "typescript-api";

export const READS_TREE = 1;
export const READS_HOST = 2;
export const WRITES_TREE = 4;
export const WRITES_HOST = 8;
export const READS_PLATFORM = 16;
export const WRITES_PLATFORM = 32;
export const READS = READS_TREE | READS_HOST | READS_PLATFORM;
export const WRITES = WRITES_TREE | WRITES_HOST | WRITES_PLATFORM;
/** Code of which nothing is proved. */
export const UNPROVED = READS | WRITES;

/** The places files share state in; each has its own order. */
export const SHARED_PLACES: ReadonlyArray<{ readonly reads: number; readonly writes: number }> = [
  { reads: READS_TREE, writes: WRITES_TREE },
  { reads: READS_HOST, writes: WRITES_HOST },
  { reads: READS_PLATFORM, writes: WRITES_PLATFORM },
];

const NULL_KIND = ts.SyntaxKind.NullKeyword;
/** How much of the first code that writes is shown. */
const CAUSE_LENGTH = 60;

/** A use of a name of the tree whose effect stands in the file that declares it. */
export interface Use {
  /** A call, a construction, or a method called on the value. */
  readonly kind: "call" | "new" | "method";
  /** The specifier the name is taken from, or an empty text for the file itself. */
  readonly from: string;
  readonly name: string;
  readonly method: string;
  readonly text: string;
}

/** What a piece of code does, without what the used names of the tree do. */
export interface Effect {
  readonly bits: number;
  /** The first code of which nothing is proved, or `null`. */
  readonly cause: string | null;
  readonly uses: ReadonlyArray<Use>;
}

/** Global constants: no file can assign them. */
const CONSTANT_GLOBALS: ReadonlySet<string> = new Set(["undefined", "NaN", "Infinity"]);

/** Global functions and constructors that read their arguments and make a new value. */
const PURE_GLOBALS: ReadonlySet<string> = new Set([
  "Array",
  "Array.from",
  "Array.isArray",
  "Array.of",
  "BigInt",
  "Boolean",
  "Buffer.from",
  "Date.UTC",
  "Error",
  "Intl.Collator",
  "Intl.Segmenter",
  "JSON.stringify",
  "Map",
  "Number",
  "Object.create",
  "Object.entries",
  "Object.fromEntries",
  "Object.hasOwn",
  "Object.keys",
  "Object.values",
  "RangeError",
  "RegExp",
  "Set",
  "String",
  "String.fromCharCode",
  "String.fromCodePoint",
  "String.raw",
  "Symbol",
  "Symbol.for",
  "TextDecoder",
  "TextEncoder",
  "TypeError",
  "URL",
  "Uint8Array",
  "WeakMap",
  "WeakSet",
]);

/** Globals whose own properties are constants and whose functions compute from their arguments. */
const PURE_ROOTS: ReadonlySet<string> = new Set(["Math", "Number", "Symbol"]);
const NOT_PURE: ReadonlySet<string> = new Set(["Math.random"]);

/** Functions that change their first argument and nothing else. */
const FREEZES = "Object.freeze";
const CHANGES_FIRST: ReadonlySet<string> = new Set([FREEZES, "Object.assign"]);

/** Functions of the runtime's own modules that change nothing, and what they read. */
const HOST_MODULES: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  "node:async_hooks": { AsyncLocalStorage: 0 },
  "node:crypto": { createHash: 0 },
  "node:os": { homedir: READS_HOST, tmpdir: READS_HOST },
  "node:path": {
    basename: 0,
    dirname: 0,
    extname: 0,
    join: 0,
    normalize: 0,
    // Reads the working folder of the process.
    resolve: READS_HOST,
  },
  "node:url": { fileURLToPath: 0, pathToFileURL: 0 },
};
/** Modules of the runtime that name facts of the platform in their `constants`. */
const PLATFORM_MODULES: ReadonlySet<string> = new Set(["node:fs", "node:os"]);
/** Names of `node:path` that hold its functions again. */
const PATH_VARIANTS: ReadonlySet<string> = new Set(["posix", "win32"]);

/** What the syntax says a value is; `value` is a list or a text. */
type Shape =
  | "list"
  | "text"
  | "value"
  | "set"
  | "map"
  | "pattern"
  /** A pattern that keeps no place between two calls. */
  | "matcher"
  | "hash"
  | "date"
  | "other";

/** Methods that leave their receiver as it is, with the shape they return; `same` is the receiver's. */
export const METHODS: Readonly<Record<string, Shape | "same">> = {
  at: "other",
  concat: "same",
  endsWith: "other",
  every: "other",
  filter: "same",
  find: "other",
  flat: "list",
  flatMap: "list",
  forEach: "other",
  includes: "other",
  indexOf: "other",
  join: "text",
  lastIndexOf: "other",
  localeCompare: "other",
  map: "list",
  normalize: "text",
  padEnd: "text",
  padStart: "text",
  repeat: "text",
  replace: "text",
  replaceAll: "text",
  slice: "same",
  some: "other",
  split: "list",
  startsWith: "other",
  toFixed: "text",
  toLowerCase: "text",
  toReversed: "list",
  toSorted: "list",
  toUpperCase: "text",
  trim: "text",
};
/** Methods above whose names objects of the tree give to functions of their own. */
export const SHARED_METHODS: ReadonlySet<string> = new Set(["at", "filter", "find", "join", "map"]);
/** Of those, the ones that make a new list. */
const COPYING_METHODS: ReadonlySet<string> = new Set(["filter", "map"]);
const TABLE_METHODS: Readonly<Record<string, Shape>> = {
  entries: "other",
  get: "other",
  has: "other",
  keys: "other",
  values: "other",
};
/** A hash and a date that the same expression makes. */
const HASH_METHODS: Readonly<Record<string, Shape>> = { digest: "text", update: "hash" };
const MATCHER_METHODS: Readonly<Record<string, Shape>> = { exec: "other", test: "other" };
const DATE_METHODS: Readonly<Record<string, Shape>> = { getTime: "other", toISOString: "text" };

/** Methods that change their receiver and nothing else. */
const CHANGING_METHODS: ReadonlySet<string> = new Set([
  "add",
  "delete",
  "pop",
  "push",
  "reverse",
  "set",
  "shift",
  "sort",
  "unshift",
]);

/** The functions above that call a function they are given, with the place of that argument. */
const CALLING: ReadonlyMap<string, number> = new Map([
  ["Array.from", 1],
  ["JSON.stringify", 1],
  ["every", 0],
  ["filter", 0],
  ["find", 0],
  ["flatMap", 0],
  ["forEach", 0],
  ["map", 0],
  ["replace", 1],
  ["replaceAll", 1],
  ["some", 0],
  ["sort", 0],
  ["toSorted", 0],
]);

const SHAPE_OF_CALL: Readonly<Record<string, Shape>> = {
  Array: "list",
  "Array.from": "list",
  "Array.of": "list",
  Date: "date",
  "JSON.stringify": "text",
  Map: "map",
  "Object.entries": "list",
  "Object.keys": "list",
  "Object.values": "list",
  RegExp: "pattern",
  Set: "set",
  String: "text",
  "String.fromCharCode": "text",
  "String.fromCodePoint": "text",
  "String.raw": "text",
};

const SHAPE_OF_TYPE: Readonly<Record<string, Shape>> = {
  Array: "list",
  Map: "map",
  ReadonlyArray: "list",
  ReadonlyMap: "map",
  ReadonlySet: "set",
  RegExp: "pattern",
  Set: "set",
};

function methodShape(shape: Shape, method: string): Shape | null {
  const own = (table: Readonly<Record<string, Shape | "same">>): Shape | null => {
    if (!Object.hasOwn(table, method)) return null;
    const result = table[method]!;
    return result === "same" ? shape : result;
  };
  if (shape === "list" || shape === "text" || shape === "value") return own(METHODS);
  if (shape === "set" || shape === "map") return own(TABLE_METHODS);
  if (shape === "matcher") return own(MATCHER_METHODS);
  if (shape === "hash") return own(HASH_METHODS);
  return shape === "date" ? own(DATE_METHODS) : null;
}

/** The shape a type states; `aliases` are the types the same file declares. */
function shapeOfType(
  type: ts.TypeNode | undefined,
  aliases: ReadonlyMap<string, ts.TypeNode>,
): Shape {
  if (type === undefined) return "other";
  if (type.kind === ts.SyntaxKind.StringKeyword) return "text";
  if (ts.isArrayTypeNode(type) || ts.isTupleTypeNode(type)) return "list";
  if (ts.isTypeOperatorNode(type)) return shapeOfType(type.type, aliases);
  if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
    const { text } = type.typeName;
    const alias = aliases.get(text);
    if (alias !== undefined) return shapeOfType(alias, new Map());
    return Object.hasOwn(SHAPE_OF_TYPE, text) ? SHAPE_OF_TYPE[text]! : "other";
  }
  return "other";
}

type FunctionNode = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;

function isFunctionValue(node: ts.Node): node is ts.FunctionExpression | ts.ArrowFunction {
  return ts.isArrowFunction(node) || ts.isFunctionExpression(node);
}

/** A name bound inside a function or a block. */
interface Local {
  readonly shape: Shape;
  /** Whether it always holds an object this very code made. */
  readonly fresh: boolean;
  readonly body?: FunctionNode;
}

const PLAIN_LOCAL: Local = { shape: "other", fresh: false };

/** Where a piece of code stands. */
interface Place {
  readonly locals: ReadonlyMap<string, Local>;
  /** Whether it runs as the file loads: nobody else has seen the names of the file yet. */
  readonly loading: boolean;
  /** Whether `this` is the object a constructor makes. */
  readonly makes: boolean;
}

const TOP: Place = { locals: new Map(), loading: true, makes: false };

function withoutWrapper(node: ts.Expression): ts.Expression {
  let inner = node;
  while (
    ts.isParenthesizedExpression(inner) ||
    ts.isAsExpression(inner) ||
    ts.isSatisfiesExpression(inner) ||
    ts.isNonNullExpression(inner) ||
    ts.isTypeAssertionExpression(inner) ||
    ts.isExpressionWithTypeArguments(inner)
  ) {
    inner = inner.expression;
  }
  return inner;
}

/** The dotted name of a plain name or of properties on one, or `null`. */
function dottedName(node: ts.Expression): string | null {
  const inner = withoutWrapper(node);
  if (ts.isIdentifier(inner)) return inner.text;
  if (!ts.isPropertyAccessExpression(inner) || inner.questionDotToken !== undefined) return null;
  const left = dottedName(inner.expression);
  return left === null ? null : `${left}.${inner.name.text}`;
}

function rootName(name: string): string {
  return name.split(".", 1)[0]!;
}

function isTree(specifier: string): boolean {
  return specifier.startsWith(".");
}

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind): boolean =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === kind);

const isDecorated = (node: ts.Node): boolean =>
  ts.canHaveDecorators(node) && (ts.getDecorators(node) ?? []).length > 0;

/** Reads the effects of the code of one file. */
export class EffectReader {
  /** The names the top level of the file binds. */
  private readonly own = new Set<string>();
  /** The constants of the top level with their declarations. */
  private readonly constants = new Map<string, ts.VariableDeclaration>();
  private readonly aliases = new Map<string, ts.TypeNode>();
  private readonly functions = new Map<string, FunctionNode>();
  private readonly classes = new Map<string, ts.ClassLikeDeclaration>();
  private readonly imported = new Map<string, { from: string; name: string }>();
  private bits = 0;
  private cause: string | null = null;
  private uses: Use[] = [];
  /** The local functions whose bodies are being read. */
  private readonly entered = new Set<ts.Node>();
  /** Whether the top level waits; set by {@link topLevel}. */
  waits = false;

  constructor(private readonly source: ts.SourceFile) {
    for (const statement of source.statements) {
      if (ts.isImportDeclaration(statement)) this.addImports(statement);
      else if (ts.isTypeAliasDeclaration(statement)) {
        this.aliases.set(statement.name.text, statement.type);
      } else if (ts.isVariableStatement(statement)) {
        const constant = (statement.declarationList.flags & ts.NodeFlags.Const) !== 0;
        for (const declaration of statement.declarationList.declarations) {
          this.bind(declaration.name, (name) => this.own.add(name));
          if (constant && ts.isIdentifier(declaration.name)) {
            this.constants.set(declaration.name.text, declaration);
            const value = declaration.initializer && withoutWrapper(declaration.initializer);
            if (value !== undefined && isFunctionValue(value)) {
              this.functions.set(declaration.name.text, value);
            }
          }
        }
      } else if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
        this.own.add(statement.name.text);
        if (statement.body !== undefined) this.functions.set(statement.name.text, statement);
      } else if (ts.isClassDeclaration(statement) && statement.name !== undefined) {
        this.own.add(statement.name.text);
        this.classes.set(statement.name.text, statement);
      } else if (ts.isEnumDeclaration(statement)) this.own.add(statement.name.text);
    }
  }

  private addImports(statement: ts.ImportDeclaration): void {
    const clause = statement.importClause;
    if (clause === undefined || !ts.isStringLiteral(statement.moduleSpecifier)) return;
    const from = statement.moduleSpecifier.text;
    if (clause.name !== undefined) this.imported.set(clause.name.text, { from, name: "default" });
    const bindings = clause.namedBindings;
    if (bindings === undefined) return;
    if (ts.isNamespaceImport(bindings)) {
      this.imported.set(bindings.name.text, { from, name: "*" });
      return;
    }
    for (const element of bindings.elements) {
      const name = (element.propertyName ?? element.name).text;
      this.imported.set(element.name.text, { from, name });
    }
  }

  private bind(name: ts.BindingName, add: (name: string) => void): void {
    if (ts.isIdentifier(name)) add(name.text);
    else {
      for (const element of name.elements) {
        if (ts.isBindingElement(element)) this.bind(element.name, add);
      }
    }
  }

  private collect(read: () => void): Effect {
    this.bits = 0;
    this.cause = null;
    this.uses = [];
    read();
    return { bits: this.bits, cause: this.cause, uses: this.uses };
  }

  /** What the file does as it loads. */
  topLevel(): Effect {
    return this.collect(() => {
      for (const statement of this.source.statements) this.read(statement, TOP);
    });
  }

  /** What a use of an own name of the file does, or `null` when the file does not say. */
  used(kind: Use["kind"], name: string, method: string): Effect | null {
    if (kind === "call") {
      const body = this.functions.get(name);
      return body === undefined ? null : this.collect(() => this.readBody(body, [], false));
    }
    if (kind === "new") {
      const declared = this.classes.get(name);
      return declared === undefined ? null : this.collect(() => this.readMaking(declared));
    }
    const shape = this.shapeOfConstant(name, new Set());
    return methodShape(shape, method) === null ? null : { bits: 0, cause: null, uses: [] };
  }

  // Collecting.

  private unproved(node: ts.Node): void {
    this.bits |= UNPROVED;
    this.cause ??= this.shown(node);
  }

  private shown(node: ts.Node): string {
    return node.getText(this.source).replaceAll(/\s+/g, " ").slice(0, CAUSE_LENGTH);
  }

  private use(kind: Use["kind"], from: string, name: string, node: ts.Node, method = ""): void {
    this.uses.push({ kind, from, name, method, text: this.shown(node) });
  }

  private children(node: ts.Node, place: Place): void {
    ts.forEachChild(node, (child) => this.read(child, place));
  }

  /** Reads the evaluation of `node`. */
  private read(node: ts.Node, place: Place): void {
    if (ts.isExpressionWithTypeArguments(node)) return this.read(node.expression, place);
    if (
      ts.isTypeNode(node) ||
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      ts.isFunctionDeclaration(node) ||
      isFunctionValue(node) ||
      ts.isMetaProperty(node)
    ) {
      return;
    }
    if (hasModifier(node, ts.SyntaxKind.DeclareKeyword)) return;
    if (ts.isModuleDeclaration(node)) return this.unproved(node);
    if (ts.isEnumDeclaration(node)) {
      for (const { initializer } of node.members) if (initializer) this.read(initializer, place);
      return;
    }
    if (ts.isClassLike(node)) return this.readClass(node, place);
    if (ts.isIdentifier(node)) return this.readName(node, place);
    if (ts.isBlock(node)) return this.children(node, this.within(node, place));
    if (ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      if (ts.isForOfStatement(node) && node.awaitModifier !== undefined) this.wait(node, place);
      return this.children(node, this.within(node, place));
    }
    if (ts.isVariableDeclaration(node)) {
      if (!ts.isIdentifier(node.name)) this.children(node.name, place);
      if (node.initializer !== undefined) this.read(node.initializer, place);
      return;
    }
    if (ts.isBindingElement(node)) {
      if (node.propertyName !== undefined && ts.isComputedPropertyName(node.propertyName)) {
        this.read(node.propertyName.expression, place);
      }
      if (!ts.isIdentifier(node.name)) this.children(node.name, place);
      if (node.initializer !== undefined) this.read(node.initializer, place);
      return;
    }
    if (ts.isObjectLiteralExpression(node)) {
      for (const property of node.properties) this.readProperty(property, place);
      return;
    }
    if (ts.isPropertyAccessExpression(node)) {
      const name = dottedName(node);
      if (name !== null && this.isGlobal(name, place)) {
        if (PURE_ROOTS.has(rootName(name))) return;
        if (name === "process.platform") {
          this.bits |= READS_PLATFORM;
          return;
        }
      }
      return this.read(node.expression, place);
    }
    if (ts.isAwaitExpression(node)) return this.wait(node, place);
    // The load ends at a throw, so nothing can run in another order after it.
    if (ts.isThrowStatement(node)) return;
    if (ts.isTryStatement(node) || ts.isDeleteExpression(node) || ts.isYieldExpression(node)) {
      return this.unproved(node);
    }
    if (node.kind === ts.SyntaxKind.ThisKeyword) {
      if (!place.makes) this.unproved(node.parent);
      return;
    }
    if (ts.isPostfixUnaryExpression(node) || ts.isPrefixUnaryExpression(node)) {
      const steps =
        node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken;
      return steps ? this.assign(node.operand, node, place) : this.read(node.operand, place);
    }
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      const assigns =
        operator >= ts.SyntaxKind.FirstAssignment && operator <= ts.SyntaxKind.LastAssignment;
      if (assigns) this.assign(node.left, node, place);
      else this.read(node.left, place);
      return this.read(node.right, place);
    }
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) return this.readCall(node, place);
    if (ts.isTaggedTemplateExpression(node)) {
      const raw = dottedName(node.tag) === "String.raw" && this.isGlobal("String", place);
      return raw ? this.read(node.template, place) : this.unproved(node);
    }
    this.children(node, place);
  }

  private wait(node: ts.Node, place: Place): void {
    if (place.loading) this.waits = true;
    this.unproved(node);
  }

  private readName(node: ts.Identifier, place: Place): void {
    const name = node.text;
    if (place.locals.has(name) || CONSTANT_GLOBALS.has(name)) return;
    if (this.own.has(name)) {
      if (!place.loading && !this.functions.has(name) && !this.classes.has(name)) {
        this.bits |= READS_TREE;
      }
      return;
    }
    const source = this.imported.get(name);
    if (source !== undefined) {
      const isPlatform = PLATFORM_MODULES.has(source.from) && source.name === "constants";
      if (isPlatform) this.bits |= READS_PLATFORM;
      else this.bits |= isTree(source.from) ? READS_TREE : READS_HOST;
    } else if (!PURE_GLOBALS.has(name)) this.bits |= READS_HOST;
  }

  /** The place inside a block or a loop: the names it declares are its own. */
  private within(node: ts.Node, place: Place): Place {
    const locals = new Map(place.locals);
    const declare = (list: ts.VariableDeclarationList): void => {
      const constant = (list.flags & ts.NodeFlags.Const) !== 0;
      for (const declaration of list.declarations) {
        this.bind(declaration.name, (name) => locals.set(name, PLAIN_LOCAL));
        const { name, initializer, type } = declaration;
        if (!constant || !ts.isIdentifier(name)) continue;
        const inside = { ...place, locals };
        const value = initializer === undefined ? undefined : withoutWrapper(initializer);
        const shape = value === undefined ? "other" : this.shapeOf(value, inside);
        const typed = shape === "other" ? shapeOfType(type, this.aliases) : shape;
        const fresh = value !== undefined && this.isFresh(value, inside);
        const body = value !== undefined && isFunctionValue(value) ? { body: value } : {};
        locals.set(name.text, { shape: typed, fresh, ...body });
      }
    };
    if (ts.isBlock(node)) {
      for (const statement of node.statements) {
        if (ts.isVariableStatement(statement)) declare(statement.declarationList);
        else if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
          locals.set(statement.name.text, { ...PLAIN_LOCAL, body: statement });
        } else if (ts.isClassDeclaration(statement) && statement.name !== undefined) {
          locals.set(statement.name.text, PLAIN_LOCAL);
        }
      }
    }
    if (ts.isForOfStatement(node) || ts.isForInStatement(node) || ts.isForStatement(node)) {
      const first = node.initializer;
      if (first !== undefined && ts.isVariableDeclarationList(first)) declare(first);
    }
    return { ...place, locals };
  }

  /** Reads an assignment to `target`: only what this very code made is out of sight of others. */
  private assign(target: ts.Expression, whole: ts.Node, place: Place): void {
    const inner = withoutWrapper(target);
    if (ts.isIdentifier(inner)) {
      if (place.locals.has(inner.text) || (place.loading && this.own.has(inner.text))) return;
      if (this.own.has(inner.text)) {
        this.bits |= WRITES_TREE;
        this.cause ??= this.shown(whole);
        return;
      }
    } else if (ts.isPropertyAccessExpression(inner) || ts.isElementAccessExpression(inner)) {
      const holder = withoutWrapper(inner.expression);
      const making = holder.kind === ts.SyntaxKind.ThisKeyword && place.makes;
      if (making || this.isFresh(holder, place)) {
        this.read(holder, place);
        if (ts.isElementAccessExpression(inner)) this.read(inner.argumentExpression, place);
        return;
      }
    }
    this.unproved(whole);
  }

  private readProperty(property: ts.ObjectLiteralElementLike, place: Place): void {
    if (property.name !== undefined && ts.isComputedPropertyName(property.name)) {
      this.read(property.name.expression, place);
    }
    if (ts.isPropertyAssignment(property)) this.read(property.initializer, place);
    else if (ts.isShorthandPropertyAssignment(property)) this.read(property.name, place);
    else if (ts.isSpreadAssignment(property)) this.read(property.expression, place);
  }

  /** Reads the declaration of a class: its bases, computed names and static parts. */
  private readClass(node: ts.ClassLikeDeclaration, place: Place): void {
    if (isDecorated(node)) return this.unproved(node);
    for (const clause of node.heritageClauses ?? []) {
      if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
      for (const type of clause.types) this.read(type.expression, place);
    }
    for (const member of node.members) {
      const parameters = ts.isFunctionLike(member) ? [...member.parameters] : [];
      if (
        ts.isClassStaticBlockDeclaration(member) ||
        isDecorated(member) ||
        parameters.some(isDecorated)
      ) {
        this.unproved(member);
        continue;
      }
      if (member.name !== undefined && ts.isComputedPropertyName(member.name)) {
        this.read(member.name.expression, place);
      }
      if (
        ts.isPropertyDeclaration(member) &&
        hasModifier(member, ts.SyntaxKind.StaticKeyword) &&
        member.initializer !== undefined
      ) {
        this.read(member.initializer, place);
      }
    }
  }

  /** Reads what making an object of a class of the file does. */
  private readMaking(node: ts.ClassLikeDeclaration): void {
    const place: Place = { locals: new Map(), loading: false, makes: true };
    for (const clause of node.heritageClauses ?? []) {
      if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
      for (const type of clause.types) this.readConstruction(type.expression, type, place);
    }
    for (const member of node.members) {
      if (ts.isConstructorDeclaration(member)) {
        if (member.body === undefined) continue;
        const inside = this.withParameters(member.parameters, [], place);
        this.read(member.body, inside);
      } else if (
        ts.isPropertyDeclaration(member) &&
        !hasModifier(member, ts.SyntaxKind.StaticKeyword) &&
        member.initializer !== undefined
      ) {
        this.read(member.initializer, place);
      }
    }
  }

  private withParameters(
    parameters: ReadonlyArray<ts.ParameterDeclaration>,
    given: ReadonlyArray<Shape>,
    place: Place,
  ): Place {
    const locals = new Map(place.locals);
    for (const [index, parameter] of parameters.entries()) {
      this.bind(parameter.name, (name) => locals.set(name, PLAIN_LOCAL));
      if (!ts.isIdentifier(parameter.name)) continue;
      const typed = shapeOfType(parameter.type, this.aliases);
      const shape = typed === "other" ? (given[index] ?? "other") : typed;
      locals.set(parameter.name.text, { shape, fresh: false });
    }
    const inside = { ...place, locals };
    for (const { name, initializer } of parameters) {
      // The defaults and the computed names inside `{ a = go() }` run with every call as well.
      if (!ts.isIdentifier(name)) this.children(name, inside);
      if (initializer !== undefined) this.read(initializer, inside);
    }
    return inside;
  }

  /** Reads a call of a function whose code stands in this file. */
  private readBody(
    node: FunctionNode,
    given: ReadonlyArray<Shape>,
    loading: boolean,
    locals: ReadonlyMap<string, Local> = new Map(),
  ): void {
    if (this.entered.has(node) || node.body === undefined) return;
    if (node.asteriskToken !== undefined || hasModifier(node, ts.SyntaxKind.AsyncKeyword)) {
      return this.unproved(node);
    }
    this.entered.add(node);
    const place = { locals, loading, makes: false };
    this.read(node.body, this.withParameters(node.parameters, given, place));
    this.entered.delete(node);
  }

  /** Whether a dotted name starts at a global: nothing in the file binds its first part. */
  private isGlobal(name: string, place: Place): boolean {
    const root = rootName(name);
    return !place.locals.has(root) && !this.own.has(root) && !this.imported.has(root);
  }

  /** What a function named in the tables above reads, or `null` for another one. */
  private knownFunction(name: string, place: Place): number | null {
    const root = rootName(name);
    if (this.isGlobal(name, place)) {
      if (NOT_PURE.has(name)) return READS_HOST;
      return PURE_GLOBALS.has(name) || PURE_ROOTS.has(root) ? 0 : null;
    }
    const source = place.locals.has(root) ? undefined : this.imported.get(root);
    const known = source === undefined ? undefined : HOST_MODULES[source.from];
    if (known === undefined) return null;
    const isWhole = source!.name === "*" || source!.name === "default";
    const parts = [...(isWhole ? [] : [source!.name]), ...name.split(".").slice(1)];
    if (source!.from === "node:path" && PATH_VARIANTS.has(parts[0]!)) parts.shift();
    return parts.length === 1 && Object.hasOwn(known, parts[0]!) ? known[parts[0]!]! : null;
  }

  private readCall(node: ts.CallExpression | ts.NewExpression, place: Place): void {
    const args: ReadonlyArray<ts.Expression> = node.arguments ?? [];
    const callee = withoutWrapper(node.expression);
    const name = dottedName(callee);
    const known = name === null ? null : this.knownFunction(name, place);
    if (known !== null) {
      this.bits |= known;
      return this.readArguments(args, place, name!);
    }
    if (name === "Date" && this.isGlobal(name, place)) {
      if (args.length === 0) this.bits |= READS_HOST;
      return this.readArguments(args, place);
    }
    if (name !== null && CHANGES_FIRST.has(name) && this.isGlobal(name, place)) {
      const [first] = args;
      if (first === undefined) return this.unproved(node);
      if (!this.isFresh(first, place) && this.shapeOf(first, place) !== "text") {
        if (name !== FREEZES) this.unproved(node);
        this.bits |= READS_TREE;
      }
      return this.readArguments(args, place);
    }
    if (ts.isNewExpression(node)) {
      this.readConstruction(callee, node, place);
      return this.readArguments(args, place);
    }
    if (isFunctionValue(callee)) {
      this.readBody(callee, [], place.loading, place.locals);
      return this.readArguments(args, place);
    }
    if (callee.kind === ts.SyntaxKind.SuperKeyword && place.makes) {
      return this.readArguments(args, place);
    }
    if (ts.isIdentifier(callee)) return this.readNamedCall(callee, node, args, place);
    if (ts.isPropertyAccessExpression(callee)) return this.readMethod(callee, node, args, place);
    this.unproved(node);
  }

  private readConstruction(callee: ts.Expression, whole: ts.Node, place: Place): void {
    const name = dottedName(callee);
    if (name === null || place.locals.has(rootName(name))) return this.unproved(whole);
    if (this.classes.has(name)) return this.use("new", "", name, whole);
    if (this.knownFunction(name, place) !== null) return;
    const source = this.imported.get(name);
    if (source === undefined || !isTree(source.from)) return this.unproved(whole);
    this.use("new", source.from, source.name, whole);
  }

  private readNamedCall(
    callee: ts.Identifier,
    node: ts.Node,
    args: ReadonlyArray<ts.Expression>,
    place: Place,
  ): void {
    const name = callee.text;
    const local = place.locals.get(name);
    const source = this.imported.get(name);
    if (local !== undefined) {
      if (local.body === undefined) return this.unproved(node);
      this.readBody(local.body, [], place.loading, place.locals);
    } else if (this.functions.has(name)) {
      if (place.loading) this.readBody(this.functions.get(name)!, [], true);
      else this.use("call", "", name, node);
    } else if (source !== undefined && isTree(source.from)) {
      this.use("call", source.from, source.name, node);
    } else return this.unproved(node);
    this.readArguments(args, place);
  }

  private readMethod(
    callee: ts.PropertyAccessExpression,
    node: ts.Node,
    args: ReadonlyArray<ts.Expression>,
    place: Place,
  ): void {
    const receiver = withoutWrapper(callee.expression);
    const method = callee.name.text;
    const given = this.elementShape(receiver, place);
    if (method === "bind" && dottedName(receiver) !== null) {
      this.read(receiver, place);
      return this.readArguments(args, place);
    }
    const shape = this.shapeOf(receiver, place);
    if (this.resultShape(receiver, shape, method, place) !== null) {
      this.read(receiver, place);
      return this.readArguments(args, place, method, given);
    }
    const matches = shape === "pattern" && Object.hasOwn(MATCHER_METHODS, method);
    if ((CHANGING_METHODS.has(method) || matches) && this.isFresh(receiver, place)) {
      this.read(receiver, place);
      return this.readArguments(args, place, method, given);
    }
    if (method === "toString" && ts.isIdentifier(receiver) && this.isOwnFunction(receiver, place)) {
      return this.readArguments(args, place);
    }
    const source = ts.isIdentifier(receiver) ? this.importOf(receiver, place) : undefined;
    if (source !== undefined && isTree(source.from)) {
      this.bits |= READS_TREE;
      if (source.name === "*") {
        this.use("call", source.from, method, node);
        return this.readArguments(args, place);
      }
      if (SHARED_METHODS.has(method) || Object.hasOwn(TABLE_METHODS, method)) {
        this.use("method", source.from, source.name, node, method);
        return this.readArguments(args, place, method, given);
      }
    }
    this.unproved(node);
  }

  private isOwnFunction(node: ts.Identifier, place: Place): boolean {
    return !place.locals.has(node.text) && this.functions.has(node.text);
  }

  private importOf(node: ts.Identifier, place: Place): { from: string; name: string } | undefined {
    return place.locals.has(node.text) ? undefined : this.imported.get(node.text);
  }

  /**
   * Reads the arguments of a call to `callee`. A function that one of the
   * functions above calls is read as called, with `given` as the shape of
   * its first parameter.
   */
  private readArguments(
    args: ReadonlyArray<ts.Expression>,
    place: Place,
    callee = "",
    given: Shape = "other",
  ): void {
    const called = CALLING.get(callee);
    for (const [index, argument] of args.entries()) {
      const inner = withoutWrapper(argument);
      if (index !== called || ts.isStringLiteralLike(inner) || inner.kind === NULL_KIND) {
        this.read(argument, place);
      } else if (isFunctionValue(inner)) {
        this.readBody(inner, [given], place.loading, place.locals);
      } else if (ts.isIdentifier(inner)) {
        const isKnown = this.isGlobal(inner.text, place) && PURE_GLOBALS.has(inner.text);
        if (isKnown || CONSTANT_GLOBALS.has(inner.text)) continue;
        // A value of a known shape is no function, so nothing is called.
        if (this.shapeOf(inner, place) !== "other") this.read(inner, place);
        else this.readNamedCall(inner, argument, [], place);
      } else if (this.shapeOf(inner, place) !== "other") this.read(argument, place);
      else this.unproved(argument);
    }
  }

  // What the syntax says of a value.

  /** Whether an expression makes a new object, or names one this very code made. */
  private isFresh(node: ts.Expression, place: Place): boolean {
    const inner = withoutWrapper(node);
    if (
      ts.isObjectLiteralExpression(inner) ||
      ts.isArrayLiteralExpression(inner) ||
      isFunctionValue(inner) ||
      ts.isStringLiteralLike(inner) ||
      ts.isNumericLiteral(inner)
    ) {
      return true;
    }
    if (ts.isConditionalExpression(inner)) {
      return this.isFresh(inner.whenTrue, place) && this.isFresh(inner.whenFalse, place);
    }
    if (ts.isIdentifier(inner)) {
      const local = place.locals.get(inner.text);
      if (local !== undefined) return local.fresh;
      if (!place.loading) return false;
      if (this.functions.has(inner.text)) return true;
      const value = this.constants.get(inner.text)?.initializer;
      return value !== undefined && !ts.isIdentifier(value) && this.isFresh(value, TOP);
    }
    if (ts.isNewExpression(inner)) {
      const name = dottedName(inner.expression);
      return name !== null && this.knownFunction(name, place) !== null;
    }
    if (!ts.isCallExpression(inner)) return false;
    const name = dottedName(inner.expression);
    if (name !== null && CHANGES_FIRST.has(name) && this.isGlobal(name, place)) {
      const [first] = inner.arguments;
      return first !== undefined && this.isFresh(first, place);
    }
    if (name !== null && this.knownFunction(name, place) !== null) {
      return PURE_GLOBALS.has(name) && name !== "Symbol.for";
    }
    const callee = withoutWrapper(inner.expression);
    // What a plain function returns may be an object the function keeps.
    if (ts.isIdentifier(callee)) return false;
    if (ts.isPropertyAccessExpression(callee) && COPYING_METHODS.has(callee.name.text)) {
      const receiver = withoutWrapper(callee.expression);
      const source = ts.isIdentifier(receiver) ? this.importOf(receiver, place) : undefined;
      // `readMethod` leaves the call unproved unless its file declares a list.
      if (source !== undefined && isTree(source.from) && source.name !== "*") return true;
    }
    return ["list", "text", "value"].includes(this.shapeOf(inner, place));
  }

  private shapeOfConstant(name: string, seen: ReadonlySet<string>): Shape {
    const declaration = this.constants.get(name);
    if (declaration === undefined || seen.has(name)) return "other";
    const value = declaration.initializer;
    const shape =
      value === undefined ? "other" : this.shapeOf(value, TOP, new Set([...seen, name]));
    return shape === "other" ? shapeOfType(declaration.type, this.aliases) : shape;
  }

  private shapeOf(node: ts.Expression, place: Place, seen: ReadonlySet<string> = new Set()): Shape {
    if (ts.isAsExpression(node)) {
      const typed = shapeOfType(node.type, this.aliases);
      if (typed !== "other") return typed;
    }
    const inner = withoutWrapper(node);
    if (ts.isArrayLiteralExpression(inner)) return "list";
    if (ts.isStringLiteralLike(inner) || ts.isTemplateExpression(inner)) return "text";
    if (ts.isRegularExpressionLiteral(inner)) {
      return /[gy][a-z]*$/.test(inner.text) ? "pattern" : "matcher";
    }
    if (ts.isConditionalExpression(inner)) {
      const [yes, no] = [inner.whenTrue, inner.whenFalse].map((side) =>
        this.shapeOf(side, place, seen),
      );
      return yes === no ? yes! : "other";
    }
    if (ts.isIdentifier(inner)) {
      const local = place.locals.get(inner.text);
      return local === undefined ? this.shapeOfConstant(inner.text, seen) : local.shape;
    }
    if (ts.isBinaryExpression(inner) && inner.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const sides = [inner.left, inner.right].map((side) => this.shapeOf(side, place, seen));
      return sides.includes("text") ? "text" : "other";
    }
    if (ts.isTaggedTemplateExpression(inner)) {
      const raw = dottedName(inner.tag) === "String.raw" && this.isGlobal("String", place);
      return raw ? "text" : "other";
    }
    if (ts.isPropertyAccessExpression(inner)) {
      const isSource = inner.name.text === "source";
      const holder = isSource ? this.shapeOf(inner.expression, place, seen) : "other";
      return holder === "pattern" || holder === "matcher" ? "text" : "other";
    }
    if (!ts.isCallExpression(inner) && !ts.isNewExpression(inner)) return "other";
    return this.shapeOfCall(inner, place, seen);
  }

  private shapeOfCall(
    inner: ts.CallExpression | ts.NewExpression,
    place: Place,
    seen: ReadonlySet<string>,
  ): Shape {
    const callee = withoutWrapper(inner.expression);
    const name = dottedName(callee);
    if (name !== null && this.isGlobal(name, place)) {
      if (Object.hasOwn(SHAPE_OF_CALL, name)) {
        // `Date()` without `new` is a text.
        return name === "Date" && ts.isCallExpression(inner) ? "text" : SHAPE_OF_CALL[name]!;
      }
      const first = inner.arguments?.[0];
      if (CHANGES_FIRST.has(name) && first !== undefined) return this.shapeOf(first, place, seen);
    }
    const root = name === null ? undefined : this.imported.get(rootName(name));
    if (root?.from === "node:crypto" && root.name === "createHash") return "hash";
    if (root?.from === "node:path" && this.knownFunction(name!, place) !== null) return "text";
    if (ts.isIdentifier(callee) && !place.locals.has(callee.text)) {
      return shapeOfType(this.functions.get(callee.text)?.type, this.aliases);
    }
    if (!ts.isPropertyAccessExpression(callee)) return "other";
    const method = callee.name.text;
    const receiver = this.shapeOf(callee.expression, place, seen);
    return this.resultShape(callee.expression, receiver, method, place) ?? "other";
  }

  /** What a method that leaves its receiver as it is returns, or `null` for another method. */
  private resultShape(
    receiver: ts.Expression,
    shape: Shape,
    method: string,
    place: Place,
  ): Shape | null {
    const known = methodShape(shape, method);
    if (known !== null || shape !== "other" || SHARED_METHODS.has(method)) return known;
    // The members of a module or a package are functions of their own.
    const name = dottedName(receiver);
    const root = name === null ? undefined : rootName(name);
    const source =
      root === undefined || place.locals.has(root) ? undefined : this.imported.get(root);
    if (source !== undefined && (source.name === "*" || !isTree(source.from))) return null;
    return methodShape("value", method);
  }

  /** The shape of the elements a list hands to a callback: a text for a list of texts. */
  private elementShape(receiver: ts.Expression, place: Place): Shape {
    if (this.shapeOf(receiver, place) === "text") return "text";
    const inner = withoutWrapper(receiver);
    const isOwn = ts.isIdentifier(inner) && !place.locals.has(inner.text);
    const constant = isOwn ? this.constants.get(inner.text) : undefined;
    let value = constant?.initializer ?? inner;
    value = withoutWrapper(value);
    if (ts.isCallExpression(value) && value.arguments[0] !== undefined) {
      const name = dottedName(value.expression);
      if (name !== null && CHANGES_FIRST.has(name)) value = withoutWrapper(value.arguments[0]);
    }
    if (!ts.isArrayLiteralExpression(value)) return "other";
    return value.elements.every((element) => ts.isStringLiteralLike(element)) ? "text" : "other";
  }
}

/** Finds the file and the name a name taken from `specifier` ends at, or `null`. */
export type Follow = (
  from: string,
  specifier: string,
  name: string,
) => { readonly path: string; readonly name: string } | null;

/** What a file does as it loads, with everything the names it uses do. */
export interface FileEffect {
  readonly bits: number;
  readonly cause: string | null;
}

/** Adds up the effects of files over the functions of one tree that they call. */
export class TreeEffects {
  private readonly readers = new Map<string, EffectReader | null>();
  private readonly known = new Map<string, Effect | null>();

  constructor(
    private readonly sourceOf: (path: string) => ts.SourceFile | null,
    private readonly follow: Follow,
  ) {}

  private used(path: string, use: Use, name: string): Effect | null {
    const key = [path, use.kind, name, use.method].join("\u0000");
    let effect = this.known.get(key);
    if (effect === undefined) {
      let reader = this.readers.get(path);
      if (reader === undefined) {
        const source = this.sourceOf(path);
        reader = source === null ? null : new EffectReader(source);
        this.readers.set(path, reader);
      }
      effect = reader?.used(use.kind, name, use.method) ?? null;
      this.known.set(key, effect);
    }
    return effect;
  }

  /** Everything `effect`, read from `path`, does. */
  total(path: string, effect: Effect): FileEffect {
    let { bits, cause } = effect;
    const met = new Set<string>();
    const open = effect.uses.map((use) => ({ path, use, first: use.text }));
    for (const { path: at, use, first } of open) {
      const end = use.from === "" ? { path: at, name: use.name } : null;
      const target = end ?? this.follow(at, use.from, use.name);
      const key = target && [target.path, use.kind, target.name, use.method].join("\u0000");
      if (key !== null && met.has(key)) continue;
      if (key !== null) met.add(key);
      const used = target === null ? null : this.used(target.path, use, target.name);
      if (used === null) {
        bits |= UNPROVED;
        cause ??= first;
        continue;
      }
      // What another file holds is read, whatever the call does with it.
      bits |= used.bits | READS_TREE;
      if (used.cause !== null) cause ??= first;
      open.push(...used.uses.map((next) => ({ path: target!.path, use: next, first })));
    }
    return { bits, cause };
  }
}
