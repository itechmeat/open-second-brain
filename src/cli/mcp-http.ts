/**
 * `o2b mcp http start|stop|restart|status|logs`: the HTTP server of
 * `o2b mcp --transport http` as a service of the user's service manager,
 * detached from the terminal (`docs/mcp.md`). `serve` is what the manager
 * runs: the foreground server, which also records itself.
 *
 * The manager holds the process: systemd as a transient unit, launchd as an
 * agent whose definition lies in the state folder, so no login loads it.
 * Only `start` and `restart` bring the server up; nothing does after a crash or
 * a boot. `core/serving/network-server.ts` says what manager and record mean.
 *
 * No secret reaches the service: `start` hands on a closed list of variables
 * and refuses `--api-key`, since a key would lie in the service's definition.
 */

import { existsSync, mkdirSync, realpathSync, rmdirSync, rmSync, statSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

import { defaultConfigPath } from "../core/config.ts";
import { atomicWriteText } from "../core/fs-atomic.ts";
import type { PlatformDirsEnv } from "../core/paths/index.ts";
import {
  callerCwd,
  processAlive,
  processDirsEnv,
  SHARED_SESSION_ONLY_ENV,
} from "../core/runtime/index.ts";
import {
  DRAIN_DEADLINE_ENV,
  type HttpServerHandle,
  loadNetworkServer,
  type McpLaunch,
  type NetworkServerReadout,
  type NetworkServerRecord,
  type NetworkServiceNames,
  type NetworkServiceStart,
  type NetworkServiceState,
  SHARED_SERVER_SWITCH_ENV,
} from "../core/serving/index.ts";
import type { CheckResult } from "../core/types.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../core/version.ts";
import { CliError, parseFlags, type FlagsSchema } from "./argparse.ts";
import type { UnitCommandRunner } from "./install/pulse-watch-unit.ts";
import { launchPrice } from "./tool-profile-price.ts";

const {
  NETWORK_SERVER_PORT,
  NETWORK_SERVER_STOP_GRACE_MS,
  NETWORK_SERVICE,
  NETWORK_SERVICE_ENV,
  networkServerFiles,
  networkServerReadout,
  networkServerRecordText,
  networkServerUrl,
  parseLaunchdState,
  parseSystemdState,
  parseUnitProcesses,
  readNetworkServerRecord,
  readNetworkServerStart,
  resolveDrainDeadlineMs,
  scopeCommand,
  SYSTEMD_STATE_PROPERTIES,
  systemdRunCommand,
  unitProcessesCommand,
} = await loadNetworkServer();

// Loaded, not imported: that file holds the whole pulse board, and a static
// import would make this one a second place that carries it.
const {
  holdsControlCharacter,
  installedO2bCommand,
  LAUNCHD_IN_PROGRESS,
  LAUNCHD_NO_SERVICE,
  PULSE_WATCH_AUTO_ENV,
  pulseWatchUnitEnvironment,
  runtimeDirOf,
  SYSTEM_UNIT_RUNNER,
  unitPath,
  xmlText,
} = await import("./install/pulse-watch-unit.ts");

const TOOL_PROFILE_ENV = "OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE";
const API_KEY_ENV = "OPEN_SECOND_BRAIN_MCP_API_KEY";
const CONFIG_ENV = "OPEN_SECOND_BRAIN_CONFIG";

/**
 * The rules of access that may be set in the environment alone: without them
 * the server would let in, or offer, more than the shell's foreground server.
 */
const ACCESS_RULE_ENV = [
  "OPEN_SECOND_BRAIN_MCP_TOKENS_REQUIRED",
  TOOL_PROFILE_ENV,
  "OPEN_SECOND_BRAIN_MCP_READ_ONLY",
] as const;

/** The flags of the foreground server that a background one takes. */
const SERVER_FLAGS = Object.freeze({
  host: { type: "string" },
  port: { type: "string" },
  vault: { type: "string" },
  config: { type: "string" },
  repo: { type: "string" },
  scope: { type: "string" },
  "writer-only": { type: "boolean" },
  "read-only": { type: "boolean" },
  "tool-profile": { type: "string" },
  "allow-tool": { type: "string-array" },
  "disable-tool": { type: "string-array" },
  "max-tools": { type: "string" },
} as const satisfies FlagsSchema);

/** The flags of the foreground server that are refused by name, with the reason. */
const REFUSED_FLAGS: Readonly<Record<string, string>> = Object.freeze({
  "api-key":
    "a key would lie in the service's definition; clients of the background server use agent " +
    "tokens (the owner mints one: `o2b mcp token mint --agent <name> --as-owner`)",
  transport: "the background server always speaks HTTP",
  probe: "a probe is no server; run `o2b mcp --probe`",
  harness: "no agent host starts this server",
  "host-target": "no agent host starts this server",
  json: "`o2b mcp http status --json` prints the server's state",
});

/** The two operations of the dispatcher this command serves with. */
export interface McpHttpOps {
  readonly resolveMcpLaunch: (
    argv: string[],
    onError?: (text: string) => void,
  ) => Promise<McpLaunch | number>;
  /** Run a resolved launch until it ends; `onListening` runs once it listens. */
  readonly runMcpServer: (
    launch: Extract<McpLaunch, { kind: "serve" }>,
    onListening: (handle: HttpServerHandle) => void,
  ) => Promise<number>;
}

/** The command the service runs, or why there is none. */
export type ServiceCommand = { readonly path: string } | { readonly refused: string };

/** Every fact of the machine the commands act on. */
export interface McpHttpHost {
  readonly dirs: PlatformDirsEnv;
  /** The user's id, `null` where there is none. */
  readonly uid: number | null;
  readonly runner: UnitCommandRunner;
  /** Run a command that writes to the terminal until it ends. */
  readonly show: (argv: ReadonlyArray<string>) => Promise<number>;
  readonly names: NetworkServiceNames;
  readonly installedCommand: () => Promise<ServiceCommand>;
  readonly runtimeDir: string | null;
  /** The machine configuration of the environment, an absolute path. */
  readonly configPath: string;
  /** The folder the owner stands in. */
  readonly folder: string;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  /** How long a start waits for the server to say that it listens. */
  readonly startWaitMs: number;
  readonly sleep: (ms: number) => Promise<void>;
}

const POLL_MS = 100;

/**
 * The installed `o2b` command as the service runs it. A command inside a
 * plugin or package-runner cache is refused: an update empties that
 * folder. The `o2b` of a registry install starts the command line as a
 * child of its own, so the manager would name another process than the
 * server; the launcher script of the same install takes its place.
 */
export async function serviceCommand(dirs: PlatformDirsEnv): Promise<ServiceCommand> {
  const found = installedO2bCommand(dirs);
  if (found === null) {
    return {
      refused:
        "no installed `o2b` command was found on PATH or in ~/.local/bin; run `o2b install-cli` " +
        "and try again",
    };
  }
  const { openInstall } = await import("../core/install/index.ts");
  const { classifyOrigin, scriptOf } = await openInstall().groups("versions", "launchers");
  /** The refusal of a command that lies in a cache, `null` for any other. */
  const cached = (path: string): ServiceCommand | null => {
    const origin = classifyOrigin(path);
    if (origin !== "plugin-cache" && origin !== "runner-cache" && !/[\\/]bunx-/.test(path)) {
      return null;
    }
    return {
      refused:
        `the \`o2b\` command found lies in a cache that an update empties (${path}); run ` +
        "`o2b install-cli` and try again",
    };
  };
  const refused = cached(found);
  if (refused !== null) return refused;
  let real: string;
  try {
    real = realpathSync(found);
  } catch {
    return {
      refused: `the installed \`o2b\` command leads nowhere (${found}); run \`o2b install-cli\``,
    };
  }
  // The command may be a link that leads into one.
  const behind = cached(real);
  if (behind !== null) return behind;
  if (basename(real) !== "o2b.js") return { path: found };
  const root = dirname(dirname(real));
  const script = scriptOf(root, "o2b", dirs.platform);
  return existsSync(script)
    ? { path: script }
    : { refused: `the install at ${root} has no launcher script (${script})` };
}

/** This machine. */
export function thisMcpHttpHost(): McpHttpHost {
  const dirs = processDirsEnv();
  return {
    dirs,
    uid: typeof process.getuid === "function" ? process.getuid() : null,
    runner: SYSTEM_UNIT_RUNNER,
    show: async (argv) =>
      await Bun.spawn([...argv], { stdin: "ignore", stdout: "inherit", stderr: "inherit" }).exited,
    names: NETWORK_SERVICE,
    installedCommand: () => serviceCommand(dirs),
    runtimeDir: runtimeDirOf(),
    configPath: resolve(defaultConfigPath()),
    folder: callerCwd(),
    out: (line) => void process.stdout.write(`${line}\n`),
    err: (line) => void process.stderr.write(`${line}\n`),
    startWaitMs: 60_000,
    sleep: (ms) => Bun.sleep(ms),
  };
}

// ---------------------------------------------------------------------------
// The service manager
// ---------------------------------------------------------------------------

/**
 * The manager did not say whether the server runs, by an error or a time
 * limit. Never taken for a server that is not there: its files would go
 * while it runs.
 */
class NoAnswer extends Error {
  constructor() {
    super(
      "the service manager did not answer, so the background network server may still run; look " +
        "again with `o2b mcp http status`",
    );
  }
}

/** The user's service manager, as far as this command needs it. */
interface Manager {
  /** Whether it answers for this user. */
  available(): boolean;
  /** What it says of the service; throws {@link NoAnswer} when it says nothing. */
  state(): NetworkServiceState;
  /** Start the service; the manager's words when it refuses. */
  start(service: NetworkServiceStart): string | null;
  /** Ask the server to end, without waiting; the manager's words when it refuses. */
  stop(): string | null;
  /**
   * Forget a service that ended, so the next one can take its name: what
   * still holds the name, `null` when nothing is known to.
   */
  clear(): string | null;
  /** The last line the server of `state` wrote, `null` when it wrote none. */
  lastLine(state: NetworkServiceState): string | null;
  /** The command that prints the log. */
  logCommand(lines: number, follow: boolean): string[];
}

const lastOf = (text: string): string | null =>
  text
    .split("\n")
    .map((line) => line.trim())
    .findLast((line) => line !== "") ?? null;

const refusalOf = (result: { readonly exitCode: number; readonly stderr: string }): string | null =>
  result.exitCode === 0 ? null : (lastOf(result.stderr) ?? `exit ${result.exitCode}`);

function systemdManager(host: McpHttpHost): Manager {
  const { runner } = host;
  const unit = `${host.names.unit}.service`;
  const systemctl = (...args: string[]) => runner.run(["systemctl", "--user", ...args]);
  return {
    available: () => systemctl("show-environment").exitCode === 0,
    state: () => {
      // A unit systemd does not know is an answer too, with exit 0.
      const shown = systemctl("show", `--property=${SYSTEMD_STATE_PROPERTIES}`, unit);
      if (shown.exitCode !== 0) throw new NoAnswer();
      return parseSystemdState(shown.stdout);
    },
    start: (service) =>
      refusalOf(runner.run(systemdRunCommand({ ...service, unit: host.names.unit }))),
    stop: () => refusalOf(systemctl("stop", "--no-block", unit)),
    clear: () => {
      systemctl("reset-failed", unit);
      // Work the server left behind goes on, but no longer holds the unit's name.
      // Looked at again, since that work may start or end a process meanwhile.
      const { unit: name } = host.names;
      let held: string | null = null;
      for (let look = 0; look < 3; look++) {
        const left = parseUnitProcesses(runner.run(unitProcessesCommand(name)).stdout);
        if (left.length === 0) return null;
        const refusal = refusalOf(runner.run(scopeCommand(`${name}-work-${left[0]}`, left)));
        // Each look decides anew: a process of the last one may have ended meanwhile.
        held =
          refusal === null ? null : `work of the last server still runs (pid ${left.join(", ")})`;
      }
      return held;
    },
    lastLine: (state) =>
      lastOf(
        runner.run([
          "journalctl",
          "--user",
          "--quiet",
          "--no-pager",
          "--output=cat",
          "--lines=20",
          state.invocation === null
            ? `_SYSTEMD_USER_UNIT=${unit}`
            : `_SYSTEMD_INVOCATION_ID=${state.invocation}`,
        ]).stdout,
      ),
    logCommand: (lines, follow) => [
      "journalctl",
      "--user",
      `--unit=${unit}`,
      "--no-pager",
      "--output=short-iso",
      `--lines=${lines}`,
      ...(follow ? ["--follow"] : []),
    ],
  };
}

/** The definition of the launchd agent: started when it is loaded, never again. */
export function renderNetworkServerAgent(
  input: NetworkServiceStart & { readonly label: string; readonly log: string },
): string {
  const s = (value: string): string => `<string>${xmlText(value)}</string>`;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<!-- Written by `o2b mcp http start`; `o2b mcp http stop` removes it. -->",
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  ${s(input.label)}`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    ...[input.command, ...input.arguments].map((word) => `    ${s(word)}`),
    "  </array>",
    "  <key>WorkingDirectory</key>",
    `  ${s(input.folder)}`,
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    ...Object.entries(input.environment).flatMap(([name, value]) => [
      `    <key>${xmlText(name)}</key>`,
      `    ${s(value)}`,
    ]),
    "  </dict>",
    // launchd ends what is left in the process group of a job that ended, unless
    // `AbandonProcessGroup` is set. That key is not needed: the work the server
    // starts detached leads a session, so a process group, of its own
    // (`spawnSelfDetached`, `core/maintenance/o2b-command.ts`) and goes on.
    // Loading starts it. No login loads a definition outside the LaunchAgents folder.
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>ExitTimeOut</key>",
    `  <integer>${Math.ceil(input.stopTimeoutMs / 1000)}</integer>`,
    "  <key>StandardOutPath</key>",
    `  ${s(input.log)}`,
    "  <key>StandardErrorPath</key>",
    `  ${s(input.log)}`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

function launchdManager(host: McpHttpHost): Manager {
  const { runner } = host;
  const files = networkServerFiles(host.dirs, host.names);
  const domain = `gui/${host.uid ?? ""}`;
  const service = `${domain}/${host.names.label}`;
  /** How long the log was when this command started the server: the lines before are older runs'. */
  let logStart = 0;
  return {
    available: () => host.uid !== null && runner.run(["launchctl", "print", domain]).exitCode === 0,
    state: () => {
      const printed = runner.run(["launchctl", "print", service]);
      if (printed.exitCode === 0) return parseLaunchdState(printed.stdout);
      const unknown =
        printed.exitCode === LAUNCHD_NO_SERVICE || /could not find service/i.test(printed.stderr);
      if (!unknown) throw new NoAnswer();
      return parseLaunchdState(null);
    },
    start: (input) => {
      ensureFolder(files.folder);
      logStart = statSync(files.log, { throwIfNoEntry: false })?.size ?? 0;
      writeOwnerOnly(
        files.definition,
        renderNetworkServerAgent({ ...input, label: host.names.label, log: files.log }),
      );
      return refusalOf(runner.run(["launchctl", "bootstrap", domain, files.definition]));
    },
    // launchd asks the process to end, forces it after `ExitTimeOut` and forgets the agent.
    stop: () => {
      const result = runner.run(["launchctl", "bootout", service]);
      return result.exitCode === LAUNCHD_IN_PROGRESS ? null : refusalOf(result);
    },
    clear: () => {
      runner.run(["launchctl", "bootout", service]);
      return null;
    },
    lastLine: () => lastOf(runner.run(["tail", "-c", `+${logStart + 1}`, files.log]).stdout),
    logCommand: (lines, follow) => [
      "tail",
      "-n",
      String(lines),
      ...(follow ? ["-F"] : []),
      files.log,
    ],
  };
}

function managerOf(host: McpHttpHost): Manager | null {
  if (host.dirs.platform === "linux") return systemdManager(host);
  if (host.dirs.platform === "darwin") return launchdManager(host);
  return null;
}

const FOREGROUND = "o2b mcp --transport http --port <port>";

/** The manager when it answers; else the refusal is written and `null` returned. */
function answeringManager(host: McpHttpHost): Manager | null {
  const manager = managerOf(host);
  if (manager !== null && manager.available()) return manager;
  const why =
    manager === null
      ? "this system has no service manager Open Second Brain can use"
      : "the service manager of this user does not answer";
  host.err(`o2b mcp http: ${why}; run the server in a terminal instead: ${FOREGROUND}`);
  return null;
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

function ensureFolder(folder: string): void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
}

function writeOwnerOnly(path: string, text: string): void {
  atomicWriteText(path, text, { mode: 0o600 });
}

/** Keep what the server is started with. */
function writeDefinition(host: McpHttpHost, definition: Definition): void {
  const files = networkServerFiles(host.dirs, host.names);
  ensureFolder(files.folder);
  writeOwnerOnly(files.start, networkServerRecordText(definition));
}

/** Remove the server's files but those of `keep`. */
function removeFiles(host: McpHttpHost, ...keep: ReadonlyArray<"log" | "start">): void {
  const files = networkServerFiles(host.dirs, host.names);
  for (const file of [
    files.record,
    files.definition,
    ...(keep.includes("start") ? [] : [files.start]),
    ...(keep.includes("log") ? [] : [files.log]),
  ]) {
    rmSync(file, { force: true });
  }
  try {
    rmdirSync(files.folder);
  } catch {
    // not there, or a file is kept
  }
}

// ---------------------------------------------------------------------------
// Arguments and environment
// ---------------------------------------------------------------------------

/** The server's arguments in one form, `--name=value`; what it does not take is refused by name. */
function serverArguments(argv: ReadonlyArray<string>): string[] {
  const { flags, positional } = parseFlags(argv, {
    ...SERVER_FLAGS,
    "api-key": { type: "string" },
    transport: { type: "string" },
    probe: { type: "boolean" },
    harness: { type: "string" },
    "host-target": { type: "string" },
  });
  for (const [name, reason] of Object.entries(REFUSED_FLAGS)) {
    if (flags[name] !== undefined) {
      throw new CliError(`--${name} is not taken by the background server: ${reason}`);
    }
  }
  if (positional.length > 0) throw new CliError("the background server takes flags only");
  flags["port"] ??= String(NETWORK_SERVER_PORT);
  const out: string[] = [];
  for (const name of Object.keys(SERVER_FLAGS)) {
    const value = flags[name];
    if (value === undefined || value === false) continue;
    if (value === true) out.push(`--${name}`);
    else for (const one of [value].flat()) out.push(`--${name}=${one}`);
  }
  if (out.some(holdsControlCharacter)) {
    throw new CliError("an argument holds a control character, which no service can carry");
  }
  return out;
}

/** The variables handed to the server: where things lie, and its own rules of access. */
function handedOn(dirs: PlatformDirsEnv): Record<string, string> {
  const out: Record<string, string> = { ...pulseWatchUnitEnvironment(dirs) };
  // The two switches of the watch service's unit say nothing about this server:
  // `serve` below sets the shared one for itself, whatever the service holds.
  delete out[PULSE_WATCH_AUTO_ENV];
  delete out[SHARED_SERVER_SWITCH_ENV];
  for (const name of ACCESS_RULE_ENV) {
    const value = dirs.env[name];
    if (value !== undefined && value !== "" && !holdsControlCharacter(value)) out[name] = value;
  }
  return out;
}

/**
 * Refuse a variable the server would be handed and no service can carry.
 * Left out without a word, it would start a server with other rules of
 * access, or on another vault, than the foreground server of this shell.
 */
function refuseUncarriable(dirs: PlatformDirsEnv): void {
  for (const [name, value] of Object.entries(dirs.env)) {
    if (value === undefined || !holdsControlCharacter(value)) continue;
    if (name !== "PATH" && !(name in handedOn({ ...dirs, env: { [name]: "set" } }))) continue;
    throw new CliError(
      `${name} holds a control character, which no service can carry; set it without one`,
    );
  }
}

/**
 * The PATH of the service: the folder of the runtime, the folders of the
 * shell that ran `start`, then the system's. The server starts programs of
 * the owner, such as the agent of the nightly pass, and they lie where that
 * shell finds them. An entry that is not absolute would name a folder below
 * the one the service starts in, so it is left out.
 */
function servicePath(host: McpHttpHost, shellPath: string): string {
  const folders = [
    ...(host.runtimeDir === null ? [] : [host.runtimeDir]),
    ...shellPath.split(":").filter((folder) => folder.startsWith("/")),
    ...unitPath(host.dirs.platform, null).split(":"),
  ];
  return [...new Set(folders)].join(":");
}

function drainDeadlineMs(env: Readonly<Record<string, string | undefined>>): number {
  try {
    return resolveDrainDeadlineMs({ ...env });
  } catch (err) {
    throw new CliError((err as Error).message);
  }
}

/** What a server is started with, as `start` reads it and the record keeps it. */
type Definition = Pick<NetworkServerRecord, "arguments" | "folder" | "environment">;

/**
 * The exit code, its reason written, where the foreground server refuses
 * `args`: asked before anything starts or stops.
 */
async function refusedLaunch(
  host: McpHttpHost,
  ops: McpHttpOps,
  args: ReadonlyArray<string>,
): Promise<number | null> {
  const launch = await ops.resolveMcpLaunch(["--transport", "http", ...args], (text) =>
    host.err(text.trimEnd()),
  );
  if (typeof launch === "number") return launch;
  if (launch.kind !== "serve") {
    throw new CliError("--tool-profile names no profile the background server can serve");
  }
  return null;
}

/** Run `work` where the server of `definition` runs: in its folder, with its variables alone. */
async function asServer<T>(
  host: McpHttpHost,
  definition: Definition,
  work: () => Promise<T>,
): Promise<T> {
  const shell = process.env;
  const folder = process.cwd();
  try {
    process.chdir(definition.folder);
    process.env = { ...definition.environment, HOME: host.dirs.home };
    return await work();
  } finally {
    process.env = shell;
    process.chdir(folder);
  }
}

// ---------------------------------------------------------------------------
// The verbs
// ---------------------------------------------------------------------------

/** Wait until the running server recorded itself, it ended, or the wait is over. */
async function settled(host: McpHttpHost, manager: Manager): Promise<NetworkServiceState> {
  const deadline = Date.now() + host.startWaitMs;
  for (;;) {
    const state = manager.state();
    const recorded = state.pid !== null && readNetworkServerRecord(host.dirs)?.pid === state.pid;
    if (!state.running || recorded || Date.now() >= deadline) return state;
    // oxlint-disable-next-line no-await-in-loop -- one look after the other
    await host.sleep(POLL_MS);
  }
}

async function refuseSecond(host: McpHttpHost, manager: Manager): Promise<number> {
  const state = await settled(host, manager);
  const record = readNetworkServerRecord(host.dirs);
  const where =
    record !== null && record.pid === state.pid
      ? record.url
      : "which has not said yet where it listens";
  host.err(
    state.running
      ? `o2b mcp http: a background network server already runs (pid ${state.pid}, ${where}); ` +
          "nothing was started"
      : "o2b mcp http: another start was under way and its server ended; nothing was started",
  );
  return 1;
}

/** The last line of a server that ended; the journal may lag behind the end for a moment. */
async function lastLineOf(
  host: McpHttpHost,
  manager: Manager,
  state: NetworkServiceState,
): Promise<string> {
  for (let look = 0; look < 10; look++) {
    const line = manager.lastLine(state);
    if (line !== null) return line;
    // oxlint-disable-next-line no-await-in-loop -- one look after the other
    await host.sleep(POLL_MS);
  }
  return state.ended ?? "it wrote nothing";
}

/**
 * Start the server of `definition` and wait until it listens or ended. A
 * start that fails with nothing left running removes its files; `again`,
 * the start of a restart, keeps the definition for the next one.
 */
async function bringUp(
  host: McpHttpHost,
  manager: Manager,
  definition: Definition,
  command: string,
  again: boolean,
): Promise<number> {
  const before = manager.state();
  if (before.running) return await refuseSecond(host, manager);
  const held = before.loaded ? manager.clear() : null;
  const drainMs = drainDeadlineMs(definition.environment);
  const files = networkServerFiles(host.dirs, host.names);
  const forget = (): void => removeFiles(host, "log", ...(again ? (["start"] as const) : []));
  writeDefinition(host, definition);
  const refusal = manager.start({
    command,
    arguments: ["mcp", "http", "serve", ...definition.arguments],
    folder: definition.folder,
    environment: {
      ...definition.environment,
      HOME: host.dirs.home,
      PATH: servicePath(host, definition.environment["PATH"] ?? ""),
      [DRAIN_DEADLINE_ENV]: String(drainMs),
      [NETWORK_SERVICE_ENV]: "1",
    },
    stopTimeoutMs: drainMs + NETWORK_SERVER_STOP_GRACE_MS,
  });
  if (refusal !== null) {
    if (manager.state().running) return await refuseSecond(host, manager);
    forget();
    host.err(
      `o2b mcp http: the service manager did not start the server: ${refusal}` +
        (held === null ? "" : `; ${held} and holds its name`),
    );
    return 1;
  }
  const state = await settled(host, manager);
  const record = readNetworkServerRecord(host.dirs);
  if (state.pid !== null && record?.pid === state.pid) {
    host.out(`background network server runs: pid ${record.pid}, ${record.url}`);
    if (endsWithTheSession(host)) {
      host.out(
        "it ends with your last login session, since lingering is off for this user " +
          "(`loginctl enable-linger` keeps it)",
      );
    }
    const price = launchPrice(definition.arguments, definition.environment[TOOL_PROFILE_ENV]);
    if (price !== null) host.out(price);
    return 0;
  }
  // What an earlier run left must not be taken for this one's by a later restart. Not removed
  // before the start: another start may have won meanwhile, and the record would be its server's.
  rmSync(files.record, { force: true });
  const said = await lastLineOf(host, manager, state);
  if (state.running) {
    // Alive, but it said nobody where it listens: it is not left behind.
    const { gone, said: why } = await end(host, manager, drainMs);
    if (!gone) {
      host.err(
        `o2b mcp http: the server did not say that it listens and could not be stopped (${why}): ` +
          `pid ${state.pid ?? "unknown"} still runs; end it with \`o2b mcp http stop\`; the last ` +
          `line it wrote: ${said}`,
      );
      return 1;
    }
    host.err(`o2b mcp http: the server did not say that it listens and was stopped: ${said}`);
  } else {
    host.err(`o2b mcp http: the server ended before it listened: ${said}`);
  }
  manager.clear();
  forget();
  return 1;
}

