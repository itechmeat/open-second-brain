/**
 * The staged half of the direct relocation: require() sites, moved
 * bytes, prefix lines and the staged stale and graph checks
 * (design Decision 5, steps 9 and 7).
 */

import { readdirSync } from "node:fs";
import { join } from "node:path";
import { dirname as posixDirname, join as posixJoin } from "node:path/posix";
import ts from "typescript-api";

import { PERMITTED } from "../boundaries/allow.ts";
import { isFlatRootFile, type Catalogue } from "../boundaries/catalogue.ts";
import {
  createRequireNames,
  loadsFirstArgument,
  rawImportOf,
  skipParentheses,
} from "../boundaries/imports.ts";
import { isRelativeSpecifier, resolveSpecifier } from "../boundaries/resolve.ts";
import type { EdgeKind, ImportForm } from "../boundaries/types.ts";
import { SOURCE_PREFIX, unitOf } from "../boundaries/units.ts";
import { CLAIMED_FORM, REMOVED_FORM, UNASSIGNED_FORM, ownerForm } from "../boundaries/until.ts";
import type { TreeFacts } from "./classify.ts";
import { wholePathHeads } from "./references.ts";
import { StepLog } from "./steps.ts";
import {
  applyEdits,
  literalContent,
  moduleCandidates,
  parseSource,
  relativeSpecifier,
  resolvedPath,
  specifierSites,
  stringLiteralSpan,
  type SpecifierSite,
  type TextEdit,
} from "./syntax.ts";
import {
  compareCodeUnits,
  sortedUnique,
  type DirectPlan,
  type Move,
  type Refusal,
} from "./types.ts";
import { bytesOf, isShimBytes, textOf, Workspace } from "./workspace.ts";

/** The final place of a path or of the directory above moved files under it. */
export function mappedPath(path: string, targetsAll: ReadonlyMap<string, string>): string {
  const direct = targetsAll.get(path);
  if (direct !== undefined) return direct;
  for (const [from, to] of [...targetsAll.entries()].toSorted((a, b) =>
    compareCodeUnits(a[0], b[0]),
  )) {
    if (from.startsWith(`${path}/`)) {
      return to.slice(0, to.length - (from.length - path.length));
    }
  }
  return path;
}

/** The literal specifiers of the alternate loading forms of rule L1. */
export function requireSites(sourceFile: ts.SourceFile): SpecifierSite[] {
  const sites: SpecifierSite[] = [];
  const creators = createRequireNames(sourceFile);
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && loadsFirstArgument(node, creators)) {
      const first = node.arguments[0];
      if (first !== undefined && ts.isStringLiteral(first)) {
        sites.push({ node, specifier: first.text, ...stringLiteralSpan(first, sourceFile) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sites;
}

/** The path a relative specifier names, with the extension the targets carry tried after it. */
export function resolvedLoose(
  from: string,
  specifier: string,
  targets: ReadonlyMap<string, string>,
  workspace?: Workspace,
): string | null {
  const resolved = resolvedPath(from, specifier);
  if (resolved === null) return null;
  for (const candidate of [resolved, `${resolved}.ts`, `${resolved}/index.ts`]) {
    if (targets.has(candidate)) return candidate;
    if (workspace !== undefined && workspace.diskKind(candidate) === "file") return candidate;
  }
  return resolved;
}

type MovedBytes = { bytes: Uint8Array } | { unresolved: string } | { notText: true };

/** The bytes of a moved file: relative specifiers and require()s resolved as before. */
export function directMovedBytes(
  workspace: Workspace,
  targets: ReadonlyMap<string, string>,
  move: Move,
): MovedBytes {
  const source = workspace.original(move.from)!;
  const text = textOf(source);
  if (text === null) return { notText: true };
  const sourceFile = parseSource(move.from, text);
  const edits: TextEdit[] = [];
  const consider = (site: SpecifierSite): MovedBytes | null => {
    if (!isRelativeSpecifier(site.specifier)) return null;
    const target = resolvedLoose(move.from, site.specifier, targets, workspace);
    if (target === null) return { unresolved: site.specifier };
    if (!targets.has(target) && workspace.diskKind(target) !== "file") {
      return { unresolved: site.specifier };
    }
    const final = targets.get(target) ?? target;
    const specifier = relativeSpecifier(move.to, final);
    if (specifier !== site.specifier) {
      edits.push({ start: site.start, end: site.end, text: literalContent(specifier, site.quote) });
    }
    return null;
  };
  for (const site of specifierSites(sourceFile)) {
    const failed = consider(site);
    if (failed !== null) return failed;
  }
  for (const site of requireSites(sourceFile)) {
    const failed = consider(site);
    if (failed !== null) return failed;
  }
  return { bytes: edits.length === 0 ? source : bytesOf(applyEdits(text, edits)) };
}

export function writeEdited(
  workspace: Workspace,
  log: StepLog,
  path: string,
  text: string,
  edits: ReadonlyArray<TextEdit & { readonly source: string }>,
): void {
  const changed = edits.filter((edit) => text.slice(edit.start, edit.end) !== edit.text);
  if (changed.length === 0) return;
  workspace.write(path, bytesOf(applyEdits(text, changed)));
  const bySource = new Map<string, number>();
  for (const edit of changed) bySource.set(edit.source, (bySource.get(edit.source) ?? 0) + 1);
  for (const [source, count] of bySource) log.count(path, count, source);
}

function walkTs(root: string, tops: ReadonlyArray<string>): string[] {
  const files: string[] = [];
  const walkLocal = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(join(root, ...dir.split("/").filter((part) => part !== "")), {
        withFileTypes: true,
      });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) walkLocal(path);
      else if (entry.isFile() && entry.name.endsWith(".ts")) files.push(path);
    }
  };
  for (const top of tops) walkLocal(top);
  return files.toSorted(compareCodeUnits);
}

