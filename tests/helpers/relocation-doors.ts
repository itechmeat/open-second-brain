/**
 * Fixture trees for the tests of the `doors` command of the relocation
 * tool: one declared kernel module (`core/paths`) with a door and an
 * inner file, one shim in the flat root `core/brain` that forwards to
 * the inner file, and a catalogue that plans the paths and sessions
 * units. A test overrides or adds the files its scenario needs.
 */

import { relocate } from "../../scripts/relocate.ts";
import type { RunResult } from "../../scripts/relocation/run.ts";
import { catalogue, declaration, shim } from "./boundaries-modules-fixture.ts";
import { relocationFixtures } from "./relocation-tree.ts";

export { readTree, snapshotTree } from "./relocation-tree.ts";

/** The door of the declared fixture module. */
export const PATHS_DOOR = "src/core/paths/index.ts";
/** The inner file of the declared fixture module. */
export const PATHS_TIME = "src/core/paths/time.ts";
/** The shim in the flat root that forwards to the inner file. */
export const TIME_SHIM = "src/core/brain/time.ts";

/** One forwarded name of a candidate, as the report lists it. */
export interface ForwardedNameView {
  readonly name: string;
  readonly importerCount: number;
  readonly drained: boolean;
}

/** One candidate of the report. */
export interface CandidateView {
  readonly path: string;
  readonly kind: string;
  readonly door: string;
  readonly importerCount: number;
  readonly forwardedNames: ReadonlyArray<ForwardedNameView>;
  readonly references: ReadonlyArray<string>;
  readonly drained: boolean;
}

/** One retargeted statement of the report. */
export interface RetargetView {
  readonly importer: string;
  readonly line: number;
  readonly oldTarget: string;
  readonly door: string;
}

/** One kept statement of the report. */
export interface KeptView {
  readonly importer: string;
  readonly line: number;
  readonly oldTarget: string;
  readonly reason: string;
  readonly names: ReadonlyArray<string>;
}

/** One mock argument of the report. */
export interface MockView {
  readonly importer: string;
  readonly line: number;
  readonly oldTarget: string;
  readonly specifier: string;
}

/** The doors fields of one report, as the tests read them. */
export interface DoorsReportView {
  readonly command: string;
  readonly dryRun: boolean;
  readonly edited: ReadonlyArray<{ readonly path: string; readonly replacements: number }>;
  readonly refusals: ReadonlyArray<{
    readonly from: string;
    readonly code: string;
    readonly detail: string;
  }>;
  readonly candidates: ReadonlyArray<CandidateView>;
  readonly retargeted: ReadonlyArray<RetargetView>;
  readonly kept: ReadonlyArray<KeptView>;
  readonly mocks: ReadonlyArray<MockView>;
  readonly createdForwarders: ReadonlyArray<string>;
  readonly drained: ReadonlyArray<string>;
  readonly followUps: ReadonlyArray<string>;
}

/** The catalogue text of the default fixture tree. */
export const DOORS_CATALOGUE = catalogue(
  { name: "core/paths", layer: "kernel" },
  { name: "core/sessions", layer: "domain", allow: ["core/paths"] },
  { name: "cli", layer: "composition", units: ["cli"] },
);

/** The inner file of the fixture module. */
export const PATHS_TIME_TEXT =
  `export const now = (): string => "now";\n` +
  `export const isoSecond = (): string => "clock";\n` +
  `export interface Shape {\n  readonly a: number;\n}\n`;

/** The files of the default fixture tree, with `changes` applied (`null` drops a file). */
export function doorsFiles(changes: Record<string, string | null> = {}): Record<string, string> {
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

  return { tree, doorsTree, runDoors };
}

/** The report of a `doors` run, read through the doors fields. */
export function doorsReport(result: RunResult): DoorsReportView {
  return result.report as unknown as DoorsReportView;
}

/** The kept statements of one importer. */
export function keptOf(report: DoorsReportView, importer: string): KeptView[] {
  return report.kept.filter((entry) => entry.importer === importer);
}

/** The candidate of one path, or `undefined`. */
export function candidateOf(report: DoorsReportView, path: string): CandidateView | undefined {
  return report.candidates.find((entry) => entry.path === path);
}
