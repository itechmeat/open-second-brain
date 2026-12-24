/**
 * Counted uses of process state (rule C2) and child processes (rule C3)
 * in one parsed file, by syntactic form.
 *
 * Two passes: the names the file binds to the process, `bun` and `os`
 * modules are collected first, then every reference is classified, so
 * the order of statements never changes a count. A name that resolves to
 * a local binding counts nothing. A file that hands a global or one of
 * its members to another name is marked `aliased`: uses made through
 * that name are invisible to syntax, so its count is a lower bound.
 */

import ts from "typescript-api";

import {
  declarationSpecifier,
  isDynamicImport,
  memberAccess,
  rawImportOf,
  skipParentheses,
  specifierImportedName,
} from "./imports.ts";
import { declaringScope } from "./scopes.ts";
import { compareCodeUnits, type ProcessUse } from "./types.ts";

/** What `collectProcessUses` reads from one file. */
export interface ProcessFacts {
  readonly uses: ReadonlyArray<ProcessUse>;
  readonly aliased: boolean;
}

const PROCESS_GLOBAL = "process";
const BUN_GLOBAL = "Bun";
const GLOBAL_THIS = "globalThis";
const REQUIRE = "require";
const DEFAULT_EXPORT = "default";
const HOMEDIR = "homedir";

export const PROCESS_SPECIFIERS: ReadonlySet<string> = new Set(["node:process", "process"]);
const BUN_SPECIFIERS: ReadonlySet<string> = new Set(["bun"]);
const OS_SPECIFIERS: ReadonlySet<string> = new Set(["node:os", "os"]);
export const CHILD_PROCESS_SPECIFIERS: ReadonlySet<string> = new Set([
  "node:child_process",
  "child_process",
]);

/** Members of `process` rule C2 names. */
const PROCESS_MEMBERS: ReadonlySet<string> = new Set(["env", "argv", "cwd", "chdir", "exit"]);
/** Members of `Bun` rule C2 names. */
const BUN_STATE_MEMBERS: ReadonlySet<string> = new Set(["env"]);
/** Members of `Bun` rule C3 names, and the names of `bun` it forbids importing. */
const BUN_SPAWN_MEMBERS: ReadonlySet<string> = new Set(["spawn", "spawnSync", "$"]);

const OTHER_SUFFIX = ":other";
const IMPORT_PREFIX = "import:";
export const FORM_IMPORT_PROCESS = `${IMPORT_PREFIX}process`;
export const FORM_IMPORT_CHILD_PROCESS = `${IMPORT_PREFIX}child_process`;
const FORM_OS_HOMEDIR = `os.${HOMEDIR}`;

type Global = typeof PROCESS_GLOBAL | typeof BUN_GLOBAL;

/**
 * Local names a file binds to a module, by the module they stand for.
 * `process` and `bun` names are bound at the top level; `os` names map
 * each name to the scope nodes that bind it, since a dynamic import may
 * bind one inside a function.
 */
interface ModuleNames {
  readonly process: ReadonlySet<string>;
  readonly bun: ReadonlySet<string>;
  readonly os: ReadonlyMap<string, ReadonlySet<ts.Node>>;
}

/** Node kinds whose `name` is a declared name, never a reference. */
const DECLARATION_NAME_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.VariableDeclaration,
  ts.SyntaxKind.Parameter,
  ts.SyntaxKind.FunctionDeclaration,
  ts.SyntaxKind.FunctionExpression,
  ts.SyntaxKind.ClassDeclaration,
  ts.SyntaxKind.ClassExpression,
  ts.SyntaxKind.InterfaceDeclaration,
  ts.SyntaxKind.TypeAliasDeclaration,
  ts.SyntaxKind.EnumDeclaration,
  ts.SyntaxKind.EnumMember,
  ts.SyntaxKind.ModuleDeclaration,
  ts.SyntaxKind.TypeParameter,
  ts.SyntaxKind.MethodDeclaration,
  ts.SyntaxKind.MethodSignature,
  ts.SyntaxKind.PropertyDeclaration,
  ts.SyntaxKind.PropertySignature,
  ts.SyntaxKind.GetAccessor,
  ts.SyntaxKind.SetAccessor,
  ts.SyntaxKind.ImportClause,
  ts.SyntaxKind.NamespaceImport,
  ts.SyntaxKind.ImportEqualsDeclaration,
  ts.SyntaxKind.NamespaceExport,
  ts.SyntaxKind.PropertyAssignment,
]);

