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
 *
 * The entry and host part (Part 2 of the same change, Decisions 1, 2 and
 * 4) closes the entry directions: no rejected pair remains at all, each
 * listed dynamic import keeps its original Y2 record and is used only
 * inside a function that does not run when its file loads, for its
 * permitted operations, and no other Y2 record is left. It holds the
 * serving door to D1, D3 and D4, keeps what loading it evaluates (static
 * imports and dynamic imports that run at load) free of the transports and
 * their heavy dependencies, and resolves every name either door exports
 * to its declaration through every hop. It bounds what storage reaches of
 * host code to the residue recorded on the base of the part and the two
 * transfers of Decision 2, each transfer to its recorded use sites, holds
 * the three liveness pairs absent, and bounds what OpenClaw reaches at run
 * time and what its Node bundle loads, in any form, and uses to the
 * inventories of Decision 2.
 *
 * The storage part (Part 3, Decisions 2 and 4) holds the sets `unit` and
 * `rest`: no file storage owns imports a domain module, in any import
 * form, under the corrected ownership of Decision 2, except the pairs
 * that wait for a prerequisite the merged base lacks, each listed with its
 * reason. A validated relocation shim's own forward is listed apart, an
 * import of a shim is judged at the file it forwards to, and a storage
 * file that forwards a domain operation is rejected where it forwards.
 * The original mapping is kept beside the corrected one, so a correction
 * cannot hide a pair it does not name.
 */

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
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
import { dynamicImportSites, loadReach, NODE_SCHEME } from "../../helpers/load-reach.ts";
import {
  boundNames,
  exportedBinding,
  moduleTarget,
  specifierTarget,
  WHOLE_MODULE,
} from "../../helpers/module-bindings.ts";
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

/** A listed dynamic import: its pair, the operations it may load and its removal condition. */
interface DecisionOnePair extends Pair {
  readonly names: ReadonlyArray<string>;
  readonly removeWhen: string;
}

/**
 * The existing literal dynamic imports Decision 1 may leave, each with the
 * operations it loads and the condition under which it is removed (design,
 * "Temporary entry dependencies").
 */
const DECISION_ONE_PAIRS: ReadonlyArray<DecisionOnePair> = [
  {
    from: DISPATCH,
    to: "src/mcp/dream-executor.ts",
    names: ["DREAM_EXECUTOR_PROFILE", "serveDreamExecutor"],
    removeWhen: "the profile and live-run executor are supplied at the same flag check",
  },
  {
    from: DISPATCH,
    to: "src/mcp/tools.ts",
    names: ["evaluateToolSurface"],
    removeWhen:
      "the selected surface can be probed in process after vault resolution without loading a server or transport",
  },
  {
    from: DISPATCH,
    to: "src/mcp/server.ts",
    names: ["MCP_ASSEMBLY", "MCPServer"],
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
  "src/mcp/dream-executor.ts":
    "export const runDream = 1; export const DREAM_EXECUTOR_PROFILE = 1; export const serveDreamExecutor = 1;",
  "src/mcp/tools.ts":
    "export const tools = 1; export type Tool = 1; export const evaluateToolSurface = 1;",
  "src/mcp/server.ts":
    "export const server = 1; export const MCP_ASSEMBLY = 1; export const MCPServer = 1;",
  "src/mcp/plain.ts": "export const plain = 1; export type Plain = 1;",
  "src/cli/c.ts": "export const c = 1; export type C = 1;",
};

/** The three listed dynamic imports, each inside a function and taking its permitted operations. */
const DYNAMIC_DISPATCH =
  `export async function executor() {\n` +
  `  const { DREAM_EXECUTOR_PROFILE, serveDreamExecutor } = await import("../mcp/dream-executor.ts");\n` +
  `  return [DREAM_EXECUTOR_PROFILE, serveDreamExecutor];\n}\n` +
  `export async function surface() {\n` +
  `  const { evaluateToolSurface } = await import("../mcp/tools.ts");\n` +
  `  return evaluateToolSurface;\n}\n` +
  `export async function assembly() {\n` +
  `  const { MCP_ASSEMBLY } = await import("../mcp/server.ts");\n` +
  `  return MCP_ASSEMBLY;\n}\n` +
  `export async function call() {\n` +
  `  const { MCPServer } = await import("../mcp/server.ts");\n` +
  `  return MCPServer;\n}\n`;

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
  /** The layer of a planned module of the catalogue. */
  readonly layerOf: (module: string | undefined) => string | undefined;
  /** The parsed source of a file under `src/`, if the graph read it. */
  readonly sourceOf: (path: string) => ts.SourceFile | null;
}