/** Every `.ts` file below `root`, node_modules and `.git` aside, sorted. */
export function walkAllTs(root: string): string[] {
  return walkTs(root, [""]);
}

/** The top directories whose code may import, require or mock a moved file. */
export const CODE_ROOTS: ReadonlyArray<string> = ["src", "tests", "scripts", "hooks", "plugins"];

/** Every `.ts` file below `root` under the given top directories, sorted. */
export function walkTopTs(root: string, tops: ReadonlyArray<string>): string[] {
  return walkTs(root, tops);
}

/** The planned owner of one path under a catalogue, by the rule of `plannedModules`. */
export function ownerOfPath(
  path: string,
  catalogue: Catalogue,
  claimant: (candidate: string) => { readonly name: string } | null,
): string | undefined {
  if (isFlatRootFile(path)) return claimant(path)?.name;
  let unit: string | null = null;
  try {
    unit = unitOf(path);
  } catch {
    return undefined;
  }
  if (unit === null) return undefined;
  return catalogue.modules.find((row) => row.name === unit || row.units.includes(unit))?.name;
}

/** The `until` form of M1 for a re-keyed entry, or `null` when the module has no row. */
export function untilFor(
  module: string,
  newPath: string,
  catalogue: Catalogue,
  claimant: (candidate: string) => { readonly name: string } | null,
): string | null {
  const rows = catalogue.modules;
  const own = rows.findIndex((row) => row.name === module);
  if (own < 0) return null;
  const owner = ownerOfPath(newPath, catalogue, claimant);
  if (owner === undefined) return UNASSIGNED_FORM;
  if (owner === module) return CLAIMED_FORM;
  const index = rows.findIndex((row) => row.name === owner);
  const permitted = PERMITTED[rows[own]!.layer].has(rows[index]!.layer) && index < own;
  return permitted ? ownerForm(owner) : REMOVED_FORM;
}

/** The members of `import.meta` and the global that hold the directory of the file. */
const FILE_DIRECTORY_MEMBERS: ReadonlySet<string> = new Set(["dir", "dirname"]);
const FILE_DIRECTORY_GLOBAL = "__dirname";
/** The members of `import.meta` and the global that hold the path of the file. */
const FILE_PATH_MEMBERS: ReadonlySet<string> = new Set(["path", "filename"]);
const FILE_PATH_GLOBAL = "__filename";
/** The member of `import.meta` that holds the URL of the file. */
const FILE_URL_MEMBERS: ReadonlySet<string> = new Set(["url"]);
const DIRNAME = "dirname";
const FILE_URL_TO_PATH = "fileURLToPath";

/** The modules whose function of a name surely reads the location of the file. */
const LOCATION_MODULES: Readonly<Record<string, ReadonlySet<string>>> = {
  [DIRNAME]: new Set(["node:path", "path"]),
  [FILE_URL_TO_PATH]: new Set(["node:url", "url"]),
};

/** The imported member name a default import or a `default as` binding carries. */
const DEFAULT_IMPORT_MEMBER = "default";

/** One import binding: the module it names and the member it takes, `null` for the module itself. */
interface ImportBinding {
  readonly module: string;
  readonly member: string | null;
}

/** The bindings of a file that decide whether a name names its location. */
interface FileBindings {
  readonly counts: ReadonlyMap<string, number>;
  readonly assigned: ReadonlySet<string>;
  readonly imports: ReadonlyMap<string, ImportBinding>;
}

/**
 * What an expression, parentheses looked through, may hold of the
 * location of the file: surely, possibly (read both ways), or not.
 */
type FileReading = "file" | "maybe-file" | "other";

/** The weaker of two readings that must both hold. */
function bothReadings(first: FileReading, second: FileReading): FileReading {
  if (first === "other" || second === "other") return "other";
  return first === "file" && second === "file" ? "file" : "maybe-file";
}

/** Whether a name is left to the global scope of the file. */
function isGlobalName(name: string, bindings: FileBindings): boolean {
  return !bindings.counts.has(name) && !bindings.assigned.has(name);
}

/**
 * How a callee name resolves to the location function `name`, called
 * directly or, with `asModule`, as the object of a member call. A single
 * import of the function, under any local name, or of the whole module
 * for a member call, from a module that surely holds it, and a global
 * name, resolve to it surely. Any other binding (a module that may
 * re-export it or holds it only for POSIX paths, a local declaration, an
 * assignment, an import of another member, a name declared more than
 * once) may hold it, and the call is read both ways.
 */
function calleeReading(
  local: string,
  name: string,
  asModule: boolean,
  bindings: FileBindings,
): FileReading {
  const imported = bindings.imports.get(local);
  if (imported !== undefined && bindings.counts.get(local) === 1) {
    const sure = LOCATION_MODULES[name]?.has(imported.module) === true;
    const expected = asModule ? null : name;
    return sure && imported.member === expected ? "file" : "maybe-file";
  }
  return isGlobalName(local, bindings) ? "file" : "maybe-file";
}