/** Whether logind ends the user's services with the last session. */
function endsWithTheSession(host: McpHttpHost): boolean {
  if (host.dirs.platform !== "linux" || host.uid === null) return false;
  const shown = host.runner.run([
    "loginctl",
    "show-user",
    String(host.uid),
    "--property=Linger",
    "--value",
  ]);
  return shown.exitCode === 0 && shown.stdout.trim() === "no";
}

async function start(argv: string[], ops: McpHttpOps, host: McpHttpHost): Promise<number> {
  const args = serverArguments(argv);
  if ((host.dirs.env[API_KEY_ENV] ?? "") !== "") {
    throw new CliError(
      `${API_KEY_ENV} is not taken by the background server: ${REFUSED_FLAGS["api-key"]}; ` +
        "unset it for this command",
    );
  }
  if (holdsControlCharacter(host.configPath) || holdsControlCharacter(host.folder)) {
    throw new CliError("a path holds a control character, which no service can carry");
  }
  refuseUncarriable(host.dirs);
  const environment = {
    ...handedOn(host.dirs),
    PATH: host.dirs.env["PATH"] ?? "",
    [CONFIG_ENV]: host.configPath,
    [DRAIN_DEADLINE_ENV]: String(drainDeadlineMs(host.dirs.env)),
  };
  const manager = answeringManager(host);
  if (manager === null) return 2;
  const refused = await refusedLaunch(host, ops, args);
  if (refused !== null) return refused;
  const command = await host.installedCommand();
  if ("refused" in command) {
    host.err(`o2b mcp http: ${command.refused}`);
    return 2;
  }
  return await bringUp(
    host,
    manager,
    { arguments: args, folder: host.folder, environment },
    command.path,
    false,
  );
}

