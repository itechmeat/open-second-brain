/**
 * The direction of imports between the entry units and the code below them
 * (OpenSpec change `decouple-store-and-diagnostics`, Decisions 1 and 4).
 *
 * Rule Y2 of `docs/module-conventions.md` says that no file under
 * `src/core` imports an entry unit and that no entry unit imports another.
 * The boundary gate holds that rule against a baseline of tolerated
 * records, so a smaller total alone proves nothing: a removed record and an
 * added pair of the same rule can cancel out. This file states the rule by
 * pair, independently of the baseline, over the graph the gate itself
 * builds (`scripts/boundaries/graph.ts`), and fails with the importer, the
 * target, the import kinds and the import forms of every pair it rejects.
 *
 * The only entry-to-entry pairs the change may leave are the literal
 * dynamic imports of {@link DECISION_ONE_PAIRS} from `src/cli/dispatch.ts`,
 * each while its removal condition does not hold. A listed pair is
 * accepted only as a dynamic import and only from that importer; a static
 * or type import of the same target beside it is rejected, and so is a
 * listed pair that no import uses any more.
 *
 * On the real tree the rule holds in full for every direction except the
 * command line's imports of MCP: those pairs are removed by the serving
 * cut of tasks 2.3 and 2.4 of the change, and until it lands each of them
 * must still be one the baseline recorded before the change. A pair
 * without that record is a new one and fails here.
 *
 * The diagnostics part (OpenSpec change `decouple-storage-and-diagnostics`,
 * Part 1, Decisions 3 and 4) adds the rule of the planned doctor owner:
 * no core file of another owner imports the doctor, in any import form,
 * and an entry file imports it only through a named composition binding
 * whose imported names, read from its import declarations, are the
 * permitted ones. Ownership is the catalogue's, with the doctor's own
 * files frozen as the design names them, so a reassignment cannot hide a
 * pair, and an import of a relocation shim is judged by the owner of the
 * file the shim forwards to. The pairs to the repair driver are reported
 * raw, and only the bindings of its two public operations may remain.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, posix, resolve } from "node:path";
import ts from "typescript";

import { readCatalogue } from "../../../scripts/boundaries/catalogue.ts";
import type { Finding } from "../../../scripts/boundaries/gate.ts";
import { buildGraph } from "../../../scripts/boundaries/graph.ts";
import { plannedModules } from "../../../scripts/boundaries/planned.ts";
import { validateShims } from "../../../scripts/boundaries/shims.ts";
import { SourceFactsCollector } from "../../../scripts/boundaries/source-facts.ts";
import type {
  EdgeKind,
  ImportEdge,
  ImportForm,
  ModuleGraph,
} from "../../../scripts/boundaries/types.ts";
import {
  isCorePath,
  SOURCE_PREFIX,
  sourceUnitLookup,
  unitKind,
} from "../../../scripts/boundaries/units.ts";
import { catalogue, shim } from "../../helpers/boundaries-modules-fixture.ts";
import { BOUNDARIES_TEMP_PREFIX, writeBoundariesTree } from "../../helpers/boundaries-tree.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const ROOT = resolve(import.meta.dir, "..", "..", "..");
const mkTemp = tempDirs();

/** The importer of every pair Decision 1 may leave. */
const DISPATCH = "src/cli/dispatch.ts";

/** One pair of an importing file and a resolved target. */
interface Pair {
  readonly from: string;
  readonly to: string;
}

/**
 * The existing literal dynamic imports Decision 1 may leave, each with the
 * condition under which it is removed (design, "Temporary entry
 * dependencies").
 */
const DECISION_ONE_PAIRS: ReadonlyArray<Pair & { readonly removeWhen: string }> = [
  {
    from: DISPATCH,
    to: "src/mcp/dream-executor.ts",
    removeWhen: "the profile and live-run executor are supplied at the same flag check",
  },
  {
    from: DISPATCH,
    to: "src/mcp/tools.ts",
    removeWhen:
      "the selected surface can be probed in process after vault resolution without loading a server or transport",
  },
  {
    from: DISPATCH,
    to: "src/mcp/server.ts",
    removeWhen:
      "the server factory and call operations are supplied at the same points, including held watch and bootstrap starts",
  },
];

/**
 * The twenty entry pairs the change retired (`pairs.md`, "Retired Y2 pairs
 * in PR 1"). Both paths are written relative to `src/` so that a later
 * relocation, whose reference scan rewrites whole repository paths in
 * tests, leaves the frozen history as it was; {@link underSource} adds the
 * prefix when the pairs are compared with the graph.
 */
const RETIRED_PAIRS: ReadonlyArray<Pair> = [
  { from: "cli/brain/verbs/batch-plan.ts", to: "mcp/brain/ingest-tools.ts" },
  { from: "cli/brain/verbs/changes.ts", to: "mcp/brain/changes-tools.ts" },
  { from: "cli/brain/verbs/pulse-watch.ts", to: "mcp/shared/protocol.ts" },
  { from: "cli/brain/verbs/storage.ts", to: "mcp/brain/storage-tools.ts" },
  { from: "cli/brain/verbs/truth.ts", to: "mcp/brain/knowledge-tools.ts" },
  { from: "cli/brain/verbs/truth.ts", to: "mcp/brain/time-bounds.ts" },
  { from: "cli/dispatch.ts", to: "mcp/capabilities.ts" },
  { from: "cli/dispatch.ts", to: "mcp/protocol.ts" },
  { from: "cli/dispatch.ts", to: "mcp/tool-contract.ts" },
  { from: "cli/mcp-drain.ts", to: "mcp/drain.ts" },
  { from: "cli/mcp-fault-guard.ts", to: "mcp/http.ts" },
  { from: "cli/mcp-shared.ts", to: "mcp/protocol.ts" },
  { from: "cli/mcp-shared.ts", to: "mcp/shared/protocol.ts" },
  { from: "cli/shared-doctor.ts", to: "mcp/protocol.ts" },
  { from: "cli/shared-doctor.ts", to: "mcp/shared/protocol.ts" },
  { from: "cli/shared-update.ts", to: "mcp/shared/protocol.ts" },
  { from: "core/install/launcher-check.ts", to: "cli/launcher-entries.ts" },
  { from: "core/install/launcher-check.ts", to: "cli/launcher-layout.ts" },
  { from: "core/install/launcher-check.ts", to: "cli/launcher.ts" },
  { from: "openclaw/index.ts", to: "mcp/vault-path-field.ts" },
];

/** `pair` with both paths taken from below `src/` to the repository root. */
function underSource(pair: Pair): Pair {
  return { from: `${SOURCE_PREFIX}${pair.from}`, to: `${SOURCE_PREFIX}${pair.to}` };
}

/** A retired pair some edge of the graph carries again, with that edge's kinds. */
interface Returned extends Pair {
  readonly kinds: ReadonlyArray<EdgeKind>;
}

/**
 * Every pair of `retired` (written relative to `src/`) that an edge of
 * `graph` carries, in any import form and of any kind, regardless of the
 * baseline and of every other edge.
 */
function retiredPairsPresent(graph: ModuleGraph, retired: ReadonlyArray<Pair>): Returned[] {
  const wanted = retired.map(underSource);
  return graph.edges
    .filter((edge) => !edge.external && wanted.some((pair) => samePair(pair, edge)))
    .map((edge) => ({ from: edge.from, to: edge.to, kinds: edge.kinds }));
}

/** A rejected pair, in the form a failure is read in. */
interface Rejected {
  readonly from: string;
  readonly to: string;
  readonly kinds: ReadonlyArray<EdgeKind>;
  readonly forms: ReadonlyArray<ImportForm>;
}

interface DirectionReport {
  /** Pairs that break the direction rule. */
  readonly rejected: ReadonlyArray<Rejected>;
  /** Permitted pairs that no import uses: each must leave the list. */
  readonly unused: ReadonlyArray<Pair>;
  /** Relative specifiers written with Windows separators, which no rule would read. */
  readonly unresolvedRelative: ReadonlyArray<Pair>;
}

