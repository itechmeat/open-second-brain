/**
 * The planned modules form no import cycle beyond named exceptions
 * (OpenSpec change `cut-remaining-cycles`, Decision 5).
 *
 * The cut list `boundaries/cycle-cuts.jsonl` names the imports against
 * the planned order inside a cycle, and its gate only lets the list
 * shrink: a new import inside an existing cycle passes it. This file
 * holds what the list cannot hold. Over the graph the gate itself builds
 * (`scripts/boundaries/graph.ts`) and the owners the catalogue plans, it
 * asserts:
 *
 *  1. The rows of {@link ORDER} appear in the catalogue in the same
 *     relative order. A missing row fails; a row another change adds may
 *     stand anywhere. The storage row is matched by its layer.
 *  2. No closing edge and no file-level proposal has its importing file
 *     owned by an owner of {@link FINISHED}, unless an exception names it.
 *     A closing edge is a module proposal whose target module reaches the
 *     importing module through imports that follow the planned order
 *     alone; every file-level proposal counts as closing.
 *  3. On the reduced graph, which keeps the exception edges and drops
 *     every other closing edge, a proposal of a finished owner that stops
 *     being one once the exception edges are removed as well is recorded
 *     in {@link HELD_BY_SHIMS}. On the reduced graph without the exception
 *     edges, no module cycle has a finished owner as its lowest member.
 *  4. Each exception is still an import and still a proposal, carries a
 *     date and an end condition from the closed list, and has its kind: a
 *     forwarding edge of a validated relocation shim whose target is a
 *     later module, or an import from a file of the storage row to a file
 *     of `core/machine`. Every import from the storage row to
 *     `core/machine` is an exception. A storage exception carries the mark
 *     `unlisted` exactly when the cut list does not hold it, so the cut
 *     list gate, which rejects an entry its base does not hold, rejects an
 *     added listed exception; the marked ones and the shim exceptions are
 *     only ever removed, a rule of review visible in the diff of this file.
 *  5. {@link HELD_BY_SHIMS} and {@link UNLISTED} are exact: a recorded pair
 *     that is no longer such a proposal fails until it is removed, and an
 *     unrecorded proposal of either kind fails.
 *  6. In the final form, the proposals are exactly the named exceptions
 *     and the proposals held by shim exceptions, {@link UNLISTED} is
 *     empty, the graph without the exception edges holds no module cycle
 *     and no file cycle in any edge set, and every unit cycle of that
 *     graph lies inside one planned module.
 *
 * Proposals are keyed as the cut list keys them, by level and both files,
 * so a pair recorded at one level does not cover a new proposal at the
 * other. The same function runs over synthetic trees below.
 *
 * A change that removes an edge named in {@link EXCEPTIONS},
 * {@link HELD_BY_SHIMS} or {@link UNLISTED}, or makes a named pair stop
 * being such a proposal, deletes those lines and nothing else here, in the
 * same change. The one addition is the change that removes a shim while
 * closing edges of owners not yet complete keep a pair it held a proposal:
 * it moves that pair from {@link HELD_BY_SHIMS} to {@link UNLISTED} when the
 * cut list does not hold it. Each part of the change adds the owners it
 * completes to {@link FINISHED}.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  readCatalogue,
  type Catalogue,
  type CatalogueModule,
  type Layer,
} from "../../../scripts/boundaries/catalogue.ts";
import { CUTS_PATH, cutIdentity, parseCutLine } from "../../../scripts/boundaries/cuts.ts";
import {
  EDGE_SET_NAMES,
  EDGE_SETS,
  fileCycles,
  unitCycles,
} from "../../../scripts/boundaries/cycles.ts";
import type { Finding } from "../../../scripts/boundaries/gate.ts";
import { buildGraph } from "../../../scripts/boundaries/graph.ts";
import {
  moduleCycles,
  plannedModules,
  proposals,
  type CutLevel,
  type Proposal,
} from "../../../scripts/boundaries/planned.ts";
import { validateShims } from "../../../scripts/boundaries/shims.ts";
import { SourceFactsCollector } from "../../../scripts/boundaries/source-facts.ts";
import type { EdgeKind, ImportEdge, ModuleGraph } from "../../../scripts/boundaries/types.ts";
import { listUnits } from "../../../scripts/boundaries/units.ts";

const ROOT = resolve(import.meta.dir, "..", "..", "..");

/** The row the catalogue marks with the layer `storage`, whatever its working name. */
const STORAGE_ROW: unique symbol = Symbol("the storage row");
type Row = string | typeof STORAGE_ROW;

/** The host module the storage exceptions lead to. */
const MACHINE = "core/runtime";

/** The closed list of end conditions (design Decision 3). */
const END_CONDITIONS = [
  "bridge-moved",
  "lock-injected",
  "acl-injected",
  "engine-adopted",
  "remainder-owner",
  "shim-removed",
] as const;
type EndCondition = (typeof END_CONDITIONS)[number];

/** The end conditions a storage exception may name; a shim exception names `shim-removed`. */
const STORAGE_END_CONDITIONS: ReadonlySet<string> = new Set<EndCondition>([
  "bridge-moved",
  "lock-injected",
  "acl-injected",
  "engine-adopted",
  "remainder-owner",
]);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** One named, dated exception. */
interface ExceptionRecord {
  readonly from: string;
  readonly to: string;
  readonly kind: "shim" | "storage";
  /** The day the exception was recorded. */
  readonly recorded: string;
  readonly ends: EndCondition;
  /** A storage exception the cut list does not hold. */
  readonly unlisted?: true;
}

/** A proposal as the cut list identifies it: level, importing file and target. */
interface PairRecord {
  readonly level: CutLevel;
  readonly from: string;
  readonly to: string;
}

function pair(level: CutLevel, from: string, to: string): PairRecord {
  return { level, from, to };
}

interface CycleRecords {
  readonly order: ReadonlyArray<Row>;
  readonly finished: ReadonlyArray<Row>;
  /** The host row the storage exceptions of the tree lead to. */
  readonly machine: string;
  readonly exceptions: ReadonlyArray<ExceptionRecord>;
  readonly heldByShims: ReadonlyArray<PairRecord>;
  readonly unlisted: ReadonlyArray<PairRecord>;
}