/** Read the tree below `root`: its graph, its catalogue owners, its shims and its imported names. */
function doctorTree(root: string): DoctorTree {
  const collector = new SourceFactsCollector();
  const declarations = new Map<string, ImportedName[]>();
  const sources = new Map<string, ts.SourceFile>();
  const graph = buildGraph(root, {
    visit: (path, source, text) => {
      collector.visit(path, source, text);
      if (path.startsWith(SOURCE_PREFIX)) {
        declarations.set(path, importedNames(path, source));
        sources.set(path, source);
      }
    },
  });
  const read = readCatalogue(root);
  if ("error" in read) throw new Error(`the catalogue cannot be read: ${read.error}`);
  const { moduleOf } = plannedModules(graph, read.catalogue);
  const findings: Finding[] = [];
  const shims = validateShims(root, graph, collector.facts, null, findings);
  if (findings.length > 0) throw new Error(`malformed shims: ${JSON.stringify(findings)}`);
  const layers = new Map<string, string>(
    read.catalogue.modules.map((module) => [module.name, module.layer]),
  );
  return {
    graph,
    ownerOf: (path) => moduleOf.get(path),
    shims,
    namesOf: (from, to) => (declarations.get(from) ?? []).filter((name) => name.target === to),
    layerOf: (module) => (module === undefined ? undefined : layers.get(module)),
    sourceOf: (path) => sources.get(path) ?? null,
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

// ----- Entry units and the host side of storage (decouple-storage-and-diagnostics, Part 2) ---

/** One literal dynamic import: its pair, whether it runs at load, and what it takes. */
interface DynamicUse extends Pair {
  /** It runs when its file loads, as {@link dynamicImportSites} reads it. */
  readonly eager: boolean;
  /** The names it takes, or `null` when its result is used in a way no name can be read from. */
  readonly names: ReadonlyArray<string> | null;
}

/** A load call with the parentheses and the `await` around it: what binds its result. */
function awaitedLoad(call: ts.CallExpression): ts.Node {
  let node: ts.Node = call;
  while (ts.isParenthesizedExpression(node.parent) || ts.isAwaitExpression(node.parent)) {
    node = node.parent;
  }
  return node;
}

/** What a dynamic import call takes: the names it destructures or reads, else `null`. */
function takenNames(call: ts.CallExpression): ReadonlyArray<string> | null {
  const node = awaitedLoad(call);
  const parent = node.parent;
  if (
    ts.isVariableDeclaration(parent) &&
    parent.initializer === node &&
    ts.isObjectBindingPattern(parent.name)
  ) {
    const names: string[] = [];
    for (const element of parent.name.elements) {
      const key = element.propertyName ?? element.name;
      if (element.dotDotDotToken !== undefined || !ts.isIdentifier(key)) return null;
      names.push(key.text);
    }
    return names;
  }
  if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
    const name = parent.name.text;
    return name === "then" || name === "catch" || name === "finally" ? null : [name];
  }
  return null;
}

/** Every literal dynamic import of the source file at `path`, with whether it is eager and what it takes. */
function dynamicUses(path: string, sourceOf: (path: string) => ts.SourceFile | null): DynamicUse[] {
  return dynamicImportSites(path, sourceOf).flatMap((site) => {
    const to = specifierTarget(path, site.specifier);
    return to === null ? [] : [{ from: path, to, eager: site.eager, names: takenNames(site.call) }];
  });
}

/** The entry rule of Part 2: the direction report and the checks of each listed import. */
interface EntryVerdict {
  readonly rejected: ReadonlyArray<Rejected>;
  readonly unused: ReadonlyArray<Pair>;
  /** Listed dynamic imports that run when their file loads. */
  readonly eager: ReadonlyArray<Pair>;
  /** Listed dynamic imports that take more than their permitted operations, or no readable name. */
  readonly misused: ReadonlyArray<Pair & { readonly names: ReadonlyArray<string> | null }>;
  /** Listed pairs still present without their original Y2 record. */
  readonly unrecorded: ReadonlyArray<Pair>;
  /** Y2 records of no listed pair still present: each must leave the baseline. */
  readonly staleRecords: ReadonlyArray<Pair>;
}

const CLEAN_ENTRIES: EntryVerdict = {
  rejected: [],
  unused: [],
  eager: [],
  misused: [],
  unrecorded: [],
  staleRecords: [],
};

/**
 * The entry rule over `graph`: no rejected pair, every listed pair present
 * imported only inside a function and only for its operations, its Y2
 * record kept, and no Y2 record left for a pair the list does not hold.
 */
function entryVerdict(
  graph: ModuleGraph,
  sourceOf: (path: string) => ts.SourceFile | null,
  permitted: ReadonlyArray<DecisionOnePair>,
  y2: ReadonlyArray<Pair>,
): EntryVerdict {
  const report = entryDirections(
    graph,
    permitted.map(({ from, to }) => ({ from, to })),
  );
  const present = permitted.filter((pair) => !report.unused.some((gone) => samePair(gone, pair)));
  const eager: Pair[] = [];
  const misused: Array<Pair & { readonly names: ReadonlyArray<string> | null }> = [];
  for (const pair of present) {
    const uses = sourceOf(pair.from) === null ? [] : dynamicUses(pair.from, sourceOf);
    for (const use of uses.filter((candidate) => candidate.to === pair.to)) {
      if (use.eager) eager.push({ from: use.from, to: use.to });
      if (use.names === null || use.names.some((name) => !pair.names.includes(name))) {
        misused.push({ from: use.from, to: use.to, names: use.names });
      }
    }
  }
  return {
    rejected: report.rejected,
    unused: report.unused,
    eager,
    misused,
    unrecorded: present
      .filter((pair) => !y2.some((record) => samePair(record, pair)))
      .map(({ from, to }) => ({ from, to })),
    staleRecords: y2.filter((record) => !present.some((pair) => samePair(pair, record))),
  };
}

/** The Y2 records of every partition of the baseline. */
function recordedY2Pairs(root: string): ReadonlyArray<Pair> {
  const out: Pair[] = [];
  const dir = join(root, "boundaries", "baseline");
  for (const entry of readdirSync(dir, { recursive: true }) as string[]) {
    if (!entry.endsWith(".jsonl")) continue;
    for (const line of readFileSync(join(dir, entry), "utf8").split("\n")) {
      if (line.trim() === "") continue;
      const record = JSON.parse(line) as { rule: string; file?: string; target?: string };
      if (record.rule === "Y2" && record.file !== undefined && record.target !== undefined) {
        out.push({ from: record.file, to: record.target });
      }
    }
  }
  return out.toSorted(byPair);
}

/** Pairs in the order of their importer, then their target. */
function byPair(a: Pair, b: Pair): number {
  return byImporter(a, b) || (a.to < b.to ? -1 : a.to > b.to ? 1 : 0);
}

/** The entry verdict of a synthetic tree: the Decision 1 targets beside `files`. */
function entryVerdictOf(
  files: Record<string, string>,
  permitted: ReadonlyArray<DecisionOnePair> = DECISION_ONE_PAIRS,
  y2: ReadonlyArray<Pair> = permitted.map(({ from, to }) => ({ from, to })),
): EntryVerdict {
  const all = { ...MCP_TARGETS, ...files };
  return entryVerdict(
    graphOf(all),
    (path) =>
      path in all ? ts.createSourceFile(path, all[path]!, ts.ScriptTarget.Latest, true) : null,
    permitted,
    y2,
  );
}

describe("the entry verdict on synthetic trees", () => {
  const SERVER_ONLY = DECISION_ONE_PAIRS.filter((pair) => pair.to === "src/mcp/server.ts");

  test("the three live exceptions, a smaller live subset and the empty set pass", () => {
    expect(entryVerdictOf({ [DISPATCH]: DYNAMIC_DISPATCH })).toEqual(CLEAN_ENTRIES);
    const serverOnly =
      `export async function call() {\n` +
      `  const { MCPServer } = await import("../mcp/server.ts");\n  return MCPServer;\n}\n`;
    expect(entryVerdictOf({ [DISPATCH]: serverOnly }, SERVER_ONLY)).toEqual(CLEAN_ENTRIES);
    expect(entryVerdictOf({ [DISPATCH]: "export const d = 1;" }, [])).toEqual(CLEAN_ENTRIES);
  });

  test.each([
    ["a value import", `import { plain } from "../mcp/plain.ts";`],
    ["a whole type import", `import type { Plain } from "../mcp/plain.ts";`],
    ["a type-position import", `import { type Plain } from "../mcp/plain.ts";`],
    ["a side-effect import", `import "../mcp/plain.ts";`],
    ["a re-export", `export { plain } from "../mcp/plain.ts";`],
    ["a literal dynamic import", `export const load = () => import("../mcp/plain.ts");`],
  ])("an entry file reaching another entry unit through %s is rejected", (_form, text) => {
    const fromCli = entryVerdictOf({ "src/cli/x.ts": text }, []);
    expect(fromCli.rejected.map(({ from, to }) => ({ from, to }))).toEqual([
      { from: "src/cli/x.ts", to: "src/mcp/plain.ts" },
    ]);
    const fromOpenClaw = entryVerdictOf({ "src/openclaw/x.ts": text }, []);
    expect(fromOpenClaw.rejected.map(({ from, to }) => ({ from, to }))).toEqual([
      { from: "src/openclaw/x.ts", to: "src/mcp/plain.ts" },
    ]);
    const toCli = text.replace("../mcp/plain.ts", "../cli/c.ts").replace(/Plain|plain/g, "C");
    const fromMcp = entryVerdictOf({ "src/mcp/x.ts": toCli }, []);
    expect(fromMcp.rejected.map(({ from, to }) => ({ from, to }))).toEqual([
      { from: "src/mcp/x.ts", to: "src/cli/c.ts" },
    ]);
  });

  test("a listed import that runs when dispatch loads is an eager load", () => {
    const eager = `const { MCPServer } = await import("../mcp/server.ts");\nexport const s = MCPServer;\n`;
    expect(entryVerdictOf({ [DISPATCH]: eager }, SERVER_ONLY)).toEqual({
      ...CLEAN_ENTRIES,
      eager: [{ from: DISPATCH, to: "src/mcp/server.ts" }],
    });
  });

  test.each([
    [
      "an async function expression",
      `const server = (async function () {\n` +
        `  const { MCPServer } = await import("../mcp/server.ts");\n  return MCPServer;\n})();\n` +
        `export async function call() {\n  return await server;\n}\n`,
    ],
    [
      "an arrow function",
      `const server = (async () => (await import("../mcp/server.ts")).MCPServer)();\n` +
        `export async function call() {\n  return await server;\n}\n`,
    ],
    [
      "a function declaration called by name",
      `async function loadMcpServer() {\n` +
        `  const { MCPServer } = await import("../mcp/server.ts");\n  return MCPServer;\n}\n` +
        `const server = loadMcpServer();\n` +
        `export async function call() {\n  return await server;\n}\n`,
    ],
    [
      "a const arrow called by name through apply",
      `const loadMcpServer = async () => (await import("../mcp/server.ts")).MCPServer;\n` +
        `const server = loadMcpServer.apply(undefined, []);\n` +
        `export async function call() {\n  return await server;\n}\n`,
    ],
    [
      "a function called by a function that runs at load",
      `async function loadMcpServer() {\n  return (await import("../mcp/server.ts")).MCPServer;\n}\n` +
        `function warm() {\n  return loadMcpServer();\n}\n` +
        `const server = warm();\n` +
        `export async function call() {\n  return await server;\n}\n`,
    ],
    [
      "a method of a local object",
      `const loaders = {\n  async server() {\n    return (await import("../mcp/server.ts")).MCPServer;\n  },\n};\n` +
        `const server = loaders.server();\n` +
        `export async function call() {\n  return await server;\n}\n`,
    ],
  ])("a listed import inside %s invoked when dispatch loads is an eager load", (_form, text) => {
    expect(entryVerdictOf({ [DISPATCH]: text }, SERVER_ONLY)).toEqual({
      ...CLEAN_ENTRIES,
      eager: [{ from: DISPATCH, to: "src/mcp/server.ts" }],
    });
  });

  test("a listed import inside a function that another file's function runs when dispatch loads is an eager load", () => {
    const files = {
      [DISPATCH]:
        `import { warm } from "./warm.ts";\n` +
        `export async function loadMcpServer() {\n  return (await import("../mcp/server.ts")).MCPServer;\n}\n` +
        `const server = warm();\n` +
        `export async function call() {\n  return await server;\n}\n`,
      "src/cli/warm.ts":
        `import { loadMcpServer } from "./dispatch.ts";\n` +
        `export function warm() {\n  return loadMcpServer();\n}\n`,
    };
    expect(entryVerdictOf(files, SERVER_ONLY)).toEqual({
      ...CLEAN_ENTRIES,
      eager: [{ from: DISPATCH, to: "src/mcp/server.ts" }],
    });
  });

  test("a named function called only from a deferred function, or a shadowing parameter of the same name, stays lazy", () => {
    const lazy =
      `async function loadMcpServer() {\n  return (await import("../mcp/server.ts")).MCPServer;\n}\n` +
      `export async function call() {\n  return await loadMcpServer();\n}\n` +
      `function run(loadMcpServer: () => unknown) {\n  return loadMcpServer();\n}\n` +
      `export const ran = run(() => 1);\n`;
    expect(entryVerdictOf({ [DISPATCH]: lazy }, SERVER_ONLY)).toEqual(CLEAN_ENTRIES);
  });

  test("a listed import taking another operation, or the whole module, is rejected", () => {
    const more =
      `export async function call() {\n` +
      `  const { MCPServer, server } = await import("../mcp/server.ts");\n` +
      `  return [MCPServer, server];\n}\n`;
    expect(entryVerdictOf({ [DISPATCH]: more }, SERVER_ONLY).misused).toEqual([
      { from: DISPATCH, to: "src/mcp/server.ts", names: ["MCPServer", "server"] },
    ]);
    const whole = `export async function call() {\n  return await import("../mcp/server.ts");\n}\n`;
    expect(entryVerdictOf({ [DISPATCH]: whole }, SERVER_ONLY).misused).toEqual([
      { from: DISPATCH, to: "src/mcp/server.ts", names: null },
    ]);
    const read =
      `export async function call() {\n` +
      `  return (await import("../mcp/server.ts")).MCPServer;\n}\n`;
    expect(entryVerdictOf({ [DISPATCH]: read }, SERVER_ONLY)).toEqual(CLEAN_ENTRIES);
  });

  test("an unlisted pair is rejected even with its original Y2 record, which is then stale", () => {
    const plain =
      `export async function p() {\n` +
      `  const { plain } = await import("../mcp/plain.ts");\n  return plain;\n}\n`;
    const record = { from: DISPATCH, to: "src/mcp/plain.ts" };
    const verdict = entryVerdictOf({ [DISPATCH]: plain }, [], [record]);
    expect(verdict.rejected.map(({ from, to }) => ({ from, to }))).toEqual([record]);
    expect(verdict.staleRecords).toEqual([record]);
  });

  test("a listed pair without its original Y2 record is reported", () => {
    const verdict = entryVerdictOf({ [DISPATCH]: DYNAMIC_DISPATCH }, DECISION_ONE_PAIRS, []);
    expect(verdict.unrecorded).toEqual([
      { from: DISPATCH, to: "src/mcp/dream-executor.ts" },
      { from: DISPATCH, to: "src/mcp/tools.ts" },
      { from: DISPATCH, to: "src/mcp/server.ts" },
    ]);
  });

  test("a list entry with no import left, and its record, must both leave", () => {
    const verdict = entryVerdictOf({ [DISPATCH]: "export const d = 1;" });
    expect(verdict.unused).toHaveLength(3);
    expect(verdict.staleRecords).toHaveLength(3);
  });

  test("a static or type import beside a permitted dynamic import is rejected", () => {
    const verdict = entryVerdictOf({
      [DISPATCH]: `${DYNAMIC_DISPATCH}import type { Tool } from "../mcp/tools.ts";\n`,
    });
    expect(verdict.rejected.map(({ from, to }) => ({ from, to }))).toEqual([
      { from: DISPATCH, to: "src/mcp/tools.ts" },
    ]);
  });
});

describe("the entry units on the source tree", () => {
  const tree = sourceDoctorTree;
  const verdict = entryVerdict(
    tree.graph,
    tree.sourceOf,
    DECISION_ONE_PAIRS,
    recordedY2Pairs(ROOT),
  );

  test("no rejected pair remains, and each live exception is lazy, used for its operations and recorded", () => {
    expect(verdict).toEqual(CLEAN_ENTRIES);
  });

  test("the live exceptions are exactly the three listed imports of dispatch, each with its removal condition", () => {
    expect(DECISION_ONE_PAIRS.map(({ from, to }) => `${from} -> ${to}`)).toEqual([
      "src/cli/dispatch.ts -> src/mcp/dream-executor.ts",
      "src/cli/dispatch.ts -> src/mcp/tools.ts",
      "src/cli/dispatch.ts -> src/mcp/server.ts",
    ]);
    expect(DECISION_ONE_PAIRS.every((pair) => pair.removeWhen.length > 0)).toBe(true);
    const uses = dynamicUses(DISPATCH, tree.sourceOf).filter((use) =>
      DECISION_ONE_PAIRS.some((pair) => pair.to === use.to),
    );
    expect(uses.map(({ to, names }) => `${to} ${(names ?? []).join(",")}`).toSorted()).toEqual([
      "src/mcp/dream-executor.ts DREAM_EXECUTOR_PROFILE,serveDreamExecutor",
      "src/mcp/server.ts MCPServer",
      "src/mcp/server.ts MCP_ASSEMBLY",
      "src/mcp/tools.ts evaluateToolSurface",
    ]);
  });

  test("the Y2 records left in the baseline are those of the three live exceptions alone", () => {
    expect(recordedY2Pairs(ROOT)).toEqual(
      DECISION_ONE_PAIRS.map(({ from, to }) => ({ from, to })).toSorted(byPair),
    );
  });
});

// ----- The serving door (Decision 1, "Imports and start-up cost") ---

const SERVING_DIR = "src/core/serving/";
const SERVING_DOOR = "src/core/serving/index.ts";

/** The internal leaf files that hold the lazy operations the door re-exports. */
const SERVING_LEAVES: ReadonlyArray<string> = [
  "src/core/serving/load-transports.ts",
  "src/core/serving/shared/load-shared.ts",
];

/**
 * What the serving door may not reach by static run-time imports: the
 * transports and the drain, the token lookup, the shared control, lock,
 * C library, listener, descriptor channel and watch module, the
 * configuration, the install environment, the token store, the pulse
 * watch, and the built-ins they load.
 */
const SERVING_HEAVY: ReadonlyArray<string> = [
  "src/core/serving/http.ts",
  "src/core/serving/stdio.ts",
  "src/core/serving/drain.ts",
  "src/core/serving/token-source.ts",
  "src/core/serving/shared/control.ts",
  "src/core/serving/shared/fd-channel.ts",
  "src/core/serving/shared/handed-over.ts",
  "src/core/serving/shared/libc.ts",
  "src/core/serving/shared/lock.ts",
  "src/core/serving/shared/server.ts",
  "src/core/serving/shared/watch-module.ts",
  "src/core/config.ts",
  "src/core/install/env.ts",
  "src/core/brain/secrets/token-store.ts",
  "src/core/pulse/watch.ts",
  "node:http",
  "node:net",
  "node:readline",
  "bun:ffi",
];

/** A synthetic tree's graph with the parsed source of each of its files. */
function sourcedGraphOf(files: Record<string, string>): {
  readonly graph: ModuleGraph;
  readonly sourceOf: (path: string) => ts.SourceFile | null;
} {
  const root = mkTemp(BOUNDARIES_TEMP_PREFIX);
  writeBoundariesTree(root, files);
  const sources = new Map<string, ts.SourceFile>();
  const graph = buildGraph(root, { visit: (path, source) => sources.set(path, source) });
  return { graph, sourceOf: (path) => sources.get(path) ?? null };
}

/** The statements of a door that are not a named re-export of a file of its own unit. */
function doorFaults(path: string, source: ts.SourceFile, unitDir: string): string[] {
  const faults: string[] = [];
  for (const statement of source.statements) {
    const specifier =
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteralLike(statement.moduleSpecifier)
        ? statement.moduleSpecifier.text
        : null;
    const target = specifier === null ? null : specifierTarget(path, specifier);
    const named =
      ts.isExportDeclaration(statement) &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause);
    if (target === null || !named || !target.startsWith(unitDir)) {
      faults.push(statement.getText(source).split("\n")[0]!);
    }
  }
  return faults;
}

/** A name a door exports, with the file or package that declares it. */
interface Forward {
  readonly name: string;
  /** The declaring file or package, or {@link UNRESOLVED}. */
  readonly declaredIn: string;
}

/** Where a name is declared that no file in reach declares. */
const UNRESOLVED = "(unresolved)";

/**
 * The names `door` exports that a file outside `unitDir` declares, each
 * resolved to its declaration through every hop, so that an intermediate
 * file of the unit or an alias cannot disguise forwarding.
 */
