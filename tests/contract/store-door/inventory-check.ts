/**
 * The check of the store remainder inventory (`docs/module-store-remainder.md`,
 * design Decision 4 of the change `store-door`).
 *
 * The inventory lists every TypeScript file left in the old feeds of the
 * catalogue row that owns the unit `core/store`, by the first claim of the
 * catalogue: a file of a unit belongs to the first row listing that unit,
 * a file directly in a flat root to the first row with a group pattern
 * that matches it. The engine directory, the format text leaf and the
 * dormant relocation forwarders are left out; the forwarders are reported
 * apart.
 *
 * Every function here takes the repository root, so the same code checks
 * the real tree and the synthetic copies of the negative cases. Each
 * problem is one line that starts with its code.
 *
 *   bun tests/contract/store-door/inventory-check.ts   print the problems and the rows the tree needs
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import ts from "typescript-api";

/** The repository this file belongs to. */
export const REPO = resolve(import.meta.dir, "..", "..", "..");
export const INVENTORY_FILE = "docs/module-store-remainder.md";
export const CATALOGUE_FILE = "docs/module-catalogue.json";
export const HEADER = "| Path | Kind | Symbols | Owner | Removal predicate | Note |";
export const SEPARATOR = "| --- | --- | --- | --- | --- | --- |";
export const KINDS: ReadonlyArray<string> = ["compatibility", "domain", "host", "portable"];
/** The unit whose first claimant is the row the inventory belongs to. */
export const FEED_UNIT = "core/store";
/** The engine itself, never inventoried. */
export const ENGINE_DIR = "src/core/store-engine/";
/** The format text leaf, covered by the declaration's exception, never inventoried. */
export const EXCLUDED_FILES: ReadonlyArray<string> = ["src/core/store/format-doc-text.ts"];
export const WHOLE = "*";
export const FILE_GONE = "file-gone";
export const SYMBOLS_GONE = "symbols-gone";
export const UNIT_DECLARED = "unit-declared:";