/** Node kinds where any identifier child is a name, never a reference. */
const NAME_ONLY_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.BindingElement,
  ts.SyntaxKind.ImportSpecifier,
  ts.SyntaxKind.ExportSpecifier,
  ts.SyntaxKind.LabeledStatement,
  ts.SyntaxKind.BreakStatement,
  ts.SyntaxKind.ContinueStatement,
]);

function isInsideType(node: ts.Node): boolean {
  for (let current = node.parent; current !== undefined; current = current.parent) {
    if (ts.isTypeNode(current)) return true;
  }
  return false;
}

/** Whether an identifier is a reference to a binding rather than a name in a declaration, a member or a label. */
function isReference(identifier: ts.Identifier): boolean {
  const parent = identifier.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.name === identifier) return false;
  if (ts.isQualifiedName(parent) && parent.right === identifier) return false;
  if (ts.isBindingElement(parent) && parent.initializer === identifier) return true;
  if (NAME_ONLY_KINDS.has(parent.kind)) return false;
  if (DECLARATION_NAME_KINDS.has(parent.kind)) {
    if ((parent as ts.NamedDeclaration).name === identifier) return false;
  }
  return !isInsideType(identifier);
}

/** The local name of a default or namespace binding, or of `default as x`, of an import. */
function addDefaultNames(statement: ts.ImportDeclaration, into: Set<string>): void {
  const clause = statement.importClause;
  if (clause === undefined) return;
  if (clause.name !== undefined) into.add(clause.name.text);
  const bindings = clause.namedBindings;
  if (bindings === undefined) return;
  if (ts.isNamespaceImport(bindings)) {
    into.add(bindings.name.text);
    return;
  }
  for (const element of bindings.elements) {
    if (specifierImportedName(element) === DEFAULT_EXPORT) into.add(element.name.text);
  }
}

/** Whether an expression is `import("os")` or `require("os")`, with `await` and parentheses looked through. */
function isOsModuleExpression(node: ts.Expression): boolean {
  let inner = skipParentheses(node);
  if (ts.isAwaitExpression(inner)) inner = skipParentheses(inner.expression);
  if (!ts.isCallExpression(inner)) return false;
  const callee = inner.expression;
  const loads = isDynamicImport(inner) || (ts.isIdentifier(callee) && callee.text === REQUIRE);
  const first = inner.arguments[0];
  return loads && first !== undefined && ts.isStringLiteral(first) && OS_SPECIFIERS.has(first.text);
}

function addScopedName(name: string, scope: ts.Node, into: Map<string, Set<ts.Node>>): void {
  const scopes = into.get(name) ?? new Set<ts.Node>();
  scopes.add(scope);
  into.set(name, scopes);
}

/** Every variable of the file, in any scope, named by an identifier and initialised with the os module. */
function addOsVariables(node: ts.Node, into: Map<string, Set<ts.Node>>): void {
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
    const initializer = node.initializer;
    const scope = declaringScope(node.name);
    if (initializer !== undefined && scope !== null && isOsModuleExpression(initializer)) {
      addScopedName(node.name.text, scope, into);
    }
  }
  ts.forEachChild(node, (child) => addOsVariables(child, into));
}

function collectModuleNames(sourceFile: ts.SourceFile): ModuleNames {
  const names = {
    process: new Set<string>(),
    bun: new Set<string>(),
    os: new Map<string, Set<ts.Node>>(),
  };
  const osImports = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const specifier = declarationSpecifier(statement);
    if (specifier === null) continue;
    if (PROCESS_SPECIFIERS.has(specifier)) addDefaultNames(statement, names.process);
    else if (BUN_SPECIFIERS.has(specifier)) addDefaultNames(statement, names.bun);
    else if (OS_SPECIFIERS.has(specifier)) addDefaultNames(statement, osImports);
  }
  for (const name of osImports) addScopedName(name, sourceFile, names.os);
  addOsVariables(sourceFile, names.os);
  return names;
}

/** The counter of one file's uses. */
class UseCounter {
  private readonly counts = new Map<string, { rule: ProcessUse["rule"]; count: number }>();
  aliased = false;

  add(rule: ProcessUse["rule"], form: string): void {
    const key = `${rule} ${form}`;
    const entry = this.counts.get(key) ?? { rule, count: 0 };
    entry.count += 1;
    this.counts.set(key, entry);
  }