/** What the assertion reads of a tree. */
interface CycleTree {
  readonly graph: ModuleGraph;
  readonly catalogue: Catalogue;
  /** Validated relocation shims, each with the file it forwards to. */
  readonly shims: ReadonlyMap<string, string>;
  /** The identities of the cut list's entries. */
  readonly listed: ReadonlySet<string>;
}

// ---------------------------------------------------------------------------
// Records of the real tree.
// ---------------------------------------------------------------------------

/** The catalogue rows in their planned order, when this assertion was first written. */
const ORDER: ReadonlyArray<Row> = [
  "core/fs",
  "core/text",
  "core/integrity",
  "core/paths",
  "core/graph",
  "core/egress",
  STORAGE_ROW,
  "core/brain/policy",
  "core/brain/secrets",
  "core/audit",
  "core/decision-model",
  "core/claims",
  "core/rules",
  "core/brain/notes",
  "core/sources",
  "core/brain/portability",
  "core/brain/link-graph",
  "core/search",
  "core/snapshots",
  "core/store-migration",
  "core/dream",
  "core/topics",
  "core/commitments",
  "core/board",
  "core/pulse",
  "core/view",
  "core/surface",
  "core/upkeep",
  "core/repairs",
  "core/brain/temporal",
  "core/delivery",
  "core/brain/doctor",
  "core/runtime",
  "core/brain/sessions",
  "core/maintenance",
  "core/project-history",
  "core/install",
  "core/pages",
  "core/serving",
  "cli",
  "mcp",
  "openclaw",
];

/** The owners whose cuts are complete. */
const FINISHED: ReadonlyArray<Row> = [
  "core/fs",
  "core/text",
  "core/integrity",
  "core/paths",
  "core/egress",
  STORAGE_ROW,
  "core/brain/policy",
  "core/runtime",
  "cli",
  "core/brain/secrets",
  "core/audit",
  "core/decision-model",
  "core/brain/link-graph",
  "core/claims",
  "core/rules",
  "core/brain/notes",
  "core/sources",
  "core/brain/portability",
  "core/search",
  "core/topics",
  "core/commitments",
  "core/board",
  "core/pulse",
  "core/surface",
  "core/upkeep",
  "core/repairs",
  "core/brain/temporal",
  "core/delivery",
  "core/store-migration",
  "core/dream",
];

const RECORDED = "2026-12-14";

/** A storage exception, recorded on the base of the first part. */
function storage(
  from: string,
  to: string,
  ends: EndCondition,
  unlisted?: "unlisted",
): ExceptionRecord {
  return {
    from,
    to,
    kind: "storage",
    recorded: RECORDED,
    ends,
    ...(unlisted === undefined ? {} : { unlisted: true as const }),
  };
}

const CONFIG = "src/core/config.ts";
const PLATFORM_DIRS = "src/core/runtime/platform-dirs.ts";
const PROCESS_ALIVE = "src/core/runtime/process-alive.ts";
const PROCESS_IDENTITY = "src/core/runtime/process-identity.ts";

/**
 * The named exceptions. The storage reads of the configuration and the
 * platform directories end with the store door: `engine-adopted` for a
 * file of the store unit the door keeps as storage compatibility,
 * `remainder-owner` for every other file of the old storage feeds, each
 * at the row its importing file holds in the store door's inventory.
 */
const EXCEPTIONS: ReadonlyArray<ExceptionRecord> = [
  storage("src/core/brain/idempotency-ledger.ts", PLATFORM_DIRS, "remainder-owner"),
  storage("src/core/brain/ledger-shards.ts", CONFIG, "remainder-owner"),
  storage("src/core/brain/log.ts", CONFIG, "remainder-owner"),
  storage("src/core/migration-gate.ts", PLATFORM_DIRS, "remainder-owner"),
  storage("src/core/migration-gate.ts", PROCESS_ALIVE, "lock-injected"),
  storage("src/core/migration-gate.ts", PROCESS_IDENTITY, "lock-injected", "unlisted"),
  storage("src/core/reliability/audit.ts", CONFIG, "remainder-owner"),
  storage(
    "src/core/reliability/command-bridge.ts",
    "src/core/runtime/connection-context.ts",
    "bridge-moved",
  ),
  storage("src/core/state/layout.ts", PLATFORM_DIRS, "remainder-owner", "unlisted"),
  storage("src/core/state/state-moves.ts", "src/core/runtime/owner-acl.ts", "acl-injected"),
  storage("src/core/store/content-write-gates.ts", PLATFORM_DIRS, "engine-adopted"),
  storage("src/core/store/device-roster.ts", CONFIG, "engine-adopted"),
  storage("src/core/store/device-state-scan.ts", CONFIG, "engine-adopted"),
  storage("src/core/store/dual-write.ts", CONFIG, "engine-adopted"),
  storage("src/core/store/fresh-switch.ts", CONFIG, "engine-adopted"),
  storage("src/core/store/held-ledger.ts", PLATFORM_DIRS, "engine-adopted"),
  storage("src/core/store/lane-fold-cache.ts", PLATFORM_DIRS, "engine-adopted"),
  storage("src/core/store/lane-pages.ts", PLATFORM_DIRS, "engine-adopted"),
  storage("src/core/store/migration-availability.ts", CONFIG, "engine-adopted"),
  storage("src/core/store/process-lock.ts", PROCESS_ALIVE, "lock-injected"),
  storage("src/core/store/process-lock.ts", PROCESS_IDENTITY, "lock-injected"),
  storage("src/core/store/reference-privacy.ts", PLATFORM_DIRS, "engine-adopted"),
  storage("src/core/store/seen-shards.ts", PLATFORM_DIRS, "engine-adopted"),
  storage("src/core/store/shard-list.ts", CONFIG, "engine-adopted"),
  storage("src/core/store/store-identity.ts", PLATFORM_DIRS, "engine-adopted"),
  storage("src/core/store/store-location.ts", CONFIG, "engine-adopted"),
  storage("src/core/store/store-only.ts", CONFIG, "engine-adopted"),
  storage("src/core/store/store-only.ts", PLATFORM_DIRS, "engine-adopted"),
  storage("src/core/store/store-open.ts", CONFIG, "engine-adopted"),
  storage("src/core/store/store-open.ts", PLATFORM_DIRS, "engine-adopted"),
  storage("src/core/store/store-paths.ts", CONFIG, "engine-adopted"),
  storage("src/core/store/store-paths.ts", PLATFORM_DIRS, "engine-adopted"),
  storage("src/core/store/store-relocation.ts", CONFIG, "engine-adopted"),
  storage("src/core/store/store-relocation.ts", PLATFORM_DIRS, "engine-adopted"),
  storage("src/core/store/store-status.ts", CONFIG, "engine-adopted"),
  storage("src/core/store/store-write.ts", CONFIG, "engine-adopted"),
  storage("src/core/store/store-write.ts", PLATFORM_DIRS, "engine-adopted"),
  storage("src/core/store/vault-of-store.ts", PLATFORM_DIRS, "engine-adopted"),
  storage("src/core/vault-adapter/vault-binding.ts", CONFIG, "remainder-owner"),
  storage("src/core/vault-adapter/vault-binding.ts", PLATFORM_DIRS, "remainder-owner"),
];

