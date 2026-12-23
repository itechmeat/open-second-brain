/**
 * What loads the engine: the check of an identifier does, minting one does
 * not. A file that only mints (the search schema and what stands on it)
 * reads no file of the engine when it loads. Neither does a file that takes
 * a setting key: the constants of the store import nothing of the engine.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { resolve } from "node:path";

import { buildGraph } from "../../../scripts/boundaries/graph.ts";

setDefaultTimeout(60_000);

const ENGINE = "src/core/store-engine/";
const loads = new Map<string, string[]>();
for (const edge of buildGraph(resolve(import.meta.dir, "..", "..", "..")).edges) {
  if (edge.external || !edge.kinds.includes("value")) continue;
  const targets = loads.get(edge.from);
  if (targets === undefined) loads.set(edge.from, [edge.to]);
  else targets.push(edge.to);
}

/** The files of the engine that load with `file`. */
function engineFilesOf(file: string): string[] {
  const seen = new Set([file]);
  for (const at of seen) for (const next of loads.get(at) ?? []) seen.add(next);
  return [...seen].filter((path) => path.startsWith(ENGINE));
}

describe("a setting key loads no engine", () => {
  const CONSTANTS = "src/core/store/constants.ts";

  test("the constants of the store import no file", () => {
    const graph = buildGraph(resolve(import.meta.dir, "..", "..", ".."));
    expect(graph.edges.filter((edge) => edge.from === CONSTANTS)).toEqual([]);
  });

  test("a file that takes one name of them", () => {
    const file = "src/core/rules/expiration.ts";
    expect(loads.get(file)).toContain(CONSTANTS);
    expect(engineFilesOf(file)).toEqual([]);
  });
});

describe("minting an identifier loads no engine", () => {
  for (const file of ["src/core/store/ulid.ts", "src/core/search/schema.ts"]) {
    test(file, () => {
      expect(engineFilesOf(file)).toEqual([]);
    });
  }

  test("a file that checks one loads the door and what stands behind it", () => {
    const found = engineFilesOf("src/core/store/store-paths.ts");
    expect(found).toContain(`${ENGINE}index.ts`);
    expect(found).toContain(`${ENGINE}ids.ts`);
  });
});