/** How a one-argument call of `name` resolves to its location function. */
function callReading(node: ts.Expression, name: string, bindings: FileBindings): FileReading {
  if (!ts.isCallExpression(node) || node.arguments.length !== 1) return "other";
  if (LOCATION_MODULES[name] === undefined) return "other";
  const callee = skipParentheses(node.expression);
  if (ts.isIdentifier(callee)) {
    if (callee.text === name) return calleeReading(name, name, false, bindings);
    const imported = bindings.imports.get(callee.text);
    return imported?.member === name ? calleeReading(callee.text, name, false, bindings) : "other";
  }
  if (ts.isPropertyAccessExpression(callee) && callee.name.text === name) {
    const object = skipParentheses(callee.expression);
    // A member of a member, such as `path.posix.dirname`, is not resolved
    // and may be the location function.
    return ts.isIdentifier(object)
      ? calleeReading(object.text, name, true, bindings)
      : "maybe-file";
  }
  return "other";
}

function isImportMetaMember(node: ts.Expression, members: ReadonlySet<string>): boolean {
  return (
    ts.isPropertyAccessExpression(node) &&
    members.has(node.name.text) &&
    ts.isMetaProperty(node.expression) &&
    node.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.expression.name.text === "meta"
  );
}

/**
 * How an expression, parentheses looked through, holds the path of the
 * file: `import.meta.path`, `import.meta.filename`, `__filename` or
 * `fileURLToPath(import.meta.url)`. A `__filename` the file declares or
 * assigns, or a call that may not be the URL function, may hold another
 * path.
 */
function filePathReading(node: ts.Expression, bindings: FileBindings): FileReading {
  const expression = skipParentheses(node);
  if (ts.isIdentifier(expression)) {
    if (expression.text !== FILE_PATH_GLOBAL) return "other";
    return isGlobalName(FILE_PATH_GLOBAL, bindings) ? "file" : "maybe-file";
  }
  if (isImportMetaMember(expression, FILE_PATH_MEMBERS)) return "file";
  const reading = callReading(expression, FILE_URL_TO_PATH, bindings);
  if (reading === "other" || !ts.isCallExpression(expression)) return "other";
  return isImportMetaMember(skipParentheses(expression.arguments[0]!), FILE_URL_MEMBERS)
    ? reading
    : "other";
}

/**
 * What an expression may hold as the directory of the file: `import.meta.dir`,
 * `import.meta.dirname`, `__dirname`, `dirname` of the path of the file, or
 * a name bound to one of them. A `dirname` or a path of the file that is
 * only possibly the location one is read both ways.
 */
function fileDirectoryKind(
  node: ts.Expression,
  bound: ReadonlySet<string>,
  bindings: FileBindings,
): FileReading {
  const expression = skipParentheses(node);
  if (ts.isIdentifier(expression)) return bound.has(expression.text) ? "file" : "other";
  if (isImportMetaMember(expression, FILE_DIRECTORY_MEMBERS)) return "file";
  const reading = callReading(expression, DIRNAME, bindings);
  if (reading === "other" || !ts.isCallExpression(expression)) return "other";
  return bothReadings(reading, filePathReading(expression.arguments[0]!, bindings));
}

/** The import binding of each local name of a file. */
function importedModules(sourceFile: ts.SourceFile): Map<string, ImportBinding> {
  const imports = new Map<string, ImportBinding>();
  const bind = (
    name: ts.Identifier,
    specifier: ts.Expression | undefined,
    member: string | null,
  ): void => {
    if (specifier !== undefined && ts.isStringLiteralLike(specifier)) {
      const normalized = member === DEFAULT_IMPORT_MEMBER ? null : member;
      imports.set(name.text, { module: specifier.text, member: normalized });
    }
  };
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (clause === undefined) continue;
      if (clause.name !== undefined) bind(clause.name, statement.moduleSpecifier, null);
      const bindings = clause.namedBindings;
      if (bindings === undefined) continue;
      if (ts.isNamespaceImport(bindings)) bind(bindings.name, statement.moduleSpecifier, null);
      else {
        for (const element of bindings.elements) {
          const member = (element.propertyName ?? element.name).text;
          bind(element.name, statement.moduleSpecifier, member);
        }
      }
    } else if (
      ts.isImportEqualsDeclaration(statement) &&
      ts.isExternalModuleReference(statement.moduleReference)
    ) {
      bind(statement.name, statement.moduleReference.expression, null);
    }
  }
  return imports;
}

/**
 * What the argument before a literal run of a `join` call is: the
 * directory of the file, a name that may hold it in one place and another
 * directory in another, or anything else.
 */
type JoinBase = "file" | "maybe-file" | "other";

/** One literal run of a `join` call: its segments and the base before it. */
interface JoinRun {
  readonly segments: ReadonlyArray<string>;
  readonly base: JoinBase;
}

/** One argument of a `join` call: its string values and the name they come from. */
interface JoinArgument {
  readonly values: ReadonlyArray<string>;
  readonly name: string | null;
}

