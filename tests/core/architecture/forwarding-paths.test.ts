/**
 * The register of retained forwarding paths (`docs/modules/forwarding-paths.md`,
 * design Decision 4 of the change `kernel-door-sweep`).
 *
 * The test checks each row against the tree: the path exists and is a
 * validated shim or a forwarder the `doors` command lists, its kind matches,
 * `Importers` and the reason counts agree with both graph lists and the door
 * analysis, every reason is known, a date and an end condition are present,
 * and an `open-change` row names a pull request number. Once the change is
 * archived, the test also reads its scope list and fails for each existing
 * scope path that has no row.
 */

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { buildGraph } from "../../../scripts/boundaries/graph.ts";
import { validateShims, type ShimTargets } from "../../../scripts/boundaries/shims.ts";
import { SourceFactsCollector } from "../../../scripts/boundaries/source-facts.ts";
import { relocate } from "../../../scripts/relocate.ts";
import { destructuredDynamicNames } from "../../../scripts/relocation/door-guards.ts";
import { requestedNames } from "../../../scripts/relocation/steps.ts";
import { parseSource, resolvedPath, specifierSites } from "../../../scripts/relocation/syntax.ts";
import type {
  DoorsCandidate,
  DoorsKept,
  DoorsKeepReason,
  DoorsRetargeted,
  Report,
} from "../../../scripts/relocation/types.ts";

const ROOT = resolve(import.meta.dir, "..", "..", "..");
const REGISTER = "docs/modules/forwarding-paths.md";
const REVIEW_GLOB_DIR = "openspec/changes/archive";

/** The fixed reason order of design Decision 3. */
const REASON_ORDER: ReadonlyArray<DoorsKeepReason> = [
  "test-inner",
  "form",
  "declaration",
  "boundary",
  "withheld",
  "load",
  "cycle",
];

/** Every reason a register row may name. */
const KNOWN_REASONS: ReadonlySet<string> = new Set([...REASON_ORDER, "open-change"]);

/** The scope classes whose existing paths need a row once the change is archived. */
const SCOPE_CLASSES: ReadonlySet<string> = new Set([
  "kernel-shim",
  "dormant-shim",
  "store-forwarder",
]);

/** The exact header of the register table. */
const HEADER = "| Path | Kind | Reasons | Importers | Details | Recorded | Ends when |";
const SEPARATOR = "| --- | --- | --- | --- | --- | --- | --- |";

interface ReasonCount {
  readonly reason: string;
  readonly count: number | null;
}

interface RegisterRow {
  readonly line: number;
  readonly path: string;
  readonly kind: string;
  readonly reasons: ReadonlyArray<ReasonCount>;
  readonly importers: number;
  readonly details: string;
  readonly recorded: string;
  readonly endsWhen: string;
}

function codeUnitCompare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function clean(cell: string): string {
  return cell.trim().replaceAll("`", "");
}

function parseReasons(text: string, line: number, problems: string[]): ReasonCount[] {
  if (text === "") {
    problems.push(`line ${line}: reasons is empty`);
    return [];
  }
  const entries: ReasonCount[] = [];
  for (const part of text.split(",").map((entry) => entry.trim())) {
    const match = /^([a-z-]+)(?: (\d+))?$/.exec(part);
    if (match === null) {
      problems.push(`line ${line}: reason ${part} is malformed`);
      continue;
    }
    const reason = match[1]!;
    if (!KNOWN_REASONS.has(reason)) {
      problems.push(`line ${line}: reason ${reason} is unknown`);
      continue;
    }
    const count = match[2] === undefined ? null : Number(match[2]);
    if (reason === "open-change" && count !== null) {
      problems.push(`line ${line}: open-change carries no count`);
      continue;
    }
    if (reason !== "open-change" && count === null) {
      problems.push(`line ${line}: reason ${reason} has no count`);
      continue;
    }
    entries.push({ reason, count });
  }
  const names = entries.map((entry) => entry.reason);
  if (new Set(names).size !== names.length) {
    problems.push(`line ${line}: reasons repeat`);
  }
  if (names.join("\u0000") !== names.toSorted(codeUnitCompare).join("\u0000")) {
    problems.push(`line ${line}: reasons are not sorted`);
  }
  return entries;
}

