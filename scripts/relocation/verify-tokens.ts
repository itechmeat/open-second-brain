/**
 * Token comparison for the equivalence proof (design Decision 6):
 * leaf tokens of both files, specifier literals canonicalized to the
 * final path they resolve to, other strings compared with the mapping
 * applied. A trailing comma before a closing brace, parenthesis or
 * bracket is the formatter's re-wrap, not a token change.
 */

import ts from "typescript-api";

import { requireSites, untilFor } from "./direct-stage.ts";
import {
  flatRootClaimant,
  groupPattern,
  isFlatRootFile,
  parseCatalogue,
  type Catalogue,
} from "../boundaries/catalogue.ts";
import type { ShimTargets } from "../boundaries/shims.ts";
import { SOURCE_PREFIX, unitOf } from "../boundaries/units.ts";

import { canonical } from "./plan.ts";
import { mappedText } from "./references.ts";
import {
  isMockModuleCall,
  parseSource,
  resolvedPath,
  specifierSites,
  stringLiteralSpan,
} from "./syntax.ts";
import { isRelativeSpecifier } from "../boundaries/resolve.ts";
import { compareCodeUnits } from "./types.ts";

interface Leaf {
  readonly kind: number;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly isString: boolean;
  /** The content of a string-like leaf without its delimiters, when it has them. */
  readonly value: string;
}

/** The mark of a leaf in the shape of a tree; the index of the leaf follows it. */
const LEAF_MARK = "#";

/**
 * The leaves of a file. With `shape`, the tree they hang in as well: an
 * opening mark with the kind of every inner node, a closing mark after
 * its children and a leaf mark in between, so that two files with the
 * same leaves in another statement structure differ.
 */
export function leaves(sourceFile: ts.SourceFile, text: string, shape?: string[]): Leaf[] {
  const out: Leaf[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJSDoc(node)) return;
    const children = node.getChildren(sourceFile);
    if (children.length === 0) {
      const start = node.getStart(sourceFile);
      const end = node.getEnd();
      if (start === end) return;
      const leafText = text.slice(start, end);
      // Comments are trivia the formatter leaves alone; a path a
      // comment names is a reference the move rewrites, not a token.
      if (leafText.startsWith("//") || leafText.startsWith("/*")) return;
      const isString =
        ts.isStringLiteralLike(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node);
      shape?.push(`${LEAF_MARK}${out.length}`);
      out.push({
        kind: node.kind,
        start,
        end,
        text: leafText,
        isString,
        value: isString ? node.text : leafText,
      });
      return;
    }
    shape?.push(`(${node.kind}`);
    for (const child of children) visit(child);
    shape?.push(")");
  };
  visit(sourceFile);
  return out;
}

