/**
 * Which imports on demand are under way at the same time. Two of them
 * race: the runtime runs the files of the one whose graph is read first,
 * so a shorter way to a file can change which one that is.
 *
 * One file is read as it is evaluated, with the imports under way at each
 * place: `await` ends what its operand began, both branches of a
 * condition begin with the same ones, and a loop is read twice. A call
 * of a function begins what the function begins, in whatever file of the
 * tree it stands. A function that is given to a call runs there, and one
 * given to a method of a list runs many times at once. `handle[name]()`
 * begins what any method of the same file begins.
 *
 * Not followed: an import that is still under way when the function that
 * began it returns, and a function that is only known as a value (a
 * parameter, a property of another file's object). Beside an import in
 * one `Promise.all`, such a call is listed as {@link StartFacts.unread}.
 */

import ts from "typescript-api";

/** The begin of an import, or a call of a function that may begin some. */
export interface Start {
  readonly kind: "import" | "call";
  /** The specifier; an empty text for a function of the file itself. */
  readonly from: string;
  /** The function, or {@link ANY_METHOD}; empty for an import. */
  readonly name: string;
}

export interface StartFacts {
  /** The pairs that may be under way at once, in source order. */
  readonly together: ReadonlyArray<readonly [Start, Start]>;
  /** Per function or method of the file, everything it begins. */
  readonly functions: ReadonlyMap<string, ReadonlyArray<Start>>;
  /** The calls beside an import that cannot be followed, as `line: text`. */
  readonly unread: ReadonlyArray<string>;
}

/** Stands for every method the file declares. */
const ANY_METHOD = "*";
/** Methods that call the function they are given once per element. */
const REPEATING: ReadonlySet<string> = new Set([
  "every",
  "filter",
  "flatMap",
  "forEach",
  "from",
  "map",
  "reduce",
  "some",
]);
const JOINS: ReadonlySet<string> = new Set(["all", "allSettled", "any", "race"]);
/** These end with the first of their parts, so the others are still under way. */
const EARLY: ReadonlySet<string> = new Set(["any", "race"]);
const TEST_RUNNER = "bun:test";
const SHOWN_LENGTH = 60;

type FunctionNode = ts.FunctionLikeDeclaration;

const isFunctionValue = (node: ts.Node): node is ts.FunctionExpression | ts.ArrowFunction =>
  ts.isArrowFunction(node) || ts.isFunctionExpression(node);

