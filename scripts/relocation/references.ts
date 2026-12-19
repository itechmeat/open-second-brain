/**
 * References to a path that are not import edges (rule R5, design
 * Decision 4 step 4): the path written relative to the repository
 * root, matched as a whole path, in a fixed set of text files, and
 * in test files the first argument of `mock.module`.
 */

import { readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

import { BASELINE_DIR } from "../boundaries/entries.ts";
import { isRelativeSpecifier } from "../boundaries/resolve.ts";
import { SOURCE_PREFIX } from "../boundaries/units.ts";
import {
  applyEdits,
  isMockModuleCall,
  literalContent,
  MOCK_MEMBER,
  parseSource,
  relativeSpecifier,
  loadedCandidate,
  stringLiteralSpan,
  type TextEdit,
} from "./syntax.ts";
import { compareCodeUnits } from "./types.ts";
import type { Workspace } from "./workspace.ts";

/** Top-level directories whose text files form the reference set. */
export const REFERENCE_DIRECTORIES: ReadonlyArray<string> = [
  ".github",
  "bin",
  "docs",
  "hooks",
  "install",
  "openspec/specs",
  "plugins",
  "scripts",
  "skills",
  "src",
  "tests",
  "verification",
];

/** Root files of the reference set apart from root Markdown. */
export const REFERENCE_ROOT_FILES: ReadonlyArray<string> = ["package.json"];

/** Root Markdown files that stay as they are: they record history. */
const EXCLUDED_ROOT_MARKDOWN: ReadonlySet<string> = new Set(["CHANGELOG.md"]);

/**
 * Directories never searched: dated history, released fixtures,
 * generated copies and the baseline of rule B1, whose entries follow a
 * moved file through the boundary gate's own update, never through an
 * edit of the relocation tool. `node_modules` is skipped at every depth.
 */
export const EXCLUDED_DIRECTORIES: ReadonlyArray<string> = [
  BASELINE_DIR,
  "docs/brainstorm",
  "docs/legacy-skills",
  "docs/plans",
  "openspec/changes",
  "plugins/codex/skills",
  "tests/fixtures/released-stores",
];

/** Files never edited: generated outputs. */
export const EXCLUDED_FILES: ReadonlyArray<string> = [
  "docs/catalog/INDEX.md",
  "openclaw/index.js",
  "package-files.txt",
  "plugins/codex/.codexignore",
  "plugins/codex/LICENSE",
  "plugins/codex/README.md",
  "plugins/codex/SECURITY.md",
  "plugins/codex/hooks/hooks.json",
];

const SKIPPED_NAMES: ReadonlySet<string> = new Set(["node_modules", "module.json"]);

/** The codes of a directory that is not there: absent, or a file in its place. */
const MISSING_DIRECTORY: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR"]);

/**
 * Walk one directory of the reference set. Only a directory that is not
 * there is skipped; one that cannot be read (permissions, an I/O error)
 * throws, so the preflight refuses the run before any write instead of
 * leaving its files with the old path.
 */
function walk(root: string, dir: string, into: string[]): void {
  let entries;
  try {
    entries = readdirSync(join(root, ...dir.split("/")), { withFileTypes: true });
  } catch (error) {
    if (MISSING_DIRECTORY.has((error as NodeJS.ErrnoException).code ?? "")) return;
    throw error;
  }
  for (const entry of entries) {
    if (SKIPPED_NAMES.has(entry.name)) continue;
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!EXCLUDED_DIRECTORIES.includes(path)) walk(root, path, into);
    } else if (entry.isFile() && !EXCLUDED_FILES.includes(path)) {
      into.push(path);
    }
  }
}

/**
 * The candidate files of the reference set on disk, before the content
 * rules (text, no shim) are applied, sorted by code unit order.
 */
export function listReferenceCandidates(root: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (REFERENCE_ROOT_FILES.includes(entry.name)) files.push(entry.name);
    else if (entry.name.endsWith(".md") && !EXCLUDED_ROOT_MARKDOWN.has(entry.name)) {
      files.push(entry.name);
    }
  }
  for (const dir of REFERENCE_DIRECTORIES) walk(root, dir, files);
  return files.toSorted(compareCodeUnits);
}

