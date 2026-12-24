/**
 * The proof of a door rewrite (command `verify-doors`): the working
 * tree against a base revision. It shares no rule with the `doors`
 * command that makes such a rewrite, except the reading of what one file
 * does when it loads and which imports on demand it begins together
 * (`load-facts.ts` and the files it names).
 *
 * The proof fails when code changed besides import and export
 * statements, their comments included (`code`), when a name ends at another declaration, changes
 * between value and type or loses an attribute (`binding`), when a load
 * point gains a file, loses a file with a top-level effect or a package,
 * or runs two files in another order (`load-added`, `load-lost`,
 * `order`), when a run-time cycle of files is new (`cycle`), when a name
 * leaves or meets a mocked file (`mock`), and when a list of a
 * declaration or of the catalogue does not follow from the imports
 * (`declaration`). The scope list and the boundary records are exempt,
 * and the report lists each of them that changed. It lists as notes what
 * no import decides, in the base either: the files that two imports on
 * demand under way at once run in one order or the other.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import ts from "typescript-api";

import { fileCycles } from "../boundaries/cycles.ts";
import { buildGraph } from "../boundaries/graph.ts";
import { rawImportOf } from "../boundaries/imports.ts";
import { withRevisionTree } from "../boundaries/revision-tree.ts";
import { SourceFactsCollector } from "../boundaries/source-facts.ts";
import { walkAll, workingFiles } from "./derive.ts";
import {
  compareFields,
  EXIT_INPUT,
  EXIT_OK,
  EXIT_REFUSED,
  sortedUnique,
  type Refusal,
  type RefusalCode,
  type Report,
} from "./types.ts";
import { FactsCache, loadFindings, Loads } from "./verify-loads.ts";
import { isListFile, listFindings, type Listed } from "./verify-lists.ts";
import { MockReach, mocksOf } from "./verify-mocks.ts";
import { fileOf, Names, namesTaken, parsed, type Side, type TakenName } from "./verify-names.ts";
import { sameBytes } from "./workspace.ts";
import type { RunResult } from "./run.ts";

/** What one comparison was asked to do. */
export interface VerifyDoorsOptions {
  readonly root: string;
  readonly base: string;
  readonly scopeFile: string;
  readonly reportFile: string | null;
}

const CODE_SUFFIX = ".ts";
const RECORDS_PREFIX = "boundaries/";
const COMMENT_MARK = "#";

type AddFinding = (code: RefusalCode, from: string, detail: string) => void;

function sideOf(root: string, files: ReadonlyArray<string>): Side {
  const texts = new Map<string, string>();
  for (const path of files) {
    if (path.endsWith(CODE_SUFFIX)) texts.set(path, readFileSync(join(root, path), "utf8"));
  }
  return { root, files: new Set(files), texts };
}

// Rule 1: the code around the import and export statements.

/** An import, or an export with a source: the only statements a rewrite may change. */
function isImportOrExportFrom(node: ts.Node): boolean {
  if (ts.isImportDeclaration(node)) return true;
  return ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined;
}

function commentsIn(text: string): string[] {
  const found: string[] = [];
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard);
  scanner.setText(text);
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (
      token === ts.SyntaxKind.SingleLineCommentTrivia ||
      token === ts.SyntaxKind.MultiLineCommentTrivia ||
      token === ts.SyntaxKind.ShebangTrivia
    ) {
      found.push(scanner.getTokenText().replaceAll(/\s+/g, " "));
    }
  }
  return found;
}

const CLOSERS: ReadonlySet<string> = new Set([")", "]", "}", ">"]);
const IMPORT_MARK = "<import>";
/** Stands where a statement begins: a line break can end one without a token. */
const STATEMENT_MARK = "<statement>";