  uses(): ProcessUse[] {
    return [...this.counts.entries()]
      .map(([key, { rule, count }]) => ({ rule, form: key.slice(rule.length + 1), count }))
      .toSorted((a, b) => compareCodeUnits(a.rule, b.rule) || compareCodeUnits(a.form, b.form));
  }
}

/** The global or module an identifier stands for, or `null`. */
function standsFor(identifier: ts.Identifier, names: ModuleNames): Global | "os" | null {
  const text = identifier.text;
  const candidate =
    text === PROCESS_GLOBAL ||
    text === BUN_GLOBAL ||
    names.process.has(text) ||
    names.bun.has(text) ||
    names.os.has(text);
  if (!candidate || !isReference(identifier)) return null;
  const scope = declaringScope(identifier);
  if (scope === null) {
    if (text === PROCESS_GLOBAL) return PROCESS_GLOBAL;
    return text === BUN_GLOBAL ? BUN_GLOBAL : null;
  }
  if (names.os.get(text)?.has(scope) === true) return "os";
  if (!ts.isSourceFile(scope)) return null;
  if (names.process.has(text)) return PROCESS_GLOBAL;
  return names.bun.has(text) ? BUN_GLOBAL : null;
}

/** The property or element access whose object is `node`, with parentheses around `node` looked through. */
function enclosingAccess(node: ts.Expression): ts.Node | null {
  let outer: ts.Node = node;
  while (ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
  const parent = outer.parent;
  const isObject =
    (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) &&
    parent.expression === outer;
  return isObject ? parent : null;
}

/** The member name read through `access`, or `null` when it is no member access by name or string literal. */
function memberNameOf(access: ts.Node | null): string | null {
  return access === null ? null : (memberAccess(access)?.name ?? null);
}

/** The member name read from `node`, or `null` when `node` is no object of a member access by name or string literal. */
function memberNameOn(node: ts.Expression): string | null {
  return memberNameOf(enclosingAccess(node));
}

/** Expressions that pass on the value they wrap unchanged. */
function isValueWrapper(node: ts.Node): boolean {
  return (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isTypeAssertionExpression(node)
  );
}

/** Whether the value of `node` is bound to another name: by a variable or a parameter named by an identifier, or by an assignment. */
function isHandedToName(node: ts.Node): boolean {
  let outer = node;
  while (isValueWrapper(outer.parent)) outer = outer.parent;
  const parent = outer.parent;
  if (ts.isVariableDeclaration(parent) || ts.isParameter(parent)) {
    return parent.initializer === outer && ts.isIdentifier(parent.name);
  }
  return (
    ts.isBinaryExpression(parent) &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    parent.right === outer
  );
}

/** Count a member access of a global named `name` when the rules list it; whether it was counted. */
function countMember(global: Global, name: string, counter: UseCounter): boolean {
  if (global === PROCESS_GLOBAL) {
    if (!PROCESS_MEMBERS.has(name)) return false;
    counter.add("C2", `${PROCESS_GLOBAL}.${name}`);
  } else if (BUN_STATE_MEMBERS.has(name)) {
    counter.add("C2", `${BUN_GLOBAL}.${name}`);
  } else if (BUN_SPAWN_MEMBERS.has(name)) {
    counter.add("C3", `${BUN_GLOBAL}.${name}`);
  } else {
    return false;
  }
  return true;
}

function countGlobalReference(
  identifier: ts.Identifier,
  global: Global,
  counter: UseCounter,
): void {
  const access = enclosingAccess(identifier);
  const name = memberNameOf(access);
  if (access !== null && name !== null) {
    if (countMember(global, name, counter) && isHandedToName(access)) counter.aliased = true;
    return;
  }
  counter.add("C2", `${global}${OTHER_SUFFIX}`);
  counter.aliased = true;
}

function countGlobalThis(identifier: ts.Identifier, counter: UseCounter): void {
  if (!isReference(identifier) || declaringScope(identifier) !== null) return;
  const name = memberNameOn(identifier);
  if (name === PROCESS_GLOBAL || name === BUN_GLOBAL) {
    counter.add("C2", `${name}${OTHER_SUFFIX}`);
    counter.aliased = true;
  }
}

function countIdentifier(identifier: ts.Identifier, names: ModuleNames, counter: UseCounter): void {
  if (identifier.text === GLOBAL_THIS) {
    countGlobalThis(identifier, counter);
    return;
  }
  const target = standsFor(identifier, names);
  if (target === null) return;
  if (target === "os") {
    if (memberNameOn(identifier) === HOMEDIR) counter.add("C2", FORM_OS_HOMEDIR);
    return;
  }
  countGlobalReference(identifier, target, counter);
}

/** The named specifiers of an import or export declaration with a specifier. */
function namedSpecifiers(
  node: ts.ImportDeclaration | ts.ExportDeclaration,
): ReadonlyArray<ts.ImportSpecifier | ts.ExportSpecifier> {
  if (ts.isImportDeclaration(node)) {
    const bindings = node.importClause?.namedBindings;
    return bindings !== undefined && ts.isNamedImports(bindings) ? bindings.elements : [];
  }
  const clause = node.exportClause;
  return clause !== undefined && ts.isNamedExports(clause) ? clause.elements : [];
}

function countSpecifiers(
  node: ts.ImportDeclaration | ts.ExportDeclaration,
  counter: UseCounter,
): void {
  const specifier = declarationSpecifier(node);
  if (specifier === null) return;
  for (const element of namedSpecifiers(node)) {
    const name = specifierImportedName(element);
    if (PROCESS_SPECIFIERS.has(specifier) && PROCESS_MEMBERS.has(name)) {
      counter.add("C2", `${PROCESS_GLOBAL}.${name}`);
      counter.aliased = true;
    } else if (BUN_SPECIFIERS.has(specifier) && BUN_STATE_MEMBERS.has(name)) {
      counter.add("C2", `${IMPORT_PREFIX}bun.${name}`);
    } else if (BUN_SPECIFIERS.has(specifier) && BUN_SPAWN_MEMBERS.has(name)) {
      counter.add("C3", `${IMPORT_PREFIX}bun.${name}`);
    } else if (OS_SPECIFIERS.has(specifier) && name === HOMEDIR) {
      counter.add("C2", FORM_OS_HOMEDIR);
    }
  }
}

function bindingPropertyName(element: ts.BindingElement): string | null {
  const name = element.propertyName ?? element.name;
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : null;
}

/** `homedir` destructured from an import or a `require` of the os module. */
function countDestructuring(declaration: ts.VariableDeclaration, counter: UseCounter): void {
  const initializer = declaration.initializer;
  if (!ts.isObjectBindingPattern(declaration.name) || initializer === undefined) return;
  if (!isOsModuleExpression(initializer)) return;
  for (const element of declaration.name.elements) {
    if (bindingPropertyName(element) === HOMEDIR) counter.add("C2", FORM_OS_HOMEDIR);
  }
}

/** `homedir` read from a dynamic import of the os module. */
function countOsImportMember(call: ts.CallExpression, counter: UseCounter): void {
  if (!isOsModuleExpression(call)) return;
  let outer: ts.Expression = call;
  while (ts.isParenthesizedExpression(outer.parent) || ts.isAwaitExpression(outer.parent)) {
    outer = outer.parent;
  }
  if (memberNameOn(outer) === HOMEDIR) counter.add("C2", FORM_OS_HOMEDIR);
}

function countImportEdge(node: ts.Node, counter: UseCounter): void {
  const found = rawImportOf(node);
  if (found === null) return;
  if (PROCESS_SPECIFIERS.has(found.specifier)) counter.add("C2", FORM_IMPORT_PROCESS);
  if (CHILD_PROCESS_SPECIFIERS.has(found.specifier) && found.kind !== "type") {
    counter.add("C3", FORM_IMPORT_CHILD_PROCESS);
  }
}

/** The counted uses of rules C2 and C3 in one file, sorted by rule and form, and its alias mark. */
export function collectProcessUses(sourceFile: ts.SourceFile): ProcessFacts {
  const names = collectModuleNames(sourceFile);
  const counter = new UseCounter();
  const visit = (node: ts.Node): void => {
    countImportEdge(node, counter);
    if (ts.isIdentifier(node)) {
      countIdentifier(node, names, counter);
    } else if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      countSpecifiers(node, counter);
    } else if (ts.isVariableDeclaration(node)) {
      countDestructuring(node, counter);
    } else if (ts.isCallExpression(node) && isDynamicImport(node)) {
      countOsImportMember(node, counter);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { uses: counter.uses(), aliased: counter.aliased };
}
