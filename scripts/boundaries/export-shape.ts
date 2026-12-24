/**
 * What a source file exports, for the callers' analysis (rule D7): the
 * names it declares, the names it gives on from another file, and its
 * stars.
 *
 * A name is given on by a re-export, by an import and an export, and by
 * a declaration that only stands for an imported name: a constant or a
 * default that is set to it, a type that is it or its `typeof`, an
 * `import a = b.c`, and a namespace taken apart. A declaration that
 * makes something of an imported name declares a name of its own.
 */

import ts from "typescript-api";

import { WHOLE_FILE } from "./imported-names.ts";
import { declarationSpecifier, memberAccess, specifierImportedName } from "./imports.ts";

export const DEFAULT_NAME = "default";

/** A name of the file a specifier names; `WHOLE_FILE` stands for the file itself. */
export interface Taken {
  readonly specifier: string;
  readonly name: string;
}

export interface ExportShape {
  readonly own: ReadonlySet<string>;
  readonly forwards: ReadonlyMap<string, Taken>;
  readonly stars: ReadonlyArray<string>;
}

/** A name of the file, or one member of it. */
interface Reference {
  readonly base: string;
  readonly member: string | null;
}

/** What a declaration stands for: a name of the file, or a name of another file. */
type Alias = Reference | Taken;

/** The expression inside parentheses, casts and marks of presence. */
export function skipWrappers(node: ts.Expression): ts.Expression {
  let inner = node;
  while (
    ts.isParenthesizedExpression(inner) ||
    ts.isAsExpression(inner) ||
    ts.isSatisfiesExpression(inner) ||
    ts.isTypeAssertionExpression(inner) ||
    ts.isNonNullExpression(inner)
  ) {
    inner = inner.expression;
  }
  return inner;
}

function referenceOf(node: ts.Expression): Reference | null {
  const inner = skipWrappers(node);
  if (ts.isIdentifier(inner)) return { base: inner.text, member: null };
  const member = memberAccess(inner);
  if (member === null) return null;
  const object = skipWrappers(member.object);
  return ts.isIdentifier(object) ? { base: object.text, member: member.name } : null;
}

/** `a`, `a.b` or, for a name inside `a.b`, `a.b` as well. */
function entityReference(name: ts.EntityName): Reference {
  if (ts.isIdentifier(name)) return { base: name.text, member: null };
  if (ts.isIdentifier(name.left)) return { base: name.left.text, member: name.right.text };
  return entityReference(name.left);
}

/** `(typeof a)["b"]`: the member `b` of what `a` is, or `null` for any other type in brackets. */
function memberType(type: ts.IndexedAccessTypeNode): Alias | null {
  const { objectType, indexType } = type;
  if (!ts.isLiteralTypeNode(indexType) || !ts.isStringLiteralLike(indexType.literal)) return null;
  const object = typeStandsFor(objectType);
  const name = indexType.literal.text;
  if (object === null) return null;
  if ("specifier" in object) {
    return object.name === WHOLE_FILE ? { specifier: object.specifier, name } : null;
  }
  return object.member === null ? { base: object.base, member: name } : null;
}

/** What a type stands for, or `null` when it is a type of its own. */
function typeStandsFor(type: ts.TypeNode): Alias | null {
  if (ts.isParenthesizedTypeNode(type)) return typeStandsFor(type.type);
  if (ts.isTypeReferenceNode(type)) {
    return type.typeArguments === undefined ? entityReference(type.typeName) : null;
  }
  if (ts.isTypeQueryNode(type)) {
    return type.typeArguments === undefined ? entityReference(type.exprName) : null;
  }
  if (ts.isIndexedAccessTypeNode(type)) return memberType(type);
  if (!ts.isImportTypeNode(type) || type.typeArguments !== undefined) return null;
  const { argument, qualifier } = type;
  if (!ts.isLiteralTypeNode(argument) || !ts.isStringLiteral(argument.literal)) return null;
  const name = qualifier === undefined ? null : entityReference(qualifier).base;
  return { specifier: argument.literal.text, name: name ?? WHOLE_FILE };
}

/** The names a variable declares, each with what it stands for. */
function* variableNames(
  name: ts.BindingName,
  initializer: ts.Expression | undefined,
): Generator<[string, Alias | null]> {
  const source = initializer === undefined ? null : referenceOf(initializer);
  if (ts.isIdentifier(name)) {
    yield [name.text, source];
    return;
  }
  for (const element of name.elements) {
    if (ts.isOmittedExpression(element)) continue;
    const key = element.propertyName ?? element.name;
    const member =
      ts.isObjectBindingPattern(name) && element.dotDotDotToken === undefined
        ? ts.isIdentifier(key) || ts.isStringLiteral(key)
          ? key.text
          : null
        : null;
    if (ts.isIdentifier(element.name)) {
      const taken = member !== null && source !== null && source.member === null;
      yield [element.name.text, taken ? { base: source.base, member } : null];
    } else yield* variableNames(element.name, undefined);
  }
}

