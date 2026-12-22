/**
 * Which files the store migration unit takes past a door, and from whom:
 * files of a host, files of a module the unit may not import, inner files
 * of a declared module, forwarding files, and the files of search, which
 * has no door yet. The classes are those of the boundary measurement
 * (`bun run boundaries:measure -- --module core/store-migration`); this
 * list adds which file of the unit holds each import.
 *
 * The list only shrinks. An edge that is gone leaves the list in the same
 * change; a new one is a finding, never a new line.
 */
import { expect, setDefaultTimeout, test } from "bun:test";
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
  host: {
    "config.ts": [
      "auto-probe",
      "auto-removal",
      "auto-report",
      "cohort-here",
      "gate-state",
      "lane-id-repair",
      "migrate",
      "move-into-vault",
    ],
    "runtime/device-config.ts": ["migrate", "outcome", "rollback"],
    "runtime/permission-warnings.ts": ["outcome"],
    "runtime/platform-dirs.ts": ["auto-state", "auto-worker", "lane-id-repair", "move-into-vault"],
    "runtime/process-alive.ts": [
      "auto-removal",
      "auto-state",
      "gate-state",
      "quiesce",
      "spill-map",
    ],
    "runtime/process-identity.ts": ["auto-state", "auto-worker", "gate-state", "quiesce"],
  },
  later: {
    "surface/procedural-graph.ts": ["retire-adopted"],
    "surface/skills-dir.ts": ["local-state"],
  },
  inner: {
    "brain/policy/defaults.ts": ["brain-settings"],
    "brain/policy/permissions/document-source.ts": ["outcome"],
    "brain/policy/permissions/document.ts": ["brain-settings"],
    "brain/policy/permissions/legacy-conflict.ts": ["outcome"],
    "brain/policy/settings-keys.ts": ["brain-settings"],
    "brain/secrets/owner-only-copy.ts": ["backup", "local-state"],
    "brain/secrets/owner-protection.ts": ["backup", "local-state"],
    "claims/schema-pack-store.ts": ["brain-settings"],
    "rules/gates/legacy-archive.ts": [
      "auto-removal",
      "gate-state",
      "migrate",
      "quiesce",
      "removal",
      "rollback",
    ],
    "rules/preference-store.ts": ["exporters"],
    "rules/preference.ts": ["exporters", "row-records"],
  },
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
