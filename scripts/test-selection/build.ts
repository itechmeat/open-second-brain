/**
 * From a checkout and a range to a canonical plan: the one path the
 * command line and the acceptance tests share.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { BASELINE_DIR, unitOfBaselineComponents } from "../boundaries/entries.ts";
import { isCallerListPath, RECORDED_PATH } from "../boundaries/store.ts";
import { stageTimings, TimingError } from "../test-timings.ts";
import type { ChangeRecord } from "./classify.ts";
import {
  checkInventory,
  discoverRunnerFiles,
  type Git,
  gitIn,
  InputError,
  readChanges,
  readCheckout,
  trackedInventory,
} from "./inputs.ts";
import {
  inventoryDigest,
  normalizeReasons,
  PLAN_SCHEMA,
  type Plan,
  type Platform,
  type Range,
  type Reason,
  SELECTOR_VERSION,
} from "./plan.ts";
import { readPreloads } from "./preload.ts";
import { documentsOnly, type Selection, selectTests } from "./select.ts";
import { assignSlices, weights } from "./slices.ts";
import { loadUniverse, type Universe } from "./universe.ts";

/** Parsed checkouts by root and head: one parse serves every selection over the same tree. */
const universes = new Map<string, Universe>();

function universeOf(root: string, head: string, tree: ReadonlyMap<string, string>): Universe {
  const key = `${root}\u0000${head}`;
  let universe = universes.get(key);
  if (universe === undefined) {
    universe = loadUniverse(root, tree);
    universes.clear();
    universes.set(key, universe);
  }
  return universe;
}

/**
 * The staged timing map of a platform as JSON text: the bytes every shard
 * of the same revision stages before it runs.
 */
export type StagedTimings = (platform: Platform) => string;

/** The staged maps of the checkout at `root`; an invalid input is an input fault. */
export function stagedTimingsOf(root: string): StagedTimings {
  return (platform) => {
    try {
      return stageTimings(root, platform);
    } catch (error) {
      if (error instanceof TimingError) throw new InputError("timings", error.message);
      throw error;
    }
  };
}

/**
 * The exact baseline data paths the boundary gate declares under rule B1
 * of `docs/module-conventions.md`, among the paths of a tree: the record
 * of recording moments, every per-unit baseline file the gate reads as a
 * unit by its path, and the files of the lists of the callers (D7) the
 * gate reads by theirs. Any other file under `boundaries/`, the cut list
 * of the cycle report included, stays ordinary data.
 */
export function declaredBaselinePaths(tree: ReadonlyMap<string, string>): ReadonlySet<string> {
  const out = new Set<string>();
  const prefix = `${BASELINE_DIR}/`;
  for (const path of tree.keys()) {
    if (path === RECORDED_PATH || isCallerListPath(path)) out.add(path);
    else if (
      path.startsWith(prefix) &&
      unitOfBaselineComponents(path.slice(prefix.length).split("/")) !== null
    )
      out.add(path);
  }
  return out;
}

export interface PlanRequest {
  readonly root: string;
  readonly head: string;
  readonly base: string | null;
  readonly forced: ReadonlyArray<string>;
  /** Change records supplied at the input boundary instead of the range's own; the checkout is still checked. */
  readonly records?: ReadonlyArray<ChangeRecord>;
  readonly baselinePaths?: ReadonlySet<string>;
  readonly git?: Git;
}

export interface PlanOutcome {
  readonly plan: Plan;
  readonly selection: Selection;
}

function readOptional(root: string, path: string): string | null {
  const full = join(root, ...path.split("/"));
  return existsSync(full) ? readFileSync(full, "utf8") : null;
}

