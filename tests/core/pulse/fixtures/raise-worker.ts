/**
 * A second process for the allocation tests: it waits for the go file,
 * raises `count` notices through the shared handler, one call each, in
 * group `alpha`, and prints one JSON line per answer. The store root, the
 * device and the lock wait come from its environment.
 *
 * Arguments: `<count> <label> <ready file> <go file>`.
 */
import { existsSync, writeFileSync } from "node:fs";

import { pulseWrite } from "../../../../src/core/pulse/handler.ts";

const [count, label, ready, go] = process.argv.slice(2) as [string, string, string, string];
writeFileSync(ready, "ready\n");
// Bounded, so a worker whose parent died before the go file never polls forever.
const deadline = Date.now() + 60_000;
while (!existsSync(go)) {
  if (Date.now() > deadline) process.exit(2);
  Bun.sleepSync(2);
}
for (let i = 0; i < Number(count); i++) {
  const answer = pulseWrite(
    { caller: { group: "alpha", session: null, authority: "agent" } },
    { changes: [{ action: "raise", kind: "notice", summary: `${label} raise ${i}` }] },
  );
  process.stdout.write(`${JSON.stringify(answer)}\n`);
}