/** Ask the running server to end and wait until it is gone: how it ended, or why it did not. */
async function end(
  host: McpHttpHost,
  manager: Manager,
  drainMs: number,
): Promise<{ readonly gone: boolean; readonly said: string | null }> {
  const refusal = manager.stop();
  const deadline = Date.now() + drainMs + 2 * NETWORK_SERVER_STOP_GRACE_MS;
  for (;;) {
    const state = manager.state();
    if (!state.running) return { gone: true, said: state.ended };
    if (refusal !== null) return { gone: false, said: refusal };
    if (Date.now() >= deadline) return { gone: false, said: "it still runs" };
    // oxlint-disable-next-line no-await-in-loop -- one look after the other
    await host.sleep(POLL_MS);
  }
}

/** Stop the server `state` names and remove what it kept of itself but `keep`. */
async function takeDown(
  host: McpHttpHost,
  manager: Manager,
  state: NetworkServiceState,
  ...keep: ReadonlyArray<"start">
): Promise<boolean> {
  const record = readNetworkServerRecord(host.dirs);
  // One that never recorded itself drains as long as its definition says.
  const known = record?.pid === state.pid ? record : readNetworkServerStart(host.dirs);
  const drainMs = drainDeadlineMs(known?.environment ?? {});
  const { gone, said } = await end(host, manager, drainMs);
  const who = `pid ${state.pid ?? "unknown"}`;
  if (!gone) {
    host.err(`o2b mcp http: the background network server (${who}) was not stopped: ${said}`);
    return false;
  }
  manager.clear();
  removeFiles(host, "log", ...keep);
  host.out(`background network server stopped (${who})${said === null ? "" : `: ${said}`}`);
  return true;
}