function forwardsOutside(
  door: string,
  sourceOf: (path: string) => ts.SourceFile | null,
  unitDir: string,
): Forward[] {
  const source = sourceOf(door);
  if (source === null) throw new Error(`no parsed source for the door ${door}`);
  const out: Forward[] = [];
  for (const statement of source.statements) {
    if (!ts.isExportDeclaration(statement)) continue;
    const clause = statement.exportClause;
    if (clause === undefined || !ts.isNamedExports(clause)) continue;
    for (const element of clause.elements) {
      const name = element.name.text;
      const declaredIn = exportedBinding(door, name, sourceOf)?.path ?? UNRESOLVED;
      if (!declaredIn.startsWith(unitDir)) out.push({ name, declaredIn });
    }
  }
  return out.toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

describe("the serving door on the source tree", () => {
  const tree = sourceDoctorTree;
  const graph = tree.graph;

  test("the door holds only named re-exports of files of its own unit, none a shim", () => {
    expect(doorFaults(SERVING_DOOR, tree.sourceOf(SERVING_DOOR)!, SERVING_DIR)).toEqual([]);
    const targets = graph.edges.filter((edge) => edge.from === SERVING_DOOR).map((edge) => edge.to);
    expect(targets.filter((target) => tree.shims.has(target))).toEqual([]);
  });

  test("no file of the unit imports its own door", () => {
    expect(
      graph.edges
        .filter((edge) => edge.from.startsWith(SERVING_DIR) && edge.to === SERVING_DOOR)
        .map((edge) => edge.from),
    ).toEqual([]);
  });

  test("every source file outside the unit, a relocation shim aside, imports it through the door", () => {
    const deep = graph.edges.filter(
      (edge) =>
        !edge.external &&
        !edge.from.startsWith(SERVING_DIR) &&
        edge.to.startsWith(SERVING_DIR) &&
        edge.to !== SERVING_DOOR &&
        !tree.shims.has(edge.from),
    );
    expect(deep.map(({ from, to }) => ({ from, to }))).toEqual([]);
  });

  test("loading the door reaches no transport and none of their heavy dependencies", () => {
    const reached = loadReach(graph, SERVING_DOOR, tree.sourceOf);
    // The walk saw the door's own targets: a blind walk fails here.
    expect(reached.has("src/core/serving/shared-socket.ts")).toBe(true);
    expect(SERVING_HEAVY.filter((heavy) => reached.has(heavy))).toEqual([]);
  });

  test("each lazy operation is a literal dynamic import inside a function, and the leaves import nothing statically", () => {
    for (const leaf of SERVING_LEAVES) {
      const uses = dynamicUses(leaf, tree.sourceOf);
      expect(uses.length).toBeGreaterThan(0);
      expect(uses.filter((use) => use.eager)).toEqual([]);
      expect(
        graph.edges.filter((edge) => edge.from === leaf && edge.kinds.includes("value")),
      ).toEqual([]);
    }
  });

  test("the serving door forwards nothing another unit declares, through any number of hops", () => {
    expect(forwardsOutside(SERVING_DOOR, tree.sourceOf, SERVING_DIR)).toEqual([]);
  });

  test("the MCP door re-exports files of MCP, and forwards only the pending JSON-RPC facts through them", () => {
    expect(doorFaults(MCP_DOOR, tree.sourceOf(MCP_DOOR)!, MCP_DIR)).toEqual([]);
    expect(forwardsOutside(MCP_DOOR, tree.sourceOf, MCP_DIR)).toEqual([
      ...MCP_DOOR_PENDING_FORWARDS,
    ]);
  });
});

const MCP_DIR = "src/mcp/";
const MCP_DOOR = "src/mcp/index.ts";

/** Where the serving unit declares the JSON-RPC facts. */
const JSON_RPC_FACTS = "src/core/serving/json-rpc.ts";

/**
 * The names the MCP door still forwards from another unit, as `main`
 * forwarded them before the change (finding 39 of the change's review,
 * task 2.3): the JSON-RPC facts of the serving unit, which reach the door
 * through `src/mcp/protocol.ts` and `src/mcp/server.ts`, and the agent
 * placeholder values of `core/agent-identity.ts`, which reach it through
 * `src/mcp/tools.ts`. The list may shrink and never grow.
 */
const MCP_DOOR_PENDING_FORWARDS: ReadonlyArray<Forward> = [
  { name: "INTERNAL_ERROR", declaredIn: JSON_RPC_FACTS },
  { name: "INVALID_PARAMS", declaredIn: JSON_RPC_FACTS },
  { name: "INVALID_REQUEST", declaredIn: JSON_RPC_FACTS },
  { name: "JSONRPC_VERSION", declaredIn: JSON_RPC_FACTS },
  { name: "JsonRpcNotification", declaredIn: JSON_RPC_FACTS },
  { name: "JsonRpcRequest", declaredIn: JSON_RPC_FACTS },
  { name: "JsonRpcResponse", declaredIn: JSON_RPC_FACTS },
  { name: "METHOD_NOT_FOUND", declaredIn: JSON_RPC_FACTS },
  { name: "PARSE_ERROR", declaredIn: JSON_RPC_FACTS },
  { name: "PLACEHOLDER_AGENT_VALUES", declaredIn: "src/core/agent-identity.ts" },
];

/** The parsed source of `text`, as the file at `path`. */
function parse(path: string, text: string): ts.SourceFile {
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
}

describe("the door rules on synthetic trees", () => {
  test("a named re-export of an own file passes; a local declaration, an export star or another unit's file fails", () => {
    const good = `export { a } from "./a.ts";\nexport type { B } from "./b.ts";\n`;
    expect(doorFaults(SERVING_DOOR, parse(SERVING_DOOR, good), SERVING_DIR)).toEqual([]);
    const bad =
      `export const local = 1;\nexport * from "./a.ts";\n` +
      `export { c } from "../config.ts";\nexport { h } from "./http.ts";\n`;
    expect(doorFaults(SERVING_DOOR, parse(SERVING_DOOR, bad), SERVING_DIR)).toEqual([
      "export const local = 1;",
      `export * from "./a.ts";`,
      `export { c } from "../config.ts";`,
    ]);
  });

  test("a static path to a heavy file through a light one is found; a deferred dynamic or type import is not followed", () => {
    const lazy = sourcedGraphOf({
      "src/core/serving/index.ts": `export { light } from "./light.ts";\n`,
      "src/core/serving/light.ts":
        `import type { H } from "./http.ts";\n` +
        `export const light = async () => (await import("./http.ts")).h;\nexport type L = H;\n`,
      "src/core/serving/http.ts": `import "node:http";\nexport const h = 1;\nexport type H = 1;\n`,
    });
    expect(loadReach(lazy.graph, SERVING_DOOR, lazy.sourceOf).has("src/core/serving/http.ts")).toBe(
      false,
    );
    const eager = sourcedGraphOf({
      "src/core/serving/index.ts": `export { light } from "./light.ts";\n`,
      "src/core/serving/light.ts": `import { h } from "./http.ts";\nexport const light = h;\n`,
      "src/core/serving/http.ts": `import "node:http";\nexport const h = 1;\n`,
    });
    const reached = loadReach(eager.graph, SERVING_DOOR, eager.sourceOf);
    expect([reached.has("src/core/serving/http.ts"), reached.has("node:http")]).toEqual([
      true,
      true,
    ]);
  });

  test.each([
    [
      "a top-level dynamic import of a built-in",
      `void import("node:net");\nexport const light = 1;\n`,
    ],
    [
      "a top-level dynamic import of a built-in spelled without the scheme",
      `void import("net");\nexport const light = 1;\n`,
    ],
    [
      "a static import of a built-in spelled without the scheme",
      `import "net";\nexport const light = 1;\n`,
    ],
    [
      "an immediately invoked function",
      `export const light = (async () => (await import("node:net")).connect)();\n`,
    ],
    [
      "a function invoked through call",
      `(function () {\n  void import("node:net");\n}).call(undefined);\nexport const light = 1;\n`,
    ],
    [
      "a function declaration called by name",
      `function warmNet(): void {\n  void import("node:net");\n}\nwarmNet();\nexport const light = 1;\n`,
    ],
    [
      "a const arrow called by name",
      `const warmNet = () => import("node:net");\nexport const light = warmNet();\n`,
    ],
    [
      "a class constructed by name",
      `class Warm {\n  constructor() {\n    void import("node:net");\n  }\n}\nexport const light = new Warm();\n`,
    ],
  ])("a dynamic import that runs when a reached file loads is found: %s", (_form, light) => {
    const tree = sourcedGraphOf({
      "src/core/serving/index.ts": `export { light } from "./light.ts";\n`,
      "src/core/serving/light.ts": light,
    });
    expect(loadReach(tree.graph, SERVING_DOOR, tree.sourceOf).has("node:net")).toBe(true);
  });

  test.each([
    ["a function called by name", `import { warmNet } from "./warm.ts";\nwarmNet();\n`],
    ["a function under an alias", `import { warmNet as heat } from "./warm.ts";\nheat();\n`],
    [
      "a function bound to a local name",
      `import { warmNet } from "./warm.ts";\nconst heat = warmNet;\nheat();\n`,
    ],
    ["a function through a re-export", `import { heat } from "./relay.ts";\nheat();\n`],
    ["a default export", `import warm from "./warm.ts";\nwarm();\n`],
    ["a member of a namespace import", `import * as warm from "./warm.ts";\nwarm.warmNet();\n`],
    ["a method of an exported object", `import { warmer } from "./warm.ts";\nwarmer.net();\n`],
    ["a class constructed by name", `import { Warm } from "./warm.ts";\nvoid new Warm();\n`],
  ])(
    "a dynamic import in a function another reached file exports, run at load, is found: %s",
    (_form, call) => {
      const tree = sourcedGraphOf({
        "src/core/serving/index.ts": `export { light } from "./light.ts";\n`,
        "src/core/serving/light.ts": `${call}export const light = 1;\n`,
        "src/core/serving/relay.ts": `export { warmNet as heat } from "./warm.ts";\n`,
        "src/core/serving/warm.ts":
          `export function warmNet(): void {\n  void import("node:net");\n}\n` +
          `export default warmNet;\nexport const warmer = { net: warmNet };\n` +
          `export class Warm {\n  constructor() {\n    warmNet();\n  }\n}\n`,
      });
      expect(loadReach(tree.graph, SERVING_DOOR, tree.sourceOf).has("node:net")).toBe(true);
    },
  );

  test.each([
    [
      "a method of a local object",
      `const warm = { net(): void { void import("node:net"); } };\nwarm.net();\n`,
    ],
    [
      "a static method of a local class",
      `class Warm {\n  static net(): void {\n    void import("node:net");\n  }\n}\nWarm.net();\n`,
    ],
    [
      "a method of a local object named call",
      `const warm = { call(): void { void import("node:net"); } };\nwarm.call();\n`,
    ],
    [
      "a static method of a local class named apply",
      `class Warm {\n  static apply(): void {\n    void import("node:net");\n  }\n}\nWarm.apply();\n`,
    ],
  ])("a dynamic import in a method called at load is found: %s", (_form, light) => {
    const tree = sourcedGraphOf({
      "src/core/serving/index.ts": `export { light } from "./light.ts";\n`,
      "src/core/serving/light.ts": `${light}export const light = 1;\n`,
    });
    expect(loadReach(tree.graph, SERVING_DOOR, tree.sourceOf).has("node:net")).toBe(true);
  });

  test("a function another reached file exports, called only inside a function, is not run at load", () => {
    const tree = sourcedGraphOf({
      "src/core/serving/index.ts": `export { light } from "./light.ts";\n`,
      "src/core/serving/light.ts":
        `import { warmNet } from "./warm.ts";\nimport * as warm from "./warm.ts";\n` +
        `export const light = (): void => {\n  warmNet();\n  warm.warmNet();\n};\n`,
      "src/core/serving/warm.ts": `export function warmNet(): void {\n  void import("node:net");\n}\n`,
    });
    const reached = loadReach(tree.graph, SERVING_DOOR, tree.sourceOf);
    // The walk reached the exporting file: a blind walk fails here.
    expect([reached.has("src/core/serving/warm.ts"), reached.has("node:net")]).toEqual([
      true,
      false,
    ]);
  });

  test("a forward through a second hop, an imported binding or an alias is resolved to its declaration", () => {
    const files: Record<string, string> = {
      [MCP_DOOR]: `export { own, alias as renamed, hop, bound } from "./a.ts";\n`,
      "src/mcp/a.ts":
        `export const own = 1;\nconst local = 2;\nexport { local as alias };\n` +
        `export { hop } from "./b.ts";\nimport { x as bound } from "../core/x.ts";\nexport { bound };\n`,
      "src/mcp/b.ts": `export { hop } from "../core/serving/index.ts";\n`,
      [SERVING_DOOR]: `export { hop } from "./hop.ts";\n`,
      "src/core/serving/hop.ts": `export const hop = 1;\n`,
      "src/core/x.ts": `export function x() {}\n`,
    };
    const sourceOf = (path: string): ts.SourceFile | null =>
      path in files ? parse(path, files[path]!) : null;
    // The first hop stays inside MCP, so the shape of the door alone passes.
    expect(doorFaults(MCP_DOOR, sourceOf(MCP_DOOR)!, MCP_DIR)).toEqual([]);
    expect(forwardsOutside(MCP_DOOR, sourceOf, MCP_DIR)).toEqual([
      { name: "bound", declaredIn: "src/core/x.ts" },
      { name: "hop", declaredIn: "src/core/serving/hop.ts" },
    ]);
  });

  test("a destructured export is declared where it is written, and a parenthesized default forward is followed", () => {
    const files: Record<string, string> = {
      [MCP_DOOR]: `export { label, tags, default as forwarded } from "./a.ts";\n`,
      "src/mcp/a.ts":
        `export const { label } = { label: "light" };\nexport const [, tags] = [0, ["a"]];\n` +
        `import x from "../core/x.ts";\nexport default (x);\n`,
      "src/core/x.ts": `export default function x() {}\n`,
    };
    const sourceOf = (path: string): ts.SourceFile | null =>
      path in files ? parse(path, files[path]!) : null;
    expect(forwardsOutside(MCP_DOOR, sourceOf, MCP_DIR)).toEqual([
      { name: "forwarded", declaredIn: "src/core/x.ts" },
    ]);
  });
});

// ----- The host side of storage (Decision 2, "Liveness and temporary host dependencies") ---

/** A storage import of host code: its pair and the names it takes. */
interface HostPair extends Pair {
  readonly names: ReadonlyArray<string>;
}

/**
 * The planned storage owner of the catalogue: the row whose working name
 * `core/store` the store door fixed as `core/store-engine`, keeping its
 * old feeds.
 */
const STORAGE_OWNER = "core/store-engine";

/**
 * The storage host residue on the base of Part 2, recorded by importer,
 * target and imported names: every pair from a file `STORAGE_OWNER` owns to
 * a file of a host module (the set `host` of the design measurement),
 * without the two transfers below. Written relative to `src/`. It may
 * shrink and never grow.
 */
const HOST_RESIDUE: ReadonlyArray<HostPair> = [
  {
    from: "core/brain/idempotency-ledger.ts",
    to: "core/platform-dirs.ts",
    names: ["processDirsEnv"],
  },
  {
    from: "core/brain/init-store.ts",
    to: "core/config.ts",
    names: [
      "isUsableLocalDeviceId",
      "readDeviceId",
      "resolveAgentName",
      "resolveDeviceId",
      "resolveVault",
    ],
  },
  { from: "core/brain/ledger-shards.ts", to: "core/config.ts", names: ["resolveDeviceId"] },
  { from: "core/brain/log.ts", to: "core/config.ts", names: ["isValidDeviceId"] },
  {
    from: "core/brain/shared-namespace.ts",
    to: "core/config.ts",
    names: ["resolveSharedNamespace"],
  },
  {
    from: "core/migration-gate.ts",
    to: "core/platform-dirs.ts",
    names: ["PlatformDirsEnv", "processDirsEnv", "stateRootDir"],
  },
  { from: "core/reliability/audit.ts", to: "core/config.ts", names: ["resolveVault"] },
  {
    from: "core/reliability/command-bridge.ts",
    to: "core/runtime/connection-context.ts",
    names: ["callerSpawnCwd"],
  },
  {
    from: "core/state/layout.ts",
    to: "core/platform-dirs.ts",
    names: ["noVaultRoot", "processDirsEnv"],
  },
  {
    from: "core/store/content-write-gates.ts",
    to: "core/platform-dirs.ts",
    names: ["noVaultRoot"],
  },
  { from: "core/store/device-retirement.ts", to: "core/config.ts", names: ["isValidDeviceId"] },
  { from: "core/store/device-roster.ts", to: "core/config.ts", names: ["isValidDeviceId"] },
  { from: "core/store/device-state-scan.ts", to: "core/config.ts", names: ["isValidDeviceId"] },
  {
    from: "core/store/dual-write.ts",
    to: "core/config.ts",
    names: ["resolveAgentName", "resolveStoreDualWrite"],
  },
  { from: "core/store/envelope.ts", to: "core/config.ts", names: ["isValidDeviceId"] },
  {
    from: "core/store/fresh-switch.ts",
    to: "core/config.ts",
    names: ["readDeviceId", "resolveAgentName"],
  },
  {
    from: "core/store/held-ledger.ts",
    to: "core/platform-dirs.ts",
    names: ["PlatformDirsEnv", "processDirsEnv"],
  },
  {
    from: "core/store/lane-fold-cache.ts",
    to: "core/platform-dirs.ts",
    names: ["processDirsEnv", "stateRootDir"],
  },
  { from: "core/store/lane-pages.ts", to: "core/platform-dirs.ts", names: ["noVaultRoot"] },
  { from: "core/store/migration-availability.ts", to: "core/config.ts", names: ["readDeviceId"] },
  { from: "core/store/reader.ts", to: "core/config.ts", names: ["isValidDeviceId"] },
  { from: "core/store/reference-privacy.ts", to: "core/platform-dirs.ts", names: ["noVaultRoot"] },
  { from: "core/store/seen-shards.ts", to: "core/platform-dirs.ts", names: ["processDirsEnv"] },
  {
    from: "core/store/shard-list.ts",
    to: "core/config.ts",
    names: ["isValidDeviceId", "isWindowsReservedDeviceId"],
  },
  { from: "core/store/store-identity.ts", to: "core/platform-dirs.ts", names: ["processDirsEnv"] },
  {
    from: "core/store/store-location.ts",
    to: "core/config.ts",
    names: ["defaultConfigPath", "discoverConfig", "resolveVault"],
  },
  {
    from: "core/store/store-only.ts",
    to: "core/config.ts",
    names: ["readDeviceId", "resolveVault"],
  },
  { from: "core/store/store-only.ts", to: "core/platform-dirs.ts", names: ["processDirsEnv"] },
  { from: "core/store/store-open.ts", to: "core/config.ts", names: ["isUsableLocalDeviceId"] },
  {
    from: "core/store/store-open.ts",
    to: "core/platform-dirs.ts",
    names: ["PlatformDirsEnv", "processDirsEnv"],
  },
  {
    from: "core/store/store-paths.ts",
    to: "core/config.ts",
    names: ["defaultConfigPath", "discoverConfig", "isValidDeviceId", "resolveVault"],
  },
  {
    from: "core/store/store-paths.ts",
    to: "core/platform-dirs.ts",
    names: ["APP_DIR_NAME", "PlatformDirsEnv", "dataBaseDir", "processDirsEnv", "stateBaseDir"],
  },
  {
    from: "core/store/store-relocation.ts",
    to: "core/config.ts",
    names: ["readDeviceId", "resolveVault"],
  },
  {
    from: "core/store/store-relocation.ts",
    to: "core/platform-dirs.ts",
    names: ["processDirsEnv"],
  },
  {
    from: "core/store/store-status.ts",
    to: "core/config.ts",
    names: ["ConfigReadError", "readDeviceId"],
  },
  { from: "core/store/store-write.ts", to: "core/config.ts", names: ["resolveDeviceId"] },
  {
    from: "core/store/store-write.ts",
    to: "core/platform-dirs.ts",
    names: ["noVaultRoot", "processDirsEnv"],
  },
  { from: "core/store/vault-of-store.ts", to: "core/platform-dirs.ts", names: ["noVaultRoot"] },
  {
    from: "core/store/verified-prefixes.ts",
    to: "core/platform-dirs.ts",
    names: ["processDirsEnv"],
  },
  { from: "core/vault-adapter/vault-binding.ts", to: "core/config.ts", names: ["readDeviceId"] },
  {
    from: "core/vault-adapter/vault-binding.ts",
    to: "core/platform-dirs.ts",
    names: ["processDirsEnv"],
  },
];

/**
 * A bounded transfer: its pair, the names it takes and where its importer
 * uses them, as {@link bindingSites} reads them, the uses of a declaration
 * that carries them included, so that a further call or a forward of an
 * already imported probe, directly or through its carrier, is a new use.
 */
interface HostTransfer extends HostPair {
  readonly sites: ReadonlyArray<string>;
}

/** Where the process lock and the migration gate hand both probes to the storage decisions. */
const PROBES_SITE = "HOLDER_PROBES";

/** Between the site of a carrier and the site of each use of it. */
const CARRIED_IN = " in ";
/** Between a site and the callee a reference there is handed to as an argument. */
const HANDED_TO = " -> ";
/** The use site of a carrier whose own declaration is exported. */
const EXPORTED_SITE = "(exported)";

/** The site of a reference handed to `callee` as an argument inside `site`. */
function handedTo(site: string, callee: string): string {
  return `${site}${HANDED_TO}${callee}`;
}

/** The site of a use, at `use`, of the carrier declared at `carrier`. */
function carriedIn(carrier: string, use: string): string {
  return `${carrier}${CARRIED_IN}${use}`;
}

/** The one use of the lock's probes: handed to the storage judgement of a holder. */
const LOCK_PROBES_USE = carriedIn(PROBES_SITE, handedTo("abandoned", "holderLiveness"));
/** The one use of the gate's probes: handed to the storage judgement of the gate holder. */
const GATE_PROBES_USE = carriedIn(PROBES_SITE, handedTo("refusalHolder", "gateHolderLiveness"));

/**
 * The two bounded transfers of Decision 2: the process lock and the
 * migration gate supply the existing signal and start-identity probes to
 * the storage decisions, the lock also reading its own start identity
 * once per process, and the protected publication of state takes the
 * owner protection. Each ends when its host operation is injected, before
 * `core/store` is declared.
 */
const HOST_TRANSFERS: ReadonlyArray<HostTransfer & { readonly purpose: "lock" | "acl" }> = [
  {
    from: "core/store/process-lock.ts",
    to: "core/runtime/process-alive.ts",
    names: ["processAlive"],
    sites: [PROBES_SITE, LOCK_PROBES_USE],
    purpose: "lock",
  },
  {
    from: "core/store/process-lock.ts",
    to: "core/runtime/process-identity.ts",
    names: ["processStartIdentity"],
    sites: [PROBES_SITE, LOCK_PROBES_USE, "selfIdentity"],
    purpose: "lock",
  },
  {
    from: "core/migration-gate.ts",
    to: "core/runtime/process-alive.ts",
    names: ["processAlive"],
    sites: [PROBES_SITE, GATE_PROBES_USE],
    purpose: "lock",
  },
  {
    from: "core/migration-gate.ts",
    to: "core/runtime/process-identity.ts",
    names: ["processStartIdentity"],
    sites: [PROBES_SITE, GATE_PROBES_USE],
    purpose: "lock",
  },
  {
    from: "core/state/state-moves.ts",
    to: "core/runtime/owner-acl.ts",
    names: ["restrictToOwner"],
    sites: ["mkdirOwnerOnly"],
    purpose: "acl",
  },
];

/**
 * The three liveness pairs Part 2 removes (design Decision 2), written
 * relative to `src/` like {@link RETIRED_PAIRS}, and the two files whose
 * split removed them.
 */
const LIVENESS_PAIRS: ReadonlyArray<Pair> = [
  { from: "core/store/process-lock.ts", to: "core/store-migration/holder-liveness.ts" },
  { from: "core/store/process-lock.ts", to: "core/store-migration/process-identity.ts" },
  { from: "core/migration-gate.ts", to: "core/store-migration/holder-liveness.ts" },
];
const SPLIT_LIVENESS_FILES: ReadonlyArray<string> = [
  "src/core/store-migration/holder-liveness.ts",
  "src/core/store-migration/process-identity.ts",
];

interface HostVerdict {
  /** Storage pairs to host code outside the record, or taking a name the record does not hold. */
  readonly extra: ReadonlyArray<HostPair>;
  /** Transfers no import uses any more: each must leave the list. */
  readonly unusedTransfers: ReadonlyArray<Pair>;
  /** Transfers whose importer uses what they take at other sites than recorded. */
  readonly movedUses: ReadonlyArray<Pair & { readonly sites: ReadonlyArray<string> }>;
}

/** The site of a reference outside every named top-level declaration. */
const TOP_LEVEL_SITE = "(top level)";
/** The site of each name a file re-exports from a module. */
const RE_EXPORT_SITE = "(re-export)";

/**
 * A top-level declaration of a file: the site of the references inside
 * it, the node that holds them, and the name it declares when it carries
 * a value it may hand on, a class or a variable not bound to a function.
 */
interface TopLevel {
  readonly site: string;
  readonly node: ts.Node;
  readonly carrier: ts.Identifier | null;
  readonly exported: boolean;
}

/** Whether `declaration` binds a function, which only runs where it is called. */
function bindsFunction(declaration: ts.VariableDeclaration): boolean {
  let value = declaration.initializer;
  while (value !== undefined && (ts.isParenthesizedExpression(value) || ts.isAsExpression(value))) {
    value = value.expression;
  }
  return value !== undefined && (ts.isArrowFunction(value) || ts.isFunctionExpression(value));
}

/** Whether `statement` carries the `export` modifier. */
function isExported(statement: ts.Statement): boolean {
  return (
    ts.canHaveModifiers(statement) &&
    (ts.getModifiers(statement) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    )
  );
}

/** The top-level declarations of `source`, its imports aside, one per declared name. */
function topLevels(source: ts.SourceFile): TopLevel[] {
  const out: TopLevel[] = [];
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) continue;
    const exported = isExported(statement);
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const name = declaration.name;
        const carrier = ts.isIdentifier(name) && !bindsFunction(declaration) ? name : null;
        out.push({ site: name.getText(source), node: declaration, carrier, exported });
      }
    } else if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      const carrier = ts.isClassDeclaration(statement) ? statement.name : null;
      out.push({ site: statement.name.text, node: statement, carrier, exported });
    } else {
      out.push({ site: TOP_LEVEL_SITE, node: statement, carrier: null, exported: false });
    }
  }
  return out;
}

