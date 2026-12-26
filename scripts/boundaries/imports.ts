/**
 * Raw imports of one parsed file, from syntax nodes only.
 *
 * The five forms of an import edge of `docs/module-conventions.md` are
 * recognised by node predicates, so text that only looks like an import
 * (in a comment or a string) is never one. The same walk counts the
 * loading forms rule L1 excludes and the `export *` statements rule D2
 * excludes. No type checker and no program are involved.
 */

import ts from "typescript-api";

import type { EdgeKind, ImportForm, LoadingForm, RawImport } from "./types.ts";

/** What `collectImports` reads from one file. */
export interface ImportFacts {
  readonly imports: ReadonlyArray<RawImport>;
  readonly unresolvedDynamic: number;
  readonly loadingForms: Readonly<Partial<Record<LoadingForm, number>>>;
  readonly exportStars: number;
}

/** Specifiers of the module that exports `createRequire`. */
const MODULE_SPECIFIERS: ReadonlySet<string> = new Set(["node:module", "module"]);
const CREATE_REQUIRE = "createRequire";
const REQUIRE = "require";
const MODULE_OBJECT = "module";
const META_PROPERTY = "meta";

/** The expression inside any number of parentheses. */
export function skipParentheses(node: ts.Expression): ts.Expression {
  let inner = node;
  while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
  return inner;
}

/**
 * A member access `X.n`, `X?.n` or `X["n"]` with a string literal, as
 * its object (parentheses looked through) and the member name; `null`
 * for any other node.
 */
export function memberAccess(node: ts.Node): { object: ts.Expression; name: string } | null {
  if (ts.isPropertyAccessExpression(node)) {
    return { object: skipParentheses(node.expression), name: node.name.text };
  }
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    return { object: skipParentheses(node.expression), name: node.argumentExpression.text };
  }
  return null;
}

/** The specifier of an import or export declaration, or `null` when it has none. */
export function declarationSpecifier(
  node: ts.ImportDeclaration | ts.ExportDeclaration,
): string | null {
  const specifier = node.moduleSpecifier;
  return specifier !== undefined && ts.isStringLiteral(specifier) ? specifier.text : null;
}

/** The exported name an import or export specifier refers to, before any `as`. */
export function specifierImportedName(node: ts.ImportSpecifier | ts.ExportSpecifier): string {
  return (node.propertyName ?? node.name).text;
}

/** Whether an import clause is a whole statement `import type`. */
export function isTypeOnlyClause(clause: ts.ImportClause): boolean {
  return clause.phaseModifier === ts.SyntaxKind.TypeKeyword;
}

function isImportMeta(node: ts.Expression): boolean {
  return (
    ts.isMetaProperty(node) &&
    node.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.name.text === META_PROPERTY
  );
}

/** Whether a call expression is a dynamic `import()`. */
export function isDynamicImport(node: ts.CallExpression): boolean {
  return node.expression.kind === ts.SyntaxKind.ImportKeyword;
}

/** The local names an import of `createRequire` from the module module binds. */
export function createRequireNames(sourceFile: ts.SourceFile): ReadonlySet<string> {
  const names = new Set<string>([CREATE_REQUIRE]);
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const specifier = declarationSpecifier(statement);
    if (specifier === null || !MODULE_SPECIFIERS.has(specifier)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      if (specifierImportedName(element) === CREATE_REQUIRE) names.add(element.name.text);
    }
  }
  return names;
}

function loadingFormOf(call: ts.CallExpression, creators: ReadonlySet<string>): LoadingForm | null {
  const callee = skipParentheses(call.expression);
  if (ts.isIdentifier(callee)) {
    if (callee.text === REQUIRE) return "require";
    return creators.has(callee.text) ? "createRequire" : null;
  }
  const member = memberAccess(callee);
  if (member === null) return null;
  if (member.name === CREATE_REQUIRE) return "createRequire";
  if (member.name !== REQUIRE) return null;
  if (ts.isIdentifier(member.object) && member.object.text === MODULE_OBJECT) {
    return "module.require";
  }
  return isImportMeta(member.object) ? "import.meta.require" : null;
}

/**
 * Whether a call loads the module its first argument names: `require`,
 * `module.require` and `import.meta.require` in any member spelling,
 * and the function a call of `createRequire` (by any bound name) returns.
 */
export function loadsFirstArgument(
  call: ts.CallExpression,
  creators: ReadonlySet<string>,
): boolean {
  const callee = skipParentheses(call.expression);
  if (ts.isIdentifier(callee)) return callee.text === REQUIRE;
  if (ts.isCallExpression(callee)) return loadingFormOf(callee, creators) === "createRequire";
  const member = memberAccess(callee);
  if (member === null || member.name !== REQUIRE) return false;
  return (
    (ts.isIdentifier(member.object) && member.object.text === MODULE_OBJECT) ||
    isImportMeta(member.object)
  );
}

/**
 * The raw import one node creates, or `null` when it creates none: an
 * import or export declaration with a specifier, a dynamic `import()`
 * whose first argument is a string literal, or an `import("x")` type.
 */
export function rawImportOf(node: ts.Node): RawImport | null {
  if (ts.isImportDeclaration(node)) {
    const specifier = declarationSpecifier(node);
    if (specifier === null) return null;
    const clause = node.importClause;
    if (clause === undefined) return raw(specifier, "value", "side-effect");
    return raw(specifier, isTypeOnlyClause(clause) ? "type" : "value", "import-from");
  }
  if (ts.isExportDeclaration(node)) {
    const specifier = declarationSpecifier(node);
    if (specifier === null) return null;
    const clause = node.exportClause;
    const star = clause === undefined || ts.isNamespaceExport(clause);
    return raw(specifier, node.isTypeOnly ? "type" : "value", "re-export", star);
  }
  if (ts.isImportTypeNode(node)) {
    const argument = node.argument;
    if (!ts.isLiteralTypeNode(argument) || !ts.isStringLiteral(argument.literal)) return null;
    return raw(argument.literal.text, "type", "import-type");
  }
  if (ts.isCallExpression(node) && isDynamicImport(node)) {
    const first = node.arguments[0];
    if (first === undefined || !ts.isStringLiteral(first)) return null;
    return raw(first.text, "dynamic", "dynamic-import");
  }
  return null;
}

function raw(specifier: string, kind: EdgeKind, form: ImportForm, exportStar = false): RawImport {
  return { specifier, kind, form, exportStar };
}

/**
 * The raw imports of one file in source order, its unresolved dynamic
 * imports, its loading forms and its `export *` statements.
 */
export function collectImports(sourceFile: ts.SourceFile): ImportFacts {
  const imports: RawImport[] = [];
  const loadingForms: Partial<Record<LoadingForm, number>> = {};
  const creators = createRequireNames(sourceFile);
  let unresolvedDynamic = 0;
  let exportStars = 0;

  const visit = (node: ts.Node): void => {
    const found = rawImportOf(node);
    if (found !== null) {
      imports.push(found);
      if (found.exportStar) exportStars += 1;
    } else if (ts.isCallExpression(node)) {
      if (isDynamicImport(node)) {
        unresolvedDynamic += 1;
      } else {
        const form = loadingFormOf(node, creators);
        if (form !== null) loadingForms[form] = (loadingForms[form] ?? 0) + 1;
      }
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      loadingForms["import-equals"] = (loadingForms["import-equals"] ?? 0) + 1;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  return { imports, unresolvedDynamic, loadingForms, exportStars };
}
