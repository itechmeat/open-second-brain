/**
 * The declarations and the module catalogue in the command
 * `verify-doors`. A rewrite may change the lists that follow from the
 * imports: `allow` and `exceptions` of a `module.json`, `allow` and
 * `intended` of a catalogue row, and the last cell of a row of the page.
 * This module reports a list that does not follow from the imports of
 * the later tree, and a change of anything else in these files.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { allowFindings, PERMITTED } from "../boundaries/allow.ts";
import { CATALOGUE_PATH, readCatalogue, type Catalogue } from "../boundaries/catalogue.ts";
import { catalogueAgreement, readDeclarations } from "../boundaries/declarations.ts";
import { renderFinding, type Finding } from "../boundaries/gate.ts";
import { plannedModules } from "../boundaries/planned.ts";
import { validateShims } from "../boundaries/shims.ts";
import type { SourceFactsCollector } from "../boundaries/source-facts.ts";
import type { ModuleGraph } from "../boundaries/types.ts";
import type { Side } from "./verify-names.ts";

/** The page of the catalogue. */
export const CATALOGUE_PAGE = "docs/module-catalogue.md";
const DECLARATION_NAME = "/module.json";
const ROWS_HEADING = "## Modules";
const NO_ENTRIES = "nothing";

type Json = Record<string, unknown>;
type Add = (path: string, detail: string) => void;

/** The graph of one tree with the facts the gate reads. */
export interface Listed {
  readonly side: Side;
  readonly graph: ModuleGraph;
  readonly facts: SourceFactsCollector["facts"];
}

/** Whether a path is one of the files whose lists follow from the imports. */
export function isListFile(path: string): boolean {
  return (
    path === CATALOGUE_PATH ||
    path === CATALOGUE_PAGE ||
    (path.startsWith("src/") && path.endsWith(DECLARATION_NAME))
  );
}

function readJson(side: Side, path: string): Json | null {
  try {
    const value: unknown = JSON.parse(readFileSync(join(side.root, path), "utf8"));
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Json)
      : null;
  } catch {
    return null;
  }
}

function without(value: Json, keys: ReadonlyArray<string>): string {
  return JSON.stringify(Object.entries(value).filter(([key]) => !keys.includes(key)));
}