/** Whether `node` names a binding, not a property, a member or a qualified part. */
function isBindingReference(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.expression === node;
  if (ts.isQualifiedName(parent)) return parent.left === node;
  return !(
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isPropertySignature(parent)) &&
    parent.name === node
  );
}

/** The site of `reference` inside `site`, naming the callee it is handed to as an argument. */
function useSite(reference: ts.Identifier, site: string, source: ts.SourceFile): string {
  let node: ts.Node = reference;
  while (ts.isParenthesizedExpression(node.parent)) node = node.parent;
  const call = node.parent;
  const handed =
    (ts.isCallExpression(call) || ts.isNewExpression(call)) &&
    (call.arguments ?? []).some((argument) => argument === node);
  return handed ? handedTo(site, call.expression.getText(source)) : site;
}

/** The site of each reference to one of `names` inside `top`, its own declared name aside. */
function referenceSites(
  top: TopLevel,
  names: ReadonlySet<string>,
  source: ts.SourceFile,
): string[] {
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      node !== top.carrier &&
      ts.isIdentifier(node) &&
      names.has(node.text) &&
      isBindingReference(node)
    ) {
      out.push(useSite(node, top.site, source));
    }
    ts.forEachChild(node, visit);
  };
  visit(top.node);
  return out;
}