const DYNAMIC_ONLY_KINDS: ReadonlyArray<EdgeKind> = ["dynamic"];
const DYNAMIC_ONLY_FORMS: ReadonlyArray<ImportForm> = ["dynamic-import"];

function sameList<T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

function samePair(a: Pair, b: Pair): boolean {
  return a.from === b.from && a.to === b.to;
}

/**
 * A relative specifier written with Windows separators (`.\` or `..\`).
 * The graph resolves a forward-slash relative specifier to a source file,
 * to a file outside `src/` (kept as an external target such as
 * `./package.json`) or to an extraction error; a backslash form it keeps
 * as written, as if it named a package, so the edge would escape every
 * rule that reads source pairs.
 */
function isBackslashRelative(specifier: string): boolean {
  return /^\.\.?\\/.test(specifier);
}

/**
 * The direction rule over `graph`: every edge from a file under `src/core`
 * to an entry unit, and every edge from one entry unit to another, is
 * rejected unless it is a listed pair imported only dynamically.
 */
function entryDirections(graph: ModuleGraph, permitted: ReadonlyArray<Pair>): DirectionReport {
  const unitOf = sourceUnitLookup(graph);
  const rejected: Rejected[] = [];
  const used: Pair[] = [];
  const unresolvedRelative: Pair[] = [];
  for (const edge of graph.edges) {
    if (edge.external) {
      if (isBackslashRelative(edge.to)) unresolvedRelative.push({ from: edge.from, to: edge.to });
      continue;
    }
    const from = unitOf(edge.from);
    const to = unitOf(edge.to);
    if (unitKind(to) !== "entry") continue;
    const crossesEntries = unitKind(from) === "entry" && from !== to;
    if (!isCorePath(edge.from) && !crossesEntries) continue;
    if (isPermittedDynamic(edge, permitted)) {
      used.push({ from: edge.from, to: edge.to });
      continue;
    }
    rejected.push({ from: edge.from, to: edge.to, kinds: edge.kinds, forms: edge.forms });
  }
  const unused = permitted
    .filter((pair) => !used.some((seen) => samePair(seen, pair)))
    .map(({ from, to }) => ({ from, to }));
  return { rejected, unused, unresolvedRelative };
}

function isPermittedDynamic(edge: ImportEdge, permitted: ReadonlyArray<Pair>): boolean {
  return (
    permitted.some((pair) => samePair(pair, edge)) &&
    sameList(edge.kinds, DYNAMIC_ONLY_KINDS) &&
    sameList(edge.forms, DYNAMIC_ONLY_FORMS)
  );
}

function graphOf(files: Record<string, string>): ModuleGraph {
  const root = mkTemp(BOUNDARIES_TEMP_PREFIX);
  writeBoundariesTree(root, files);
  return buildGraph(root);
}

/** A tree with the three targets of Decision 1 and a plain MCP file. */
const MCP_TARGETS: Record<string, string> = {
  "src/mcp/dream-executor.ts": "export const runDream = 1;",
  "src/mcp/tools.ts": "export const tools = 1; export type Tool = 1;",
  "src/mcp/server.ts": "export const server = 1;",
  "src/mcp/plain.ts": "export const plain = 1; export type Plain = 1;",
  "src/cli/c.ts": "export const c = 1; export type C = 1;",
};

const DYNAMIC_DISPATCH =
  `const executor = await import("../mcp/dream-executor.ts");\n` +
  `const tools = await import("../mcp/tools.ts");\n` +
  `const server = await import("../mcp/server.ts");\n`;

describe("the direction rule on synthetic trees", () => {
  const ALL_PERMITTED = DECISION_ONE_PAIRS.map(({ from, to }) => ({ from, to }));

  test.each([
    ["a value import", `import { c } from "../../cli/c.ts";`],
    ["a whole type import", `import type { C } from "../../cli/c.ts";`],
    ["a type-position import", `import { type C } from "../../cli/c.ts";`],
    ["a side-effect import", `import "../../cli/c.ts";`],
    ["a re-export", `export { c } from "../../cli/c.ts";`],
    ["a literal dynamic import", `export const load = () => import("../../cli/c.ts");`],
  ])("a core file reaching an entry unit through %s is rejected", (_form, text) => {
    const report = entryDirections(graphOf({ ...MCP_TARGETS, "src/core/x/a.ts": text }), []);
    expect(report.rejected.map(({ from, to }) => ({ from, to }))).toEqual([
      { from: "src/core/x/a.ts", to: "src/cli/c.ts" },
    ]);
  });

  test("the OpenClaw plugin importing MCP is rejected, naming kinds and forms", () => {
    const report = entryDirections(
      graphOf({
        ...MCP_TARGETS,
        "src/openclaw/index.ts": `import type { Plain } from "../mcp/plain.ts";`,
      }),
      ALL_PERMITTED,
    );
    expect(report.rejected).toEqual([
      {
        from: "src/openclaw/index.ts",
        to: "src/mcp/plain.ts",
        kinds: ["type"],
        forms: ["import-from"],
      },
    ]);
  });

  test("all three listed dynamic imports pass, and so do a smaller subset and the empty set", () => {
    const all = entryDirections(
      graphOf({ ...MCP_TARGETS, [DISPATCH]: DYNAMIC_DISPATCH }),
      ALL_PERMITTED,
    );
    expect(all).toEqual({ rejected: [], unused: [], unresolvedRelative: [] });

    const one = entryDirections(
      graphOf({ ...MCP_TARGETS, [DISPATCH]: `const s = await import("../mcp/server.ts");` }),
      ALL_PERMITTED.filter((pair) => pair.to === "src/mcp/server.ts"),
    );
    expect(one).toEqual({ rejected: [], unused: [], unresolvedRelative: [] });

    const none = entryDirections(
      graphOf({ ...MCP_TARGETS, [DISPATCH]: "export const d = 1;" }),
      [],
    );
    expect(none).toEqual({ rejected: [], unused: [], unresolvedRelative: [] });
  });

  test("a listed entry with no import left is reported for removal", () => {
    const report = entryDirections(
      graphOf({ ...MCP_TARGETS, [DISPATCH]: `const s = await import("../mcp/server.ts");` }),
      ALL_PERMITTED,
    );
    expect(report.rejected).toEqual([]);
    expect(report.unused).toEqual([
      { from: DISPATCH, to: "src/mcp/dream-executor.ts" },
      { from: DISPATCH, to: "src/mcp/tools.ts" },
    ]);
  });

  test.each([
    ["a static import", `import { tools } from "../mcp/tools.ts";`],
    ["a type import", `import type { Tool } from "../mcp/tools.ts";`],
    ["a re-export", `export { tools } from "../mcp/tools.ts";`],
  ])("%s of a listed target beside its dynamic import is rejected", (_form, text) => {
    const report = entryDirections(
      graphOf({ ...MCP_TARGETS, [DISPATCH]: `${DYNAMIC_DISPATCH}${text}\n` }),
      ALL_PERMITTED,
    );
    expect(report.rejected.map(({ from, to }) => ({ from, to }))).toEqual([
      { from: DISPATCH, to: "src/mcp/tools.ts" },
    ]);
  });

  test("a listed target imported dynamically from another command file is rejected", () => {
    const report = entryDirections(
      graphOf({ ...MCP_TARGETS, "src/cli/other.ts": `const t = await import("../mcp/tools.ts");` }),
      ALL_PERMITTED,
    );
    expect(report.rejected.map(({ from, to }) => ({ from, to }))).toEqual([
      { from: "src/cli/other.ts", to: "src/mcp/tools.ts" },
    ]);
  });

  test("an unlisted target imported dynamically from dispatch is rejected", () => {
    const report = entryDirections(
      graphOf({ ...MCP_TARGETS, [DISPATCH]: `const p = await import("../mcp/plain.ts");` }),
      [],
    );
    expect(report.rejected).toEqual([
      { from: DISPATCH, to: "src/mcp/plain.ts", kinds: ["dynamic"], forms: ["dynamic-import"] },
    ]);
  });

  test("replacing two removed pairs by one new pair still fails, though the total falls", () => {
    const before = entryDirections(
      graphOf({
        ...MCP_TARGETS,
        "src/core/x/a.ts": `import { c } from "../../cli/c.ts";`,
        "src/core/x/b.ts": `import { plain } from "../../mcp/plain.ts";`,
      }),
      [],
    );
    const after = entryDirections(
      graphOf({ ...MCP_TARGETS, "src/core/y/a.ts": `import { c } from "../../cli/c.ts";` }),
      [],
    );
    expect(after.rejected.length).toBeLessThan(before.rejected.length);
    expect(after.rejected.map(({ from, to }) => ({ from, to }))).toEqual([
      { from: "src/core/y/a.ts", to: "src/cli/c.ts" },
    ]);
  });

  test("a core file forwarding an entry file is rejected at the forwarding file", () => {
    const report = entryDirections(
      graphOf({
        ...MCP_TARGETS,
        "src/core/x/forward.ts": `export { c } from "../../cli/c.ts";`,
        "src/core/x/user.ts": `import { c } from "./forward.ts";`,
      }),
      [],
    );
    expect(report.rejected.map(({ from, to }) => ({ from, to }))).toEqual([
      { from: "src/core/x/forward.ts", to: "src/cli/c.ts" },
    ]);
  });

  test("a wrong-case target is an extraction error, a correctly cased one an edge", () => {
    const wrong = graphOf({
      ...MCP_TARGETS,
      "src/core/x/a.ts": `import { c } from "../../cli/C.ts";`,
    });
    expect(wrong.errors.map(({ code, file, detail }) => ({ code, file, detail }))).toEqual([
      { code: "unresolved", file: "src/core/x/a.ts", detail: "../../cli/C.ts" },
    ]);
    const right = graphOf({
      ...MCP_TARGETS,
      "src/core/x/a.ts": `import { c } from "../../cli/c.ts";`,
    });
    expect(right.errors).toEqual([]);
    expect(entryDirections(right, []).rejected).toHaveLength(1);
  });

  test("a relative specifier written with Windows separators is reported, never read as a package", () => {
    const report = entryDirections(
      graphOf({
        ...MCP_TARGETS,
        "src/core/x/a.ts": `import { c } from "..\\\\..\\\\cli\\\\c.ts";`,
      }),
      [],
    );
    expect(report.unresolvedRelative).toEqual([
      { from: "src/core/x/a.ts", to: "..\\..\\cli\\c.ts" },
    ]);
  });
});