async function stop(host: McpHttpHost): Promise<number> {
  const manager = answeringManager(host);
  if (manager === null) return 2;
  const state = manager.state();
  if (state.running) return (await takeDown(host, manager, state)) ? 0 : 1;
  host.out(
    `no background network server runs${state.ended === null ? "" : `; the last one ended: ${state.ended}`}`,
  );
  if (state.loaded) manager.clear();
  removeFiles(host, "log");
  return 1;
}

async function restart(ops: McpHttpOps, host: McpHttpHost): Promise<number> {
  const manager = answeringManager(host);
  if (manager === null) return 2;
  const state = manager.state();
  const record = readNetworkServerRecord(host.dirs);
  // Without a record nothing ran since the last start failed; its definition is kept.
  const definition = record ?? (state.running ? null : readNetworkServerStart(host.dirs));
  if (definition === null || (state.running && record?.pid !== state.pid)) {
    host.err(
      "o2b mcp http: there is no record of what the background network server was started with; " +
        (state.running ? "stop it with `o2b mcp http stop`, then use" : "use") +
        " `o2b mcp http start`",
    );
    return 2;
  }
  // Everything the start needs is known before the running server goes.
  const args = serverArguments(definition.arguments);
  const command = await host.installedCommand();
  if ("refused" in command) {
    host.err(`o2b mcp http: ${command.refused}; nothing was changed`);
    return 2;
  }
  if (!existsSync(definition.folder)) {
    host.err(
      `o2b mcp http: the folder the server was started in is gone (${definition.folder}); nothing ` +
        "was changed; stop it and use `o2b mcp http start`",
    );
    return 2;
  }
  const refused = await asServer(host, definition, () => refusedLaunch(host, ops, args));
  if (refused !== null) {
    host.err("o2b mcp http: the server would not start again; nothing was changed");
    return refused;
  }
  const next: Definition = {
    arguments: args,
    folder: definition.folder,
    environment: definition.environment,
  };
  // Written while the server still runs: a folder or a disk that takes no file
  // ends the restart here. It stays, so one cut off later is made good by the next.
  writeDefinition(host, next);
  if (state.running && !(await takeDown(host, manager, state, "start"))) return 1;
  const code = await bringUp(host, manager, next, command.path, true);
  if (code !== 0) {
    host.err(
      `it was started with: o2b mcp http start ${args.join(" ")} (in ${definition.folder})` +
        (manager.state().running
          ? ""
          : "; `o2b mcp http restart` tries it again with the same settings"),
    );
  }
  return code;
}