/**
 * Where the file at `path` uses what it takes from `to`: the top-level
 * declaration that holds each reference to a binding imported from `to`,
 * once per reference, with the callee when the reference is handed to a
 * call, and {@link RE_EXPORT_SITE} once per name it re-exports from `to`.
 * A declaration that carries such a binding, a class or a variable not
 * bound to a function, has its own uses read the same way, each as
 * {@link carriedIn} its site, and its export as {@link EXPORTED_SITE},
 * through any number of carriers. Sorted.
 */
function bindingSites(path: string, source: ts.SourceFile, to: string): string[] {
  const locals = new Set<string>();
  const sites: string[] = [];
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
    if (moduleTarget(path, statement.moduleSpecifier) !== to) continue;
    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      const count = clause !== undefined && ts.isNamedExports(clause) ? clause.elements.length : 1;
      sites.push(...Array.from({ length: count }, () => RE_EXPORT_SITE));
      continue;
    }
    const clause = statement.importClause;
    if (clause?.name !== undefined) locals.add(clause.name.text);
    const bindings = clause?.namedBindings;
    if (bindings === undefined) continue;
    if (ts.isNamespaceImport(bindings)) locals.add(bindings.name.text);
    else for (const element of bindings.elements) locals.add(element.name.text);
  }
  const tops = topLevels(source);
  const followed = new Set<ts.Identifier>();
  const follow = (names: ReadonlySet<string>, prefix: string): void => {
    for (const top of tops) {
      const found = referenceSites(top, names, source);
      sites.push(...found.map((site) => `${prefix}${site}`));
      if (found.length === 0 || top.carrier === null || followed.has(top.carrier)) continue;
      followed.add(top.carrier);
      const carried = `${prefix}${top.site}`;
      if (top.exported) sites.push(carriedIn(carried, EXPORTED_SITE));
      follow(new Set([top.carrier.text]), `${carried}${CARRIED_IN}`);
    }
  };
  follow(locals, "");
  return sites.toSorted();
}

/** `pair` with both paths taken from below `src/` to the repository root. */
function hostUnderSource<T extends HostPair>(pair: T): T {
  return { ...pair, ...underSource(pair) };
}

/**
 * The storage host rule over `tree`: every pair from a file `STORAGE_OWNER`
 * owns to a file of a host module, after following a validated shim, is
 * one of `residue` or `transfers` and takes only the names recorded for it.
 */
function storageHostVerdict(
  tree: DoctorTree,
  residue: ReadonlyArray<HostPair>,
  transfers: ReadonlyArray<HostTransfer>,
): HostVerdict {
  const allowed = [...residue, ...transfers].map(hostUnderSource);
  const extra: HostPair[] = [];
  const used: Pair[] = [];
  for (const edge of tree.graph.edges) {
    if (edge.external || tree.shims.has(edge.from)) continue;
    const effective = tree.shims.get(edge.to) ?? edge.to;
    if (tree.ownerOf(edge.from) !== STORAGE_OWNER) continue;
    if (tree.layerOf(tree.ownerOf(effective)) !== "host") continue;
    const names = [
      ...new Set(tree.namesOf(edge.from, edge.to).map((name) => name.name)),
    ].toSorted();
    const record = allowed.find((pair) => pair.from === edge.from && pair.to === effective);
    if (record === undefined || names.some((name) => !record.names.includes(name))) {
      extra.push({ from: edge.from, to: effective, names });
      continue;
    }
    used.push({ from: edge.from, to: effective });
  }
  const unusedTransfers = transfers
    .map(hostUnderSource)
    .filter((pair) => !used.some((seen) => samePair(seen, pair)))
    .map(({ from, to }) => ({ from, to }));
  const movedUses: Array<Pair & { readonly sites: ReadonlyArray<string> }> = [];
  for (const transfer of transfers.map(hostUnderSource)) {
    if (!used.some((seen) => samePair(seen, transfer))) continue;
    const source = tree.sourceOf(transfer.from);
    if (source === null) throw new Error(`no parsed source for the transfer ${transfer.from}`);
    const sites = bindingSites(transfer.from, source, transfer.to);
    if (!sameList(sites, transfer.sites.toSorted())) {
      movedUses.push({ from: transfer.from, to: transfer.to, sites });
    }
  }
  return { extra, unusedTransfers, movedUses };
}

const HOST_CATALOGUE = catalogue(
  {
    name: STORAGE_OWNER,
    layer: "storage",
    units: ["core/store", "core/state"],
    groups: ["core/migration-gate.ts"],
  },
  { name: "core/pulse", layer: "domain", units: ["core/pulse"] },
  { name: "core/machine", layer: "host", units: ["core/runtime"], groups: ["core/config.ts"] },
);

/** The imports of the synthetic process lock. */
const LOCK_IMPORTS =
  `import { processAlive } from "../runtime/process-alive.ts";\n` +
  `import { processStartIdentity } from "../runtime/process-identity.ts";\n`;
/** Its two probes, held by one carrier. */
const LOCK_PROBES = `const probes = { alive: processAlive, identity: processStartIdentity };\n`;
/** Its storage judgement. */
const LOCK_LIVENESS = `function liveness(pid: number, given: object) {\n  return [pid, given];\n}\n`;
/** The one place it hands the carrier to the judgement. */
const LOCK_JUDGE = `export function judge(pid: number) {\n  return liveness(pid, probes);\n}\n`;
/** Where the synthetic lock uses its carrier. */
const SYNTHETIC_LOCK_USE = carriedIn("probes", handedTo("judge", "liveness"));

/** A storage tree with a recorded residue, the lock and ACL transfers and a domain caller. */
const HOST_FILES: Record<string, string> = {
  "docs/module-catalogue.json": HOST_CATALOGUE,
  "src/core/config.ts": `export const isValidDeviceId = 1;\nexport const resolveDeviceId = 1;\n`,
  "src/core/runtime/process-alive.ts": `export const processAlive = 1;\n`,
  "src/core/runtime/process-identity.ts": `export const processStartIdentity = 1;\n`,
  "src/core/runtime/owner-acl.ts": `export const restrictToOwner = 1;\n`,
  "src/core/store/reader.ts": `import { isValidDeviceId } from "../config.ts";\nexport const r = isValidDeviceId;\n`,
  "src/core/store/writer.ts": `import { resolveDeviceId } from "../config.ts";\nexport const w = resolveDeviceId;\n`,
  "src/core/store/process-lock.ts": LOCK_IMPORTS + LOCK_PROBES + LOCK_LIVENESS + LOCK_JUDGE,
  "src/core/state/state-moves.ts":
    `import { restrictToOwner } from "../runtime/owner-acl.ts";\n` +
    `export function m() {\n  return restrictToOwner;\n}\n`,
  "src/core/pulse/trigger.ts":
    `import { processAlive } from "../runtime/process-alive.ts";\n` +
    `export const t = processAlive;\n`,
};

const SYNTHETIC_RESIDUE: ReadonlyArray<HostPair> = [
  { from: "core/store/reader.ts", to: "core/config.ts", names: ["isValidDeviceId"] },
  { from: "core/store/writer.ts", to: "core/config.ts", names: ["resolveDeviceId"] },
];
const SYNTHETIC_TRANSFERS: ReadonlyArray<HostTransfer> = [
  {
    from: "core/store/process-lock.ts",
    to: "core/runtime/process-alive.ts",
    names: ["processAlive"],
    sites: ["probes", SYNTHETIC_LOCK_USE],
  },
  {
    from: "core/store/process-lock.ts",
    to: "core/runtime/process-identity.ts",
    names: ["processStartIdentity"],
    sites: ["probes", SYNTHETIC_LOCK_USE],
  },
  {
    from: "core/state/state-moves.ts",
    to: "core/runtime/owner-acl.ts",
    names: ["restrictToOwner"],
    sites: ["m"],
  },
];

function hostTreeOf(changes: Record<string, string>): DoctorTree {
  const root = mkTemp(BOUNDARIES_TEMP_PREFIX);
  writeBoundariesTree(root, { ...HOST_FILES, ...changes });
  return doctorTree(root);
}

const NO_HOST_FAULT: HostVerdict = { extra: [], unusedTransfers: [], movedUses: [] };

describe("the storage host rule on synthetic trees", () => {
  test("the recorded residue and the two transfers pass, and so does a residue one pair smaller", () => {
    expect(storageHostVerdict(hostTreeOf({}), SYNTHETIC_RESIDUE, SYNTHETIC_TRANSFERS)).toEqual(
      NO_HOST_FAULT,
    );
    const smaller = hostTreeOf({ "src/core/store/writer.ts": `export const w = 1;\n` });
    expect(storageHostVerdict(smaller, SYNTHETIC_RESIDUE, SYNTHETIC_TRANSFERS)).toEqual(
      NO_HOST_FAULT,
    );
  });

  test("an additional host pair from storage fails, though a domain caller of the same probe passes", () => {
    const tree = hostTreeOf({
      "src/core/store/appender.ts":
        `import { processAlive } from "../runtime/process-alive.ts";\n` +
        `export const a = processAlive;\n`,
    });
    expect(storageHostVerdict(tree, SYNTHETIC_RESIDUE, SYNTHETIC_TRANSFERS).extra).toEqual([
      {
        from: "src/core/store/appender.ts",
        to: "src/core/runtime/process-alive.ts",
        names: ["processAlive"],
      },
    ]);
  });

  test("a recorded pair taking another observation fails", () => {
    const tree = hostTreeOf({
      "src/core/store/reader.ts":
        `import { isValidDeviceId, resolveDeviceId } from "../config.ts";\n` +
        `export const r = [isValidDeviceId, resolveDeviceId];\n`,
    });
    expect(storageHostVerdict(tree, SYNTHETIC_RESIDUE, SYNTHETIC_TRANSFERS).extra).toEqual([
      {
        from: "src/core/store/reader.ts",
        to: "src/core/config.ts",
        names: ["isValidDeviceId", "resolveDeviceId"],
      },
    ]);
  });

  test("a transfer caller reaching another host file fails", () => {
    const tree = hostTreeOf({
      "src/core/store/process-lock.ts":
        `import { processAlive } from "../runtime/process-alive.ts";\n` +
        `import { processStartIdentity } from "../runtime/process-identity.ts";\n` +
        `import { restrictToOwner } from "../runtime/owner-acl.ts";\n` +
        `export const l = [processAlive, processStartIdentity, restrictToOwner];\n`,
    });
    expect(storageHostVerdict(tree, SYNTHETIC_RESIDUE, SYNTHETIC_TRANSFERS).extra).toEqual([
      {
        from: "src/core/store/process-lock.ts",
        to: "src/core/runtime/owner-acl.ts",
        names: ["restrictToOwner"],
      },
    ]);
  });

  test("a further observation through an imported probe fails, though its import is unchanged", () => {
    const tree = hostTreeOf({
      "src/core/store/process-lock.ts":
        LOCK_IMPORTS +
        LOCK_PROBES +
        LOCK_LIVENESS +
        LOCK_JUDGE +
        `export function query(pid: number) {\n  return processStartIdentity(pid);\n}\n`,
    });
    expect(storageHostVerdict(tree, SYNTHETIC_RESIDUE, SYNTHETIC_TRANSFERS)).toEqual({
      ...NO_HOST_FAULT,
      movedUses: [
        {
          from: "src/core/store/process-lock.ts",
          to: "src/core/runtime/process-identity.ts",
          sites: ["probes", SYNTHETIC_LOCK_USE, "query"],
        },
      ],
    });
  });

  test("forwarding an imported probe to another caller fails", () => {
    const tree = hostTreeOf({
      "src/core/store/process-lock.ts":
        LOCK_IMPORTS +
        LOCK_PROBES +
        LOCK_LIVENESS +
        LOCK_JUDGE +
        `export { processAlive as probe };\n`,
    });
    expect(storageHostVerdict(tree, SYNTHETIC_RESIDUE, SYNTHETIC_TRANSFERS).movedUses).toEqual([
      {
        from: "src/core/store/process-lock.ts",
        to: "src/core/runtime/process-alive.ts",
        sites: [TOP_LEVEL_SITE, "probes", SYNTHETIC_LOCK_USE],
      },
    ]);
  });

  test.each([
    [
      "a call through it from another function",
      LOCK_PROBES +
        LOCK_LIVENESS +
        LOCK_JUDGE +
        `export function query(pid: number) {\n  return probes.identity(pid);\n}\n`,
      ["probes", SYNTHETIC_LOCK_USE, carriedIn("probes", "query")],
    ],
    [
      "a further call through it where it is handed over",
      LOCK_PROBES +
        LOCK_LIVENESS +
        `export function judge(pid: number) {\n  probes.identity(pid);\n  return liveness(pid, probes);\n}\n`,
      ["probes", SYNTHETIC_LOCK_USE, carriedIn("probes", "judge")],
    ],
    [
      "a call through it in place of the hand-over",
      LOCK_PROBES +
        LOCK_LIVENESS +
        `export function judge(pid: number) {\n  return probes.identity(pid);\n}\n`,
      ["probes", carriedIn("probes", "judge")],
    ],
    [
      "a second carrier of it",
      LOCK_PROBES +
        LOCK_LIVENESS +
        LOCK_JUDGE +
        `const again = probes;\nexport function query() {\n  return again;\n}\n`,
      [
        "probes",
        SYNTHETIC_LOCK_USE,
        carriedIn("probes", "again"),
        carriedIn(carriedIn("probes", "again"), "query"),
      ],
    ],
    [
      "an export of it by name",
      LOCK_PROBES + LOCK_LIVENESS + LOCK_JUDGE + `export { probes };\n`,
      ["probes", SYNTHETIC_LOCK_USE, carriedIn("probes", TOP_LEVEL_SITE)],
    ],
    [
      "an export of its declaration",
      `export ${LOCK_PROBES}` + LOCK_LIVENESS + LOCK_JUDGE,
      ["probes", SYNTHETIC_LOCK_USE, carriedIn("probes", EXPORTED_SITE)],
    ],
  ])(
    "a use of the carrier of both probes beyond their hand-over fails: %s",
    (_form, body, sites) => {
      const tree = hostTreeOf({ "src/core/store/process-lock.ts": LOCK_IMPORTS + body });
      expect(storageHostVerdict(tree, SYNTHETIC_RESIDUE, SYNTHETIC_TRANSFERS)).toEqual({
        ...NO_HOST_FAULT,
        movedUses: [
          "src/core/runtime/process-alive.ts",
          "src/core/runtime/process-identity.ts",
        ].map((to) => ({ from: "src/core/store/process-lock.ts", to, sites: sites.toSorted() })),
      });
    },
  );

  test("a transfer that host injection retired must leave the list", () => {
    const injected = hostTreeOf({ "src/core/state/state-moves.ts": `export const m = 1;\n` });
    expect(
      storageHostVerdict(injected, SYNTHETIC_RESIDUE, SYNTHETIC_TRANSFERS).unusedTransfers,
    ).toEqual([{ from: "src/core/state/state-moves.ts", to: "src/core/runtime/owner-acl.ts" }]);
  });

  test("a host import through a forwarding file of storage is found at the forwarding file", () => {
    const tree = hostTreeOf({
      "src/core/store/forward.ts": `export { resolveDeviceId } from "../config.ts";\n`,
      "src/core/store/user.ts": `import { resolveDeviceId } from "./forward.ts";\nexport const u = resolveDeviceId;\n`,
    });
    expect(storageHostVerdict(tree, SYNTHETIC_RESIDUE, SYNTHETIC_TRANSFERS).extra).toEqual([
      { from: "src/core/store/forward.ts", to: "src/core/config.ts", names: ["resolveDeviceId"] },
    ]);
  });
});

