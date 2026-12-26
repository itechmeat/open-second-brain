/**
 * The direct relocation (design Decision 5): one run that stages
 * everything on the workspace overlay before it writes anything:
 * moved files at their final paths, every importer rewritten in all
 * five forms plus literal `require()` calls and `mock.module` paths,
 * whole-path references, re-keyed declarations. It then proves the
 * staged tree (no stale importer, the mapped graph equal) and only
 * then writes: new files first, edited files next, old paths last, and
 * removes the directories the old paths leave empty.
 * No shim is created.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  dirname as posixDirname,
  join as posixJoin,
  relative as posixRelative,
} from "node:path/posix";
import ts from "typescript-api";

import { flatRootClaimant, readCatalogue, type Catalogue } from "../boundaries/catalogue.ts";
import { DECLARATION_FILE, SOURCE_PREFIX, unitKind, unitOf } from "../boundaries/units.ts";
import { isRelativeSpecifier } from "../boundaries/resolve.ts";
import { ENTRY_FILES, TreeFacts, isPlanSource } from "./classify.ts";
import { workingFiles } from "./derive.ts";
import {
  assembledPathNames,
  CODE_ROOTS,
  directMovedBytes,
  JoinRunLimitError,
  mappedPath,
  prefixLines,
  relativePathNames,
  rekeyedDeclarationText,
  requireSites,
  resolvedLoose,
  stagedRefusals,
  untilFor,
  walkTopTs,
  writeEdited,
} from "./direct-stage.ts";
import { readAnyPlan, readDirectPlan, type AnyPlan } from "./plan.ts";
import {
  disjointEdits,
  isTestSource,
  mappedText,
  mockEdits,
  namedDirectories,
  namesWholePath,
  patchHeaderEdits,
  referenceFiles,
  sourceRelativeNames,
  wholePathEdits,
  type ReferenceEdit,
} from "./references.ts";
import { StepLog, importersOf, overlapRefusals, pendingRun, type PendingRun } from "./steps.ts";
import {
  codeFacts,
  literalContent,
  moduleCandidates,
  parseSource,
  relativeSpecifier,
  resolvedPath,
  specifierSites,
  type SpecifierSite,
} from "./syntax.ts";
import {
  compareCodeUnits,
  compareFields,
  sortedUnique,
  EXIT_INPUT,
  EXIT_OK,
  EXIT_REFUSED,
  type DirectPlan,
  type ImporterPair,
  type Move,
  type MoveRow,
  type Refusal,
  type Report,
  type ResourceMove,
} from "./types.ts";
import { bytesOf, isShimBytes, sameBytes, textOf, Workspace } from "./workspace.ts";
import { applyChanges } from "./apply.ts";
import { computePlan, FOLLOW_UP, needsMirrorSync, pendingOutcome, type RunResult } from "./run.ts";

/** What the direct relocation was asked to do. */
export interface DirectOptions {
  readonly root: string;
  readonly planFile: string;
  readonly otherFiles: ReadonlyArray<string>;
  readonly dryRun: boolean;
}

function emptyReport(dryRun: boolean): Report {
  return {
    command: "direct",
    dryRun,
    moves: [],
    created: [],
    removed: [],
    edited: [],
    refusals: [],
    importers: [],
    notes: [],
    followUp: [],
    resources: [],
    prefixes: [],
    removedDirectories: [],
  };
}

type DirectState = "fresh" | "applied";

