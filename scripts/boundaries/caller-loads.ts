/**
 * The ways a caller loads a file other than by an import (rule D7).
 *
 * The forms of rule L1 are counted as `collectImports` counts them, with
 * two differences that rule does not need: a plain `require` whose path
 * no reader of the text can follow is a form of its own, so a recorded
 * literal one cannot turn into it, and every use of `require` or
 * `createRequire` that is no plain call is counted as well.
 */

import ts from "typescript-api";

import { skipWrappers } from "./export-shape.ts";
import {
  createRequireNames,
  loadsFirstArgument,
  memberAccess,
  skipParentheses,
  type ImportFacts,
} from "./imports.ts";
import { isRelativeSpecifier } from "./resolve.ts";
import type { LoadingForm } from "./types.ts";

/** The form of an `import()` whose argument is no string literal. */
export const UNRESOLVED_IMPORT_FORM = "import()";
/** The form of a `require` whose argument is no relative path and no package in literal text. */
export const UNRESOLVED_REQUIRE_FORM = "require()";
/** The form of a use of `require` or `createRequire` that is no plain call. */
export const REQUIRE_VALUE_FORM = "require as a value";
/** The forms of loading that are counted for a caller. */
export type CountedForm =
  | LoadingForm
  | typeof UNRESOLVED_IMPORT_FORM
  | typeof UNRESOLVED_REQUIRE_FORM
  | typeof REQUIRE_VALUE_FORM;

const REQUIRE = "require";
const CREATE_REQUIRE = "createRequire";
/** The objects whose member `require` loads files. */
const REQUIRE_HOLDERS: ReadonlySet<string> = new Set(["module", "globalThis", "global"]);
/** The member of `process` whose member `require` loads files as well. */
const MAIN_MODULE = "mainModule";
/** A path that names a file without being relative: absolute, or an address. */
const FILE_ADDRESS = /^(?:[/\\]|[a-z]:|file:)/i;

/** Whether `node` is an object whose member `require` loads files. */
function holdsRequire(node: ts.Expression): boolean {
  const inner = skipWrappers(node);
  if (ts.isIdentifier(inner)) return REQUIRE_HOLDERS.has(inner.text);
  return ts.isMetaProperty(inner) || memberAccess(inner)?.name === MAIN_MODULE;
}

/** Whether an identifier only names something, or is read for its type alone. */
function isPlainName(node: ts.Identifier): boolean {
  const { parent } = node;
  if (ts.isShorthandPropertyAssignment(parent)) return false;
  if (ts.isImportSpecifier(parent) || ts.isTypeOfExpression(parent)) return true;
  if (ts.isTypeQueryNode(parent) || ts.isTypeReferenceNode(parent)) return true;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node;
  if (ts.isBindingElement(parent)) {
    return parent.propertyName === node || parent.name === node;
  }
  return (parent as Partial<ts.NamedDeclaration>).name === node && !ts.isExportSpecifier(parent);
}

/** Whether a call uses `require` or `createRequire` the way rule L1 counts. */
function isCountedCallee(node: ts.Node): boolean {
  let callee = node;
  while (ts.isParenthesizedExpression(callee.parent)) callee = callee.parent;
  return ts.isCallExpression(callee.parent) && callee.parent.expression === callee;
}

/** Whether a node is a use of `require` or `createRequire` that no form of rule L1 counts. */
function isRequireValue(node: ts.Node, creators: ReadonlySet<string>): boolean {
  if (ts.isIdentifier(node)) {
    if (node.text !== REQUIRE && !creators.has(node.text)) return false;
    return !isPlainName(node) && !isCountedCallee(node);
  }
  if (ts.isBindingElement(node)) {
    const key = node.propertyName ?? node.name;
    if (!ts.isIdentifier(key) && !ts.isStringLiteral(key)) return false;
    if (key.text === CREATE_REQUIRE) return true;
    if (key.text !== REQUIRE || !ts.isVariableDeclaration(node.parent.parent)) return false;
    const { initializer } = node.parent.parent;
    return initializer !== undefined && holdsRequire(initializer);
  }
  const member = memberAccess(node);
  if (member === null) return false;
  if (member.name === CREATE_REQUIRE) return !isCountedCallee(node);
  if (member.name !== REQUIRE || !holdsRequire(member.object)) return false;
  // Rule L1 counts a call of `module.require` and `import.meta.require` alone.
  const counted =
    ts.isMetaProperty(member.object) ||
    (ts.isIdentifier(member.object) && member.object.text === "module");
  return !(counted && isCountedCallee(node));
}

export interface CallerLoads {
  /** The relative paths loaded by a literal in any spelling rule L1 counts. */
  readonly required: ReadonlyArray<string>;
  readonly forms: ReadonlyMap<CountedForm, number>;
}

/** The loads of one file that are no imports. A path is read from a template text without a substitution as well. */
export function callerLoads(sourceFile: ts.SourceFile, facts: ImportFacts): CallerLoads {
  const creators = createRequireNames(sourceFile);
  const required: string[] = [];
  let unresolved = 0;
  let values = 0;
  const keep = (argument: ts.Expression | undefined): boolean => {
    if (argument === undefined || !ts.isStringLiteralLike(argument)) return false;
    if (isRelativeSpecifier(argument.text)) required.push(argument.text);
    return !FILE_ADDRESS.test(argument.text);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && loadsFirstArgument(node, creators)) {
      const followed = keep(node.arguments[0]);
      if (!followed && ts.isIdentifier(skipParentheses(node.expression))) unresolved += 1;
    } else if (ts.isExternalModuleReference(node)) keep(node.expression);
    else if (isRequireValue(node, creators)) values += 1;
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  const forms = new Map<CountedForm, number>(
    Object.entries(facts.loadingForms) as [LoadingForm, number][],
  );
  const set = (form: CountedForm, count: number): void => {
    if (count > 0) forms.set(form, count);
    else forms.delete(form);
  };
  set(REQUIRE, (forms.get(REQUIRE) ?? 0) - unresolved);
  set(UNRESOLVED_REQUIRE_FORM, unresolved);
  set(UNRESOLVED_IMPORT_FORM, facts.unresolvedDynamic);
  set(REQUIRE_VALUE_FORM, values);
  return { required, forms };
}