describe("the host side of storage on the source tree", () => {
  const tree = sourceDoctorTree;

  test("storage reaches host code only through the recorded residue and the two transfers", () => {
    expect(storageHostVerdict(tree, HOST_RESIDUE, HOST_TRANSFERS)).toEqual(NO_HOST_FAULT);
  });

  test("the residue holds the forty-one pairs recorded on the base of the part, all to core/machine", () => {
    expect(HOST_RESIDUE).toHaveLength(41);
    expect(
      HOST_RESIDUE.filter((pair) => tree.ownerOf(underSource(pair).to) !== "core/machine"),
    ).toEqual([]);
  });

  test("none of the three liveness pairs is back, and both split files are gone with no importer", () => {
    expect(retiredPairsPresent(tree.graph, LIVENESS_PAIRS)).toEqual([]);
    for (const path of SPLIT_LIVENESS_FILES) {
      expect(existsSync(join(ROOT, path))).toBe(false);
      expect(tree.graph.edges.filter((edge) => edge.to === path)).toEqual([]);
    }
  });

  test("the storage liveness rule imports nothing, and only the transfers supply its probes from storage", () => {
    const decision = "src/core/store/holder-liveness.ts";
    expect(tree.graph.edges.filter((edge) => edge.from === decision)).toEqual([]);
    const probeImporters = tree.graph.edges
      .filter(
        (edge) =>
          (edge.to === "src/core/runtime/process-alive.ts" ||
            edge.to === "src/core/runtime/process-identity.ts") &&
          tree.ownerOf(edge.from) === STORAGE_OWNER,
      )
      .map((edge) => edge.from);
    expect([...new Set(probeImporters)].toSorted()).toEqual([
      "src/core/migration-gate.ts",
      "src/core/store/process-lock.ts",
    ]);
  });
});

// ----- What OpenClaw reaches (Decision 2, "OpenClaw reach") ---

const OPENCLAW_DIR = "src/openclaw/";
const CHILD_PROCESS = "node:child_process";

/** The child-process sources OpenClaw reaches at run time, each with its callers in that reach. */
const OPENCLAW_M3_CHILD_PROCESS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "src/core/reliability/command-bridge.ts": ["src/core/brain/skill-rewrite.ts"],
  "src/core/runtime/owner-acl.ts": ["src/core/brain/secrets/envelope.ts"],
};

/** The modules of the Node bundle that load the child-process built-in, and the only ones using what it binds. */
const OPENCLAW_BUNDLE_CHILD_PROCESS: ReadonlyArray<string> = [
  "src/core/runtime/owner-acl.ts",
  "src/core/runtime/process-identity.ts",
];

interface OpenClawReach {
  /** Serving files reached. */
  readonly serving: ReadonlyArray<string>;
  /** Files that import `bun:ffi` at run time. */
  readonly ffi: ReadonlyArray<string>;
  /** Each child-process source reached, with its callers inside the reach. */
  readonly childProcess: Readonly<Record<string, ReadonlyArray<string>>>;
}

function isRunTime(edge: ImportEdge): boolean {
  return edge.kinds.some((kind) => kind !== "type");
}

/**
 * What the OpenClaw sources reach by run-time edges (value and dynamic),
 * through any source file, re-exports and shims included, as rule M3
 * follows them.
 */
function openClawReach(graph: ModuleGraph): OpenClawReach {
  const starts = graph.files
    .map((file) => file.path)
    .filter((path) => path.startsWith(OPENCLAW_DIR));
  const reached = new Set(starts);
  const queue = [...starts];
  while (queue.length > 0) {
    const path = queue.shift()!;
    for (const edge of graph.edges) {
      if (edge.from !== path || edge.external || !isRunTime(edge) || reached.has(edge.to)) continue;
      reached.add(edge.to);
      queue.push(edge.to);
    }
  }
  const externals = graph.edges.filter(
    (edge) => edge.external && reached.has(edge.from) && isRunTime(edge),
  );
  const childProcess: Record<string, string[]> = {};
  for (const edge of externals) {
    if (edge.to !== CHILD_PROCESS && edge.to !== "child_process") continue;
    childProcess[edge.from] = graph.edges
      .filter((caller) => caller.to === edge.from && reached.has(caller.from) && isRunTime(caller))
      .map((caller) => caller.from)
      .toSorted();
  }
  return {
    serving: [...reached].filter((path) => path.startsWith(SERVING_DIR)).toSorted(),
    ffi: externals.filter((edge) => edge.to === "bun:ffi").map((edge) => edge.from),
    childProcess,
  };
}

/** The comment line that opens each module of a Bun bundle, naming its path. */
const BUNDLE_MODULE_RE = /^\/\/ (\S+\.(?:[cm]?[jt]s|json))$/gm;
/** The module of the code a bundle holds before its first module comment. */
const BUNDLE_PRELUDE = "(bundle prelude)";
/** The functions a Bun bundle loads a CommonJS module or a built-in through. */
const BUNDLE_REQUIRES: ReadonlySet<string> = new Set(["require", "__require"]);

/** A parsed Bun bundle and the offset at which each of its modules opens. */
interface Bundle {
  readonly source: ts.SourceFile;
  readonly modules: ReadonlyArray<{ readonly at: number; readonly path: string }>;
}

/** What a bundle does with one module specifier. */
interface BundleUse {
  /** The modules that load it, in any import or require form. */
  readonly loaders: ReadonlyArray<string>;
  /** The modules that use a binding the bundle took from it. */
  readonly users: ReadonlyArray<string>;
}

function readBundle(text: string): Bundle {
  return {
    source: ts.createSourceFile("bundle.js", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS),
    modules: [...text.matchAll(BUNDLE_MODULE_RE)].map((match) => ({
      at: match.index,
      path: match[1]!,
    })),
  };
}

/** The modules a bundle holds, by the comment that opens each. */
function bundleModules(bundle: Bundle): string[] {
  return bundle.modules.map((module) => module.path);
}

/** A specifier without the scheme a built-in may be spelled with. */
function bareSpecifier(specifier: string): string {
  return specifier.startsWith(NODE_SCHEME) ? specifier.slice(NODE_SCHEME.length) : specifier;
}

/**
 * Which modules of `bundle` load `specifier` (a static, side-effect or
 * dynamic import, a re-export, or a require, with or without the `node:`
 * scheme, over any number of lines), and which modules use a binding the
 * bundle took from it, so that a caller outside the module that imported a
 * binding is found as well.
 */
