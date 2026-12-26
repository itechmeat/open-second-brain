/**
 * The environment a hook test spawns a hook with so that a hook keeping
 * its process alive after its work fails the test, with no wall time
 * asserted: the process ceiling and the decision provider's own timeout
 * sit past the test's timeout, so neither can end such a process early.
 * A hook that drains its event loop exits on its own well before; one
 * that leaves a timer or a request tied to either value running holds
 * the test until it times out. It also keeps the session start from
 * starting the pulse board's watch service, a process that would outlive
 * the test.
 */

import { CLI_SPAWN_BUDGET_MS } from "./cli-timeout.ts";

const PAST_THE_TEST_MS = String(10 * CLI_SPAWN_BUDGET_MS);

export function lingerGuardEnv(): Record<string, string> {
  return {
    OPEN_SECOND_BRAIN_HOOK_CEILING_MS: PAST_THE_TEST_MS,
    OPEN_SECOND_BRAIN_DECISION_MODEL_TIMEOUT_MS: PAST_THE_TEST_MS,
    // A hook spawned with this environment starts no pulse board watch
    // service of its own either: nothing of it outlives the test
    // (`PULSE_WATCH_AUTO_ENV` in `src/core/pages/pulse/watch-unit.ts`).
    OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO: "false",
    // Nor the hourly view pass, a detached process of the `view-render` hook.
    OPEN_SECOND_BRAIN_VIEW_WORKER: "off",
  };
}
