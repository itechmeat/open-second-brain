/**
 * One selection: from validated change records over a parsed checkout to
 * the primary, shared MCP, macOS and Python populations, with the reason
 * for every population that is not the selected minimum.
 */

import { Bits } from "./bits.ts";
import {
  type ChangeRecord,
  classifyRecord,
  COMMON_PRELOAD_REASON,
  isGenerated,
  type Role,
} from "./classify.ts";
import { MACOS_PACKAGE_TEST, normalizeReasons, type Reason } from "./plan.ts";
import { SHARED_AREA, SHARED_PRELOAD } from "./preload.ts";
import { covers, isTestSide, Reach, SERVER_ENTRIES, type Universe } from "./universe.ts";

/**
 * Operations of the common preload's closure that were audited: they keep
 * test processes isolated and clean up after them, and neither read nor
 * launch repository code. Any other operation the common closure can
 * reach requires the complete suite until it is audited.
 */
export const AUDITED_COMMON_OPERATIONS: ReadonlyArray<{
  readonly file: string;
  readonly owner: string;
  readonly purpose: string;
}> = [];

/** The documentation root whose readers every change of a document reaches. */
const DOCS_ROOT = "docs";
/** The boundary tooling whose consumers read boundary metadata. */
const BOUNDARY_TOOLING = /^scripts\/(?:boundaries\/[^/]+\.ts|module-boundaries\.ts)$/;
/** The top directory of the boundary gate's tracked data, whose readers every metadata change reaches. */
const BOUNDARIES_ROOT = "boundaries";

export interface SelectionInput {
  readonly records: ReadonlyArray<ChangeRecord>;
  readonly tree: ReadonlyMap<string, string>;
  readonly inventory: ReadonlyArray<string>;
  readonly preloads: ReadonlyArray<string>;
  /** The exact baseline data paths the boundary gate declares; empty when it declares none. */
  readonly baselinePaths: ReadonlySet<string>;
  readonly universe: () => Universe;
}

export interface Selection {
  readonly mode: "none" | "affected" | "full";
  readonly reasons: Reason[];
  readonly selected: string[];
  readonly mcpShared: { run: boolean; files: string[] | null; reasons: Reason[] };
  readonly macos: boolean;
  readonly python: { run: boolean; reasons: Reason[] };
}

function fullSelection(inventory: ReadonlyArray<string>, reasons: Reason[]): Selection {
  return {
    mode: "full",
    reasons: normalizeReasons(reasons),
    selected: [...inventory],
    mcpShared: { run: true, files: null, reasons: [] },
    macos: true,
    python: { run: true, reasons: [{ code: "full" }] },
  };
}

