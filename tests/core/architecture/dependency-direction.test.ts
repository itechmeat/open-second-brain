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
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { buildGraph } from "../../../scripts/boundaries/graph.ts";
import type {
  EdgeKind,
  ImportEdge,
  ImportForm,
  ModuleGraph,
} from "../../../scripts/boundaries/types.ts";
import { isCorePath, sourceUnitLookup, unitKind } from "../../../scripts/boundaries/units.ts";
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
});
