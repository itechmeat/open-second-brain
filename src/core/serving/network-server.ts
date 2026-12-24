/**
 * The network MCP server in the background: the names of its service, the
 * record it keeps of itself, what the service manager of the user answers
 * about it, and the rule that joins the two (`docs/mcp.md`).
 *
 * The service manager owns the process: it refuses a second server, says
 * which process runs and ends it. The record only adds what a manager does
 * not know, the address and the version, and is believed while it names
 * the process the manager names. Everything here is pure apart from
 * {@link readNetworkServerRecord} and {@link readNetworkServerStart}; the commands are `src/cli/mcp-http.ts`.
 */

import { readFileSync } from "node:fs";
import { constants } from "node:os";
import { join } from "node:path";

import { stateRootDir, type PlatformDirsEnv } from "../paths/index.ts";
import { NETWORK_SERVER_RECORD } from "./shared-socket.ts";

export { resolveDrainDeadlineMs } from "./drain.ts";

/** The names a service manager knows the server by. */
export interface NetworkServiceNames {
  /** The transient unit of systemd, without its suffix. */
  readonly unit: string;
  /** The label of the launchd agent. */
  readonly label: string;
}

/** The product's own service. */
export const NETWORK_SERVICE: NetworkServiceNames = Object.freeze({
  unit: "open-second-brain-mcp-http",
  label: "open-second-brain.mcp-http",
});

/**
 * Set to `1` in the service's environment. `o2b mcp http serve` refuses
 * without it, so a run by hand never replaces the record of the server the
 * manager runs.
 */
export const NETWORK_SERVICE_ENV = "O2B_MCP_HTTP_SERVICE";

/** The port of a server started without `--port`. */
export const NETWORK_SERVER_PORT = 7858;

/** How long after its drain deadline a server that was asked to end is forced to. */
export const NETWORK_SERVER_STOP_GRACE_MS = 5_000;

/** The exit code of a server that drained after SIGTERM. */
const TERMINATED_EXIT = 143;

/** What a server is started with: its arguments, its folder and the variables handed to it. */
export interface NetworkServerDefinition {
  readonly arguments: ReadonlyArray<string>;
  readonly folder: string;
  readonly environment: Readonly<Record<string, string>>;
}

/**
 * What the server writes about itself once it listens, with the definition
 * `restart` starts it from again. Holds no secret.
 */
export interface NetworkServerRecord extends NetworkServerDefinition {
  readonly pid: number;
  /** The version the server itself runs. */
  readonly version: string;
  readonly url: string;
  /** An ISO instant. */
  readonly started_at: string;
}

/** The files of the server on `dirs`' machine. */
export interface NetworkServerFiles {
  readonly folder: string;
  readonly record: string;
  /**
   * The definition of the last start, written before the manager is asked:
   * an uninstall finds a server that never recorded itself by it, and a
   * restart what to start after one that failed.
   */
  readonly start: string;
  /** macOS only: the agent's definition and its log. */
  readonly definition: string;
  readonly log: string;
}

/** Where the server's files lie: the device-local state folder of the product. */
export function networkServerFiles(
  dirs: PlatformDirsEnv,
  names: NetworkServiceNames = NETWORK_SERVICE,
): NetworkServerFiles {
  const record = join(stateRootDir(dirs), ...NETWORK_SERVER_RECORD);
  const folder = join(record, "..");
  return {
    folder,
    record,
    start: join(folder, "start.json"),
    definition: join(folder, `${names.label}.plist`),
    log: join(folder, "server.log"),
  };
}

/** The address of a server that listens on `host` and `port`. */
export function networkServerUrl(host: string, port: number): string {
  return `http://${host.includes(":") ? `[${host}]` : host}:${port}/`;
}

/** The text of the record's file, or of the definition's. */
export function networkServerRecordText(
  record: NetworkServerRecord | NetworkServerDefinition,
): string {
  return `${JSON.stringify(record, null, 2)}\n`;
}

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

