/**
 * The comparison of a tree with a saved measurement (`--measure
 * --compare`, rule D6): the files added at load points that existed
 * before, the load points that are new or gain a dynamic importer, and
 * the figures of the cycle inventory. Sets are compared, never counts.
 *
 * A path of the tree succeeds a saved path when a validated shim at the
 * saved path targets it, or when the move plan given maps one to the
 * other; every saved path is read at the path that succeeds it, in the
 * load listing, the graph and the cut list alike, before the tree's
 * catalogue assigns owners to the saved files. A saved load point is
 * also read at its own path, where a dynamic importer that stays on the
 * shim still loads it.
 *
 * With a file of numbers (`--ceiling`) the counts are compared as well:
 * every load point and every route of a caller is held to its number in
 * that file, and one without a number to its count in the saved tree.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { readAnyPlan } from "../relocation/plan.ts";
import type { Catalogue } from "./catalogue.ts";
import { cutFigures, cutIdentity, parseCutLine, type CutsRead } from "./cuts.ts";
import { EDGE_SET_NAMES } from "./cycles.ts";
import { moduleOfPath } from "./doors.ts";
import type { LoadSet } from "./load-points.ts";
import type { LoadNumbers } from "./routes.ts";
import { rowFiles } from "./measure-module.ts";
import { SAVED_FILES, type Measurement } from "./measure-save.ts";
import { moduleCycles, plannedModules, proposals, type Proposal } from "./planned.ts";
import { doorOf } from "./source-facts.ts";
import {
  compareCodeUnits,
  type EdgeKind,
  type ImportEdge,
  type ModuleGraph,
  type SourceFileFacts,
} from "./types.ts";
import { SOURCE_PREFIX, unitOf } from "./units.ts";

export interface CompareOptions {
  readonly saved: string;
  readonly module: string | null;
  readonly accept: string | null;
  readonly declared: number;
  readonly plan: string | null;
  /** Equality with no admission: every added or removed file, point or importer is a finding. */
  readonly exact?: boolean;
  /** The file of numbers no load point and no route may pass. */
  readonly ceiling?: string | null;
  /** No admission at an existing point: a door or a kernel file added there is a finding. */
  readonly raw?: boolean;
}

export interface CompareResult {
  readonly lines: ReadonlyArray<string>;
  readonly findings: number;
}

interface SavedTree {
  readonly points: ReadonlyMap<string, LoadSet>;
  readonly files: ReadonlyArray<string>;
  /** The validated shims of the saved tree. */
  readonly shims: ReadonlyArray<string>;
  readonly edges: ReadonlyArray<{ from: string; to: string; kinds: ReadonlyArray<EdgeKind> }>;
  readonly declared: number;
  readonly cuts: ReadonlyArray<Proposal>;
}

const EDGE_KINDS: ReadonlySet<unknown> = new Set<EdgeKind>(["type", "value", "dynamic"]);
const KERNEL = "kernel";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

