#!/usr/bin/env bun
/**
 * Proves without a model that every check of every scenario can fail.
 *
 * Usage: bun benchmarks/selftest.ts [<scenario>...]
 */
import { loadParts, PartFault, PARTS_ROOT } from "./lib/registry.ts";
import { selfTest } from "./lib/selftest.ts";

const parts = await loadParts(PARTS_ROOT).catch((error: unknown) => {
  if (!(error instanceof PartFault)) throw error;
  console.error(error.message);
  process.exit(2);
});
const asked = process.argv.slice(2);
const unknown = asked.filter((id) => !parts.scenarios.has(id));
if (unknown.length > 0) {
  console.error(
    `no scenario ${unknown.join(", ")}; there are ${[...parts.scenarios.keys()].join(", ")}`,
  );
  process.exit(2);
}
const { faults, results } = selfTest(parts, asked.length > 0 ? asked : undefined);
for (const fault of faults) console.error(fault);
console.log(`${results} results judged, ${faults.length} faults`);
process.exit(faults.length > 0 ? 1 : 0);
