/**
 * The equivalence proof of a direct relocation (design Decision 6):
 * the working tree against a base revision under a direct plan. Every
 * changed, added or removed path gets exactly one class with a fixed
 * accepted difference; the two import graphs, every load set, the
 * directions under each tree's own catalogue and the stale mock and
 * assembled paths are compared besides. Exit 0 without a finding, 1
 * with one, 2 on bad input.
 */

import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import ts from "typescript";

import { readCatalogue, CATALOGUE_PATH } from "../boundaries/catalogue.ts";
import { buildGraph } from "../boundaries/graph.ts";
import { listDeclarations } from "../boundaries/units.ts";
import { isRelativeSpecifier } from "../boundaries/resolve.ts";
import { withRevisionTree } from "../boundaries/revision-tree.ts";
import { moduleCycles, plannedModules, proposals } from "../boundaries/planned.ts";
import { EDGE_SET_NAMES } from "../boundaries/cycles.ts";
import { ENTRY_POINTS } from "../boundaries/load-points.ts";
import { measureTree } from "../boundaries/measure-save.ts";
import { validateShims, type ShimTargets } from "../boundaries/shims.ts";
import { SourceFactsCollector } from "../boundaries/source-facts.ts";
import { MIRRORS, type MirrorSpec } from "../sync-plugin-mirrors.ts";
import { walkAll, workingFiles } from "./derive.ts";
import { assembledPathNames, CODE_ROOTS, namedTarget, walkTopTs } from "./direct-stage.ts";
import { readDirectPlan } from "./plan.ts";
import {
  isReferenceLocation,
  mappedText,
  namedDirectories,
  namedWholePathSpans,
  sourceRelativeNames,
} from "./references.ts";
import { loadedCandidate, parseSource } from "./syntax.ts";
import {
  compareCodeUnits,
  EXIT_INPUT,
  EXIT_OK,
  EXIT_REFUSED,
  type DirectPlan,
  type Move,
  type Refusal,
  type Report,
  type ResourceMove,
} from "./types.ts";
import { bytesOf, textOf, sameBytes } from "./workspace.ts";
import {
  catalogueRowNames,
  compareCatalogue,
  compareDeclared,
  isSubMultiset,
  jsonReferenceMatches,
  lineDiff,
  registryEqual,
  specifierSpans,
  tokensEqual,
  type DeclaredShims,
  type HeadContext,
} from "./verify-tokens.ts";
import type { RunResult } from "./run.ts";

/** What the equivalence proof was asked to do. */
export interface VerifyOptions {
  readonly root: string;
  readonly planFile: string;
  readonly base: string;
  readonly reportFile: string | null;
}

const CLASS_ORDER = [
  "moved",
  "importer",
  "resource",
  "reference",
  "registry",
  "record",
  "declared",
  "manual",
  "change",
  "catalogue",
] as const;
type ClassName = (typeof CLASS_ORDER)[number];

const RECORD_FILES: ReadonlySet<string> = new Set([
  "package-files.txt",
  "openclaw/index.js",
  "docs/catalog/INDEX.md",
  "docs/module-catalogue.md",
]);

/** The folder of the open changes, their archive and the specifications an archive updates. */
const CHANGES_DIR = "openspec/changes/";
const ARCHIVE_DIR = `${CHANGES_DIR}archive/`;
const SPECS_DIR = "openspec/specs/";

/** The date an archived change folder's name starts with. */
const ARCHIVE_DATE = /^\d{4}-\d{2}-\d{2}-/;

/** The name of the change whose folder or archive holds `path`, or null outside both. */
function changeOf(path: string | null): string | null {
  if (path === null || !path.startsWith(CHANGES_DIR)) return null;
  const archived = path.startsWith(ARCHIVE_DIR);
  const folder = path.slice(archived ? ARCHIVE_DIR.length : CHANGES_DIR.length).split("/")[0]!;
  if (!archived) return folder;
  return ARCHIVE_DATE.test(folder) ? folder.replace(ARCHIVE_DATE, "") : null;
}

/**
 * Whether a path belongs to the applying change: its folder, its
 * archive and the specifications the archive updates. Another change,
 * open or archived, is classed like any other file.
 */
function isChangePath(path: string, change: string | null): boolean {
  if (change === null) return false;
  return path.startsWith(SPECS_DIR) || changeOf(path) === change;
}

/** The Codex mirror spec that produces `path`, with the source file it copies, or null. */
function mirrorOf(path: string): { readonly source: string; readonly spec: MirrorSpec } | null {
  for (const spec of MIRRORS) {
    if (path === spec.target) return { source: spec.source, spec };
    if (path.startsWith(`${spec.target}/`)) {
      return { source: `${spec.source}${path.slice(spec.target.length)}`, spec };
    }
  }
  return null;
}

