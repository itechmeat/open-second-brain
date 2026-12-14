/**
 * The child of a fault proof (`faults.ts`): loads the staged copy of
 * `fold.ts` named by its first argument, checks that its `foldPulse` is not
 * the checkout's, runs the generated property of the row named by its
 * second argument against it and replays the row's kept traces against
 * it, and prints one JSON report. It changes no file.
 *
 *   bun tests/verification/pulse/fault-child.ts <staged fold.ts> <row>
 */
import fc from "fast-check";
import { pathToFileURL } from "node:url";

import { foldPulse as checkoutFold } from "../../../src/core/pulse/fold.ts";
import { PULSE_ROWS, type PulseRow } from "./matrix.ts";
import { PROPERTY_RUNS, PROPERTY_SEED, rowProperty } from "./properties.ts";
import { replayTrace, type Fold } from "./replay.ts";
import { KEPT_DIR, readTraces } from "./traces.ts";

const [file, row] = process.argv.slice(2);
if (
  file === undefined ||
  row === undefined ||
  !(PULSE_ROWS as ReadonlyArray<string>).includes(row)
) {
  console.error("usage: fault-child.ts <staged fold.ts> <row>");
  process.exit(2);
}
const staged = (await import(pathToFileURL(file).href)) as { readonly foldPulse: Fold };
const result = fc.check(rowProperty(row as PulseRow, staged.foldPulse), {
  seed: PROPERTY_SEED,
  numRuns: PROPERTY_RUNS,
});
const replay = [...readTraces(KEPT_DIR)]
  .filter(([name]) => name.startsWith(`${row}-`))
  .map(([name, trace]) => ({ trace: name, problems: replayTrace(trace, staged.foldPulse) }));
console.log(
  JSON.stringify({
    loaded: file,
    distinct: staged.foldPulse !== checkoutFold,
    property: {
      failed: result.failed,
      message: result.errorInstance instanceof Error ? result.errorInstance.message : null,
      seed: result.seed,
      path: result.counterexamplePath ?? null,
      counterexample: result.counterexample?.[0] ?? null,
    },
    replay,
  }),
);