/** How often each name is declared in a file, by any declaration that binds one name. */
function declarationCounts(sourceFile: ts.SourceFile): Map<string, number> {
  const counts = new Map<string, number>();
  const visit = (node: ts.Node): void => {
    const name = (node as { readonly name?: ts.Node }).name;
    if (
      name !== undefined &&
      ts.isIdentifier(name) &&
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isBindingElement(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isClassDeclaration(node) ||
        ts.isClassExpression(node) ||
        ts.isImportClause(node) ||
        ts.isImportSpecifier(node) ||
        ts.isNamespaceImport(node) ||
        ts.isImportEqualsDeclaration(node))
    ) {
      counts.set(name.text, (counts.get(name.text) ?? 0) + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return counts;
}

/** A leading run of `.` or `..` path segments in a joined path. */
const LEADING_DOT_SEGMENTS = /^(?:\.\.?\/)+/;

/** The most join runs one call expands to through its multi-valued names. */
const MAX_JOIN_RUNS = 64;

/** The error of a join call whose readings expand past the run limit, at its source location. */
export class JoinRunLimitError extends Error {
  constructor(
    readonly path: string,
    readonly line: number,
    readonly character: number,
    readonly limit: number,
  ) {
    super(`relocation: join at ${path}:${line}:${character} expands past ${limit} runs`);
  }
}

/** Whether a variable declaration is a `const`, which no assignment can change. */
function isConstDeclaration(node: ts.VariableDeclaration): boolean {
  return (
    ts.isVariableDeclarationList(node.parent) && (node.parent.flags & ts.NodeFlags.Const) !== 0
  );
}

function joinRuns(sourceFile: ts.SourceFile): JoinRun[] {
  // A name may hold more than one string through declarations in different
  // scopes; each value is read, so a later declaration never hides an
  // earlier one.
  const constants = new Map<string, string[]>();
  // A name holds the directory of the file only when the file declares it
  // once, as a `const`. A name that is given the directory of the file in
  // one place but is shadowed or reassigned may hold it, and its runs are
  // read both ways.
  const counts = declarationCounts(sourceFile);
  const fileDirectories = new Set<string>();
  const possibleFileDirectories = new Set<string>();
  const assigned = new Set<string>();
  const imports = importedModules(sourceFile);
  const declarations: ts.VariableDeclaration[] = [];
  const assignments: Array<{ readonly name: string; readonly value: ts.Expression }> = [];
  const collect = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left)
    ) {
      assigned.add(node.left.text);
      assignments.push({ name: node.left.text, value: node.right });
    }
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer !== undefined &&
      node.name !== undefined &&
      ts.isIdentifier(node.name)
    ) {
      declarations.push(node);
      if (ts.isStringLiteralLike(node.initializer)) {
        const values = constants.get(node.name.text) ?? [];
        if (!values.includes(node.initializer.text)) values.push(node.initializer.text);
        constants.set(node.name.text, values);
      }
    }
    ts.forEachChild(node, collect);
  };
  collect(sourceFile);
  const bindings: FileBindings = { counts, assigned, imports };
  const addPossible = (name: string): boolean => {
    if (possibleFileDirectories.has(name)) return false;
    possibleFileDirectories.add(name);
    return true;
  };
  const addFile = (name: string): boolean => {
    const changed = addPossible(name);
    if (fileDirectories.has(name)) return changed;
    fileDirectories.add(name);
    return true;
  };
  // The global `__dirname` is the directory of the file; a local binding
  // of the same name may hold another directory, so its runs are read both
  // ways unless a `const` proves it holds the file directory.
  if (counts.has(FILE_DIRECTORY_GLOBAL) || assigned.has(FILE_DIRECTORY_GLOBAL)) {
    addPossible(FILE_DIRECTORY_GLOBAL);
  } else {
    addFile(FILE_DIRECTORY_GLOBAL);
  }
  // Assignments may stand before the declaration they read, and aliases
  // may chain, so resolve the relationships until they settle.
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of declarations) {
      if (node.name === undefined || !ts.isIdentifier(node.name)) continue;
      if (node.initializer === undefined || ts.isStringLiteralLike(node.initializer)) continue;
      const name = node.name.text;
      if (
        fileDirectoryKind(node.initializer, possibleFileDirectories, bindings) !== "other" &&
        addPossible(name)
      ) {
        changed = true;
      }
      if (
        counts.get(name) === 1 &&
        isConstDeclaration(node) &&
        fileDirectoryKind(node.initializer, fileDirectories, bindings) === "file" &&
        addFile(name)
      ) {
        changed = true;
      }
    }
    for (const assignment of assignments) {
      if (fileDirectoryKind(assignment.value, possibleFileDirectories, bindings) !== "other") {
        if (addPossible(assignment.name)) changed = true;
      }
    }
  }
  const argumentOf = (node: ts.Node): JoinArgument | null => {
    if (ts.isStringLiteralLike(node)) return { values: [node.text], name: null };
    if (ts.isIdentifier(node)) {
      const values = constants.get(node.text);
      return values === undefined ? null : { values, name: node.text };
    }
    return null;
  };
  const baseOf = (before: ts.Expression | undefined): JoinBase => {
    if (before === undefined) return "other";
    if (fileDirectoryKind(before, fileDirectories, bindings) === "file") return "file";
    if (fileDirectoryKind(before, possibleFileDirectories, bindings) !== "other") {
      return "maybe-file";
    }
    return "other";
  };
  const out: JoinRun[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = skipParentheses(node.expression);
      const isJoin =
        (ts.isIdentifier(callee) && callee.text === "join") ||
        (ts.isPropertyAccessExpression(callee) && callee.name.text === "join");
      if (isJoin && node.arguments.length > 0) {
        const parts = node.arguments.map(argumentOf);
        const first = parts.findIndex((part) => part !== null);
        if (first >= 0) {
          let end = first;
          while (end < parts.length && parts[end] !== null) end += 1;
          // Every name that has a string value and may hold the directory
          // of the file is read both as a literal segment and as the base
          // of the run after it.
          const starts = [first];
          for (let index = first; index + 1 < end; index += 1) {
            const part = parts[index]!;
            if (part.name !== null && possibleFileDirectories.has(part.name)) {
              starts.push(index + 1);
            }
          }
          let totalRuns = 0;
          for (const start of starts) {
            const choices = new Map<string, ReadonlyArray<string>>();
            let count = 1;
            for (let index = start; index < end; index += 1) {
              const part = parts[index]!;
              if (part.name === null || choices.has(part.name)) continue;
              choices.set(part.name, part.values);
              count *= part.values.length;
            }
            totalRuns += count;
            if (totalRuns > MAX_JOIN_RUNS) {
              const { line, character } = sourceFile.getLineAndCharacterOfPosition(
                node.getStart(sourceFile),
              );
              throw new JoinRunLimitError(
                sourceFile.fileName,
                line + 1,
                character + 1,
                MAX_JOIN_RUNS,
              );
            }
            let assignments: Array<Map<string, string>> = [new Map()];
            for (const [name, values] of choices) {
              const next: Array<Map<string, string>> = [];
              for (const assignment of assignments) {
                for (const value of values) {
                  const chosen = new Map(assignment);
                  chosen.set(name, value);
                  next.push(chosen);
                }
              }
              assignments = next;
            }
            const base = baseOf(start > 0 ? node.arguments[start - 1] : undefined);
            for (const assignment of assignments) {
              const segments = parts
                .slice(start, end)
                .map((part) =>
                  part!.name === null ? part!.values[0]! : assignment.get(part!.name)!,
                );
              if (segments.length > 0) out.push({ segments, base });
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return out;
}

/**
 * The paths that `join` calls of a file assemble from literal segments:
 * leading non-literal arguments (a repository root, a file directory)
 * are skipped with any leading `.` or `..` segments, and the
 * consecutive literal run from the first literal argument is joined.
 * Constants bound to one string literal count as literals. Shared by the
 * `prefix` report of `direct`.
 */
export function joinedPaths(sourceFile: ts.SourceFile): string[] {
  return joinRuns(sourceFile).flatMap(({ segments }) => {
    const run = [...segments];
    while (run[0] === "." || run[0] === "..") run.shift();
    return run.length > 0 ? [posixJoin(...run)] : [];
  });
}

/** A literal or an assembled path that names a plan source under `targets`. */
export interface NamedPath {
  readonly value: string;
  readonly target: string;
}

/**
 * The plan source a relative specifier of `from` names: the first
 * candidate that stands under `exists`, a directory included, when it is
 * a plan source. The specifier may hold more than the path: its longest
 * start that is a whole path is read first, then each shorter one, until
 * one names a file that stands. Only the whole specifier is read with the
 * loader's suffixes; a shorter start names a path exactly, as a reference
 * file names it.
 */
export function namedTarget(
  from: string,
  specifier: string,
  targets: ReadonlyMap<string, string>,
  exists: (candidate: string) => boolean,
): string | undefined {
  for (const head of wholePathHeads(specifier)) {
    // The first candidate is the path as written, with no suffix.
    const candidates = moduleCandidates(from, head);
    const read = head === specifier ? candidates : candidates.slice(0, 1);
    const loaded = read.find(exists);
    if (loaded !== undefined) return targets.has(loaded) ? loaded : undefined;
  }
  return undefined;
}

/**
 * The plan sources named by relative string literals of a file, such as
 * `"../../../src/core/old/a.ts"` or the string of a `new URL(...)` call.
 * A plain `.` or `..` literal names a directory, never a moved file. A
 * literal names the first candidate that stands in the tree `exists`
 * reads, a directory included; an extensionless directory beside a moved
 * file of the same name names the directory.
 */
export function relativePathNames(
  from: string,
  sourceFile: ts.SourceFile,
  targets: ReadonlyMap<string, string>,
  exists: (candidate: string) => boolean,
): NamedPath[] {
  const found: NamedPath[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) {
      const value = node.text;
      if (value !== "." && value !== ".." && isRelativeSpecifier(value)) {
        const target = namedTarget(from, value, targets, exists);
        if (target !== undefined) found.push({ value, target });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

/**
 * The plan sources named by `join` calls. A run read relative to the file
 * (one after the directory of the file, or one that starts at a `.` or
 * `..` segment, as `join(dir, "..", "a.ts")` writes it) names the first
 * candidate that stands under `exists`, as `relativePathNames` reads a
 * literal. A run after any other base, or after none, may also be a
 * repository path or a path relative to `src/` (as `posix.join("core",
 * ...)` and `join(SRC, "core", ...)` write it). A run after a name that
 * may hold the directory of the file is read both ways, and every target
 * a reading names counts.
 */
export function assembledPathNames(
  from: string,
  sourceFile: ts.SourceFile,
  targets: ReadonlyMap<string, string>,
  exists: (candidate: string) => boolean,
): NamedPath[] {
  const found = new Map<string, string>();
  const add = (target: string | undefined, value: string): void => {
    if (target !== undefined && !found.has(target)) found.set(target, value);
  };
  const addRoot = (value: string, path: string): void => {
    // The path may hold more than the path at its end, as a literal may.
    for (const head of wholePathHeads(path)) {
      if (targets.has(head)) add(head, value);
      if (targets.has(`${SOURCE_PREFIX}${head}`)) add(`${SOURCE_PREFIX}${head}`, value);
    }
  };
  for (const { segments, base } of joinRuns(sourceFile)) {
    const joined = posixJoin(...segments);
    // An empty literal run, the separator of an array join, joins to `.`:
    // the mark of a directory, never of a moved file.
    if (joined === "." || joined === "..") continue;
    const leading = segments[0]!;
    if (base !== "other" || leading === "." || leading === ".." || isRelativeSpecifier(leading)) {
      const specifier = isRelativeSpecifier(joined) ? joined : `./${joined}`;
      add(namedTarget(from, specifier, targets, exists), joined);
    }
    // A run after a base that is not surely the directory of the file may
    // also start at the repository root or at `src/`, a leading `./`
    // included. A run that climbs with leading dot segments may start from
    // a directory below the root, so its root reading strips them.
    if (base !== "file") {
      addRoot(joined, joined);
      const rootJoined = joined.replace(LEADING_DOT_SEGMENTS, "");
      if (rootJoined !== "" && rootJoined !== joined && rootJoined !== "." && rootJoined !== "..") {
        addRoot(joined, rootJoined);
      }
    }
  }
  return [...found].map(([target, value]) => ({ value, target }));
}

/** One report line holds no line break: a literal that holds one is escaped. */
function escapeLine(name: string): string {
  return name
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
}

export function prefixLines(
  root: string,
  workspace: Workspace,
  facts: TreeFacts,
  plan: DirectPlan,
  targetsAll: ReadonlyMap<string, string>,
): string[] {
  const vacated = new Set<string>();
  for (const from of targetsAll.keys()) {
    let dir = posixDirname(from);
    while (dir !== "." && dir !== "src" && dir !== "") {
      vacated.add(dir);
      dir = posixDirname(dir);
    }
  }
  const manual = new Set(plan.manual.map((entry) => entry.file));
  const shimPaths = new Set(
    facts.graph.files
      .map((file) => file.path)
      .filter((path) => {
        const bytes = workspace.original(path);
        return bytes !== null && isShimBytes(bytes);
      }),
  );
  const lines = new Set<string>();
  const sortedVacated = [...vacated].toSorted(compareCodeUnits);
  const candidates = walkTopTs(root, CODE_ROOTS).filter(
    (path) => !targetsAll.has(path) && !manual.has(path) && !shimPaths.has(path),
  );
  for (const path of candidates) {
    const bytes = workspace.original(path);
    const text = bytes === null ? null : textOf(bytes);
    if (text === null) continue;
    const sourceFile = parseSource(path, text);
    const literals: string[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isStringLiteralLike(node)) literals.push(node.text);
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    const named = new Set<string>([...literals, ...joinedPaths(sourceFile)]);
    // One line per directory the file names: a name that is a vacated
    // directory or holds one is its own directory, and a name below one
    // belongs to the deepest vacated directory above it.
    const reported = new Set<string>();
    for (const name of [...named].toSorted(compareCodeUnits)) {
      if (!name.includes("/")) continue;
      const holds = sortedVacated.some((dir) => dir === name || dir.startsWith(`${name}/`));
      const above = sortedVacated.filter((dir) => name.startsWith(`${dir}/`));
      const directory = holds ? name : above.at(-1);
      if (directory === undefined || reported.has(directory)) continue;
      reported.add(directory);
      lines.add(`${path} ${escapeLine(name)}`);
    }
  }
  return [...lines].toSorted(compareCodeUnits);
}

interface JsonStringToken {
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

/** The string tokens of a JSON text slice, with their decoded values, or `null` when one does not parse. */
function jsonStringTokens(text: string): JsonStringToken[] | null {
  const tokens: JsonStringToken[] = [];
  let index = 0;
  while (index < text.length) {
    if (text[index] !== '"') {
      index += 1;
      continue;
    }
    let end = index + 1;
    while (end < text.length && text[end] !== '"') {
      if (text[end] === "\\") end += 1;
      end += 1;
    }
    if (end >= text.length) return null;
    let value: unknown;
    try {
      value = JSON.parse(text.slice(index, end + 1)) as unknown;
    } catch {
      return null;
    }
    if (typeof value !== "string") return null;
    tokens.push({ start: index, end: end + 1, value });
    index = end + 1;
  }
  return tokens;
}

/** The content span of the value of `key` in one JSON object slice, when it is a string. */
function jsonKeyValueSpan(
  segment: string,
  tokens: ReadonlyArray<JsonStringToken>,
  key: string,
): { start: number; end: number; value: string } | null {
  for (const [position, token] of tokens.entries()) {
    if (token.value !== key) continue;
    let at = token.end;
    while (at < segment.length && /\s/.test(segment[at]!)) at += 1;
    if (segment[at] !== ":") return null;
    at += 1;
    while (at < segment.length && /\s/.test(segment[at]!)) at += 1;
    const value = tokens[position + 1];
    if (value === undefined || value.start !== at) return null;
    return { start: value.start + 1, end: value.end - 1, value: value.value };
  }
  return null;
}

/** The index one past the JSON value that starts at `start`, or `-1`. */
function jsonValueEnd(text: string, start: number, limit: number): number {
  const open = text[start]!;
  if (open === "{" || open === "[") {
    let depth = 0;
    let index = start;
    while (index < limit) {
      const char = text[index]!;
      if (char === '"') {
        index += 1;
        while (index < limit && text[index] !== '"') {
          if (text[index] === "\\") index += 1;
          index += 1;
        }
      } else if (char === "{" || char === "[") depth += 1;
      else if (char === "}" || char === "]") {
        depth -= 1;
        if (depth === 0) return index + 1;
      }
      index += 1;
    }
    return -1;
  }
  if (open === '"') {
    let index = start + 1;
    while (index < limit && text[index] !== '"') {
      if (text[index] === "\\") index += 1;
      index += 1;
    }
    return index < limit ? index + 1 : -1;
  }
  let index = start;
  while (index < limit && text[index] !== "," && text[index] !== "]") index += 1;
  return index;
}

function escapeJsonContent(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}

/** The field of a declaration that names paths under `src/`. */
const EXCEPTIONS_FIELD = "exceptions";

/**
 * A declaration text with its `exceptions` re-keyed to the mapping: the
 * string values of `imports` and `until` are edited in place and the
 * entries re-sorted, so every other field stays byte for byte the same.
 * `untilOf` gives the form of M1 for a mapped path. A declaration
 * without `exceptions` names no path and stays as it is. `null` when the
 * text is no JSON object, its `exceptions` is no list, or the list cannot
 * be scanned this way.
 */
export function rekeyedDeclarationText(
  text: string,
  targetsAll: ReadonlyMap<string, string>,
  untilOf: (mapped: string) => string | null,
): { text: string; movedCount: number } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  if (!(EXCEPTIONS_FIELD in parsed)) return { text, movedCount: 0 };
  if (!Array.isArray((parsed as Record<string, unknown>)[EXCEPTIONS_FIELD])) return null;
  const heading = /"exceptions"\s*:\s*\[/.exec(text);
  if (heading === null) return null;
  const arrayStart = heading.index + heading[0].length - 1;
  const arrayEnd = jsonValueEnd(text, arrayStart, text.length) - 1;
  if (arrayEnd < arrayStart) return null;
  const segments: Array<{ start: number; end: number }> = [];
  let at = arrayStart + 1;
  while (at < arrayEnd) {
    while (at < arrayEnd && (/\s/.test(text[at]!) || text[at] === ",")) at += 1;
    if (at >= arrayEnd) break;
    const end = jsonValueEnd(text, at, arrayEnd);
    if (end <= at || end > arrayEnd) return null;
    segments.push({ start: at, end });
    at = end;
  }
  if (segments.length === 0) return { text, movedCount: 0 };
  const seen = new Set<string>();
  const entries: Array<{ text: string; key: string; index: number }> = [];
  let movedCount = 0;
  for (const [index, segment] of segments.entries()) {
    const slice = text.slice(segment.start, segment.end);
    const tokens = jsonStringTokens(slice);
    if (tokens === null) return null;
    const imports = jsonKeyValueSpan(slice, tokens, "imports");
    if (imports === null) {
      entries.push({ text: slice, key: "", index });
      continue;
    }
    const mapped = targetsAll.get(`src/${imports.value}`);
    if (mapped === undefined) {
      entries.push({ text: slice, key: imports.value, index });
      continue;
    }
    const newImports = mapped.slice("src/".length);
    if (seen.has(newImports)) continue;
    seen.add(newImports);
    movedCount += 1;
    const edits: Array<{ start: number; end: number; text: string }> = [
      { start: imports.start, end: imports.end, text: escapeJsonContent(newImports) },
    ];
    const until = jsonKeyValueSpan(slice, tokens, "until");
    const nextUntil = untilOf(mapped);
    if (nextUntil !== null && nextUntil !== until?.value) {
      if (until !== null) {
        edits.push({ start: until.start, end: until.end, text: escapeJsonContent(nextUntil) });
      } else {
        const closeAt = slice.lastIndexOf("}");
        if (closeAt < 0) return null;
        const head = slice.slice(0, closeAt).trimEnd().length;
        const tail = slice.slice(head, closeAt);
        const indent = /(^|\n)([ \t]*)"imports"/.exec(slice)?.[2] ?? "  ";
        const insertion = tail.includes("\n")
          ? `,\n${indent}"until": ${JSON.stringify(nextUntil)}${tail}`
          : `, "until": ${JSON.stringify(nextUntil)} `;
        edits.push({ start: head, end: closeAt, text: insertion });
      }
    }
    entries.push({ text: applyEdits(slice, edits), key: newImports, index });
  }
  const sorted = entries.toSorted((a, b) => compareCodeUnits(a.key, b.key) || a.index - b.index);
  const orderChanged = sorted.some((entry, place) => entry.index !== entries[place]!.index);
  if (movedCount === 0 && !orderChanged) return { text, movedCount: 0 };
  const first = segments[0]!;
  const last = segments.at(-1)!;
  const second = segments[1];
  const separator = second === undefined ? "," : text.slice(first.end, second.start);
  const leading = text.slice(arrayStart + 1, first.start);
  const trailing = text.slice(last.end, arrayEnd);
  const joined = sorted.map((entry) => entry.text).join(separator);
  return {
    text: `${text.slice(0, arrayStart + 1)}${leading}${joined}${trailing}${text.slice(arrayEnd)}`,
    movedCount,
  };
}

const KIND_ORDER: ReadonlyArray<EdgeKind> = ["type", "value", "dynamic"];
const FORM_ORDER: ReadonlyArray<ImportForm> = [
  "import-from",
  "side-effect",
  "re-export",
  "dynamic-import",
  "import-type",
];

function edgeKey(
  from: string,
  external: boolean,
  to: string,
  kinds: ReadonlyArray<string>,
  forms: ReadonlyArray<string>,
): string {
  return JSON.stringify([from, external ? 1 : 0, to, kinds, forms]);
}

/**
 * An unresolved relative import of the staged tree, kept as an edge to
 * its resolved path: the staged comparison must see an importer the
 * graph build never parsed, or its stale path would pass unseen.
 */
function unresolvedEdge(
  from: string,
  specifier: string,
): { readonly to: string; readonly external: boolean } | null {
  if (!isRelativeSpecifier(specifier)) return null;
  const resolved = resolvedPath(from, specifier);
  if (resolved === null || !resolved.startsWith("src/")) return null;
  return { to: resolved, external: false };
}

/** The import edges of the staged tree, by the scan of every candidate file. */
function stagedEdges(
  workspace: Workspace,
  files: ReadonlyArray<string>,
  sourceFiles: ReadonlySet<string>,
): Map<string, { from: string; to: string }> {
  const edges = new Map<
    string,
    { from: string; to: string; kinds: Set<EdgeKind>; forms: Set<ImportForm> }
  >();
  for (const path of files) {
    const bytes = workspace.read(path);
    const text = bytes === null ? null : textOf(bytes);
    if (text === null) continue;
    const sourceFile = parseSource(path, text);
    for (const site of specifierSites(sourceFile)) {
      const raw = rawImportOf(site.node);
      if (raw === null) continue;
      const resolution = resolveSpecifier(
        path,
        raw.specifier,
        sourceFiles,
        (candidate) => workspace.read(candidate) !== null,
      );
      const resolved = "error" in resolution ? unresolvedEdge(path, raw.specifier) : resolution;
      if (resolved === null) continue;
      // Importer files keep only their edges to source files in the graph.
      if (resolved.external && !path.startsWith("src/")) continue;
      const keyBase = `${path}\u0000${resolved.external ? 1 : 0}\u0000${resolved.to}`;
      const entry = edges.get(keyBase) ?? {
        from: path,
        to: resolved.to,
        kinds: new Set(),
        forms: new Set(),
      };
      entry.kinds.add(raw.kind);
      entry.forms.add(raw.form);
      edges.set(keyBase, entry);
    }
  }
  const result = new Map<string, { from: string; to: string }>();
  for (const [base, entry] of edges) {
    const kinds = KIND_ORDER.filter((kind) => entry.kinds.has(kind));
    const forms = FORM_ORDER.filter((form) => entry.forms.has(form));
    const [from, external, to] = base.split("\u0000");
    result.set(edgeKey(from!, external === "1", to!, kinds, forms), {
      from: entry.from,
      to: entry.to,
    });
  }
  return result;
}

export function stagedRefusals(
  facts: TreeFacts,
  workspace: Workspace,
  targetsAll: ReadonlyMap<string, string>,
): Refusal[] {
  const refusals: Refusal[] = [];
  const originalFiles = walkAllTs(workspace.root);
  const stagedFiles: string[] = [];
  for (const path of originalFiles) {
    const staged = targetsAll.get(path) ?? path;
    if (workspace.read(staged) !== null) stagedFiles.push(staged);
  }
  for (const path of workspace.createdPaths()) {
    if (!stagedFiles.includes(path)) stagedFiles.push(path);
  }
  const stagedUnique = sortedUnique(stagedFiles);
  const graphFiles = stagedUnique.filter((path) =>
    ["src/", "tests/", "scripts/", "hooks/", "plugins/"].some((top) => path.startsWith(top)),
  );
  for (const path of stagedUnique) {
    const bytes = workspace.read(path);
    const text = bytes === null ? null : textOf(bytes);
    if (text === null) continue;
    const sourceFile = parseSource(path, text);
    const sites = [...specifierSites(sourceFile), ...requireSites(sourceFile)];
    for (const site of sites) {
      if (!isRelativeSpecifier(site.specifier)) continue;
      const resolved = resolvedPath(path, site.specifier);
      const candidate =
        resolved !== null && targetsAll.has(resolved)
          ? resolved
          : resolved === null
            ? null
            : targetsAll.has(`${resolved}.ts`)
              ? `${resolved}.ts`
              : null;
      if (candidate !== null) {
        refusals.push({
          from: path,
          code: "stale-importer",
          detail: `${path} still imports ${candidate}`,
        });
      }
    }
  }
  const stagedSources = new Set(
    walkTopTs(workspace.root, ["src"])
      .map((path) => targetsAll.get(path) ?? path)
      .filter((path) => workspace.read(path) !== null),
  );
  const staged = stagedEdges(workspace, graphFiles, stagedSources);
  const mapped = new Map<string, { from: string; to: string }>();
  for (const edge of [...facts.graph.edges, ...facts.graph.importerEdges]) {
    const from = targetsAll.get(edge.from) ?? edge.from;
    const to = edge.external ? edge.to : (targetsAll.get(edge.to) ?? edge.to);
    const kinds = KIND_ORDER.filter((kind) => edge.kinds.includes(kind));
    const forms = FORM_ORDER.filter((form) => edge.forms.includes(form));
    mapped.set(edgeKey(from, edge.external, to, kinds, forms), { from, to });
  }
  const allKeys = sortedUnique([...mapped.keys(), ...staged.keys()]);
  for (const key of allKeys) {
    const before = mapped.get(key);
    const now = staged.get(key);
    if (before !== undefined && now !== undefined) continue;
    const entry = now ?? before!;
    const parsed = JSON.parse(key) as [string, number, string];
    refusals.push({
      from: entry.from,
      code: "graph",
      detail:
        now === undefined
          ? `mapped edge ${parsed[0]} -> ${parsed[2]} is gone`
          : `staged edge ${parsed[0]} -> ${parsed[2]} is new`,
    });
  }
  return refusals;
}
