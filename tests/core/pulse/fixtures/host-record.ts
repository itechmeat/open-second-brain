/**
 * Test helper: the operations a caller of the pulse board passes, with
 * host values of the test's own, a change command that is configured and a
 * start of the dispatcher that starts nothing. The queue of changes then
 * stays on disk, where a test reads it or runs the dispatcher itself.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { machineCommand } from "../../../../src/core/paths/index.ts";
import { PULSE_HOST_FACTS } from "../../../../src/core/maintenance/pulse-operations.ts";
import type { PulseHostFacts } from "../../../../src/core/pulse/host-facts.ts";
import type { PulseViewOperations } from "../../../../src/core/pulse/view-operations.ts";
import { PULSE_STATE_DIR } from "../../../../src/core/pulse/constants.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../helpers/pulse-operations.ts";

/** A pid no system gives, so no judge of the dispatcher finds it alive. */
const NO_PROCESS = 2_147_483_646;

/** The view operations over the host facts `values`, with a change command and no dispatcher. */
export function viewWith(values: Partial<PulseHostFacts> = {}): PulseViewOperations {
  return {
    ...PULSE_VIEW_OPERATIONS,
    launch: { o2bCommand: () => ["o2b"], spawnSelfDetached: () => ({ pid: NO_PROCESS }) },
    host: {
      ...PULSE_HOST_FACTS,
      pulseCommand: () => machineCommand("a-command"),
      pulseCommandTimeoutMs: () => 1_000,
      pulseCommandWindowMs: () => 0,
      ...values,
    },
  };
}

/** The text of every device-local file of the board of `store`, by name: snapshot, index, queue, logs. */
export function boardFiles(store: StoreHandle): Record<string, string> {
  const dir = join(store.deviceStateDir, PULSE_STATE_DIR);
  return Object.fromEntries(
    readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => [entry.name, readFileSync(join(dir, entry.name), "utf8")]),
  );
}
