/**
 * Facts of source files that the rules of declared modules and shims
 * need beyond the import graph, gathered in the same parse through the
 * `visit` option of `buildGraph`.
 *
 * Every source file contributes whether it has a run-time default export
 * (a shim must forward it) and whether its first line marks it as a
 * shim candidate. A candidate also contributes the shape of its text;
 * a file named `index.ts` in the root of a unit contributes the shape of
 * its statements, in case its unit is declared.
 */

import ts from "typescript-api";

import { SOURCE_PREFIX, unitKind, unitOf } from "./units.ts";

/** The text a shim candidate's first line starts with. */
export const SHIM_MARKER = "// relocation-shim:";
/** The exact start of the first line of a valid shim. */
export const SHIM_MARKER_LINE = "// relocation-shim: remove when ";

const DOOR_FILE = "index.ts";
const DEFAULT_NAME = "default";

/** One statement of a door, as rules D2 and D3 read it. */
export interface DoorStatement {
  /** An export declaration with a string module specifier. */
  readonly reexport: boolean;
  /** `export *` or `export * as`. */
  readonly star: boolean;
  /** A name of the clause that makes `default` a name of the door. */
  readonly exportsDefault: boolean;
  /** A single name marked with an inline `type` modifier. */
  readonly inlineType: boolean;
  readonly specifier: string | null;
}

/** The shape of a shim candidate's text, items 1 and 2 of its validation. */
export interface ShimShape {
  readonly defects: ReadonlyArray<string>;
  /** The specifier both statements share, when the shape holds. */
  readonly specifier: string | null;
  /** Whether the second statement, `export { default } from`, is present. */
  readonly forwardsDefault: boolean;
}

export interface SourceFacts {
  readonly runTimeDefault: boolean;
  readonly shim: ShimShape | null;
  readonly door: ReadonlyArray<DoorStatement> | null;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === kind)
  );
}

function nameText(name: ts.ModuleExportName): string {
  return name.text;
}

/**
 * Whether a file has a syntactic run-time default export: `export
 * default <expression>`, an exported default class or function with an
 * implementation, or a value export named `default`, local or forwarded,
 * a namespace re-export named `default` included. `export =`, a default
 * interface, an ambient declaration and type-only forms do not count.
 */
export function hasRunTimeDefault(sourceFile: ts.SourceFile): boolean {
  for (const statement of sourceFile.statements) {
    if (ts.isExportAssignment(statement) && statement.isExportEquals !== true) return true;
    const valueDeclaration =
      (ts.isFunctionDeclaration(statement) && statement.body !== undefined) ||
      ts.isClassDeclaration(statement);
    if (
      valueDeclaration &&
      hasModifier(statement, ts.SyntaxKind.ExportKeyword) &&
      hasModifier(statement, ts.SyntaxKind.DefaultKeyword) &&
      !hasModifier(statement, ts.SyntaxKind.DeclareKeyword)
    ) {
      return true;
    }
    if (!ts.isExportDeclaration(statement) || statement.isTypeOnly) continue;
    const clause = statement.exportClause;
    if (clause === undefined) continue;
    if (ts.isNamespaceExport(clause)) {
      if (nameText(clause.name) === DEFAULT_NAME) return true;
      continue;
    }
    if (
      clause.elements.some(
        (element) => !element.isTypeOnly && nameText(element.name) === DEFAULT_NAME,
      )
    ) {
      return true;
    }
  }
  return false;
}

function stringSpecifier(statement: ts.ExportDeclaration): string | null {
  const specifier = statement.moduleSpecifier;
  return specifier !== undefined && ts.isStringLiteral(specifier) ? specifier.text : null;
}

/** The statements of a door as rules D2 and D3 read them. */
export function doorStatements(sourceFile: ts.SourceFile): DoorStatement[] {
  return sourceFile.statements.map((statement) => {
    const specifier = ts.isExportDeclaration(statement) ? stringSpecifier(statement) : null;
    if (!ts.isExportDeclaration(statement) || specifier === null) {
      return { reexport: false, star: false, exportsDefault: false, inlineType: false, specifier };
    }
    const clause = statement.exportClause;
    if (clause === undefined || ts.isNamespaceExport(clause)) {
      return { reexport: true, star: true, exportsDefault: false, inlineType: false, specifier };
    }
    return {
      reexport: true,
      star: false,
      exportsDefault: clause.elements.some((element) => nameText(element.name) === DEFAULT_NAME),
      inlineType: clause.elements.some((element) => element.isTypeOnly),
      specifier,
    };
  });
}

