/**
 * Test helper: this process bounds what it waits for on its one thread, as
 * the shared MCP process does from its start (`startSharedServer` in
 * `src/core/serving/shared/server.ts`): lock waits and synchronous commands
 * share `ms` between two turns of the event loop.
 */
import {
  armSynchronousStretch,
  spendingSynchronousCommand,
  synchronousWaitLimitMs,
} from "../../src/core/lock-wait-allowance.ts";
import { boundCommandWaits } from "../../src/core/runtime/index.ts";

/** Bound the waits; the answer ends it. */
export function boundThread(ms: number): () => void {
  const disarm = armSynchronousStretch(ms);
  const unbound = boundCommandWaits({
    run: spendingSynchronousCommand,
    longest: synchronousWaitLimitMs,
  });
  return () => {
    unbound();
    disarm();
  };
}