function parseRow(line: string, at: number, problems: string[]): RegisterRow | null {
  const parts = line.split("|");
  if (parts.length !== 9 || parts[0] !== "" || parts[8] !== "") {
    problems.push(`line ${at + 1}: row does not hold exactly 7 cells`);
    return null;
  }
  const cells = parts.slice(1, 8).map(clean);
  const [path, kind, reasonsCell, importersCell, details, recorded, endsWhen] = cells;
  if (path === undefined || path === "") problems.push(`line ${at + 1}: path is empty`);
  if (kind !== "shim" && kind !== "forwarder" && kind !== "mixed forwarder") {
    problems.push(`line ${at + 1}: kind ${kind} is unknown`);
  }
  const reasons = parseReasons(reasonsCell ?? "", at + 1, problems);
  const importers = /^\d+$/.test(importersCell ?? "") ? Number(importersCell) : null;
  if (importers === null) problems.push(`line ${at + 1}: importers is not a count`);
  if (recorded === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(recorded)) {
    problems.push(`line ${at + 1}: recorded is not an ISO date`);
  } else if (Number.isNaN(Date.parse(`${recorded}T00:00:00Z`))) {
    problems.push(`line ${at + 1}: recorded is not a valid date`);
  }
  if (endsWhen === undefined || endsWhen === "") {
    problems.push(`line ${at + 1}: ends when is empty`);
  }
  if (reasons.some((entry) => entry.reason === "open-change") && !/#\d+/.test(details ?? "")) {
    problems.push(`line ${at + 1}: open-change names no pull request number in details`);
  }
  const open = reasons.some((entry) => entry.reason === "open-change");
  const sum = reasons.reduce((total, entry) => total + (entry.count ?? 0), 0);
  if (importers !== null) {
    if (importers === 0 && !open) {
      problems.push(`line ${at + 1}: importers is 0 without open-change`);
    }
    if (sum !== importers) {
      problems.push(`line ${at + 1}: reason counts add up to ${sum}, not ${importers}`);
    }
  }
  if (path === undefined || path === "" || importers === null) return null;
  return {
    line: at + 1,
    path,
    kind: kind ?? "",
    reasons,
    importers,
    details: details ?? "",
    recorded: recorded ?? "",
    endsWhen: endsWhen ?? "",
  };
}

function parseRegister(text: string): { rows: RegisterRow[]; problems: string[] } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const problems: string[] = [];
  const headers = lines.flatMap((line, index) => (line === HEADER ? [index] : []));
  if (headers.length !== 1) {
    return { rows: [], problems: [`schema the header stands ${headers.length} times`] };
  }
  const head = headers[0]!;
  if (lines[head + 1] !== SEPARATOR) {
    problems.push("schema the separator does not follow the header");
    return { rows: [], problems };
  }
  let end = head + 2;
  while (end < lines.length && lines[end]!.startsWith("|")) end += 1;
  lines.forEach((line, index) => {
    if (line.trimStart().startsWith("|") && (index < head || index >= end)) {
      problems.push(`schema line ${index + 1} is a table line outside the register`);
    }
  });
  const rows: RegisterRow[] = [];
  for (let index = head + 2; index < end; index += 1) {
    const row = parseRow(lines[index]!, index, problems);
    if (row !== null) rows.push(row);
  }
  for (let index = 1; index < rows.length; index += 1) {
    if (codeUnitCompare(rows[index - 1]!.path, rows[index]!.path) >= 0) {
      problems.push(`line ${rows[index]!.line}: rows are not sorted by path`);
    }
  }
  return { rows, problems };
}

interface RowAnalysis {
  readonly shims: ShimTargets;
  readonly importers: ReadonlyMap<string, number>;
  readonly kept: ReadonlyArray<DoorsKept>;
  readonly candidates: ReadonlyArray<DoorsCandidate>;
  readonly fileSet: ReadonlySet<string>;
  readonly retargeted: ReadonlyArray<DoorsRetargeted>;
}