/** The saved measurement in `dir`, or the usage message that names what is wrong with it. */
function readSaved(dir: string): SavedTree | { readonly usage: string } {
  const bad = (name: string): { usage: string } => ({
    usage: `--compare: ${join(dir, name)} is no saved measurement`,
  });
  const loads = readJson(join(dir, SAVED_FILES.loads));
  if (!isRecord(loads) || !isRecord(loads["points"])) return bad(SAVED_FILES.loads);
  const points = new Map<string, LoadSet>();
  for (const [point, set] of Object.entries(loads["points"])) {
    if (!isRecord(set) || !isStringList(set["files"]) || !isStringList(set["dynamicImporters"])) {
      return bad(SAVED_FILES.loads);
    }
    points.set(point, { files: set["files"], dynamicImporters: set["dynamicImporters"] });
  }
  const graph = readJson(join(dir, SAVED_FILES.graph));
  if (
    !isRecord(graph) ||
    !isStringList(graph["files"]) ||
    !isStringList(graph["shims"]) ||
    !Array.isArray(graph["edges"])
  ) {
    return bad(SAVED_FILES.graph);
  }
  const edges: Array<SavedTree["edges"][number]> = [];
  for (const edge of graph["edges"] as unknown[]) {
    if (
      !isRecord(edge) ||
      typeof edge["from"] !== "string" ||
      typeof edge["to"] !== "string" ||
      !isStringList(edge["kinds"]) ||
      !edge["kinds"].every((kind) => EDGE_KINDS.has(kind))
    ) {
      return bad(SAVED_FILES.graph);
    }
    edges.push({ from: edge["from"], to: edge["to"], kinds: edge["kinds"] as EdgeKind[] });
  }
  const report = readJson(join(dir, SAVED_FILES.report));
  const modules = isRecord(report) ? report["modules"] : undefined;
  if (!isRecord(modules) || typeof modules["declared"] !== "number") {
    return bad(SAVED_FILES.report);
  }
  let cutsText: string;
  try {
    cutsText = readFileSync(join(dir, SAVED_FILES.cuts), "utf8");
  } catch {
    return bad(SAVED_FILES.cuts);
  }
  const cuts: Proposal[] = [];
  for (const line of cutsText.split("\n").filter((entry) => entry !== "")) {
    const entry = parseCutLine(line);
    if (entry === null) return bad(SAVED_FILES.cuts);
    cuts.push(entry);
  }
  return {
    points,
    files: graph["files"],
    shims: graph["shims"],
    edges,
    declared: modules["declared"],
    cuts,
  };
}

function isCounts(value: unknown): value is Readonly<Record<string, number>> {
  return isRecord(value) && Object.values(value).every((count) => Number.isInteger(count));
}

/** The numbers of a file the measuring command wrote, or `null` for any other file. */
function readNumbers(file: string): LoadNumbers | null {
  const value = readJson(file);
  if (!isRecord(value) || !isCounts(value["points"]) || !isCounts(value["routes"])) return null;
  return { points: value["points"], routes: value["routes"] };
}

/**
 * The points and routes of `head` above their number, a number of an old
 * path being read at the path that succeeds it. One the file has no number
 * for is held to the saved count, and one neither knows is new.
 */
function aboveCeiling(
  head: LoadNumbers,
  ceiling: LoadNumbers,
  saved: LoadNumbers,
  succ: (path: string) => string,
): string[] {
  const findings: string[] = [];
  for (const [kind, label] of [
    ["points", "point"],
    ["routes", "route"],
  ] as const) {
    const limits = new Map<string, number>();
    for (const counts of [saved[kind], ceiling[kind]]) {
      for (const [path, count] of Object.entries(counts)) limits.set(succ(path), count);
      // A path that stays beside its successor keeps the number of its own.
      for (const [path, count] of Object.entries(counts)) limits.set(path, count);
    }
    for (const [path, count] of Object.entries(head[kind])) {
      const limit = limits.get(path);
      if (limit !== undefined && count > limit) {
        findings.push(`above ${label} ${path} ${count} ${limit}`);
      }
    }
  }
  return findings;
}

/** The accept file: load points to sorted lists of unique files, or a usage message. */
function readAccept(file: string): Map<string, ReadonlyArray<string>> | { readonly usage: string } {
  const value = readJson(file);
  const usage = (detail: string): { usage: string } => ({ usage: `--accept: ${file} ${detail}` });
  if (!isRecord(value)) return usage("is no JSON object of load points");
  const accept = new Map<string, ReadonlyArray<string>>();
  for (const [point, list] of Object.entries(value)) {
    if (!isStringList(list)) return usage(`lists no file paths for ${point}`);
    if (list.some((path, index) => index > 0 && compareCodeUnits(list[index - 1]!, path) >= 0)) {
      return usage(`does not list the files of ${point} sorted, each once`);
    }
    accept.set(point, list);
  }
  return accept;
}

/**
 * The successor of each saved path: the target of a validated shim that
 * the tree holds there and the saved tree did not, or a planned move.
 * A direct plan drops the shim map, so its mapping alone is the succession.
 */