describe("the retired pairs on synthetic trees", () => {
  const RETIRED: ReadonlyArray<Pair> = [{ from: "cli/x.ts", to: "mcp/plain.ts" }];

  test.each<[string, string, ReadonlyArray<EdgeKind>]>([
    ["a value import", `import { plain } from "../mcp/plain.ts";`, ["value"]],
    ["a whole type import", `import type { Plain } from "../mcp/plain.ts";`, ["type"]],
    ["a type-position import", `import { type Plain } from "../mcp/plain.ts";`, ["value"]],
    ["a re-export", `export { plain } from "../mcp/plain.ts";`, ["value"]],
    [
      "a literal dynamic import",
      `export const load = () => import("../mcp/plain.ts");`,
      ["dynamic"],
    ],
  ])("a retired pair returning through %s is found with its kinds", (_form, text, kinds) => {
    const graph = graphOf({ ...MCP_TARGETS, "src/cli/x.ts": text });
    expect(retiredPairsPresent(graph, RETIRED)).toEqual([
      { from: "src/cli/x.ts", to: "src/mcp/plain.ts", kinds },
    ]);
  });

  test("a retired pair returning while another edge leaves is still found", () => {
    const before = graphOf({
      ...MCP_TARGETS,
      "src/cli/y.ts": `import { plain } from "../mcp/plain.ts";`,
      "src/cli/z.ts": `import { plain } from "../mcp/plain.ts";`,
    });
    const after = graphOf({
      ...MCP_TARGETS,
      "src/cli/x.ts": `import { plain } from "../mcp/plain.ts";`,
    });
    expect(entryDirections(after, []).rejected.length).toBeLessThan(
      entryDirections(before, []).rejected.length,
    );
    expect(retiredPairsPresent(after, RETIRED).map(({ from, to }) => ({ from, to }))).toEqual([
      { from: "src/cli/x.ts", to: "src/mcp/plain.ts" },
    ]);
  });

  test("a retired importer reaching its target through a forwarding file is rejected at the forwarder", () => {
    const graph = graphOf({
      ...MCP_TARGETS,
      "src/cli/forward.ts": `export { plain } from "../mcp/plain.ts";`,
      "src/cli/x.ts": `import { plain } from "./forward.ts";`,
    });
    expect(retiredPairsPresent(graph, RETIRED)).toEqual([]);
    const report = entryDirections(graph, []);
    expect(report.rejected.map(({ from, to }) => ({ from, to }))).toEqual([
      { from: "src/cli/forward.ts", to: "src/mcp/plain.ts" },
    ]);
  });

  test("a retired pair is matched by exact case only", () => {
    expect(underSource({ from: "cli/x.ts", to: "mcp/plain.ts" })).toEqual({
      from: "src/cli/x.ts",
      to: "src/mcp/plain.ts",
    });
    const graph = graphOf({
      ...MCP_TARGETS,
      "src/cli/x.ts": `import { plain } from "../mcp/plain.ts";`,
    });
    expect(retiredPairsPresent(graph, [{ from: "cli/X.ts", to: "mcp/plain.ts" }])).toEqual([]);
    expect(retiredPairsPresent(graph, RETIRED)).toHaveLength(1);
  });
});

/** The Y2 records of the command line's imports of MCP before the change. */
function recordedCliMcpPairs(): ReadonlyArray<Pair> {
  const text = readFileSync(join(ROOT, "boundaries", "baseline", "cli.jsonl"), "utf8");
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as { rule: string; file: string; target: string })
    .filter((record) => record.rule === "Y2")
    .map((record) => ({ from: record.file, to: record.target }));
}

function isCliToMcp(pair: Pair): boolean {
  return pair.from.startsWith("src/cli/") && pair.to.startsWith("src/mcp/");
}

describe("the direction rule on the source tree", () => {
  const graph = buildGraph(ROOT);
  const report = entryDirections(
    graph,
    DECISION_ONE_PAIRS.map(({ from, to }) => ({ from, to })),
  );

  test("the graph is read without extraction errors", () => {
    expect(graph.errors).toEqual([]);
    expect(report.unresolvedRelative).toEqual([]);
  });

  test("no core file imports an entry unit, and OpenClaw and MCP import no other entry unit", () => {
    expect(report.rejected.filter((pair) => !isCliToMcp(pair))).toEqual([]);
  });

  test("every remaining command line import of MCP is one the baseline recorded before the change", () => {
    const recorded = recordedCliMcpPairs();
    const unrecorded = report.rejected
      .filter(isCliToMcp)
      .filter((pair) => !recorded.some((record) => samePair(record, pair)));
    expect(unrecorded).toEqual([]);
  });

  test("each listed dynamic import is still used", () => {
    expect(report.unused).toEqual([]);
  });

  test("none of the twenty pairs the change retired is back, in any import form", () => {
    expect(RETIRED_PAIRS).toHaveLength(20);
    expect(retiredPairsPresent(graph, RETIRED_PAIRS)).toEqual([]);
  });

  test("every remaining command line import of MCP carries its actual kinds and none is retired", () => {
    const remaining = report.rejected.filter(isCliToMcp);
    expect(remaining.filter((pair) => pair.kinds.length === 0)).toEqual([]);
    const retired = RETIRED_PAIRS.map(underSource);
    expect(remaining.filter((pair) => retired.some((r) => samePair(r, pair)))).toEqual([]);
  });
});

// ----- The planned doctor owner (decouple-storage-and-diagnostics, Part 1) ---

/** The planned doctor owner of the catalogue. */
const DOCTOR_OWNER = "core/brain/doctor";

/** The live repair driver, whose public operations only composition binds. */
const REPAIR_DRIVER = "src/core/brain/diagnostics.ts";

/**
 * The names a binding of the repair driver may take: its two public
 * operations and the types of their options and results.
 */
