/**
 * The pulse board's watch service as a module of the shared MCP process
 * (`docs/mcp.md` "Shared server", "The watch module").
 *
 * The same service `o2b brain pulse watch` runs (`src/core/pages/pulse/watch.ts`,
 * event-driven, writing nothing while idle), started inside the shared
 * process instead of a process of its own, in one of two ways:
 *
 *  - `held`: the process was started as the watch service (the installed
 *    unit's `o2b brain pulse watch`, a session start's detached start, or
 *    the command by hand, with the shared switch on). The service must run;
 *    a machine that is not on the brain store is a configuration error.
 *    The process does not exit for idleness while it holds the module.
 *  - `auto`: the process was started by a session's forwarder. The module
 *    starts only where nothing else would run the service: the machine
 *    switch allows it, that session was no automated run, no unit of the
 *    installer is on the machine, the machine is on the brain store and
 *    serves the web page or writes the Markdown page. The process still
 *    exits after its idle period with no session, and the service with it.
 *    In a process an automated run started the module stays off for good: a
 *    later session's start hook starts the service, which takes the place
 *    of the process.
 *
 * A machine never runs two services for one store: the module goes through
 * the service's own single-instance claim (`startPulseWatch` reports a
 * service that already runs, a standalone one included, and starts
 * nothing), and a standalone start reports the module's service the same
 * way. The service's modules are imported only when the module starts, so
 * a module that never starts costs nothing.
 */

import type { PulseWatchService, WatchClock } from "../../pages/index.ts";
import { automatedRun } from "../../text/index.ts";

/** How the module was asked to run. */
export type WatchModuleMode = "held" | "auto";

/** What the module is doing, as `status` and `o2b doctor` report it. */
export type WatchModuleState =
  | {
      readonly state: "on";
      readonly mode: WatchModuleMode;
      readonly address: string | null;
      readonly since: string;
    }
  | { readonly state: "off"; readonly mode: WatchModuleMode; readonly reason: string };

/** The module as the shared server holds it. */
export interface SharedWatchModule {
  readonly mode: WatchModuleMode;
  /**
   * Start the service here when it should run. Resolves to what it found;
   * rejects only in `held` mode when the service cannot run on this
   * machine's configuration (the command then exits 78).
   */
  start(): Promise<WatchModuleState>;
  /** Stop the service if it runs here; resolves once it ended. */
  stop(): Promise<void>;
  state(): WatchModuleState;
}

/** Why a `held` module cannot run: the watch command's configuration exit. */
export class WatchModuleConfigError extends Error {}

export interface PulseWatchModuleOptions {
  readonly mode: WatchModuleMode;
  readonly configPath: string;
  /** The process environment the auto checks read: that of the session which started the process. */
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly log: (line: string) => void;
  /** Test seam: the service's clocks. */
  readonly clock?: WatchClock;
  /** Test seam: the start identity the service records. */
  readonly startIdentity?: string | null;
}

/** The pulse watch module of one shared process. */
export function pulseWatchModule(opts: PulseWatchModuleOptions): SharedWatchModule & {
  /** The running service, for tests. */
  service(): PulseWatchService | null;
} {
  let current: WatchModuleState = { state: "off", mode: opts.mode, reason: "not started" };
  let service: PulseWatchService | null = null;
  let starting: Promise<WatchModuleState> | null = null;
  const off = (reason: string): WatchModuleState => {
    current = { state: "off", mode: opts.mode, reason };
    return current;
  };

  const run = async (): Promise<WatchModuleState> => {
    const { openPulse } = await import("../../pulse/index.ts");
    const { openPulseStore } = await openPulse().call();
    const { PULSE_HOST_FACTS, pulseViewOperations } = await (
      await import("../../maintenance/index.ts")
    )
      .openMaintenance()
      .pulse();
    const opened = openPulseStore(opts.configPath, PULSE_HOST_FACTS);
    if (opened.store === null) {
      if (opts.mode === "held") {
        throw new WatchModuleConfigError(
          `the pulse board needs the brain store, and this machine is not on it: ${opened.cause}`,
        );
      }
      return off("this machine is not on the brain store");
    }
    const store = opened.store;
    if (opts.mode === "auto") {
      const { openPages } = await import("../../pages/index.ts");
      const { pulseWatchAutoOff, pulseWatchUnitInstalled } = await openPages().unit();
      const { processDirsEnv } = await import("../../runtime/index.ts");
      if (pulseWatchAutoOff(opts.env)) return off("the machine switch keeps it from starting");
      if (automatedRun(opts.env)) return off("an automated run started this process");
      if (pulseWatchUnitInstalled(processDirsEnv())) {
        return off("the installer's unit runs the service on this machine");
      }
      const { readPulseWebSettings } = await openPages().webSettings();
      const { pulseViewWriterRole } = await openPulse().board();
      let web = true;
      try {
        web = readPulseWebSettings(opts.configPath).enabled;
      } catch {
        // an unreadable config: the default
      }
      if (!web && pulseViewWriterRole(store, await pulseViewOperations()) !== true) {
        return off("this machine neither serves the web page nor writes the Markdown page");
      }
    }
    const watch = await (await import("../../pages/index.ts")).openPages().watch();
    let started: Awaited<ReturnType<typeof watch.startPulseWatch>>;
    try {
      started = await watch.startPulseWatch(store, {
        configPath: opts.configPath,
        clock: opts.clock ?? watch.SYSTEM_WATCH_CLOCK,
        view: await pulseViewOperations(),
        ...(opts.startIdentity !== undefined ? { startIdentity: opts.startIdentity } : {}),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (opts.mode === "held") throw new WatchModuleConfigError(message);
      return off(`it could not start: ${message}`);
    }
    if (started.kind === "running") {
      return off(`another watch service runs for this store (pid ${started.pid ?? "unknown"})`);
    }
    service = started.service;
    const own = started.service;
    current = {
      state: "on",
      mode: opts.mode,
      address: own.web.state === "running" ? own.web.address : null,
      since: new Date().toISOString(),
    };
    void own.done.then(() => {
      if (service !== own) return;
      service = null;
      opts.log(`server: the watch module ended (${own.endReason()})`);
      off(`it ended (${own.endReason()})`);
    });
    opts.log(
      `server: the watch module runs (${opts.mode})${current.address === null ? "" : `, web page at ${current.address}`}`,
    );
    return current;
  };

  return {
    mode: opts.mode,
    start() {
      starting ??= run().then(
        (state) => {
          if (state.state === "off") opts.log(`server: the watch module is off: ${state.reason}`);
          return state;
        },
        (err: unknown) => {
          starting = null;
          throw err;
        },
      );
      return starting;
    },
    async stop() {
      await starting?.catch(() => undefined);
      const own = service;
      service = null;
      if (own === null) return;
      await own.stop();
      off("stopped");
      opts.log("server: the watch module stopped");
    },
    state: () => current,
    service: () => service,
  };
}