/** The tokens and comments of a file without its import and export statements; layout does not count. */
function codeOf(path: string, text: string): string[] {
  const source = parsed(path, text);
  const tokens: string[] = [];
  const specifiers = new Set<ts.Node>();
  const push = (token: string): void => {
    const last = tokens.length - 1;
    // The formatter adds and removes a comma before a closing bracket.
    if (CLOSERS.has(token) && tokens[last] === "," && ![",", "["].includes(tokens[last - 1]!)) {
      tokens.pop();
    }
    tokens.push(token);
  };
  const visit = (node: ts.Node): void => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) {
      return;
    }
    if (node.parent === source && isImportOrExportFrom(node)) {
      // The names and paths may change; a comment stays, one between the braces as well.
      tokens.push(...commentsIn(text.slice(node.pos, node.end)));
      return;
    }
    if (ts.isStatement(node)) tokens.push(STATEMENT_MARK);
    const raw = rawImportOf(node);
    if (raw !== null) specifiers.add(specifierNode(node)!);
    const children = node.getChildren(source);
    if (children.length > 0) {
      for (const child of children) visit(child);
      return;
    }
    tokens.push(...commentsIn(text.slice(node.pos, node.getStart(source))));
    const own = specifiers.has(node) ? IMPORT_MARK : node.getText(source);
    if (own !== "") push(own);
  };
  visit(source);
  return tokens;
}

/** The literal of a dynamic import or an import type. */
function specifierNode(node: ts.Node): ts.Node | undefined {
  if (ts.isCallExpression(node)) return node.arguments[0];
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
    return node.argument.literal;
  }
  return undefined;
}

function compareCode(path: string, base: Side, head: Side, finding: AddFinding): void {
  const old = codeOf(path, base.texts.get(path)!);
  const now = codeOf(path, head.texts.get(path)!);
  const at = old.findIndex((token, index) => token !== now[index]);
  if (at < 0 && old.length === now.length) return;
  const index = at < 0 ? old.length : at;
  const shown = (tokens: string[]): string => {
    const token = tokens[index];
    if (token === undefined) return "the end of the file";
    return token === STATEMENT_MARK ? "a new statement" : token;
  };
  finding(
    "code",
    path,
    `${path} differs beyond its import and export statements: ${shown(old)} became ${shown(now)}`,
  );
}

// Rule 2: the declaration each taken name ends at, and the mocks on its way.

function compareNames(
  path: string,
  old: ReadonlyArray<TakenName>,
  now: ReadonlyArray<TakenName>,
  mocked: MockReach,
  finding: AddFinding,
): void {
  const key = (entry: TakenName): string => `${entry.slot}\u0000${entry.name}`;
  // A slot is compared as a list: several star exports and side effects share one.
  const bySlot = (names: ReadonlyArray<TakenName>): Map<string, TakenName[]> => {
    const slots = new Map<string, TakenName[]>();
    for (const entry of names) slots.set(key(entry), [...(slots.get(key(entry)) ?? []), entry]);
    return slots;
  };
  const before = bySlot(old);
  const after = bySlot(now);
  for (const slot of new Set([...before.keys(), ...after.keys()])) {
    const was = before.get(slot) ?? [];
    const is = after.get(slot) ?? [];
    for (let index = 0; index < Math.max(was.length, is.length); index += 1) {
      const a = was[index];
      const b = is[index];
      const label = (a ?? b)!;
      const from = a?.end.declaration ?? "nothing";
      const to = b?.end.declaration ?? "nothing";
      if (from !== to) {
        finding(
          "binding",
          path,
          `${path}: ${label.name} (${label.slot}) named ${from} and names ${to}`,
        );
      } else if (a!.kind !== b!.kind) {
        finding(
          "binding",
          path,
          `${path}: ${label.name} (${label.slot}) was a ${a!.kind} and is a ${b!.kind}`,
        );
      }
      if (a === undefined || b === undefined || a.kind === "type") continue;
      for (const file of new Set([...a.end.through, ...b.end.through])) {
        const passed = a.end.through.includes(file);
        if (passed === b.end.through.includes(file)) continue;
        const test = mocked.testOf(file, path);
        if (test === undefined) continue;
        const what = passed ? "no longer passes" : "now passes";
        finding("mock", path, `${path}: ${label.name} ${what} ${file}, which ${test} mocks`);
      }
    }
  }
}

