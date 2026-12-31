#!/usr/bin/env bun
/**
 * Writes the summary of a release from the raw results of one arm, or
 * checks the summaries the repository keeps.
 *
 * Usage: bun benchmarks/summary.ts --release <version> [--arm base|candidate]
 *          <results.jsonl>...
 *        bun benchmarks/summary.ts --check
 *
 * `--arm` names the arm the release ran as, `base` without it. The results
 * of `control` go with it when they are of the same build; a check without
 * them names the kept summary that shows its control. Exit code 1: no
 * summary can be made of the results, and no file was written.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { currentOf, expectedOf } from "./lib/current.ts";
import { loadParts, PARTS_ROOT } from "./lib/registry.ts";
import { readNamedResults, ResultFault } from "./lib/result.ts";
import {
  keptSummaries,
  knownOf,
  readSummary,
  RELEASES,
  summarise,
  SUMMARISED,
  type Summary,
} from "./lib/summary.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    release: { type: "string" },
    arm: { type: "string", default: "base" },
    check: { type: "boolean", default: false },
  },
});
const parts = await loadParts(PARTS_ROOT);
const known = knownOf(parts);

/** The summary of the arm that was named, or the end of the command with the reason. */
function summaryFrom(files: readonly string[], release: string): Summary {
  try {
    const earlier = keptSummaries(known).filter(
      (kept) => kept.release.localeCompare(release, "en", { numeric: true }) < 0,
    );
    const results = readNamedResults(files);
    const own = results.filter((line) => line.arm === values.arm);
    const options = { current: currentOf(parts), expected: expectedOf(parts, own) };
    return summarise(results, release, known, options, values.arm, earlier);
  } catch (error) {
    if (!(error instanceof ResultFault)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}

if (values.check) {
  for (const name of readdirSync(RELEASES).filter((file) => file.endsWith(".json"))) {
    try {
      readSummary(JSON.parse(readFileSync(join(RELEASES, name), "utf8")), known);
      console.log(`${name} is sound`);
    } catch (error) {
      console.error(`${name}: ${(error as Error).message}`);
      process.exitCode = 1;
    }
  }
} else if (values.release === undefined || positionals.length === 0) {
  console.error("name the release and at least one file of results");
  process.exit(2);
} else if (!(SUMMARISED as readonly string[]).includes(values.arm)) {
  console.error(`--arm takes ${SUMMARISED.join(" or ")}, not ${values.arm}`);
  process.exit(2);
} else {
  const summary = summaryFrom(positionals, values.release);
  const file = join(RELEASES, `${values.release}.json`);
  writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`${summary.quality.length} checks and ${summary.figures.length} figures written`);
  const without = summary.quality.filter(({ control }) => control === null);
  if (without.length > 0) {
    const places = [...new Set(without.map(({ control_in: release }) => release ?? "no release"))];
    console.log(`${without.length} checks without a control arm, shown in: ${places.join(", ")}`);
  }
}
