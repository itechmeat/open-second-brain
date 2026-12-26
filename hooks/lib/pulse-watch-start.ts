/**
 * The session start's start of the pulse board's watch service (design
 * D10.2; spec `pulse-watch` "No unit, a session starts").
 *
 * Where no unit runs the service (Windows, or a machine whose installer
 * has not run), a session start starts it detached and does not wait for
 * it. It starts one only when all of these hold, checked in this order,
 * the cheap ones first:
 *
 *  1. the machine switch `OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO` does not keep
 *     the service from starting by itself;
 *  2. the session is a main session: not a child session
 *     (`OPEN_SECOND_BRAIN_SESSION_ROLE=child`), not a subagent's (the
 *     payload's `agent_id`), and not an automated run (`CI` set to a true
 *     value);
 *  3. no unit of the installer is on the machine (the unit starts the
 *     service at login and restarts it);
 *  4. the machine is on the brain store;
 *  5. the machine serves the web page (`pulse_web`, on by default) or
 *     writes the Markdown page (the writer role, read from the `settings`
 *     stream, the cheapest read the product has of it; one that cannot be
 *     read whole starts nothing);
 *  6. no service runs for the store on this machine (the running rule of
 *     `watch-state.ts`).
 *
 * Every event of the session start hook reaches it (start, resume, clear,
 * compact): the start is idempotent, and the checks stay these cheap ones.
 *
 * The start opens no browser tab: only `o2b brain pulse open` does. Two
 * sessions that start at once may each start one; the service makes sure
 * it is the only one of its store, so the second ends by itself. The
 * checks read a few small files; the start itself hands the service to a
 * launcher that exits at once, and the modules that start it are loaded
 * only then. Never throws.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  noteMissingPulseOperation,
  pulseViewOperations,
} from "../../src/core/maintenance/pulse-operations.ts";
import { readDeviceId, resolveMcpSharedServer } from "../../src/core/config.ts";
import { automatedRun, sharedForwarderPath, sharedWatchWanted } from "../../src/core/text/index.ts";
import { openPulse } from "../../src/core/pulse/index.ts";
import { openPages, runningPulseWatch } from "../../src/core/pages/index.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";

/** What the session start did about the watch service. */
export type PulseWatchSessionOutcome =
  /** It started the service. */
  | "started"
  /** A service already answers for the store. */
  | "running"
  /** The installer's unit is on the machine: it runs the service. */
  | "unit"
  /** The machine neither serves the web page nor writes the Markdown page. */
  | "not-needed"
  /** The machine switch keeps the service from starting by itself. */
  | "off"
  /** A child session (`OPEN_SECOND_BRAIN_SESSION_ROLE=child`): only a main session starts it. */
  | "child"
  /** A subagent's session start (the payload names an `agent_id`). */
  | "subagent"
  /** An automated run (`CI` set to a true value): no background service is left behind. */
  | "automated"
  /** The machine is not on the brain store. */
  | "no-store"
  /** The service could not be started (named in the service's log). */
  | "failed";

/** What the session start did, and the pid of the service it started. */
export interface PulseWatchSessionStart {
  readonly outcome: PulseWatchSessionOutcome;
  /** The started service's pid, `null` unless `started`. */
  readonly pid: number | null;
}

const answer = (outcome: PulseWatchSessionOutcome, pid: number | null = null) => ({
  outcome,
  pid,
});

/** Whether this install brings the program a session joins the shared MCP process with. */
function forwarderInstalled(): boolean {
  const path = sharedForwarderPath(process.platform, process.arch);
  return path !== null && existsSync(join(import.meta.dir, "..", "..", ...path));
}

/** Start the watch service of this machine's store when nothing else runs it (see the module docblock). */
export async function startPulseWatchAtSessionStart(
  configPath?: string,
  session: { readonly agentId?: unknown } = {},
): Promise<PulseWatchSessionStart> {
  try {
    // The cheap checks first: the switch, who the session is, the unit's
    // file; the store is opened only when this start may start something.
    // A store handle holds no file or lock open, so there is nothing to
    // close after.
    const { pulseWatchAutoOff, pulseWatchUnitInstalled } = await openPages().unit();
    if (pulseWatchAutoOff(process.env)) return answer("off");
    const { isChildSession, openPulseStore } = await openPulse().call();
    // The one rule of a child session the board's hooks apply, and the
    // subagent rule of the session-end hook.
    if (isChildSession(process.env)) return answer("child");
    if (typeof session.agentId === "string" && session.agentId.length > 0) {
      return answer("subagent");
    }
    if (automatedRun(process.env)) return answer("automated");
    if (pulseWatchUnitInstalled(processDirsEnv())) return answer("unit");
    const opened = openPulseStore(configPath, { deviceId: readDeviceId });
    if (opened.store === null) return answer("no-store");
    const store = opened.store;
    const { readPulseWebSettings } = await openPages().webSettings();
    let web = true;
    try {
      web = readPulseWebSettings(configPath).enabled;
    } catch {
      // an unreadable config: the default
    }
    if (!web) {
      const { pulseViewWriterRole } = await openPulse().board();
      if (pulseViewWriterRole(store, await pulseViewOperations()) !== true) {
        return answer("not-needed");
      }
    }
    if (runningPulseWatch(store) !== null) return answer("running");
    // Loaded only now: the service's modules are needed once per start, not on every session.
    const watch = await openPages().watch();
    try {
      const { HOST_PULSE_LAUNCH } = await import("../../src/core/maintenance/detached-launcher.ts");
      const pid = watch.spawnPulseWatch(store, configPath, HOST_PULSE_LAUNCH, {
        shared: sharedWatchWanted(
          process.env,
          resolveMcpSharedServer(configPath),
          forwarderInstalled,
        ),
      });
      watch.appendPulseWatchLog(
        store,
        `session start: started the watch service (pid ${pid})`,
        Date.now(),
      );
      return answer("started", pid);
    } catch (err) {
      noteMissingPulseOperation("the pulse watch service", err);
      watch.appendPulseWatchLog(
        store,
        `session start: the watch service could not be started: ${err instanceof Error ? err.message : String(err)}`,
        Date.now(),
      );
      return answer("failed");
    }
  } catch (err) {
    noteMissingPulseOperation("the pulse watch service", err);
    return answer("failed");
  }
}