function withoutWrapper(node: ts.Expression): ts.Expression {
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

/** The method of `Promise` a call names, or `null`. */
function joinOf(node: ts.Node): string | null {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return null;
  const { expression, name } = node.expression;
  const isPromise = ts.isIdentifier(expression) && expression.text === "Promise";
  return isPromise && JOINS.has(name.text) ? name.text : null;
}

class StartReader {
  private readonly functions = new Map<string, FunctionNode[]>();
  private readonly methods = new Set<string>();
  private readonly imported = new Map<string, { from: string; name: string }>();
  private readonly together = new Map<string, readonly [Start, Start]>();
  /**
   * One start per `import()`, by its place, and one per called name. A
   * rewrite of specifiers changes neither the names nor the sequence, so
   * two trees list the same pairs in the same order.
   */
  private readonly starts = new Map<number | string, Start>();
  private readonly numbers = new Map<Start, number>();
  private readonly unread = new Set<string>();
  /** What the code read last begins, awaited or not. */
  private begun = new Set<Start>();
  /** What is under way. */
  private live: ReadonlySet<Start> = new Set();

  constructor(private readonly source: ts.SourceFile) {
    this.collect(source);
  }

  /** The functions of the file by name, however deep they stand, and the imported names. */
  private collect(node: ts.Node): void {
    const add = (name: ts.Node | undefined, body: FunctionNode, isMethod: boolean): void => {
      if (name === undefined || !(ts.isIdentifier(name) || ts.isStringLiteral(name))) return;
      this.functions.set(name.text, [...(this.functions.get(name.text) ?? []), body]);
      if (isMethod) this.methods.add(name.text);
    };
    if (ts.isImportDeclaration(node)) return this.addImports(node);
    if (ts.isFunctionDeclaration(node)) add(node.name, node, false);
    else if (ts.isMethodDeclaration(node)) add(node.name, node, true);
    else if (
      (ts.isVariableDeclaration(node) ||
        ts.isPropertyAssignment(node) ||
        ts.isPropertyDeclaration(node)) &&
      node.initializer !== undefined
    ) {
      const value = withoutWrapper(node.initializer);
      if (isFunctionValue(value)) add(node.name, value, !ts.isVariableDeclaration(node));
    }
    ts.forEachChild(node, (child) => this.collect(child));
  }

  private addImports(node: ts.ImportDeclaration): void {
    const clause = node.importClause;
    if (clause === undefined || !ts.isStringLiteral(node.moduleSpecifier)) return;
    const from = node.moduleSpecifier.text;
    if (clause.name !== undefined) this.imported.set(clause.name.text, { from, name: "default" });
    const bindings = clause.namedBindings;
    if (bindings === undefined) return;
    if (ts.isNamespaceImport(bindings)) {
      this.imported.set(bindings.name.text, { from, name: ANY_METHOD });
      return;
    }
    for (const { name, propertyName } of bindings.elements) {
      this.imported.set(name.text, { from, name: (propertyName ?? name).text });
    }
  }

  facts(): StartFacts {
    this.read(this.source);
    const begun = new Map<string, Set<Start>>();
    for (const [name, nodes] of this.functions) {
      this.begun = new Set();
      for (const node of nodes) {
        this.live = new Set();
        for (const { initializer } of node.parameters) if (initializer) this.read(initializer);
        if (node.body !== undefined) this.read(node.body);
      }
      begun.set(name, this.begun);
    }
    begun.set(ANY_METHOD, new Set([...this.methods].flatMap((name) => [...begun.get(name)!])));
    const leads = this.leading(begun);
    const functions = new Map<string, ReadonlyArray<Start>>();
    for (const [name, starts] of begun) {
      const kept = [...starts].filter((start) => leads.has(start));
      if (kept.length > 0) functions.set(name, kept);
    }
    const together = [...this.together.values()].filter((pair) =>
      pair.every((start) => leads.has(start)),
    );
    return { together, functions, unread: [...this.unread] };
  }

  /** The starts that may end in an import: not a call of a function here that begins nothing. */
  private leading(begun: ReadonlyMap<string, ReadonlySet<Start>>): Set<Start> {
    const all = [...this.starts.values()];
    const leads = new Set(all.filter((start) => start.kind === "import" || start.from !== ""));
    for (let size = -1; size !== leads.size;) {
      size = leads.size;
      for (const start of all) {
        const inner = begun.get(start.name) ?? [];
        if ([...inner].some((next) => leads.has(next))) leads.add(start);
      }
    }
    return leads;
  }

  private pair(first: Start, second: Start): void {
    const key = [this.numbers.get(first)!, this.numbers.get(second)!]
      .toSorted((a, b) => a - b)
      .join();
    if (!this.together.has(key)) this.together.set(key, [first, second]);
  }

  /** The one start known by `key`. */
  private known(key: number | string, start: Start): Start {
    const known = this.starts.get(key) ?? start;
    if (known === start) {
      this.starts.set(key, start);
      this.numbers.set(start, this.numbers.size);
    }
    return known;
  }

  private begin(start: Start): void {
    for (const other of this.live) this.pair(other, start);
    this.begun.add(start);
    this.live = new Set([...this.live, start]);
  }

  /** Reads `node` with the imports that are under way now, which end nothing outside it. */
  private aside(node: ts.Node): ReadonlySet<Start> {
    const before = this.live;
    this.read(node);
    const after = this.live;
    this.live = before;
    return after;
  }

  private read(node: ts.Node): void {
    if (ts.isFunctionLike(node) || ts.isTypeNode(node)) return;
    if (ts.isAwaitExpression(node)) {
      const after = this.aside(node.expression);
      const join = joinOf(withoutWrapper(node.expression));
      if (join !== null && EARLY.has(join)) this.live = after;
      return;
    }
    if (ts.isReturnStatement(node)) {
      if (node.expression !== undefined) this.aside(node.expression);
      return;
    }
    if (ts.isIfStatement(node)) {
      this.read(node.expression);
      return this.either(node.thenStatement, node.elseStatement);
    }
    if (ts.isConditionalExpression(node)) {
      this.read(node.condition);
      return this.either(node.whenTrue, node.whenFalse);
    }
    if (ts.isIterationStatement(node, false)) {
      ts.forEachChild(node, (child) => this.read(child));
      ts.forEachChild(node, (child) => this.read(child));
      return;
    }
    if (ts.isCallExpression(node)) return this.readCall(node);
    ts.forEachChild(node, (child) => this.read(child));
  }

  private either(one: ts.Node, other: ts.Node | undefined): void {
    const first = this.aside(one);
    if (other !== undefined) this.read(other);
    this.live = new Set([...first, ...this.live]);
  }

  private readCall(node: ts.CallExpression): void {
    const callee = withoutWrapper(node.expression);
    if (joinOf(node) !== null) this.listUnread(node);
    if (!isFunctionValue(callee)) this.read(callee);
    const method = ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
    const given = isFunctionValue(callee) ? [callee, ...node.arguments] : node.arguments;
    const before = this.live;
    for (const argument of given) {
      const inner = withoutWrapper(argument);
      if (isFunctionValue(inner)) this.readGiven(inner, REPEATING.has(method));
      else this.read(argument);
    }
    if (this.isTestCall(callee)) this.live = before;
    const start = this.startOf(node, callee);
    if (start !== null) this.begin(start);
  }

  /** Whether the test runner is called, which waits for one test before the next one. */
  private isTestCall(callee: ts.Expression): boolean {
    let inner = callee;
    while (!ts.isIdentifier(inner)) {
      if (ts.isPropertyAccessExpression(inner)) {
        if (inner.name.text === "concurrent") return false;
      } else if (!ts.isCallExpression(inner)) return false;
      inner = withoutWrapper(inner.expression);
    }
    return this.imported.get(inner.text)?.from === TEST_RUNNER;
  }

  /** A function that runs where it is given; its caller may go on before it ends. */
  private readGiven(node: ts.FunctionExpression | ts.ArrowFunction, repeats: boolean): void {
    const outer = this.begun;
    this.begun = new Set();
    this.read(node.body);
    const own = this.begun;
    // One run of it may be anywhere while another one begins an import.
    if (repeats) for (const first of own) for (const second of own) this.pair(first, second);
    this.begun = new Set([...outer, ...own]);
    this.live = new Set([...this.live, ...own]);
  }

  private startOf(node: ts.CallExpression, callee: ts.Expression): Start | null {
    const call = (local: string, from: string, name: string): Start =>
      this.known(local, { kind: "call", from, name });
    if (callee.kind === ts.SyntaxKind.ImportKeyword) {
      const [first] = node.arguments;
      const isRead = first !== undefined && ts.isStringLiteralLike(first);
      return isRead ? this.known(node.pos, { kind: "import", from: first.text, name: "" }) : null;
    }
    if (ts.isIdentifier(callee)) {
      const source = this.imported.get(callee.text);
      if (source !== undefined) return call(callee.text, source.from, source.name);
      return this.functions.has(callee.text) ? call(callee.text, "", callee.text) : null;
    }
    if (ts.isElementAccessExpression(callee)) {
      return this.methods.size > 0 ? call(`.${ANY_METHOD}`, "", ANY_METHOD) : null;
    }
    if (!ts.isPropertyAccessExpression(callee)) return null;
    const { expression, name } = callee;
    const holder = ts.isIdentifier(expression) ? expression.text : "";
    const source = this.imported.get(holder);
    if (source?.name === ANY_METHOD) return call(`${holder}.${name.text}`, source.from, name.text);
    return this.methods.has(name.text) ? call(`.${name.text}`, "", name.text) : null;
  }

  private listUnread(node: ts.CallExpression): void {
    const [list] = node.arguments;
    if (list === undefined || !ts.isArrayLiteralExpression(list)) return;
    const calls = list.elements.map(withoutWrapper).filter(ts.isCallExpression);
    const starts = calls.map((call) => this.startOf(call, withoutWrapper(call.expression)));
    if (!starts.some((start) => start?.kind === "import")) return;
    for (const [index, call] of calls.entries()) {
      if (starts[index] !== null) continue;
      const line = this.source.getLineAndCharacterOfPosition(call.getStart(this.source)).line + 1;
      const text = call.getText(this.source).replaceAll(/\s+/g, " ").slice(0, SHOWN_LENGTH);
      this.unread.add(`${line}: ${text}`);
    }
  }
}

/** The imports on demand of one parsed file that may be under way together. */
export function startFactsOf(source: ts.SourceFile): StartFacts {
  return new StartReader(source).facts();
}

/** One `import()` in the tree: the file it stands in and the file it names. */
export interface Begun {
  readonly importer: string;
  readonly target: string;
}

/** Two imports that may be under way at once after `from` has loaded. */
export interface Race {
  readonly from: string;
  readonly first: Begun;
  readonly second: Begun;
}

/** What the races read of a tree. */
export interface StartTree {
  readonly factsOf: (path: string) => StartFacts | undefined;
  /** The file of the tree a specifier names, or `null`. */
  readonly fileOf: (from: string, specifier: string) => string | null;
  /** The file and the own name a name of another file ends at, or `null`. */
  readonly follow: (
    from: string,
    specifier: string,
    name: string,
  ) => { readonly path: string; readonly name: string } | null;
}

/** Everything a start leads to, over the functions of the tree. */
function begunBy(tree: StartTree, path: string, start: Start): Begun[] {
  const found: Begun[] = [];
  const met = new Set<string>();
  const open = [{ path, start }];
  for (const { path: at, start: next } of open) {
    if (next.kind === "import") {
      const target = tree.fileOf(at, next.from);
      if (target !== null) found.push({ importer: at, target });
      continue;
    }
    const end = next.from === "" ? { path: at, name: next.name } : null;
    const body = end ?? tree.follow(at, next.from, next.name);
    const key = body === null ? "" : `${body.path}\u0000${body.name}`;
    if (body === null || met.has(key)) continue;
    met.add(key);
    const starts = tree.factsOf(body.path)?.functions.get(body.name) ?? [];
    open.push(...starts.map((own) => ({ path: body.path, start: own })));
  }
  return found;
}

/** The races of one file, in an order that depends on its code alone. */
export function racesOf(tree: StartTree, path: string): Race[] {
  const known = new Map<Start, Begun[]>();
  const begun = (start: Start): Begun[] => {
    let found = known.get(start);
    if (found === undefined) {
      found = begunBy(tree, path, start);
      known.set(start, found);
    }
    return found;
  };
  return (tree.factsOf(path)?.together ?? []).flatMap(([one, other]) =>
    begun(one).flatMap((first) => begun(other).map((second) => ({ from: path, first, second }))),
  );
}