/** The bytes the mirror at a path must hold in a tree, or null when its source is gone. */
function mirrorBytes(
  root: string,
  mirror: { readonly source: string; readonly spec: MirrorSpec },
): Uint8Array | null {
  const bytes = readBytes(root, mirror.source);
  if (bytes === null || mirror.spec.transform === undefined) return bytes;
  const text = textOf(bytes);
  return text === null ? null : bytesOf(mirror.spec.transform(text));
}

/** Whether a path is the declaration at the root of a module unit. */
function isDeclarationPath(path: string): boolean {
  if (!path.startsWith("src/")) return false;
  const declaration = listDeclarations([path])[0];
  return declaration !== undefined && declaration.placed;
}

function isRecordPath(path: string): boolean {
  return RECORD_FILES.has(path) || path.startsWith("boundaries/");
}

/**
 * The files of the working tree that stand on disk: git still lists a
 * path deleted after the last `git add`, which is no file of the head.
 */
function presentFiles(root: string): string[] {
  return workingFiles(root).filter((path) => existsSync(join(root, ...path.split("/"))));
}

function readBytes(root: string, path: string): Uint8Array | null {
  try {
    return new Uint8Array(readFileSync(join(root, ...path.split("/"))));
  } catch {
    return null;
  }
}

/** One side of a manual diff: its bytes and, when they are text, the decoded text. */
interface ManualSide {
  readonly bytes: Uint8Array | null;
  readonly text: string | null;
}

/** Read one side of a manual diff from its bytes. */
function manualSide(bytes: Uint8Array | null): ManualSide {
  return { bytes, text: bytes === null ? null : textOf(bytes) };
}

/**
 * The diff of a manual file: its text lines, or a binary-difference
 * note when its bytes changed and either side is not text.
 */
function manualDiff(path: string, base: ManualSide, head: ManualSide): string {
  const binary =
    (base.bytes !== null && base.text === null) || (head.bytes !== null && head.text === null);
  if (binary) {
    const headers = lineDiff(path, "", "");
    const unchanged =
      base.bytes !== null && head.bytes !== null && sameBytes(base.bytes, head.bytes);
    return unchanged ? headers : `${headers}\n${BINARY_DIFF_NOTE}`;
  }
  return lineDiff(path, base.text ?? "", head.text ?? "");
}

/** The validated shims of a tree, each shim path with the source file it forwards to. */
function validatedShims(root: string): ShimTargets {
  const collector = new SourceFactsCollector();
  const graph = buildGraph(root, { visit: collector.visit });
  return validateShims(root, graph, collector.facts, null, []);
}

/** Whether anything stands at a path, a dangling link included. */
function standsAt(root: string, path: string): boolean {
  try {
    lstatSync(join(root, ...path.split("/")));
    return true;
  } catch {
    return false;
  }
}

/** The note a changed binary manual file reads in its diff. */
const BINARY_DIFF_NOTE = "Binary files differ";

/**
 * Whether a directory is gone or stands with no entry other than a
 * directory of `planDirectories` that is itself vacated, at a path.
 */
function directoryVacated(
  root: string,
  path: string,
  planDirectories: ReadonlySet<string>,
  cache: Map<string, boolean>,
): boolean {
  const known = cache.get(path);
  if (known !== undefined) return known;
  const full = join(root, ...path.split("/"));
  let stats;
  try {
    stats = lstatSync(full);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "";
    if (code === "ENOENT" || code === "ENOTDIR") {
      cache.set(path, true);
      return true;
    }
    throw error;
  }
  const vacated =
    stats.isDirectory() &&
    readdirSync(full, { withFileTypes: true }).every((entry) => {
      if (!entry.isDirectory()) return false;
      const child = `${path}/${entry.name}`;
      return planDirectories.has(child) && directoryVacated(root, child, planDirectories, cache);
    });
  cache.set(path, vacated);
  return vacated;
}

/**
 * The bytes at a planned endpoint, or null unless a regular file stands
 * there: a link would be followed to bytes a clean checkout lacks.
 */
function endpointBytes(root: string, path: string): Uint8Array | null {
  try {
    if (!lstatSync(join(root, ...path.split("/"))).isFile()) return null;
  } catch {
    return null;
  }
  return readBytes(root, path);
}