function readoutOf(host: McpHttpHost, manager: Manager): NetworkServerReadout {
  return networkServerReadout({
    service: manager.state(),
    record: readNetworkServerRecord(host.dirs),
    installed: OPEN_SECOND_BRAIN_VERSION,
  });
}

/** What is known of a server that runs without a record of itself. */
const silentServer = (readout: NetworkServerReadout): string =>
  `background network server: pid ${readout.pid} runs and has not said that it listens, or its ` +
  "record is gone; a start takes up to a minute, so end it only when this stays so";

function status(argv: string[], host: McpHttpHost): number {
  const { flags } = parseFlags(argv, { json: { type: "boolean" } });
  const manager = answeringManager(host);
  if (manager === null) return 2;
  const readout = readoutOf(host, manager);
  if (flags["json"] === true) {
    host.out(JSON.stringify(readout));
    return 0;
  }
  const { installed_version: installed } = readout;
  if (readout.running && readout.url === null) {
    host.out(silentServer(readout));
    host.out("end it with: o2b mcp http stop");
    host.out(`installed version ${installed}`);
    return 0;
  }
  if (readout.running) {
    host.out(`background network server runs: pid ${readout.pid}, ${readout.url}`);
    host.out(`started ${readout.started_at}`);
    host.out(`running version ${readout.running_version}, installed version ${installed}`);
    if (readout.restart_needed) host.out("restart needed: o2b mcp http restart");
    return 0;
  }
  host.out("no background network server runs");
  if (readout.last_end !== null) host.out(`the last one ended: ${readout.last_end}`);
  host.out(`installed version ${installed}`);
  host.out("a server started in a terminal is not listed here");
  return 0;
}