function cycleFindings(base: Listed, head: Listed, finding: AddFinding): void {
  const old = fileCycles(base.graph, "runTime").map((cycle) => new Set(cycle));
  for (const cycle of fileCycles(head.graph, "runTime")) {
    if (old.some((known) => cycle.every((file) => known.has(file)))) continue;
    finding("cycle", cycle[0]!, `new run-time cycle of ${cycle.join(", ")}`);
  }
}

function emptyReport(): Report {
  return {
    command: "verify-doors",
    dryRun: false,
    moves: [],
    created: [],
    removed: [],
    edited: [],
    refusals: [],
    importers: [],
    notes: [],
    followUp: [],
  };
}

function usage(detail: string): RunResult {
  return {
    exitCode: EXIT_INPUT,
    report: { ...emptyReport(), refusals: [{ from: "", code: "usage", detail }] },
  };
}

/** The paths of a scope list: one per line, blank lines and lines that start with `#` left out. */
function scopeEntries(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith(COMMENT_MARK));
}

/** The repository path of `file`, or `null` when it lies outside the tree. */
function pathInTree(root: string, file: string): string | null {
  const path = relative(root, file);
  if (path === "" || isAbsolute(path) || path === ".." || path.startsWith(`..${sep}`)) return null;
  return path.split(sep).join("/");
}

function isExempt(path: string, own: ReadonlySet<string>): boolean {
  return own.has(path) || path.startsWith(RECORDS_PREFIX);
}

function listed(side: Side): Listed {
  const collector = new SourceFactsCollector();
  const graph = buildGraph(side.root, { visit: collector.visit });
  return { side, graph, facts: collector.facts };
}

/** How many files still take something from each path of the scope list. */
function scopeNotes(head: Side, scope: ReadonlyArray<string>): string[] {
  const importers = new Map(scope.map((path) => [path, 0]));
  for (const [path, text] of head.texts) {
    const met = new Set<string>();
    const visit = (node: ts.Node): void => {
      const raw = rawImportOf(node);
      const target = raw === null ? null : fileOf(head, path, raw.specifier);
      if (target !== null && importers.has(target)) met.add(target);
      ts.forEachChild(node, visit);
    };
    visit(parsed(path, text));
    for (const target of met) importers.set(target, importers.get(target)! + 1);
  }
  return [...importers]
    .filter(([, count]) => count > 0)
    .map(
      ([path, count]) => `still imported: ${path} by ${count} ${count === 1 ? "file" : "files"}`,
    );
}

