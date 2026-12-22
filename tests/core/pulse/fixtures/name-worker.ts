import { PULSE_HOST_FACTS } from "../../../../src/core/maintenance/pulse-operations.ts";
import { PULSE_SETTINGS } from "../../../helpers/pulse-settings.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * A second process for the display name tests: it waits for the go file,
 * names the project of `<key>` `<name>` through the board's writer, and
 * prints the outcome as one JSON line. The store root and the device come
 * from its environment.
 *
 * Arguments: `<key> <name> <ready file> <go file>`.
 */
import { existsSync, writeFileSync } from "node:fs";

import { openPulseStore } from "../../../../src/core/pulse/handler.ts";
import { writePulseProjectName } from "../../../../src/core/pulse/project-names.ts";

const [key, name, ready, go] = process.argv.slice(2) as [string, string, string, string];
writeFileSync(ready, "ready\n");
// Bounded, so a worker whose parent died before the go file never polls forever.
const deadline = Date.now() + 60_000;
while (!existsSync(go)) {
  if (Date.now() > deadline) process.exit(2);
  Bun.sleepSync(2);
}
const opened = openPulseStore(undefined, PULSE_HOST_FACTS);
if (opened.store === null) {
  process.stderr.write(`${opened.cause}\n`);
  process.exit(3);
}
const written = writePulseProjectName(opened.store, key, name, {
  vault: null,
  agent: "owner",
  settings: PULSE_SETTINGS,
  configPath: defaultConfigPath(),
});
process.stdout.write(`${JSON.stringify(written)}\n`);