function bundleUse(bundle: Bundle, specifier: string): BundleUse {
  const moduleAt = (node: ts.Node): string =>
    bundle.modules.findLast((module) => module.at <= node.getStart(bundle.source))?.path ??
    BUNDLE_PRELUDE;
  const wanted = bareSpecifier(specifier);
  const names = (node: ts.Node | undefined): boolean =>
    node !== undefined && ts.isStringLiteralLike(node) && bareSpecifier(node.text) === wanted;
  const loaders = new Set<string>();
  const bindings = new Set<string>();
  const declarations = new Set<ts.Node>();
  const take = (name: ts.BindingName): void => {
    for (const bound of boundNames(name)) bindings.add(bound);
  };
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      names(node.moduleSpecifier)
    ) {
      loaders.add(moduleAt(node));
      if (ts.isImportDeclaration(node)) declarations.add(node);
      const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
      if (clause?.name !== undefined) bindings.add(clause.name.text);
      const named = clause?.namedBindings;
      if (named !== undefined && ts.isNamespaceImport(named)) bindings.add(named.name.text);
      else if (named !== undefined)
        for (const element of named.elements) bindings.add(element.name.text);
    }
    if (ts.isCallExpression(node) && names(node.arguments[0])) {
      const callee = node.expression;
      const loads =
        callee.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(callee) && BUNDLE_REQUIRES.has(callee.text));
      if (loads) {
        loaders.add(moduleAt(node));
        const initializer = awaitedLoad(node);
        const holder = initializer.parent;
        if (ts.isVariableDeclaration(holder) && holder.initializer === initializer) {
          declarations.add(holder.name);
          take(holder.name);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(bundle.source);
  const users = new Set<string>();
  const findUses = (node: ts.Node): void => {
    if (declarations.has(node)) return;
    if (ts.isIdentifier(node) && bindings.has(node.text) && isBindingReference(node)) {
      users.add(moduleAt(node));
    }
    ts.forEachChild(node, findUses);
  };
  findUses(bundle.source);
  return { loaders: [...loaders].toSorted(), users: [...users].toSorted() };
}

describe("the OpenClaw reach on synthetic trees", () => {
  const BASE: Record<string, string> = {
    "src/openclaw/index.ts": `import { field } from "../core/runtime/field.ts";\nexport const plugin = field;\n`,
    "src/core/runtime/field.ts": `import { protect } from "./acl.ts";\nexport const field = protect;\n`,
    "src/core/runtime/acl.ts": `import { spawnSync } from "node:child_process";\nexport const protect = spawnSync;\n`,
    "src/core/runtime/identity.ts": `import { spawnSync } from "node:child_process";\nexport const id = spawnSync;\n`,
    "src/core/serving/index.ts": `export { s } from "./s.ts";\n`,
    "src/core/serving/s.ts": `export const s = 1;\n`,
  };
  const INVENTORY = { "src/core/runtime/acl.ts": ["src/core/runtime/field.ts"] };

  test("the recorded child-process source and its caller pass, and an unreached one is no part of the reach", () => {
    expect(openClawReach(graphOf(BASE))).toEqual({
      serving: [],
      ffi: [],
      childProcess: INVENTORY,
    });
  });

  test("an extra child-process source, an extra caller, bun:ffi and a serving path through a re-export are each found", () => {
    const reach = openClawReach(
      graphOf({
        ...BASE,
        "src/openclaw/index.ts":
          `import { field } from "../core/runtime/field.ts";\n` +
          `import { id } from "../core/runtime/identity.ts";\n` +
          `import { again } from "../core/runtime/again.ts";\n` +
          `import { s } from "../core/runtime/forward.ts";\n` +
          `import { f } from "../core/runtime/ffi.ts";\n` +
          `export const plugin = [field, id, again, s, f];\n`,
        "src/core/runtime/again.ts": `import { protect } from "./acl.ts";\nexport const again = protect;\n`,
        "src/core/runtime/forward.ts": `export { s } from "../serving/index.ts";\n`,
        "src/core/runtime/ffi.ts": `import { dlopen } from "bun:ffi";\nexport const f = dlopen;\n`,
      }),
    );
    expect(reach).toEqual({
      serving: ["src/core/serving/index.ts", "src/core/serving/s.ts"],
      ffi: ["src/core/runtime/ffi.ts"],
      childProcess: {
        "src/core/runtime/acl.ts": ["src/core/runtime/again.ts", "src/core/runtime/field.ts"],
        "src/core/runtime/identity.ts": ["src/openclaw/index.ts"],
      },
    });
  });

  test("a type-only path is not followed, a dynamic one is", () => {
    const typed = openClawReach(
      graphOf({
        ...BASE,
        "src/openclaw/index.ts": `import type { S } from "../core/serving/index.ts";\nexport type P = S;\n`,
      }),
    );
    expect(typed.serving).toEqual([]);
    const dynamic = openClawReach(
      graphOf({
        ...BASE,
        "src/openclaw/index.ts": `export const load = () => import("../core/serving/index.ts");\n`,
      }),
    );
    expect(dynamic.serving).toEqual(["src/core/serving/index.ts", "src/core/serving/s.ts"]);
  });

  /** Two modules that each import the child-process built-in and call what they imported. */
  const BUNDLE =
    `import { createRequire } from "node:module";\n` +
    `var __require = createRequire(import.meta.url);\n` +
    `// src/core/runtime/owner-acl.ts\n` +
    `import { spawnSync } from "node:child_process";\nvar a = spawnSync("a");\n` +
    `// src/core/serving/index.ts\nvar s = 1;\n` +
    `// src/core/reliability/command-bridge.ts\n` +
    `import {\n  spawnSync as spawnSync2,\n  execFileSync\n} from "node:child_process";\n` +
    `var b = spawnSync2("b");\n`;
  const BUNDLE_CALLERS = [
    "src/core/reliability/command-bridge.ts",
    "src/core/runtime/owner-acl.ts",
  ];

  test("the bundle reader attributes each built-in import, over several lines too, to the module that holds it", () => {
    const bundle = readBundle(BUNDLE);
    expect(bundleUse(bundle, CHILD_PROCESS)).toEqual({
      loaders: BUNDLE_CALLERS,
      users: BUNDLE_CALLERS,
    });
    expect(bundleModules(bundle).filter((module) => module.startsWith(SERVING_DIR))).toEqual([
      "src/core/serving/index.ts",
    ]);
  });

  test("another module calling an imported binding is a user, though a member or a key of the same name is not", () => {
    const bundle = readBundle(
      `${BUNDLE}// src/core/extra.ts\n` +
        `var c = spawnSync("c");\nvar d = Bun.spawnSync({});\nvar o = { spawnSync: 1 };\n`,
    );
    expect(bundleUse(bundle, CHILD_PROCESS)).toEqual({
      loaders: BUNDLE_CALLERS,
      users: ["src/core/extra.ts", ...BUNDLE_CALLERS],
    });
  });

  test.each([
    ["an awaited import", `var { spawnSync: run } = await import("node:child_process");\n`],
    ["a direct require", `var { spawnSync: run } = __require("node:child_process");\n`],
  ])("a binding taken through %s is attributed to the module that uses it", (_form, code) => {
    const bundle = readBundle(
      `${BUNDLE}// src/core/lazy.ts\n${code}// src/core/caller.ts\nvar r = run("r");\n`,
    );
    expect(bundleUse(bundle, CHILD_PROCESS)).toEqual({
      loaders: [...BUNDLE_CALLERS, "src/core/lazy.ts"].toSorted(),
      users: [...BUNDLE_CALLERS, "src/core/caller.ts"].toSorted(),
    });
  });

  test.each([
    ["a dynamic import", `var f = () => import("bun:ffi");\n`],
    ["a side-effect import", `import "bun:ffi";\n`],
    ["a require", `var ffi = __require("bun:ffi");\nvar g = ffi.dlopen;\n`],
  ])("a module loading bun:ffi through %s is found", (_form, code) => {
    const bundle = readBundle(`${BUNDLE}// src/core/ffi.ts\n${code}`);
    expect(bundleUse(bundle, "bun:ffi").loaders).toEqual(["src/core/ffi.ts"]);
  });

  test("a require of a built-in without its scheme is found, and so are the uses of what it binds", () => {
    const bundle = readBundle(
      `${BUNDLE}// node_modules/x/index.js\n` +
        `var cp = __require("child_process");\nvar e = cp.spawn("e");\n`,
    );
    expect(bundleUse(bundle, CHILD_PROCESS)).toEqual({
      loaders: ["node_modules/x/index.js", ...BUNDLE_CALLERS],
      users: ["node_modules/x/index.js", ...BUNDLE_CALLERS],
    });
  });
});

describe("the OpenClaw reach on the source tree and in the bundle", () => {
  test("its run-time reach holds no serving file and no bun:ffi, and child processes only through the inventory", () => {
    expect(openClawReach(sourceDoctorTree.graph)).toEqual({
      serving: [],
      ffi: [],
      childProcess: OPENCLAW_M3_CHILD_PROCESS,
    });
  });

  test("the rebuilt Node bundle holds no serving module and no bun:ffi, and child processes only through the inventory", () => {
    const bundle = readBundle(readFileSync(join(ROOT, "openclaw", "index.js"), "utf8"));
    const modules = bundleModules(bundle);
    // The reader saw the bundle's modules at all: a blind read fails here.
    expect(modules).toContain("src/core/runtime/owner-acl.ts");
    expect(modules.filter((module) => module.startsWith(SERVING_DIR))).toEqual([]);
    expect(bundleUse(bundle, "bun:ffi")).toEqual({ loaders: [], users: [] });
    expect(bundleUse(bundle, CHILD_PROCESS)).toEqual({
      loaders: OPENCLAW_BUNDLE_CHILD_PROCESS,
      users: OPENCLAW_BUNDLE_CHILD_PROCESS,
    });
  });
});

// ----- Storage operations (decouple-storage-and-diagnostics, Part 3, Decisions 2 and 4) ---

/**
 * The explicit ownership corrections of Decision 2, by path: the original
 * owner, `STORAGE_OWNER`, and the corrected one. Every other owner is frozen
 * for the comparison.
 */
const STORAGE_OWNERSHIP_CORRECTIONS: ReadonlyArray<{
  readonly path: string;
  readonly original: string;
  readonly corrected: string;
}> = [
  { path: "src/core/brain/init-store.ts", original: STORAGE_OWNER, corrected: "core/upkeep" },
  {
    path: "src/core/brain/payload-inventory.ts",
    original: STORAGE_OWNER,
    corrected: "core/upkeep",
  },
  { path: "src/core/brain/shared-namespace.ts", original: STORAGE_OWNER, corrected: "core/rules" },
  {
    path: "src/core/brain/store-record-visibility.ts",
    original: STORAGE_OWNER,
    corrected: "core/brain/notes",
  },
];

/** A pair with the exact names its importer takes from the target. */
interface NamedPair extends Pair {
  readonly names: ReadonlyArray<string>;
}

/** The mark a type-only imported name carries in {@link NamedPair.names}. */
const TYPE_NAME_MARK = "type ";

/** The entry {@link NamedPair.names} holds when the importer forwards the target. */
const FORWARDS_MARK = `(${RE_EXPORT})`;

/**
 * The two temporary storage exceptions of design Decision 2 of
 * `decouple-storage-and-diagnostics`: storage-to-domain pairs that wait for
 * a prerequisite the merged base lacks. Until its end condition holds each
 * must remain exactly as listed, with the value names it takes: a new pair
 * fails, so does a listed pair that takes any other name, type or namespace,
 * and so does a listed one that left without its entry being removed here. The change that meets an
 * end condition removes the import, its entry and its cycle cut line
 * together.
 *
 *  - The append path's requirement gate: storage reads the requirements
 *    and owns the refusal only once the version comparison lies in kernel
 *    `core/text/semver.ts`, a move `relocate-serving-and-migration`
 *    withheld because the `core/text` door exposes `nearestName` and
 *    `normalizeForDedup` alone. Importing the host comparison from storage
 *    instead would add a host pair outside the recorded residue. Ends when
 *    the kernel text door admits the version comparison, in the change
 *    `kernel-door-sweep`.
 *  - The purge of a lost board page: `leavePartition` takes the board's
 *    cleanup as a required operation, but `purgeLostBoardHtml` is also
 *    called by the dream owner gate, and `core/dream` cannot supply the
 *    board's cleanup (`core/board` imports `core/dream`, so the import
 *    would close a module cycle) without threading it through every caller
 *    of the gate. Ends when the cycle between the board and the dream is
 *    cut, in the change `cut-remaining-cycles`.
 */
const PENDING_STORAGE_PAIRS: ReadonlyArray<NamedPair> = [
  {
    from: "src/core/store/appender.ts",
    to: "src/core/repairs/requirement-gate.ts",
    names: ["assertKindsAllowed"],
  },
  {
    from: "src/core/store/partition-leave.ts",
    to: "src/core/board/session-paths.ts",
    names: ["clearSessionPaths"],
  },
];

/** Whether `pair` is one of {@link PENDING_STORAGE_PAIRS}, whatever names it takes. */
function isPendingStoragePair(pair: Pair): boolean {
  return PENDING_STORAGE_PAIRS.some((listed) => samePair(listed, pair));
}

/**
 * Files no module claims that storage imports on the base of Part 3,
 * reported apart: a new destination must be claimed before storage may
 * import it.
 */
const UNCLAIMED_STORAGE_TARGETS: ReadonlyArray<Pair> = [
  { from: "src/core/brain/log-events-at-reach.ts", to: "src/core/brain/artifact-ref-view.ts" },
  { from: "src/core/brain/payload-registry.ts", to: "src/core/short-name.ts" },
  { from: "src/core/state/surfaces.ts", to: "src/core/brain/audit-dirs.ts" },
  { from: "src/core/store/reference-privacy.ts", to: "src/core/brain/artifact-ref-resolve.ts" },
];

/** A storage pair the rule rejects, in the form a failure is read in. */
interface StorageRejected extends Pair {
  /** The file the import resolves to after following a validated shim. */
  readonly effective: string;
  readonly targetOwner: string;
  readonly kinds: ReadonlyArray<EdgeKind>;
  readonly forms: ReadonlyArray<ImportForm>;
}

interface StorageReport {
  /** Pairs from the unit `core/store` to a domain module. */
  readonly unit: ReadonlyArray<StorageRejected>;
  /** Pairs from the other files storage owns to a domain module. */
  readonly rest: ReadonlyArray<StorageRejected>;
  /** Imports of files no module claims, from files storage owns. */
  readonly unclaimed: ReadonlyArray<Pair>;
  /** The forwarding edges of validated shims storage owns, listed apart. */
  readonly shimForwards: ReadonlyArray<Pair>;
}

/**
 * The storage rule over `tree` (Decision 4, sets `unit` and `rest`): every
 * edge from a file storage owns to a file of a domain module, after
 * following a validated shim, is a pair; a shim's own forwarding edge is
 * listed apart. `ownerOf` overrides the tree's owners, for the original
 * mapping.
 */
function storageDirections(
  tree: DoctorTree,
  ownerOf: (path: string) => string | undefined = tree.ownerOf,
): StorageReport {
  const unit: StorageRejected[] = [];
  const rest: StorageRejected[] = [];
  const unclaimed: Pair[] = [];
  const shimForwards: Pair[] = [];
  for (const edge of tree.graph.edges) {
    if (edge.external || ownerOf(edge.from) !== STORAGE_OWNER) continue;
    if (tree.shims.has(edge.from)) {
      shimForwards.push({ from: edge.from, to: edge.to });
      continue;
    }
    const effective = tree.shims.get(edge.to) ?? edge.to;
    const targetOwner = ownerOf(effective);
    if (targetOwner === undefined) {
      if (effective.startsWith(SOURCE_PREFIX)) unclaimed.push({ from: edge.from, to: effective });
      continue;
    }
    if (tree.layerOf(targetOwner) !== "domain") continue;
    const pair = {
      from: edge.from,
      to: edge.to,
      effective,
      targetOwner,
      kinds: edge.kinds,
      forms: edge.forms,
    };
    (edge.from.startsWith("src/core/store/") ? unit : rest).push(pair);
  }
  return { unit, rest, unclaimed, shimForwards };
}

/** The owner of every file under the original mapping of Decision 2. */
function originalStorageOwners(tree: DoctorTree): (path: string) => string | undefined {
  return (path) =>
    STORAGE_OWNERSHIP_CORRECTIONS.find((correction) => correction.path === path)?.original ??
    tree.ownerOf(path);
}

/** The pairs of a report by importer and effective target, sorted. */
function storagePairs(pairs: ReadonlyArray<StorageRejected>): Pair[] {
  return pairs.map(({ from, effective }) => ({ from, to: effective })).toSorted(byImporter);
}

/**
 * Every pair of `report` with the names its importer takes from the target,
 * sorted: a type-only name is marked as such, and a pair that forwards the
 * target carries {@link FORWARDS_MARK}, so a pair that also takes a type, a
 * namespace or a side effect, or re-exports what it takes, differs from a
 * pair that imports the listed value names alone.
 */
function storagePairsWithNames(tree: DoctorTree, report: StorageReport): NamedPair[] {
  return [...report.unit, ...report.rest]
    .map(({ from, to, effective, forms }) => ({
      from,
      to: effective,
      names: [
        ...tree
          .namesOf(from, to)
          .map(({ name, typeOnly }) => (typeOnly ? `${TYPE_NAME_MARK}${name}` : name)),
        ...(forms.includes(RE_EXPORT) ? [FORWARDS_MARK] : []),
      ].toSorted(),
    }))
    .toSorted(byImporter);
}

const STORAGE_CATALOGUE = catalogue(
  { name: "core/text", layer: "kernel", groups: ["core/brain/wikilink.ts"] },
  {
    name: STORAGE_OWNER,
    layer: "storage",
    units: ["core/store", "core/state"],
    groups: ["core/brain/log*.ts", "core/brain/payload-json.ts"],
  },
  {
    name: "core/rules",
    layer: "domain",
    units: ["core/brain/lifecycle"],
    groups: ["core/brain/signal*.ts"],
  },
  { name: "core/topics", layer: "domain", units: ["core/topics"] },
  { name: "core/upkeep", layer: "domain", groups: ["core/brain/init-store.ts"] },
  { name: "core/machine", layer: "host", units: ["core/runtime"] },
);

/** Storage that imports kernel and storage code only, and domain code that imports storage. */
const STORAGE_FILES: Record<string, string> = {
  "docs/module-catalogue.json": STORAGE_CATALOGUE,
  "src/core/brain/wikilink.ts": `export const extractId = (s: string) => s;\n`,
  "src/core/store/records.ts": `import { extractId } from "../brain/wikilink.ts";\nexport const read = extractId;\n`,
  "src/core/state/layout.ts": `import { read } from "../store/records.ts";\nexport const layout = read;\n`,
  "src/core/brain/log.ts": `import { read } from "../store/records.ts";\nexport const log = read;\n`,
  "src/core/topics/fold.ts":
    `import { read } from "../store/records.ts";\n` +
    `export const foldTopics = read;\nexport type TopicFold = { readonly n: number };\n`,
  "src/core/topics/index.ts": `export { foldTopics } from "./fold.ts";\n`,
  "src/core/brain/signal.ts": `export const writeSignal = 1;\n`,
  "src/core/brain/lifecycle/expire.ts": `export const expire = 1;\n`,
  "src/core/brain/init-store.ts": `import { read } from "../store/records.ts";\nexport const init = read;\n`,
  "src/core/runtime/probe.ts": `export const probe = 1;\n`,
};

function storageTreeOf(changes: Record<string, string>): DoctorTree {
  const root = mkTemp(BOUNDARIES_TEMP_PREFIX);
  writeBoundariesTree(root, { ...STORAGE_FILES, ...changes });
  return doctorTree(root);
}

const NO_STORAGE_PAIR: StorageReport = { unit: [], rest: [], unclaimed: [], shimForwards: [] };

describe("the storage rule on synthetic trees", () => {
  test("storage importing kernel and storage code, and domain code importing storage, pass", () => {
    const tree = storageTreeOf({});
    expect(tree.graph.errors).toEqual([]);
    expect(storageDirections(tree)).toEqual(NO_STORAGE_PAIR);
  });

  test.each<[string, string, ReadonlyArray<EdgeKind>]>([
    [
      "a value import",
      `import { foldTopics } from "../topics/fold.ts";\nexport const x = foldTopics;`,
      ["value"],
    ],
    ["a side-effect import", `import "../topics/fold.ts";\nexport const x = 1;`, ["value"]],
    ["a re-export", `export { foldTopics } from "../topics/fold.ts";`, ["value"]],
    [
      "a literal dynamic import",
      `export const load = () => import("../topics/fold.ts");`,
      ["dynamic"],
    ],
    [
      "a whole type import",
      `import type { TopicFold } from "../topics/fold.ts";\nexport type X = TopicFold;`,
      ["type"],
    ],
    ["a type-position import", `export type X = import("../topics/fold.ts").TopicFold;`, ["type"]],
  ])(
    "a domain import from the unit through %s is a unit pair with its kinds",
    (_form, text, kinds) => {
      const report = storageDirections(storageTreeOf({ "src/core/store/digest.ts": `${text}\n` }));
      expect(report.unit.map(({ from, to, kinds: found }) => ({ from, to, kinds: found }))).toEqual(
        [{ from: "src/core/store/digest.ts", to: "src/core/topics/fold.ts", kinds }],
      );
      expect(report.rest).toEqual([]);
    },
  );

  test("a claimed flat-root storage file and another storage unit importing domain code are rest pairs", () => {
    const report = storageDirections(
      storageTreeOf({
        "src/core/brain/log.ts":
          `import { read } from "../store/records.ts";\nimport { writeSignal } from "./signal.ts";\n` +
          `export const log = [read, writeSignal];\n`,
        "src/core/state/layout.ts": `import { expire } from "../brain/lifecycle/expire.ts";\nexport const layout = expire;\n`,
      }),
    );
    expect(report.unit).toEqual([]);
    expect(storagePairs(report.rest)).toEqual([
      { from: "src/core/brain/log.ts", to: "src/core/brain/signal.ts" },
      { from: "src/core/state/layout.ts", to: "src/core/brain/lifecycle/expire.ts" },
    ]);
  });

  test("an import of a domain module's door is a pair with the door's owner", () => {
    const report = storageDirections(
      storageTreeOf({
        "src/core/store/status.ts": `import { foldTopics } from "../topics/index.ts";\nexport const s = foldTopics;\n`,
      }),
    );
    expect(report.unit.map(({ to, targetOwner }) => ({ to, targetOwner }))).toEqual([
      { to: "src/core/topics/index.ts", targetOwner: "core/topics" },
    ]);
  });

  test("a storage file forwarding a domain operation is rejected at the forwarding file", () => {
    const report = storageDirections(
      storageTreeOf({
        "src/core/store/forward.ts": `export { foldTopics } from "../topics/fold.ts";\n`,
        "src/core/store/user.ts": `import { foldTopics } from "./forward.ts";\nexport const u = foldTopics;\n`,
      }),
    );
    expect(storagePairs(report.unit)).toEqual([
      { from: "src/core/store/forward.ts", to: "src/core/topics/fold.ts" },
    ]);
  });

  test("a validated shim's forward is listed apart, and its importer is judged at the target", () => {
    const tree = storageTreeOf({
      "src/core/state/old-fold.ts": shim("../topics/fold.ts"),
      "src/core/store/reader.ts": `import { foldTopics } from "../state/old-fold.ts";\nexport const r = foldTopics;\n`,
    });
    expect(tree.shims.get("src/core/state/old-fold.ts")).toBe("src/core/topics/fold.ts");
    const report = storageDirections(tree);
    expect(report.shimForwards).toEqual([
      { from: "src/core/state/old-fold.ts", to: "src/core/topics/fold.ts" },
    ]);
    expect(report.unit.map(({ from, to, effective }) => ({ from, to, effective }))).toEqual([
      {
        from: "src/core/store/reader.ts",
        to: "src/core/state/old-fold.ts",
        effective: "src/core/topics/fold.ts",
      },
    ]);
  });

  test("an unclaimed destination is reported apart, and a host import is no pair of this rule", () => {
    const report = storageDirections(
      storageTreeOf({
        "src/core/loose.ts": `export const loose = 1;\n`,
        "src/core/store/records.ts":
          `import { extractId } from "../brain/wikilink.ts";\nimport { loose } from "../loose.ts";\n` +
          `import { probe } from "../runtime/probe.ts";\nexport const read = [extractId, loose, probe];\n`,
      }),
    );
    expect(report.unclaimed).toEqual([
      { from: "src/core/store/records.ts", to: "src/core/loose.ts" },
    ]);
    expect(report.unit).toEqual([]);
  });

  test("a corrected owner takes its pair out of storage, and the original mapping still shows it", () => {
    const tree = storageTreeOf({
      "src/core/brain/init-store.ts": `import { foldTopics } from "../topics/fold.ts";\nexport const init = foldTopics;\n`,
    });
    expect(storageDirections(tree)).toEqual(NO_STORAGE_PAIR);
    const original = (path: string): string | undefined =>
      path === "src/core/brain/init-store.ts" ? STORAGE_OWNER : tree.ownerOf(path);
    expect(storagePairs(storageDirections(tree, original).rest)).toEqual([
      { from: "src/core/brain/init-store.ts", to: "src/core/topics/fold.ts" },
    ]);
  });

  test("replacing two storage pairs by one new pair still fails, though the total falls", () => {
    const before = storageDirections(
      storageTreeOf({
        "src/core/store/a.ts": `import { foldTopics } from "../topics/fold.ts";\nexport const a = foldTopics;\n`,
        "src/core/store/b.ts": `import { writeSignal } from "../brain/signal.ts";\nexport const b = writeSignal;\n`,
      }),
    );
    const after = storageDirections(
      storageTreeOf({
        "src/core/store/c.ts": `import { expire } from "../brain/lifecycle/expire.ts";\nexport const c = expire;\n`,
      }),
    );
    expect(after.unit.length).toBeLessThan(before.unit.length);
    expect(storagePairs(after.unit)).toEqual([
      { from: "src/core/store/c.ts", to: "src/core/brain/lifecycle/expire.ts" },
    ]);
  });
});

describe("the names a listed storage pair takes", () => {
  const listed: NamedPair = {
    from: "src/core/store/digest.ts",
    to: "src/core/topics/fold.ts",
    names: ["foldTopics"],
  };
  const LISTED_IMPORT = `import { foldTopics } from "../topics/fold.ts";\n`;
  const pairsOf = (text: string): NamedPair[] => {
    const tree = storageTreeOf({ "src/core/store/digest.ts": `${text}export const x = 1;\n` });
    return storagePairsWithNames(tree, storageDirections(tree));
  };

  test("the listed value name alone matches the listed pair", () => {
    expect(pairsOf(LISTED_IMPORT)).toEqual([listed]);
  });

  test.each<[string, string]>([
    ["an added type name", `import type { TopicFold } from "../topics/fold.ts";\n`],
    ["a namespace import", `import * as fold from "../topics/fold.ts";\nexport const f = fold;\n`],
    ["a side-effect import", `import "../topics/fold.ts";\n`],
    ["a re-export of the listed name", `export { foldTopics } from "../topics/fold.ts";\n`],
  ])("the listed pair with %s no longer matches", (_form, extra) => {
    const found = pairsOf(`${LISTED_IMPORT}${extra}`);
    expect(found.map(({ from, to }) => ({ from, to }))).toEqual([
      { from: listed.from, to: listed.to },
    ]);
    expect(found).not.toEqual([listed]);
  });

  test("a re-export of the listed name in place of the import no longer matches", () => {
    const found = pairsOf(`export { foldTopics } from "../topics/fold.ts";\n`);
    expect(found.map(({ from, to }) => ({ from, to }))).toEqual([
      { from: listed.from, to: listed.to },
    ]);
    expect(found).not.toEqual([listed]);
  });
});

describe("the storage operations on the source tree", () => {
  const tree = sourceDoctorTree;
  const report = storageDirections(tree);

  test("the catalogue gives the four corrected files their corrected owners", () => {
    for (const correction of STORAGE_OWNERSHIP_CORRECTIONS) {
      expect({ path: correction.path, owner: tree.ownerOf(correction.path) }).toEqual({
        path: correction.path,
        owner: correction.corrected,
      });
    }
  });

  test("storage imports no domain code under the corrected ownership, the pending pairs aside", () => {
    expect(storagePairsWithNames(tree, report)).toEqual(
      [...PENDING_STORAGE_PAIRS].toSorted(byImporter),
    );
  });

  test("under the original mapping the only further pairs are those of the four corrected files", () => {
    const original = storageDirections(tree, originalStorageOwners(tree));
    const corrected = new Set(STORAGE_OWNERSHIP_CORRECTIONS.map((correction) => correction.path));
    const further = [...storagePairs(original.unit), ...storagePairs(original.rest)].filter(
      (pair) => !isPendingStoragePair(pair),
    );
    expect(further.filter((pair) => !corrected.has(pair.from))).toEqual([]);
    expect(further.length).toBeGreaterThan(0);
  });

  test("the dormant relocation shim of the state migration is listed apart, and nothing imports it", () => {
    expect(report.shimForwards).toEqual([
      { from: "src/core/state/migrate.ts", to: "src/core/store-migration/state-migrate.ts" },
    ]);
    expect(tree.graph.edges.filter((edge) => edge.to === "src/core/state/migrate.ts")).toEqual([]);
  });

  test("storage reaches no unclaimed file beyond the recorded ones", () => {
    expect([...report.unclaimed].toSorted(byImporter)).toEqual(
      [...UNCLAIMED_STORAGE_TARGETS].toSorted(byImporter),
    );
  });

  test("the extracted storage files belong to storage and import no domain code", () => {
    for (const path of [
      "src/core/store/freeze-gate.ts",
      "src/core/store/preference-fields.ts",
      "src/core/store/repair-records.ts",
      "src/core/store/setting-grammar.ts",
      "src/core/store/switch-facts.ts",
      "src/core/state/layout-names.ts",
    ]) {
      expect({ path, owner: tree.ownerOf(path) }).toEqual({ path, owner: STORAGE_OWNER });
      const domain = tree.graph.edges
        .filter((edge) => edge.from === path && tree.layerOf(tree.ownerOf(edge.to)) === "domain")
        .map(({ from, to }) => ({ from, to }));
      expect(domain).toEqual([]);
    }
  });
});