/** The decision for one change set. */
export function selectTests(input: SelectionInput): Selection {
  const { records, inventory } = input;
  const roles = records.map((record) => ({
    record,
    role: classifyRecord(record, input.baselinePaths),
  }));
  const fullReasons: Reason[] = [];
  for (const { role } of roles) if (role.kind === "full") fullReasons.push(role.reason);
  if (fullReasons.length > 0) return fullSelection(inventory, fullReasons);
  if (roles.every(({ role }) => role.kind === "document")) {
    return {
      mode: "none",
      reasons: [{ code: "documents-only" }],
      selected: [],
      mcpShared: { run: false, files: [], reasons: [] },
      macos: false,
      python: { run: false, reasons: [{ code: "documents-only" }] },
    };
  }

  const universe = input.universe();
  for (const preload of input.preloads) {
    if (!universe.facts.has(preload))
      return fullSelection(inventory, [{ code: "invalid-preload", path: preload }]);
  }
  const sharedPreload = universe.facts.has(SHARED_PRELOAD) ? [SHARED_PRELOAD] : [];
  const roots = [
    ...inventory,
    ...SERVER_ENTRIES.filter((entry) => universe.facts.has(entry)),
    ...input.preloads,
    ...sharedPreload,
  ];
  const reach = new Reach(universe, input.tree, roots);
  const width = roots.length;
  const tests = inventory.length;
  const commonBits = input.preloads.map((preload) => reach.bit(preload));

  const preloadReasons = checkCommonPreload(reach, commonBits);
  if (preloadReasons.length > 0) return fullSelection(inventory, preloadReasons);

  const primary = new Bits(width);
  const shared = new Bits(width);
  const reasons: Reason[] = [];
  const sharedReasons: Reason[] = [];
  const documents: string[] = [];
  let sourceChanged = false;
  let testChanged = false;
  const pythonReasons: Reason[] = [];
  const sharedBit = sharedPreload.length === 0 ? null : reach.bit(SHARED_PRELOAD);

  for (const { record, role } of roles) {
    const path = record.path;
    if (role.kind === "document") {
      documents.push(path);
      continue;
    }
    if (role.kind === "metadata") {
      const consumers = metadataConsumers(reach, path, universe);
      primary.or(consumers);
      reasons.push({ code: "metadata", path });
      if (
        SERVER_ENTRIES.some((entry) => reach.index.has(entry) && consumers.has(reach.bit(entry)))
      ) {
        pythonReasons.push({ code: "server-reach", path });
      }
      continue;
    }
    const roleReason = participantProblem(record, role, reach, universe, commonBits);
    if (roleReason !== null) return fullSelection(inventory, [roleReason]);
    const own = reach.closure(path);
    if (role.kind === "test") own.set(reach.bit(path));
    const isSource = role.kind === "source";
    if (isSource) sourceChanged = true;
    else testChanged = true;
    const indirect = indirectConsumers(reach, path, isSource);
    const consumers = own.or(indirect);
    primary.or(consumers);
    if (sharedBit !== null && consumers.has(sharedBit)) {
      shared.or(allShared(inventory, width));
      sharedReasons.push({
        code: path === SHARED_PRELOAD ? "shared-preload" : "shared-setup-dependency",
        path,
      });
    }
    if (
      isSource &&
      SERVER_ENTRIES.some((entry) => reach.index.has(entry) && consumers.has(reach.bit(entry)))
    ) {
      pythonReasons.push({ code: "server-reach", path });
    }
  }

  if (documents.length > 0) {
    primary.or(documentConsumers(reach, documents));
    reasons.push({ code: "documents", detail: `${documents.length} document(s) with code` });
  }
  if (sourceChanged) reasons.push({ code: "source" });
  if (testChanged) reasons.push({ code: "tests" });

  const selected = inventory.filter((_, i) => primary.has(i));
  if (selected.length === 0) return fullSelection(inventory, [{ code: "empty-selection" }]);
  if (selected.length === tests) return fullSelection(inventory, [{ code: "whole-inventory" }]);

  for (let i = 0; i < tests; i += 1)
    if (primary.has(i) && inventory[i]!.startsWith(SHARED_AREA)) shared.set(i);
  const sharedFiles = inventory.filter(
    (_, i) => shared.has(i) && inventory[i]!.startsWith(SHARED_AREA),
  );
  const onlyTests = roles.every(
    ({ record, role }) =>
      role.kind === "document" ||
      ((role.kind === "test" || role.kind === "helper") &&
        record.path.endsWith(".ts") &&
        !record.path.startsWith("tests/python/")),
  );
  const python = onlyTests
    ? { run: false, reasons: [{ code: "test-sources-only" }] }
    : {
        run: pythonReasons.length > 0,
        reasons: pythonReasons.length > 0 ? pythonReasons : [{ code: "no-server-reach" }],
      };
  return {
    mode: "affected",
    reasons: normalizeReasons(reasons),
    selected,
    mcpShared: {
      run: sharedFiles.length > 0,
      files: sharedFiles,
      reasons: normalizeReasons(sharedReasons),
    },
    macos: selected.includes(MACOS_PACKAGE_TEST),
    python: { run: python.run, reasons: normalizeReasons(python.reasons) },
  };
}

function allShared(inventory: ReadonlyArray<string>, width: number): Bits {
  const bits = new Bits(width);
  for (const [i, path] of inventory.entries()) if (path.startsWith(SHARED_AREA)) bits.set(i);
  return bits;
}

/** Why the common preload closure cannot be established, if it cannot. */
function checkCommonPreload(reach: Reach, commonBits: ReadonlyArray<number>): Reason[] {
  const reasons: Reason[] = [];
  const engine = reach.engine;
  const audited = new Set(AUDITED_COMMON_OPERATIONS.map((op) => `${op.file}\u0000${op.owner}`));
  const fromCommon = (file: string, owner: string): boolean =>
    commonBits.some((bit) => engine.reachOf(file, owner)?.has(bit) === true);
  for (const [file, detail] of engine.openFiles) {
    if (commonBits.some((bit) => engine.closureOf(file)?.has(bit) === true))
      reasons.push({ code: "common-unresolved-load", path: file, detail });
  }
  for (const site of engine.openSites) {
    if (fromCommon(site.file, site.owner))
      reasons.push({ code: "common-unresolved-load", path: site.file, detail: site.detail });
  }
  for (const site of engine.broadSites) {
    if (fromCommon(site.file, site.owner) && !audited.has(`${site.file}\u0000${site.owner}`)) {
      reasons.push({
        code: "common-operation",
        path: site.file,
        detail: `${site.owner}: ${site.detail}`,
      });
    }
  }
  for (const site of engine.observations) {
    if (fromCommon(site.file, site.owner) && !audited.has(`${site.file}\u0000${site.owner}`)) {
      reasons.push({
        code: "common-operation",
        path: site.file,
        detail: `${site.owner} reads ${site.prefix === "" ? "the repository" : site.prefix}`,
      });
    }
  }
  for (const edge of engine.entryEdges) {
    if (fromCommon(edge.file, edge.owner))
      reasons.push({
        code: "common-operation",
        path: edge.file,
        detail: `${edge.owner} launches ${edge.entry}`,
      });
  }
  return reasons;
}

