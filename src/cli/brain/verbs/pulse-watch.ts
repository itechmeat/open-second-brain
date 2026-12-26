/**
 * `o2b brain pulse watch`, `watch status` and `open` (design D10, D13):
 * the pulse board's watch service from a terminal.
 *
 *  - `watch`: the service in the foreground until SIGINT or SIGTERM: it
 *    keeps the snapshot current, rewrites the Markdown page on the
 *    machine that writes it, feeds the change command, appends the
 *    renumbers a collision owes, and serves the live web page when
 *    `pulse_web` allows it. A second `watch` for the same store reports
 *    the first and exits 0.
 *  - `watch status [--json]`: whether the service runs, whether the
 *    installer's unit is on this machine, its interval, whether this machine writes
 *    the Markdown page, the last successful check, the web listener's
 *    state and bound address, and whether the snapshot is complete.
 *  - `open`: start the service detached when none runs for this store,
 *    wait until it serves, print the page's address and open it with the
 *    program the board's pages open with (`board_open_command`, else the
 *    platform's opener). Nothing is opened when the page is off on this
 *    machine, when the listener failed, or with no desktop to open on.
 *
 * Every subcommand refuses `not-on-store` off the brain store: `watch`
 * with exit 78 (`PULSE_WATCH_CONFIG_EXIT`, also for a state file it
 * cannot write: its unit does not restart on it), the others with exit 1.
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";

import {
  forwarderBinaryOf,
  SHARED_GC_TIMER_ENV,
  SHARED_STAND_IN_ENV,
} from "../../../core/serving/index.ts";
import { sharedWatchWanted } from "../../../core/text/index.ts";
import { discoverConfig, defaultConfigPath, resolveMcpSharedServer } from "../../../core/config.ts";
import { currentRuntime } from "../../../core/maintenance/o2b-command.ts";
import { openPulse, type PulseGroupsOf } from "../../../core/pulse/index.ts";
import {
  PULSE_HOST_FACTS,
  pulseViewOperations,
} from "../../../core/maintenance/pulse-operations.ts";
import {
  openPages,
  type PagesWatchGroup,
  type PulseWatchStatus,
  runningPulseWatch,
} from "../../../core/pages/index.ts";
import type { FlagsSchema } from "../../argparse.ts";
import type { McpSharedOps } from "../../mcp-shared.ts";
import { CliError } from "../../argparse.ts";
import { fail, ok, okJson } from "../../output.ts";
import { parse, usageError } from "../helpers.ts";

const JSON_FLAG: FlagsSchema = { json: { type: "boolean" } };

const WATCH_USAGE = "usage: o2b brain pulse watch | watch status [--json]";
const OPEN_USAGE = "usage: o2b brain pulse open";

/** How long `open` waits for a service it started to serve, in milliseconds. */
const OPEN_READY_MS = 20_000;
/** How often `open` looks whether the service it started serves. */
const OPEN_POLL_MS = 100;

const notOnStore = (sub: string, cause: string): number =>
  fail(
    `pulse ${sub}: the pulse board needs the brain store, and this machine is not on it: ${cause}`,
  );

/** A yes, no or unknown answer of the writer role. */
const yesNo = (value: boolean | null): string =>
  value === null ? "unknown" : value ? "yes" : "no";

/** The first line of the text status: the four answers told apart (design D10.1). */
function stateLine(status: PulseWatchStatus): string {
  if (!status.running) return "pulse watch: not running";
  const marks = [
    ...(status.web === "listener-failed" ? ["listener failed"] : []),
    ...(status.snapshot === "incomplete" ? ["snapshot incomplete"] : []),
  ];
  return `pulse watch: running${marks.length === 0 ? "" : `, ${marks.join(", ")}`} (pid ${status.pid})`;
}

/** The web page's line of the text status. */
function webLine(status: PulseWatchStatus): string {
  switch (status.web) {
    case "running":
      return `web page: running at ${status.web_address}`;
    case "listener-failed":
      return `web page: listener failed: ${status.web_message}`;
    case "off":
      return "web page: off (pulse_web: off)";
    case "starting":
      return "web page: starting";
    default:
      return "web page: not running";
  }
}

