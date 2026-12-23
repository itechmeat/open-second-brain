/**
 * The directions around the pulse board (OpenSpec change
 * `pulse-board-door`, requirement "The local page lives in the host
 * group"): no import of the module reaches a host module, the page service
 * or the human view, in any form, and no file of the human view imports
 * the page service. The baseline of the boundary gate tolerates recorded
 * breaches; this test states the directions without it.
 */

import { expect, test } from "bun:test";
import { resolve } from "node:path";

import { readCatalogue, type Catalogue } from "../../scripts/boundaries/catalogue.ts";
import { buildGraph } from "../../scripts/boundaries/graph.ts";
import { plannedModules } from "../../scripts/boundaries/planned.ts";
import type { ModuleGraph } from "../../scripts/boundaries/types.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { writeBoundariesTree } from "../helpers/boundaries-tree.ts";

const ROOT = resolve(import.meta.dir, "..", "..");
const BOARD = "src/core/pulse/";
const PAGES = "src/core/pages/";
const VIEW = "src/core/view/";
const mkTemp = tempDirs();

function catalogueOf(root: string): Catalogue {
  const read = readCatalogue(root);
  if ("error" in read) throw new Error(read.error);
  return read.catalogue;
}

/** Every import that runs against a direction of the board, as `from -> to`. */
function againstDirection(graph: ModuleGraph, catalogue: Catalogue): string[] {
  const { moduleOf } = plannedModules(graph, catalogue);
  const layerOf = new Map(catalogue.modules.map((module) => [module.name, module.layer]));
  const isHost = (path: string): boolean => {
    const owner = moduleOf.get(path);
    return owner !== undefined && layerOf.get(owner) === "host";
  };
  return graph.edges
    .filter((edge) => !edge.external)
    .filter(({ from, to }) =>
      from.startsWith(BOARD)
        ? to.startsWith(PAGES) || to.startsWith(VIEW) || isHost(to)
        : from.startsWith(VIEW) && to.startsWith(PAGES),
    )
    .map((edge) => `${edge.from} -> ${edge.to}`)
    .toSorted();
}

test("the board reaches no host module, page service or human view, and the view no page service", () => {
  const graph = buildGraph(ROOT);
  expect(graph.errors).toEqual([]);
  expect(graph.edges.some((edge) => edge.from.startsWith(BOARD))).toBe(true);
  expect(graph.edges.some((edge) => edge.from.startsWith(VIEW))).toBe(true);
  expect(graph.edges.some((edge) => edge.to.startsWith(PAGES))).toBe(true);
  expect(againstDirection(graph, catalogueOf(ROOT))).toEqual([]);
}, 60_000);

test("an import against a direction is found in every form", () => {
  const root = mkTemp("pulse-direction-");
  writeBoundariesTree(root, {
    "src/core/pages/page.ts": "export type Page = string;\nexport const page = 1;\n",
    "src/core/view/render.ts": 'import { page } from "../pages/page.ts";\nexport const r = page;\n',
    "src/core/runtime/host.ts": "export const host = 1;\n",
    "src/core/pulse/typed.ts":
      'import type { Page } from "../pages/page.ts";\nexport type P = Page;\n',
    "src/core/pulse/late.ts": 'export const late = () => import("../view/render.ts");\n',
    "src/core/pulse/value.ts": 'export { host } from "../runtime/host.ts";\n',
    "src/core/pulse/own.ts": 'export { host } from "./value.ts";\n',
  });
  expect(againstDirection(buildGraph(root), catalogueOf(ROOT))).toEqual([
    "src/core/pulse/late.ts -> src/core/view/render.ts",
    "src/core/pulse/typed.ts -> src/core/pages/page.ts",
    "src/core/pulse/value.ts -> src/core/runtime/host.ts",
    "src/core/view/render.ts -> src/core/pages/page.ts",
  ]);
});