interface SpecSpan {
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

export function specifierSpans(path: string, text: string): SpecSpan[] {
  const sourceFile = parseSource(path, text);
  const spans: SpecSpan[] = [];
  for (const site of [...specifierSites(sourceFile), ...requireSites(sourceFile)]) {
    spans.push({ start: site.start, end: site.end, value: site.specifier });
  }
  const constants = new Map<string, ts.StringLiteralLike>();
  const counts = new Map<string, number>();
  const collect = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer !== undefined &&
      ts.isStringLiteralLike(node.initializer) &&
      ts.isVariableDeclarationList(node.parent) &&
      (node.parent.flags & ts.NodeFlags.Const) !== 0 &&
      node.name !== undefined &&
      ts.isIdentifier(node.name)
    ) {
      counts.set(node.name.text, (counts.get(node.name.text) ?? 0) + 1);
      constants.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, collect);
  };
  collect(sourceFile);
  const visit = (node: ts.Node): void => {
    if (isMockModuleCall(node)) {
      const first = node.arguments[0];
      const literal =
        first !== undefined && ts.isStringLiteralLike(first)
          ? first
          : first !== undefined && ts.isIdentifier(first) && counts.get(first.text) === 1
            ? constants.get(first.text)
            : undefined;
      if (literal !== undefined) {
        const span = stringLiteralSpan(literal, sourceFile);
        spans.push({ start: span.start, end: span.end, value: literal.text });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return spans;
}

function looseCandidates(fromPath: string, specifier: string): string[] {
  const resolved = resolvedPath(fromPath, specifier) ?? specifier;
  return [resolved, `${resolved}.ts`, `${resolved}/index.ts`];
}

/** The files of the two trees, for the file a specifier loads on each side. */
export interface TreeFiles {
  readonly base: ReadonlySet<string>;
  readonly head: ReadonlySet<string>;
}

export function canonicalSpecifier(
  fromPath: string,
  specifier: string,
  side: "base" | "head",
  targetsAll: ReadonlyMap<string, string>,
  headValues: ReadonlySet<string>,
  trees?: TreeFiles,
): string {
  if (!isRelativeSpecifier(specifier)) return specifier;
  // The loader takes the first candidate that stands in its tree, so a
  // plain file beside a moved directory index keeps the specifier.
  const files = trees === undefined ? undefined : side === "base" ? trees.base : trees.head;
  const loaded =
    files === undefined
      ? undefined
      : looseCandidates(fromPath, specifier).find((candidate) => files.has(candidate));
  if (loaded !== undefined) return side === "base" ? (targetsAll.get(loaded) ?? loaded) : loaded;
  for (const candidate of looseCandidates(fromPath, specifier)) {
    if (side === "base" && targetsAll.has(candidate)) return targetsAll.get(candidate)!;
    if (side === "head" && headValues.has(candidate)) return candidate;
  }
  return looseCandidates(fromPath, specifier)[0]!;
}

/** Closers before which a trailing comma changes nothing. */
const TRAILING_COMMA_CLOSERS: ReadonlySet<string> = new Set(["}", ")", "]"]);

/** Leaves after which a comma before `]` is an array hole, not a trailing comma. */
const ARRAY_HOLE_OPENERS: ReadonlySet<string> = new Set(["[", ","]);

/**
 * Whether the leaf at `index` is a trailing comma the formatter adds or
 * drops when it re-wraps a construct. Before `]` a comma that follows
 * `[` or another comma is an array hole and counts.
 */
function isFormatterComma(allLeaves: ReadonlyArray<Leaf>, index: number): boolean {
  if (allLeaves[index]?.text !== ",") return false;
  const next = allLeaves[index + 1]?.text;
  if (next === undefined || !TRAILING_COMMA_CLOSERS.has(next)) return false;
  return next !== "]" || !ARRAY_HOLE_OPENERS.has(allLeaves[index - 1]?.text ?? "");
}

export function tokenForms(
  path: string,
  text: string,
  side: "base" | "head",
  targetsAll: ReadonlyMap<string, string>,
  headValues: ReadonlySet<string>,
  trees?: TreeFiles,
): string[] {
  const sourceFile = parseSource(path, text);
  const spans = specifierSpans(path, text);
  const forms: string[] = [];
  const shape: string[] = [];
  const allLeaves = leaves(sourceFile, text, shape);
  const kept = allLeaves.filter((_, index) => !isFormatterComma(allLeaves, index));
  for (const leaf of kept) {
    const span = spans.find((entry) => leaf.start < entry.end && leaf.end > entry.start);
    if (span !== undefined) {
      forms.push(
        `spec:${canonicalSpecifier(path, span.value, side, targetsAll, headValues, trees)}`,
      );
      continue;
    }
    if (leaf.isString) {
      const normalized = side === "base" ? mappedText(leaf.value, targetsAll) : leaf.value;
      forms.push(`str:${normalized}`);
      continue;
    }
    forms.push(`${leaf.kind}:${leaf.text}`);
  }
  // The shape follows the tokens; a formatter comma leaves no mark in it.
  for (const mark of shape) {
    if (!mark.startsWith(LEAF_MARK)) forms.push(mark);
    else if (!isFormatterComma(allLeaves, Number(mark.slice(LEAF_MARK.length))))
      forms.push(LEAF_MARK);
  }
  return forms;
}

export function tokensEqual(
  basePath: string,
  baseText: string,
  headPath: string,
  headText: string,
  targetsAll: ReadonlyMap<string, string>,
  headValues: ReadonlySet<string>,
  trees?: TreeFiles,
): boolean {
  const base = tokenForms(basePath, baseText, "base", targetsAll, headValues, trees);
  const head = tokenForms(headPath, headText, "head", targetsAll, headValues, trees);
  return base.length === head.length && base.every((entry, index) => entry === head[index]);
}

/** The unchanged lines a diff shows on either side of a change. */
const CONTEXT_LINES = 3;

/** A changed middle past this many cells of the alignment table is reported as one change. */
const MAX_TABLE_CELLS = 16_777_216;

/**
 * The lines of a text, each with its line break. The last line of a text
 * that ends without one has none, so two texts that differ only in their
 * last line break differ in that line.
 */
function linesOf(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  const complete = lines.at(-1) === "";
  if (complete) lines.pop();
  return lines.map((line, index) => (complete || index < lines.length - 1 ? `${line}\n` : line));
}

/** A change: the base lines `[baseStart, baseEnd)` became the head lines `[headStart, headEnd)`. */
interface Change {
  readonly baseStart: number;
  readonly baseEnd: number;
  readonly headStart: number;
  readonly headEnd: number;
}

/**
 * The changes that turn the lines of `base` into those of `head`: the
 * two are aligned by their longest common subsequence after the common
 * prefix and suffix are left out. A middle too large for the table is
 * one change.
 */
function lineChanges(base: ReadonlyArray<string>, head: ReadonlyArray<string>): Change[] {
  let prefix = 0;
  while (prefix < base.length && prefix < head.length && base[prefix] === head[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < base.length - prefix &&
    suffix < head.length - prefix &&
    base[base.length - 1 - suffix] === head[head.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const count = base.length - prefix - suffix;
  const other = head.length - prefix - suffix;
  // aligned[a]: the head line of the middle the base line a is aligned with, or -1.
  const aligned = new Int32Array(count).fill(-1);
  if (count > 0 && other > 0 && (count + 1) * (other + 1) <= MAX_TABLE_CELLS) {
    // common[a * width + b]: the length of the longest common subsequence of
    // the base lines from a and the head lines from b.
    const width = other + 1;
    const common = new Uint32Array((count + 1) * width);
    for (let a = count - 1; a >= 0; a -= 1) {
      for (let b = other - 1; b >= 0; b -= 1) {
        common[a * width + b] =
          base[prefix + a] === head[prefix + b]
            ? common[(a + 1) * width + b + 1]! + 1
            : Math.max(common[(a + 1) * width + b]!, common[a * width + b + 1]!);
      }
    }
    let a = 0;
    let b = 0;
    while (a < count && b < other) {
      if (base[prefix + a] === head[prefix + b]) {
        aligned[a] = b;
        a += 1;
        b += 1;
      } else if (common[(a + 1) * width + b]! >= common[a * width + b + 1]!) {
        a += 1;
      } else {
        b += 1;
      }
    }
  }
  const changes: Change[] = [];
  let a = 0;
  let b = 0;
  while (a < count || b < other) {
    const start = a;
    const otherStart = b;
    while (a < count && aligned[a] === -1) a += 1;
    // The base line a is aligned with the head line aligned[a]; the head
    // lines before it, up to the end of the middle, are new.
    const alignedTo = a < count ? aligned[a]! : other;
    while (b < alignedTo) b += 1;
    if (a > start || b > otherStart) {
      changes.push({
        baseStart: prefix + start,
        baseEnd: prefix + a,
        headStart: prefix + otherStart,
        headEnd: prefix + b,
      });
    }
    if (a < count) {
      a += 1;
      b += 1;
    }
  }
  return changes;
}

/** The range of a hunk header: its first line and its count, as a unified diff writes them. */
function range(start: number, end: number): string {
  const count = end - start;
  if (count === 1) return `${start + 1}`;
  return `${count === 0 ? start : start + 1},${count}`;
}

/**
 * The unified diff of two texts by lines: every changed line once, with
 * {@link CONTEXT_LINES} unchanged lines around it and a hunk header in
 * the form a unified diff writes it.
 */
export function lineDiff(path: string, baseText: string, headText: string): string {
  const base = linesOf(baseText);
  const head = linesOf(headText);
  const changes = lineChanges(base, head);
  const lines = [`--- ${path} (base)`, `+++ ${path} (head)`];
  const show = (mark: string, line: string): void => {
    const complete = line.endsWith("\n");
    lines.push(`${mark}${complete ? line.slice(0, -1) : line}`);
    if (!complete) lines.push("\\ No newline at end of file");
  };
  for (let index = 0; index < changes.length;) {
    // Changes less than two runs of context apart share one hunk.
    let last = index;
    while (
      last + 1 < changes.length &&
      changes[last + 1]!.baseStart - changes[last]!.baseEnd <= 2 * CONTEXT_LINES
    ) {
      last += 1;
    }
    const first = changes[index]!;
    const final = changes[last]!;
    const baseStart = Math.max(0, first.baseStart - CONTEXT_LINES);
    const headStart = Math.max(0, first.headStart - CONTEXT_LINES);
    const baseEnd = Math.min(base.length, final.baseEnd + CONTEXT_LINES);
    const headEnd = Math.min(head.length, final.headEnd + CONTEXT_LINES);
    lines.push(`@@ -${range(baseStart, baseEnd)} +${range(headStart, headEnd)} @@`);
    for (let at = baseStart; at < first.baseStart; at += 1) show(" ", base[at]!);
    for (let at = index; at <= last; at += 1) {
      const change = changes[at]!;
      for (let line = change.baseStart; line < change.baseEnd; line += 1) {
        show("-", base[line]!);
      }
      for (let line = change.headStart; line < change.headEnd; line += 1) {
        show("+", head[line]!);
      }
      const until = at < last ? changes[at + 1]!.baseStart : final.baseEnd;
      for (let line = change.baseEnd; line < until; line += 1) show(" ", base[line]!);
    }
    for (let at = final.baseEnd; at < baseEnd; at += 1) show(" ", base[at]!);
    index = last + 1;
  }
  return lines.join("\n");
}

function multisetEqual(a: string, b: string): boolean {
  const left = a.split("\n").toSorted(compareCodeUnits);
  const right = b.split("\n").toSorted(compareCodeUnits);
  return left.length === right.length && left.every((line, index) => line === right[index]);
}

/** A repository path: two or more segments joined by `/`, a directory with its closing `/`. */
const PATH_TEXT = "[A-Za-z0-9_.@-]+(?:/[A-Za-z0-9_.@-]+)+/?";

/** A line of a data file that names a path: a row of a table, a list or a record. */
const NAMES_PATH = new RegExp(PATH_TEXT);

/** A line of code or of a workflow that holds one path and nothing else: an element of a list. */
const LONE_PATH = new RegExp(`^\\s*(?:-\\s+)?(["'\`]?)${PATH_TEXT}\\1,?\\s*$`);

/** Files whose lines are data: any line that names a path is an entry of a registry. */
const DATA_EXTENSIONS: ReadonlyArray<string> = [".md", ".txt", ".tsv", ".csv", ".jsonl"];

/** Code files: a run of lone paths is a registry only inside an array literal. */
const CODE_EXTENSIONS: ReadonlyArray<string> = [".ts", ".js", ".mjs", ".cjs"];

/** Workflow files: a run of lone paths is a registry only as items of a block list. */
const WORKFLOW_EXTENSIONS: ReadonlyArray<string> = [".yml", ".yaml"];

/**
 * The line that opens an array literal held as a registry: the initializer
 * of a declaration (`= [`) or the value of an object property (`key: [`),
 * bare or wrapped as `Object.freeze([` or `new Set([`. Any other array
 * that is an argument of a call, such as the argv of a command, keeps its
 * order and opens no registry.
 */
const REGISTRY_OPEN =
  /(?:(?:^|[^=!<>])=|^\s*(?:[A-Za-z_$][\w$]*|"[^"]*"|'[^']*')\s*:)\s*(?:(?:Object\.freeze|new\s+Set)\(\s*)?\[$/;

/** The mark that closes an array literal around a run of entries. */
const ARRAY_CLOSE = "]";

/** The mark of an item of a block list. */
const LIST_ITEM = /^\s*-\s/;

/** How lines of a file are read as a registry ordered by path. */
interface RegistryReading {
  /** Whether a line is an entry of a registry. */
  readonly isEntry: (line: string) => boolean;
  /**
   * Whether the run of entries between the line before it and the line
   * after it (undefined at either end of the file) is a registry: a run
   * of arguments of a call, for example, is no list and keeps its order.
   */
  readonly isList: (
    run: ReadonlyArray<string>,
    before: string | undefined,
    after: string | undefined,
  ) => boolean;
}

/** How the lines of `path` are read as a registry ordered by path, or null for none. */
function registryReading(path: string): RegistryReading | null {
  if (DATA_EXTENSIONS.some((extension) => path.endsWith(extension))) {
    return { isEntry: (line) => NAMES_PATH.test(line), isList: () => true };
  }
  if (CODE_EXTENSIONS.some((extension) => path.endsWith(extension))) {
    return {
      isEntry: (line) => LONE_PATH.test(line),
      isList: (_run, before, after) =>
        before !== undefined &&
        after !== undefined &&
        REGISTRY_OPEN.test(before.trimEnd()) &&
        after.trimStart().startsWith(ARRAY_CLOSE),
    };
  }
  if (WORKFLOW_EXTENSIONS.some((extension) => path.endsWith(extension))) {
    return {
      isEntry: (line) => LONE_PATH.test(line),
      isList: (run) => run.every((line) => LIST_ITEM.test(line)),
    };
  }
  return null;
}

/**
 * Whether `head` is `mapped` with only its registries re-sorted: every
 * line that is no entry stays where it was, and every run of entries
 * holds the lines it held and is either unchanged or sorted, since only
 * a registry ordered by path may be re-sorted by a move. A statement
 * that names a path is no entry of a code file, and a run of lone paths
 * outside an array literal held by a declaration or a property, such
 * as the arguments of a call or an array passed to one, is no
 * registry, so reordering either is a change of the code.
 */
export function registryEqual(path: string, mapped: string, head: string): boolean {
  const reading = registryReading(path);
  if (reading === null || !multisetEqual(mapped, head)) return false;
  const { isEntry, isList } = reading;
  const before = mapped.split("\n");
  const after = head.split("\n");
  let index = 0;
  while (index < after.length) {
    if (!isEntry(after[index]!)) {
      if (before[index] !== after[index]) return false;
      index += 1;
      continue;
    }
    let end = index;
    while (end < after.length && isEntry(after[end]!)) end += 1;
    const was = before.slice(index, end);
    const now = after.slice(index, end);
    const sorted = now.every((line, at) => at === 0 || compareCodeUnits(now[at - 1]!, line) <= 0);
    const same = was.every((line, at) => line === now[at]);
    if (
      !same &&
      (!sorted ||
        !isList(now, after[index - 1], after[end]) ||
        !multisetEqual(was.join("\n"), now.join("\n")))
    ) {
      return false;
    }
    index = end;
  }
  return true;
}

export function isSubMultiset(subset: string, superset: string): boolean {
  const counts = new Map<string, number>();
  for (const line of superset.split("\n")) counts.set(line, (counts.get(line) ?? 0) + 1);
  for (const line of subset.split("\n")) {
    const left = counts.get(line) ?? 0;
    if (left === 0) return false;
    counts.set(line, left - 1);
  }
  return true;
}

interface CatalogueIdentity {
  readonly name: string;
  readonly layer: unknown;
  readonly tier: unknown;
  readonly units: unknown;
  readonly groups: unknown;
}

function catalogueIdentity(row: unknown): CatalogueIdentity | null {
  if (typeof row !== "object" || row === null || Array.isArray(row)) return null;
  const record = row as Record<string, unknown>;
  if (typeof record["name"] !== "string") return null;
  return {
    name: record["name"],
    layer: record["layer"],
    tier: record["tier"],
    units: record["units"],
    groups: record["groups"],
  };
}

/**
 * The head name of every base row: the row of the same name, or the
 * unmatched head row named after a unit of the base row, a row renamed
 * after the directory that becomes its root (such as `core/machine`
 * to `core/runtime`). Any other new row of the head matches no base
 * row, and a base row that no head row names, that two head rows could
 * be renamed from, or whose candidate another base row could claim, is
 * left unmapped.
 */
export function catalogueRowNames(
  baseRows: ReadonlyArray<unknown>,
  headRows: ReadonlyArray<unknown>,
): Map<string, string> {
  const base = baseRows.map(catalogueIdentity).filter((row) => row !== null);
  const head = headRows.map(catalogueIdentity).filter((row) => row !== null);
  const headByName = new Map(head.map((row) => [row.name, row] as const));
  const names = new Map<string, string>();
  const used = new Set<string>();
  for (const row of base) {
    if (headByName.has(row.name)) {
      names.set(row.name, row.name);
      used.add(row.name);
    }
  }
  const remainingHead = head.filter((row) => !used.has(row.name));
  // Every candidate is read before any is taken, so that neither the order
  // of the head rows nor the order of the base rows decides a rename.
  const candidatesOf = new Map<string, CatalogueIdentity[]>();
  const claims = new Map<string, number>();
  for (const row of base) {
    if (names.has(row.name)) continue;
    const found = remainingHead.filter(
      (candidate) =>
        Array.isArray(row.units) &&
        row.units.includes(candidate.name) &&
        canonical(candidate.layer) === canonical(row.layer) &&
        canonical(candidate.tier) === canonical(row.tier),
    );
    candidatesOf.set(row.name, found);
    for (const candidate of found) {
      claims.set(candidate.name, (claims.get(candidate.name) ?? 0) + 1);
    }
  }
  // A base row with two candidates, or a candidate two base rows could
  // claim, leaves the rename open: the base row stays unmapped.
  for (const [name, found] of candidatesOf) {
    const [match] = found;
    if (match !== undefined && found.length === 1 && claims.get(match.name) === 1) {
      names.set(name, match.name);
    }
  }
  return names;
}

/** The units and groups of a row, as strings; anything else counts as none. */
function unitsAndGroups(row: Record<string, unknown>): string[] {
  return [row["units"], row["groups"]].flatMap((list) =>
    Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === "string") : [],
  );
}

/** The entries a row claims as a planned owner: its own name and its listed units and groups. */
function claimedEntries(row: Record<string, unknown>): string[] {
  const name = typeof row["name"] === "string" ? [row["name"]] : [];
  return [...new Set([...name, ...unitsAndGroups(row)])];
}

/**
 * Whether the head catalogue follows from the base one under a
 * relocation: every base row keeps its fixed fields, or is renamed after
 * one of its units; an added row takes at least one unit or group a base
 * row held and nothing else, a module split off another one, and keeps
 * the fixed fields of every row it takes from; a group moved to an added
 * row claims the matching flat-root files that the retained row owned
 * through it in the base and no longer claims; and the mark of a
 * hypothesis settles only on a row that lost a unit or a group to an
 * added row. The units, groups, `allow` and `intended` of a row move
 * freely.
 */
export function compareCatalogue(
  baseText: string,
  headText: string,
  flatRootFiles: ReadonlyArray<string> = [],
): boolean {
  let base: unknown;
  let head: unknown;
  try {
    base = JSON.parse(baseText) as unknown;
    head = JSON.parse(headText) as unknown;
  } catch {
    return false;
  }
  const strip = (value: unknown): unknown => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
    return (value as Record<string, unknown>)["modules"];
  };
  const baseModules = strip(base);
  const headModules = strip(head);
  if (!Array.isArray(baseModules) || !Array.isArray(headModules)) return false;
  // A head row without a name, or a second row of one name, is no
  // catalogue: the first of two would escape every comparison below.
  const headRows: Array<Record<string, unknown>> = [];
  for (const row of headModules) {
    if (typeof row !== "object" || row === null || Array.isArray(row)) return false;
    if (typeof (row as Record<string, unknown>)["name"] !== "string") return false;
    headRows.push(row as Record<string, unknown>);
  }
  if (new Set(headRows.map((row) => row["name"])).size !== headRows.length) return false;
  const parsedBase = parseCatalogue(baseText);
  const parsedHead = parseCatalogue(headText);
  if (!("catalogue" in parsedBase) || !("catalogue" in parsedHead)) return false;
  const baseClaimant = flatRootClaimant(parsedBase.catalogue);
  const headClaimant = flatRootClaimant(parsedHead.catalogue);
  const names = catalogueRowNames(baseModules, headModules);
  const records = (rows: ReadonlyArray<unknown>): Array<Record<string, unknown>> =>
    rows.flatMap((row) =>
      typeof row === "object" && row !== null && !Array.isArray(row)
        ? [row as Record<string, unknown>]
        : [],
    );
  const headByName = new Map(headRows.map((row) => [row["name"] as string, row] as const));
  const renamed = new Set(names.values());
  const added = [...headByName].filter(([name]) => !renamed.has(name));
  const addedByName = new Map(added);
  const baseByName = new Map(
    records(baseModules)
      .filter((row) => typeof row["name"] === "string")
      .map((row) => [row["name"] as string, row] as const),
  );
  const groupsOf = (row: Record<string, unknown>): string[] =>
    Array.isArray(row["groups"])
      ? row["groups"].filter((entry): entry is string => typeof entry === "string")
      : [];
  const baseEntries = new Set(records(baseModules).flatMap(claimedEntries));
  // A unit or a group lies in one row: a module split off another one
  // takes it, and the row it leaves no longer claims it. A row claims
  // its own name as a unit, as the ownership lookup does.
  const holders = new Map<string, number>();
  for (const row of headRows) {
    for (const entry of claimedEntries(row)) holders.set(entry, (holders.get(entry) ?? 0) + 1);
  }
  const movable = new Set(["name", "units", "groups", "allow", "intended"]);
  const fixed = (row: Record<string, unknown>): unknown => {
    const copy: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(row)) {
      if (!movable.has(key) && key !== "hypothesis") copy[key] = entry;
    }
    return copy;
  };
  // A module split off another one keeps the layer, the tier and every
  // other fixed field of each row it takes a unit or a group from.
  const origins = (entries: ReadonlyArray<string>): Array<Record<string, unknown>> =>
    records(baseModules).filter((row) =>
      claimedEntries(row).some((entry) => entries.includes(entry)),
    );
  // Only a validated transfer from a base row to an added row justifies
  // settling a hypothesis. An added row whose own name is a unit a base
  // row held is held to the same uniqueness and fixed-field rules as a
  // listed unit; a fresh root name that claims no base unit stays free.
  const transfers = new Set<string>();
  for (const [name, row] of added) {
    const listed = unitsAndGroups(row);
    if (listed.length === 0) return false;
    const claimedName = baseEntries.has(name);
    const entries = claimedName && !listed.includes(name) ? [name, ...listed] : listed;
    if (
      listed.some((entry) => !baseEntries.has(entry) || holders.get(entry) !== 1) ||
      (claimedName && holders.get(name) !== 1) ||
      origins(entries).some((origin) => canonical(fixed(origin)) !== canonical(fixed(row)))
    ) {
      return false;
    }
    for (const entry of listed) transfers.add(entry);
    if (claimedName) transfers.add(name);
  }
  // A group moved from a retained row to an added row is transferred only
  // when the added row claims the flat-root files the retained row owned
  // through it in the base: a broader group of the retained row may still
  // claim them ahead of the added row. A matching file an earlier row
  // owned in the base never belonged to the retained row and stays apart,
  // unless the earlier row transferred its own matching group onward.
  const earlierOwnerKept = (file: string, baseOwner: string, headOwner: string): boolean => {
    const source = baseByName.get(baseOwner);
    const headRow = headByName.get(headOwner);
    if (source === undefined || headRow === undefined || !addedByName.has(headOwner)) {
      return false;
    }
    const relative = file.slice(SOURCE_PREFIX.length);
    const headClaims = claimedEntries(headRow);
    return groupsOf(source).some(
      (group) => headClaims.includes(group) && groupPattern(group).test(relative),
    );
  };
  for (const [baseName, headName] of names) {
    const baseRow = baseByName.get(baseName);
    const headRow = headByName.get(headName);
    if (baseRow === undefined || headRow === undefined) continue;
    const headClaims = claimedEntries(headRow);
    for (const group of groupsOf(baseRow)) {
      if (headClaims.includes(group)) continue;
      const destination = added.find(([, row]) => claimedEntries(row).includes(group));
      if (destination === undefined) continue;
      const destinationName = destination[0];
      const pattern = groupPattern(group);
      for (const file of flatRootFiles) {
        if (!file.startsWith(SOURCE_PREFIX) || !isFlatRootFile(file)) continue;
        if (!pattern.test(file.slice(SOURCE_PREFIX.length))) continue;
        const baseOwner = baseClaimant(file)?.name;
        const headOwner = headClaimant(file)?.name;
        if (baseOwner !== baseName) {
          const expectedOwner = baseOwner === undefined ? undefined : names.get(baseOwner);
          if (headOwner === expectedOwner) continue;
          if (
            baseOwner !== undefined &&
            headOwner !== undefined &&
            earlierOwnerKept(file, baseOwner, headOwner)
          ) {
            continue;
          }
          return false;
        }
        if (headOwner !== destinationName) return false;
      }
    }
  }
  for (const row of baseModules) {
    if (typeof row !== "object" || row === null || Array.isArray(row)) return false;
    const baseRow = row as Record<string, unknown>;
    if (typeof baseRow["name"] !== "string") return false;
    const headName = names.get(baseRow["name"]);
    if (headName === undefined) return false;
    const headRow = headByName.get(headName);
    if (headRow === undefined) return false;
    if (canonical(fixed(baseRow)) !== canonical(fixed(headRow))) return false;
    const baseHypothesis = baseRow["hypothesis"];
    const headHypothesis = headRow["hypothesis"];
    if (canonical(baseHypothesis) !== canonical(headHypothesis)) {
      // A mark settles on the row a module was split off, never elsewhere.
      const headClaims = claimedEntries(headRow);
      const split = claimedEntries(baseRow).some(
        (entry) => transfers.has(entry) && !headClaims.includes(entry),
      );
      if (!(baseHypothesis === true && headHypothesis === false && split)) return false;
    }
  }
  return true;
}

/** The escape a JSON string uses for a separator. */
const JSON_ESCAPED_SEPARATOR = "\\/";

/** A text with the moves applied, or itself when no move map is given. */
function mapRaw(text: string, moves: ReadonlyMap<string, string> | null): string {
  return moves === null ? text : mappedText(text, moves);
}

/** The moves plus their form with every separator escaped as a JSON string writes it. */
function jsonTextMoves(moves: ReadonlyMap<string, string>): Map<string, string> {
  const all = new Map(moves);
  for (const [from, to] of moves) {
    all.set(
      from.replaceAll("/", JSON_ESCAPED_SEPARATOR),
      to.replaceAll("/", JSON_ESCAPED_SEPARATOR),
    );
  }
  return all;
}

/** A JSON string token decoded by `JSON.parse`, or null when malformed or unterminated. */
function decodedJsonString(raw: string): string | null {
  try {
    return JSON.parse(raw) as string;
  } catch {
    return null;
  }
}

/** The quote of a JSON string, the only kind of string decoded. */
const JSON_QUOTE = '"';
/** The quote of a string some JSON readers accept, kept as written. */
const SINGLE_QUOTE = "'";
const LINE_COMMENT_OPEN = "//";
const BLOCK_COMMENT_OPEN = "/*";
const BLOCK_COMMENT_CLOSE = "*/";

/** Whether a character ends a line, which also ends a line comment or an open string. */
function isLineBreak(char: string | undefined): boolean {
  return char === "\n" || char === "\r";
}

/**
 * Where a string opened by the quote at `start` stops: after its closing
 * quote, `closed`, or at the line break or the end of the text that
 * leaves it open. A later quote inside an open string opens no string
 * that closes either, so the scan resumes where it stopped.
 */
function quotedEnd(
  text: string,
  start: number,
): { readonly end: number; readonly closed: boolean } {
  const quote = text[start];
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (isLineBreak(char)) return { end: index, closed: false };
    if (char === quote) return { end: index + 1, closed: true };
  }
  return { end: text.length, closed: false };
}

/** Where a comment opened at `start` ends, or -1 when no comment opens there. */
function commentEnd(text: string, start: number): number {
  if (text.startsWith(LINE_COMMENT_OPEN, start)) {
    let index = start + LINE_COMMENT_OPEN.length;
    while (index < text.length && !isLineBreak(text[index])) index += 1;
    return index;
  }
  if (!text.startsWith(BLOCK_COMMENT_OPEN, start)) return -1;
  const close = text.indexOf(BLOCK_COMMENT_CLOSE, start + BLOCK_COMMENT_OPEN.length);
  return close < 0 ? text.length : close + BLOCK_COMMENT_CLOSE.length;
}

/**
 * A non-strict JSON text with the moves applied: each well-formed
 * double-quoted JSON string becomes its decoded and mapped value as a JSON
 * string, so an escaped separator is mapped too, while the rest of the
 * text, comments, single-quoted strings and malformed or unterminated
 * strings included, is mapped as one text so a path written outside a
 * string is mapped as well. A quote inside a comment or another string
 * opens no string, so decoding never turns comment or string text into
 * document text. The head side, with no moves, decodes the same strings
 * the same way, so the escaping style of a double-quoted JSON string
 * never makes the two sides differ.
 */
function mappedJsonText(text: string, moves: ReadonlyMap<string, string> | null): string {
  const rawMoves = moves === null ? null : jsonTextMoves(moves);
  const chunks: string[] = [];
  let cursor = 0;
  let index = 0;
  while (index < text.length) {
    const comment = commentEnd(text, index);
    if (comment >= 0) {
      index = comment;
      continue;
    }
    const char = text[index];
    if (char !== JSON_QUOTE && char !== SINGLE_QUOTE) {
      index += 1;
      continue;
    }
    const { end, closed } = quotedEnd(text, index);
    const decoded =
      closed && char === JSON_QUOTE ? decodedJsonString(text.slice(index, end)) : null;
    if (decoded === null) {
      index = end;
      continue;
    }
    if (index > cursor) chunks.push(mapRaw(text.slice(cursor, index), rawMoves));
    chunks.push(JSON.stringify(mapRaw(decoded, moves)));
    cursor = end;
    index = end;
  }
  if (cursor < text.length) chunks.push(mapRaw(text.slice(cursor), rawMoves));
  return chunks.join("");
}

/**
 * The tokens of a strict JSON text: a string by its decoded value mapped
 * and encoded as a JSON string, any other token as written. Trivia is
 * skipped, so a formatter re-wrap passes.
 */
function jsonTokens(text: string, moves: ReadonlyMap<string, string> | null): string[] {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, text);
  const tokens: string[] = [];
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    if (kind !== ts.SyntaxKind.StringLiteral) {
      tokens.push(scanner.getTokenText());
      continue;
    }
    const value = scanner.getTokenValue();
    tokens.push(JSON.stringify(mapRaw(value, moves)));
  }
  return tokens;
}