/** Why a changed participant's role cannot be established, or `null`. */
function participantProblem(
  record: ChangeRecord,
  role: Role,
  reach: Reach,
  universe: Universe,
  commonBits: ReadonlyArray<number>,
): Reason | null {
  const path = record.path;
  const text = universe.texts.get(path);
  if (text === undefined) return { code: "unknown", path, detail: "not parsed" };
  if (isGenerated(text)) return { code: "generated", path };
  const closure = reach.engine.closureOf(path);
  if (commonBits.some((bit) => closure?.has(bit) === true))
    return { code: COMMON_PRELOAD_REASON, path };
  if (reach.engine.entryEdges.some((edge) => edge.entry === path)) {
    if (!path.startsWith("src/")) return { code: "child-entry", path };
  }
  if (role.kind === "helper") {
    if (path === SHARED_PRELOAD) return null;
    if (/\bimport\.meta\.main\b/.test(text)) return { code: "child-entry", path };
    const imported = [...reach.engine.targets.values()].some((targets) =>
      [...targets.values()].some((t) => t.kind === "file" && t.path === path),
    );
    if (!imported) return { code: "ambiguous-helper", path };
  }
  return null;
}

/** The roots a change of `path` reaches through loads, launches and reads. */
function indirectConsumers(reach: Reach, path: string, isSource: boolean): Bits {
  const out = reach.engine.empty().or(reach.loaderOpen);
  if (isSource) {
    out.or(reach.processBroad);
    out.or(reach.observers(path));
  } else {
    out.or(reach.processBroadTests);
    // A read of an unknown repository root covers the test tree when it is
    // test-side code; product code, published without the test tree, covers
    // it only where its reach can name the tree or the runner.
    out.or(reach.observers(path, (site) => site.prefix !== "" || isTestSide(site.file)));
    out.or(
      reach
        .observers(path, (site) => site.prefix === "" && !isTestSide(site.file))
        .and(reach.testIngredients),
    );
  }
  return out;
}

/**
 * Readers of changed documents: open loaders, the readers of `docs/` and
 * of any repository Markdown file, and the readers of each changed root.
 */
function documentConsumers(reach: Reach, documents: ReadonlyArray<string>): Bits {
  const out = reach.engine
    .empty()
    .or(reach.loaderOpen)
    .or(reach.rootObservers(DOCS_ROOT))
    .or(reach.segmentReaders(DOCS_ROOT))
    .or(reach.markdownObservers());
  const roots = new Set<string>();
  for (const doc of documents) {
    out.or(reach.observers(doc));
    const top = doc.includes("/") ? doc.slice(0, doc.indexOf("/")) : "";
    roots.add(top);
  }
  for (const root of roots) {
    out.or(
      root === ""
        ? reach.observers("README.md", (site) => site.prefix === "")
        : reach.rootObservers(root),
    );
    if (root !== "") out.or(reach.segmentReaders(root));
  }
  return out;
}

/** Consumers of a boundary metadata change. */
function metadataConsumers(reach: Reach, path: string, universe: Universe): Bits {
  const out = reach.engine
    .empty()
    .or(reach.loaderOpen)
    .or(reach.metadataReaders)
    .or(reach.closure(path))
    .or(reach.observers(path));
  for (const file of universe.facts.keys())
    if (BOUNDARY_TOOLING.test(file)) out.or(reach.closure(file));
  out
    .or(reach.rootObservers("src"))
    .or(reach.rootObservers(DOCS_ROOT))
    .or(reach.rootObservers(BOUNDARIES_ROOT))
    .or(reach.segmentReaders(BOUNDARIES_ROOT));
  return out;
}

/** Whether every record is an eligible document, the check made before any graph is built. */
export function documentsOnly(records: ReadonlyArray<ChangeRecord>): boolean {
  return (
    records.length > 0 &&
    records.every((record) => classifyRecord(record, new Set()).kind === "document")
  );
}

export { covers };