/** The JSON status: `web_address` while the listener runs, `snapshot` while the service runs. */
function statusDocument(status: PulseWatchStatus): Record<string, unknown> {
  return {
    running: status.running,
    pid: status.pid,
    installed: status.installed,
    interval_s: status.interval_s,
    writer: status.writer,
    last_check_at: status.last_check_at,
    web: status.web,
    ...(status.web_address !== null ? { web_address: status.web_address } : {}),
    ...(status.web_message !== null ? { web_message: status.web_message } : {}),
    ...(status.snapshot !== null ? { snapshot: status.snapshot } : {}),
    ...(status.config_problem !== null ? { config_problem: status.config_problem } : {}),
  };
}

/** `watch status [--json]`. */
async function cmdStatus(argv: ReadonlyArray<string>): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse([...argv], JSON_FLAG);
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    return usageError(`pulse watch status: ${err.message}; see \`o2b brain pulse --help\``);
  }
  if (parsed.positional.length > 0) return usageError(WATCH_USAGE);
  const configPath = defaultConfigPath();
  const { openPulseStore } = await openPulse().call();
  const opened = openPulseStore(configPath, PULSE_HOST_FACTS);
  if (opened.store === null) return notOnStore("watch status", opened.cause);
  const { pulseWatchStatus } = await openPages().watch();
  const status = pulseWatchStatus(opened.store, configPath, await pulseViewOperations());
  if (parsed.flags["json"]) {
    okJson(statusDocument(status));
    return 0;
  }
  ok(stateLine(status));
  ok(`installed: ${status.installed ? "yes" : "no"}`);
  ok(`interval: ${status.interval_s} s`);
  ok(`writes the Markdown page: ${yesNo(status.writer)}`);
  ok(`last check: ${status.last_check_at ?? "never"}`);
  ok(webLine(status));
  if (status.snapshot !== null) ok(`snapshot: ${status.snapshot}`);
  if (status.config_problem !== null) {
    ok(`machine config: cannot be read, the defaults are shown (${status.config_problem})`);
  }
  return 0;
}

/** Whether the watch service of this install runs as the shared MCP process. */
function watchSharesProcess(configPath: string, onIgnored?: (raw: string) => void): boolean {
  return sharedWatchWanted(process.env, resolveMcpSharedServer(configPath, onIgnored), () => {
    const binary = forwarderBinaryOf(resolve(import.meta.dir, "..", "..", "..", ".."));
    return binary !== null && existsSync(binary);
  });
}

/**
 * `watch` with the shared switch on: this process becomes the shared MCP
 * process of this machine config, holding the watch module (no idle exit),
 * and serves the sessions that join it. A shared process that already runs
 * for the config hands over to it: it stops accepting, stops its watch
 * module and serves its own sessions until they end. A watch service of
 * its own (one started with the switch off) is reported, as a second start
 * always was, and nothing starts. `null` when the shared process cannot
 * run here (no file locks, no private folder, no address): the caller runs the
 * service as a process of its own.
 */
async function runAsSharedProcess(
  store: NonNullable<ReturnType<PulseGroupsOf<"call">["openPulseStore"]>["store"]>,
  configPath: string,
  loadMcpShared: () => Promise<McpSharedOps>,
): Promise<number | null> {
  const { control, runSharedProcess, SHARED_NOT_SERVED_EXIT, watchServicePaths } =
    await loadMcpShared();
  const paths = watchServicePaths(configPath);
  const running = runningPulseWatch(store);
  if (running !== null) {
    // A shared process a session started (its module "auto") is taken
    // over, and so is a stand-in a detached start holds, by a start of the
    // service itself; a held one is the watch service already running, as
    // a service of its own would be, and is reported, never handed over.
    const status = await control(paths.socket, { o2b_control: "status" });
    const selfStandIn = process.env[SHARED_STAND_IN_ENV] === "1";
    const replaceable =
      status !== null &&
      status["pid"] === running.pid &&
      (status["held"] !== true || (status["stand_in"] === true && !selfStandIn));
    if (!replaceable) {
      ok(`pulse watch: already running for this store (pid ${running.pid})`);
      return 0;
    }
  }
  ok(`pulse watch: runs in the shared MCP process (socket ${paths.socket}); press Ctrl+C to stop`);
  const code = await runSharedProcess({
    paths,
    configPath,
    watch: "held",
    takeOver: true,
    log: (line) => {
      process.stderr.write(`${new Date().toISOString()} ${line}\n`);
    },
  });
  if (code !== SHARED_NOT_SERVED_EXIT) return code;
  ok("pulse watch: the shared MCP process cannot run here; the service runs by itself");
  return null;
}

