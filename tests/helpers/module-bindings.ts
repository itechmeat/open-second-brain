/**
 * How the names of a source file reach across files: the file a relative
 * specifier names, the module and name a local binding is imported as, and
 * the file that declares what a module exports, followed through every
 * re-export, imported binding, alias and `export *`.
 */
import { posix } from "node:path";

import ts from "typescript-api";

/** The name an import declaration takes when it binds no name of its own: a whole module. */
export const WHOLE_MODULE = "*";

/** The name a module exports its default export under. */
export const DEFAULT_EXPORT = "default";

/** A name and the file or package that declares it under that name. */
export interface ModuleBinding {
  /** The declaring file or package. */
  readonly path: string;
  /** The name it declares there: a local name, {@link DEFAULT_EXPORT} or {@link WHOLE_MODULE}. */
  readonly name: string;
}

/**
 * The repository path a relative specifier of `from` names, with Windows
 * separators read as forward slashes, or `null` for a package.
 */
export function specifierTarget(from: string, specifier: string): string | null {
  const spelled = specifier.replaceAll("\\", "/");
  if (!spelled.startsWith("./") && !spelled.startsWith("../")) return null;
  return posix.normalize(posix.join(posix.dirname(from), spelled));
}

/** The names a binding pattern or name declares. */
export function boundNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : boundNames(element.name),
  );
}

/** `node` without the parentheses and the type assertions around it. */
export function unwrapped(node: ts.Expression): ts.Expression {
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

/** The file or package a module specifier of `path` names, or `null` when there is none. */
export function moduleTarget(path: string, specifier: ts.Expression | undefined): string | null {
  if (specifier === undefined || !ts.isStringLiteralLike(specifier)) return null;
  return specifierTarget(path, specifier.text) ?? specifier.text;
}

function hasModifier(statement: ts.Statement, kind: ts.SyntaxKind): boolean {
  const modifiers = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []) : [];
  return modifiers.some((modifier) => modifier.kind === kind);
}

/** Whether `statement` is the declaration a file exports as its default. */
export function isDefaultDeclaration(statement: ts.Statement): boolean {
  return (
    (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
    hasModifier(statement, ts.SyntaxKind.ExportKeyword) &&
    hasModifier(statement, ts.SyntaxKind.DefaultKeyword)
  );
}

/** Whether `statement` declares `name` with an export modifier. */
function declaresExported(statement: ts.Statement, name: string): boolean {
  if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) return false;
  if (hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) return name === DEFAULT_EXPORT;
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.some((declaration) =>
      boundNames(declaration.name).includes(name),
    );
  }
  return (
    (ts.isFunctionDeclaration(statement) ||
      ts.isClassDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) ||
      ts.isEnumDeclaration(statement)) &&
    statement.name?.text === name
  );
}

/**
 * The module and the name a local binding of `source` is imported as: a
 * named import by its exported name, a default import as
 * {@link DEFAULT_EXPORT} and a namespace as {@link WHOLE_MODULE}, or `null`
 * for a binding the file does not import.
 */
export function importedBinding(
  path: string,
  source: ts.SourceFile,
  local: string,
): ModuleBinding | null {
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause === undefined) continue;
    const from = moduleTarget(path, statement.moduleSpecifier);
    if (from === null) continue;
    const clause = statement.importClause;
    if (clause.name?.text === local) return { path: from, name: DEFAULT_EXPORT };
    const bindings = clause.namedBindings;
    if (bindings === undefined) continue;
    if (ts.isNamespaceImport(bindings)) {
      if (bindings.name.text === local) return { path: from, name: WHOLE_MODULE };
      continue;
    }
    const element = bindings.elements.find((candidate) => candidate.name.text === local);
    if (element !== undefined)
      return { path: from, name: (element.propertyName ?? element.name).text };
  }
  return null;
}

/**
 * The file or package that declares what `path` exports as `name`, and the
 * name it declares it under, followed through every re-export, imported
 * binding, alias and `export *`, or `null` when nothing in reach declares
 * it. A package, or a file `sourceOf` cannot give, declares what it exports.
 */
export function exportedBinding(
  path: string,
  name: string,
  sourceOf: (path: string) => ts.SourceFile | null,
  seen: Set<string> = new Set(),
): ModuleBinding | null {
  const key = JSON.stringify([path, name]);
  if (seen.has(key)) return null;
  seen.add(key);
  const source = sourceOf(path);
  if (source === null) return { path, name };
  const stars: string[] = [];
  for (const statement of source.statements) {
    if (declaresExported(statement, name)) return { path, name };
    if (
      name === DEFAULT_EXPORT &&
      ts.isExportAssignment(statement) &&
      statement.isExportEquals !== true
    ) {
      const value = unwrapped(statement.expression);
      return ts.isIdentifier(value)
        ? resolveLocal(path, source, value.text, sourceOf, seen)
        : { path, name };
    }
    if (!ts.isExportDeclaration(statement)) continue;
    const from = moduleTarget(path, statement.moduleSpecifier);
    const clause = statement.exportClause;
    if (clause === undefined) {
      if (from !== null) stars.push(from);
      continue;
    }
    if (ts.isNamespaceExport(clause)) {
      if (clause.name.text === name && from !== null) return { path: from, name: WHOLE_MODULE };
      continue;
    }
    const element = clause.elements.find((candidate) => candidate.name.text === name);
    if (element === undefined) continue;
    const original = (element.propertyName ?? element.name).text;
    if (from !== null) return exportedBinding(from, original, sourceOf, seen);
    return resolveLocal(path, source, original, sourceOf, seen);
  }
  for (const star of stars) {
    const found = exportedBinding(star, name, sourceOf, seen);
    if (found !== null) return found;
  }
  return null;
}

/** Where the local binding `local` of the file at `path` is declared, through its import if it has one. */
function resolveLocal(
  path: string,
  source: ts.SourceFile,
  local: string,
  sourceOf: (path: string) => ts.SourceFile | null,
  seen: Set<string>,
): ModuleBinding | null {
  const imported = importedBinding(path, source, local);
  if (imported === null) return { path, name: local };
  if (imported.name === WHOLE_MODULE) return imported;
  return exportedBinding(imported.path, imported.name, sourceOf, seen);
}
