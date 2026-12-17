import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * A second process for the allocation tests: it waits for the go file,
 * raises `count` notices through the shared handler, one call each, in
 * repository `alpha`, and prints one JSON line per answer. The store root, the
 * device and the lock wait come from its environment.
 *
 * Arguments: `<count> <label> <ready file> <go file>`.
 */
import { existsSync, writeFileSync } from "node:fs";

import { pulseWrite } from "../../../../src/core/pulse/handler.ts";
import { withChangeText } from "./change-text.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../../src/core/maintenance/pulse-operations.ts";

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
    {
      view: PULSE_VIEW_OPERATIONS,
      caller: {
        project: { origin: "repository", name: "alpha", key: "alpha" },
        session: null,
        authority: "agent",
      },
      configPath: defaultConfigPath(),
    },
    withChangeText({
      changes: [{ action: "raise", kind: "notice", summary: `${label} raise ${i}` }],
    }),
  );
  process.stdout.write(`${JSON.stringify(answer)}\n`);
}