function graphFindings(
  baseDir: string,
  headRoot: string,
  targetsAll: ReadonlyMap<string, string>,
): Refusal[] {
  const findings: Refusal[] = [];
  const baseGraph = buildGraph(baseDir);
  const headGraph = buildGraph(headRoot);
  const keyOf = (
    from: string,
    external: boolean,
    to: string,
    kinds: ReadonlyArray<string>,
    forms: ReadonlyArray<string>,
  ): string => JSON.stringify([from, external ? 1 : 0, to, kinds, forms]);
  const mapped = new Map<string, { from: string; to: string }>();
  for (const edge of [...baseGraph.edges, ...baseGraph.importerEdges]) {
    const from = targetsAll.get(edge.from) ?? edge.from;
    const to = edge.external ? edge.to : (targetsAll.get(edge.to) ?? edge.to);
    mapped.set(keyOf(from, edge.external, to, edge.kinds, edge.forms), { from, to });
  }
  const head = new Map<string, { from: string; to: string }>();
  for (const edge of [...headGraph.edges, ...headGraph.importerEdges]) {
    head.set(keyOf(edge.from, edge.external, edge.to, edge.kinds, edge.forms), {
      from: edge.from,
      to: edge.to,
    });
  }
  for (const key of [...mapped.keys()].toSorted(compareCodeUnits)) {
    if (!head.has(key)) {
      const entry = mapped.get(key)!;
      findings.push({
        from: entry.from,
        code: "graph",
        detail: `edge ${entry.from} -> ${entry.to} is gone`,
      });
    }
  }
  for (const key of [...head.keys()].toSorted(compareCodeUnits)) {
    if (!mapped.has(key)) {
      const entry = head.get(key)!;
      findings.push({
        from: entry.from,
        code: "graph",
        detail: `edge ${entry.from} -> ${entry.to} is new`,
      });
    }
  }
  const mappedErrors = new Set(
    baseGraph.errors.map(
      (error) =>
        `${targetsAll.get(error.file) ?? error.file} ${error.code} ${targetsAll.get(error.detail) ?? error.detail}`,
    ),
  );
  for (const error of headGraph.errors) {
    if (!mappedErrors.has(`${error.file} ${error.code} ${error.detail}`)) {
      findings.push({
        from: error.file,
        code: "graph",
        detail: `error ${error.code} ${error.detail}`,
      });
    }
  }
  return findings;
}

function loadFindings(
  baseDir: string,
  headRoot: string,
  targetsAll: ReadonlyMap<string, string>,
): Refusal[] {
  const findings: Refusal[] = [];
  // One list of entry files serves both trees, whether or not the run
  // rewrote it: each tree is measured with the entry files at its own
  // paths, the base with the old and the head with the final ones.
  const fromOf = new Map([...targetsAll].map(([from, to]) => [to, from] as const));
  const baseMeasured = measureTree(
    baseDir,
    ENTRY_POINTS.map((point) => fromOf.get(point) ?? point),
  );
  const headMeasured = measureTree(
    headRoot,
    ENTRY_POINTS.map((point) => targetsAll.get(point) ?? point),
  );
  if ("errors" in baseMeasured || "errors" in headMeasured) {
    const errors = [
      ...("errors" in baseMeasured ? baseMeasured.errors : []),
      ...("errors" in headMeasured ? headMeasured.errors : []),
    ];
    for (const line of [...new Set(errors)].toSorted(compareCodeUnits)) {
      findings.push({ from: "", code: "graph", detail: `load listing: ${line}` });
    }
    return findings;
  }
  const baseLoads = baseMeasured.measurement.loads;
  const headLoads = headMeasured.measurement.loads;
  const mappedPoint = (point: string): string => targetsAll.get(point) ?? point;
  const mappedSet = (values: ReadonlyArray<string>): string[] =>
    [...new Set(values.map((path) => targetsAll.get(path) ?? path))].toSorted(compareCodeUnits);
  const headPoints = new Set(headLoads.keys());
  const basePoints = new Set([...baseLoads.keys()].map(mappedPoint));
  for (const point of [...basePoints].toSorted(compareCodeUnits)) {
    if (!headPoints.has(point)) {
      findings.push({ from: point, code: "graph", detail: `load point ${point} is gone` });
    }
  }
  for (const point of [...headPoints].toSorted(compareCodeUnits)) {
    if (!basePoints.has(point)) {
      findings.push({ from: point, code: "graph", detail: `load point ${point} is new` });
    }
  }
  for (const [point, set] of baseLoads) {
    const at = mappedPoint(point);
    const headSet = headLoads.get(at);
    if (headSet === undefined) continue;
    const files = mappedSet(set.files);
    const dynamic = mappedSet(set.dynamicImporters);
    const sameFiles =
      files.length === headSet.files.length &&
      files.every((file, index) => file === headSet.files[index]);
    const sameDynamic =
      dynamic.length === headSet.dynamicImporters.length &&
      dynamic.every((file, index) => file === headSet.dynamicImporters[index]);
    if (!sameFiles || !sameDynamic) {
      findings.push({ from: at, code: "graph", detail: `load point ${at} differs` });
    }
  }
  return findings;
}