function classifyDirect(
  workspace: Workspace,
  targets: ReadonlyMap<string, string>,
  move: Move,
): { state: DirectState } | { refusal: Refusal } {
  const bad = (code: Refusal["code"], detail: string): { refusal: Refusal } => ({
    refusal: { from: move.from, code, detail },
  });
  if (!isPlanSource(move.from)) return bad("not-source", `${move.from} is no plain source file`);
  if (!isPlanSource(move.to)) return bad("not-source", `${move.to} is no plain source file`);
  const unit = unitOf(move.to);
  if (unit === null || unitKind(unit) === "flat-root") {
    return bad("target-invalid", `${move.to} lies directly in src/ or in a flat root`);
  }
  const source = workspace.diskKind(move.from);
  const destination = workspace.diskKind(move.to, true);
  const sourceBytes = source === "file" ? workspace.original(move.from) : null;
  const destinationBytes = destination === "file" ? workspace.original(move.to) : null;
  const destinationShim = destinationBytes !== null && isShimBytes(destinationBytes);
  if (sourceBytes !== null && isShimBytes(sourceBytes)) {
    return bad("shim", `${move.from} is a shim and is never relocated`);
  }
  if (source === "absent" && destination === "absent") {
    return bad("missing", `neither ${move.from} nor ${move.to} exists`);
  }
  if (source === "absent" && destinationBytes !== null && !destinationShim) {
    return { state: "applied" };
  }
  if (source === "absent" && destinationShim) {
    return bad("inconsistent", `${move.to} is a shim where ${move.from} was`);
  }
  if (sourceBytes !== null && destinationBytes !== null) {
    if (destinationShim) return bad("occupied", `${move.to} holds a shim`);
    const moved = directMovedBytes(workspace, targets, move);
    if ("unresolved" in moved) return bad("unresolved", moved.unresolved);
    if ("bytes" in moved) {
      const movedText = textOf(moved.bytes);
      const destinationText = textOf(destinationBytes);
      const interrupted =
        sameBytes(moved.bytes, destinationBytes) ||
        (movedText !== null &&
          destinationText !== null &&
          mappedText(movedText, targets) === destinationText);
      if (interrupted) {
        return bad("inconsistent", `${move.from} and ${move.to} both exist: a run was interrupted`);
      }
    }
    return bad("occupied", `${move.to} holds other bytes`);
  }
  if (sourceBytes !== null && destination === "absent") return { state: "fresh" };
  return bad("inconsistent", `${move.from} and ${move.to} fit no step`);
}

function resolveRead(
  root: string,
  workspace: Workspace,
  targetsAll: ReadonlyMap<string, string>,
  file: string,
  read: string,
): { path: string; exists: boolean } {
  const joined = posixJoin(posixDirname(file), read);
  const candidates = read.startsWith("src/") ? [read, joined] : [joined, read];
  for (const candidate of candidates) {
    if (targetsAll.has(candidate)) return { path: candidate, exists: true };
    if (workspace.original(candidate) !== null) return { path: candidate, exists: true };
    if (existsSync(join(root, ...candidate.split("/")))) return { path: candidate, exists: true };
  }
  return { path: candidates[0]!, exists: false };
}

