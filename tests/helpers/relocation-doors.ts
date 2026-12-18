/**
 * Fixture trees for the tests of the `doors` command of the relocation
 * tool: one declared kernel module (`core/paths`) with a door and an
 * inner file, one shim in the flat root `core/brain` that forwards to
 * the inner file, and a catalogue that plans the paths and sessions
 * units. A test overrides or adds the files its scenario needs.
 */

import { relocate } from "../../scripts/relocate.ts";
import type { RunResult } from "../../scripts/relocation/run.ts";
import type { DoorsCandidate, DoorsKept, Report } from "../../scripts/relocation/types.ts";
import { catalogue, declaration, shim } from "./boundaries-modules-fixture.ts";
import { relocationFixtures } from "./relocation-tree.ts";

export { readTree, snapshotTree } from "./relocation-tree.ts";

/** The door of the declared fixture module. */
export const PATHS_DOOR = "src/core/paths/index.ts";
/** The inner file of the declared fixture module. */
export const PATHS_TIME = "src/core/paths/time.ts";
/** The shim in the flat root that forwards to the inner file. */
export const TIME_SHIM = "src/core/brain/time.ts";

/** The fields every report of a `doors` run holds. */
const DOORS_FIELDS = [
  "candidates",
  "retargeted",
  "kept",
  "mocks",
  "createdForwarders",
  "drained",
  "followUps",
] as const;

/** The report of a `doors` run, with every doors field present. */
export type DoorsReportView = Report & Required<Pick<Report, (typeof DOORS_FIELDS)[number]>>;

/** The catalogue text of the default fixture tree. */
const DOORS_CATALOGUE = catalogue(
  { name: "core/paths", layer: "kernel" },
  { name: "core/sessions", layer: "domain", allow: ["core/paths"] },
  { name: "cli", layer: "composition", units: ["cli"] },
);

/** The inner file of the fixture module. */
const PATHS_TIME_TEXT =
  `export const now = (): string => "now";\n` +
  `export const isoSecond = (): string => "clock";\n` +
  `export interface Shape {\n  readonly a: number;\n}\n`;

/** The files of the default fixture tree, with `changes` applied (`null` drops a file). */
function doorsFiles(changes: Record<string, string | null> = {}): Record<string, string> {
  const files: Record<string, string> = {
    "docs/module-catalogue.json": DOORS_CATALOGUE,
    "src/core/paths/module.json": declaration("kernel"),
    "src/core/paths/index.ts": `export { now } from "./time.ts";\n`,
    "src/core/paths/time.ts": PATHS_TIME_TEXT,
    [TIME_SHIM]: shim("../paths/time.ts"),
  };
  for (const [path, text] of Object.entries(changes)) {
    if (text === null) delete files[path];
    else files[path] = text;
  }
  return files;
}

/** A fixture factory bound to one test file's temporary directories. */
export function doorsFixtures() {
  const { tree } = relocationFixtures();

  /** A tree of the default fixture files with `changes` applied. */
  function doorsTree(changes: Record<string, string | null> = {}): string {
    return tree(doorsFiles(changes));
  }

  /** Run the `doors` command in-process on `root`. */
  function runDoors(root: string, args: ReadonlyArray<string> = []): RunResult {
    return relocate(["doors", "--root", root, ...args], root);
  }

  return { doorsTree, runDoors };
}

/** The report of a `doors` run, read through the doors fields. */
export function doorsReport(result: RunResult): DoorsReportView {
  const report = result.report;
  const missing = DOORS_FIELDS.filter((field) => report[field] === undefined);
  if (missing.length > 0) throw new Error(`not a doors report, missing ${missing.join(", ")}`);
  return report as DoorsReportView;
}

/** The kept statements of one importer. */
export function keptOf(report: DoorsReportView, importer: string): DoorsKept[] {
  return report.kept.filter((entry) => entry.importer === importer);
}

/** The candidate of one path, or `undefined`. */
export function candidateOf(report: DoorsReportView, path: string): DoorsCandidate | undefined {
  return report.candidates.find((entry) => entry.path === path);
}
