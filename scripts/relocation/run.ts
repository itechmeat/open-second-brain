/**
 * One command on one plan and the plans it is compared with
 * (design Decisions 1, 3, 6, 7 and 8).
 */

import { buildGraph } from "../boundaries/graph.ts";
import { classify, dispatchRefusal, freshMoveRefusal, TreeFacts } from "./classify.ts";
import { readPlan } from "./plan.ts";
import {
  importersOf,
  remainingImporters,
  runMove,
  runRemove,
  runRewrite,
  StepLog,
} from "./steps.ts";
import {
  compareFields,
  EXIT_INPUT,
  EXIT_OK,
  EXIT_REFUSED,
  sortedUnique,
  type Command,
  type EditCount,
  type ImporterPair,
  type Move,
  type MoveRow,
  type Plan,
  type Refusal,
  type Report,
} from "./types.ts";
import { isShimBytes, Workspace } from "./workspace.ts";

/** What one command was asked to do. */
export interface RunOptions {
  readonly command: Command;
  readonly root: string;
  readonly planFile: string;
  readonly otherFiles: ReadonlyArray<string>;
  readonly dryRun: boolean;
}

export interface RunResult {
  readonly exitCode: number;
  readonly report: Report;
}

export const FOLLOW_UP = {
  manifest: "bun run scripts/pack-manifest.ts --write",
  format: "bun run fmt",
  catalog: "bun run catalog:build",
  mirrors: "bun run sync-plugin-mirrors",
  openclaw: "bunx bun@1.4.4 run build:openclaw",
} as const;

const MIRROR_SOURCES: ReadonlySet<string> = new Set([
  "hooks/hooks.json",
  "README.md",
  "SECURITY.md",
  "LICENSE",
  ".codexignore",
]);

/** The computed outcome of one plan, before anything is written. */
interface Outcome {
  readonly plan: Plan;
  readonly rows: MoveRow[];
  readonly refusals: Refusal[];
  readonly workspace: Workspace;
  readonly log: StepLog;
  readonly importers: ImporterPair[];
}