async function logs(argv: string[], host: McpHttpHost): Promise<number> {
  const { flags } = parseFlags(argv, {
    lines: { type: "string", default: "50" },
    follow: { type: "boolean" },
  });
  const lines = String(flags["lines"]);
  if (!/^[1-9]\d{0,6}$/.test(lines)) throw new CliError("--lines must be a positive integer");
  const manager = answeringManager(host);
  if (manager === null) return 2;
  return await host.show(manager.logCommand(Number(lines), flags["follow"] === true));
}

/** Whether `err` is the refusal of an address another program holds. */
const addressInUse = (err: unknown): boolean =>
  (err as { code?: unknown } | null)?.code === "EADDRINUSE";

/** What the manager runs: the foreground server, which records itself once it listens. */
async function serve(argv: string[], ops: McpHttpOps): Promise<number> {
  if (process.env[NETWORK_SERVICE_ENV] !== "1") {
    process.stderr.write(
      "o2b mcp http: `serve` is run by the service manager; use `o2b mcp http start`, or " +
        `${FOREGROUND} for a server in this terminal\n`,
    );
    return 2;
  }
  // Whatever the manager's own environment holds: this server is no
  // session's, takes no shared key and is no shared process. The switch is
  // said and not removed, since an absent one leaves the answer to the
  // machine setting and the default, here and in what this server starts.
  for (const name of [NETWORK_SERVICE_ENV, API_KEY_ENV, ...SHARED_SESSION_ONLY_ENV]) {
    delete process.env[name];
  }
  process.env[SHARED_SERVER_SWITCH_ENV] = "off";
  const args = serverArguments(argv);
  const launch = await ops.resolveMcpLaunch(["--transport", "http", ...args]);
  if (typeof launch === "number") return launch;
  if (launch.kind !== "serve") return 2;
  const dirs = processDirsEnv();
  const files = networkServerFiles(dirs);
  rmSync(files.record, { force: true });
  try {
    return await ops.runMcpServer(launch, ({ host, port }) => {
      ensureFolder(files.folder);
      writeOwnerOnly(
        files.record,
        networkServerRecordText({
          pid: process.pid,
          version: OPEN_SECOND_BRAIN_VERSION,
          url: networkServerUrl(host, port),
          started_at: new Date().toISOString(),
          arguments: args,
          folder: callerCwd(),
          environment: recordedEnvironment(dirs),
        }),
      );
    });
  } catch (err) {
    if (!addressInUse(err)) throw err;
    process.stderr.write(
      `o2b mcp http: address in use: ${networkServerUrl(launch.host, launch.port)}\n`,
    );
    return 1;
  }
}