/** Whether a path, created in memory, belongs to the reference set by location. */
export function isReferenceLocation(path: string): boolean {
  if (EXCLUDED_FILES.includes(path) || path.split("/").some((part) => SKIPPED_NAMES.has(part))) {
    return false;
  }
  if (EXCLUDED_DIRECTORIES.some((dir) => path.startsWith(`${dir}/`))) return false;
  if (!path.includes("/")) {
    return (
      REFERENCE_ROOT_FILES.includes(path) ||
      (path.endsWith(".md") && !EXCLUDED_ROOT_MARKDOWN.has(path))
    );
  }
  return REFERENCE_DIRECTORIES.some((dir) => path.startsWith(`${dir}/`));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The characters that continue a path when they stand before it. */
const PATH_BEFORE = "[A-Za-z0-9_./-]";

/**
 * A pattern that finds a repository-relative path as a whole path: not
 * preceded by a letter, digit or one of `_./-`, or preceded by `./`
 * that itself starts a path, and not followed by a letter, digit, one
 * of `_/-`, a dot followed by a letter or digit, or the escaped
 * separator `\/` a JSON string writes. A match covers the
 * path alone, so a leading `./` stays as written.
 */
export function wholePathPattern(path: string): RegExp {
  return new RegExp(
    `(?:(?<!${PATH_BEFORE})|(?<=(?<!${PATH_BEFORE})\\./))${escapeRegExp(path)}(?![A-Za-z0-9_/-]|\\.[A-Za-z0-9]|\\\\/)`,
    "g",
  );
}

/**
 * The plan sources under `src/` that a parsed file names by a string
 * literal holding the path relative to `src/`: a spelling no rewrite
 * reads, because the root it is joined to is not literal.
 */
export function sourceRelativeNames(
  sourceFile: ts.SourceFile,
  sources: ReadonlyMap<string, string>,
): string[] {
  const named = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) {
      const source = `${SOURCE_PREFIX}${node.text}`;
      if (sources.has(source)) named.add(source);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return [...named].toSorted(compareCodeUnits);
}

/** Whether a text names a path as a whole path. */
export function namesWholePath(text: string, path: string): boolean {
  return wholePathPattern(path).test(text);
}

/** One edit of a reference, with the plan source it belongs to. */
export interface ReferenceEdit extends TextEdit {
  readonly source: string;
}

/** Edits of every whole-path mention of a plan source in a text. */
export function wholePathEdits(text: string, moves: ReadonlyMap<string, string>): ReferenceEdit[] {
  const edits: ReferenceEdit[] = [];
  for (const [from, to] of moves) {
    for (const match of text.matchAll(wholePathPattern(from))) {
      edits.push({ start: match.index, end: match.index + from.length, text: to, source: from });
    }
  }
  return edits;
}

function lineAndColumn(sourceFile: ts.SourceFile, position: number): string {
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(position);
  return `${line + 1}:${character + 1}`;
}

/** The name a declaration binds, when it binds one identifier. */
function boundName(node: ts.Node): ts.Identifier | null {
  if (
    ts.isVariableDeclaration(node) ||
    ts.isParameter(node) ||
    ts.isBindingElement(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    ts.isEnumDeclaration(node) ||
    ts.isImportClause(node) ||
    ts.isImportSpecifier(node) ||
    ts.isNamespaceImport(node) ||
    ts.isImportEqualsDeclaration(node)
  ) {
    const name = node.name;
    return name !== undefined && ts.isIdentifier(name) ? name : null;
  }
  return null;
}

/**
 * Every binding of each name in a file: the literal initializer of a
 * `const` declaration, or `null` for any other binding (a parameter, a
 * `let`, an import, a declaration of another kind). A name is read only
 * when its one binding is a literal constant, whatever scope the call is in.
 */
function constLiterals(sourceFile: ts.SourceFile): Map<string, Array<ts.StringLiteralLike | null>> {
  const found = new Map<string, Array<ts.StringLiteralLike | null>>();
  const visit = (node: ts.Node): void => {
    const name = boundName(node);
    if (name !== null) {
      const list = found.get(name.text) ?? [];
      const constant =
        ts.isVariableDeclaration(node) &&
        ts.isVariableDeclarationList(node.parent) &&
        (node.parent.flags & ts.NodeFlags.Const) !== 0;
      const initializer = constant ? node.initializer : undefined;
      list.push(
        initializer !== undefined && ts.isStringLiteralLike(initializer) ? initializer : null,
      );
      found.set(name.text, list);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

/**
 * Edits of mock paths in a test file, and the locations of arguments
 * that cannot be read. A mock path is rewritten only when the file it
 * loads, the first candidate `exists` holds, is a plan source.
 */
export function mockEdits(
  path: string,
  text: string,
  moves: ReadonlyMap<string, string>,
  exists: (candidate: string) => boolean,
): { edits: ReferenceEdit[]; unreadable: string[] } {
  const edits: ReferenceEdit[] = [];
  const unreadable: string[] = [];
  // Every spelling of the call holds the member name; whitespace or a comment may stand before it.
  if (!text.includes(MOCK_MEMBER)) return { edits, unreadable };
  const sourceFile = parseSource(path, text);
  let constants: Map<string, Array<ts.StringLiteralLike | null>> | null = null;
  const consider = (literal: ts.StringLiteralLike): void => {
    if (!isRelativeSpecifier(literal.text)) return;
    const target = loadedCandidate(path, literal.text, exists);
    if (target === undefined || !moves.has(target)) return;
    const span = stringLiteralSpan(literal, sourceFile);
    const replacement = literalContent(relativeSpecifier(path, moves.get(target)!), span.quote);
    if (edits.some((edit) => edit.start === span.start)) return;
    edits.push({ ...span, text: replacement, source: target });
  };
  const visit = (node: ts.Node): void => {
    if (isMockModuleCall(node)) {
      const first = node.arguments[0];
      if (first !== undefined && ts.isStringLiteralLike(first)) {
        consider(first);
      } else if (first !== undefined && ts.isIdentifier(first)) {
        constants ??= constLiterals(sourceFile);
        const bound = constants.get(first.text);
        const only = bound?.length === 1 ? bound[0] : null;
        if (only !== null && only !== undefined) consider(only);
        else unreadable.push(`${path}:${lineAndColumn(sourceFile, first.getStart(sourceFile))}`);
      } else {
        const at = first ?? node;
        unreadable.push(`${path}:${lineAndColumn(sourceFile, at.getStart(sourceFile))}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { edits, unreadable };
}

/** Drop edits that overlap an earlier one, the longest first at one start. */
export function disjointEdits<T extends TextEdit>(edits: ReadonlyArray<T>): T[] {
  const kept: T[] = [];
  // At one start the longer edit wins: it covers the complete path, whatever order the moves came in.
  for (const edit of edits.toSorted((a, b) => a.start - b.start || b.end - a.end)) {
    const last = kept.at(-1);
    if (last !== undefined && edit.start < last.end) continue;
    kept.push(edit);
  }
  return kept;
}

/**
 * Edits of the header paths of a patch under `verification/`: a line
 * `--- a/<path>` or `+++ b/<path>` carrying a moved path. The whole
 * path pattern cannot see these, because the `/` of the prefix stands
 * before the path.
 */
export function patchHeaderEdits(
  text: string,
  moves: ReadonlyMap<string, string>,
): ReferenceEdit[] {
  const edits: ReferenceEdit[] = [];
  let lineStart = 0;
  for (const line of text.split("\n")) {
    for (const marker of ["--- a/", "+++ b/"]) {
      if (!line.startsWith(marker)) continue;
      const from = line.slice(marker.length).trimEnd();
      const to = moves.get(from);
      if (to !== undefined) {
        edits.push({
          start: lineStart + marker.length,
          end: lineStart + marker.length + from.length,
          text: to,
          source: from,
        });
      }
    }
    lineStart += line.length + 1;
  }
  return edits;
}

/** The text with every mapped whole path and patch header path replaced. */
export function mappedText(text: string, moves: ReadonlyMap<string, string>): string {
  return applyEdits(
    text,
    disjointEdits([...wholePathEdits(text, moves), ...patchHeaderEdits(text, moves)]),
  );
}

/** Whether a reference-set file, by path, is a test file whose mock arguments are read. */
export function isTestSource(path: string): boolean {
  return path.startsWith("tests/") && path.endsWith(".ts");
}

/** The candidate reference files of a workspace: those on disk plus those created in memory. */
export function referenceFiles(workspace: Workspace, onDisk: ReadonlyArray<string>): string[] {
  const all = new Set(onDisk.filter((path) => !workspace.isDeleted(path)));
  for (const path of workspace.overlayFiles()) if (isReferenceLocation(path)) all.add(path);
  return [...all].toSorted(compareCodeUnits);
}
