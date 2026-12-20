/**
 * The seams a direct relocation of the twenty-two files of the combined
 * relocation needs gone (OpenSpec change `preparatory-cuts`, Decision 6):
 * the five board page files, the thirteen pulse page service files and the
 * four migration files. Every kind of import edge counts, and a literal
 * loader call (`require()` and the loaders the boundary check knows) is an
 * edge of its own, since the graph records loading forms without resolving
 * them. Every case pins the edges measured on the base, edge for edge, so
 * the suite is green on the base and a case goes red as soon as an edge is
 * added or comes back; each cut shrinks the list of its case until the list
 * is empty. Case 6 also characterises the move of `device-config.ts`: no
 * file outside the migration unit imports it, and since
 * `core/store-migration` already reaches `core/machine`, moving it to the
 * host row adds no direction proposal.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import ts from "typescript";

import { readCatalogue, type Catalogue } from "../../../scripts/boundaries/catalogue.ts";
import { buildGraph } from "../../../scripts/boundaries/graph.ts";
import { createRequireNames, loadsFirstArgument } from "../../../scripts/boundaries/imports.ts";
import { plannedModules, proposals } from "../../../scripts/boundaries/planned.ts";
import { resolveSpecifier } from "../../../scripts/boundaries/resolve.ts";
import type { ModuleGraph } from "../../../scripts/boundaries/types.ts";
import { writeBoundariesTree } from "../../helpers/boundaries-tree.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const ROOT = process.cwd();
const mkTemp = tempDirs();

/** The five board page files the combined relocation moves. */
const BOARD_PAGE_FILES: ReadonlyArray<string> = [
  "src/core/pages/desktop.ts",
  "src/core/pages/html-paths.ts",
  "src/core/pages/html-state.ts",
  "src/core/pages/opener.ts",
  "src/core/pages/render-html.ts",
];

/** The thirteen pulse page service files the combined relocation moves. */
const PULSE_PAGE_FILES: ReadonlyArray<string> = [
  "src/core/pages/pulse/watch.ts",
  "src/core/pages/pulse/watch-state.ts",
  "src/core/pages/pulse/watch-unit.ts",
  "src/core/pages/pulse/web-app.ts",
  "src/core/pages/pulse/web-board.ts",
  "src/core/pages/pulse/web-notify.ts",
  "src/core/pages/pulse/web-page.ts",
  "src/core/pages/pulse/web-port.ts",
  "src/core/pages/pulse/web-seen-body.ts",
  "src/core/pages/pulse/web-server.ts",
  "src/core/pages/pulse/web-settings.ts",
  "src/core/pages/pulse/web-wake.ts",
  "src/core/pages/pulse/web-write-gate.ts",
];

const REMOVAL_MARKER = "src/core/store/removal-marker.ts";
const LEGACY_KEPT = "src/core/store/legacy-kept.ts";
const OWNER_ONLY_COPY = "src/core/brain/secrets/owner-only-copy.ts";
const DEVICE_CONFIG = "src/core/runtime/device-config.ts";

/** The one list of the twenty-two paths the combined relocation moves. */
const MOVING: ReadonlyArray<string> = [
  ...BOARD_PAGE_FILES,
  ...PULSE_PAGE_FILES,
  REMOVAL_MARKER,
  LEGACY_KEPT,
  OWNER_ONLY_COPY,
  DEVICE_CONFIG,
];

/** One edge the seam test judges, with its kinds and forms. */
interface SeamEdge {
  readonly from: string;
  readonly to: string;
  readonly kinds: ReadonlyArray<string>;
  readonly forms: ReadonlyArray<string>;
}

/** One value import by an `import ... from` statement. */
const valueEdge = (from: string, to: string): SeamEdge => ({
  from,
  to,
  kinds: ["value"],
  forms: ["import-from"],
});

