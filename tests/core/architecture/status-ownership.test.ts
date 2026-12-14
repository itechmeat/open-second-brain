/**
 * Operational status belongs to delivery (OpenSpec change
 * `decouple-store-and-diagnostics`, Decision 3): `core/brain/status.ts` is
 * catalogued under `core/delivery`, is still exported through
 * `core/brain/index.ts`, and imports no diagnostic implementation
 * directly. Its run-time reach (change `decouple-storage-and-diagnostics`,
 * task 4.5a) loads none of `core/brain/doctor.ts`, `core/brain/doctor/`,
 * the health checks or `core/brain/diagnostics.ts`; the one doctor-owned
 * file it still loads is the pure ISO time parser of
 * `core/brain/health/iso-time.ts`, through the embedding policy, whose
 * relocation to `core/text` the prerequisite change withheld.
 */
import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

import { buildGraph } from "../../../scripts/boundaries/graph.ts";
import { modules } from "../../../docs/module-catalogue.json";
import * as brain from "../../../src/core/brain/index.ts";

const ROOT = resolve(import.meta.dir, "..", "..", "..");
const STATUS = "src/core/brain/status.ts";
const DELIVERY = "core/delivery";
const DOCTOR = "core/brain/doctor";
const SOURCE = "src/";

interface CatalogueModule {
  readonly name: string;
  readonly units: ReadonlyArray<string>;
  readonly groups: ReadonlyArray<string>;
}

/** The catalogue module owning `path`, by unit directory or flat-root group. */
function ownerOf(path: string): string | undefined {
  return (modules as ReadonlyArray<CatalogueModule>).find(
    (module) =>
      module.units.some((unit) => path.startsWith(`${SOURCE}${unit}/`)) ||
      module.groups.some((group) => new Bun.Glob(`${SOURCE}${group}`).match(path)),
  )?.name;
}

describe("operational status under delivery", () => {
  const graph = buildGraph(ROOT);

  test("the catalogue assigns it to delivery", () => {
    expect(ownerOf(STATUS)).toBe(DELIVERY);
  });

  test("the brain index still exports it", () => {
    expect(typeof brain.computeBrainStatus).toBe("function");
  });

  test("its run-time reach loads no diagnostic implementation", () => {
    const seen = new Set<string>([STATUS]);
    const queue = [STATUS];
    while (queue.length > 0) {
      const from = queue.pop()!;
      for (const edge of graph.edges) {
        if (edge.external || edge.from !== from) continue;
        if (!edge.kinds.some((kind) => kind === "value" || kind === "dynamic")) continue;
        if (seen.has(edge.to)) continue;
        seen.add(edge.to);
        queue.push(edge.to);
      }
    }
    expect(seen.size).toBeGreaterThan(1);
    expect([...seen].filter((path) => ownerOf(path) === DOCTOR)).toEqual([
      "src/core/brain/health/iso-time.ts",
    ]);
  });

  test("it imports no diagnostic implementation directly", () => {
    const direct = graph.edges
      .filter((edge) => edge.from === STATUS && !edge.external)
      .map((edge) => edge.to);
    expect(direct.length).toBeGreaterThan(0);
    expect(direct.filter((to) => ownerOf(to) === DOCTOR)).toEqual([]);
  });
});
