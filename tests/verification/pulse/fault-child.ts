/**
 * The child of a fault proof (`faults.ts`): opens the group `fold` of the
 * door beside the staged `fold.ts` named by its first argument, checks that
 * its `foldPulse` is the one of that file and not the checkout's, runs the generated property of the row named by its
 * second argument against it and replays the row's kept traces against
 * it, and prints one JSON report. It changes no file.
 *
 *   bun tests/verification/pulse/fault-child.ts <staged fold.ts> <row>
 */
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { openPulse } from "../../../src/core/pulse/index.ts";
import { checkProperty } from "../../helpers/check-property.ts";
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
/** The binding a fold file declares. */
interface FoldFile {
  readonly foldPulse: Fold;
}
const door = (await import(pathToFileURL(join(dirname(file), "index.ts")).href)) as {
  readonly openPulse: () => { readonly fold: () => Promise<FoldFile> };
};
const [staged, stagedFile, checkout] = await Promise.all([
  door.openPulse().fold(),
  import(pathToFileURL(file).href) as Promise<FoldFile>,
  openPulse().fold(),
]);
const result = await checkProperty(rowProperty(row as PulseRow, staged.foldPulse), {
  seed: PROPERTY_SEED,
  numRuns: PROPERTY_RUNS,
});
const replay = [...readTraces(KEPT_DIR)]
  .filter(([name]) => name.startsWith(`${row}-`))
  .map(([name, trace]) => ({ trace: name, problems: replayTrace(trace, staged.foldPulse) }));
console.log(
  JSON.stringify({
    loaded: file,
    distinct: staged.foldPulse === stagedFile.foldPulse && staged.foldPulse !== checkout.foldPulse,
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