function validateRoot(root: string): {
  shims: ShimTargets;
  importers: Map<string, number>;
  fileSet: Set<string>;
} {
  const collector = new SourceFactsCollector();
  const graph = buildGraph(root, { visit: collector.visit });
  const shims = validateShims(root, graph, collector.facts, null, []);
  const sources = new Map<string, Set<string>>();
  for (const edge of [...graph.edges, ...graph.importerEdges]) {
    if (edge.external) continue;
    const set = sources.get(edge.to) ?? new Set<string>();
    set.add(edge.from);
    sources.set(edge.to, set);
  }
  return {
    shims,
    importers: new Map([...sources].map(([path, set]) => [path, set.size])),
    fileSet: new Set(graph.files.map((file) => file.path)),
  };
}

function doorPreview(root: string): Report {
  const result = relocate(["doors", "--dry-run", "--json"], root);
  expect(result.exitCode).toBe(0);
  return result.report;
}

/**
 * The counting reasons of the door analysis for one path: each importer file
 * counted once under the first reason in the fixed order among its kept
 * statements to the path. A mixed forwarder counts only statements that
 * request a forwarded name, a form statement included.
 */
function reasonCountsOf(
  row: RegisterRow,
  analysis: RowAnalysis,
  root: string,
): Map<string, number> {
  const candidate = analysis.candidates.find((entry) => entry.path === row.path);
  const isMixed = candidate?.kind === "mixed forwarder";
  const forwarded = new Set((candidate?.forwardedNames ?? []).map((entry) => entry.name));
  const byImporter = new Map<string, DoorsKeepReason[]>();
  for (const entry of analysis.kept) {
    if (entry.oldTarget !== row.path) continue;
    if (isMixed && entry.reason !== "form") {
      const text = readFileSync(join(root, ...entry.importer.split("/")), "utf8");
      const sourceFile = parseSource(entry.importer, text);
      let requestsForwarded = false;
      for (const site of specifierSites(sourceFile)) {
        const line =
          sourceFile.getLineAndCharacterOfPosition(site.node.getStart(sourceFile)).line + 1;
        if (line !== entry.line) continue;
        if (resolvedPath(entry.importer, site.specifier, analysis.fileSet) !== row.path) continue;
        const staticNames = requestedNames(site.node);
        const dynamicNames = destructuredDynamicNames(site.node);
        const names =
          staticNames !== null
            ? staticNames.map((item) => item.name)
            : dynamicNames !== null
              ? dynamicNames
              : null;
        if (names === null) requestsForwarded = true;
        else if (names.some((name) => forwarded.has(name))) requestsForwarded = true;
      }
      if (!requestsForwarded) continue;
    }
    const list = byImporter.get(entry.importer) ?? [];
    list.push(entry.reason);
    byImporter.set(entry.importer, list);
  }
  void analysis.retargeted;
  const counts = new Map<string, number>();
  for (const reasons of byImporter.values()) {
    const first = REASON_ORDER.find((reason) => reasons.includes(reason)) ?? reasons.toSorted()[0]!;
    counts.set(first, (counts.get(first) ?? 0) + 1);
  }
  return counts;
}

/** Every scope path of the unique archived review, or none before the archive. */
function archivedScopePaths(root: string, problems: string[]): string[] {
  const archive = join(root, REVIEW_GLOB_DIR);
  if (!existsSync(archive)) return [];
  const matches = readdirSync(archive, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.endsWith("-kernel-door-sweep"))
    .map((entry) => join(archive, entry.name, "review.md"))
    .filter((file) => existsSync(file));
  if (matches.length === 0) return [];
  if (matches.length > 1) {
    problems.push(`scope the archived review stands ${matches.length} times`);
    return [];
  }
  const text = readFileSync(matches[0]!, "utf8");
  const paths: string[] = [];
  for (const line of text.split("\n")) {
    const cells = line.split("|").map(clean);
    if (SCOPE_CLASSES.has(cells[1] ?? "") && cells[2] !== undefined && cells[2] !== "") {
      paths.push(cells[2]);
    }
  }
  return paths;
}