const CELLS = 6;
/** The byte order mark a checkout on some platforms may lead a file with. */
export const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
/** Characters that would make a cell more than plain text. */
const MARKUP = /[`[\]<>\\*]/;
const FORWARDER_HEAD = /^\/\/ relocation-shim: remove when \S.*$/;
const FORWARDER_STAR = /^export \* from "([^"]+)";$/;
/** The top directories whose TypeScript files may import a source file. */
const IMPORTER_ROOTS: ReadonlyArray<string> = ["src", "tests", "scripts", "hooks", "plugins"];

/** Comparison by UTF-16 code units, the order the inventory is sorted in. */
export function codeUnitOrder(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export interface InventoryRow {
  /** Line number in the document, from 1. */
  readonly line: number;
  readonly path: string;
  readonly kind: string;
  /** The covered exports, or {@link WHOLE} for a whole file. */
  readonly symbols: ReadonlyArray<string> | typeof WHOLE;
  readonly symbolsCell: string;
  readonly owner: string;
  readonly predicate: string;
  readonly note: string;
}

export interface Inventory {
  readonly rows: ReadonlyArray<InventoryRow>;
  /** Problems of the document itself, found without the tree. */
  readonly problems: ReadonlyArray<string>;
}

function normalised(text: string): string {
  return (text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text).replace(/\r\n?/g, "\n");
}

/** Parse the one table of the document and check its form. */
export function parseInventory(text: string): Inventory {
  const lines = normalised(text).split("\n");
  const problems: string[] = [];
  const headers = lines.flatMap((l, i) => (l === HEADER ? [i] : []));
  if (headers.length !== 1) {
    return { rows: [], problems: [`schema the header stands ${headers.length} times`] };
  }
  const head = headers[0]!;
  if (lines[head + 1] !== SEPARATOR)
    problems.push("schema the separator does not follow the header");
  let end = head + 2;
  while (end < lines.length && lines[end]!.startsWith("|")) end += 1;
  lines.forEach((l, i) => {
    if (l.trimStart().startsWith("|") && (i < head || i >= end)) {
      problems.push(`schema line ${i + 1} is a table line outside the inventory`);
    }
  });
  const rows: InventoryRow[] = [];
  for (let i = head + 2; i < end; i++) {
    const row = parseRow(lines[i]!, i + 1, problems);
    if (row !== null) rows.push(row);
  }
  for (let i = 1; i < rows.length; i++) {
    if (compareRows(rows[i - 1]!, rows[i]!) >= 0) problems.push(`unsorted line ${rows[i]!.line}`);
  }
  return { rows, problems };
}

function parseRow(text: string, line: number, problems: string[]): InventoryRow | null {
  const parts = text.split("|");
  if (parts.length !== CELLS + 2 || parts[0] !== "" || parts[CELLS + 1] !== "") {
    problems.push(`schema line ${line} does not hold exactly ${CELLS} cells`);
    return null;
  }
  const raw = parts.slice(1, CELLS + 1);
  const cells = raw.map((c) => c.trim());
  let ok = true;
  raw.forEach((c, k) => {
    if (cells[k] === "") {
      problems.push(`blank-cell line ${line} cell ${k + 1}`);
      ok = false;
    } else if (c !== ` ${cells[k]} `) {
      problems.push(`schema line ${line} cell ${k + 1} is not one space from its bars`);
      ok = false;
    }
  });
  if (!ok) return null;
  const [path, kind, symbolsCell, owner, predicate, note] = cells as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  for (const [k, cell] of cells.entries()) {
    if (k === 2 && cell === WHOLE) continue;
    if (MARKUP.test(cell)) problems.push(`markup line ${line} cell ${k + 1}`);
  }
  if (!KINDS.includes(kind)) problems.push(`unknown-kind line ${line} ${kind}`);
  let symbols: ReadonlyArray<string> | typeof WHOLE = WHOLE;
  if (symbolsCell !== WHOLE) {
    const names = symbolsCell.split(",").map((s) => s.trim());
    const canonical = [...new Set(names)].toSorted(codeUnitOrder);
    if (
      names.some((n) => !IDENTIFIER.test(n)) ||
      canonical.join(", ") !== symbolsCell ||
      canonical.length !== names.length
    ) {
      problems.push(`symbols-unsorted line ${line}`);
    }
    symbols = names;
  }
  return { line, path, kind, symbols, symbolsCell, owner, predicate, note };
}

function compareRows(a: InventoryRow, b: InventoryRow): number {
  return (
    codeUnitOrder(a.path, b.path) ||
    codeUnitOrder(a.owner, b.owner) ||
    codeUnitOrder(a.kind, b.kind) ||
    codeUnitOrder(a.symbolsCell, b.symbolsCell)
  );
}

// ---- the tree

interface CatalogueRow {
  readonly name: string;
  readonly units: ReadonlyArray<string>;
  readonly groups: ReadonlyArray<string>;
}

export function readCatalogue(root: string): ReadonlyArray<CatalogueRow> {
  const raw = JSON.parse(readFileSync(join(root, CATALOGUE_FILE), "utf8")) as {
    modules: CatalogueRow[];
  };
  return raw.modules;
}

/** The unit of a path relative to `src/`, as the catalogue reads it. */
export function unitOf(rel: string): string {
  const parts = rel.split("/");
  if (parts[0] !== "core") return parts[0]!;
  if (parts.length === 2) return "core/(flat)";
  if (parts[1] !== "brain") return `core/${parts[1]}`;
  if (parts.length === 3) return "core/brain/(flat)";
  return `core/brain/${parts[2]}`;
}

function isFlat(rel: string): boolean {
  const dir = rel.slice(0, Math.max(rel.lastIndexOf("/"), 0));
  return dir === "core" || dir === "core/brain";
}

function escapeRegex(text: string): string {
  return text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

/** A group pattern: only `*` is a wildcard, for characters of one file name. */
function patternRegex(pattern: string): RegExp {
  return new RegExp(`^${pattern.split("*").map(escapeRegex).join("[^/]*")}$`);
}

/** The first catalogue row that claims `rel` (relative to `src/`), or `null`. */
export function firstClaim(catalogue: ReadonlyArray<CatalogueRow>, rel: string): string | null {
  if (!isFlat(rel)) {
    const unit = unitOf(rel);
    return catalogue.find((row) => row.units.includes(unit))?.name ?? null;
  }
  for (const row of catalogue) {
    for (const group of row.groups) if (patternRegex(group).test(rel)) return row.name;
  }
  return null;
}

/** Every `.ts` file under `dir` of `root`, repository-relative with forward slashes, sorted. */
export function listTypeScript(root: string, dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    let entries;
    try {
      entries = readdirSync(join(root, ...rel.split("/")), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(child);
      } else if (entry.isFile() && entry.name.endsWith(".ts")) out.push(child);
    }
  };
  walk(dir);
  return out.toSorted(codeUnitOrder);
}

/** Whether `text` is a relocation forwarder in the exact form of rule R2. */
export function isForwarder(text: string): boolean {
  const lines = normalised(text).replace(/\n+$/, "").split("\n");
  if (lines.length < 2 || lines.length > 3) return false;
  if (!FORWARDER_HEAD.test(lines[0]!)) return false;
  const star = FORWARDER_STAR.exec(lines[1]!);
  if (star === null) return false;
  return lines.length === 2 || lines[2] === `export { default } from "${star[1]}";`;
}

export interface FeedFiles {
  /** The catalogue name of the row the feeds belong to. */
  readonly row: string;
  /** Every file the inventory must cover. */
  readonly claimed: ReadonlyArray<string>;
  /** The relocation forwarders among the row's files. */
  readonly forwarders: ReadonlyArray<string>;
  /** Every `.ts` file under `src/`, exact spelling. */
  readonly all: ReadonlySet<string>;
}

export function feedFiles(root: string, catalogue: ReadonlyArray<CatalogueRow>): FeedFiles {
  const row = catalogue.find((r) => r.units.includes(FEED_UNIT))?.name;
  if (row === undefined) throw new Error(`no catalogue row lists the unit ${FEED_UNIT}`);
  const all = listTypeScript(root, "src");
  const claimed: string[] = [];
  const forwarders: string[] = [];
  for (const path of all) {
    if (firstClaim(catalogue, path.slice("src/".length)) !== row) continue;
    if (path.startsWith(ENGINE_DIR) || EXCLUDED_FILES.includes(path)) continue;
    if (isForwarder(readFileSync(join(root, ...path.split("/")), "utf8"))) forwarders.push(path);
    else claimed.push(path);
  }
  return { row, claimed, forwarders, all: new Set(all) };
}

/** The catalogue modules declared in `root`: a `module.json` at exactly that unit. */
export function declaredModules(root: string, names: ReadonlyArray<string>): Set<string> {
  const out = new Set<string>();
  for (const name of names) {
    const path = join(root, "src", ...name.split("/"), "module.json");
    if (!existsSync(path)) continue;
    try {
      const value = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
      if (
        typeof value["layer"] === "string" &&
        typeof value["tier"] === "number" &&
        Array.isArray(value["allow"])
      ) {
        out.add(name);
      }
    } catch {
      // An unreadable declaration declares nothing.
    }
  }
  return out;
}

function compilerOptions(): ts.CompilerOptions {
  const config = ts.readConfigFile(join(REPO, "tsconfig.json"), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, REPO);
  return { ...parsed.options, types: [], noEmit: true };
}

/** The complete export set of each file, types and re-exports included, by the checker. */
export function exportSets(
  root: string,
  paths: ReadonlyArray<string>,
): Map<string, ReadonlyArray<string>> {
  const absolute = paths.map((p) => join(root, ...p.split("/")));
  const program = ts.createProgram(absolute, compilerOptions());
  const checker = program.getTypeChecker();
  const out = new Map<string, ReadonlyArray<string>>();
  paths.forEach((path, i) => {
    const source = program.getSourceFile(absolute[i]!);
    if (source === undefined) return;
    const symbol = checker.getSymbolAtLocation(source);
    const names = symbol === undefined ? [] : checker.getExportsOfModule(symbol).map((s) => s.name);
    out.set(path, [...new Set(names)].toSorted(codeUnitOrder));
  });
  return out;
}

export interface TreeFacts {
  readonly feeds: FeedFiles;
  readonly moduleNames: ReadonlySet<string>;
  readonly declared: ReadonlySet<string>;
  readonly exports: ReadonlyMap<string, ReadonlyArray<string>>;
}

export function treeFacts(root: string): TreeFacts {
  const catalogue = readCatalogue(root);
  const names = catalogue.map((r) => r.name);
  const feeds = feedFiles(root, catalogue);
  return {
    feeds,
    moduleNames: new Set(names),
    declared: declaredModules(root, names),
    exports: exportSets(root, feeds.claimed),
  };
}

/** Every problem of `inventory` against the tree, sorted. */
export function checkInventory(inventory: Inventory, facts: TreeFacts): string[] {
  const problems = [...inventory.problems];
  const claimed = new Set(facts.feeds.claimed);
  const byPath = new Map<string, InventoryRow[]>();
  for (const row of inventory.rows) byPath.set(row.path, [...(byPath.get(row.path) ?? []), row]);

  for (const row of inventory.rows) {
    if (!facts.moduleNames.has(row.owner)) problems.push(`unknown-owner ${row.path} ${row.owner}`);
    const declaredOwner = facts.declared.has(row.owner);
    if (row.predicate.startsWith(UNIT_DECLARED)) {
      if (row.predicate.slice(UNIT_DECLARED.length) !== row.owner) {
        problems.push(`predicate-owner-mismatch ${row.path} ${row.predicate}`);
      } else if (declaredOwner) {
        problems.push(`expired-declaration ${row.path} ${row.owner}`);
      }
    } else if (row.predicate !== FILE_GONE && row.predicate !== SYMBOLS_GONE) {
      problems.push(`unknown-predicate ${row.path} ${row.predicate}`);
    }
    if (row.symbols === WHOLE) {
      if (row.predicate === SYMBOLS_GONE) problems.push(`whole-file-predicate ${row.path}`);
      if (row.predicate === FILE_GONE && !declaredOwner && facts.moduleNames.has(row.owner)) {
        problems.push(`premature-file-gone ${row.path} ${row.owner}`);
      }
    }
    if (!claimed.has(row.path)) {
      const gone = !facts.feeds.all.has(row.path);
      problems.push(
        gone && row.predicate === FILE_GONE
          ? `expired-file-gone ${row.path}`
          : `stale-path ${row.path}`,
      );
    }
  }

  for (const [path, rows] of byPath) {
    const pairs = new Set<string>();
    for (const row of rows) {
      const pair = `${row.owner} ${row.kind}`;
      if (pairs.has(pair)) problems.push(`split-row ${path} ${pair}`);
      pairs.add(pair);
    }
    if (rows.length === 1) {
      if (rows[0]!.symbols !== WHOLE) problems.push(`whole-file-needs-wildcard ${path}`);
    } else {
      if (rows.some((r) => r.symbols === WHOLE)) problems.push(`wildcard-on-mixed ${path}`);
      for (const row of rows) {
        if (row.predicate !== SYMBOLS_GONE) {
          problems.push(`mixed-needs-symbols-gone ${path} line ${row.line}`);
        }
      }
    }
    const exported = facts.exports.get(path);
    if (exported === undefined) continue;
    const named = new Map<string, number>();
    for (const row of rows) {
      if (row.symbols === WHOLE) continue;
      for (const name of row.symbols) named.set(name, (named.get(name) ?? 0) + 1);
    }
    for (const [name, count] of named) {
      if (count > 1) problems.push(`duplicate-claim ${path} ${name}`);
      if (!exported.includes(name)) problems.push(`expired-symbol ${path} ${name}`);
    }
    if (rows.length > 1 && !rows.some((r) => r.symbols === WHOLE)) {
      for (const name of exported) {
        if (!named.has(name)) problems.push(`uncovered-export ${path} ${name}`);
      }
    }
  }
  for (const path of facts.feeds.claimed) {
    if (!byPath.has(path)) problems.push(`unclaimed-file ${path}`);
  }
  return [...new Set(problems)].toSorted(codeUnitOrder);
}

/**
 * The import edges into `targets` from the TypeScript files of the
 * importer roots, by relative specifier, as `<importer> -> <target>`.
 */
export function incomingImports(root: string, targets: ReadonlyArray<string>): string[] {
  if (targets.length === 0) return [];
  const wanted = new Set(targets);
  const stems = targets.map((t) => t.slice(t.lastIndexOf("/") + 1).replace(/\.ts$/, ""));
  const out: string[] = [];
  for (const top of IMPORTER_ROOTS) {
    for (const file of listTypeScript(root, top)) {
      if (wanted.has(file)) continue;
      const text = readFileSync(join(root, ...file.split("/")), "utf8");
      if (!stems.some((stem) => text.includes(stem))) continue;
      // The compiler's scanner reads only real import and re-export forms,
      // never text in a comment or a string.
      for (const { fileName: specifier } of ts.preProcessFile(text, true, true).importedFiles) {
        if (!specifier.startsWith(".")) continue;
        const target = resolve(root, dirname(file), specifier)
          .slice(resolve(root).length + 1)
          .split("\\")
          .join("/");
        if (wanted.has(target)) out.push(`${file} -> ${target}`);
      }
    }
  }
  return out.toSorted(codeUnitOrder);
}

/** The rows the tree still needs, one per uncovered file or export, for a refresh. */
export function missingRows(inventory: Inventory, facts: TreeFacts): string[] {
  const covered = new Set(inventory.rows.map((r) => r.path));
  const out: string[] = [];
  for (const path of facts.feeds.claimed) {
    if (covered.has(path)) continue;
    out.push(
      `| ${path} | portable | * | ${facts.feeds.row} | ${FILE_GONE} | <remaining subject> |`,
    );
  }
  const uncovered = new Map<string, string[]>();
  for (const problem of checkInventory(inventory, facts)) {
    const [code, path, name] = problem.split(" ");
    if (code === "uncovered-export") uncovered.set(path!, [...(uncovered.get(path!) ?? []), name!]);
  }
  for (const [path, names] of uncovered) {
    out.push(
      `| ${path} | <kind> | ${names.toSorted(codeUnitOrder).join(", ")} | <owner> | ${SYMBOLS_GONE} | <remaining subject> |`,
    );
  }
  return out;
}

if (import.meta.main) {
  const inventory = parseInventory(readFileSync(join(REPO, INVENTORY_FILE), "utf8"));
  const facts = treeFacts(REPO);
  const problems = checkInventory(inventory, facts);
  for (const problem of problems) console.log(problem);
  for (const row of missingRows(inventory, facts)) console.log(row);
  process.exitCode = problems.length === 0 ? 0 : 1;
}
