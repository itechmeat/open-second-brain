/**
 * Preload for an `o2b mcp` child: the ten seconds its vault refresh waits
 * for a client that lists no tools pass at once, and one line in the file
 * `RECORD_SPAWNS_TO` names says that they have, so a test sees a server that
 * outlived the delay without waiting for it. Every other timer is kept.
 */
import { appendFileSync } from "node:fs";

const REFRESH_DELAY_MS = 10_000;
/** The line that says the delay is over. */
const PASSED = `${JSON.stringify(["refresh-delay-passed"])}\n`;

const target = process.env["RECORD_SPAWNS_TO"];
const timer = globalThis.setTimeout;
const shortened = (run: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
  if (ms !== REFRESH_DELAY_MS || target === undefined) return timer(run, ms, ...args);
  return timer(() => {
    run(...args);
    appendFileSync(target, PASSED);
  }, 1);
};
globalThis.setTimeout = Object.assign(shortened, timer) as typeof setTimeout;