/** The object `text` holds, or `null` when it holds none. */
function parseObject(text: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function definitionOf(value: Record<string, unknown>): NetworkServerDefinition | null {
  const { arguments: args, folder, environment } = value;
  if (!isText(folder)) return null;
  if (!Array.isArray(args) || !args.every((word): word is string => typeof word === "string")) {
    return null;
  }
  if (typeof environment !== "object" || environment === null || Array.isArray(environment)) {
    return null;
  }
  const variables: Record<string, string> = {};
  for (const [name, set] of Object.entries(environment)) {
    if (typeof set !== "string") return null;
    variables[name] = set;
  }
  return { arguments: args, folder, environment: variables };
}

/** The record `text` holds, or `null` when it holds none. */
export function parseNetworkServerRecord(text: string): NetworkServerRecord | null {
  const value = parseObject(text);
  if (value === null) return null;
  const { pid, version, url, started_at } = value;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return null;
  if (!isText(version) || !isText(url) || !isText(started_at)) return null;
  const definition = definitionOf(value);
  return definition === null ? null : { pid, version, url, started_at, ...definition };
}

/** The record on `dirs`' machine; `null` when there is none that can be read. */
export function readNetworkServerRecord(dirs: PlatformDirsEnv): NetworkServerRecord | null {
  try {
    return parseNetworkServerRecord(readFileSync(networkServerFiles(dirs).record, "utf8"));
  } catch {
    return null;
  }
}

/** The definition of the last start on `dirs`' machine; `null` when there is none that can be read. */
export function readNetworkServerStart(dirs: PlatformDirsEnv): NetworkServerDefinition | null {
  try {
    const value = parseObject(readFileSync(networkServerFiles(dirs).start, "utf8"));
    return value === null ? null : definitionOf(value);
  } catch {
    return null;
  }
}

/** What the service manager says of the service. */
export interface NetworkServiceState {
  /** Whether the manager knows the service, a failed one included. */
  readonly loaded: boolean;
  /** Whether it runs, is about to, or is draining. */
  readonly running: boolean;
  /** Its main process, `null` while it has none. */
  readonly pid: number | null;
  /** How it ended, when it did so on its own or was forced to. */
  readonly ended: string | null;
  /** The id systemd gave this run, by which its log lines are found. */
  readonly invocation: string | null;
}

/** The properties {@link parseSystemdState} reads. */
export const SYSTEMD_STATE_PROPERTIES =
  "LoadState,ActiveState,MainPID,Result,ExecMainCode,ExecMainStatus,InvocationID";

const RUNNING_STATES: ReadonlySet<string> = new Set([
  "active",
  "activating",
  "deactivating",
  "reloading",
]);

/** `ExecMainCode` of a process a signal ended (`CLD_KILLED`, `CLD_DUMPED`). */
const ENDED_BY_SIGNAL: ReadonlySet<string> = new Set(["2", "3"]);

function killedBy(signal: number): string {
  const name = Object.entries(constants.signals).find(([, number]) => number === signal)?.[0];
  return `killed by signal ${signal}${name === undefined ? "" : ` (${name})`}`;
}

/** The state `systemctl --user show` prints. */
export function parseSystemdState(shown: string): NetworkServiceState {
  const field = (name: string): string =>
    new RegExp(`^${name}=(.*)$`, "m").exec(shown)?.[1]?.trim() ?? "";
  const active = field("ActiveState");
  const pid = Number(field("MainPID"));
  let ended: string | null = null;
  if (active === "failed") {
    const result = field("Result");
    const status = Number(field("ExecMainStatus"));
    if (result === "timeout") ended = "it did not end within its time limit and was forced to";
    else if (result === "oom-kill") ended = "the system ran out of memory and killed it";
    else if (ENDED_BY_SIGNAL.has(field("ExecMainCode"))) ended = killedBy(status);
    else ended = `it exited with code ${status}`;
  }
  return {
    loaded: field("LoadState") === "loaded",
    running: RUNNING_STATES.has(active),
    pid: Number.isInteger(pid) && pid > 0 ? pid : null,
    ended,
    invocation: field("InvocationID") || null,
  };
}

/** The state `launchctl print` tells; `null` when launchd knows no such agent. */
export function parseLaunchdState(printed: string | null): NetworkServiceState {
  if (printed === null) {
    return { loaded: false, running: false, pid: null, ended: null, invocation: null };
  }
  const number = (pattern: RegExp): number | null => {
    const found = pattern.exec(printed)?.[1];
    return found === undefined ? null : Number(found);
  };
  const pid = number(/^\s*pid = (\d+)/m);
  const signal = number(/^\s*last terminating signal = .*?(\d+)\s*$/m);
  const code = number(/^\s*last exit code = (\d+)/m);
  const ended =
    pid !== null
      ? null
      : signal !== null
        ? killedBy(signal)
        : code !== null
          ? `it exited with code ${code}`
          : null;
  // Loaded, with no process and no end yet: launchd is about to start it.
  return { loaded: true, running: ended === null, pid, ended, invocation: null };
}

/** What `o2b mcp http status --json` prints. */
export interface NetworkServerReadout {
  readonly running: boolean;
  readonly pid: number | null;
  readonly url: string | null;
  readonly started_at: string | null;
  readonly running_version: string | null;
  readonly installed_version: string;
  readonly restart_needed: boolean;
  readonly last_end: string | null;
}

/**
 * The record counts only while it names the main process the manager names.
 * Without one that counts, a service that was `started` (its definition is
 * there) and has a process runs all the same: the server has not said that
 * it listens, so its address and version are not known.
 */
export function networkServerReadout(input: {
  readonly service: NetworkServiceState;
  readonly record: NetworkServerRecord | null;
  readonly installed: string;
  readonly started?: boolean;
}): NetworkServerReadout {
  const { service, installed } = input;
  const record =
    service.running && service.pid !== null && input.record?.pid === service.pid
      ? input.record
      : null;
  const silent = record === null && input.started === true && service.running;
  const pid = record?.pid ?? (silent ? service.pid : null);
  return {
    running: pid !== null,
    pid,
    url: record?.url ?? null,
    started_at: record?.started_at ?? null,
    running_version: record?.version ?? null,
    installed_version: installed,
    restart_needed: record !== null && record.version !== installed,
    last_end: service.ended,
  };
}

/** What the service runs. */
export interface NetworkServiceStart {
  /** The installed command, an absolute path. */
  readonly command: string;
  readonly arguments: ReadonlyArray<string>;
  readonly folder: string;
  readonly environment: Readonly<Record<string, string>>;
  /** How long the manager waits after its request to end before it forces the end. */
  readonly stopTimeoutMs: number;
}

/**
 * The `systemd-run` call of the transient service: no file, nothing
 * enabled, no restart. A failed unit stays known to systemd until the next
 * start, which is how `status` learns how the last server ended; one that
 * drained after SIGTERM is forgotten at once. Only the server is ended,
 * by SIGTERM and by force (`KillMode=process`): the work it started
 * detached, such as a reindex, a store migration or the nightly pass,
 * stays in the unit's control group whatever session it leads, and goes on
 * after a stop, a restart or a crash as it does after a server in a
 * terminal. {@link scopeCommand} says what that means for the next start.
 * A `$` of an argument is doubled, which every version of systemd
 * reads as one; the option that switches the expansion off is younger than
 * several systems in use.
 */
export function systemdRunCommand(
  input: NetworkServiceStart & { readonly unit: string },
): string[] {
  return [
    "systemd-run",
    "--user",
    "--quiet",
    `--unit=${input.unit}`,
    "--description=Open Second Brain network MCP server",
    `--working-directory=${input.folder}`,
    "--property=KillSignal=SIGTERM",
    "--property=KillMode=process",
    `--property=TimeoutStopSec=${Math.ceil(input.stopTimeoutMs)}ms`,
    `--property=SuccessExitStatus=${TERMINATED_EXIT}`,
    ...Object.entries(input.environment).map(([name, value]) => `--setenv=${name}=${value}`),
    "--",
    input.command,
    ...input.arguments.map((word) => word.replaceAll("$", "$$$$")),
  ];
}

const MANAGER_CALL: ReadonlyArray<string> = [
  "busctl",
  "--user",
  "--json=short",
  "call",
  "org.freedesktop.systemd1",
  "/org/freedesktop/systemd1",
  "org.freedesktop.systemd1.Manager",
];

/** The call that asks systemd which processes are in the control group of `unit`. */
export function unitProcessesCommand(unit: string): string[] {
  return [...MANAGER_CALL, "GetUnitProcesses", "s", `${unit}.service`];
}

/** The process ids {@link unitProcessesCommand} prints; none when it prints anything else. */
export function parseUnitProcesses(printed: string): number[] {
  let answer: unknown;
  try {
    answer = JSON.parse(printed);
  } catch {
    return [];
  }
  const data = (answer as { data?: unknown } | null)?.data;
  const rows: unknown = Array.isArray(data) ? data[0] : null;
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row: unknown): unknown => (Array.isArray(row) ? row[1] : null))
    .filter((pid): pid is number => Number.isInteger(pid) && (pid as number) > 0);
}

/**
 * The call that moves `pids` into a scope of their own, which ends with the
 * last of them. systemd keeps a unit that ended for as long as a process is
 * left in its control group, and refuses a new one of the name meanwhile,
 * so without it no server could start until that work is done.
 */
export function scopeCommand(scope: string, pids: ReadonlyArray<number>): string[] {
  return [
    ...MANAGER_CALL,
    "StartTransientUnit",
    "ssa(sv)a(sa(sv))",
    `${scope}.scope`,
    "fail",
    "1",
    "PIDs",
    "au",
    String(pids.length),
    ...pids.map(String),
    "0",
  ];
}