describe("the forwarding paths register", () => {
  // A row that needs the door preview runs the `doors` command over the whole tree.
  const TIMEOUT_MS = 120_000;

  test(
    "every row and every existing archived scope path is consistent with the tree",
    () => {
      const root = ROOT;
      const problems: string[] = [];
      const { rows, problems: parseProblems } = parseRegister(
        readFileSync(join(root, ...REGISTER.split("/")), "utf8"),
      );
      problems.push(...parseProblems);
      const archived = archivedScopePaths(root, problems);
      const rowPaths = new Set(rows.map((row) => row.path));
      for (const path of archived) {
        if (existsSync(join(root, ...path.split("/"))) && !rowPaths.has(path)) {
          problems.push(`missing row for scope path ${path}`);
        }
      }
      if (rows.length > 0) {
        const loaded = validateRoot(root);
        const present = rows.filter((row) => existsSync(join(root, ...row.path.split("/"))));
        const needsPreview =
          present.some((row) => !loaded.shims.has(row.path)) ||
          present.some((row) => row.reasons.some((entry) => entry.reason !== "open-change"));
        let preview: Report | null = null;
        if (needsPreview) preview = doorPreview(root);
        const analysis: RowAnalysis = {
          shims: loaded.shims,
          importers: loaded.importers,
          kept: preview?.kept ?? [],
          candidates: preview?.candidates ?? [],
          fileSet: loaded.fileSet,
          retargeted: preview?.retargeted ?? [],
        };
        for (const row of rows) {
          if (!existsSync(join(root, ...row.path.split("/")))) {
            problems.push(`line ${row.line}: row for a removed path ${row.path}`);
            continue;
          }
          const shim = analysis.shims.has(row.path);
          const candidate = analysis.candidates.find((entry) => entry.path === row.path);
          const forwarder =
            candidate !== undefined &&
            (candidate.kind === "forwarder" || candidate.kind === "mixed forwarder");
          if (shim) {
            if (row.kind !== "shim") {
              problems.push(`line ${row.line}: ${row.path} is a shim, not ${row.kind}`);
            }
          } else if (forwarder) {
            if (row.kind !== candidate.kind) {
              problems.push(`line ${row.line}: ${row.path} is ${candidate.kind}, not ${row.kind}`);
            }
          } else {
            problems.push(
              `line ${row.line}: ${row.path} is neither a validated shim nor a forwarder`,
            );
          }
          const importerCount = analysis.importers.get(row.path) ?? 0;
          if (row.importers !== importerCount) {
            problems.push(
              `line ${row.line}: ${row.path} has ${importerCount} importers, not ${row.importers}`,
            );
          }
          if (row.reasons.some((entry) => entry.reason !== "open-change") && preview !== null) {
            const expected = reasonCountsOf(row, analysis, root);
            const named = new Map(
              row.reasons
                .filter((entry) => entry.reason !== "open-change")
                .map((entry) => [entry.reason, entry.count ?? 0]),
            );
            for (const [reason, count] of expected) {
              if (named.get(reason) !== count) {
                problems.push(
                  `line ${row.line}: ${row.path} has ${count} importers for ${reason}, not ${named.get(reason) ?? 0}`,
                );
              }
            }
            for (const [reason, count] of named) {
              if (!expected.has(reason) || expected.get(reason) !== count) {
                problems.push(
                  `line ${row.line}: ${row.path} names ${reason} ${count}, not the analysis`,
                );
              }
            }
          } else if (row.reasons.some((entry) => entry.reason !== "open-change")) {
            const expected = reasonCountsOf(row, analysis, root);
            for (const entry of row.reasons) {
              if (entry.reason === "open-change") continue;
              const count = expected.get(entry.reason) ?? 0;
              if (entry.count !== count) {
                problems.push(
                  `line ${row.line}: ${row.path} names ${entry.reason} ${entry.count}, not ${count}`,
                );
              }
            }
          }
        }
      }
      expect(problems).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