const REPAIR_BINDING_NAMES: ReadonlySet<string> = new Set([
  "planRepair",
  "applyRepair",
  "PlanRepairOptions",
  "RepairPlan",
  "ApplyRepairOptions",
  "RepairOutcome",
]);

/** The files the design names as the planned doctor owner, frozen against the catalogue. */
function isPlannedDoctorFile(path: string): boolean {
  if (path.startsWith("src/core/brain/doctor/") || path.startsWith("src/core/brain/health/")) {
    return true;
  }
  if (path === REPAIR_DRIVER) return true;
  const rest = path.slice("src/core/brain/".length);
  return (
    path.startsWith("src/core/brain/") &&
    !rest.includes("/") &&
    rest.startsWith("doctor") &&
    rest.endsWith(".ts")
  );
}

/**
 * One named composition binding: an entry file that imports the public
 * check provider or repair operations of one doctor file, and the names
 * it may import from it, type-only names included.
 */
interface Binding extends Pair {
  readonly names: ReadonlyArray<string>;
}

/**
 * The named composition bindings of the doctor on the source tree. Each
 * file binds the doctor provider beside the command or tool that runs it
 * and passes narrow operations on; no other entry file imports the
 * doctor, and no file below the entries does.
 */
const DOCTOR_BINDINGS: ReadonlyArray<Binding> = [
  { from: "src/cli/brain/verbs/doctor.ts", to: "src/core/brain/doctor.ts", names: ["runDoctor"] },
  {
    from: "src/cli/brain/verbs/doctor.ts",
    to: "src/core/brain/doctor-exits.ts",
    names: ["NO_EXIT_KEY", "noExitReasons"],
  },
  {
    from: "src/cli/brain/verbs/doctor.ts",
    to: "src/core/brain/doctor/entity-alias-verdicts.ts",
    names: ["annotateEntityAliasIssues"],
  },
  {
    from: "src/cli/brain/verbs/doctor.ts",
    to: "src/core/brain/health/remediation.ts",
    names: ["applyRemediation", "collectDriftedSlugs", "collectWidePermissions", "planRemediation"],
  },
  {
    from: "src/cli/brain/verbs/doctor.ts",
    to: REPAIR_DRIVER,
    names: ["applyRepair", "RepairOutcome"],
  },
  { from: "src/cli/brain/verbs/explorer.ts", to: "src/core/brain/doctor.ts", names: ["runDoctor"] },
  { from: "src/cli/brain/verbs/health.ts", to: "src/core/brain/doctor.ts", names: ["runDoctor"] },
  { from: "src/cli/brain/verbs/status.ts", to: "src/core/brain/doctor.ts", names: ["runDoctor"] },
  { from: "src/cli/brain/verbs/summary.ts", to: "src/core/brain/doctor.ts", names: ["runDoctor"] },
  { from: "src/cli/brain/verbs/trigger.ts", to: "src/core/brain/doctor.ts", names: ["runDoctor"] },
  {
    from: "src/cli/brain/verbs/vitals.ts",
    to: "src/core/brain/doctor.ts",
    names: ["computeSemanticHealth"],
  },
  { from: "src/mcp/brain/brief-tools.ts", to: "src/core/brain/doctor.ts", names: ["runDoctor"] },
  { from: "src/mcp/brain/health-tools.ts", to: "src/core/brain/doctor.ts", names: ["runDoctor"] },
  {
    from: "src/mcp/brain/health-tools.ts",
    to: "src/core/brain/doctor-exits.ts",
    names: ["NO_EXIT_KEY", "noExitReasons"],
  },
  {
    from: "src/mcp/brain/health-tools.ts",
    to: "src/core/brain/doctor/entity-alias-verdicts.ts",
    names: ["annotateEntityAliasIssues"],
  },
  {
    from: "src/mcp/brain/health-tools.ts",
    to: "src/core/brain/health/reconcile.ts",
    names: ["foldSemanticHealthVerdict"],
  },
  { from: "src/mcp/brain/health-tools.ts", to: REPAIR_DRIVER, names: ["applyRepair"] },
  {
    from: "src/mcp/brain/workspace-tools.ts",
    to: "src/core/brain/doctor.ts",
    names: ["runDoctor"],
  },
];

/**
 * The pairs to the ISO time parser of `core/brain/health/iso-time.ts`.
 * The design reads them from the kernel parser `core/text/iso-time.ts`,
 * which the prerequisite change was to relocate; it withheld that move,
 * because the `core/text` door exposes only `nearestName` and
 * `normalizeForDedup`, and a whole-file relocation is no part of this
 * change. Until the relocation lands each of these pairs must remain
 * exactly as listed: a new one fails, and so does a listed one that left
 * without its entry being removed here.
 */
const PENDING_ISO_TIME_PAIRS: ReadonlyArray<Pair> = [
  { from: "src/cli/brain/verbs/health-baseline.ts", to: "src/core/brain/health/iso-time.ts" },
  { from: "src/cli/brain/verbs/query.ts", to: "src/core/brain/health/iso-time.ts" },
  { from: "src/core/brain/health-baseline.ts", to: "src/core/brain/health/iso-time.ts" },
  { from: "src/core/brain/policy/blocks/embeddings.ts", to: "src/core/brain/health/iso-time.ts" },
  { from: "src/core/brain/policy/blocks/health.ts", to: "src/core/brain/health/iso-time.ts" },
  { from: "src/core/search/embeddings/sunset.ts", to: "src/core/brain/health/iso-time.ts" },
  { from: "src/mcp/brain/query-tools.ts", to: "src/core/brain/health/iso-time.ts" },
];

/**
 * The seven pairs the first change handed over, with the two type-only
 * pairs that left with the first of them (design Decision 3, "Rows the
 * first change handed over"). Written relative to `src/`, like
 * {@link RETIRED_PAIRS}. The pair from `core/brain/retire-siblings.ts` to
 * `core/brain/near-duplicate.ts` is not here: its import stays and only
 * its owner changes.
 */
const HANDED_OVER_PAIRS: ReadonlyArray<Pair> = [
  {
    from: "core/brain/link-graph/orphan-repair.ts",
    to: "core/brain/doctor/orphan-session-check.ts",
  },
  { from: "core/brain/link-graph/orphan-repair.ts", to: "core/brain/doctor/report.ts" },
  { from: "core/brain/link-graph/orphan-repair.ts", to: "core/brain/doctor/unreadable-path.ts" },
  { from: "core/brain/page-lint.ts", to: "core/brain/doctor/records.ts" },
  { from: "core/brain/stale-dependency.ts", to: "core/brain/doctor/records.ts" },
  { from: "core/brain/observed-use.ts", to: "core/brain/health/contradiction.ts" },
  { from: "core/brain/tensions.ts", to: "core/brain/health/contradiction.ts" },
  { from: "core/brain/write-advisory.ts", to: "core/brain/health/contradiction.ts" },
  { from: "mcp/brain/brief-view-tools.ts", to: "core/brain/diagnostics.ts" },
];

/**
 * The explicit ownership corrections of the design, by path: the
 * original owner and the corrected one. Every other owner is frozen.
 */
const OWNERSHIP_CORRECTIONS: ReadonlyArray<{
  readonly path: string;
  readonly original: string;
  readonly corrected: string;
}> = [
  { path: "src/core/brain/near-duplicate.ts", original: "core/search", corrected: "core/text" },
];

/** The name an import declaration takes when it binds no name of its own. */
const WHOLE_MODULE = "*";
const SIDE_EFFECT = "(side effect)";

/** The import form of an export declaration with a specifier, which forwards the target. */
const RE_EXPORT: ImportForm = "re-export";

/** One name a file imports from one target, with whether it is a type-only name. */
interface ImportedName {
  readonly target: string;
  readonly name: string;
  readonly typeOnly: boolean;
}

/**
 * The repository path a relative specifier of `from` names, with Windows
 * separators read as forward slashes, or `null` for a package.
 */
function specifierTarget(from: string, specifier: string): string | null {
  const spelled = specifier.replaceAll("\\", "/");
  if (!spelled.startsWith("./") && !spelled.startsWith("../")) return null;
  return posix.normalize(posix.join(posix.dirname(from), spelled));
}

