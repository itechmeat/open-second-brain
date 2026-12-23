/**
 * A process for the tests of the session start's watch service start: it
 * runs the start the session start hook runs, once, and prints one JSON
 * line with what the start answered (its outcome and the pid of the
 * service it started), how long it took, and the pid the service's state
 * file named the moment it returned (`null` for none).
 * The store, the device and the machine config come from its environment;
 * its one argument, when given, is the payload's `agent_id`.
 */
import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { startPulseWatchAtSessionStart } from "../../../hooks/lib/pulse-watch-start.ts";
import { openPulseStore } from "../../../src/core/pulse/handler.ts";
import { pulseWatchFiles, readPulseWatchState } from "../../../src/core/pages/pulse/watch-state.ts";

// The payload's `agent_id`, when the test names one (a subagent's session start).
const agentId = process.argv[2];
const started = performance.now();
const { outcome, pid } = await startPulseWatchAtSessionStart(
  undefined,
  agentId === undefined ? {} : { agentId },
);
const ms = performance.now() - started;
const opened = openPulseStore(undefined, PULSE_HOST_FACTS);
const stateAtReturn =
  opened.store === null
    ? null
    : (readPulseWatchState(pulseWatchFiles(opened.store).state)?.pid ?? null);
process.stdout.write(`${JSON.stringify({ result: outcome, pid, ms, stateAtReturn })}\n`);