/** Whether a text is a strict JSON document. */
function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether two JSON texts hold the same tokens in the same order, whatever
 * their whitespace, with the string tokens of the base mapped first: a
 * formatter re-wraps lines and never reorders a document, drops a repeated
 * key or rewrites the digits of a number, all of which a comparison of
 * parsed values would hide. A text that is not strict JSON is compared as
 * written, with its decoded string tokens and the text around them mapped.
 */
export function jsonReferenceMatches(
  baseText: string,
  headText: string,
  moves: ReadonlyMap<string, string>,
): boolean {
  if (!isJson(baseText) || !isJson(headText)) {
    return mappedJsonText(baseText, moves) === mappedJsonText(headText, null);
  }
  const base = jsonTokens(baseText, moves);
  const head = jsonTokens(headText, null);
  return base.length === head.length && base.every((token, index) => token === head[index]);
}

/** The fields of an exception a direct relocation rewrites when its file moves. */
const MOVABLE_EXCEPTION_FIELDS: ReadonlySet<string> = new Set(["imports", "until"]);

/** An exception without the fields a move rewrites. */
function fixedExceptionFields(entry: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(entry).filter(([key]) => !MOVABLE_EXCEPTION_FIELDS.has(key)),
  );
}

export interface HeadContext {
  readonly catalogue: Catalogue;
  readonly moduleOf: ReadonlyMap<string, string>;
}