/** The handed-on variables this server runs with, for its next start. */
function recordedEnvironment(dirs: PlatformDirsEnv): Record<string, string> {
  const out = handedOn(dirs);
  for (const name of [CONFIG_ENV, DRAIN_DEADLINE_ENV, "PATH"]) {
    const value = dirs.env[name];
    if (value !== undefined) out[name] = value;
  }
  return out;
}

const USAGE =
  "usage: o2b mcp http <start|stop|restart|status|logs>\n" +
  "  start [--host <host>] [--port <port>] [--vault <path>] [--config <path>] [--scope <scope>]\n" +
  `        [--tool-profile <name>]; ${launchPrice([], "working")}\n` +
  "  status [--json]\n  logs [--lines <n>] [--follow]";

/** What runs, in the words of an error line. */
function whatRuns(host: McpHttpHost): string {
  try {
    const state = managerOf(host)?.state();
    return state?.running === true
      ? `the background network server (pid ${state.pid ?? "unknown"}) still runs`
      : "no background network server runs";
  } catch (err) {
    if (err instanceof NoAnswer) return err.message;
    throw err;
  }
}

/** `run`, with an error of a file or a silent manager as one line that says what runs. */
async function inOneLine(host: McpHttpHost, run: () => number | Promise<number>): Promise<number> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof NoAnswer) {
      host.err(`o2b mcp http: ${err.message}`);
      return 1;
    }
    if (!(err instanceof Error) || typeof (err as { syscall?: unknown }).syscall !== "string") {
      throw err;
    }
    host.err(`o2b mcp http: ${err.message}; ${whatRuns(host)}`);
    return 1;
  }
}

