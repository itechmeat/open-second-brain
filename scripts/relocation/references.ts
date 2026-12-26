/**
 * References to a path that are not import edges (rule R5, design
 * Decision 4 step 4): the path written relative to the repository
 * root, matched as a whole path, in a fixed set of text files, and
 * in test files the first argument of `mock.module`.
 */

import { readdirSync } from "node:fs";
import { join, posix } from "node:path";
import ts from "typescript-api";

import { BASELINE_DIR } from "../boundaries/entries.ts";
import {
  createRequireNames,
  loadsFirstArgument,
  memberAccess,
  skipParentheses,
} from "../boundaries/imports.ts";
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
  specifierSites,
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
  "tests/fixtures/stopped-migrations",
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
 * What continues a path when it stands after it: a name, a directory, an
 * extension or the separator a JSON string writes.
 */
const PATH_AFTER = "[A-Za-z0-9_/-]|\\.[A-Za-z0-9]|\\\\/";

/** The same two tests, each at one position of a text. */
const CHARACTER_BEFORE = new RegExp(PATH_BEFORE, "y");
const CHARACTER_AFTER = new RegExp(PATH_AFTER, "y");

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
    `(?:(?<!${PATH_BEFORE})|(?<=(?<!${PATH_BEFORE})\\./))${escapeRegExp(path)}(?!${PATH_AFTER})`,
    "g",
  );
}

/** The length of the `//` or `/*` that opens a comment token. */
const COMMENT_OPEN_LENGTH = 2;

/** The closing delimiter of a block comment. */
const BLOCK_COMMENT_CLOSE = "*/";

/** What replaces a masked string literal in the raw text of a JSON file. */
const MASK = " ";

/** The kinds of template token a stray backtick opens in a JSON text. */
const TEMPLATE_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
]);

/** The text a template token holds, without the backticks or braces that delimit it. */
function templateText(token: string): string {
  const start = token.startsWith("`") ? 1 : 0;
  let end = token.length;
  if (token.endsWith("${")) end -= 2;
  else if (token.endsWith("`")) end -= 1;
  return token.slice(start, end);
}

/**
 * The texts of a JSON document that may name a path: the decoded values
 * of its strings, the text of its comments without their delimiters,
 * and its raw text with every string literal masked out. An escaped
 * separator is read from the decoded string, a comment is not hidden
 * by its delimiters, and unquoted text is still checked.
 */
function jsonReferenceTexts(text: string): string[] {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    false,
    ts.LanguageVariant.Standard,
    text,
  );
  const texts: string[] = [];
  const strings: Array<{ readonly start: number; readonly end: number }> = [];
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    if (kind === ts.SyntaxKind.StringLiteral) {
      texts.push(scanner.getTokenValue());
      strings.push({ start: scanner.getTokenStart(), end: scanner.getTokenEnd() });
      continue;
    }
    if (TEMPLATE_KINDS.has(kind)) {
      texts.push(...jsonReferenceTexts(templateText(scanner.getTokenText())));
      strings.push({ start: scanner.getTokenStart(), end: scanner.getTokenEnd() });
      continue;
    }
    if (
      kind !== ts.SyntaxKind.SingleLineCommentTrivia &&
      kind !== ts.SyntaxKind.MultiLineCommentTrivia
    ) {
      continue;
    }
    const comment = scanner.getTokenText();
    if (kind === ts.SyntaxKind.SingleLineCommentTrivia)
      texts.push(comment.slice(COMMENT_OPEN_LENGTH));
    else if (comment.endsWith(BLOCK_COMMENT_CLOSE)) {
      texts.push(comment.slice(COMMENT_OPEN_LENGTH, -BLOCK_COMMENT_CLOSE.length));
    } else texts.push(comment.slice(COMMENT_OPEN_LENGTH));
  }
  const raw: string[] = [];
  let cursor = 0;
  for (const span of strings) {
    raw.push(text.slice(cursor, span.start), MASK);
    cursor = span.end;
  }
  raw.push(text.slice(cursor));
  texts.push(raw.join(""));
  return texts;
}

/**
 * The directories of `directories` that `text` names as a whole path, by
 * the rule of the whole-path pattern, with or without one trailing `/`;
 * a path below one of them does not name it. A `.json` file tests the
 * decoded values of its strings, the text of its comments and its raw
 * text outside strings.
 */