/** The first line of a text, without a carriage return at its end. */
function firstLine(text: string): string {
  const end = text.indexOf("\n");
  const line = end < 0 ? text : text.slice(0, end);
  return line.endsWith("\r") ? line.slice(0, -1) : line;
}

/** Whether a text marks its file as a shim candidate. */
export function isShimCandidateText(text: string): boolean {
  return firstLine(text).startsWith(SHIM_MARKER);
}

/** The comments of a text, as the scanner of TypeScript finds them, by start position. */
function commentPositions(text: string): number[] {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    text,
  );
  const positions: number[] = [];
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      token === ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      positions.push(scanner.getTokenStart());
    }
  }
  return positions;
}

function plainExport(statement: ts.Statement): statement is ts.ExportDeclaration {
  return (
    ts.isExportDeclaration(statement) &&
    !statement.isTypeOnly &&
    statement.attributes === undefined &&
    stringSpecifier(statement) !== null
  );
}

function isDefaultForward(statement: ts.ExportDeclaration): boolean {
  const clause = statement.exportClause;
  if (clause === undefined || !ts.isNamedExports(clause) || clause.elements.length !== 1)
    return false;
  const element = clause.elements[0]!;
  return (
    !element.isTypeOnly &&
    element.propertyName === undefined &&
    ts.isIdentifier(element.name) &&
    element.name.text === DEFAULT_NAME
  );
}

/** Items 1 and 2 of the validation of a shim: the marker line, the comments and the two statements. */
export function shimShape(sourceFile: ts.SourceFile, text: string): ShimShape {
  const defects: string[] = [];
  const line = firstLine(text);
  if (!line.startsWith(SHIM_MARKER_LINE)) {
    defects.push(`the first line does not start with "${SHIM_MARKER_LINE}"`);
  } else if (line.slice(SHIM_MARKER_LINE.length).trim() === "") {
    defects.push("the first line states no condition of removal");
  }
  const diagnostics = (sourceFile as unknown as { parseDiagnostics?: ReadonlyArray<unknown> })
    .parseDiagnostics;
  if (diagnostics !== undefined && diagnostics.length > 0) defects.push("the file does not parse");
  if (commentPositions(text).some((position) => position !== 0)) {
    defects.push("the file holds a comment besides the marker line");
  }
  const statements = sourceFile.statements;
  let specifier: string | null = null;
  let forwardsDefault = false;
  const shapeOk =
    (statements.length === 1 || statements.length === 2) &&
    statements.every(plainExport) &&
    (statements[0] as ts.ExportDeclaration).exportClause === undefined &&
    (statements.length === 1 || isDefaultForward(statements[1] as ts.ExportDeclaration));
  if (!shapeOk) {
    defects.push(`the file is not "export * from" followed at most by "export { default } from"`);
  } else {
    const specifiers = new Set(
      statements.map((statement) => stringSpecifier(statement as ts.ExportDeclaration)),
    );
    if (specifiers.size !== 1) defects.push("the two statements name different specifiers");
    else specifier = [...specifiers][0]!;
    forwardsDefault = statements.length === 2;
  }
  return { defects, specifier, forwardsDefault };
}

/** Whether a path is the `index.ts` in the root of a unit that is not a flat root. */
export function isDoorPath(path: string): boolean {
  if (!path.startsWith(SOURCE_PREFIX)) return false;
  const unit = unitOf(path);
  return (
    unit !== null &&
    unitKind(unit) !== "flat-root" &&
    path === `${SOURCE_PREFIX}${unit}/${DOOR_FILE}`
  );
}

/** The path of the door of a module. */
export function doorOf(unit: string): string {
  return `${SOURCE_PREFIX}${unit}/${DOOR_FILE}`;
}

/** Collects the facts of every source file through `visit`. */
export class SourceFactsCollector {
  readonly facts = new Map<string, SourceFacts>();

  readonly visit = (path: string, sourceFile: ts.SourceFile, text: string): void => {
    if (!path.startsWith(SOURCE_PREFIX)) return;
    this.facts.set(path, {
      runTimeDefault: hasRunTimeDefault(sourceFile),
      shim: isShimCandidateText(text) ? shimShape(sourceFile, text) : null,
      door: isDoorPath(path) ? doorStatements(sourceFile) : null,
    });
  };
}