/** A full plan over an inventory, for a forced or fallback run. */
export function fullPlan(
  range: Range,
  inventory: ReadonlyArray<string>,
  forced: ReadonlyArray<string>,
  reasons: ReadonlyArray<Reason>,
): Plan {
  return {
    schema: PLAN_SCHEMA,
    selector: SELECTOR_VERSION,
    range,
    mode: "full",
    reasons: normalizeReasons(reasons),
    forced: [...new Set(forced)].toSorted(),
    inventory: { count: inventory.length, digest: inventoryDigest(inventory) },
    selected: [...inventory],
    slices: null,
    mcpShared: { run: true, files: null, reasons: [] },
    macos: { run: true },
    python: { run: true, reasons: [{ code: "full" }] },
  };
}

/** Read and check the checkout, then select. Input faults become a full plan when an inventory can still be read. */
export function buildPlan(request: PlanRequest): PlanOutcome {
  const git = request.git ?? gitIn(request.root);
  const checkout = readCheckout(git, request.head);
  const inventory = trackedInventory(checkout.tree);
  checkInventory(inventory, discoverRunnerFiles(request.root), checkout.tree);
  const range: Range =
    request.base === null
      ? { head: request.head, unavailable: "no base for this event" }
      : { base: request.base, head: request.head };
  if (request.forced.length > 0) {
    const plan = fullPlan(
      range,
      inventory,
      request.forced,
      request.forced.map((code) => ({ code })),
    );
    return { plan, selection: selectionOf(plan) };
  }
  if (request.base === null) throw new InputError("no-base", "a selection needs a base");
  const records = request.records ?? readChanges(git, request.base, request.head, checkout.tree);
  if (records.length === 0) throw new InputError("empty-range", "the range changes nothing");
  let preloads: string[];
  try {
    preloads = readPreloads(readOptional(request.root, "bunfig.toml"));
  } catch (error) {
    const plan = fullPlan(
      range,
      inventory,
      [],
      [{ code: "invalid-preload", detail: (error as Error).message }],
    );
    return { plan, selection: selectionOf(plan) };
  }
  const selection = selectTests({
    records,
    tree: checkout.tree,
    inventory,
    preloads,
    baselinePaths: request.baselinePaths ?? declaredBaselinePaths(checkout.tree),
    universe: () => universeOf(request.root, request.head, checkout.tree),
  });
  if (documentsOnly(records) && selection.mode !== "none")
    throw new InputError("internal", "a document-only range was not none");
  return {
    plan: planOf(selection, range, inventory, stagedTimingsOf(request.root)),
    selection,
  };
}

function selectionOf(plan: Plan): Selection {
  return {
    mode: plan.mode,
    reasons: [...plan.reasons],
    selected: [...plan.selected],
    mcpShared: {
      run: plan.mcpShared.run,
      files: plan.mcpShared.files === null ? null : [...plan.mcpShared.files],
      reasons: [...plan.mcpShared.reasons],
    },
    macos: plan.macos.run,
    python: { run: plan.python.run, reasons: [...plan.python.reasons] },
  };
}

/** The canonical plan of a selection; only an affected one reads the staged timings. */
export function planOf(
  selection: Selection,
  range: Range,
  inventory: ReadonlyArray<string>,
  timings: StagedTimings,
): Plan {
  if (selection.mode === "full") return fullPlan(range, inventory, [], selection.reasons);
  const slices =
    selection.mode === "affected"
      ? {
          linux: assignSlices("linux", selection.selected, weights(inventory, timings("linux"))),
          windows: assignSlices(
            "windows",
            selection.selected,
            weights(inventory, timings("windows")),
          ),
        }
      : null;
  return {
    schema: PLAN_SCHEMA,
    selector: SELECTOR_VERSION,
    range,
    mode: selection.mode,
    reasons: normalizeReasons(selection.reasons),
    forced: [],
    inventory: { count: inventory.length, digest: inventoryDigest(inventory) },
    selected: selection.selected,
    slices,
    mcpShared: {
      run: selection.mcpShared.run,
      files: selection.mcpShared.files,
      reasons: normalizeReasons(selection.mcpShared.reasons),
    },
    macos: { run: selection.macos },
    python: {
      run: selection.python.run,
      reasons: normalizeReasons(selection.python.reasons),
    },
  };
}