/** The proposals of the reduced graph that shim exceptions alone keep alive; none remain. */
const HELD_BY_SHIMS: ReadonlyArray<PairRecord> = [];

/** The proposals the cut list does not hold that are neither exceptions nor held by shims. */
const UNLISTED: ReadonlyArray<PairRecord> = [];

const RECORDS: CycleRecords = {
  order: ORDER,
  finished: FINISHED,
  machine: MACHINE,
  exceptions: EXCEPTIONS,
  heldByShims: HELD_BY_SHIMS,
  unlisted: UNLISTED,
};

// ---------------------------------------------------------------------------
// The assertion.
// ---------------------------------------------------------------------------

function edgeKey(from: string, to: string): string {
  return `${from}\u0000${to}`;
}

function describePair(record: PairRecord): string {
  return `${record.level} ${record.from} -> ${record.to}`;
}

/** The same graph with only the edges `keep` accepts. */
function withEdges(graph: ModuleGraph, keep: (edge: ImportEdge) => boolean): ModuleGraph {
  return { ...graph, edges: graph.edges.filter(keep) };
}

/** The proposals of a graph, each marked closing or not. */
function classified(
  graph: ModuleGraph,
  moduleOf: ReadonlyMap<string, string>,
  order: ReadonlyMap<string, number>,
): Array<Proposal & { readonly closing: boolean }> {
  const down = new Map<string, Set<string>>();
  for (const edge of graph.edges) {
    if (!EDGE_SETS.all(edge)) continue;
    const from = moduleOf.get(edge.from);
    const to = moduleOf.get(edge.to);
    if (from === undefined || to === undefined || order.get(from)! <= order.get(to)!) continue;
    down.set(from, (down.get(from) ?? new Set()).add(to));
  }
  const reaches = (start: string, goal: string): boolean => {
    const seen = new Set([start]);
    const stack = [start];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node === goal) return true;
      for (const next of down.get(node) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    return false;
  };
  return proposals(graph, moduleOf, order).map((proposal) => ({
    ...proposal,
    closing:
      proposal.level === "file" ||
      reaches(moduleOf.get(proposal.to)!, moduleOf.get(proposal.from)!),
  }));
}

function identities(list: ReadonlyArray<Proposal>): Set<string> {
  return new Set(list.map((proposal) => cutIdentity(proposal)));
}

interface ProposalView {
  readonly full: ReadonlyArray<Proposal & { readonly closing: boolean }>;
  readonly reducedProposals: ReadonlyArray<Proposal>;
  readonly afterExceptions: ReadonlySet<string>;
  readonly heldByShims: ReadonlyArray<Proposal>;
  readonly withoutExceptions: ModuleGraph;
}

/** The proposals of a tree on its full, reduced and exception-free graphs. */
function proposalView(
  tree: CycleTree,
  moduleOf: ReadonlyMap<string, string>,
  order: ReadonlyMap<string, number>,
  records: CycleRecords,
): ProposalView {
  const exceptionKeys = new Set(records.exceptions.map((entry) => edgeKey(entry.from, entry.to)));
  const isException = (edge: { readonly from: string; readonly to: string }): boolean =>
    exceptionKeys.has(edgeKey(edge.from, edge.to));
  const full = classified(tree.graph, moduleOf, order);
  const cut = new Set(
    full
      .filter((proposal) => proposal.closing && !isException(proposal))
      .map((proposal) => edgeKey(proposal.from, proposal.to)),
  );
  const reduced = withEdges(tree.graph, (edge) => !cut.has(edgeKey(edge.from, edge.to)));
  const reducedProposals = proposals(reduced, moduleOf, order).filter(
    (proposal) => !isException(proposal),
  );
  const withoutExceptions = withEdges(reduced, (edge) => !isException(edge));
  const afterExceptions = identities(proposals(withoutExceptions, moduleOf, order));
  const shimKeys = new Set(
    records.exceptions
      .filter((entry) => entry.kind === "shim")
      .map((entry) => edgeKey(entry.from, entry.to)),
  );
  const withoutShims = withEdges(reduced, (edge) => !shimKeys.has(edgeKey(edge.from, edge.to)));
  const afterShims = identities(proposals(withoutShims, moduleOf, order));
  return {
    full,
    reducedProposals,
    afterExceptions,
    heldByShims: reducedProposals.filter((proposal) => !afterShims.has(cutIdentity(proposal))),
    withoutExceptions,
  };
}

