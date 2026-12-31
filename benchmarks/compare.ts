#!/usr/bin/env bun
/**
 * Compares two arms over quality, cost and time under the rule of a cut.
 *
 * Usage: bun benchmarks/compare.ts <results.jsonl>...
 *          [--base <arm>] [--candidate <arm>] [--control <arm>]
 *          [--scenario <id>[/<check>]]... [--release <version>]
 *        bun benchmarks/compare.ts <results.jsonl>... --baseline
 *          [--scenario <id>[/<check>]]...
 *
 * With `--scenario` it judges what is named and nothing else. Without it
 * every metric is judged when the results hold one, and every scenario
 * when they hold one; what has no result is reported as not measured. With `--release` the summary
 * of that release is the base of each size and time the base arm of these
 * results does not hold.
 * With `--baseline` it says of each check whether it may judge a cut, by
 * the first sample of the base release alone. Exit code 1: a loss, or
 * something that was not measured or cannot be compared.
 */
import { parseArgs } from "node:util";

import { compare, eligibility, namer, type CompareOptions } from "./lib/compare.ts";
import { currentOf, expectedOf, wantedOf } from "./lib/current.ts";
import { loadParts, PartFault, PARTS_ROOT } from "./lib/registry.ts";
import { renderComparison } from "./lib/report.ts";
import { readNamedResults, ResultFault } from "./lib/result.ts";
import { knownOf, summaryOf } from "./lib/summary.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    base: { type: "string", default: "base" },
    candidate: { type: "string", default: "candidate" },
    control: { type: "string", default: "control" },
    baseline: { type: "boolean", default: false },
    scenario: { type: "string", multiple: true },
    release: { type: "string" },
  },
});
if (positionals.length === 0) {
  console.error("name at least one file of results");
  process.exit(2);
}

async function run(): Promise<number> {
  const { base, candidate, control, release, scenario } = values;
  const parts = await loadParts(PARTS_ROOT);
  const lines = readNamedResults(positionals);
  const options: CompareOptions = {
    base,
    control,
    current: currentOf(parts),
    ...(release === undefined ? {} : { released: summaryOf(release, knownOf(parts)).figures }),
    ...(scenario === undefined
      ? { expected: expectedOf(parts, lines) }
      : { wanted: wantedOf(parts, scenario) }),
  };
  if (!values.baseline) {
    const report = compare(lines, { ...options, candidate });
    console.log(renderComparison(report));
    return report.failed ? 1 : 0;
  }
  const checks = eligibility(lines, options);
  const nameOf = namer(checks);
  for (const one of checks) {
    const { passed, rounds } = one.base;
    console.log(`${nameOf(one)} (${one.class}): ${passed} of ${rounds}, ${one.status}`);
  }
  console.log(renderComparison(compare(lines, { ...options, candidate: null })));
  return checks.length > 0 && checks.every(({ status }) => status === "eligible") ? 0 : 1;
}

try {
  process.exit(await run());
} catch (error) {
  if (!(error instanceof ResultFault || error instanceof PartFault)) throw error;
  console.error(error.message);
  process.exit(1);
}