function freshRefusal(
  root: string,
  facts: TreeFacts,
  workspace: Workspace,
  targetsAll: ReadonlyMap<string, string>,
  plan: DirectPlan,
  move: Move,
): Refusal | null {
  const bad = (code: Refusal["code"], detail: string): Refusal => ({
    from: move.from,
    code,
    detail,
  });
  if (ENTRY_FILES.includes(move.from)) {
    return bad("entry", `${move.from} is loaded through a path built from segments`);
  }
  const text = textOf(workspace.original(move.from)!);
  const code = text === null ? null : codeFacts(parseSource(move.from, text));
  const located = plan.located.find((entry) => entry.file === move.from);
  if (code?.readsLocation === true && located === undefined) {
    return bad("path-sensitive", `${move.from} reads its own location and is not listed`);
  }
  // A read that is missing is judged before its relative path, which
  // only means something for a path that is there.
  if (located !== undefined) {
    for (const read of located.reads) {
      const resolved = resolveRead(root, workspace, targetsAll, move.from, read);
      if (!resolved.exists && !targetsAll.has(resolved.path)) {
        return bad("resource", `${read} neither exists nor is a resource of the plan`);
      }
    }
  }
  if (located !== undefined && !located.adjusts) {
    let below: string[] | null = null;
    for (const read of located.reads) {
      const resolved = resolveRead(root, workspace, targetsAll, move.from, read);
      // A directory read reaches every file below it, listed by the plan
      // or not, so each one must keep its relative path.
      below ??= workingFiles(root);
      const inside = below.filter((path) => path.startsWith(`${resolved.path}/`));
      const pairs: Array<[string, string]> =
        inside.length === 0
          ? [[resolved.path, mappedPath(resolved.path, targetsAll)]]
          : inside.map((path) => [path, targetsAll.get(path) ?? path]);
      for (const [path, after] of pairs) {
        const before = posixRelative(posixDirname(move.from), path);
        const now = posixRelative(posixDirname(move.to), after);
        if (before !== now) {
          return bad(
            "path-sensitive",
            `${move.from} reads ${path}; from ${posixDirname(move.to)} that is ${now}, before it was ${before}`,
          );
        }
      }
    }
  }
  const destUnit = unitOf(move.to);
  if (
    destUnit !== null &&
    unitKind(destUnit) !== "flat-root" &&
    workspace.original(`${SOURCE_PREFIX}${destUnit}/${DECLARATION_FILE}`) !== null
  ) {
    const outside = importersOf(facts.graph, move.from).filter((importer) => {
      const settled = targetsAll.get(importer) ?? importer;
      if (!settled.startsWith(SOURCE_PREFIX)) return true;
      try {
        return unitOf(settled) !== destUnit;
      } catch {
        return true;
      }
    });
    if (outside.length > 0) {
      return bad(
        "declared-destination",
        `${move.to} lies in the declared module ${destUnit}; still imported by ${outside.join(", ")}`,
      );
    }
  }
  const error = facts.graph.errors.find(
    (entry) =>
      entry.file === move.from &&
      (entry.code === "unresolved" || entry.code === "outside-repository"),
  );
  if (error !== undefined) return bad("unresolved", error.detail);
  const moved = directMovedBytes(workspace, targetsAll, move);
  if ("unresolved" in moved) return bad("unresolved", moved.unresolved);
  if ("notText" in moved) return bad("inconsistent", `${move.from} is not UTF-8 text`);
  return null;
}

/** The closing slash of a directory path. */
const TRAILING_SLASH = /\/$/;

/**
 * Whether an unreadable mock argument may name a moved file: the test
 * imports a moved file, the argument (through its constants) holds a
 * literal that resolves to a moved path, joined or concatenated, or
 * names a directory a moved file leaves, or any string of the test
 * names or resolves to a moved path, since an argument that is a
 * parameter carries its value from a call the argument does not show.
 * A computed mock of an unrelated module does not block a relocation
 * that never touches it.
 */