/**
 * The edges of the base, pinned per case: twenty-one, the twenty graph
 * edges of `buildGraph` and the `require()` literal. An
 * edge that is added or comes back fails its case; a cut that removes an
 * edge takes it out of its list here, and the list of a finished case is
 * `[]`. Cases 1 to 5 are empty after the board, pulse board, view and
 * migration cuts; case 6 keeps its three edges by design, since
 * `device-config.ts` is not cut.
 */
const KNOWN = {
  /** Case 1: empty, the five edges of the board are cut. */
  board: [],
  /** Case 2: empty, the six edges of the pulse board are cut. */
  pulse: [],
  /** Case 3: empty, the four edges of the view are cut. */
  view: [],
  /** Case 4: no migration tail to a domain file remains. */
  migration: [] as Array<
    SeamEdge & { readonly module: string | null; readonly layer: string | null }
  >,
  /** Case 5: no owner-only copy edge to a host row file remains. */
  ownerCopy: [] as Array<SeamEdge & { readonly module: string | null }>,
  /** Case 6: the three migration files that import the device configuration. */
  deviceConfig: [
    valueEdge("src/core/store-migration/migrate.ts", DEVICE_CONFIG),
    valueEdge("src/core/store-migration/outcome.ts", DEVICE_CONFIG),
    valueEdge("src/core/store-migration/rollback.ts", DEVICE_CONFIG),
  ],
};

/**
 * The directories and files one set of seam cases judges: each directory
 * with its trailing slash, and the page files named one by one, never
 * read from a directory, so the cases of a tree judge exactly the files
 * its layout lists.
 */
interface SeamLayout {
  readonly board: string;
  readonly pulse: string;
  readonly view: string;
  readonly migration: string;
  readonly boardPages: ReadonlyArray<string>;
  readonly pulsePages: ReadonlyArray<string>;
  readonly deviceConfig: string;
}

/** The predicates of cases 1, 2, 3 and 6 over one layout. */
function seamCases(layout: SeamLayout) {
  const boardPages = new Set(layout.boardPages);
  const pulsePages = new Set(layout.pulsePages);
  const pageFiles = new Set([...boardPages, ...pulsePages]);
  return {
    /** Case 1: a board file that is no page file imports a board or pulse page file. */
    isBoardSeam: (edge: SeamEdge): boolean =>
      edge.from.startsWith(layout.board) && !boardPages.has(edge.from) && pageFiles.has(edge.to),
    /** Case 2: a pulse file that is no page file imports a board or pulse page file. */
    isPulseSeam: (edge: SeamEdge): boolean =>
      edge.from.startsWith(layout.pulse) && !pulsePages.has(edge.from) && pageFiles.has(edge.to),
    /** Case 3: a view file imports a board or pulse page file. */
    isViewSeam: (edge: SeamEdge): boolean =>
      edge.from.startsWith(layout.view) && pageFiles.has(edge.to),
    /** Case 6: a file of the migration unit imports the device configuration. */
    isDeviceConfigSeam: (edge: SeamEdge): boolean =>
      edge.to === layout.deviceConfig && edge.from.startsWith(layout.migration),
  };
}

/** The layout of the source tree. */
const SOURCE_LAYOUT: SeamLayout = {
  board: "src/core/board/",
  pulse: "src/core/pulse/",
  view: "src/core/view/",
  migration: "src/core/store-migration/",
  boardPages: BOARD_PAGE_FILES,
  pulsePages: PULSE_PAGE_FILES,
  deviceConfig: DEVICE_CONFIG,
};

/** The cases on the source tree. */
const { isBoardSeam, isPulseSeam, isViewSeam, isDeviceConfigSeam } = seamCases(SOURCE_LAYOUT);

