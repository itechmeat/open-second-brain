/**
 * The files planned for `core/search` form no import cycle among
 * themselves (OpenSpec change `cut-remaining-cycles`, Decision 5).
 *
 * The guard builds the graph with `scripts/boundaries/graph.ts`,
 * assigns owners with `plannedModules`, and asserts that the files
 * the catalogue assigns to `core/search` hold no strongly connected
 * component over all edges between them: value, dynamic and
 * type-only, including `import("x").T` in type position, which the
 * graph builder already records as a type edge. A failure names the
 * members and the edges of the component that have no value kind.
 *
 * Floors keep the guard from passing on a lost input: at least 150
 * files and 600 edges among them (208 and 736 on the base the design
 * measured).
 *
 * Until the class 3 cut removes the lazy load from
 * `pipeline/store-open.ts` to `index.ts`, the test of the real tree
 * asserts the one remaining component exactly, as recorded below,
 * instead of the final empty result. The class 3 cut deletes that
 * record.
 */

import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

import { readCatalogue } from "../../../scripts/boundaries/catalogue.ts";
import { stronglyConnected } from "../../../scripts/boundaries/cycles.ts";
import { buildGraph } from "../../../scripts/boundaries/graph.ts";
import { plannedModules } from "../../../scripts/boundaries/planned.ts";
import type { EdgeKind, ImportEdge } from "../../../scripts/boundaries/types.ts";

const ROOT = resolve(import.meta.dir, "..", "..", "..");

const SEARCH_OWNER = "core/search";

/** Floors under the measurement, so a lost owner or graph cannot pass. */
const MIN_SEARCH_FILES = 150;
const MIN_SEARCH_EDGES = 600;

interface SearchInput {
  readonly files: ReadonlyArray<string>;
  readonly edges: ReadonlyArray<ImportEdge>;
}

interface SearchFloors {
  readonly minFiles: number;
  readonly minEdges: number;
}

function kindsText(edge: ImportEdge): string {
  return edge.kinds.join("+");
}

/**
 * Every failure of the search guard on one input, as one line each:
 * a floor below its bound, and one line per strongly connected
 * component of more than one file over all edges between the input
 * files, naming the members and the edges without a value kind.
 */
function searchFindings(input: SearchInput, floors: SearchFloors): string[] {
  const out: string[] = [];
  const member = new Set(input.files);
  const internal = input.edges.filter((edge) => member.has(edge.from) && member.has(edge.to));
  if (input.files.length < floors.minFiles) {
    out.push(
      `floor: ${input.files.length} files assigned to ${SEARCH_OWNER}, below the floor ` +
        `${floors.minFiles}`,
    );
  }
  if (internal.length < floors.minEdges) {
    out.push(
      `floor: ${internal.length} edges among the files assigned to ${SEARCH_OWNER}, below ` +
        `the floor ${floors.minEdges}`,
    );
  }
  const next = new Map<string, string[]>();
  for (const edge of internal) {
    next.set(edge.from, [...(next.get(edge.from) ?? []), edge.to]);
  }
  for (const component of stronglyConnected(input.files, (node) => next.get(node) ?? [])) {
    const inComponent = new Set(component);
    const withoutValue = internal
      .filter(
        (edge) =>
          inComponent.has(edge.from) && inComponent.has(edge.to) && !edge.kinds.includes("value"),
      )
      .map((edge) => `${kindsText(edge)} ${edge.from} -> ${edge.to}`);
    out.push(
      `cycle: ${component.join(", ")}; edges without a value kind: ${withoutValue.join(", ")}`,
    );
  }
  return out;
}

/**
 * The one component that remains until the class 3 cut removes the
 * lazy load from `pipeline/store-open.ts` to `index.ts`: its files,
 * in the order the guard names them, and its edges without a value
 * kind. The class 3 cut deletes this record.
 */
const REMAINING_CYCLES = [
  {
    files: [
      "src/core/search/benchmark.ts",
      "src/core/search/feedback-capture.ts",
      "src/core/search/index.ts",
      "src/core/search/pipeline/store-open.ts",
      "src/core/search/rerank-eval-gate.ts",
      "src/core/search/search.ts",
    ],
    edgesWithoutValue: [
      "dynamic src/core/search/feedback-capture.ts -> src/core/search/search.ts",
      "dynamic src/core/search/pipeline/store-open.ts -> src/core/search/index.ts",
    ],
  },
] as const;

function recordedCycleLines(): string[] {
  return REMAINING_CYCLES.map(
    (cycle) =>
      `cycle: ${cycle.files.join(", ")}; edges without a value kind: ` +
      cycle.edgesWithoutValue.join(", "),
  );
}

function realInput(): SearchInput {
  const graph = buildGraph(ROOT);
  if (graph.errors.length > 0) {
    throw new Error(`the graph cannot be read faithfully: ${JSON.stringify(graph.errors)}`);
  }
  const read = readCatalogue(ROOT);
  if ("error" in read) throw new Error(`the catalogue cannot be read: ${read.error}`);
  const { moduleOf } = plannedModules(graph, read.catalogue);
  const files = graph.files
    .map((file) => file.path)
    .filter((path) => moduleOf.get(path) === SEARCH_OWNER);
  const own = new Set(files);
  const edges = graph.edges.filter((edge) => own.has(edge.from) && own.has(edge.to));
  return { files, edges };
}

describe("the search files of the real tree", () => {
  test("hold only the recorded cycle that the class 3 cut removes", () => {
    expect(
      searchFindings(realInput(), { minFiles: MIN_SEARCH_FILES, minEdges: MIN_SEARCH_EDGES }),
    ).toEqual(recordedCycleLines());
  }, 120_000);
});

function syntheticEdge(from: string, to: string, kind: EdgeKind): ImportEdge {
  return {
    from,
    to,
    external: false,
    kinds: [kind],
    forms: [
      kind === "dynamic" ? "dynamic-import" : kind === "type" ? "import-type" : "import-from",
    ],
    exportStar: false,
  };
}

const A = "src/core/search/a.ts";
const B = "src/core/search/b.ts";
const NO_FLOORS: SearchFloors = { minFiles: 0, minEdges: 0 };

describe("the search guard over synthetic graphs", () => {
  test("a valid graph passes", () => {
    const input: SearchInput = {
      files: [A, B],
      edges: [syntheticEdge(A, B, "value")],
    };
    expect(searchFindings(input, NO_FLOORS)).toEqual([]);
  });

  test("a type-only back reference fails and names both files", () => {
    const input: SearchInput = {
      files: [A, B],
      edges: [syntheticEdge(A, B, "value"), syntheticEdge(B, A, "type")],
    };
    const findings = searchFindings(input, NO_FLOORS);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(A);
    expect(findings[0]).toContain(B);
    expect(findings[0]).toContain(`type ${B} -> ${A}`);
  });

  test("a lazy back reference fails and names both files", () => {
    const input: SearchInput = {
      files: [A, B],
      edges: [syntheticEdge(A, B, "value"), syntheticEdge(B, A, "dynamic")],
    };
    const findings = searchFindings(input, NO_FLOORS);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(A);
    expect(findings[0]).toContain(B);
    expect(findings[0]).toContain(`dynamic ${B} -> ${A}`);
  });

  test("a graph below the floors fails instead of passing", () => {
    const input: SearchInput = {
      files: [A, B],
      edges: [syntheticEdge(A, B, "value")],
    };
    const findings = searchFindings(input, { minFiles: 3, minEdges: 2 });
    expect(findings.some((line) => line.startsWith("floor:"))).toBe(true);
  });
});