/** `watch`: the service in the foreground until a signal stops it. */
async function cmdRun(
  argv: ReadonlyArray<string>,
  loadMcpShared: () => Promise<McpSharedOps>,
): Promise<number> {
  if (argv.length > 0) return usageError(WATCH_USAGE);
  const configPath = defaultConfigPath();
  const { openPulseStore } = await openPulse().call();
  const opened = openPulseStore(configPath, PULSE_HOST_FACTS);
  const { PULSE_WATCH_CONFIG_EXIT } = await openPages().unit();
  // A start that fails on its configuration exits with the one code its
  // unit does not restart on (`PULSE_WATCH_CONFIG_EXIT`).
  if (opened.store === null) {
    notOnStore("watch", opened.cause);
    return PULSE_WATCH_CONFIG_EXIT;
  }
  const sayIgnored = (raw: string): void => {
    ok(
      `pulse watch: ignored mcp_shared_server ${JSON.stringify(raw)} in the machine config: ` +
        "it takes on or off; the default is used",
    );
  };
  if (watchSharesProcess(configPath, sayIgnored)) {
    const shared = await runAsSharedProcess(opened.store, configPath, loadMcpShared);
    if (shared !== null) return shared;
  }
  // The service of its own: the launcher may have set the shared process's
  // heap timer setting and stand-in mark; its children run with neither.
  delete process.env[SHARED_GC_TIMER_ENV];
  delete process.env[SHARED_STAND_IN_ENV];
  const { startPulseWatch, SYSTEM_WATCH_CLOCK } = await openPages().watch();
  let start: Awaited<ReturnType<PagesWatchGroup["startPulseWatch"]>>;
  try {
    start = await startPulseWatch(opened.store, {
      configPath,
      clock: SYSTEM_WATCH_CLOCK,
      view: await pulseViewOperations(),
    });
  } catch (err) {
    fail(`pulse watch: ${err instanceof Error ? err.message : String(err)}`);
    return PULSE_WATCH_CONFIG_EXIT;
  }
  if (start.kind === "running") {
    const pid = start.pid === null ? "" : ` (pid ${start.pid})`;
    const at = start.address === null ? "" : `; its web page is at ${start.address}`;
    ok(`pulse watch: already running for this store${pid}${at}`);
    return 0;
  }
  const { service } = start;
  ok(`pulse watch: checking the board every ${service.intervalS} s; press Ctrl+C to stop`);
  ok(`writes the Markdown page: ${yesNo(service.writer)}`);
  ok(
    service.web.state === "running"
      ? `web page: ${service.web.address}`
      : service.web.state === "off"
        ? "web page: off (pulse_web: off)"
        : `web page: listener failed: ${service.web.message}`,
  );
  const stop = (): void => {
    void service.stop();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await service.done;
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
  // A store root gone for ten minutes ends the service on its configuration.
  if (service.endReason() === "store-gone") {
    fail("pulse watch: the store root has been gone for ten minutes; the service stopped");
    return PULSE_WATCH_CONFIG_EXIT;
  }
  return 0;
}

/** `watch` and `watch status`. */
export async function cmdPulseWatch(
  argv: ReadonlyArray<string>,
  loadMcpShared: () => Promise<McpSharedOps>,
): Promise<number> {
  if (argv[0] === "status") return await cmdStatus(argv.slice(1));
  return await cmdRun(argv, loadMcpShared);
}

/** The status once the service `open` found or started serves, or `null` past the wait. */
async function servingStatus(
  read: () => PulseWatchStatus,
  waitMs: number,
): Promise<PulseWatchStatus | null> {
  const end = Date.now() + waitMs;
  for (;;) {
    const status = read();
    if (status.running && status.web !== "starting") return status;
    if (Date.now() >= end) return null;
    // oxlint-disable-next-line no-await-in-loop -- a poll of the service's state file
    await Bun.sleep(OPEN_POLL_MS);
  }
}

/** `open`. */
export async function cmdPulseOpen(argv: ReadonlyArray<string>): Promise<number> {
  if (argv.length > 0) return usageError(OPEN_USAGE);
  const configPath = defaultConfigPath();
  const { openPulseStore } = await openPulse().call();
  const opened = openPulseStore(configPath, PULSE_HOST_FACTS);
  if (opened.store === null) return notOnStore("open", opened.cause);
  const store = opened.store;
  const { readPulseWebSettings } = await openPages().webSettings();
  if (!readPulseWebSettings(configPath).enabled) {
    ok("pulse open: the web page is off on this machine (pulse_web: off); nothing was opened");
    return 0;
  }
  const view = await pulseViewOperations();
  const { pulseWatchStatus, spawnPulseWatch } = await openPages().watch();
  const read = (): PulseWatchStatus => pulseWatchStatus(store, configPath, view);
  let status = read();
  if (!status.running) {
    try {
      spawnPulseWatch(store, configPath, view.launch, {
        shared: watchSharesProcess(configPath),
      });
    } catch (err) {
      return fail(
        `pulse open: the watch service could not be started: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  // A service that runs answers at once; one just started (here or by
  // another start) is waited for while its listener starts.
  const serving = await servingStatus(read, OPEN_READY_MS);
  if (serving === null) {
    return fail(
      "pulse open: the watch service did not start; run `o2b brain pulse watch` to see why",
    );
  }
  status = serving;
  if (status.web === "listener-failed") {
    ok(
      `pulse open: the watch service runs, but its web page could not listen: ${status.web_message}; ` +
        "nothing was opened",
    );
    return 0;
  }
  if (status.web !== "running" || status.web_address === null) {
    ok(
      "pulse open: the watch service that runs serves no web page yet (pulse_web was off at " +
        `its last check); it takes the change within ${status.interval_s} s, then run this ` +
        "again; nothing was opened",
    );
    return 0;
  }
  const address = status.web_address;
  ok(`pulse open: ${address}`);
  // Loaded here: the other commands of the pulse board load no door of the task board.
  const { boardMachineSettings } = await (
    await import("../../../core/board/index.ts")
  )
    .openBoard()
    .settings();
  const settings = readPulseWebSettings(configPath);
  // With an access token the page answers under its prefix only.
  const target = settings.token === null ? address : `${address}${settings.token}/`;
  let config: Readonly<Record<string, string>> = {};
  try {
    config = discoverConfig(configPath).data;
  } catch {
    // an unreadable config: the platform's opener
  }
  const openCommand = boardMachineSettings(config, process.env, {}).openCommand;
  const { noDesktopReason, openerProgram, openTarget } = await openPages().opener();
  const program = openerProgram(openCommand, process.platform, process.env);
  if (program === null) {
    ok("pulse open: opening is off on this machine (board_open_command: none); nothing was opened");
    return 0;
  }
  const noDesktop =
    openCommand.kind === "command" ? null : noDesktopReason(process.env, process.platform);
  if (noDesktop !== null) {
    ok(`pulse open: no desktop to open the page on (${noDesktop}); open the address in a browser`);
    return 0;
  }
  const result = openTarget(program, target, { runtimePath: currentRuntime().execPath });
  if (result.result === "opener-failed") {
    return fail(
      `pulse open: the page could not be opened with ${result.program}: ${result.reason}`,
    );
  }
  return 0;
}