function successorMap(
  measurement: Measurement,
  saved: SavedTree,
  plan: string | null,
): Map<string, string> | { readonly usage: string } {
  const before = new Set(saved.shims);
  const map = new Map(
    [...measurement.inputs.declared!.shims].filter(([path]) => !before.has(path)),
  );
  if (plan !== null) {
    const read = readAnyPlan(plan);
    if ("error" in read) return { usage: `--plan: ${plan}: ${read.error}` };
    if (read.kind === "direct") map.clear();
    for (const move of read.plan.moves) {
      if (move.from.startsWith(SOURCE_PREFIX) && !move.to.startsWith(SOURCE_PREFIX)) {
        return { usage: `--plan: ${plan}: ${move.from} moves out of ${SOURCE_PREFIX}` };
      }
      map.set(move.from, move.to);
    }
  }
  return map;
}

/** A graph of the saved files and edges, each path read at its successor. */
function savedGraph(saved: SavedTree, succ: (path: string) => string): ModuleGraph {
  const files = [...new Set(saved.files.map(succ))].toSorted(compareCodeUnits);
  const kinds = new Map<string, { from: string; to: string; kinds: Set<EdgeKind> }>();
  for (const edge of saved.edges) {
    const from = succ(edge.from);
    const to = succ(edge.to);
    if (from === to) continue;
    const key = `${from}\u0000${to}`;
    const entry = kinds.get(key) ?? { from, to, kinds: new Set<EdgeKind>() };
    for (const kind of edge.kinds) entry.kinds.add(kind);
    kinds.set(key, entry);
  }
  const edges: ImportEdge[] = [...kinds.values()].map((entry) => ({
    from: entry.from,
    to: entry.to,
    external: false,
    kinds: (["type", "value", "dynamic"] as const).filter((kind) => entry.kinds.has(kind)),
    forms: [],
    exportStar: false,
  }));
  const facts: SourceFileFacts[] = files.map((path) => ({
    path,
    unit: unitOf(path)!,
    imports: [],
    unresolvedDynamic: 0,
    loadingForms: {},
    exportStars: 0,
    uses: [],
    aliased: false,
  }));
  return {
    treeFiles: files,
    files: facts,
    units: [],
    declarations: [],
    edges,
    importers: [],
    importerEdges: [],
    errors: [],
  };
}

interface CycleFigures {
  readonly proposals: ReadonlyArray<Proposal>;
  readonly unlisted: number;
  readonly members: ReadonlyMap<string, ReadonlySet<string>>;
}

function cycleFigures(
  graph: ModuleGraph,
  catalogue: Catalogue,
  cuts: ReadonlyArray<Proposal>,
): CycleFigures {
  const planned = plannedModules(graph, catalogue);
  const found = proposals(graph, planned.moduleOf, planned.order);
  const read: CutsRead = { exists: true, entries: cuts, defects: [], unreadable: false };
  return {
    proposals: found,
    unlisted: cutFigures(found, read).unlisted,
    members: new Map(
      EDGE_SET_NAMES.map((set) => [
        set,
        new Set(moduleCycles(graph, planned.moduleOf, set).flat()),
      ]),
    ),
  };
}

/**
 * What an exact comparison finds beyond growth: a proposal of the saved
 * tree that is gone, an unlisted count that changed, and a member of a
 * module cycle that left it, in each edge set.
 */
function shrunkFigures(before: CycleFigures, head: CycleFigures): string[] {
  const findings: string[] = [];
  const present = new Set(head.proposals.map(cutIdentity));
  for (const proposal of before.proposals) {
    if (present.has(cutIdentity(proposal))) continue;
    findings.push(
      `gone proposal ${proposal.level} ${proposal.set} ${proposal.from} ${proposal.to}`,
    );
  }
  if (head.unlisted !== before.unlisted) {
    findings.push(`changed unlisted ${before.unlisted} ${head.unlisted}`);
  }
  for (const set of EDGE_SET_NAMES) {
    const now = head.members.get(set)!;
    for (const member of [...before.members.get(set)!].toSorted(compareCodeUnits)) {
      if (!now.has(member)) findings.push(`removed cycle member ${set} ${member}`);
    }
  }
  return findings;
}

