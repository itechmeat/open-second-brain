/**
 * The statements a `--by-load-points` run of the `doors` command may
 * edit: which names each takes, where each name goes, and the text that
 * replaces a statement whose names go to different files.
 */

import ts from "typescript-api";

import { isTypeOnlyClause } from "../boundaries/imports.ts";
import type { EdgeKind } from "../boundaries/types.ts";
import { literalContent, relativeSpecifier, type SpecifierSite, type TextEdit } from "./syntax.ts";
import type { DoorsKeepReason } from "./types.ts";

/** One name a statement requests from its target. */
export interface RequestedName {
  readonly name: string;
  readonly type: boolean;
}

/** The names of one statement that go to one file, judged and moved together. */
export interface Piece {
  readonly home: string;
  readonly names: ReadonlyArray<RequestedName>;
  /** Why the names stay at the old path, or `null` while they are to move. */
  kept: { readonly reason: DoorsKeepReason; readonly detail?: string } | null;
}

/** One statement of the scope with a name that has another home than its target. */
export interface MovableStatement {
  readonly importer: string;
  readonly line: number;
  readonly oldTarget: string;
  readonly site: SpecifierSite;
  /** The kind of the statement as written. */
  readonly kind: EdgeKind;
  readonly names: ReadonlyArray<RequestedName>;
  readonly pieces: ReadonlyArray<Piece>;
}

/** One resulting statement: a target with the names it serves. */
export interface Group {
  readonly target: string;
  readonly names: ReadonlyArray<RequestedName>;
  readonly kind: EdgeKind;
}

/** The kind of a statement made of `names`; one that keeps every name of its source keeps the kind. */
export function kindOfNames(
  statement: MovableStatement,
  names: ReadonlyArray<RequestedName>,
): EdgeKind {
  if (names.length === statement.names.length) return statement.kind;
  return names.every((entry) => entry.type) ? "type" : statement.kind;
}

/** The statements that stand for `statement` after the run, in the order of their first names. */
export function groupsOf(statement: MovableStatement): Group[] {
  if (statement.names.length === 0) {
    return [{ target: statement.oldTarget, names: [], kind: statement.kind }];
  }
  const targetOf = new Map<RequestedName, string>();
  for (const piece of statement.pieces) {
    if (piece.kept !== null) continue;
    for (const entry of piece.names) targetOf.set(entry, piece.home);
  }
  const byTarget = new Map<string, RequestedName[]>();
  for (const entry of statement.names) {
    const target = targetOf.get(entry) ?? statement.oldTarget;
    byTarget.set(target, [...(byTarget.get(target) ?? []), entry]);
  }
  return [...byTarget].map(([target, names]) => ({
    target,
    names,
    kind: kindOfNames(statement, names),
  }));
}

type NamedStatement = ts.ImportDeclaration | ts.ExportDeclaration;

function elementsOf(node: NamedStatement): ReadonlyArray<ts.ImportSpecifier | ts.ExportSpecifier> {
  const named = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
  if (named === undefined || (!ts.isNamedImports(named) && !ts.isNamedExports(named))) return [];
  return named.elements;
}

/** Whether a statement can be written as several without losing a part of its text. */
export function canSplit(site: SpecifierSite): boolean {
  const node = site.node;
  if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) return false;
  if (node.attributes !== undefined) return false;
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard);
  scanner.setText(node.getText());
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      token === ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      return false;
    }
  }
  return true;
}

function specifierText(statement: MovableStatement, target: string): string {
  return literalContent(relativeSpecifier(statement.importer, target), statement.site.quote);
}

/** The edit of one statement: its specifier alone, or the statement written once per target. */
export function editOf(statement: MovableStatement): TextEdit | null {
  const groups = groupsOf(statement);
  const only = groups.length === 1 ? groups[0]! : null;
  if (only !== null) {
    if (only.target === statement.oldTarget) return null;
    const { start, end } = statement.site;
    return { start, end, text: specifierText(statement, only.target) };
  }
  const node = statement.site.node as NamedStatement;
  const source = node.getSourceFile();
  const elements = elementsOf(node);
  const wholeType = ts.isImportDeclaration(node)
    ? node.importClause !== undefined && isTypeOnlyClause(node.importClause)
    : node.isTypeOnly;
  const word = ts.isImportDeclaration(node) ? "import" : "export";
  const quote = statement.site.quote;
  const end = node.getEnd();
  const semicolon = source.text[end - 1] === ";" ? ";" : "";
  const lineEnd = source.text.includes("\r\n") ? "\r\n" : "\n";
  const lines = groups.map((group) => {
    const type = wholeType || group.kind === "type";
    const texts = group.names.map((entry) => {
      const element = elements[statement.names.indexOf(entry)]!;
      const renamed =
        element.propertyName === undefined
          ? element.name.getText(source)
          : `${element.propertyName.getText(source)} as ${element.name.getText(source)}`;
      return element.isTypeOnly && !type ? `type ${renamed}` : renamed;
    });
    const path =
      group.target === statement.oldTarget
        ? source.text.slice(statement.site.start, statement.site.end)
        : specifierText(statement, group.target);
    return `${word}${type ? " type" : ""} { ${texts.join(", ")} } from ${quote}${path}${quote}${semicolon}`;
  });
  return { start: node.getStart(source), end, text: lines.join(lineEnd) };
}