function directionFindings(
  baseDir: string,
  headRoot: string,
  targetsAll: ReadonlyMap<string, string>,
): Refusal[] {
  const findings: Refusal[] = [];
  const baseRead = readCatalogue(baseDir);
  const headRead = readCatalogue(headRoot);
  if ("error" in baseRead || "error" in headRead) {
    findings.push({
      from: "",
      code: "direction",
      detail: "a catalogue cannot be read for the directions comparison",
    });
    return findings;
  }
  const baseGraph = buildGraph(baseDir);
  const headGraph = buildGraph(headRoot);
  const basePlanned = plannedModules(baseGraph, baseRead.catalogue);
  const headPlanned = plannedModules(headGraph, headRead.catalogue);
  const mapPath = (path: string): string => targetsAll.get(path) ?? path;
  const baseProps = new Set(
    proposals(baseGraph, basePlanned.moduleOf, basePlanned.order).map((proposal) =>
      JSON.stringify([proposal.level, proposal.set, mapPath(proposal.from), mapPath(proposal.to)]),
    ),
  );
  for (const proposal of proposals(headGraph, headPlanned.moduleOf, headPlanned.order)) {
    const key = JSON.stringify([proposal.level, proposal.set, proposal.from, proposal.to]);
    if (!baseProps.has(key)) {
      findings.push({
        from: proposal.from,
        code: "direction",
        detail: `new proposal ${proposal.level} ${proposal.set} ${proposal.from} ${proposal.to}`,
      });
    }
  }
  // A module keeps its row by name (or, when renamed, by the one unit it is
  // renamed after), whatever the head inserts: a file moved into another row
  // never carries its old module's membership of a cycle with it.
  const headNameOf = catalogueRowNames(baseRead.catalogue.modules, headRead.catalogue.modules);
  for (const set of EDGE_SET_NAMES) {
    const transformed = new Set(
      moduleCycles(baseGraph, basePlanned.moduleOf, set)
        .flat()
        .map((member) => headNameOf.get(member) ?? member),
    );
    for (const member of moduleCycles(headGraph, headPlanned.moduleOf, set).flat()) {
      if (!transformed.has(member)) {
        findings.push({
          from: member,
          code: "direction",
          detail: `new cycle member ${set} ${member}`,
        });
      }
    }
  }
  return findings;
}