/** Compare the measured tree with the saved one, or give the usage message of a bad input. */
export function compareMeasurement(
  measurement: Measurement,
  options: CompareOptions,
): CompareResult | { readonly usage: string } {
  const saved = readSaved(options.saved);
  if ("usage" in saved) return saved;
  const exact = options.exact ?? false;
  const strict = exact || (options.raw ?? false);
  const accept = exact || options.accept === null ? new Map() : readAccept(options.accept);
  if ("usage" in accept) return accept;
  const successors = successorMap(measurement, saved, options.plan);
  if ("usage" in successors) return successors;
  const succ = (path: string): string => successors.get(path) ?? path;
  const held: string[] = [];
  const ceilingFile = options.ceiling ?? null;
  if (ceilingFile !== null) {
    const savedFile = join(options.saved, SAVED_FILES.numbers);
    const ceiling = readNumbers(ceilingFile);
    const counted = readNumbers(savedFile);
    if (ceiling === null || counted === null) {
      const bad = ceiling === null ? ceilingFile : savedFile;
      return { usage: `--ceiling: ${bad} holds no numbers of points and routes` };
    }
    held.push(...aboveCeiling(measurement.numbers(), ceiling, counted, succ));
  }
  const { inputs, loads } = measurement;
  const declared = inputs.declared!;
  const declaredNames = new Set(declared.modules.map((module) => module.name));
  const admitted = (path: string): boolean => {
    const module = moduleOfPath(path, declaredNames);
    if (module === null) return false;
    const fields = declared.modules.find((entry) => entry.name === module)!.fields;
    return path === doorOf(module) || fields?.layer === KERNEL;
  };

  const base = new Map<string, { files: Set<string>; dynamic: Set<string> }>();
  // Under --exact the saved loads are read at their successors alone, so a
  // file the plan moves that stays, or loads beside its successor, differs.
  // Under --raw the files are read so, and the points at both places.
  const both = (path: string): ReadonlyArray<string> => [...new Set([path, succ(path)])];
  const pointAt = (path: string): ReadonlyArray<string> => (exact ? [succ(path)] : both(path));
  const fileAt = (path: string): ReadonlyArray<string> => (strict ? [succ(path)] : both(path));
  for (const [point, set] of saved.points) {
    for (const at of pointAt(point)) {
      const entry = base.get(at) ?? { files: new Set<string>(), dynamic: new Set<string>() };
      for (const file of set.files) for (const path of fileAt(file)) entry.files.add(path);
      for (const importer of set.dynamicImporters) entry.dynamic.add(succ(importer));
      base.set(at, entry);
    }
  }

  const lines: string[] = [];
  const added: string[] = [];
  const surplus: string[] = [];
  const routes: string[] = [];
  let newPoints = 0;
  const catalogue = inputs.catalogue!;
  const members =
    options.module === null
      ? null
      : rowFiles(inputs.graph, plannedModules(inputs.graph, catalogue).moduleOf, options.module)
          .members;
  for (const [point, set] of loads) {
    const before = base.get(point);
    const gained =
      before !== undefined && set.dynamicImporters.some((path) => !before.dynamic.has(path));
    if (before === undefined) newPoints += 1;
    if ((before === undefined || gained) && (members === null || members.has(point))) {
      routes.push(`route ${point} ${set.files.length} ${set.files.join(",")}`);
    }
    if (before === undefined) continue;
    const additions = set.files.filter(
      (path) => !before.files.has(path) && (strict || !admitted(path)),
    );
    const listed = accept.get(point) ?? [];
    for (const path of additions) if (!listed.includes(path)) added.push(`added ${point} ${path}`);
    for (const path of listed)
      if (!additions.includes(path)) surplus.push(`surplus ${point} ${path}`);
  }
  const unknown = [...accept.keys()]
    .filter((point) => !loads.has(point))
    .map((point) => `unknown ${point}`);
  for (const [point, listed] of accept) {
    if (loads.has(point) && !base.has(point)) {
      for (const path of listed) surplus.push(`surplus ${point} ${path}`);
    }
  }
  const removed = [...saved.points.keys()].filter(
    (point) => !loads.has(point) && !loads.has(succ(point)),
  ).length;
  const exactFindings: string[] = [];
  // An exact comparison admits nothing: a given accept file is read for
  // nothing and is itself a finding.
  if (exact && options.accept !== null) exactFindings.push(`accept file ${options.accept}`);
  if (exact) {
    for (const [point] of loads) {
      if (!base.has(point)) exactFindings.push(`new point ${point}`);
    }
    for (const point of saved.points.keys()) {
      if (!loads.has(succ(point))) exactFindings.push(`removed point ${point}`);
    }
    for (const [point, set] of loads) {
      const before = base.get(point);
      if (before === undefined) continue;
      const gone = new Set<string>();
      for (const [savedPoint, savedLoad] of saved.points) {
        if (succ(savedPoint) !== point) continue;
        for (const file of savedLoad.files) {
          const at = succ(file);
          if (!set.files.includes(at)) gone.add(at);
        }
        for (const importer of savedLoad.dynamicImporters) {
          const at = succ(importer);
          if (!set.dynamicImporters.includes(at)) {
            exactFindings.push(`lost dynamic importer ${point} ${at}`);
          }
        }
      }
      for (const file of [...gone].toSorted(compareCodeUnits)) {
        exactFindings.push(`removed ${point} ${file}`);
      }
      for (const importer of set.dynamicImporters) {
        if (!before.dynamic.has(importer)) {
          exactFindings.push(`gained dynamic importer ${point} ${importer}`);
        }
      }
    }
  }

  const head = cycleFigures(inputs.graph, catalogue, inputs.cuts!.tree.entries);
  const before = cycleFigures(
    savedGraph(saved, succ),
    catalogue,
    saved.cuts.map((entry) => ({ ...entry, from: succ(entry.from), to: succ(entry.to) })),
  );
  const headDeclared = declared.counts.declared;
  const figureFindings: string[] = [];
  const expectedDeclared = exact ? 0 : options.declared;
  if (headDeclared - saved.declared !== expectedDeclared) {
    figureFindings.push(
      `declared changed by ${headDeclared - saved.declared}, expected ${expectedDeclared}`,
    );
  }
  const grownProposals = head.proposals.length > before.proposals.length;
  const grownUnlisted = head.unlisted > before.unlisted;
  if (grownProposals) {
    figureFindings.push(`grown proposals ${before.proposals.length} ${head.proposals.length}`);
  }
  if (grownUnlisted) figureFindings.push(`grown unlisted ${before.unlisted} ${head.unlisted}`);
  if (grownProposals || grownUnlisted) {
    const known = new Set(before.proposals.map(cutIdentity));
    for (const proposal of head.proposals) {
      if (known.has(cutIdentity(proposal))) continue;
      figureFindings.push(
        `new proposal ${proposal.level} ${proposal.set} ${proposal.from} ${proposal.to}`,
      );
    }
  }
  for (const set of EDGE_SET_NAMES) {
    const earlier = before.members.get(set)!;
    for (const member of [...head.members.get(set)!].toSorted(compareCodeUnits)) {
      if (!earlier.has(member)) figureFindings.push(`new cycle member ${set} ${member}`);
    }
  }
  if (exact) figureFindings.push(...shrunkFigures(before, head));

  lines.push(
    ...added.toSorted(compareCodeUnits),
    ...surplus.toSorted(compareCodeUnits),
    ...unknown.toSorted(compareCodeUnits),
    ...routes.toSorted(compareCodeUnits),
    `figure declared ${saved.declared} ${headDeclared}`,
    `figure proposals ${before.proposals.length} ${head.proposals.length}`,
    `figure unlisted ${before.unlisted} ${head.unlisted}`,
    ...figureFindings,
    ...exactFindings.toSorted(compareCodeUnits),
    ...held.toSorted(compareCodeUnits),
    ...(ceilingFile === null ? [] : [`figure ceiling ${held.length} above`]),
  );
  const findings =
    added.length +
    surplus.length +
    unknown.length +
    figureFindings.length +
    exactFindings.length +
    held.length;
  lines.push(
    `load points ${loads.size} added ${newPoints} removed ${removed} findings ${findings}`,
  );
  return { lines, findings };
}
