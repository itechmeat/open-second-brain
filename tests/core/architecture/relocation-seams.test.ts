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

/** The one list of the twenty-two paths the combined relocation moves. */
const MOVING: ReadonlyArray<string> = [
  "src/core/board/desktop.ts",
  "src/core/board/html-paths.ts",
  "src/core/board/html-state.ts",
  "src/core/board/opener.ts",
  "src/core/board/render-html.ts",
  "src/core/pulse/watch.ts",
  "src/core/pulse/watch-state.ts",
  "src/core/pulse/watch-unit.ts",
  "src/core/pulse/web-app.ts",
  "src/core/pulse/web-board.ts",
  "src/core/pulse/web-notify.ts",
  "src/core/pulse/web-page.ts",
  "src/core/pulse/web-port.ts",
  "src/core/pulse/web-seen-body.ts",
  "src/core/pulse/web-server.ts",
  "src/core/pulse/web-settings.ts",
  "src/core/pulse/web-wake.ts",
  "src/core/pulse/web-write-gate.ts",
  "src/core/store-migration/removal-marker.ts",
  "src/core/store-migration/legacy-kept.ts",
  "src/core/store-migration/owner-only-copy.ts",
  "src/core/store-migration/device-config.ts",
];

const BOARD_PAGES = new Set(MOVING.filter((path) => path.startsWith("src/core/board/")));
const PULSE_PAGES = new Set(MOVING.filter((path) => path.startsWith("src/core/pulse/")));
const PAGE_FILES = new Set([...BOARD_PAGES, ...PULSE_PAGES]);
const REMOVAL_MARKER = "src/core/store-migration/removal-marker.ts";
const LEGACY_KEPT = "src/core/store-migration/legacy-kept.ts";
const OWNER_ONLY_COPY = "src/core/store-migration/owner-only-copy.ts";
const DEVICE_CONFIG = "src/core/store-migration/device-config.ts";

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
 * `[]`.
 */
const KNOWN = {
  /** Case 1: five from the board. */
  board: [
    valueEdge("src/core/board/actions.ts", "src/core/board/html-state.ts"),
    valueEdge("src/core/board/show.ts", "src/core/board/desktop.ts"),
    valueEdge("src/core/board/show.ts", "src/core/board/html-paths.ts"),
    valueEdge("src/core/board/show.ts", "src/core/board/html-state.ts"),
    valueEdge("src/core/board/show.ts", "src/core/board/opener.ts"),
  ],
  /** Case 2: six from the pulse board. */
  pulse: [
    valueEdge("src/core/pulse/adopt.ts", "src/core/pulse/web-wake.ts"),
    valueEdge("src/core/pulse/handler.ts", "src/core/pulse/web-wake.ts"),
    valueEdge("src/core/pulse/move.ts", "src/core/pulse/web-wake.ts"),
    valueEdge("src/core/pulse/project-names.ts", "src/core/pulse/web-wake.ts"),
    valueEdge("src/core/pulse/project-order.ts", "src/core/pulse/web-wake.ts"),
    valueEdge("src/core/pulse/session-block.ts", "src/core/pulse/watch-state.ts"),
  ],
  /** Case 3: four from the view, the type-only import and the `require()` among them. */
  view: [
    valueEdge("src/core/view/auto-render.ts", "src/core/board/html-paths.ts"),
    {
      from: "src/core/view/auto-render.ts",
      to: "src/core/board/html-state.ts",
      kinds: ["type"],
      forms: ["import-type"],
    },
    {
      from: "src/core/view/auto-render.ts",
      to: "src/core/board/html-state.ts",
      kinds: ["value"],
      forms: ["require"],
    },
    valueEdge("src/core/view/pulse-page.ts", "src/core/pulse/watch-state.ts"),
  ],
  /** Case 4: the two migration tails to a file planned for the domain row. */
  migration: [
    {
      from: "src/core/store-migration/legacy-kept.ts",
      to: "src/core/brain/gates/legacy-archive.ts",
      kinds: ["value"],
      forms: ["re-export"],
      module: "core/rules",
      layer: "domain",
    },
    {
      from: "src/core/store-migration/removal-marker.ts",
      to: "src/core/brain/gates/legacy-archive.ts",
      kinds: ["value"],
      forms: ["import-from", "re-export"],
      module: "core/rules",
      layer: "domain",
    },
  ],
  /** Case 5: the owner-only copy to a file planned for the host row. */
  ownerCopy: [
    {
      from: "src/core/store-migration/owner-only-copy.ts",
      to: "src/core/runtime/owner-acl.ts",
      kinds: ["value"],
      forms: ["import-from"],
      module: "core/machine",
    },
  ],
  /** Case 6: the three migration files that import the device configuration. */
  deviceConfig: [
    valueEdge("src/core/store-migration/migrate.ts", DEVICE_CONFIG),
    valueEdge("src/core/store-migration/outcome.ts", DEVICE_CONFIG),
    valueEdge("src/core/store-migration/rollback.ts", DEVICE_CONFIG),
  ],
};