export function namedDirectories(
  text: string,
  directories: ReadonlyArray<string>,
  path: string,
): string[] {
  if (directories.length === 0) return [];
  const alternatives = directories
    .toSorted((a, b) => b.length - a.length || compareCodeUnits(a, b))
    .map(escapeRegExp)
    .join("|");
  const pattern = new RegExp(
    `(?:(?<!${PATH_BEFORE})|(?<=(?<!${PATH_BEFORE})\\./))(${alternatives})/?(?!${PATH_AFTER})`,
    "g",
  );
  const named = new Set<string>();
  const sources = path.endsWith(".json") ? jsonReferenceTexts(text) : [text];
  for (const source of sources) {
    for (const match of source.matchAll(pattern)) named.add(match[1]!);
  }
  return [...named].toSorted(compareCodeUnits);
}

/** Whether the character at `index` of `text` continues a path that stands before it. */
function continuesBefore(text: string, index: number): boolean {
  CHARACTER_BEFORE.lastIndex = index;
  return CHARACTER_BEFORE.test(text);
}

/** Whether a whole path starts at `index` of `text`, by the rule of the whole-path pattern. */
function startsPath(text: string, index: number): boolean {
  if (index === 0 || !continuesBefore(text, index - 1)) return true;
  // A `./` stands before a path when no path character stands before the dot.
  return (
    text[index - 2] === "." &&
    text[index - 1] === "/" &&
    (index === 2 || !continuesBefore(text, index - 3))
  );
}

/** Whether a whole path ends at `index` of `text`, by the rule of the whole-path pattern. */
function endsPath(text: string, index: number): boolean {
  if (index === text.length) return true;
  CHARACTER_AFTER.lastIndex = index;
  return !CHARACTER_AFTER.test(text);
}

/** A part of a text between two positions that is a whole path. */
export interface WholePathSpan {
  readonly start: number;
  readonly end: number;
}

/**
 * Every span of `text` that is a whole path, by the rule the whole-path
 * pattern holds a reference file to: a path starts at the text or after
 * a character that does not continue a path, a `./` that starts one
 * included, and ends at the text or before a character that does not
 * continue one. A fragment, a query, a line number, more text after a
 * path or other text before it does not hide it; a longer path, another
 * extension or a name that starts with it does not pass for it. At a
 * start the longest span comes first, and a span longer than `longest`
 * is left out.
 */
export function wholePathSpans(text: string, longest: number = text.length): WholePathSpan[] {
  const starts: number[] = [];
  const ends: number[] = [];
  for (let index = 0; index <= text.length; index += 1) {
    if (startsPath(text, index)) starts.push(index);
    if (index > 0 && endsPath(text, index)) ends.push(index);
  }
  const spans: WholePathSpan[] = [];
  let upper = 0;
  for (const start of starts) {
    while (upper < ends.length && ends[upper]! <= start + longest) upper += 1;
    for (let position = upper - 1; position >= 0; position -= 1) {
      const end = ends[position]!;
      if (end <= start) break;
      spans.push({ start, end });
    }
  }
  return spans;
}

/**
 * A test for whether a span lies strictly inside one of `outers`: an
 * outer that starts before it and ends at or after it, or one that shares
 * its start and ends after it. Starts are indexed once, so each query
 * takes logarithmic time instead of scanning every outer.
 */