/** Every failure of the assertion on a tree, as one line each; empty when it holds. */
function cycleFindings(tree: CycleTree, records: CycleRecords): string[] {
  const out: string[] = [];
  const rows: ReadonlyArray<CatalogueModule> = tree.catalogue.modules;
  const storageRows = rows.filter((row) => row.layer === "storage");
  if (storageRows.length !== 1) {
    return [`catalogue: ${storageRows.length} rows have the layer storage, not one`];
  }
  const storageName = storageRows[0]!.name;
  const nameOf = (row: Row): string => (row === STORAGE_ROW ? storageName : row);
  const label = (row: Row): string =>
    row === STORAGE_ROW ? `the storage row (${storageName})` : row;

  // 1. The planned order.
  let previous: Row | null = null;
  let previousIndex = -1;
  for (const row of records.order) {
    const index = rows.findIndex((candidate) => candidate.name === nameOf(row));
    if (index === -1) {
      out.push(`order: the row ${label(row)} is missing from the catalogue`);
    } else if (index < previousIndex) {
      out.push(`order: the row ${label(row)} now stands before ${label(previous!)}`);
    } else {
      previous = row;
      previousIndex = index;
    }
  }
  for (const row of records.finished) {
    if (!rows.some((candidate) => candidate.name === nameOf(row))) {
      out.push(`finished: the row ${label(row)} is missing from the catalogue`);
    }
  }

  const { moduleOf, order } = plannedModules(tree.graph, tree.catalogue);
  const finished = new Set(records.finished.map(nameOf));
  const isFinished = (path: string): boolean => finished.has(moduleOf.get(path) ?? "");
  const exceptionKeys = new Set(records.exceptions.map((entry) => edgeKey(entry.from, entry.to)));
  const isException = (edge: { readonly from: string; readonly to: string }): boolean =>
    exceptionKeys.has(edgeKey(edge.from, edge.to));
  const { full, reducedProposals, afterExceptions, heldByShims, withoutExceptions } = proposalView(
    tree,
    moduleOf,
    order,
    records,
  );

  // 2. No closing edge of a finished owner.
  for (const proposal of full) {
    if (proposal.closing && isFinished(proposal.from) && !isException(proposal)) {
      out.push(
        `closing: ${describePair(proposal)} imports against the order from the finished owner ` +
          `${moduleOf.get(proposal.from)}`,
      );
    }
  }

  // 3. Held proposals and residual cycles on the reduced graph.
  const recordedHeld = new Set(
    records.heldByShims.map((entry) => cutIdentity({ ...entry, set: "all" })),
  );
  for (const proposal of reducedProposals) {
    if (afterExceptions.has(cutIdentity(proposal)) || !isFinished(proposal.from)) continue;
    if (!recordedHeld.has(cutIdentity(proposal))) {
      out.push(
        `held: ${describePair(proposal)} of the finished owner ${moduleOf.get(proposal.from)} ` +
          "stays a proposal only through exception edges",
      );
    }
  }
  for (const cycle of moduleCycles(withoutExceptions, moduleOf, "all")) {
    const lowest = cycle.reduce((a, b) => (order.get(a)! <= order.get(b)! ? a : b));
    if (finished.has(lowest)) {
      out.push(
        `residual: the module cycle ${cycle.join(", ")} has the finished owner ${lowest} ` +
          "as its lowest member",
      );
    }
  }

  // 4. The exceptions.
  const imports = new Set(
    tree.graph.edges.filter(EDGE_SETS.all).map((edge) => edgeKey(edge.from, edge.to)),
  );
  const proposalKeys = new Set(full.map((proposal) => edgeKey(proposal.from, proposal.to)));
  const seen = new Set<string>();
  for (const entry of records.exceptions) {
    const key = edgeKey(entry.from, entry.to);
    const where = `${entry.from} -> ${entry.to}`;
    if (seen.has(key)) out.push(`exception: ${where} is named twice`);
    seen.add(key);
    if (!imports.has(key)) {
      out.push(`exception: ${where} is no longer an import; remove it`);
      continue;
    }
    if (!proposalKeys.has(key)) out.push(`exception: ${where} is no longer a proposal; remove it`);
    if (!DATE_RE.test(entry.recorded)) {
      out.push(`exception: ${where} has no recording date`);
    }
    if (!(END_CONDITIONS as ReadonlyArray<string>).includes(entry.ends)) {
      out.push(`exception: ${where} names the end condition ${entry.ends}, not on the closed list`);
    }
    if (entry.kind === "shim") {
      if (tree.shims.get(entry.from) !== entry.to) {
        out.push(`exception: ${where} is no forwarding edge of a validated relocation shim`);
      } else if (
        !(order.get(moduleOf.get(entry.to) ?? "")! > order.get(moduleOf.get(entry.from) ?? "")!)
      ) {
        out.push(`exception: the shim ${entry.from} forwards to no later module`);
      }
      if (entry.ends !== "shim-removed") {
        out.push(`exception: the shim exception ${where} ends with ${entry.ends}`);
      }
      if (entry.unlisted !== undefined) {
        out.push(`exception: the shim exception ${where} carries the mark unlisted`);
      }
      continue;
    }
    if (moduleOf.get(entry.from) !== storageName || moduleOf.get(entry.to) !== records.machine) {
      out.push(`exception: ${where} does not lead from the storage row to ${records.machine}`);
    }
    if (!STORAGE_END_CONDITIONS.has(entry.ends)) {
      out.push(`exception: the storage exception ${where} ends with ${entry.ends}`);
    }
    const listed = tree.listed.has(cutIdentity({ level: "module", set: "all", ...entry }));
    if (entry.unlisted === undefined && !listed) {
      out.push(`exception: ${where} is no entry of the cut list and carries no mark unlisted`);
    } else if (entry.unlisted !== undefined && listed) {
      out.push(`exception: ${where} carries the mark unlisted, but the cut list holds it`);
    }
  }
  for (const edge of tree.graph.edges) {
    if (!EDGE_SETS.all(edge) || isException(edge)) continue;
    if (moduleOf.get(edge.from) === storageName && moduleOf.get(edge.to) === records.machine) {
      out.push(
        `exception: the storage file ${edge.from} imports ${edge.to} of ${records.machine}, ` +
          "and no exception names it",
      );
    }
  }

  // 5. The held and unlisted records are exact.
  const actualHeld = identities(heldByShims);
  for (const entry of records.heldByShims) {
    if (!actualHeld.has(cutIdentity({ ...entry, set: "all" }))) {
      out.push(`held: ${describePair(entry)} is no longer held by a shim exception; remove it`);
    }
  }
  for (const proposal of heldByShims) {
    if (!recordedHeld.has(cutIdentity(proposal))) {
      out.push(`held: ${describePair(proposal)} is held by a shim exception and not recorded`);
    }
  }
  const actualUnlisted = full.filter(
    (proposal) =>
      !tree.listed.has(cutIdentity(proposal)) &&
      !isException(proposal) &&
      !actualHeld.has(cutIdentity(proposal)),
  );
  const unlistedNow = identities(actualUnlisted);
  const recordedUnlisted = new Set(
    records.unlisted.map((entry) => cutIdentity({ ...entry, set: "all" })),
  );
  for (const entry of records.unlisted) {
    if (!unlistedNow.has(cutIdentity({ ...entry, set: "all" }))) {
      out.push(`unlisted: ${describePair(entry)} is no longer an unlisted proposal; remove it`);
    }
  }
  for (const proposal of actualUnlisted) {
    if (!recordedUnlisted.has(cutIdentity(proposal))) {
      out.push(`unlisted: ${describePair(proposal)} is a new proposal the cut list does not hold`);
    }
  }
  return out;
}