/**
 * Every name the file at `path` imports, read from its import
 * declarations: named imports and re-exports by their exported name,
 * type-only names included; a default as `default`; a namespace, an
 * `export *`, a dynamic import and an unqualified import type as
 * {@link WHOLE_MODULE}; a side-effect import, and an import whose clause
 * binds no name, as {@link SIDE_EFFECT}.
 */
function importedNames(path: string, source: ts.SourceFile): ImportedName[] {
  const out: ImportedName[] = [];
  const add = (specifier: ts.Expression | undefined, name: string, typeOnly: boolean): void => {
    if (specifier === undefined || !ts.isStringLiteralLike(specifier)) return;
    const target = specifierTarget(path, specifier.text);
    if (target !== null) out.push({ target, name, typeOnly });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      if (clause === undefined) add(node.moduleSpecifier, SIDE_EFFECT, false);
      else {
        if (clause.name !== undefined) add(node.moduleSpecifier, "default", clause.isTypeOnly);
        const bindings = clause.namedBindings;
        if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
          add(node.moduleSpecifier, WHOLE_MODULE, clause.isTypeOnly);
        } else if (bindings !== undefined) {
          if (clause.name === undefined && bindings.elements.length === 0) {
            add(node.moduleSpecifier, SIDE_EFFECT, clause.isTypeOnly);
          }
          for (const element of bindings.elements) {
            const name = (element.propertyName ?? element.name).text;
            add(node.moduleSpecifier, name, clause.isTypeOnly || element.isTypeOnly);
          }
        }
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
      const clause = node.exportClause;
      if (clause === undefined || ts.isNamespaceExport(clause)) {
        add(node.moduleSpecifier, WHOLE_MODULE, node.isTypeOnly);
      } else {
        for (const element of clause.elements) {
          const name = (element.propertyName ?? element.name).text;
          add(node.moduleSpecifier, name, node.isTypeOnly || element.isTypeOnly);
        }
      }
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0
    ) {
      add(node.arguments[0], WHOLE_MODULE, false);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      const qualifier = node.qualifier;
      const name =
        qualifier === undefined
          ? WHOLE_MODULE
          : ts.isIdentifier(qualifier)
            ? qualifier.text
            : leftmostName(qualifier);
      add(node.argument.literal as ts.Expression, name, true);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

function leftmostName(name: ts.QualifiedName): string {
  let left: ts.EntityName = name;
  while (ts.isQualifiedName(left)) left = left.left;
  return left.text;
}

/** A source tree read the way the doctor rule needs it. */
interface DoctorTree {
  readonly graph: ModuleGraph;
  /** The planned owner of a source file under the catalogue, if any. */
  readonly ownerOf: (path: string) => string | undefined;
  /** Validated relocation shims, each with the file it forwards to. */
  readonly shims: ReadonlyMap<string, string>;
  /** The names `from` imports from `to`. */
  readonly namesOf: (from: string, to: string) => ReadonlyArray<ImportedName>;
}

/** Read the tree below `root`: its graph, its catalogue owners, its shims and its imported names. */
function doctorTree(root: string): DoctorTree {
  const collector = new SourceFactsCollector();
  const declarations = new Map<string, ImportedName[]>();
  const graph = buildGraph(root, {
    visit: (path, source, text) => {
      collector.visit(path, source, text);
      if (path.startsWith(SOURCE_PREFIX)) declarations.set(path, importedNames(path, source));
    },
  });
  const read = readCatalogue(root);
  if ("error" in read) throw new Error(`the catalogue cannot be read: ${read.error}`);
  const { moduleOf } = plannedModules(graph, read.catalogue);
  const findings: Finding[] = [];
  const shims = validateShims(root, graph, collector.facts, null, findings);
  if (findings.length > 0) throw new Error(`malformed shims: ${JSON.stringify(findings)}`);
  return {
    graph,
    ownerOf: (path) => moduleOf.get(path),
    shims,
    namesOf: (from, to) => (declarations.get(from) ?? []).filter((name) => name.target === to),
  };
}

/** A pair the doctor rule rejects, in the form a failure is read in. */
interface DoctorRejected extends Pair {
  /** The file the import resolves to after following a validated shim. */
  readonly effective: string;
  /** The owner of the importer and the effective owner of the target. */
  readonly importerOwner: string | null;
  readonly targetOwner: string;
  readonly kinds: ReadonlyArray<EdgeKind>;
  /** The names the importer takes from the target that no binding permits. */
  readonly names: ReadonlyArray<string>;
}

interface DoctorReport {
  /** Pairs from a file of another owner into the doctor that no binding permits. */
  readonly rejected: ReadonlyArray<DoctorRejected>;
  /** Every pair whose target is the repair driver, raw. */
  readonly signals: ReadonlyArray<Pair>;
  /** Pairs to the repair driver other than bindings of its public operations. */
  readonly forbiddenSignals: ReadonlyArray<Pair>;
  /** Bindings no import uses any more: each must leave the list. */
  readonly unusedBindings: ReadonlyArray<Pair>;
  /**
   * The forwarding edges of validated shims, listed apart: a shim has no
   * implementation of its own, and each of its importers is followed to
   * the file it forwards to and judged there.
   */
  readonly shimForwards: ReadonlyArray<Pair>;
}

/**
 * The doctor rule over `tree`: every edge from a file whose owner is not
 * the planned doctor owner to a file the doctor owns, after following a
 * validated shim, is rejected unless its importer is an entry file and
 * the pair is a listed binding whose imported names the binding permits,
 * imported and never re-exported. `ownerOf` overrides the tree's owners,
 * for the original mapping.
 */
function doctorDirections(
  tree: DoctorTree,
  bindings: ReadonlyArray<Binding>,
  ownerOf: (path: string) => string | undefined = tree.ownerOf,
): DoctorReport {
  const rejected: DoctorRejected[] = [];
  const signals: Pair[] = [];
  const forbiddenSignals: Pair[] = [];
  const used: Pair[] = [];
  const shimForwards: Pair[] = [];
  for (const edge of tree.graph.edges) {
    if (edge.external) continue;
    if (edge.to === REPAIR_DRIVER) signals.push({ from: edge.from, to: edge.to });
    if (tree.shims.has(edge.from)) {
      shimForwards.push({ from: edge.from, to: edge.to });
      continue;
    }
    const effective = tree.shims.get(edge.to) ?? edge.to;
    const forwards = edge.forms.includes(RE_EXPORT);
    if (effective === REPAIR_DRIVER) {
      const names = tree.namesOf(edge.from, edge.to).map((name) => name.name);
      const repairOnly =
        !forwards &&
        names.length > 0 &&
        names.every((name) => REPAIR_BINDING_NAMES.has(name)) &&
        bindings.some((binding) => samePair(binding, edge));
      if (!repairOnly && ownerOf(edge.from) !== DOCTOR_OWNER) {
        forbiddenSignals.push({ from: edge.from, to: edge.to });
      }
    }
    const targetOwner = ownerOf(effective);
    const importerOwner = ownerOf(edge.from) ?? null;
    if (targetOwner !== DOCTOR_OWNER || importerOwner === DOCTOR_OWNER) continue;
    const names = tree.namesOf(edge.from, edge.to);
    const binding = bindings.find((candidate) => samePair(candidate, edge));
    const fromEntry = !isCorePath(edge.from);
    const extra = names
      .map((name) => name.name)
      .filter((name) => binding === undefined || !binding.names.includes(name));
    if (fromEntry && binding !== undefined && !forwards && names.length > 0 && extra.length === 0) {
      used.push({ from: edge.from, to: edge.to });
      continue;
    }
    rejected.push({
      from: edge.from,
      to: edge.to,
      effective,
      importerOwner,
      targetOwner,
      kinds: edge.kinds,
      names: [...new Set(extra.length > 0 ? extra : names.map((name) => name.name))],
    });
  }
  const unusedBindings = bindings
    .filter((binding) => !used.some((seen) => samePair(seen, binding)))
    .map(({ from, to }) => ({ from, to }));
  return { rejected, signals, forbiddenSignals, unusedBindings, shimForwards };
}

/**
 * The owner of every file under the original mapping: the corrected
 * catalogue with each explicit correction undone.
 */
function originalOwners(tree: DoctorTree): (path: string) => string | undefined {
  return (path) =>
    OWNERSHIP_CORRECTIONS.find((correction) => correction.path === path)?.original ??
    tree.ownerOf(path);
}

/** Files the catalogue gives the doctor that the design does not, and the reverse. */
function doctorOwnershipDrift(tree: DoctorTree): ReadonlyArray<string> {
  return tree.graph.files
    .map((file) => file.path)
    .filter((path) => (tree.ownerOf(path) === DOCTOR_OWNER) !== isPlannedDoctorFile(path));
}

/** A small catalogue for synthetic trees: kernel text, policy, delivery, the doctor and the entries. */
const DOCTOR_CATALOGUE = catalogue(
  { name: "core/text", layer: "kernel", groups: ["core/brain/similarity.ts"] },
  { name: "core/brain/policy", layer: "domain", units: ["core/brain/policy"] },
  { name: "core/rules", layer: "domain", units: ["core/brain/lifecycle"] },
  {
    name: "core/delivery",
    layer: "domain",
    units: ["core/brain/render"],
    groups: ["core/brain/digest.ts"],
  },
  {
    name: DOCTOR_OWNER,
    layer: "domain",
    units: ["core/brain/doctor", "core/brain/health"],
    groups: ["core/brain/doctor*.ts", "core/brain/diagnostics.ts"],
  },
  { name: "cli", layer: "composition", units: ["cli"] },
  { name: "mcp", layer: "composition", units: ["mcp"] },
);

/** A tree with a doctor provider, a check, the repair driver, a lower fact file and two entries. */
const DOCTOR_FILES: Record<string, string> = {
  "docs/module-catalogue.json": DOCTOR_CATALOGUE,
  "src/core/brain/doctor.ts":
    `import { check } from "./doctor/check.ts";\n` +
    `import { fact } from "./policy/fact.ts";\n` +
    `export const runDoctor = () => [check, fact];\n` +
    `export const privateHelper = 1;\n` +
    `export type DoctorReport = { readonly n: number };\n`,
  "src/core/brain/doctor/check.ts": `export const check = 1;\nexport type Finding = 1;\n`,
  "src/core/brain/diagnostics.ts":
    `export const applyRepair = 1;\nexport const planRepair = 1;\n` +
    `export type RepairOutcome = 1;\nexport const doctorIssueRefs = 1;\n`,
  "src/core/brain/policy/fact.ts": `export const fact = 1;\n`,
  "src/core/brain/lifecycle/history.ts": `export const history = 1;\n`,
  "src/core/brain/similarity.ts": `export const jaccard = 1;\n`,
  "src/cli/verbs/doctor.ts":
    `import { runDoctor } from "../../core/brain/doctor.ts";\n` +
    `import { applyRepair, type RepairOutcome } from "../../core/brain/diagnostics.ts";\n` +
    `export const verb = [runDoctor, applyRepair];\nexport type V = RepairOutcome;\n`,
  "src/mcp/tools.ts": `export const tools = 1;\n`,
};

/** The bindings of {@link DOCTOR_FILES}. */
const SYNTHETIC_BINDINGS: ReadonlyArray<Binding> = [
  { from: "src/cli/verbs/doctor.ts", to: "src/core/brain/doctor.ts", names: ["runDoctor"] },
  {
    from: "src/cli/verbs/doctor.ts",
    to: "src/core/brain/diagnostics.ts",
    names: ["applyRepair", "RepairOutcome"],
  },
];

function doctorTreeOf(files: Record<string, string>): DoctorTree {
  const root = mkTemp(BOUNDARIES_TEMP_PREFIX);
  writeBoundariesTree(root, { ...DOCTOR_FILES, ...files });
  return doctorTree(root);
}

/** The rejected pairs of a report, by importer, target, kinds and names. */
function rejectedPairs(report: DoctorReport): Array<Pair & { kinds: ReadonlyArray<EdgeKind> }> {
  return report.rejected.map(({ from, to, kinds }) => ({ from, to, kinds }));
}

describe("the doctor rule on synthetic trees", () => {
  test("the provider, its check, its lower fact and the two bindings pass", () => {
    const tree = doctorTreeOf({});
    expect(tree.graph.errors).toEqual([]);
    expect(doctorDirections(tree, SYNTHETIC_BINDINGS)).toEqual({
      rejected: [],
      signals: [{ from: "src/cli/verbs/doctor.ts", to: "src/core/brain/diagnostics.ts" }],
      forbiddenSignals: [],
      unusedBindings: [],
      shimForwards: [],
    });
  });

  test.each<[string, string, ReadonlyArray<EdgeKind>, ReadonlyArray<string>]>([
    ["a value import", `import { check } from "./doctor/check.ts";`, ["value"], ["check"]],
    [
      "a whole type import",
      `import type { Finding } from "./doctor/check.ts";`,
      ["type"],
      ["Finding"],
    ],
    [
      "a type-position import",
      `import { type Finding } from "./doctor/check.ts";`,
      ["value"],
      ["Finding"],
    ],
    ["a side-effect import", `import "./doctor/check.ts";`, ["value"], [SIDE_EFFECT]],
    ["a re-export", `export { check } from "./doctor/check.ts";`, ["value"], ["check"]],
    [
      "a literal dynamic import",
      `export const load = () => import("./doctor/check.ts");`,
      ["dynamic"],
      [WHOLE_MODULE],
    ],
    [
      "an import type",
      `export type R = import("./doctor.ts").DoctorReport;`,
      ["type"],
      ["DoctorReport"],
    ],
  ])("a feature reaching a doctor internal through %s is rejected", (_form, text, kinds, names) => {
    const report = doctorDirections(
      doctorTreeOf({ "src/core/brain/digest.ts": text }),
      SYNTHETIC_BINDINGS,
    );
    expect(report.rejected).toEqual([
      {
        from: "src/core/brain/digest.ts",
        to: text.includes("doctor.ts")
          ? "src/core/brain/doctor.ts"
          : "src/core/brain/doctor/check.ts",
        effective: text.includes("doctor.ts")
          ? "src/core/brain/doctor.ts"
          : "src/core/brain/doctor/check.ts",
        importerOwner: "core/delivery",
        targetOwner: DOCTOR_OWNER,
        kinds,
        names,
      },
    ]);
  });

  test("an unauthorised repair binding from an entry is rejected and reported as a forbidden signal", () => {
    const report = doctorDirections(
      doctorTreeOf({
        "src/mcp/repair.ts": `import { applyRepair } from "../core/brain/diagnostics.ts";\nexport const r = applyRepair;\n`,
      }),
      SYNTHETIC_BINDINGS,
    );
    expect(rejectedPairs(report)).toEqual([
      { from: "src/mcp/repair.ts", to: "src/core/brain/diagnostics.ts", kinds: ["value"] },
    ]);
    expect(report.forbiddenSignals).toEqual([
      { from: "src/mcp/repair.ts", to: "src/core/brain/diagnostics.ts" },
    ]);
  });

  test("a downward import of the doctor and an import inside it are not pairs of the rule", () => {
    const report = doctorDirections(
      doctorTreeOf({
        "src/core/brain/doctor/lower.ts": `import { history } from "../lifecycle/history.ts";\nexport const lower = history;\n`,
        "src/core/brain/health/inner.ts": `import { check } from "../doctor/check.ts";\nexport const inner = check;\n`,
      }),
      SYNTHETIC_BINDINGS,
    );
    expect(report.rejected).toEqual([]);
  });

  test("an import of a recognised shim is judged by the owner of the file it forwards to", () => {
    const tree = doctorTreeOf({
      "src/core/brain/policy/old-check.ts": shim("../doctor/check.ts"),
      "src/core/brain/digest.ts": `import { check } from "./policy/old-check.ts";\nexport const d = check;\n`,
      "src/core/brain/health/old-history.ts": shim("../lifecycle/history.ts"),
      "src/core/brain/render/view.ts": `import { history } from "../health/old-history.ts";\nexport const v = history;\n`,
    });
    expect(tree.shims.get("src/core/brain/policy/old-check.ts")).toBe(
      "src/core/brain/doctor/check.ts",
    );
    const report = doctorDirections(tree, SYNTHETIC_BINDINGS);
    expect(report.rejected.map(({ from, to, effective }) => ({ from, to, effective }))).toEqual([
      {
        from: "src/core/brain/digest.ts",
        to: "src/core/brain/policy/old-check.ts",
        effective: "src/core/brain/doctor/check.ts",
      },
    ]);
    expect(report.shimForwards).toEqual([
      { from: "src/core/brain/health/old-history.ts", to: "src/core/brain/lifecycle/history.ts" },
      { from: "src/core/brain/policy/old-check.ts", to: "src/core/brain/doctor/check.ts" },
    ]);
  });

  test("the raw pairs to the repair driver count a shim's forwarding edge, not its importer", () => {
    const shimPath = "src/core/brain/policy/old-repair.ts";
    const tree = doctorTreeOf({
      [shimPath]: shim("../diagnostics.ts"),
      "src/mcp/repair.ts": `import { applyRepair } from "../core/brain/policy/old-repair.ts";\nexport const r = applyRepair;\n`,
    });
    expect(tree.shims.get(shimPath)).toBe(REPAIR_DRIVER);
    const report = doctorDirections(tree, SYNTHETIC_BINDINGS);
    expect(report.signals).toEqual([
      { from: "src/cli/verbs/doctor.ts", to: REPAIR_DRIVER },
      { from: shimPath, to: REPAIR_DRIVER },
    ]);
    expect(report.forbiddenSignals).toEqual([{ from: "src/mcp/repair.ts", to: shimPath }]);
  });

  test("an intermediate forwarding export is rejected at the forwarding file", () => {
    const report = doctorDirections(
      doctorTreeOf({
        "src/core/brain/policy/forward.ts": `export { check } from "../doctor/check.ts";\n`,
        "src/core/brain/digest.ts": `import { check } from "./policy/forward.ts";\nexport const d = check;\n`,
      }),
      SYNTHETIC_BINDINGS,
    );
    expect(rejectedPairs(report)).toEqual([
      {
        from: "src/core/brain/policy/forward.ts",
        to: "src/core/brain/doctor/check.ts",
        kinds: ["value"],
      },
    ]);
  });

  test("a forwarded repair operation from an entry fails the binding", () => {
    const report = doctorDirections(
      doctorTreeOf({
        "src/cli/forward.ts": `export { applyRepair } from "../core/brain/diagnostics.ts";\n`,
      }),
      SYNTHETIC_BINDINGS,
    );
    expect(report.forbiddenSignals).toEqual([
      { from: "src/cli/forward.ts", to: "src/core/brain/diagnostics.ts" },
    ]);
  });

  test("a wrong-case or missing doctor target is an extraction error, a correct one an edge", () => {
    const wrong = doctorTreeOf({
      "src/core/brain/digest.ts": `import { check } from "./doctor/Check.ts";\n`,
    });
    expect(wrong.graph.errors.map(({ code, file, detail }) => ({ code, file, detail }))).toEqual([
      { code: "unresolved", file: "src/core/brain/digest.ts", detail: "./doctor/Check.ts" },
    ]);
    const missing = doctorTreeOf({
      "src/core/brain/digest.ts": `import { check } from "./doctor/absent.ts";\n`,
    });
    expect(missing.graph.errors.map(({ code }) => code)).toEqual(["unresolved"]);
    const right = doctorTreeOf({
      "src/core/brain/digest.ts": `import { check } from "./doctor/check.ts";\n`,
    });
    expect(right.graph.errors).toEqual([]);
    expect(doctorDirections(right, SYNTHETIC_BINDINGS).rejected).toHaveLength(1);
  });

  test("a doctor specifier with Windows separators is reported, never read as a package", () => {
    const tree = doctorTreeOf({
      "src/core/brain/digest.ts": `import { check } from ".\\\\doctor\\\\check.ts";\n`,
    });
    const report = entryDirections(tree.graph, []);
    expect(report.unresolvedRelative).toEqual([
      { from: "src/core/brain/digest.ts", to: ".\\doctor\\check.ts" },
    ]);
    expect(specifierTarget("src/core/brain/digest.ts", ".\\doctor\\check.ts")).toBe(
      "src/core/brain/doctor/check.ts",
    );
  });

  test("replacing two forbidden doctor pairs by one new pair still fails, though the total falls", () => {
    const before = doctorDirections(
      doctorTreeOf({
        "src/core/brain/digest.ts": `import { check } from "./doctor/check.ts";\n`,
        "src/core/brain/policy/rule.ts": `import { runDoctor } from "../doctor.ts";\n`,
      }),
      SYNTHETIC_BINDINGS,
    );
    const after = doctorDirections(
      doctorTreeOf({
        "src/core/brain/render/view.ts": `import { check } from "../doctor/check.ts";\n`,
      }),
      SYNTHETIC_BINDINGS,
    );
    expect(after.rejected.length).toBeLessThan(before.rejected.length);
    expect(rejectedPairs(after)).toEqual([
      {
        from: "src/core/brain/render/view.ts",
        to: "src/core/brain/doctor/check.ts",
        kinds: ["value"],
      },
    ]);
  });
});

describe("the named composition bindings on synthetic trees", () => {
  test("a binding passes with its permitted names, type-only names included", () => {
    const tree = doctorTreeOf({});
    expect(tree.namesOf("src/cli/verbs/doctor.ts", "src/core/brain/diagnostics.ts")).toEqual([
      { target: "src/core/brain/diagnostics.ts", name: "applyRepair", typeOnly: false },
      { target: "src/core/brain/diagnostics.ts", name: "RepairOutcome", typeOnly: true },
    ]);
    expect(doctorDirections(tree, SYNTHETIC_BINDINGS).rejected).toEqual([]);
  });

  test("a private symbol of a permitted target fails, though the pair is permitted", () => {
    const report = doctorDirections(
      doctorTreeOf({
        "src/cli/verbs/doctor.ts":
          `import { runDoctor, privateHelper } from "../../core/brain/doctor.ts";\n` +
          `import { applyRepair, doctorIssueRefs } from "../../core/brain/diagnostics.ts";\n` +
          `export const verb = [runDoctor, privateHelper, applyRepair, doctorIssueRefs];\n`,
      }),
      SYNTHETIC_BINDINGS,
    );
    expect(report.rejected.map(({ to, names }) => ({ to, names }))).toEqual([
      { to: "src/core/brain/diagnostics.ts", names: ["doctorIssueRefs"] },
      { to: "src/core/brain/doctor.ts", names: ["privateHelper"] },
    ]);
    expect(report.forbiddenSignals).toEqual([
      { from: "src/cli/verbs/doctor.ts", to: "src/core/brain/diagnostics.ts" },
    ]);
  });

  test("an import clause that binds no name, beside a permitted import, fails", () => {
    const report = doctorDirections(
      doctorTreeOf({
        "src/cli/verbs/doctor.ts":
          `import { runDoctor } from "../../core/brain/doctor.ts";\n` +
          `import {} from "../../core/brain/doctor.ts";\n` +
          `import { applyRepair, type RepairOutcome } from "../../core/brain/diagnostics.ts";\n` +
          `export const verb = [runDoctor, applyRepair];\nexport type V = RepairOutcome;\n`,
      }),
      SYNTHETIC_BINDINGS,
    );
    expect(report.rejected.map(({ to, names }) => ({ to, names }))).toEqual([
      { to: "src/core/brain/doctor.ts", names: [SIDE_EFFECT] },
    ]);
  });

  test("a re-export of a permitted name from the binding file fails the binding", () => {
    const report = doctorDirections(
      doctorTreeOf({
        "src/cli/verbs/doctor.ts":
          `import { runDoctor } from "../../core/brain/doctor.ts";\n` +
          `import { applyRepair, type RepairOutcome } from "../../core/brain/diagnostics.ts";\n` +
          `export { applyRepair } from "../../core/brain/diagnostics.ts";\n` +
          `export const verb = [runDoctor, applyRepair];\nexport type V = RepairOutcome;\n`,
      }),
      SYNTHETIC_BINDINGS,
    );
    expect(rejectedPairs(report)).toEqual([
      { from: "src/cli/verbs/doctor.ts", to: "src/core/brain/diagnostics.ts", kinds: ["value"] },
    ]);
    expect(report.forbiddenSignals).toEqual([
      { from: "src/cli/verbs/doctor.ts", to: "src/core/brain/diagnostics.ts" },
    ]);
  });

  test("a whole-module import of a permitted target fails", () => {
    const report = doctorDirections(
      doctorTreeOf({
        "src/cli/verbs/doctor.ts":
          `import * as doctor from "../../core/brain/doctor.ts";\n` +
          `import { applyRepair } from "../../core/brain/diagnostics.ts";\n` +
          `export const verb = [doctor, applyRepair];\n`,
      }),
      SYNTHETIC_BINDINGS,
    );
    expect(report.rejected.map(({ to, names }) => ({ to, names }))).toEqual([
      { to: "src/core/brain/doctor.ts", names: [WHOLE_MODULE] },
    ]);
  });

  test("the same names bound from a different importer fail", () => {
    const report = doctorDirections(
      doctorTreeOf({
        "src/mcp/tools.ts": `import { runDoctor } from "../core/brain/doctor.ts";\nexport const tools = runDoctor;\n`,
      }),
      SYNTHETIC_BINDINGS,
    );
    expect(rejectedPairs(report)).toEqual([
      { from: "src/mcp/tools.ts", to: "src/core/brain/doctor.ts", kinds: ["value"] },
    ]);
  });

  test("a binding no import uses is reported for removal", () => {
    const report = doctorDirections(
      doctorTreeOf({ "src/cli/verbs/doctor.ts": "export const v = 1;\n" }),
      SYNTHETIC_BINDINGS,
    );
    expect(report.unusedBindings).toEqual(SYNTHETIC_BINDINGS.map(({ from, to }) => ({ from, to })));
  });

  test("an unrelated ownership reassignment that hides a pair fails the frozen doctor owner", () => {
    const files = {
      "src/core/brain/digest.ts": `import { check } from "./doctor/check.ts";\n`,
      "docs/module-catalogue.json": catalogue(
        { name: "core/text", layer: "kernel", groups: ["core/brain/similarity.ts"] },
        { name: "core/brain/policy", layer: "domain", units: ["core/brain/policy"] },
        { name: "core/rules", layer: "domain", units: ["core/brain/lifecycle"] },
        { name: "core/delivery", layer: "domain", units: ["core/brain/render"] },
        {
          name: DOCTOR_OWNER,
          layer: "domain",
          units: ["core/brain/doctor", "core/brain/health"],
          groups: ["core/brain/doctor*.ts", "core/brain/diagnostics.ts", "core/brain/digest.ts"],
        },
        { name: "cli", layer: "composition", units: ["cli"] },
        { name: "mcp", layer: "composition", units: ["mcp"] },
      ),
    };
    const tree = doctorTreeOf(files);
    expect(doctorDirections(tree, SYNTHETIC_BINDINGS).rejected).toEqual([]);
    expect(doctorOwnershipDrift(tree)).toEqual(["src/core/brain/digest.ts"]);
    expect(doctorOwnershipDrift(doctorTreeOf({}))).toEqual([]);
  });
});

/** Whether a pair is one of {@link PENDING_ISO_TIME_PAIRS}. */
function pendingIsoTimePair(pair: Pair): boolean {
  return PENDING_ISO_TIME_PAIRS.some((listed) => samePair(listed, pair));
}

/** Pairs in the order of their importers. */
function byImporter(a: Pair, b: Pair): number {
  return a.from < b.from ? -1 : a.from > b.from ? 1 : 0;
}

/** The doctor tree of the repository, read once for every test below. */
const sourceDoctorTree = doctorTree(ROOT);

describe("the doctor rule on the source tree", () => {
  const report = doctorDirections(sourceDoctorTree, DOCTOR_BINDINGS);

  test("the catalogue gives the doctor exactly the files the design names", () => {
    expect(doctorOwnershipDrift(sourceDoctorTree)).toEqual([]);
  });

  test("no file of another owner imports the doctor outside a named binding", () => {
    expect(report.rejected.filter((pair) => !pendingIsoTimePair(pair))).toEqual([]);
  });

  test("the pairs to the ISO time parser remain exactly as listed until its relocation", () => {
    expect(
      report.rejected
        .filter(pendingIsoTimePair)
        .map(({ from, to }) => ({ from, to }))
        .toSorted(byImporter),
    ).toEqual(PENDING_ISO_TIME_PAIRS.map(({ from, to }) => ({ from, to })).toSorted(byImporter));
  });

  test("every binding is used, and no import beside it names anything else", () => {
    expect(report.unusedBindings).toEqual([]);
  });

  test("the pairs to the repair driver are the bindings of its public operations alone", () => {
    expect(report.signals).toEqual([
      { from: "src/cli/brain/verbs/doctor.ts", to: REPAIR_DRIVER },
      { from: "src/mcp/brain/health-tools.ts", to: REPAIR_DRIVER },
    ]);
    expect(report.forbiddenSignals).toEqual([]);
    expect(
      sourceDoctorTree.namesOf("src/mcp/brain/health-tools.ts", REPAIR_DRIVER).map((n) => n.name),
    ).toEqual(["applyRepair"]);
  });

  test("the original and the corrected mapping give the doctor rule the same answer", () => {
    expect(
      doctorDirections(sourceDoctorTree, DOCTOR_BINDINGS, originalOwners(sourceDoctorTree)),
    ).toEqual(report);
  });

  test("no doctor file forwards the repair driver or another owner's implementation", () => {
    const forwarders = sourceDoctorTree.graph.edges.filter(
      (edge) =>
        !edge.external &&
        isPlannedDoctorFile(edge.from) &&
        !sourceDoctorTree.shims.has(edge.from) &&
        edge.forms.includes(RE_EXPORT) &&
        (edge.to === REPAIR_DRIVER || sourceDoctorTree.ownerOf(edge.to) !== DOCTOR_OWNER),
    );
    expect(forwarders.map(({ from, to }) => ({ from, to }))).toEqual([]);
  });

  test("the dormant relocation shims among the doctor's files are listed apart, and nothing imports them", () => {
    const dormant = [...sourceDoctorTree.shims.keys()].filter(isPlannedDoctorFile);
    expect(dormant).toEqual(["src/core/brain/health/edit-history.ts"]);
    const importers = sourceDoctorTree.graph.edges.filter(
      (edge) => !edge.external && dormant.includes(edge.to),
    );
    expect(importers.map(({ from, to }) => ({ from, to }))).toEqual([]);
  });

  test("none of the nine handed-over pairs is back, in any import form", () => {
    expect(HANDED_OVER_PAIRS).toHaveLength(9);
    expect(retiredPairsPresent(sourceDoctorTree.graph, HANDED_OVER_PAIRS)).toEqual([]);
  });

  test("the near-duplicate scorer imports nothing outside core/text, under either mapping", () => {
    const scorer = "src/core/brain/near-duplicate.ts";
    const targets = sourceDoctorTree.graph.edges
      .filter((edge) => !edge.external && edge.from === scorer)
      .map((edge) => sourceDoctorTree.ownerOf(edge.to));
    expect(new Set(targets)).toEqual(new Set(["core/text"]));
    const original = originalOwners(sourceDoctorTree);
    const importers = ["src/core/brain/write-advisory.ts", "src/core/brain/retire-siblings.ts"];
    expect(importers.map((path) => [sourceDoctorTree.ownerOf(path), original(scorer)])).toEqual([
      ["core/brain/notes", "core/search"],
      ["core/rules", "core/search"],
    ]);
    expect(
      importers.map((path) => [sourceDoctorTree.ownerOf(path), sourceDoctorTree.ownerOf(scorer)]),
    ).toEqual([
      ["core/brain/notes", "core/text"],
      ["core/rules", "core/text"],
    ]);
  });
});