function entries(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** What the gate says of the declarations and the rows of one tree. */
function gateFindings({ side, graph, facts }: Listed, catalogue: Catalogue | null): string[] {
  const findings: Finding[] = [];
  const modules = readDeclarations(side.root, graph, findings);
  const shims = validateShims(side.root, graph, facts, null, []);
  allowFindings(graph, modules, shims, findings);
  if (catalogue !== null) catalogueAgreement(modules, catalogue, findings);
  return findings.map(renderFinding);
}

function catalogueOf(side: Side): Catalogue | null {
  const read = readCatalogue(side.root);
  return "catalogue" in read ? read.catalogue : null;
}

/** The rows of modules without a declaration whose `allow` is not what their files import. */
function staleRows({ side, graph }: Listed, catalogue: Catalogue | null): Map<string, string> {
  const stale = new Map<string, string>();
  if (catalogue === null) return stale;
  const { moduleOf, order } = plannedModules(graph, catalogue);
  const used = new Map<string, Set<string>>();
  for (const edge of graph.edges) {
    const from = moduleOf.get(edge.from);
    const to = edge.external ? undefined : moduleOf.get(edge.to);
    if (from === undefined || to === undefined || order.get(to)! >= order.get(from)!) continue;
    used.set(from, (used.get(from) ?? new Set()).add(to));
  }
  const layers = new Map(catalogue.modules.map((row) => [row.name, row.layer]));
  for (const row of catalogue.modules) {
    if (side.files.has(`src/${row.name}${DECLARATION_NAME}`)) continue;
    const wanted = [...(used.get(row.name) ?? [])]
      .filter((name) => PERMITTED[row.layer].has(layers.get(name)!))
      .toSorted();
    if (wanted.join() !== [...row.allow].toSorted().join()) {
      stale.set(row.name, `the row ${row.name} lists other modules than its files import`);
    }
  }
  return stale;
}

function compareDeclarations(base: Side, head: Side, add: Add): void {
  for (const path of base.files) {
    if (!isListFile(path) || !path.endsWith(DECLARATION_NAME) || !head.files.has(path)) continue;
    const old = readJson(base, path);
    const now = readJson(head, path);
    if (old === null || now === null) {
      if (old !== null) add(path, `${path} is no JSON object`);
      continue;
    }
    const lists = ["allow", "exceptions"];
    if (without(old, lists) !== without(now, lists)) {
      add(path, `${path} differs in another field than allow and exceptions`);
    }
    const known = new Set(entries(old["exceptions"]).map((entry) => JSON.stringify(entry)));
    for (const entry of entries(now["exceptions"])) {
      const text = JSON.stringify(entry);
      if (!known.has(text)) add(path, `${path} holds the new exception ${text}`);
    }
  }
}

function compareCatalogue(base: Side, head: Side, add: Add): void {
  if (!base.files.has(CATALOGUE_PATH) || !head.files.has(CATALOGUE_PATH)) return;
  const old = readJson(base, CATALOGUE_PATH);
  const now = readJson(head, CATALOGUE_PATH);
  if (old === null || now === null) {
    if (old !== null) add(CATALOGUE_PATH, `${CATALOGUE_PATH} is no JSON object`);
    return;
  }
  const oldRows = entries(old["modules"]) as Json[];
  const nowRows = entries(now["modules"]) as Json[];
  const lists = ["allow", "intended"];
  const rest = (value: Json, rows: ReadonlyArray<Json>): string =>
    JSON.stringify([without(value, ["modules"]), rows.map((row) => without(row, lists))]);
  if (rest(old, oldRows) !== rest(now, nowRows)) {
    add(CATALOGUE_PATH, `${CATALOGUE_PATH} differs in more than allow and intended`);
    return;
  }
  for (const [index, row] of nowRows.entries()) {
    const allow = entries(row["allow"]);
    const left = entries(oldRows[index]!["intended"]).filter((entry) => !allow.includes(entry));
    if (JSON.stringify(left) === JSON.stringify(entries(row["intended"]))) continue;
    add(CATALOGUE_PATH, `the row ${String(row["name"])} has another list intended`);
  }
}

function cellText(names: ReadonlyArray<unknown>): string {
  return names.length === 0 ? NO_ENTRIES : names.map((name) => `\`${String(name)}\``).join(", ");
}

/** The page with the last cell of each row of its module table cut out, and those cells. */
function pageParts(side: Side): { text: string; cells: Map<string, string> } | null {
  if (!side.files.has(CATALOGUE_PAGE)) return null;
  const cells = new Map<string, string>();
  let inTable = false;
  const lines = readFileSync(join(side.root, CATALOGUE_PAGE), "utf8")
    .split(/\r?\n/)
    .map((line) => {
      if (line.startsWith("## ")) inTable = line.trimEnd() === ROWS_HEADING;
      const row = inTable ? /^(\| `([^`]+)` \|.*) \| (.*) \|$/.exec(line) : null;
      if (row === null) return line;
      cells.set(row[2]!, row[3]!);
      return row[1]!;
    });
  return { text: lines.join("\n"), cells };
}

function comparePage(base: Side, head: Side, add: Add): void {
  const old = pageParts(base);
  const now = pageParts(head);
  const catalogue = readJson(head, CATALOGUE_PATH);
  if (now === null || catalogue === null) return;
  if (old !== null && old.text !== now.text) {
    add(CATALOGUE_PAGE, `${CATALOGUE_PAGE} differs in more than the last cell of its rows`);
  }
  for (const row of entries(catalogue["modules"]) as Json[]) {
    const name = String(row["name"]);
    const cell = now.cells.get(name);
    const intended =
      row["intended"] === undefined ? "" : `; intended: ${cellText(entries(row["intended"]))}`;
    if (cell === undefined || cell === `${cellText(entries(row["allow"]))}${intended}`) continue;
    // A row that was wrong before the rewrite and was not touched is not its fault.
    if (old?.cells.get(name) === cell && sameRow(base, name, row)) continue;
    add(CATALOGUE_PAGE, `the row ${name} of the page differs from ${CATALOGUE_PATH}`);
  }
}

function sameRow(base: Side, name: string, row: Json): boolean {
  const rows = entries(readJson(base, CATALOGUE_PATH)?.["modules"]) as Json[];
  return JSON.stringify(rows.find((entry) => entry["name"] === name)) === JSON.stringify(row);
}

/** Report every list that does not follow from the imports, and every other change of these files. */
export function listFindings(base: Listed, head: Listed, add: Add): void {
  const [before, after] = [catalogueOf(base.side), catalogueOf(head.side)];
  const known = new Set(gateFindings(base, before));
  for (const text of gateFindings(head, after)) {
    if (!known.has(text)) add("", text);
  }
  const staleBefore = staleRows(base, before);
  for (const [name, text] of staleRows(head, after)) {
    if (!staleBefore.has(name)) add(CATALOGUE_PATH, text);
  }
  compareDeclarations(base.side, head.side, add);
  compareCatalogue(base.side, head.side, add);
  comparePage(base.side, head.side, add);
}
