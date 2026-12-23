/**
 * Which files the store migration unit takes past a door, and from whom:
 * only files of search, which has no door yet. A file of a host, of a
 * module the unit may not import, an inner file of a declared module or a
 * forwarding file would be listed under its class. The classes are those of the boundary measurement
 * (`bun run boundaries:measure -- --module core/store-migration`); this
 * list adds which file of the unit holds each import.
 *
 * The list only shrinks. An edge that is gone leaves the list in the same
 * change; a new one is a finding, never a new line.
 */
import { expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { moduleListing } from "../../scripts/boundaries/measure-module.ts";
import { measureTree } from "../../scripts/boundaries/measure-save.ts";

setDefaultTimeout(60_000);

const UNIT = "core/store-migration";
const UNIT_ROOT = `src/${UNIT}/`;
const SEARCH_ROOT = "src/core/search/";
const ROOT = join(import.meta.dir, "..", "..");

/** By class, the file taken (below `src/core/`) and the files of the unit that take it. */
type Edges = Record<string, Record<string, string[]>>;

const EDGES: Edges = {
  search: {
    "search/brain-store/constants.ts": ["dry-run"],
    "search/brain-store/record-text.ts": ["migration-records"],
    "search/freshen.ts": ["surface-map"],
    "search/index-estimate.ts": ["dry-run"],
    "search/store-family.ts": ["legacy-claims", "legacy-scan"],
    "search/store/writer-lock.ts": ["state-migrate"],
  },
};

function currentEdges(): Edges {
  const measured = measureTree(ROOT);
  if ("errors" in measured) throw new Error(measured.errors.join("\n"));
  const { inputs } = measured.measurement;
  const result = moduleListing(inputs, UNIT);
  if (!("listing" in result)) throw new Error(JSON.stringify(result));
  const out: Edges = {};
  const add = (marker: string, target: string): void => {
    const from = inputs.graph.edges
      .filter((edge) => edge.to === target && edge.from.startsWith(UNIT_ROOT))
      .map((edge) => edge.from.slice(UNIT_ROOT.length, -".ts".length));
    (out[marker] ??= {})[target.slice("src/core/".length)] = [...new Set(from)].toSorted();
  };
  for (const { marker, path } of result.listing.markers) {
    if (!path.startsWith(SEARCH_ROOT)) add(marker, path);
  }
  for (const edge of inputs.graph.edges) {
    if (edge.from.startsWith(UNIT_ROOT) && edge.to.startsWith(SEARCH_ROOT)) add("search", edge.to);
  }
  return out;
}

test("the unit takes no file past a door but the listed ones", () => {
  expect(currentEdges()).toEqual(EDGES);
});

/** What composes the machine and the process the unit works with: its callers', never its own. */
const COMPOSERS =
  /\b(?:machinePlace|processFacts|machineStateRoot|processDirsEnv|defaultConfigPath|resolveDeviceId|resolveAppendShardId|resolveConfiguredStoreRoot|homedir|hostname)\b|\bprocess\.(?:pid|env|once|kill)\b/;

test("no file of the unit reads the machine or the process past its caller", () => {
  const found: string[] = [];
  for (const rel of new Bun.Glob("**/*.ts").scanSync(join(ROOT, UNIT_ROOT))) {
    const text = readFileSync(join(ROOT, UNIT_ROOT, rel), "utf8");
    for (const [index, line] of text.split("\n").entries()) {
      if (/^\s*(?:\/\/|\/?\*)/.test(line)) continue;
      if (COMPOSERS.test(line)) found.push(`${rel}:${index + 1}: ${line.trim()}`);
    }
  }
  expect(found).toEqual([]);
});