/** `o2b mcp http <verb>`. */
export async function cmdMcpHttp(
  argv: string[],
  ops: McpHttpOps,
  host: McpHttpHost = thisMcpHttpHost(),
): Promise<number> {
  const [verb, ...rest] = argv;
  switch (verb) {
    case "start":
      return await inOneLine(host, () => start(rest, ops, host));
    case "status":
      return await inOneLine(host, () => status(rest, host));
    case "logs":
      return await logs(rest, host);
    case "serve":
      return await serve(rest, ops);
    case "stop":
    case "restart": {
      const { positional } = parseFlags(rest, {});
      if (positional.length > 0) throw new CliError(`o2b mcp http ${verb} takes no argument`);
      return await inOneLine(host, () => (verb === "stop" ? stop(host) : restart(ops, host)));
    }
    default:
      host.err(USAGE);
      return 2;
  }
}

// ---------------------------------------------------------------------------
// The doctor and the removal
// ---------------------------------------------------------------------------

/** The `network_mcp` check of a machine that has or had the server. Starts and stops nothing. */
export function checkNetworkMcp(host: McpHttpHost = thisMcpHttpHost()): CheckResult {
  const name = "network_mcp";
  const manager = managerOf(host);
  if (manager === null || !manager.available()) {
    return { name, ok: true, message: "the service manager of this user does not answer" };
  }
  let readout: NetworkServerReadout;
  try {
    readout = readoutOf(host, manager);
  } catch (err) {
    if (err instanceof NoAnswer) return { name, ok: false, message: err.message };
    throw err;
  }
  if (!readout.running) {
    const ended = readout.last_end === null ? "" : `; the last one ended: ${readout.last_end}`;
    return { name, ok: true, message: `no background network server runs${ended}` };
  }
  if (readout.url === null) {
    return { name, ok: false, message: silentServer(readout), fix: "o2b mcp http stop" };
  }
  const message =
    `background network server pid ${readout.pid}, ${readout.url}, running version ` +
    `${readout.running_version}, installed version ${readout.installed_version}`;
  return readout.restart_needed
    ? { name, ok: false, message: `${message}: restart needed`, fix: "o2b mcp http restart" }
    : { name, ok: true, message };
}

/** The files of the server that are there. */
function presentFiles(host: McpHttpHost): string[] {
  const files = networkServerFiles(host.dirs, host.names);
  return [files.record, files.start, files.definition, files.log].filter((file) =>
    existsSync(file),
  );
}

/** What `o2b uninstall --apply-local` would do with the background server. */
export function networkServerRemovalPreview(host: McpHttpHost = thisMcpHttpHost()): string[] {
  return [
    "background network server: --apply-local stops it, if it runs, and removes its files:",
    ...presentFiles(host).map((file) => `  ${file}`),
  ];
}

/** What {@link removeNetworkServer} did. */
export interface NetworkServerRemoval {
  readonly lines: ReadonlyArray<string>;
  /** The server runs, or may run: its files and the configuration stay. */
  readonly stillRuns: boolean;
}

/** `o2b uninstall --apply-local`: stop the server and remove its files. */
export async function removeNetworkServer(
  host: McpHttpHost = thisMcpHttpHost(),
): Promise<NetworkServerRemoval> {
  const lines: string[] = [];
  const say = (line: string): void => {
    lines.push(line);
  };
  const manager = managerOf(host);
  if (manager === null || !manager.available()) {
    const pid = readNetworkServerRecord(host.dirs)?.pid;
    if (pid !== undefined && processAlive(pid)) {
      say(
        `process ${pid} may be the background network server, and the service manager does not ` +
          "answer: stop it by hand and run this again; its files and the machine-local config " +
          "folder are kept",
      );
      return { lines, stillRuns: true };
    }
    const { start: definition } = networkServerFiles(host.dirs, host.names);
    if (pid === undefined && existsSync(definition)) {
      say(
        "a background network server was started and may still run, and the service manager does " +
          "not answer: run this again once it does, or, when you know that no such server runs, " +
          `remove ${definition} and run this again; its files and the machine-local config ` +
          "folder are kept",
      );
      return { lines, stillRuns: true };
    }
  } else {
    try {
      const state = manager.state();
      if (state.running) {
        if (!(await takeDown({ ...host, out: say, err: say }, manager, state))) {
          return { lines, stillRuns: true };
        }
      } else if (state.loaded) {
        manager.clear();
      }
    } catch (err) {
      if (!(err instanceof NoAnswer)) throw err;
      say(`${err.message}; its files and the machine-local config folder are kept`);
      return { lines, stillRuns: true };
    }
  }
  removeFiles(host);
  say("background network server: its record, definition and log are removed");
  return { lines, stillRuns: false };
}
