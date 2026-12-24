/**
 * Child process of the concurrent capture test: writes `<ready dir>/<name>`
 * once it is up, waits for the go file, then makes `count` captures whose
 * lines every worker carries, with one line of its own in each, and writes
 * one row of another kind to the same log after each. Prints the errors of
 * its captures as JSON.
 *
 * argv: <vault> <name> <count> <ready dir> <go file>
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { appendContinuityRecord } from "../../../../src/core/audit/continuity/store.ts";
import { extractPreCompactRecords } from "../../../../src/core/delivery/pre-compact-extract.ts";

const [vault, name, count, readyDir, goFile] = process.argv.slice(2) as [
  string,
  string,
  string,
  string,
  string,
];
writeFileSync(join(readyDir, name), "ready\n");
const deadline = Date.now() + 30_000;
while (!existsSync(goFile)) {
  if (Date.now() > deadline) process.exit(2);
  Bun.sleepSync(1);
}
const errors: string[] = [];
for (let turn = 0; turn < Number(count); turn++) {
  const shared = Array.from({ length: 5 }, (_, i) => `User: turn ${turn} line ${i}`);
  const result = extractPreCompactRecords(vault, {
    sessionId: "session-shared",
    turnStart: String(turn),
    turnEnd: String(turn),
    text: [...shared, `Assistant: turn ${turn} of ${name}`].join("\n"),
  });
  errors.push(...result.errors);
  try {
    appendContinuityRecord(vault, {
      kind: "recall_telemetry",
      createdAt: new Date().toISOString(),
      payload: { turn, name },
    });
  } catch {
    // A row that meets a held file is lost by its own writer's rule; the
    // captures it runs beside are what this worker is for.
  }
}
process.stdout.write(JSON.stringify(errors));
