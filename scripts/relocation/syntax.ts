/**
 * What the relocation tool reads from the syntax of one file: the
 * literal specifiers it may adjust, whether it has a default export,
 * whether it runs as an entry and whether it reads its own location.
 * Comments and the contents of strings never count as code.
 */

import { dirname, join, relative } from "node:path/posix";
import ts from "typescript-api";

import {
  declarationSpecifier,
  isDynamicImport,
  memberAccess,
  rawImportOf,
  skipParentheses,
} from "../boundaries/imports.ts";
import { isRelativeSpecifier } from "../boundaries/resolve.ts";
import { SHIM_PREFIX } from "./types.ts";

/** The character that opens and closes a string literal. */
export type Quote = '"' | "'" | "`";

/** One literal specifier of a file: its text, the span of its contents inside the quotes and its quote. */
export interface SpecifierSite {
  readonly node: ts.Node;
  readonly specifier: string;
  readonly start: number;
  readonly end: number;
  readonly quote: Quote;
}

/**
 * A specifier site without its node. A node holds the syntax tree of its
 * whole file, so what outlives the reading of a file keeps this instead.
 */
export type SiteSpan = Omit<SpecifierSite, "node">;

/** Parse TypeScript text into a syntax tree with parent links. */
export function parseSource(path: string, text: string): ts.SourceFile {
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function literalSpan(literal: ts.StringLiteralLike, sourceFile: ts.SourceFile) {
  const open = literal.getStart(sourceFile);
  return { start: open + 1, end: literal.getEnd() - 1, quote: sourceFile.text[open] as Quote };
}

/**
 * The text between the quotes of a literal opened by `quote` whose value
 * is `value`: a backslash, the quote itself (and `${` in a template), a
 * line terminator and every other control character are escaped, so
 * any path stays one literal. An ordinary path is written as it is.
 */
export function literalContent(value: string, quote: Quote): string {
  let text = "";
  for (const char of value) {
    const code = char.codePointAt(0)!;
    if (char === "\\" || char === quote) text += `\\${char}`;
    else if (char === "\n") text += "\\n";
    else if (char === "\r") text += "\\r";
    else if (/\p{Cc}/u.test(char) || code === 0x2028 || code === 0x2029)
      text += `\\u${code.toString(16).padStart(4, "0")}`;
    else text += char;
  }
  return quote === "`" ? text.replaceAll("${", "\\${") : text;
}

/** The literal node holding the specifier of a node that `rawImportOf` recognises. */
function specifierLiteral(node: ts.Node): ts.StringLiteral | null {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    const specifier = node.moduleSpecifier;
    return specifier !== undefined && ts.isStringLiteral(specifier) ? specifier : null;
  }
  if (ts.isImportTypeNode(node)) {
    const argument = node.argument;
    return ts.isLiteralTypeNode(argument) && ts.isStringLiteral(argument.literal)
      ? argument.literal
      : null;
  }
  if (ts.isCallExpression(node)) {
    const first = node.arguments[0];
    return first !== undefined && ts.isStringLiteral(first) ? first : null;
  }
  return null;
}

