/**
 * A second process for the refresh tests: it waits for the go file,
 * refreshes the board's snapshot once, and prints one JSON line with
 * whether it rebuilt and how many changes it took. The store root and
 * the device come from its environment.
 *
 * Arguments: `<ready file> <go file>`.
 */
import { existsSync, writeFileSync } from "node:fs";

import { openPulseStore } from "../../../../src/core/pulse/handler.ts";
import { refreshPulse } from "../../../../src/core/pulse/snapshot.ts";
import { PULSE_HOST_FACTS } from "../../../../src/core/maintenance/pulse-operations.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../helpers/pulse-operations.ts";

const [ready, go] = process.argv.slice(2) as [string, string];
const opened = openPulseStore(undefined, PULSE_HOST_FACTS);
if (opened.store === null) throw new Error(opened.cause);
writeFileSync(ready, "ready\n");
// Bounded, so a worker whose parent died before the go file never polls forever.
const deadline = Date.now() + 60_000;
while (!existsSync(go)) {
  if (Date.now() > deadline) process.exit(2);
  Bun.sleepSync(2);
}
const result = refreshPulse(opened.store, { view: PULSE_VIEW_OPERATIONS, now: Date.now });
process.stdout.write(
  `${JSON.stringify({
    rebuilt: result.rebuilt,
    changes: result.changes.changes.length + result.changes.line_changes.length,
  })}\n`,
);