function strictContainment(outers: ReadonlyArray<WholePathSpan>): (span: WholePathSpan) => boolean {
  if (outers.length === 0) return () => false;
  const maxEndAtStart = new Map<number, number>();
  for (const outer of outers) {
    const known = maxEndAtStart.get(outer.start);
    maxEndAtStart.set(outer.start, known === undefined ? outer.end : Math.max(known, outer.end));
  }
  const starts = [...maxEndAtStart.keys()].toSorted((a, b) => a - b);
  const prefixMaxEnds: number[] = [];
  let running = -1;
  for (const start of starts) {
    running = Math.max(running, maxEndAtStart.get(start)!);
    prefixMaxEnds.push(running);
  }
  return ({ start, end }) => {
    let low = 0;
    let high = starts.length - 1;
    let found = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (starts[middle]! <= start) {
        found = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    if (found < 0) return false;
    if (starts[found]! < start) return prefixMaxEnds[found]! >= end;
    const earlier = found > 0 ? prefixMaxEnds[found - 1]! : -1;
    return earlier >= end || maxEndAtStart.get(start)! > end;
  };
}

/**
 * The spans of `text` that name one of `names` as a whole path. A span
 * strictly inside a longer whole path whose text is in `complete` is left
 * out: a destination that holds an old path as its prefix, such as a new
 * name with more words after it, is complete and already updated, while a
 * separate old-path occurrence elsewhere in the text is still found.
 */
export function namedWholePathSpans(
  text: string,
  longest: number,
  names: ReadonlySet<string>,
  complete: ReadonlySet<string>,
): WholePathSpan[] {
  const spans = wholePathSpans(text, longest);
  const completions = spans.filter((span) => complete.has(text.slice(span.start, span.end)));
  const inside = strictContainment(completions);
  return spans.filter((span) => names.has(text.slice(span.start, span.end)) && !inside(span));
}

/**
 * Every start of `text` that is a whole path, the longest first: what a
 * literal that begins with a path may name.
 */
export function wholePathHeads(text: string): string[] {
  const heads: string[] = [];
  for (let end = text.length; end > 0; end -= 1) {
    if (endsPath(text, end)) heads.push(text.slice(0, end));
  }
  return heads;
}

/** The members of `import.meta` that hold the importing file's location. */
const FILE_LOCATION_MEMBERS: ReadonlySet<string> = new Set(["url", "filename", "path"]);

/** The global that holds the path of the importing file. */
const FILE_PATH_GLOBAL = "__filename";

/** The URL constructor and the path functions that round-trip the importing file's location. */
const URL_CONSTRUCTOR = "URL";
const FILE_LOCATION_WRAPPERS: ReadonlySet<string> = new Set(["fileURLToPath", "pathToFileURL"]);

/** Whether a meta property is `import.meta`. */
function isImportMeta(node: ts.Expression): boolean {
  return (
    ts.isMetaProperty(node) &&
    node.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.name.text === "meta"
  );
}

/** Whether an expression, parentheses looked through, is the importing file's location. */
function isImportingFileLocation(node: ts.Expression): boolean {
  const expression = skipParentheses(node);
  if (ts.isIdentifier(expression)) return expression.text === FILE_PATH_GLOBAL;
  const member = memberAccess(expression);
  if (member !== null && isImportMeta(member.object)) {
    return FILE_LOCATION_MEMBERS.has(member.name);
  }
  if (ts.isNewExpression(expression)) {
    const args = expression.arguments;
    if (args?.length !== 1) return false;
    const callee = skipParentheses(expression.expression);
    return (
      ts.isIdentifier(callee) &&
      callee.text === URL_CONSTRUCTOR &&
      isImportingFileLocation(args[0]!)
    );
  }
  if (ts.isCallExpression(expression) && expression.arguments.length === 1) {
    const callee = skipParentheses(expression.expression);
    const name = ts.isIdentifier(callee) ? callee.text : memberAccess(callee)?.name;
    return (
      name !== undefined &&
      FILE_LOCATION_WRAPPERS.has(name) &&
      isImportingFileLocation(expression.arguments[0]!)
    );
  }
  return false;
}

/**
 * The plan sources under `src/` that a parsed file names by a string
 * literal holding the path relative to `src/`: a spelling no rewrite
 * reads, because the root it is joined to is not literal. The path is
 * read as a whole path, as a reference file reads it, so a fragment, a
 * line number, a query, more text after it or other text before it does
 * not hide it. A specifier of an import edge or of an alternate loading
 * form after `./` that names, relative to the file at `path`, a file
 * `isFile` holds and the plan does not move is that file: a relative
 * specifier of a sibling, not a name relative to `src/`. Any other
 * literal is read relative to `src/`.
 */
export function sourceRelativeNames(
  path: string,
  sourceFile: ts.SourceFile,
  sources: ReadonlyMap<string, string>,
  isFile: (candidate: string) => boolean,
): string[] {
  const names = new Set<string>();
  const complete = new Set<string>();
  let longest = 0;
  for (const [from, to] of sources) {
    if (from.startsWith(SOURCE_PREFIX)) {
      const name = from.slice(SOURCE_PREFIX.length);
      names.add(name);
      longest = Math.max(longest, name.length);
    }
    if (to.startsWith(SOURCE_PREFIX)) {
      const name = to.slice(SOURCE_PREFIX.length);
      complete.add(name);
      longest = Math.max(longest, name.length);
    }
  }
  const named = new Set<string>();
  const directory = posix.dirname(path);
  const specifierStarts = new Set(specifierSites(sourceFile).map((site) => site.start));
  const creators = createRequireNames(sourceFile);
  const isSpecifier = (node: ts.StringLiteralLike): boolean => {
    if (specifierStarts.has(node.getStart(sourceFile) + 1)) return true;
    const call = node.parent;
    if (
      !ts.isStringLiteral(node) ||
      !ts.isCallExpression(call) ||
      call.arguments[0] !== node ||
      !loadsFirstArgument(call, creators)
    ) {
      return false;
    }
    const callee = skipParentheses(call.expression);
    if (!ts.isCallExpression(callee)) return true;
    const base = callee.arguments[0];
    return base !== undefined && isImportingFileLocation(base);
  };
  const unmovedSibling = (
    node: ts.StringLiteralLike,
    text: string,
    start: number,
    end: number,
  ): boolean => {
    if (!isSpecifier(node)) return false;
    if (start < 2 || text.slice(start - 2, start) !== "./") return false;
    const sibling = posix.join(directory, text.slice(start, end));
    return !sources.has(sibling) && isFile(sibling);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) {
      const text = node.text;
      for (const { start, end } of namedWholePathSpans(text, longest, names, complete)) {
        if (unmovedSibling(node, text, start, end)) continue;
        named.add(`${SOURCE_PREFIX}${text.slice(start, end)}`);
      }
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

/** A stretch of the characters a path is written with, all of `PATH_BEFORE`. */
const PATH_STRETCH = /[A-Za-z0-9_./-]+/g;
const PATH_ONLY = /^[A-Za-z0-9_./-]+$/;

/**
 * Finds which of `paths` a text names as whole paths, with the answer of
 * `namesWholePath` for each. The text is read once whatever the number
 * of paths: a whole path starts where a stretch of path characters
 * starts, or behind the `./` that starts one, and ends where
 * `PATH_AFTER` allows it. A path with any other character is looked for
 * by its pattern.
 */
export function wholePathFinder(paths: Iterable<string>): (text: string) => Set<string> {
  const plain = new Set<string>();
  const patterns: Array<readonly [string, RegExp]> = [];
  for (const path of new Set(paths)) {
    if (PATH_ONLY.test(path)) plain.add(path);
    else patterns.push([path, wholePathPattern(path)]);
  }
  const longest = Math.max(0, ...[...plain].map((path) => path.length));
  return (text) => {
    const named = new Set<string>();
    const consider = (start: number, end: number): void => {
      if (end <= start || end - start > longest) return;
      CHARACTER_AFTER.lastIndex = end;
      if (CHARACTER_AFTER.test(text)) return;
      const path = text.slice(start, end);
      if (plain.has(path)) named.add(path);
    };
    for (const match of text.matchAll(PATH_STRETCH)) {
      const stretch = match[0];
      const from = match.index;
      for (const lead of stretch.startsWith("./") ? [0, 2] : [0]) {
        // Inside a stretch only a dot can stand behind a whole path.
        for (let dot = stretch.indexOf(".", lead); dot >= 0; dot = stretch.indexOf(".", dot + 1)) {
          consider(from + lead, from + dot);
        }
        consider(from + lead, from + stretch.length);
      }
    }
    for (const [path, pattern] of patterns) {
      pattern.lastIndex = 0;
      if (pattern.test(text)) named.add(path);
    }
    return named;
  };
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
  if (edits.length === 0) return edits;
  const completions: WholePathSpan[] = [];
  for (const destination of new Set(moves.values())) {
    for (const match of text.matchAll(wholePathPattern(destination))) {
      completions.push({ start: match.index, end: match.index + destination.length });
    }
  }
  const inside = strictContainment(completions);
  return edits.filter((edit) => !inside(edit));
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