/** Every literal specifier of a loader call in `source`, as the boundary check reads them. */
function requireSpecifiers(source: ts.SourceFile): string[] {
  const found: string[] = [];
  const creators = createRequireNames(source);
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && loadsFirstArgument(node, creators)) {
      const first = node.arguments[0];
      if (first !== undefined && ts.isStringLiteralLike(first)) found.push(first.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The graph of `root`, its sources and every edge, `require()` literals included. */
function collect(root: string): { readonly graph: ModuleGraph; readonly edges: SeamEdge[] } {
  const sources = new Map<string, ts.SourceFile>();
  const graph = buildGraph(root, {
    visit: (path, source) => {
      sources.set(path, source);
    },
  });
  const sourceFiles = new Set(graph.files.map((file) => file.path));
  const edges: SeamEdge[] = graph.edges
    .filter((edge) => !edge.external)
    .map((edge) => ({ from: edge.from, to: edge.to, kinds: edge.kinds, forms: edge.forms }));
  for (const [from, source] of sources) {
    for (const specifier of requireSpecifiers(source)) {
      const resolution = resolveSpecifier(from, specifier, sourceFiles, () => false);
      if ("to" in resolution && !resolution.external) {
        edges.push({ from, to: resolution.to, kinds: ["value"], forms: ["require"] });
      }
    }
  }
  const sorted = edges.toSorted((a, b) => {
    const left = `${a.from}\u0000${a.to}\u0000${a.forms.join(",")}`;
    const right = `${b.from}\u0000${b.to}\u0000${b.forms.join(",")}`;
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return { graph, edges: sorted };
}

/** The catalogue's planned modules and layers of `root`. */
function planned(
  root: string,
  graph: ModuleGraph,
): ReturnType<typeof plannedModules> & {
  readonly layers: ReadonlyMap<string, string>;
} {
  const read = readCatalogue(root);
  if ("error" in read) throw new Error(read.error);
  const catalogue: Catalogue = read.catalogue;
  return {
    ...plannedModules(graph, catalogue),
    layers: new Map(catalogue.modules.map((module) => [module.name, module.layer])),
  };
}

const REAL = collect(ROOT);
const REAL_PLANNED = planned(ROOT, REAL.graph);

describe("the relocation seams on the source tree", () => {
  test("the twenty-two paths exist on the tree, so a renamed file fails the seam cases", () => {
    const missing = MOVING.filter((path) => !existsSync(join(ROOT, path)));
    expect(missing).toEqual([]);
  });

  test("the four directories of the layout exist on the tree, so a stale directory fails the seam cases", () => {
    const { board, pulse, view, migration } = SOURCE_LAYOUT;
    const missing = [board, pulse, view, migration].filter((dir) => !existsSync(join(ROOT, dir)));
    expect(missing).toEqual([]);
  });

  test("case 1: no board file outside the five page files imports a board or pulse page file (five pinned on the base)", () => {
    expect(REAL.edges.filter(isBoardSeam)).toEqual(KNOWN.board);
  });

  test("case 2: no pulse file outside the thirteen page files imports a board or pulse page file (six pinned on the base)", () => {
    expect(REAL.edges.filter(isPulseSeam)).toEqual(KNOWN.pulse);
  });

  test("case 3: no view file imports a board or pulse page file (four pinned on the base)", () => {
    expect(REAL.edges.filter(isViewSeam)).toEqual(KNOWN.view);
  });

  test("case 4: the two migration files import only kernel or storage files, and each other", () => {
    const bad = REAL.edges
      .filter((edge) => edge.from === REMOVAL_MARKER || edge.from === LEGACY_KEPT)
      .filter((edge) => edge.to !== REMOVAL_MARKER && edge.to !== LEGACY_KEPT)
      .filter((edge) => {
        const module = REAL_PLANNED.moduleOf.get(edge.to);
        const layer = module === undefined ? undefined : REAL_PLANNED.layers.get(module);
        return layer !== "kernel" && layer !== "storage";
      })
      .map((edge) => ({
        ...edge,
        module: REAL_PLANNED.moduleOf.get(edge.to) ?? null,
        layer: (() => {
          const module = REAL_PLANNED.moduleOf.get(edge.to);
          return module === undefined ? null : (REAL_PLANNED.layers.get(module) ?? null);
        })(),
      }));
    expect(bad).toEqual(KNOWN.migration);
  });

  test("case 5: the owner-only copy imports no host row file", () => {
    const bad = REAL.edges
      .filter((edge) => edge.from === OWNER_ONLY_COPY)
      .filter((edge) => {
        const module = REAL_PLANNED.moduleOf.get(edge.to);
        return module !== undefined && REAL_PLANNED.layers.get(module) === "host";
      })
      .map((edge) => ({
        ...edge,
        module: REAL_PLANNED.moduleOf.get(edge.to) ?? null,
      }));
    expect(bad).toEqual(KNOWN.ownerCopy);
  });

  test("case 6: the three migration files that import device-config.ts stay pinned, no file outside the unit imports it, and moving it to the host row adds no direction proposal", () => {
    expect(REAL.edges.filter(isDeviceConfigSeam)).toEqual(KNOWN.deviceConfig);
    const outside = REAL.edges.filter(
      (edge) => edge.to === DEVICE_CONFIG && !edge.from.startsWith("src/core/store-migration/"),
    );
    expect(outside).toEqual([]);
    const moved = "src/core/runtime/device-config.ts";
    const mapPath = (path: string): string => (path === DEVICE_CONFIG ? moved : path);
    const movedGraph: ModuleGraph = {
      ...REAL.graph,
      files: REAL.graph.files.map((file) => ({ ...file, path: mapPath(file.path) })),
      edges: REAL.graph.edges.map((edge) => ({
        ...edge,
        from: mapPath(edge.from),
        to: mapPath(edge.to),
      })),
    };
    const moduleOf = new Map(REAL_PLANNED.moduleOf);
    moduleOf.set(moved, "core/runtime");
    const before = new Set(
      proposals(REAL.graph, REAL_PLANNED.moduleOf, REAL_PLANNED.order).map((proposal) =>
        JSON.stringify([
          proposal.level,
          proposal.set,
          mapPath(proposal.from),
          mapPath(proposal.to),
        ]),
      ),
    );
    const added = proposals(movedGraph, moduleOf, REAL_PLANNED.order).filter(
      (proposal) =>
        !before.has(JSON.stringify([proposal.level, proposal.set, proposal.from, proposal.to])),
    );
    expect(added).toEqual([]);
  });
});

/** A temporary tree with `files`, and its edges. */
function tree(files: Record<string, string>): SeamEdge[] {
  const root = mkTemp("o2b-relocation-seams-");
  writeBoundariesTree(root, files);
  return collect(root).edges;
}

/** Directories of the synthetic trees: invented names no relocation moves. */
const SYNTHETIC_BOARD = "src/core/fixture-board/";
const SYNTHETIC_PULSE = "src/core/fixture-pulse/";
const SYNTHETIC_VIEW = "src/core/fixture-view/";
const SYNTHETIC_MIGRATION = "src/core/fixture-migration/";
const SYNTHETIC_OPENER = `${SYNTHETIC_BOARD}opener.ts`;
const SYNTHETIC_HTML_STATE = `${SYNTHETIC_BOARD}html-state.ts`;
const SYNTHETIC_WATCH_STATE = `${SYNTHETIC_PULSE}watch-state.ts`;
const SYNTHETIC_DEVICE_CONFIG = `${SYNTHETIC_MIGRATION}device-config.ts`;

/** The cases on the synthetic trees, by the same predicates as on the source tree. */
const SYNTHETIC = seamCases({
  board: SYNTHETIC_BOARD,
  pulse: SYNTHETIC_PULSE,
  view: SYNTHETIC_VIEW,
  migration: SYNTHETIC_MIGRATION,
  boardPages: [SYNTHETIC_OPENER, SYNTHETIC_HTML_STATE],
  pulsePages: [SYNTHETIC_WATCH_STATE],
  deviceConfig: SYNTHETIC_DEVICE_CONFIG,
});

describe("the seam cases reject every kind of edge on a synthetic tree", () => {
  test("a require() literal of a board page file fails case 1", () => {
    const edges = tree({
      [`${SYNTHETIC_BOARD}actions.ts`]: `export function open(): unknown { return require("./opener.ts"); }\n`,
      [SYNTHETIC_OPENER]: "export const opener = 1;\n",
    });
    expect(edges.filter(SYNTHETIC.isBoardSeam)).toEqual([
      {
        from: `${SYNTHETIC_BOARD}actions.ts`,
        to: SYNTHETIC_OPENER,
        kinds: ["value"],
        forms: ["require"],
      },
    ]);
  });

  test("a createRequire() loader of a board page file fails case 1", () => {
    const edges = tree({
      [`${SYNTHETIC_BOARD}actions.ts`]:
        `import { createRequire } from "node:module";\n` +
        `export function open(): unknown { return createRequire(import.meta.url)("./opener.ts"); }\n`,
      [SYNTHETIC_OPENER]: "export const opener = 1;\n",
    });
    expect(edges.filter(SYNTHETIC.isBoardSeam).map((edge) => [edge.from, edge.to])).toEqual([
      [`${SYNTHETIC_BOARD}actions.ts`, SYNTHETIC_OPENER],
    ]);
  });

  test("a pulse file that imports a board page file fails case 2", () => {
    const edges = tree({
      [SYNTHETIC_OPENER]: "export const opener = 1;\n",
      [`${SYNTHETIC_PULSE}adopt.ts`]: `export { opener } from "../fixture-board/opener.ts";\n`,
    });
    expect(edges.filter(SYNTHETIC.isPulseSeam).map((edge) => [edge.from, edge.to])).toEqual([
      [`${SYNTHETIC_PULSE}adopt.ts`, SYNTHETIC_OPENER],
    ]);
  });

  test("an added import of the device configuration in the migration unit fails case 6", () => {
    const edges = tree({
      [SYNTHETIC_DEVICE_CONFIG]: "export const device = 1;\n",
      [`${SYNTHETIC_MIGRATION}backup.ts`]: `export { device } from "./device-config.ts";\n`,
    });
    expect(edges.filter(SYNTHETIC.isDeviceConfigSeam).map((edge) => [edge.from, edge.to])).toEqual([
      [`${SYNTHETIC_MIGRATION}backup.ts`, SYNTHETIC_DEVICE_CONFIG],
    ]);
  });

  test("a dynamic import of a board page file from the view fails case 3", () => {
    const edges = tree({
      [SYNTHETIC_HTML_STATE]: "export const state = 1;\n",
      [`${SYNTHETIC_VIEW}auto-render.ts`]: `export function load(): Promise<unknown> { return import("../fixture-board/html-state.ts"); }\n`,
    });
    expect(edges.filter(SYNTHETIC.isViewSeam)).toEqual([
      {
        from: `${SYNTHETIC_VIEW}auto-render.ts`,
        to: SYNTHETIC_HTML_STATE,
        kinds: ["dynamic"],
        forms: ["dynamic-import"],
      },
    ]);
  });

  test("a type-only import of a pulse page file fails case 2", () => {
    const edges = tree({
      [SYNTHETIC_WATCH_STATE]: "export interface WatchState { readonly i: number }\n",
      [`${SYNTHETIC_PULSE}adopt.ts`]: `import type { WatchState } from "./watch-state.ts";\nexport type Adopted = WatchState;\n`,
    });
    expect(edges.filter(SYNTHETIC.isPulseSeam)).toEqual([
      {
        from: `${SYNTHETIC_PULSE}adopt.ts`,
        to: SYNTHETIC_WATCH_STATE,
        kinds: ["type"],
        forms: ["import-from"],
      },
    ]);
  });
});