/** The planned module that owns a unit, or null when no catalogue row claims it. */
function unitModule(catalogue: Catalogue, unit: string): string | null {
  return (
    catalogue.modules.find((row) => row.name === unit || row.units.includes(unit))?.name ?? null
  );
}

/**
 * Every failure of the final form of the assertion on a tree, as one line
 * each; empty when it holds (design Decision 4, last part of group 6).
 */
function finalFormFindings(tree: CycleTree, records: CycleRecords): string[] {
  const out: string[] = [];
  const { moduleOf, order } = plannedModules(tree.graph, tree.catalogue);
  const { full, heldByShims } = proposalView(tree, moduleOf, order, records);
  const exceptionKeys = new Set(records.exceptions.map((entry) => edgeKey(entry.from, entry.to)));
  const held = identities(heldByShims);
  for (const proposal of full) {
    if (exceptionKeys.has(edgeKey(proposal.from, proposal.to))) continue;
    if (held.has(cutIdentity(proposal))) continue;
    out.push(`final: ${describePair(proposal)} is a proposal beyond the named exceptions`);
  }
  if (records.unlisted.length > 0) out.push("final: UNLISTED is not empty");
  const withoutExceptions = withEdges(
    tree.graph,
    (edge) => !exceptionKeys.has(edgeKey(edge.from, edge.to)),
  );
  for (const set of EDGE_SET_NAMES) {
    for (const cycle of moduleCycles(withoutExceptions, moduleOf, set)) {
      out.push(
        `final: the module cycle ${cycle.join(", ")} remains without the exception edges ` +
          `in the ${set} edge set`,
      );
    }
    for (const cycle of fileCycles(withoutExceptions, set)) {
      out.push(
        `final: the file cycle ${cycle.join(", ")} remains without the exception edges ` +
          `in the ${set} edge set`,
      );
    }
  }
  for (const cycle of unitCycles(withoutExceptions, "all")) {
    const modules = new Set(cycle.map((unit) => unitModule(tree.catalogue, unit)));
    if (modules.size !== 1 || modules.has(null)) {
      out.push(`final: the unit cycle ${cycle.join(", ")} does not lie inside one planned module`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// The real tree.
// ---------------------------------------------------------------------------

function realTree(): CycleTree {
  const collector = new SourceFactsCollector();
  const graph = buildGraph(ROOT, {
    visit: (path, source, text) => collector.visit(path, source, text),
  });
  if (graph.errors.length > 0) {
    throw new Error(`the graph cannot be read faithfully: ${JSON.stringify(graph.errors)}`);
  }
  const read = readCatalogue(ROOT);
  if ("error" in read) throw new Error(`the catalogue cannot be read: ${read.error}`);
  const findings: Finding[] = [];
  const shims = validateShims(ROOT, graph, collector.facts, null, findings);
  if (findings.length > 0) throw new Error(`malformed shims: ${JSON.stringify(findings)}`);
  const listed = new Set<string>();
  for (const line of readFileSync(resolve(ROOT, CUTS_PATH), "utf8").split("\n")) {
    if (line === "") continue;
    const entry = parseCutLine(line);
    if (entry === null) throw new Error(`the cut list holds a malformed line: ${line}`);
    listed.add(cutIdentity(entry));
  }
  return { graph, catalogue: read.catalogue, shims, listed };
}

describe("the module cycles of the real tree", () => {
  test("hold no edge beyond the named exceptions and records in the final form", () => {
    const tree = realTree();
    expect(cycleFindings(tree, RECORDS)).toEqual([]);
    expect(finalFormFindings(tree, RECORDS)).toEqual([]);
  }, 120_000);
});

// ---------------------------------------------------------------------------
// Synthetic trees.
// ---------------------------------------------------------------------------

type SyntheticEdge = readonly [from: string, to: string, kind?: EdgeKind];

interface SyntheticSpec {
  /** Module names with their layer, in catalogue order. */
  readonly rows: ReadonlyArray<readonly [name: string, layer: Layer]>;
  readonly edges: ReadonlyArray<SyntheticEdge>;
  readonly shims?: ReadonlyArray<readonly [shim: string, target: string]>;
  readonly listed?: ReadonlyArray<PairRecord>;
}

/** `core/d/a` becomes `src/core/d/a.ts`, a file of the module `core/d`. */
function file(short: string): string {
  return `src/${short}.ts`;
}

function syntheticTree(spec: SyntheticSpec): CycleTree {
  const paths = new Set<string>();
  const edges: ImportEdge[] = [];
  for (const [from, to, kind] of spec.edges) {
    paths.add(file(from));
    paths.add(file(to));
    edges.push({
      from: file(from),
      to: file(to),
      external: false,
      kinds: [kind ?? "value"],
      forms: [
        kind === "dynamic" ? "dynamic-import" : kind === "type" ? "import-type" : "import-from",
      ],
      exportStar: false,
    });
  }
  const files = [...paths].toSorted().map((path) => ({
    path,
    unit: path.slice("src/".length, path.lastIndexOf("/")),
    imports: [],
    unresolvedDynamic: 0,
    loadingForms: {},
    exportStars: 0,
    uses: [],
    aliased: false,
  }));
  const graph: ModuleGraph = {
    treeFiles: files.map((entry) => entry.path),
    files,
    units: listUnits(files.map((entry) => entry.path)),
    declarations: [],
    edges,
    importers: [],
    importerEdges: [],
    errors: [],
  };
  const catalogue: Catalogue = {
    modules: spec.rows.map(([name, layer]) => ({
      name,
      layer,
      tier: 1,
      units: [name],
      groups: [],
      allow: [],
    })),
  };
  return {
    graph,
    catalogue,
    shims: new Map((spec.shims ?? []).map(([shim, target]) => [file(shim), file(target)])),
    listed: new Set(
      (spec.listed ?? []).map((entry) =>
        cutIdentity({ ...entry, from: file(entry.from), to: file(entry.to), set: "all" }),
      ),
    ),
  };
}

/** The host row of the synthetic catalogues, which shares no name with a real row. */
const SYNTHETIC_MACHINE = "core/machine-fixture";

const ROWS: SyntheticSpec["rows"] = [
  ["core/k", "kernel"],
  ["core/s", "storage"],
  ["core/d", "domain"],
  ["core/e", "domain"],
  ["core/f", "domain"],
  ["core/m", "domain"],
  [SYNTHETIC_MACHINE, "host"],
  ["core/h", "host"],
];
const SYNTHETIC_ORDER: ReadonlyArray<Row> = [
  "core/k",
  STORAGE_ROW,
  "core/d",
  "core/e",
  "core/f",
  "core/m",
  SYNTHETIC_MACHINE,
  "core/h",
];

/**
 * A valid tree. The storage row and the machine form a cycle through one
 * listed storage exception; a relocation shim of the storage row forwards
 * to `core/m`, which imports the storage row; and four modules form a
 * cycle through two listed dropping edges whose lowest member, `core/k`,
 * is not finished. The storage row and `core/d` are finished.
 */
const VALID: SyntheticSpec = {
  rows: ROWS,
  edges: [
    ["core/s/a", `${SYNTHETIC_MACHINE}/b`],
    [`${SYNTHETIC_MACHINE}/a`, "core/s/a"],
    ["core/s/shim", "core/m/a"],
    ["core/m/a", "core/s/a"],
    ["core/k/b", "core/e/b"],
    ["core/d/c", "core/f/a"],
    ["core/e/b", "core/d/c"],
    ["core/f/a", "core/k/b"],
    ["core/k/u", "core/e/u", "dynamic"],
  ],
  shims: [["core/s/shim", "core/m/a"]],
  listed: [
    pair("module", "core/s/a", `${SYNTHETIC_MACHINE}/b`),
    pair("module", "core/k/b", "core/e/b"),
    pair("module", "core/d/c", "core/f/a"),
  ],
};

const VALID_RECORDS: CycleRecords = {
  order: SYNTHETIC_ORDER,
  finished: [STORAGE_ROW, "core/d"],
  machine: SYNTHETIC_MACHINE,
  exceptions: [
    {
      from: file("core/s/a"),
      to: file(`${SYNTHETIC_MACHINE}/b`),
      kind: "storage",
      recorded: RECORDED,
      ends: "remainder-owner",
    },
    {
      from: file("core/s/shim"),
      to: file("core/m/a"),
      kind: "shim",
      recorded: RECORDED,
      ends: "shim-removed",
    },
  ],
  heldByShims: [],
  unlisted: [pair("module", file("core/k/u"), file("core/e/u"))],
};

/** A final-form tree whose only proposal is a listed storage exception. */
const FINAL_SPEC: SyntheticSpec = {
  rows: ROWS,
  edges: [
    ["core/s/a", `${SYNTHETIC_MACHINE}/b`],
    [`${SYNTHETIC_MACHINE}/a`, "core/s/a"],
  ],
  listed: [pair("module", "core/s/a", `${SYNTHETIC_MACHINE}/b`)],
};

const FINAL_RECORDS: CycleRecords = {
  order: SYNTHETIC_ORDER,
  finished: [STORAGE_ROW],
  machine: SYNTHETIC_MACHINE,
  exceptions: [
    {
      from: file("core/s/a"),
      to: file(`${SYNTHETIC_MACHINE}/b`),
      kind: "storage",
      recorded: RECORDED,
      ends: "remainder-owner",
    },
  ],
  heldByShims: [],
  unlisted: [],
};

function withExtra(spec: SyntheticSpec, extra: ReadonlyArray<SyntheticEdge>): SyntheticSpec {
  return { ...spec, edges: [...spec.edges, ...extra] };
}

/** Whether some failure line holds every one of `parts`. */
function failsOn(findings: ReadonlyArray<string>, ...parts: string[]): boolean {
  return findings.some((line) => parts.every((part) => line.includes(part)));
}

describe("the module cycle assertion over synthetic trees", () => {
  test("a valid tree passes", () => {
    expect(cycleFindings(syntheticTree(VALID), VALID_RECORDS)).toEqual([]);
  });

  test("a closing value import of a finished owner fails", () => {
    const findings = cycleFindings(
      syntheticTree(
        withExtra(VALID, [
          ["core/d/b", "core/e/z"],
          ["core/e/z", "core/d/y"],
        ]),
      ),
      VALID_RECORDS,
    );
    expect(failsOn(findings, "closing:", file("core/d/b"), file("core/e/z"))).toBe(true);
  });

  test("a type-only closing import of a finished owner fails", () => {
    const findings = cycleFindings(
      syntheticTree(
        withExtra(VALID, [
          ["core/d/b", "core/e/z", "type"],
          ["core/e/z", "core/d/y"],
        ]),
      ),
      VALID_RECORDS,
    );
    expect(failsOn(findings, "closing:", file("core/d/b"), file("core/e/z"))).toBe(true);
  });

  test("a dropping edge fails once a new import that follows the order makes it closing", () => {
    expect(cycleFindings(syntheticTree(VALID), VALID_RECORDS)).toEqual([]);
    const findings = cycleFindings(
      syntheticTree(withExtra(VALID, [["core/f/b", "core/d/w"]])),
      VALID_RECORDS,
    );
    expect(findings).toEqual([
      `closing: module ${file("core/d/c")} -> ${file("core/f/a")} imports against the order ` +
        "from the finished owner core/d",
    ]);
  });

  test("two dropping edges that close a cycle with a finished lowest member fail", () => {
    const findings = cycleFindings(syntheticTree(VALID), {
      ...VALID_RECORDS,
      finished: [...VALID_RECORDS.finished, "core/k"],
    });
    expect(findings).toEqual([
      "residual: the module cycle core/d, core/e, core/f, core/k has the finished owner core/k " +
        "as its lowest member",
    ]);
  });

  test("two swapped catalogue rows fail, also where no import runs between them", () => {
    const swapped = ROWS.map((row) => row);
    [swapped[6], swapped[7]] = [swapped[7]!, swapped[6]!];
    const findings = cycleFindings(syntheticTree({ ...VALID, rows: swapped }), VALID_RECORDS);
    expect(findings).toContain(`order: the row core/h now stands before ${SYNTHETIC_MACHINE}`);
  });

  test("a missing row fails and an added row may stand anywhere", () => {
    const added = cycleFindings(
      syntheticTree({ ...VALID, rows: [["core/new", "domain"], ...ROWS] }),
      VALID_RECORDS,
    );
    expect(added).toEqual([]);
    const missing = cycleFindings(syntheticTree(VALID), {
      ...VALID_RECORDS,
      order: [...SYNTHETIC_ORDER, "core/gone"],
    });
    expect(missing).toEqual(["order: the row core/gone is missing from the catalogue"]);
  });

  test("the storage row is found by its layer under another name", () => {
    const renamed = ROWS.map(([name, layer]): readonly [string, Layer] =>
      name === "core/s" ? ["core/s2", layer] : [name, layer],
    );
    const spec: SyntheticSpec = {
      rows: renamed,
      edges: VALID.edges.map(([from, to, kind]): SyntheticEdge => [
        from.replace("core/s/", "core/s2/"),
        to.replace("core/s/", "core/s2/"),
        kind,
      ]),
      shims: [["core/s2/shim", "core/m/a"]],
      listed: (VALID.listed ?? []).map((entry) => ({
        ...entry,
        from: entry.from.replace("core/s/", "core/s2/"),
      })),
    };
    const records: CycleRecords = {
      ...VALID_RECORDS,
      exceptions: VALID_RECORDS.exceptions.map((entry) => ({
        ...entry,
        from: entry.from.replace("core/s/", "core/s2/"),
      })),
    };
    expect(cycleFindings(syntheticTree(spec), records)).toEqual([]);
  });

  test("a stale exception fails", () => {
    const findings = cycleFindings(syntheticTree(VALID), {
      ...VALID_RECORDS,
      exceptions: [
        ...VALID_RECORDS.exceptions,
        {
          from: file("core/s/gone"),
          to: file(`${SYNTHETIC_MACHINE}/b`),
          kind: "storage",
          recorded: RECORDED,
          ends: "engine-adopted",
          unlisted: true,
        },
      ],
    });
    expect(findings).toEqual([
      `exception: ${file("core/s/gone")} -> ${file(`${SYNTHETIC_MACHINE}/b`)} is no longer an import; ` +
        "remove it",
    ]);
  });

  test("an end condition outside the closed list fails", () => {
    const findings = cycleFindings(syntheticTree(VALID), {
      ...VALID_RECORDS,
      exceptions: VALID_RECORDS.exceptions.map((entry) =>
        entry.kind === "storage" ? { ...entry, ends: "later" as EndCondition } : entry,
      ),
    });
    expect(
      failsOn(findings, "exception:", file("core/s/a"), "end condition later, not on the closed"),
    ).toBe(true);
  });

  test("a new storage import of the machine module fails", () => {
    const findings = cycleFindings(
      syntheticTree(withExtra(VALID, [["core/s/c", `${SYNTHETIC_MACHINE}/c`]])),
      VALID_RECORDS,
    );
    expect(
      failsOn(
        findings,
        "exception:",
        `storage file ${file("core/s/c")}`,
        file(`${SYNTHETIC_MACHINE}/c`),
      ),
    ).toBe(true);
  });

  test("a storage exception the cut list does not hold fails without the mark", () => {
    const findings = cycleFindings(
      syntheticTree({ ...VALID, listed: (VALID.listed ?? []).slice(1) }),
      VALID_RECORDS,
    );
    expect(findings).toEqual([
      `exception: ${file("core/s/a")} -> ${file(`${SYNTHETIC_MACHINE}/b`)} is no entry of the cut list ` +
        "and carries no mark unlisted",
    ]);
  });

  test("a new import of the machine from the migration module fails as an unknown held proposal", () => {
    const findings = cycleFindings(
      syntheticTree(withExtra(VALID, [["core/m/b", `${SYNTHETIC_MACHINE}/d`]])),
      VALID_RECORDS,
    );
    expect(findings).toEqual([
      `held: module ${file("core/m/b")} -> ${file(`${SYNTHETIC_MACHINE}/d`)} is held by a shim ` +
        "exception and not recorded",
    ]);
  });

  test("a new unlisted proposal fails", () => {
    const findings = cycleFindings(
      syntheticTree(withExtra(VALID, [["core/e/q", "core/f/q"]])),
      VALID_RECORDS,
    );
    expect(findings).toEqual([
      `unlisted: module ${file("core/e/q")} -> ${file("core/f/q")} is a new proposal the cut ` +
        "list does not hold",
    ]);
  });

  test("a recorded unlisted pair that stops being a proposal fails until it is removed", () => {
    const findings = cycleFindings(
      syntheticTree({
        ...VALID,
        edges: VALID.edges.filter(([from]) => from !== "core/k/u"),
      }),
      VALID_RECORDS,
    );
    expect(findings).toEqual([
      `unlisted: module ${file("core/k/u")} -> ${file("core/e/u")} is no longer an unlisted ` +
        "proposal; remove it",
    ]);
  });

  test("a recorded pair that becomes a proposal at its second level fails as a new one", () => {
    const findings = cycleFindings(
      syntheticTree(withExtra(VALID, [["core/e/u", "core/k/u"]])),
      VALID_RECORDS,
    );
    expect(findings).toEqual([
      `unlisted: file ${file("core/k/u")} -> ${file("core/e/u")} is a new proposal the cut ` +
        "list does not hold",
    ]);
  });

  test("a dropping edge of a finished owner that a storage exception alone holds fails", () => {
    const spec: SyntheticSpec = {
      rows: [
        ["core/s", "storage"],
        ["core/d", "domain"],
        ["core/e", "domain"],
        ["core/f", "domain"],
        [SYNTHETIC_MACHINE, "host"],
        ["core/h", "host"],
      ],
      edges: [
        ["core/s/a", `${SYNTHETIC_MACHINE}/a`],
        [`${SYNTHETIC_MACHINE}/a`, "core/s/b"],
        [`${SYNTHETIC_MACHINE}/b`, "core/d/a"],
        ["core/d/x", "core/h/a"],
        ["core/h/a", "core/s/c"],
        ["core/h/c", "core/e/a"],
        ["core/e/a", "core/f/a"],
        ["core/f/b", "core/e/b"],
        ["core/f/c", "core/d/b"],
      ],
      listed: [
        pair("module", "core/s/a", `${SYNTHETIC_MACHINE}/a`),
        pair("module", "core/d/x", "core/h/a"),
        pair("module", "core/e/a", "core/f/a"),
      ],
    };
    const records: CycleRecords = {
      order: [STORAGE_ROW, "core/d", "core/e", "core/f", SYNTHETIC_MACHINE, "core/h"],
      finished: ["core/d"],
      machine: SYNTHETIC_MACHINE,
      exceptions: [
        {
          from: file("core/s/a"),
          to: file(`${SYNTHETIC_MACHINE}/a`),
          kind: "storage",
          recorded: RECORDED,
          ends: "remainder-owner",
        },
      ],
      heldByShims: [],
      unlisted: [],
    };
    const tree = syntheticTree(spec);
    const { moduleOf, order } = plannedModules(tree.graph, tree.catalogue);
    const onFull = classified(tree.graph, moduleOf, order).find(
      (proposal) => proposal.from === file("core/d/x"),
    );
    expect(onFull).toMatchObject({ level: "module", closing: false });
    expect(cycleFindings(tree, records)).toEqual([
      `held: module ${file("core/d/x")} -> ${file("core/h/a")} of the finished owner core/d ` +
        "stays a proposal only through exception edges",
    ]);
    expect(cycleFindings(tree, { ...records, finished: [] })).toEqual([]);
  });
});

describe("the final form of the module cycle assertion over synthetic trees", () => {
  test("a valid final tree passes", () => {
    expect(finalFormFindings(syntheticTree(FINAL_SPEC), FINAL_RECORDS)).toEqual([]);
  });

  test("a listed proposal beyond the named exceptions fails", () => {
    const spec: SyntheticSpec = {
      ...FINAL_SPEC,
      edges: [
        ...FINAL_SPEC.edges,
        ["core/k/b", "core/f/a"],
        ["core/f/a", "core/e/b"],
        ["core/e/b", "core/k/b"],
      ],
      listed: [...(FINAL_SPEC.listed ?? []), pair("module", "core/k/b", "core/f/a")],
    };
    const findings = finalFormFindings(syntheticTree(spec), FINAL_RECORDS);
    expect(
      failsOn(
        findings,
        "final:",
        file("core/k/b"),
        file("core/f/a"),
        "beyond the named exceptions",
      ),
    ).toBe(true);
  });

  test("a non-empty UNLISTED fails", () => {
    const findings = finalFormFindings(syntheticTree(FINAL_SPEC), {
      ...FINAL_RECORDS,
      unlisted: [pair("module", "core/k/u", "core/e/u")],
    });
    expect(findings).toContain("final: UNLISTED is not empty");
  });

  test("a module cycle without the exception edges fails", () => {
    const findings = finalFormFindings(
      syntheticTree(
        withExtra(FINAL_SPEC, [
          ["core/k/b", "core/f/a"],
          ["core/f/a", "core/e/b"],
          ["core/e/b", "core/k/b"],
        ]),
      ),
      FINAL_RECORDS,
    );
    expect(findings).toContain(
      "final: the module cycle core/e, core/f, core/k remains without the exception edges " +
        "in the all edge set",
    );
  });

  test("a file cycle without the exception edges fails", () => {
    const findings = finalFormFindings(
      syntheticTree(
        withExtra(FINAL_SPEC, [
          ["core/d/a", "core/d/b"],
          ["core/d/b", "core/d/a"],
        ]),
      ),
      FINAL_RECORDS,
    );
    expect(findings).toContain(
      `final: the file cycle ${file("core/d/a")}, ${file("core/d/b")} remains without the ` +
        "exception edges in the all edge set",
    );
  });

  test("a type-only file cycle is a cycle of the all edge set", () => {
    const findings = finalFormFindings(
      syntheticTree(
        withExtra(FINAL_SPEC, [
          ["core/d/a", "core/d/b"],
          ["core/d/b", "core/d/a", "type"],
        ]),
      ),
      FINAL_RECORDS,
    );
    expect(findings).toEqual([
      `final: the file cycle ${file("core/d/a")}, ${file("core/d/b")} remains without the ` +
        "exception edges in the all edge set",
    ]);
  });

  test("a unit cycle over two planned modules fails", () => {
    const findings = finalFormFindings(
      syntheticTree(
        withExtra(FINAL_SPEC, [
          ["core/d/a", "core/e/a"],
          ["core/e/a", "core/d/a"],
        ]),
      ),
      FINAL_RECORDS,
    );
    expect(findings).toContain(
      "final: the unit cycle core/d, core/e does not lie inside one planned module",
    );
  });
});