/** The validated shims of the base and head trees, read through their targets. */
export interface DeclaredShims {
  readonly base: ShimTargets;
  readonly head: ShimTargets;
}

export function compareDeclared(
  path: string,
  baseText: string,
  headText: string,
  targetsAll: ReadonlyMap<string, string>,
  headContext: HeadContext | null,
  shims: () => DeclaredShims,
  baseCatalogue: Catalogue | null = null,
): string | null {
  let base: unknown;
  let head: unknown;
  try {
    base = JSON.parse(baseText) as unknown;
    head = JSON.parse(headText) as unknown;
  } catch {
    return "a declaration is no JSON";
  }
  if (
    typeof base !== "object" ||
    base === null ||
    Array.isArray(base) ||
    typeof head !== "object" ||
    head === null ||
    Array.isArray(head)
  ) {
    return "a declaration is no object";
  }
  const baseRecord = base as Record<string, unknown>;
  const headRecord = head as Record<string, unknown>;
  const hasExceptions = (record: Record<string, unknown>): boolean =>
    Object.prototype.hasOwnProperty.call(record, "exceptions");
  const { exceptions: baseExceptions, ...baseRest } = baseRecord;
  const { exceptions: headExceptions, ...headRest } = headRecord;
  if (canonical(baseRest) !== canonical(headRest)) {
    return "a declaration differs outside its exceptions";
  }
  if (!hasExceptions(baseRecord) && !hasExceptions(headRecord)) return null;
  if (!Array.isArray(baseExceptions) || !Array.isArray(headExceptions)) {
    return "the exceptions are no lists";
  }
  if (baseExceptions.length !== headExceptions.length) return "the exceptions changed count";
  let unit: string | null = null;
  try {
    unit = unitOf(path);
  } catch {
    unit = null;
  }
  const headEntries = new Map<string, Record<string, unknown>>();
  for (const entry of headExceptions) {
    if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
      const record = entry as Record<string, unknown>;
      if (typeof record["imports"] === "string") headEntries.set(record["imports"], record);
    }
  }
  for (const entry of baseExceptions) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return "an exception is no object";
    }
    const record = entry as Record<string, unknown>;
    if (typeof record["imports"] !== "string") return "an exception names no file";
    const from = `src/${record["imports"]}`;
    const mapped = targetsAll.get(from) ?? from;
    const expectedImports = mapped.slice("src/".length);
    const headEntry = headEntries.get(expectedImports);
    if (headEntry === undefined) return `${record["imports"]} does not follow the mapping`;
    if (!targetsAll.has(from)) {
      if (canonical(fixedExceptionFields(headEntry)) !== canonical(fixedExceptionFields(record))) {
        return `the exception of ${expectedImports} changed though its file did not move`;
      }
      // Only the catalogue edit changes it: the base condition was the
      // form under the base catalogue, the head condition is the form
      // under the head catalogue. An unchanged condition must still
      // follow a transition the catalogue edit derives.
      const resolved = shims();
      const form = (catalogue: Catalogue | null, targets: ShimTargets): string | null =>
        catalogue === null || unit === null
          ? null
          : untilFor(unit, targets.get(mapped) ?? mapped, catalogue, flatRootClaimant(catalogue));
      const baseForm = form(baseCatalogue, resolved.base);
      const headForm = form(headContext?.catalogue ?? null, resolved.head);
      const transition =
        baseForm !== null &&
        headForm !== null &&
        headForm !== baseForm &&
        record["until"] === baseForm;
      if (canonical(headEntry["until"]) !== canonical(record["until"])) {
        if (!transition || headEntry["until"] !== headForm) {
          return `the exception of ${expectedImports} changed though its file did not move`;
        }
      } else if (transition) {
        return `the until of ${expectedImports} must read "${headForm}"`;
      }
      continue;
    }
    if (canonical(fixedExceptionFields(headEntry)) !== canonical(fixedExceptionFields(record))) {
      return `the exception of ${expectedImports} changed beyond its path and its until`;
    }
    if (headContext !== null && unit !== null) {
      const claimant = flatRootClaimant(headContext.catalogue);
      const form = untilFor(unit, mapped, headContext.catalogue, claimant);
      if (form !== null && headEntry["until"] !== form) {
        return `the until of ${expectedImports} must read "${form}"`;
      }
    }
  }
  return null;
}