function staleFindings(
  baseDir: string,
  headRoot: string,
  targetsAll: ReadonlyMap<string, string>,
  headValues: ReadonlySet<string>,
  baseInventory: ReadonlySet<string>,
): Refusal[] {
  const findings: Refusal[] = [];
  const froms = new Set(targetsAll.keys());
  const working = new Set(presentFiles(headRoot));
  // What a relative run names is read on both trees: a directory of the
  // base that the move vacated still names a directory, not a file.
  const stands = (candidate: string): boolean =>
    standsAt(headRoot, candidate) || standsAt(baseDir, candidate);
  const stale = (file: string, detail: string): void => {
    findings.push({ from: file, code: "stale", detail });
  };
  // A literal names an old path when it holds it as a whole path, as a
  // reference file does: alone, after a leading `./`, before a fragment,
  // a line number, a query or more text, or after other text.
  let longest = 0;
  for (const [from, to] of targetsAll) longest = Math.max(longest, from.length, to.length);
  const directOldPath = (value: string): string | null => {
    for (const { start, end } of namedWholePathSpans(value, longest, froms, headValues)) {
      return value.slice(start, end);
    }
    return null;
  };
  const specifierTarget = (from: string, value: string): string | null => {
    const direct = directOldPath(value);
    if (direct !== null) return direct;
    const loaded = loadedCandidate(from, value, (candidate) => baseInventory.has(candidate));
    return loaded !== undefined && froms.has(loaded) ? loaded : null;
  };
  // A free relative literal names the first candidate that stands in either
  // tree, a directory included, as direct reads it, with whatever stands
  // after the path in the literal; a module specifier of `.` or `..` loads
  // the directory index beside the file, while a free literal of the same
  // text names a directory, never a moved file.
  const literalTarget = (from: string, value: string): string | null => {
    if (value === "." || value === "..") return null;
    const direct = directOldPath(value);
    if (direct !== null) return direct;
    if (!isRelativeSpecifier(value)) return null;
    return namedTarget(from, value, targetsAll, stands) ?? null;
  };
  for (const path of walkTopTs(headRoot, CODE_ROOTS).filter((candidate) =>
    working.has(candidate),
  )) {
    const bytes = readBytes(headRoot, path);
    const text = bytes === null ? null : textOf(bytes);
    if (text === null) continue;
    const named = new Map<string, string>();
    const add = (target: string, spelling: string): void => {
      if (!named.has(target)) named.set(target, spelling);
    };
    const spans = specifierSpans(path, text);
    const spanKeys = new Set(spans.map((span) => `${span.start}:${span.end}`));
    for (const span of spans) {
      const target = specifierTarget(path, span.value);
      if (target !== null) add(target, span.value);
    }
    const sourceFile = parseSource(path, text);
    const visit = (node: ts.Node): void => {
      if (ts.isStringLiteralLike(node)) {
        const content = `${node.getStart(sourceFile) + 1}:${node.getEnd() - 1}`;
        if (!spanKeys.has(content)) {
          const target = literalTarget(path, node.text);
          if (target !== null) add(target, node.text);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    for (const { target } of assembledPathNames(path, sourceFile, targetsAll, stands)) {
      add(target, target);
    }
    const isFile = (candidate: string): boolean => working.has(candidate);
    for (const source of sourceRelativeNames(path, sourceFile, targetsAll, isFile)) {
      add(source, source);
    }
    for (const spelling of named.values()) stale(path, `${path} still names ${spelling}`);
  }
  return findings;
}

function emptyReport(plan: DirectPlan): Report {
  return {
    command: "verify",
    dryRun: false,
    moves: plan.moves.map((move) => ({ ...move, state: null })),
    created: [],
    removed: [],
    edited: [],
    refusals: [],
    importers: [],
    notes: [],
    followUp: [],
    classes: CLASS_ORDER.map((name) => ({ name, count: 0 })),
    manualDiffs: [],
  };
}

function compareTrees(
  baseDir: string,
  headRoot: string,
  plan: DirectPlan,
  selfPath: string | null,
  change: string | null,
): { report: Report; exitCode: number } {
  const targetsAll = new Map<string, string>([
    ...plan.moves.map((move) => [move.from, move.to] as const),
    ...plan.resources.map((resource) => [resource.from, resource.to] as const),
  ]);
  const headValues = new Set(targetsAll.values());
  const manualSet = new Set(plan.manual.map((entry) => entry.file));
  const planPathOf = new Map(
    [...plan.moves, ...plan.resources].map((move) => [move.to, move.from] as const),
  );
  const isManual = (path: string): boolean => manualSet.has(planPathOf.get(path) ?? path);
  const baseInventory = new Set(walkAll(baseDir));
  const headInventory = new Set(presentFiles(headRoot));
  const trees = { base: baseInventory, head: headInventory };
  const counts = new Map<ClassName, number>();
  const counted = new Set<string>();
  const count = (name: ClassName, path?: string): void => {
    counts.set(name, (counts.get(name) ?? 0) + 1);
    if (path !== undefined) counted.add(path);
  };
  const findings: Refusal[] = [];
  const manualDiffs: string[] = [];
  const finding = (code: Refusal["code"], from: string, detail: string): void => {
    findings.push({ from, code, detail });
  };
  const handled = new Set<string>();
  const leftAtOldPath = (code: Refusal["code"], move: Move | ResourceMove): void => {
    if (!headValues.has(move.from) && standsAt(headRoot, move.from)) {
      finding(code, move.from, `${move.from} still stands after its move to ${move.to}`);
    }
  };
  // A destination is a path the base does not hold, unless another move
  // vacates it: a file the base held there would be lost unseen.
  const occupiedInBase = (code: Refusal["code"], move: Move | ResourceMove): void => {
    if (baseInventory.has(move.to) && !targetsAll.has(move.to)) {
      finding(
        code,
        move.to,
        `${move.to} already stands in the base, so the move of ${move.from} replaces it`,
      );
    }
  };
  for (const move of plan.moves) {
    const manual = manualSet.has(move.from) || manualSet.has(move.to);
    count(manual ? "manual" : "moved", move.to);
    handled.add(move.from);
    handled.add(move.to);
    leftAtOldPath("moved", move);
    occupiedInBase("moved", move);
    const baseBytes = endpointBytes(baseDir, move.from);
    const headBytes = headInventory.has(move.to) ? endpointBytes(headRoot, move.to) : null;
    if (baseBytes === null || headBytes === null) {
      finding("moved", move.to, `${move.from} -> ${move.to} is no regular file on one side`);
      continue;
    }
    if (manual) {
      manualDiffs.push(manualDiff(move.to, manualSide(baseBytes), manualSide(headBytes)));
      continue;
    }
    const baseText = textOf(baseBytes);
    const headText = textOf(headBytes);
    if (baseText === null || headText === null) {
      if (!sameBytes(baseBytes, headBytes))
        finding("moved", move.to, `${move.to} differs in bytes`);
      continue;
    }
    if (!tokensEqual(move.from, baseText, move.to, headText, targetsAll, headValues, trees)) {
      finding("moved", move.to, `${move.to} differs from ${move.from} beyond its specifiers`);
    }
  }
  for (const resource of plan.resources) {
    const manual = isManual(resource.to);
    count(manual ? "manual" : "resource", resource.to);
    handled.add(resource.from);
    handled.add(resource.to);
    leftAtOldPath("resource", resource);
    occupiedInBase("resource", resource);
    const baseBytes = endpointBytes(baseDir, resource.from);
    const headBytes = headInventory.has(resource.to) ? endpointBytes(headRoot, resource.to) : null;
    if (baseBytes === null || headBytes === null) {
      finding(
        "resource",
        resource.to,
        `${resource.from} -> ${resource.to} is no regular file on one side`,
      );
    } else if (manual) {
      manualDiffs.push(manualDiff(resource.to, manualSide(baseBytes), manualSide(headBytes)));
    } else if (!sameBytes(baseBytes, headBytes)) {
      finding("resource", resource.to, `${resource.to} differs in bytes from ${resource.from}`);
    }
  }
  const headCatalogueRead = readCatalogue(headRoot);
  const baseCatalogueRead = readCatalogue(baseDir);
  const headContext: HeadContext | null =
    "catalogue" in headCatalogueRead
      ? {
          catalogue: headCatalogueRead.catalogue,
          moduleOf: plannedModules(buildGraph(headRoot), headCatalogueRead.catalogue).moduleOf,
        }
      : null;
  const baseCatalogue = "catalogue" in baseCatalogueRead ? baseCatalogueRead.catalogue : null;
  let declaredShims: DeclaredShims | null = null;
  const shimsForDeclarations = (): DeclaredShims => {
    declaredShims ??= { base: validatedShims(baseDir), head: validatedShims(headRoot) };
    return declaredShims;
  };
  let changeSeen = false;
  const union = [...new Set([...baseInventory, ...headInventory])].toSorted(compareCodeUnits);
  for (const path of union) {
    if (handled.has(path) || path === selfPath) continue;
    if (isChangePath(path, change)) {
      changeSeen = true;
      continue;
    }
    const baseBytes = baseInventory.has(path) ? readBytes(baseDir, path) : null;
    const headBytes = headInventory.has(path) ? readBytes(headRoot, path) : null;
    const mirror = mirrorOf(path);
    if (mirror !== null) {
      // A Codex mirror is regenerated from its source: changed or not, it
      // holds what the sync writes from the head's source.
      const unchanged = baseBytes !== null && headBytes !== null && sameBytes(baseBytes, headBytes);
      if (!unchanged) count("record", path);
      const expected = mirrorBytes(headRoot, mirror);
      const synced =
        expected === null
          ? headBytes === null
          : headBytes !== null && sameBytes(expected, headBytes);
      if (!synced) finding("reference", path, `${path} is no mirror of ${mirror.source}`);
      continue;
    }
    if (baseBytes !== null && headBytes !== null && sameBytes(baseBytes, headBytes)) {
      // An unchanged file is equivalent only when the mapping leaves it
      // unchanged too: a declaration or a reference that should follow a
      // moved path and still names the old one is a finding. A source
      // file is held to its literals by the stale scan, not to comments.
      const unchangedText = textOf(baseBytes);
      if (unchangedText === null) continue;
      if (isDeclarationPath(path)) {
        const problem = compareDeclared(
          path,
          unchangedText,
          unchangedText,
          targetsAll,
          headContext,
          shimsForDeclarations,
          baseCatalogue,
        );
        if (problem !== null) {
          count("declared", path);
          finding("declared", path, problem);
        }
        continue;
      }
      if (isManual(path)) continue;
      if (!path.endsWith(".ts") && isReferenceLocation(path)) {
        // A reference maps to itself only when no token names a moved path,
        // which the same comparison reports as a mismatch.
        const stale = path.endsWith(".json")
          ? !jsonReferenceMatches(unchangedText, unchangedText, targetsAll)
          : mappedText(unchangedText, targetsAll) !== unchangedText;
        if (stale) {
          count("reference", path);
          finding("reference", path, `${path} still names a moved path`);
        }
      }
      continue;
    }
    if (isRecordPath(path)) {
      count("record", path);
      continue;
    }
    if (path === CATALOGUE_PATH) {
      count("catalogue", path);
      const baseText = baseBytes === null ? null : textOf(baseBytes);
      const headText = headBytes === null ? null : textOf(headBytes);
      // A catalogue listed as manual has its diff printed beside its class.
      if (isManual(path)) {
        manualDiffs.push(
          manualDiff(
            path,
            { bytes: baseBytes, text: baseText },
            { bytes: headBytes, text: headText },
          ),
        );
      }
      if (
        baseText === null ||
        headText === null ||
        !compareCatalogue(baseText, headText, [...headInventory])
      ) {
        finding("catalogue", path, "the catalogue differs beyond its movable fields");
      }
      continue;
    }
    if (isDeclarationPath(path)) {
      count("declared", path);
      const baseText = baseBytes === null ? null : textOf(baseBytes);
      const headText = headBytes === null ? null : textOf(headBytes);
      if (baseText === null || headText === null) {
        finding("declared", path, "a declaration is missing on one side");
        continue;
      }
      // The diff of an edited declaration is read beside its class.
      manualDiffs.push(lineDiff(path, baseText, headText));
      const problem = compareDeclared(
        path,
        baseText,
        headText,
        targetsAll,
        headContext,
        shimsForDeclarations,
        baseCatalogue,
      );
      if (problem !== null) finding("declared", path, problem);
      continue;
    }
    if (isManual(path)) {
      count("manual", path);
      manualDiffs.push(manualDiff(path, manualSide(baseBytes), manualSide(headBytes)));
      continue;
    }
    if (baseBytes !== null && headBytes !== null) {
      const baseText = textOf(baseBytes);
      const headText = textOf(headBytes);
      if (baseText === null || headText === null) {
        finding("unexplained", path, `${path} changed and is no readable text`);
        continue;
      }
      if (path.endsWith(".ts")) {
        if (tokensEqual(path, baseText, path, headText, targetsAll, headValues, trees)) {
          count("importer", path);
        } else if (mappedText(baseText, targetsAll) === headText) {
          count("reference", path);
        } else if (registryEqual(path, mappedText(baseText, targetsAll), headText)) {
          count("registry", path);
        } else {
          count("importer", path);
          finding("importer", path, `${path} differs beyond specifiers and mapped references`);
        }
        continue;
      }
      if (isReferenceLocation(path)) {
        if (path.endsWith(".json")) {
          count("reference", path);
          if (!jsonReferenceMatches(baseText, headText, targetsAll)) {
            finding("reference", path, `${path} differs beyond the mapped paths`);
          }
          continue;
        }
        const mapped = mappedText(baseText, targetsAll);
        if (mapped === headText) count("reference", path);
        else if (registryEqual(path, mapped, headText)) count("registry", path);
        else if (isSubMultiset(mapped, headText) || isSubMultiset(headText, mapped)) {
          count("registry", path);
          const reordered = isSubMultiset(mapped, headText) && isSubMultiset(headText, mapped);
          const detail = reordered
            ? "moved a line out of its order by path"
            : "lost or gained a line";
          finding("registry", path, `${path} ${detail}`);
        } else {
          count("reference", path);
          finding("reference", path, `${path} differs beyond the mapped paths`);
        }
        continue;
      }
      finding("unexplained", path, `${path} changed without a class`);
      continue;
    }
    finding(
      "unexplained",
      path,
      headBytes !== null
        ? `${path} was added without a class`
        : `${path} was removed without a class`,
    );
  }
  if (selfPath !== null && isChangePath(selfPath, change)) changeSeen = true;
  if (changeSeen) count("change");
  // A directory the move emptied has no destination a mapped path could
  // name: a reference file outside the code that still names it is a
  // finding, as `direct` refuses it, unless the plan lists it as manual.
  const planDirectories = new Set<string>();
  for (const from of targetsAll.keys()) {
    for (let dir = posix.dirname(from); dir.includes("/"); dir = posix.dirname(dir)) {
      planDirectories.add(dir);
    }
  }
  const vacated = new Set<string>();
  const vacatedCache = new Map<string, boolean>();
  for (const dir of planDirectories) {
    if (directoryVacated(headRoot, dir, planDirectories, vacatedCache)) vacated.add(dir);
  }
  if (vacated.size > 0) {
    for (const path of [...headInventory].toSorted(compareCodeUnits)) {
      if (path === selfPath || isChangePath(path, change) || isManual(path)) continue;
      if (path.endsWith(".ts") || !isReferenceLocation(path)) continue;
      const bytes = readBytes(headRoot, path);
      const text = bytes === null ? null : textOf(bytes);
      if (text === null) continue;
      const directories = namedDirectories(text, [...vacated], path);
      if (directories.length > 0 && !counted.has(path)) count("reference", path);
      for (const directory of directories) {
        finding("reference", path, `${path} still names the vacated directory ${directory}`);
      }
    }
  }
  findings.push(...graphFindings(baseDir, headRoot, targetsAll));
  findings.push(...loadFindings(baseDir, headRoot, targetsAll));
  findings.push(...directionFindings(baseDir, headRoot, targetsAll));
  findings.push(...staleFindings(baseDir, headRoot, targetsAll, headValues, baseInventory));
  const notes: string[] = [];
  if (baseCatalogue !== null && headContext !== null) {
    const baseModuleOf = plannedModules(buildGraph(baseDir), baseCatalogue).moduleOf;
    for (const move of plan.moves) {
      const before = baseModuleOf.get(move.from) ?? "unassigned";
      const after = headContext.moduleOf.get(move.to) ?? "unassigned";
      if (before !== after) notes.push(`owner ${move.from} ${before} -> ${after}`);
    }
  }
  const sortedFindings = findings.toSorted(
    (a, b) =>
      compareCodeUnits(a.from, b.from) ||
      compareCodeUnits(a.code, b.code) ||
      compareCodeUnits(a.detail, b.detail),
  );
  const movedDests = new Set(plan.moves.map((move) => move.to));
  const report: Report = {
    ...emptyReport(plan),
    moves: plan.moves.map((move) => ({
      ...move,
      state: headInventory.has(move.to) ? ("moved" as const) : null,
    })),
    created: union.filter(
      (path) =>
        path !== selfPath &&
        !baseInventory.has(path) &&
        headInventory.has(path) &&
        !movedDests.has(path),
    ),
    removed: union.filter(
      (path) => path !== selfPath && baseInventory.has(path) && !headInventory.has(path),
    ),
    edited: union
      .filter(
        (path) =>
          path !== selfPath &&
          baseInventory.has(path) &&
          headInventory.has(path) &&
          !sameBytes(
            readBytes(baseDir, path) ?? new Uint8Array(),
            readBytes(headRoot, path) ?? new Uint8Array(),
          ),
      )
      .map((path) => ({ path, replacements: 1 })),
    refusals: sortedFindings,
    notes: notes.toSorted(compareCodeUnits),
    classes: CLASS_ORDER.map((name) => ({ name, count: counts.get(name) ?? 0 })),
    manualDiffs: manualDiffs.toSorted(compareCodeUnits),
  };
  return { report, exitCode: sortedFindings.length === 0 ? EXIT_OK : EXIT_REFUSED };
}

/**
 * The repository path of `file` under `root` with forward slashes, or
 * null when it lies outside the tree. Both come from path.resolve, so
 * on Windows they carry backslashes and a drive letter.
 */
function treePath(root: string, file: string): string | null {
  const fromRoot = relative(root, file);
  const outside =
    fromRoot === "" || isAbsolute(fromRoot) || fromRoot === ".." || fromRoot.startsWith(`..${sep}`);
  return outside ? null : fromRoot.split(sep).join("/");
}

/** Run the equivalence proof. Never throws for anything a plan or a tree holds. */
export function runVerify(options: VerifyOptions): RunResult {
  const read = readDirectPlan(options.planFile);
  if ("error" in read) {
    return {
      exitCode: EXIT_INPUT,
      report: {
        ...emptyReport({ moves: [], resources: [], located: [], manual: [] }),
        refusals: [
          { from: "", code: "plan-invalid", detail: `${options.planFile}: ${read.error}` },
        ],
      },
    };
  }
  const plan = read.plan;
  const selfPath = options.reportFile === null ? null : treePath(options.root, options.reportFile);
  // The applying change is the one whose folder holds the plan, or else
  // the report.
  const change = changeOf(treePath(options.root, resolve(options.planFile))) ?? changeOf(selfPath);
  const inputs = new Set([
    ...plan.moves.flatMap((move) => [move.from, move.to]),
    ...plan.resources.flatMap((resource) => [resource.from, resource.to]),
    ...plan.manual.map((entry) => entry.file),
  ]);
  if (
    options.reportFile !== null &&
    (resolve(options.reportFile) === resolve(options.planFile) ||
      (selfPath !== null && inputs.has(selfPath)))
  ) {
    return {
      exitCode: EXIT_INPUT,
      report: {
        ...emptyReport(plan),
        refusals: [
          {
            from: "",
            code: "usage",
            detail: `${options.reportFile} is an input of the verification; name a separate report file`,
          },
        ],
      },
    };
  }
  const compared = withRevisionTree(options.root, options.base, (baseDir) => {
    try {
      return compareTrees(baseDir, options.root, plan, selfPath, change);
    } catch (error) {
      return {
        report: {
          ...emptyReport(plan),
          refusals: [
            {
              from: "",
              code: "usage" as const,
              detail: `cannot compare the trees: ${(error as Error).message}`,
            },
          ],
        },
        exitCode: EXIT_INPUT,
      };
    }
  });
  if ("usage" in compared) {
    return {
      exitCode: EXIT_INPUT,
      report: {
        ...emptyReport(plan),
        refusals: [{ from: "", code: "usage", detail: compared.usage }],
      },
    };
  }
  const { report, exitCode } = compared.value;
  if (options.reportFile !== null) {
    mkdirSync(dirname(options.reportFile), { recursive: true });
    writeFileSync(options.reportFile, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }
  return { exitCode, report };
}