/** The names a file binds by import, each with what it stands for. */
function importBindings(sourceFile: ts.SourceFile): Map<string, Taken> {
  const bindings = new Map<string, Taken>();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const specifier = declarationSpecifier(statement);
    const clause = statement.importClause;
    if (specifier === null || clause === undefined) continue;
    if (clause.name !== undefined) {
      bindings.set(clause.name.text, { specifier, name: DEFAULT_NAME });
    }
    const named = clause.namedBindings;
    if (named === undefined) continue;
    if (ts.isNamespaceImport(named)) {
      bindings.set(named.name.text, { specifier, name: WHOLE_FILE });
    } else {
      for (const element of named.elements) {
        bindings.set(element.name.text, { specifier, name: specifierImportedName(element) });
      }
    }
  }
  return bindings;
}

/** The names each top statement declares, with what they stand for. */
function* declaredNames(statement: ts.Statement): Generator<[string, Alias | null]> {
  if (ts.isVariableStatement(statement)) {
    for (const { name, initializer } of statement.declarationList.declarations) {
      yield* variableNames(name, initializer);
    }
  } else if (ts.isTypeAliasDeclaration(statement)) {
    const alias = statement.typeParameters === undefined ? typeStandsFor(statement.type) : null;
    yield [statement.name.text, alias];
  } else if (ts.isImportEqualsDeclaration(statement)) {
    const { moduleReference } = statement;
    const alias = ts.isExternalModuleReference(moduleReference)
      ? null
      : entityReference(moduleReference);
    yield [statement.name.text, alias];
  } else {
    const name = (statement as ts.DeclarationStatement).name;
    if (name !== undefined && ts.isIdentifier(name)) yield [name.text, null];
  }
}

export function exportShape(sourceFile: ts.SourceFile): ExportShape {
  const own = new Set<string>();
  const forwards = new Map<string, Taken>();
  const stars: string[] = [];
  const imported = importBindings(sourceFile);
  const aliases = new Map<string, Alias>();
  for (const statement of sourceFile.statements) {
    for (const [name, alias] of declaredNames(statement)) {
      if (alias !== null) aliases.set(name, alias);
    }
  }
  /** The name of another file an alias stands for, through the names of this one. */
  const sourceOf = (alias: Alias, seen: ReadonlySet<string> = new Set()): Taken | null => {
    if ("specifier" in alias) return alias;
    const { base, member } = alias;
    if (seen.has(base)) return null;
    const next = aliases.get(base);
    const source =
      imported.get(base) ?? (next === undefined ? null : sourceOf(next, new Set([...seen, base])));
    if (source === null || member === null) return source;
    return source.name === WHOLE_FILE ? { specifier: source.specifier, name: member } : null;
  };
  /** An export `name`: given on when it stands for a name of another file, declared otherwise. */
  const add = (name: string, alias: Alias | null): void => {
    const source = alias === null ? null : sourceOf(alias);
    if (source === null) own.add(name);
    else forwards.set(name, source);
  };
  for (const statement of sourceFile.statements) {
    if (ts.isExportDeclaration(statement)) {
      const specifier = declarationSpecifier(statement);
      const clause = statement.exportClause;
      if (clause === undefined) {
        if (specifier !== null) stars.push(specifier);
      } else if (ts.isNamespaceExport(clause)) {
        if (specifier !== null) forwards.set(clause.name.text, { specifier, name: WHOLE_FILE });
      } else {
        for (const element of clause.elements) {
          const name = specifierImportedName(element);
          if (specifier === null) add(element.name.text, { base: name, member: null });
          else forwards.set(element.name.text, { specifier, name });
        }
      }
      continue;
    }
    if (ts.isExportAssignment(statement)) {
      add(DEFAULT_NAME, referenceOf(statement.expression));
      continue;
    }
    const modifiers = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []) : [];
    const has = (kind: ts.SyntaxKind): boolean =>
      modifiers.some((modifier) => modifier.kind === kind);
    if (!has(ts.SyntaxKind.ExportKeyword)) continue;
    if (has(ts.SyntaxKind.DefaultKeyword)) own.add(DEFAULT_NAME);
    else for (const [name, alias] of declaredNames(statement)) add(name, alias);
  }
  return { own, forwards, stars };
}