/** Every specifier of the five forms of an import edge, in source order. */
export function specifierSites(sourceFile: ts.SourceFile): SpecifierSite[] {
  const sites: SpecifierSite[] = [];
  const visit = (node: ts.Node): void => {
    const raw = rawImportOf(node);
    const literal = raw === null ? null : specifierLiteral(node);
    if (raw !== null && literal !== null) {
      sites.push({ node, specifier: raw.specifier, ...literalSpan(literal, sourceFile) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sites;
}

/** A replacement of the text between `start` and `end`. */
export interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** Apply non-overlapping edits to a text. */
export function applyEdits(text: string, edits: ReadonlyArray<TextEdit>): string {
  let result = text;
  for (const edit of edits.toSorted((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result;
}

/** The relative specifier from the file `from` to the file `target`, always with `./` or `../`. */
export function relativeSpecifier(from: string, target: string): string {
  const path = relative(dirname(from), target);
  return path.startsWith("../") ? path : `./${path}`;
}

const CURRENT_DIRECTORY = ".";
const PARENT_DIRECTORY = "..";
const DIRECTORY_INDEX = "index.ts";

/**
 * The repository-relative path a relative specifier written in `from`
 * names, or `null` for a bare specifier or a path outside. When
 * `knownFiles` is given, an extensionless or directory specifier
 * resolves to the known file it names: a directory specifier (`.`,
 * `..` or one ending in `/`) prefers `<path>/index.ts`, and another
 * specifier resolves to `<path>.ts` first, then `<path>/index.ts`.
 * Without it the joined path stands as written.
 */
export function resolvedPath(
  from: string,
  specifier: string,
  knownFiles?: ReadonlySet<string>,
): string | null {
  if (!isRelativeSpecifier(specifier)) return null;
  const path = join(dirname(from), specifier);
  if (path === PARENT_DIRECTORY || path.startsWith(`${PARENT_DIRECTORY}/`)) return null;
  if (knownFiles === undefined) return path;
  const lastSegment = specifier.slice(specifier.lastIndexOf("/") + 1);
  const namesDirectory =
    path.endsWith("/") || lastSegment === CURRENT_DIRECTORY || lastSegment === PARENT_DIRECTORY;
  if (namesDirectory) {
    const directoryIndex = join(path, DIRECTORY_INDEX);
    return knownFiles.has(directoryIndex) ? directoryIndex : path;
  }
  if (knownFiles.has(path)) return path;
  const withExtension = `${path}.ts`;
  if (knownFiles.has(withExtension)) return withExtension;
  const directoryIndex = join(path, DIRECTORY_INDEX);
  return knownFiles.has(directoryIndex) ? directoryIndex : path;
}

/** The extensions a relative module specifier may leave off, in the order a loader tries them. */
export const MODULE_SUFFIXES: ReadonlyArray<string> = ["", ".ts", "/index.ts"];

/** The files a relative specifier written in `from` may load; none for a bare specifier or a path outside. */
export function moduleCandidates(from: string, specifier: string): string[] {
  const resolved = resolvedPath(from, specifier);
  return resolved === null ? [] : MODULE_SUFFIXES.map((suffix) => `${resolved}${suffix}`);
}

/**
 * The file a relative specifier written in `from` loads: the first
 * candidate, in the loader's order, that stands in the tree `exists`
 * reads. A plain file wins over a directory index of the same name.
 */
export function loadedCandidate(
  from: string,
  specifier: string,
  exists: (path: string) => boolean,
): string | undefined {
  return moduleCandidates(from, specifier).find(exists);
}

/** Whether a file has a default export, by declaration or by an export specifier named `default`. */
export function hasDefaultExport(sourceFile: ts.SourceFile): boolean {
  for (const statement of sourceFile.statements) {
    if (ts.isExportAssignment(statement) && statement.isExportEquals !== true) return true;
    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      if (clause !== undefined && ts.isNamedExports(clause)) {
        if (clause.elements.some((element) => element.name.text === "default")) return true;
      }
      continue;
    }
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
    const kinds = new Set(modifiers?.map((modifier) => modifier.kind));
    if (kinds.has(ts.SyntaxKind.ExportKeyword) && kinds.has(ts.SyntaxKind.DefaultKeyword)) {
      return true;
    }
  }
  return false;
}

/** The exact shim of rule R2 at `from` forwarding to `to`. */
export function shimText(from: string, to: string, until: string, withDefault: boolean): string {
  const target = relativeSpecifier(from, to);
  const literal = `"${literalContent(target, '"')}"`;
  const lines = [`${SHIM_PREFIX}${until}`, `export * from ${literal};`];
  if (withDefault) lines.push(`export { default } from ${literal};`);
  return `${lines.map((line) => `${line}\n`).join("")}`;
}

/** The members of `import.meta` that read the location of the file. */
const LOCATION_MEMBERS: ReadonlySet<string> = new Set([
  "url",
  "dir",
  "dirname",
  "path",
  "file",
  "filename",
  "resolve",
]);
const LOCATION_GLOBALS: ReadonlySet<string> = new Set(["__dirname", "__filename"]);

function isImportMeta(node: ts.Expression): boolean {
  return (
    ts.isMetaProperty(node) &&
    node.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.name.text === "meta"
  );
}

function isPropertyName(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (parent === undefined) return false;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return true;
  if (
    (ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) &&
    parent.name === node
  ) {
    return true;
  }
  return ts.isMethodDeclaration(parent) && parent.name === node;
}

/**
 * Whether `node`, parentheses looked through, is the object of a member
 * access by name. Any other use of `import.meta` (destructuring, an
 * alias, a computed member) may read the location and counts as a read.
 */
function isMemberObject(node: ts.Node): boolean {
  let outer = node;
  while (outer.parent !== undefined && ts.isParenthesizedExpression(outer.parent)) {
    outer = outer.parent;
  }
  const member = outer.parent === undefined ? null : memberAccess(outer.parent);
  return member !== null && member.object === node;
}

/** What the code of a file says about how it is run and where it is. */
export interface CodeFacts {
  readonly testsMain: boolean;
  readonly readsLocation: boolean;
}

/** Whether a file tests `import.meta.main` and whether it reads its own location. */
export function codeFacts(sourceFile: ts.SourceFile): CodeFacts {
  let testsMain = false;
  let readsLocation = false;
  const visit = (node: ts.Node): void => {
    const member = memberAccess(node);
    if (member !== null && isImportMeta(member.object)) {
      if (member.name === "main") testsMain = true;
      if (LOCATION_MEMBERS.has(member.name)) readsLocation = true;
    } else if (isImportMeta(node as ts.Expression) && !isMemberObject(node)) {
      readsLocation = true;
    } else if (ts.isIdentifier(node) && LOCATION_GLOBALS.has(node.text) && !isPropertyName(node)) {
      readsLocation = true;
    } else if (ts.isCallExpression(node) && isDynamicImport(node) && rawImportOf(node) === null) {
      readsLocation = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { testsMain, readsLocation };
}

/** The relative specifiers of the export declarations of a shim, with their spans. */
export function shimExportSites(sourceFile: ts.SourceFile): SpecifierSite[] {
  const sites: SpecifierSite[] = [];
  for (const statement of sourceFile.statements) {
    if (!ts.isExportDeclaration(statement)) continue;
    const specifier = declarationSpecifier(statement);
    const literal = statement.moduleSpecifier;
    if (specifier === null || literal === undefined || !ts.isStringLiteral(literal)) continue;
    if (!isRelativeSpecifier(specifier)) continue;
    sites.push({ node: statement, specifier, ...literalSpan(literal, sourceFile) });
  }
  return sites;
}

/** The object and the member of a mock call, `mock.module(...)`. */
const MOCK_OBJECT = "mock";
export const MOCK_MEMBER = "module";

/** Whether a call is `mock.module(...)`. */
export function isMockModuleCall(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) return false;
  const callee = skipParentheses(node.expression);
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === MOCK_OBJECT &&
    callee.name.text === MOCK_MEMBER
  );
}

/** The span of the contents of a string literal and its quote. */
export function stringLiteralSpan(
  literal: ts.StringLiteralLike,
  sourceFile: ts.SourceFile,
): { start: number; end: number; quote: Quote } {
  return literalSpan(literal, sourceFile);
}