/** Case 1: a board file that is no page file imports a board or pulse page file. */
const isBoardSeam = (edge: SeamEdge): boolean =>
  edge.from.startsWith("src/core/board/") && !BOARD_PAGES.has(edge.from) && PAGE_FILES.has(edge.to);

/** Case 2: a pulse file that is no page file imports a board or pulse page file. */
const isPulseSeam = (edge: SeamEdge): boolean =>
  edge.from.startsWith("src/core/pulse/") && !PULSE_PAGES.has(edge.from) && PAGE_FILES.has(edge.to);

/** Case 3: a view file imports a board or pulse page file. */
const isViewSeam = (edge: SeamEdge): boolean =>
  edge.from.startsWith("src/core/view/") && PAGE_FILES.has(edge.to);

/** Case 6: a file of the migration unit imports the device configuration. */
const isDeviceConfigSeam = (edge: SeamEdge): boolean =>
  edge.to === DEVICE_CONFIG && edge.from.startsWith("src/core/store-migration/");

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

  test("case 1: no board file outside the five page files imports a board or pulse page file (five pinned on the base)", () => {
    expect(REAL.edges.filter(isBoardSeam)).toEqual(KNOWN.board);
  });

  test("case 2: no pulse file outside the thirteen page files imports a board or pulse page file (six pinned on the base)", () => {
    expect(REAL.edges.filter(isPulseSeam)).toEqual(KNOWN.pulse);
  });

  test("case 3: no view file imports a board or pulse page file (four pinned on the base)", () => {
    expect(REAL.edges.filter(isViewSeam)).toEqual(KNOWN.view);
  });

  test("case 4: the two migration files import only kernel or storage files, and each other (two pinned on the base)", () => {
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

  test("case 5: the owner-only copy imports no host row file (one pinned on the base)", () => {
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

  test("case 6: no migration file imports device-config.ts (three pinned on the base), no file outside the unit imports it, and moving it to the host row adds no direction proposal", () => {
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
    moduleOf.set(moved, "core/machine");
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

describe("the seam cases reject every kind of edge on a synthetic tree", () => {
  test("a require() literal of a board page file fails case 1", () => {
    const edges = tree({
      "src/core/board/actions.ts": `export function open(): unknown { return require("./opener.ts"); }\n`,
      "src/core/board/opener.ts": "export const opener = 1;\n",
    });
    expect(edges.filter(isBoardSeam)).toEqual([
      {
        from: "src/core/board/actions.ts",
        to: "src/core/board/opener.ts",
        kinds: ["value"],
        forms: ["require"],
      },
    ]);
  });

  test("a createRequire() loader of a board page file fails case 1", () => {
    const edges = tree({
      "src/core/board/actions.ts":
        `import { createRequire } from "node:module";\n` +
        `export function open(): unknown { return createRequire(import.meta.url)("./opener.ts"); }\n`,
      "src/core/board/opener.ts": "export const opener = 1;\n",
    });
    expect(edges.filter(isBoardSeam).map((edge) => [edge.from, edge.to])).toEqual([
      ["src/core/board/actions.ts", "src/core/board/opener.ts"],
    ]);
  });

  test("a pulse file that imports a board page file fails case 2", () => {
    const edges = tree({
      "src/core/board/opener.ts": "export const opener = 1;\n",
      "src/core/pulse/adopt.ts": `export { opener } from "../board/opener.ts";\n`,
    });
    expect(edges.filter(isPulseSeam).map((edge) => [edge.from, edge.to])).toEqual([
      ["src/core/pulse/adopt.ts", "src/core/board/opener.ts"],
    ]);
  });

  test("an added import of the device configuration in the migration unit fails case 6", () => {
    const edges = tree({
      "src/core/store-migration/device-config.ts": "export const device = 1;\n",
      "src/core/store-migration/backup.ts": `export { device } from "./device-config.ts";\n`,
    });
    expect(edges.filter(isDeviceConfigSeam).map((edge) => [edge.from, edge.to])).toEqual([
      ["src/core/store-migration/backup.ts", DEVICE_CONFIG],
    ]);
  });

  test("a dynamic import of a board page file from the view fails case 3", () => {
    const edges = tree({
      "src/core/board/html-state.ts": "export const state = 1;\n",
      "src/core/view/auto-render.ts": `export function load(): Promise<unknown> { return import("../board/html-state.ts"); }\n`,
    });
    expect(edges.filter(isViewSeam)).toEqual([
      {
        from: "src/core/view/auto-render.ts",
        to: "src/core/board/html-state.ts",
        kinds: ["dynamic"],
        forms: ["dynamic-import"],
      },
    ]);
  });

  test("a type-only import of a pulse page file fails case 2", () => {
    const edges = tree({
      "src/core/pulse/watch-state.ts": "export interface WatchState { readonly i: number }\n",
      "src/core/pulse/adopt.ts": `import type { WatchState } from "./watch-state.ts";\nexport type Adopted = WatchState;\n`,
    });
    expect(edges.filter(isPulseSeam)).toEqual([
      {
        from: "src/core/pulse/adopt.ts",
        to: "src/core/pulse/watch-state.ts",
        kinds: ["type"],
        forms: ["import-from"],
      },
    ]);
  });
});