function compareSides(
  base: Side,
  head: Side,
  scope: ReadonlyArray<string>,
  own: ReadonlySet<string>,
): RunResult {
  const findings: Refusal[] = [];
  const finding: AddFinding = (code, from, detail) => {
    findings.push({ from, code, detail });
  };
  const exempt: string[] = [];
  const lists: string[] = [];
  const changed: string[] = [];
  const created: string[] = [];
  const removed: string[] = [];
  const bytes = (side: Side, path: string): Uint8Array =>
    new Uint8Array(readFileSync(join(side.root, path)));
  for (const path of sortedUnique([...base.files, ...head.files])) {
    const inBase = base.files.has(path);
    const inHead = head.files.has(path);
    if (inBase && inHead && sameBytes(bytes(base, path), bytes(head, path))) continue;
    if (isExempt(path, own)) exempt.push(path);
    else if (!inBase || !inHead) {
      (inHead ? created : removed).push(path);
      finding("code", path, `${path} was ${inHead ? "added" : "removed"}`);
    } else if (isListFile(path)) lists.push(path);
    else if (!path.endsWith(CODE_SUFFIX)) finding("code", path, `${path} changed`);
    else changed.push(path);
  }
  const mocks = mocksOf(head);
  const timed: string[] = [];
  if (changed.length > 0 || lists.length > 0) {
    const before = new Names(base);
    const after = new Names(head);
    const cache = new FactsCache();
    const loads = [new Loads(base, cache, before), new Loads(head, cache, after)] as const;
    const mocked = new MockReach([mocks, mocksOf(base)], ...loads);
    for (const path of changed) {
      compareCode(path, base, head, finding);
      compareNames(
        path,
        namesTaken(path, base.texts.get(path)!, before),
        namesTaken(path, head.texts.get(path)!, after),
        mocked,
        finding,
      );
    }
    for (const { test, file } of mocked.idle()) {
      finding("mock", test, `${test} mocks ${file}, which nothing it loads imports any more`);
    }
    timed.push(...loadFindings(...loads, changed, finding));
    const [old, now] = [listed(base), listed(head)];
    cycleFindings(old, now, finding);
    listFindings(old, now, (path, detail) => finding("declaration", path, detail));
  }
  const order = compareFields<Refusal>([(f) => f.from, (f) => f.code, (f) => f.detail]);
  const report: Report = {
    ...emptyReport(),
    created,
    removed,
    edited: [...changed, ...lists].map((path) => ({ path, replacements: 1 })),
    refusals: findings.toSorted(order),
    notes: [
      ...timed.map((what) => `not decided by the imports: ${what}`),
      ...exempt.map((path) => `outside the comparison: ${path}`),
      ...mocks.unreadable.map((place) => `a mock whose path cannot be read: ${place}`),
      ...scopeNotes(head, scope),
    ],
    classes: [
      { name: "scope entries", count: scope.length },
      { name: "changed code files", count: changed.length },
      { name: "changed declarations and catalogue files", count: lists.length },
      { name: "not decided by the imports", count: timed.length },
      { name: "outside the comparison", count: exempt.length },
    ],
  };
  return { exitCode: findings.length === 0 ? EXIT_OK : EXIT_REFUSED, report };
}

/** Run the comparison. Never throws for anything a tree holds. */
export function runVerifyDoors(options: VerifyDoorsOptions): RunResult {
  let scope: string[];
  try {
    scope = scopeEntries(readFileSync(options.scopeFile, "utf8"));
  } catch {
    return usage(`--scope: ${options.scopeFile} cannot be read`);
  }
  if (scope.length === 0) return usage(`--scope: ${options.scopeFile} names no path`);
  if (options.reportFile !== null && resolve(options.reportFile) === resolve(options.scopeFile)) {
    return usage(
      `${options.reportFile} is an input of the comparison; name a separate report file`,
    );
  }
  const own = new Set(
    [options.scopeFile, options.reportFile].flatMap((file) => {
      const path = file === null ? null : pathInTree(options.root, resolve(file));
      return path === null ? [] : [path];
    }),
  );
  const compared = withRevisionTree(options.root, options.base, (baseDir): RunResult => {
    const base = walkAll(baseDir);
    const unknown = scope.filter((path) => !base.includes(path));
    if (unknown.length > 0) return usage(`--scope: the base has no file ${unknown.join(", ")}`);
    try {
      const head = workingFiles(options.root).filter((path) =>
        existsSync(join(options.root, path)),
      );
      return compareSides(sideOf(baseDir, base), sideOf(options.root, head), scope, own);
    } catch (error) {
      return usage(`cannot compare the trees: ${(error as Error).message}`);
    }
  });
  if ("usage" in compared) return usage(compared.usage);
  if (options.reportFile !== null) {
    mkdirSync(dirname(options.reportFile), { recursive: true });
    writeFileSync(
      options.reportFile,
      `${JSON.stringify(compared.value.report, null, 2)}\n`,
      "utf8",
    );
  }
  return compared.value;
}