function emptyReport(command: Command, dryRun: boolean): Report {
  return {
    command,
    dryRun,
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

function inputError(
  options: RunOptions,
  code: "usage" | "plan-invalid",
  detail: string,
): RunResult {
  const report = emptyReport(options.command, options.dryRun || options.command === "check");
  return { exitCode: EXIT_INPUT, report: { ...report, refusals: [{ from: "", code, detail }] } };
}

const byMove = compareFields<Move>([(move) => move.from, (move) => move.to]);

/** Classify, dispatch and compute one plan for a command, in memory. */
function computePlan(facts: TreeFacts, plan: Plan, command: Command): Outcome {
  const workspace = new Workspace(facts.root);
  const log = new StepLog();
  const rows: MoveRow[] = [];
  const refusals: Refusal[] = [];
  const fresh: Move[] = [];
  const moved: Move[] = [];
  const moves = plan.moves.toSorted(byMove);
  for (const move of moves) {
    const classification = classify(workspace, plan, move);
    if ("refusal" in classification) {
      rows.push({ ...move, state: null });
      refusals.push({ from: move.from, ...classification.refusal });
      continue;
    }
    const state = classification.state;
    rows.push({ ...move, state });
    const refusal =
      dispatchRefusal(command, state, move) ??
      (state === "fresh" && (command === "move" || command === "check")
        ? freshMoveRefusal(facts, workspace, plan, move)
        : null);
    if (refusal !== null) refusals.push({ from: move.from, ...refusal });
    else if (state === "fresh") fresh.push(move);
    else if (state === "moved") moved.push(move);
  }
  const importers: ImporterPair[] = [];
  if (command === "remove" && refusals.length === 0) {
    for (const [from, list] of remainingImporters(facts.graph, moved)) {
      refusals.push({ from, code: "still-imported", detail: list.join(", ") });
    }
  }
  if (refusals.length === 0) {
    if (command === "move" || command === "check") {
      runMove(facts, workspace, plan, fresh, [...fresh, ...moved], log);
    } else if (command === "rewrite") {
      runRewrite(facts.graph, workspace, moved, log);
    } else {
      runRemove(workspace, moved, log);
    }
    if (command === "check") importers.push(...projectImporters(facts, workspace, fresh, moved));
  }
  return { plan, rows, refusals, workspace, log, importers };
}

/** The importers `rewrite` will meet: every non-shim file importing a source, files moving with it aside. */
function projectImporters(
  facts: TreeFacts,
  workspace: Workspace,
  fresh: ReadonlyArray<Move>,
  moved: ReadonlyArray<Move>,
): ImporterPair[] {
  const moving = new Set(fresh.map((move) => move.from));
  const pairs: ImporterPair[] = [];
  for (const move of [...fresh, ...moved]) {
    for (const importer of importersOf(facts.graph, move.from)) {
      if (moving.has(importer)) continue;
      const bytes = workspace.original(importer);
      if (bytes !== null && isShimBytes(bytes)) continue;
      pairs.push({ from: move.from, importer });
    }
  }
  return pairs;
}

function isCompleted(outcome: Outcome): boolean {
  return outcome.refusals.length === 0 && outcome.workspace.operations.length === 0;
}

function endpointsOf(plan: Plan): string[] {
  return plan.moves.flatMap((move) => [move.from, move.to]);
}

/** The overlap refusals of the primary plan against the other plans (design Decision 7). */
function overlapRefusals(
  primary: Outcome,
  others: ReadonlyArray<{ label: string; outcome: Outcome }>,
): Refusal[] {
  if (isCompleted(primary)) return [];
  const primaryTouched = primary.refusals.length > 0 ? [] : primary.workspace.changedPaths();
  const primaryPaths = new Set([...endpointsOf(primary.plan), ...primaryTouched]);
  const refusals: Refusal[] = [];
  for (const { label, outcome } of others) {
    if (isCompleted(outcome)) continue;
    const touched = outcome.refusals.length > 0 ? [] : outcome.workspace.changedPaths();
    const shared = sortedUnique(
      [...endpointsOf(outcome.plan), ...touched].filter((path) => primaryPaths.has(path)),
    );
    if (shared.length === 0) continue;
    const affected = primary.plan.moves
      .filter((move) => {
        const own = [move.from, move.to, ...(primary.log.touchedBy.get(move.from) ?? [])];
        return own.some((path) => shared.includes(path));
      })
      .map((move) => move.from);
    const from =
      sortedUnique(affected)[0] ?? sortedUnique(primary.plan.moves.map((m) => m.from))[0]!;
    refusals.push({ from, code: "overlap", detail: `${label}: ${shared.join(", ")}` });
  }
  return refusals;
}

function followUpOf(facts: TreeFacts, command: Command, outcome: Outcome): string[] {
  const changed = outcome.workspace.changedPaths();
  if (changed.length === 0) return [];
  const commands: string[] = [];
  const moving = command === "move" || command === "check";
  if (moving || command === "remove") commands.push(FOLLOW_UP.manifest);
  if (moving || command === "rewrite") commands.push(FOLLOW_UP.format);
  if (moving && changed.some((path) => path.startsWith("docs/catalog/"))) {
    commands.push(FOLLOW_UP.catalog);
  }
  if (moving && changed.some((path) => path.startsWith("skills/") || MIRROR_SOURCES.has(path))) {
    commands.push(FOLLOW_UP.mirrors);
  }
  const reachable = facts.openclawReachable();
  if (endpointsOf(outcome.plan).some((path) => reachable.has(path))) {
    commands.push(FOLLOW_UP.openclaw);
  }
  return sortedUnique(commands);
}

function assemble(
  facts: TreeFacts,
  options: RunOptions,
  outcome: Outcome,
  refusals: ReadonlyArray<Refusal>,
): Report {
  const report = emptyReport(options.command, options.dryRun || options.command === "check");
  const moves = outcome.rows.toSorted(
    compareFields<MoveRow>([(row) => row.from, (row) => row.to, (row) => row.state ?? ""]),
  );
  const sortedRefusals = refusals.toSorted(
    compareFields<Refusal>([(r) => r.from, (r) => r.code, (r) => r.detail]),
  );
  if (refusals.length > 0) return { ...report, moves, refusals: sortedRefusals };
  const workspace = outcome.workspace;
  const created = new Set(workspace.createdPaths());
  const removed = workspace.removedPaths();
  const edited: EditCount[] = workspace
    .changedPaths()
    .filter((path) => !created.has(path) && !removed.includes(path))
    .map((path) => ({ path, replacements: outcome.log.replacements.get(path) ?? 1 }));
  return {
    ...report,
    moves,
    created: sortedUnique(created),
    removed: sortedUnique(removed),
    edited: edited.toSorted(compareFields<EditCount>([(entry) => entry.path])),
    importers: outcome.importers.toSorted(
      compareFields<ImporterPair>([(pair) => pair.from, (pair) => pair.importer]),
    ),
    notes: sortedUnique(outcome.log.notes),
    followUp: followUpOf(facts, options.command, outcome),
  };
}

/** Run one command. Never throws for anything a plan or a tree holds. */
export function runCommand(options: RunOptions): RunResult {
  const primary = readPlan(options.planFile);
  if ("error" in primary)
    return inputError(options, "plan-invalid", `${options.planFile}: ${primary.error}`);
  const others: Array<{ label: string; plan: Plan }> = [];
  for (const file of options.otherFiles) {
    const other = readPlan(file);
    if ("error" in other) return inputError(options, "plan-invalid", `${file}: ${other.error}`);
    others.push({ label: file, plan: other.plan });
  }
  // The whole preflight reads the tree and writes nothing: a file it cannot read is an input error.
  let facts: TreeFacts;
  let outcome: Outcome;
  let refusals: Refusal[];
  let report: Report;
  try {
    facts = new TreeFacts(options.root);
    outcome = computePlan(facts, primary.plan, options.command);
    const otherCommand = options.command === "check" ? "move" : options.command;
    const compared = others.map(({ label, plan }) => ({
      label,
      outcome: computePlan(facts, plan, otherCommand),
    }));
    refusals = [...outcome.refusals, ...overlapRefusals(outcome, compared)];
    report = assemble(facts, options, outcome, refusals);
  } catch (error) {
    return inputError(options, "usage", `cannot read the tree: ${(error as Error).message}`);
  }
  if (refusals.length > 0) return { exitCode: EXIT_REFUSED, report };
  if (options.dryRun || options.command === "check") return { exitCode: EXIT_OK, report };

  outcome.workspace.apply();
  if (options.command === "rewrite") {
    const moved = outcome.rows
      .filter((row) => row.state === "moved")
      .map((row) => ({ from: row.from, to: row.to }));
    // An importer the run kept on the shim stays; any other remaining importer fails the check.
    const failed: Refusal[] = [];
    for (const [from, list] of remainingImporters(buildGraph(options.root), moved)) {
      const kept = outcome.log.kept.get(from);
      const unkept = list.filter((importer) => kept?.has(importer) !== true);
      if (unkept.length > 0) {
        failed.push({ from, code: "still-imported", detail: unkept.join(", ") });
      }
    }
    if (failed.length > 0) {
      return { exitCode: EXIT_REFUSED, report: { ...report, refusals: failed } };
    }
  }
  return { exitCode: EXIT_OK, report };
}