function mockMayNameMoved(
  path: string,
  text: string,
  blast: ReadonlySet<string>,
  targetsAll: ReadonlyMap<string, string>,
): boolean {
  if (blast.has(path)) return true;
  const sourceFile = parseSource(path, text);
  const constants = new Map<string, ts.Expression>();
  const visitDecl = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer !== undefined &&
      node.name !== undefined &&
      ts.isIdentifier(node.name)
    ) {
      constants.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, visitDecl);
  };
  visitDecl(sourceFile);
  const literalsOf = (node: ts.Node, seen: ReadonlySet<string>, into: string[]): void => {
    if (ts.isStringLiteralLike(node)) into.push(node.text);
    if (ts.isIdentifier(node) && !seen.has(node.text)) {
      const init = constants.get(node.text);
      if (init !== undefined) {
        literalsOf(init, new Set([...seen, node.text]), into);
        return;
      }
    }
    ts.forEachChild(node, (child) => literalsOf(child, seen, into));
  };
  const namesMoved = (literal: string): boolean =>
    targetsAll.has(literal) ||
    moduleCandidates(path, literal).some((candidate) => targetsAll.has(candidate));
  // A relative literal that names a directory a moved file leaves may
  // be completed by a part the argument computes.
  const namesMovedDirectory = (literal: string): boolean => {
    if (!isRelativeSpecifier(literal)) return false;
    const directory = posixJoin(posixDirname(path), literal).replace(TRAILING_SLASH, "");
    return [...targetsAll.keys()].some((from) => from.startsWith(`${directory}/`));
  };
  let may = false;
  const visit = (node: ts.Node): void => {
    if (may) return;
    if (ts.isStringLiteralLike(node) && namesMoved(node.text)) may = true;
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const isMock = ts.isPropertyAccessExpression(expr) && expr.name.text === "module";
      const first = node.arguments[0];
      if (isMock && first !== undefined && !ts.isStringLiteralLike(first)) {
        const literals: string[] = [];
        literalsOf(first, new Set(), literals);
        if (
          targetsAll.has(literals.join("/")) ||
          namesMoved(literals.join("")) ||
          literals.some((literal) => namesMoved(literal) || namesMovedDirectory(literal))
        ) {
          may = true;
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return may;
}

function followUpFor(
  facts: TreeFacts,
  planFile: string,
  endpoints: ReadonlyArray<string>,
  changed: ReadonlyArray<string>,
): string[] {
  if (changed.length === 0) return [];
  const commands: string[] = [
    FOLLOW_UP.format,
    `bun run boundaries:update -- --base origin/main --plan ${planFile}`,
    `bun run boundaries:check -- --base origin/main --plan ${planFile}`,
    "bun run boundaries:catalogue",
    FOLLOW_UP.catalog,
    FOLLOW_UP.manifest,
  ];
  if (changed.some(needsMirrorSync)) commands.push(FOLLOW_UP.mirrors);
  const reachable = facts.openclawReachable();
  if (endpoints.some((path) => reachable.has(path))) commands.push(FOLLOW_UP.openclaw);
  return commands;
}

function assembleReport(
  options: DirectOptions,
  rows: ReadonlyArray<MoveRow>,
  refusals: ReadonlyArray<Refusal>,
  workspace: Workspace,
  log: StepLog,
  importers: ReadonlyArray<ImporterPair>,
  prefixes: ReadonlyArray<string>,
  plan: DirectPlan,
  facts: TreeFacts,
): Report {
  const base = emptyReport(options.dryRun);
  const moves = [...rows].toSorted(compareFields<MoveRow>([(row) => row.from, (row) => row.to]));
  const sortedRefusals = [...refusals].toSorted(
    compareFields<Refusal>([(r) => r.from, (r) => r.code, (r) => r.detail]),
  );
  if (sortedRefusals.length > 0) return { ...base, moves, refusals: sortedRefusals };
  const created = new Set(workspace.createdPaths());
  const removed = workspace.removedPaths();
  const edited = workspace
    .changedPaths()
    .filter((path) => !created.has(path) && !removed.includes(path))
    .map((path) => ({ path, replacements: log.replacements.get(path) ?? 1 }))
    .toSorted((a, b) => compareCodeUnits(a.path, b.path));
  const endpoints = [
    ...plan.moves.flatMap((move) => [move.from, move.to]),
    ...plan.resources.flatMap((move) => [move.from, move.to]),
  ];
  return {
    ...base,
    moves,
    created: sortedUnique(created),
    removed: sortedUnique(removed),
    edited,
    importers: [...importers].toSorted(
      compareFields<ImporterPair>([(pair) => pair.from, (pair) => pair.importer]),
    ),
    notes: sortedUnique(log.notes),
    resources: plan.resources.map((resource) => `${resource.from} -> ${resource.to}`),
    prefixes: [...prefixes],
    followUp: followUpFor(facts, options.planFile, endpoints, workspace.changedPaths()),
  };
}

/** The structured refusal of a join call that expands past the run limit. */
function joinLimitRefusal(error: JoinRunLimitError, dryRun: boolean): RunResult {
  return {
    exitCode: EXIT_REFUSED,
    report: {
      ...emptyReport(dryRun),
      refusals: [{ from: error.path, code: "unresolved-reference", detail: error.message }],
    },
  };
}

/** Run the direct relocation. Never throws for anything a plan or a tree holds. */
export function runDirect(options: DirectOptions): RunResult {
  const read = readDirectPlan(options.planFile);
  if ("error" in read) {
    return {
      exitCode: EXIT_INPUT,
      report: {
        ...emptyReport(options.dryRun),
        refusals: [
          { from: "", code: "plan-invalid", detail: `${options.planFile}: ${read.error}` },
        ],
      },
    };
  }
  const plan = read.plan;
  const others: Array<{ readonly label: string; readonly plan: AnyPlan }> = [];
  for (const file of options.otherFiles) {
    const other = readAnyPlan(file);
    if ("error" in other) {
      return {
        exitCode: EXIT_INPUT,
        report: {
          ...emptyReport(options.dryRun),
          refusals: [{ from: "", code: "plan-invalid", detail: `${file}: ${other.error}` }],
        },
      };
    }
    others.push({ label: file, plan: other });
  }
  let facts: TreeFacts;
  let workspace: Workspace;
  try {
    facts = new TreeFacts(options.root);
    workspace = new Workspace(options.root);
  } catch (error) {
    return {
      exitCode: EXIT_INPUT,
      report: {
        ...emptyReport(options.dryRun),
        refusals: [
          { from: "", code: "usage", detail: `cannot read the tree: ${(error as Error).message}` },
        ],
      },
    };
  }
  let outcome: DirectOutcome;
  let pending: Array<{ readonly label: string; readonly pending: PendingRun }>;
  try {
    outcome = computeDirect(options.root, facts, workspace, plan);
    pending = others.map(({ label, plan: other }) => ({
      label,
      pending:
        other.kind === "direct"
          ? pendingDirect(
              other.plan,
              computeDirect(options.root, facts, new Workspace(options.root), other.plan),
            )
          : pendingOutcome(computePlan(facts, other.plan, "move")),
    }));
  } catch (error) {
    if (error instanceof JoinRunLimitError) return joinLimitRefusal(error, options.dryRun);
    throw error;
  }
  const { rows, log, importers, prefixes } = outcome;
  const refusals = [...outcome.refusals, ...overlapRefusals(pendingDirect(plan, outcome), pending)];
  // The directories the old paths leave empty are named by a dry run and
  // removed by a real one after its writes.
  const directories = refusals.length === 0 ? workspace.emptiedDirectories() : [];
  const report = assembleReport(
    options,
    rows,
    refusals,
    workspace,
    log,
    importers,
    prefixes,
    plan,
    facts,
  );
  if (refusals.length > 0) return { exitCode: EXIT_REFUSED, report };
  if (options.dryRun) {
    return {
      exitCode: EXIT_OK,
      report: { ...report, removedDirectories: sortedUnique(directories) },
    };
  }
  const stopped = applyChanges(workspace, report);
  if (stopped !== null) return stopped;
  return {
    exitCode: EXIT_OK,
    report: {
      ...report,
      removedDirectories: sortedUnique(workspace.removeDirectories(directories)),
    },
  };
}

/** What one direct plan would do to the tree, computed in memory. */
interface DirectOutcome {
  readonly rows: MoveRow[];
  readonly refusals: Refusal[];
  readonly workspace: Workspace;
  readonly log: StepLog;
  readonly importers: ImporterPair[];
  readonly prefixes: string[];
}

/** The pending form of a computed direct plan, for the overlap comparison. */
function pendingDirect(plan: DirectPlan, outcome: DirectOutcome): PendingRun {
  return pendingRun(
    [...plan.moves, ...plan.resources],
    outcome.refusals,
    outcome.workspace,
    outcome.log,
  );
}

/** Classify, stage and check one direct plan on `workspace`; nothing is written to disk. */
function computeDirect(
  root: string,
  facts: TreeFacts,
  workspace: Workspace,
  plan: DirectPlan,
): DirectOutcome {
  const targets = new Map(plan.moves.map((move) => [move.from, move.to]));
  const resourceTargets = new Map(plan.resources.map((resource) => [resource.from, resource.to]));
  const targetsAll = new Map<string, string>([...targets, ...resourceTargets]);
  const manualSet = new Set(plan.manual.map((entry) => entry.file));
  const refusals: Refusal[] = [];
  const rows: MoveRow[] = [];
  const freshMoves: Move[] = [];
  const appliedMoves: Move[] = [];
  for (const move of plan.moves) {
    const classified = classifyDirect(workspace, targetsAll, move);
    if ("refusal" in classified) {
      rows.push({ ...move, state: null });
      refusals.push(classified.refusal);
      continue;
    }
    rows.push({ ...move, state: classified.state === "fresh" ? "fresh" : "moved" });
    if (classified.state === "applied") {
      appliedMoves.push(move);
      continue;
    }
    const fresh = freshRefusal(root, facts, workspace, targetsAll, plan, move);
    if (fresh !== null) refusals.push(fresh);
    else freshMoves.push(move);
  }
  const freshResources: ResourceMove[] = [];
  const appliedResources: ResourceMove[] = [];
  for (const resource of plan.resources) {
    const obstructed = [
      workspace.diskKind(resource.from),
      workspace.diskKind(resource.to, true),
    ].includes("obstructed");
    const fromBytes = workspace.original(resource.from);
    const toBytes = workspace.original(resource.to);
    if (obstructed) {
      refusals.push({
        from: resource.from,
        code: "inconsistent",
        detail: `${resource.from} -> ${resource.to} meets an entry that is no regular file`,
      });
    } else if (fromBytes === null && toBytes === null) {
      refusals.push({
        from: resource.from,
        code: "resource",
        detail: `${resource.from} is missing`,
      });
    } else if (fromBytes === null) {
      appliedResources.push(resource);
    } else if (toBytes !== null && sameBytes(fromBytes, toBytes)) {
      refusals.push({
        from: resource.from,
        code: "inconsistent",
        detail: `${resource.from} and ${resource.to} both exist: a run was interrupted`,
      });
    } else if (toBytes === null) {
      freshResources.push(resource);
    } else {
      refusals.push({
        from: resource.from,
        code: "occupied",
        detail: `${resource.to} holds other bytes`,
      });
    }
  }
  const anyFresh = freshMoves.length + freshResources.length > 0;
  const anyApplied = appliedMoves.length + appliedResources.length > 0;
  if (anyFresh && anyApplied && refusals.length === 0) {
    for (const move of freshMoves) {
      refusals.push({
        from: move.from,
        code: "inconsistent",
        detail: "some moves of the plan are applied and others are fresh",
      });
    }
    for (const resource of freshResources) {
      refusals.push({
        from: resource.from,
        code: "inconsistent",
        detail: "some moves of the plan are applied and others are fresh",
      });
    }
  }
  const log = new StepLog();
  const importers: ImporterPair[] = [];
  if (refusals.length === 0) {
    for (const move of freshMoves) {
      const moved = directMovedBytes(workspace, targetsAll, move);
      if (!("bytes" in moved)) throw new Error(`direct: ${move.from} was not checked`);
      if (workspace.write(move.to, moved.bytes)) log.touch(move.from, move.to);
    }
    for (const resource of freshResources) {
      if (workspace.write(resource.to, workspace.original(resource.from)!)) {
        log.touch(resource.from, resource.to);
      }
    }
    // A resource moves byte for byte: an edit at either end of one is
    // refused, never written.
    const resourceEnds = new Map(
      plan.resources.flatMap((resource): Array<[string, string]> => [
        [resource.from, resource.from],
        [resource.to, resource.from],
      ]),
    );
    // Every candidate file is rewritten, not only graph importers: a
    // literal require() of a moved file is no import edge of the graph.
    const importerSet = walkTopTs(root, CODE_ROOTS);
    for (const importer of importerSet) {
      const stagedPath = targetsAll.get(importer) ?? importer;
      const bytes = workspace.read(stagedPath);
      if (bytes === null) continue;
      const text = textOf(bytes);
      if (text === null) continue;
      const sourceFile = parseSource(stagedPath, text);
      const edits: ReferenceEdit[] = [];
      const consider = (site: SpecifierSite): void => {
        const candidate =
          resolvedLoose(stagedPath, site.specifier, targetsAll, workspace) ??
          resolvedPath(stagedPath, site.specifier);
        if (candidate === null || !targetsAll.has(candidate)) return;
        const final = targetsAll.get(candidate)!;
        const replacement = relativeSpecifier(stagedPath, final);
        if (replacement === site.specifier) return;
        edits.push({
          ...site,
          text: literalContent(replacement, site.quote),
          source: candidate,
        });
        importers.push({ from: candidate, importer });
      };
      for (const site of specifierSites(sourceFile)) consider(site);
      for (const site of requireSites(sourceFile)) consider(site);
      const resource = resourceEnds.get(stagedPath);
      if (resource !== undefined && edits.length > 0) {
        refusals.push(resourceEditRefusal(resource, stagedPath));
        continue;
      }
      writeEdited(workspace, log, stagedPath, text, disjointEdits(edits));
    }
    const blastSet = new Set(plan.moves.flatMap((move) => importersOf(facts.graph, move.from)));
    // A resource moves byte for byte, so the reference pass never edits
    // it; an old path is deleted below, so it is never edited either.
    const resourceDestinations = new Set(resourceTargets.values());
    // The plan names a moved file by its old path; its staged copy stands
    // at the new one.
    const planPathOf = new Map(
      [...plan.moves, ...plan.resources].map((move) => [move.to, move.from] as const),
    );
    const isManual = (path: string): boolean => manualSet.has(planPathOf.get(path) ?? path);
    for (const path of referenceFiles(workspace, facts.referenceCandidates())) {
      if (resourceDestinations.has(path) || targetsAll.has(path)) continue;
      const bytes = workspace.read(path);
      if (bytes === null) continue;
      const text = textOf(bytes);
      if (text === null) continue;
      const edits: ReferenceEdit[] = wholePathEdits(text, targetsAll);
      if (path.startsWith("verification/")) edits.push(...patchHeaderEdits(text, targetsAll));
      if (isTestSource(path)) {
        const mocks = mockEdits(
          path,
          text,
          targetsAll,
          (candidate) => workspace.diskKind(candidate) === "file",
        );
        edits.push(...mocks.edits);
        for (const location of mocks.unreadable) {
          const file = path;
          if (!isManual(file) && mockMayNameMoved(file, text, blastSet, targetsAll)) {
            refusals.push({
              from: file,
              code: "unresolved-reference",
              detail: `unreadable mock argument: ${location}`,
            });
          }
        }
      }
      writeEdited(workspace, log, path, text, disjointEdits(edits));
      if (path.endsWith(".ts") && !isManual(path)) {
        const stagedBytes = workspace.read(path);
        const stagedText = stagedBytes === null ? null : textOf(stagedBytes);
        if (stagedText !== null) {
          const stagedSource = parseSource(path, stagedText);
          const unresolved = new Map<string, string>();
          // The old paths still stand here, so a directory named by a
          // literal or a run wins over a file the loader would reach.
          const stands = (candidate: string): boolean => workspace.diskKind(candidate) !== "absent";
          for (const { value, target } of relativePathNames(
            path,
            stagedSource,
            targetsAll,
            stands,
          )) {
            if (!unresolved.has(target)) {
              unresolved.set(
                target,
                `${path} names ${target} by the relative path ${value} and is not listed as manual`,
              );
            }
          }
          for (const { target } of assembledPathNames(path, stagedSource, targetsAll, stands)) {
            if (!unresolved.has(target)) {
              unresolved.set(
                target,
                `${path} assembles ${target} from segments and is not listed as manual`,
              );
            }
          }
          const isFile = (candidate: string): boolean => workspace.kind(candidate) === "file";
          for (const named of sourceRelativeNames(path, stagedSource, targetsAll, isFile)) {
            if (!unresolved.has(named)) {
              unresolved.set(
                named,
                `${path} names ${named} relative to ${SOURCE_PREFIX} and is not listed as manual`,
              );
            }
          }
          for (const detail of unresolved.values()) {
            refusals.push({ from: path, code: "unresolved-reference", detail });
          }
        }
      }
    }
    rekeyDeclarations(root, facts, workspace, targetsAll, resourceEnds, log, refusals);
    for (const move of freshMoves) workspace.delete(move.from);
    for (const resource of freshResources) workspace.delete(resource.from);
    // A directory the run empties has no destination to be rewritten to: a
    // reference file outside the code that names it is edited by hand. A
    // code file that names one gets a `prefix` line instead.
    const emptied = workspace.emptiedDirectories();
    if (emptied.length > 0) {
      for (const path of referenceFiles(workspace, facts.referenceCandidates())) {
        if (path.endsWith(".ts") || isManual(path)) continue;
        const bytes = workspace.read(path);
        const text = bytes === null ? null : textOf(bytes);
        if (text === null) continue;
        for (const directory of namedDirectories(text, emptied, path)) {
          refusals.push({
            from: path,
            code: "unresolved-reference",
            detail: `${path} names the vacated directory ${directory} and is not listed as manual`,
          });
        }
      }
    }
  }
  const prefixes =
    refusals.length === 0 ? prefixLines(root, workspace, facts, plan, targetsAll) : [];
  if (refusals.length === 0) refusals.push(...stagedRefusals(facts, workspace, targetsAll));
  return { rows, refusals, workspace, log, importers, prefixes };
}

/** The refusal of an edit to a file that the plan moves as a resource. */
function resourceEditRefusal(from: string, path: string): Refusal {
  return {
    from,
    code: "resource",
    detail: `${path} moves byte for byte as a resource and would be edited`,
  };
}

function rekeyDeclarations(
  root: string,
  facts: TreeFacts,
  workspace: Workspace,
  targetsAll: ReadonlyMap<string, string>,
  resourceEnds: ReadonlyMap<string, string>,
  log: StepLog,
  refusals: Refusal[],
): void {
  let catalogue: Catalogue | null = null;
  let claimant: ((candidate: string) => { readonly name: string } | null) | null = null;
  for (const declaration of facts.graph.declarations) {
    let unit: string | null = null;
    try {
      unit = unitOf(declaration.path);
    } catch {
      continue;
    }
    if (unit === null || unitKind(unit) === "flat-root") continue;
    if (declaration.path !== `${SOURCE_PREFIX}${unit}/${DECLARATION_FILE}`) continue;
    const bytes = workspace.read(declaration.path);
    const text = bytes === null ? null : textOf(bytes);
    if (text === null) continue;
    if (catalogue === null) {
      const read = readCatalogue(root);
      catalogue = "catalogue" in read ? read.catalogue : null;
      claimant = catalogue === null ? null : flatRootClaimant(catalogue);
    }
    const untilOf = (mapped: string): string | null =>
      catalogue !== null && claimant !== null ? untilFor(unit, mapped, catalogue, claimant) : null;
    const rekeyed = rekeyedDeclarationText(text, targetsAll, untilOf);
    if (rekeyed === null) {
      const named = [...targetsAll.keys()]
        .filter(
          (from) =>
            namesWholePath(text, from) ||
            (from.startsWith(SOURCE_PREFIX) &&
              namesWholePath(text, from.slice(SOURCE_PREFIX.length))),
        )
        .toSorted(compareCodeUnits);
      if (named.length > 0) {
        refusals.push({
          from: declaration.path,
          code: "declared",
          detail: `${declaration.path} cannot be scanned and names ${named.join(", ")}`,
        });
      } else {
        log.notes.add(`${declaration.path} cannot be scanned`);
      }
      continue;
    }
    if (rekeyed.text === text) continue;
    const resource = resourceEnds.get(declaration.path);
    if (resource !== undefined) {
      refusals.push(resourceEditRefusal(resource, declaration.path));
      continue;
    }
    workspace.write(declaration.path, bytesOf(rekeyed.text));
    log.count(declaration.path, Math.max(1, rekeyed.movedCount), declaration.path);
  }
}
