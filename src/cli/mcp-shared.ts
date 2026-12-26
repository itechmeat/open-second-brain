/**
 * `o2b mcp shared serve|status|drain`: the shared MCP process and its two
 * control requests (`docs/mcp.md` "Shared server").
 *
 * `serve` is what the forwarder starts, detached, when no shared process
 * answers on its socket; an operator rarely runs it by hand. `status` and
 * `drain` find the socket the same way the forwarder does (code root,
 * version, `--config` and the environment) unless `--socket` names one.
 */

import {
  forwarderBinaryOf,
  loadSharedListener,
  loadSharedLock,
  loadSharedProtocol,
  loadSharedWatchModule,
  pathsBeside,
  prepareSharedFolder,
  privateFolder,
  SHARED_GC_TIMER_ENV,
  SHARED_STAND_IN_ENV,
  sharedControlRequest,
  type SharedPaths,
  sharedPaths,
  type McpLaunch,
} from "../core/serving/index.ts";
import { searchConfigOperations } from "./helpers.ts";
import type { McpAssembly, TransportRuntime } from "../core/serving/index.ts";
import { realpathSync, unlinkSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { defaultConfigPath, resolveMcpSharedIdleExitS } from "../core/config.ts";
import { MissingOperationError } from "../core/paths/index.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../core/version.ts";
import { parseFlags } from "./argparse.ts";
import { SHARED_SESSION_ONLY_ENV } from "../core/runtime/index.ts";
import { restrictToOwner } from "../core/runtime/owner-acl.ts";
import { processDirsEnv } from "../core/runtime/platform-dirs.ts";

export { privateFolder };

/**
 * The code root this CLI runs from (`<root>/src/cli/mcp-shared.ts`). On
 * Windows in the one form the system has for it, as the forwarder names it: a
 * short name, a link or other letters would split one install in two.
 */
export const SHARED_CODE_ROOT = codeRoot();

function codeRoot(): string {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  if (process.platform !== "win32") return root;
  try {
    return realpathSync.native(root);
  } catch {
    return root; // a drive that cannot say it: every command still runs
  }
}

function pathsFor(flags: Record<string, unknown>, argv: string[]): SharedPaths {
  const socket = flags["socket"] as string | undefined;
  if (socket !== undefined) return pathsBeside(resolve(socket));
  const config = flags["config"] as string | undefined;
  return sharedPaths({
    root: SHARED_CODE_ROOT,
    version: OPEN_SECOND_BRAIN_VERSION,
    argv: config !== undefined ? ["--config", config] : argv.filter(() => false),
    cwd: process.cwd(),
    env: process.env,
  });
}

/** Send one control line and read the one-line answer (`null`: none within 5 s). */
export function control(
  socketPath: string,
  request: object,
): Promise<Record<string, unknown> | null> {
  return sharedControlRequest(socketPath, request);
}

function stamp(line: string): string {
  return `${new Date().toISOString()} ${line}\n`;
}

/**
 * The exit code of a start that cannot serve on this machine (the folder, no
 * locks, no address): the forwarder then runs its session as a process of its own at once
 * (`native/forward`), without trying again.
 */
export const SHARED_NOT_SERVED_EXIT = 2;

/**
 * The exit code of a start that waited in vain for the place of a process
 * that answers nobody: the forwarder may try again within its time.
 */
export const SHARED_NO_PLACE_EXIT = 3;

/** The exit code of a held process (the watch service's) that handed over and served its last session. */
export const SHARED_HANDED_OVER_EXIT = 75;

/** How a shared process runs the pulse watch module (`core/serving/shared/watch-module.ts`). */
export type SharedWatchFlag = "held" | "auto" | "off";

/** What {@link runSharedProcess} takes. */
export interface RunSharedOptions {
  readonly paths: SharedPaths;
  readonly configPath: string;
  readonly watch: SharedWatchFlag;
  /**
   * When a process a session started serves already, ask it to hand over
   * and take its place (the watch service's start); else exit 0.
   */
  readonly takeOver: boolean;
  /** One line of the process log, without its time stamp. */
  readonly log: (line: string) => void;
  /**
   * What this process inherited, as the forwarder that started it read it (its
   * line of JSON). Absent for a start of another kind (the watch service's),
   * which asks the installed forwarder.
   */
  readonly surroundings?: string;
}

/** The longest wait for the forwarder's answer about what this process inherited. */
const SURROUNDINGS_MS = 5000;

/**
 * What this process inherited, by the installed forwarder run as its child: a
 * child inherits the same, and the program that reads a session's facts is the
 * one that reads these. Empty without an answer, and then no session is served.
 */
async function askInherited(): Promise<string> {
  const program = forwarderBinaryOf(SHARED_CODE_ROOT);
  if (program === null) return "";
  try {
    const child = Bun.spawn([program, "--surroundings"], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: SURROUNDINGS_MS,
      windowsHide: true,
    });
    const text = await new Response(child.stdout).text();
    return (await child.exited) === 0 ? text : "";
  } catch {
    return ""; // none is installed, or it cannot run here
  }
}

/**
 * Run the shared process on `paths` until it stops: the lock, the server,
 * the watch module, the signal drain. Exit codes: 0 stopped (or another
 * process serves already); {@link SHARED_NOT_SERVED_EXIT};
 * {@link SHARED_NO_PLACE_EXIT}; 78 a held watch module that cannot run on this machine's
 * configuration; {@link SHARED_HANDED_OVER_EXIT} a held process that
 * handed over and served its last session (its unit starts it again).
 */
/**
 * The assembly loader and launch resolver, handed over by the caller.
 *
 * Loading the MCP assembly is the dispatcher's own lazy work (it pulls
 * in the server registry, which no shared-process verb may pay for
 * until it serves), so the dispatcher passes its two operations in and
 * this module calls them at the same points it lazy-loaded them
 * before. The shapes are the serving contracts those operations
 * already return.
 */
export interface McpAssemblyOps {
  readonly loadMcpAssembly: () => Promise<McpAssembly<TransportRuntime>>;
  readonly resolveMcpLaunch: (
    argv: string[],
    onError?: (text: string) => void,
  ) => Promise<McpLaunch | number>;
}

/**
 * The bound shared-process operations the pulse watch start uses: the
 * loader is the dispatcher's, which lazy-loads this module and binds
 * {@link runSharedProcess} to {@link McpAssemblyOps} at the same demand
 * point.
 */
export interface McpSharedOps {
  readonly control: (
    socketPath: string,
    request: object,
  ) => Promise<Record<string, unknown> | null>;
  readonly SHARED_NOT_SERVED_EXIT: number;
  readonly privateFolder: (dir: string) => boolean;
  readonly SHARED_CODE_ROOT: string;
  readonly watchServicePaths: (configPath: string) => SharedPaths;
  readonly runSharedProcess: (opts: RunSharedOptions) => Promise<number>;
}

/** Take what belongs to one session out of this process; the answer puts it back. */
function dropSession(): () => void {
  const taken = SHARED_SESSION_ONLY_ENV.map((name) => [name, process.env[name]] as const);
  for (const [name] of taken) delete process.env[name];
  return () => {
    for (const [name, value] of taken) if (value !== undefined) process.env[name] = value;
  };
}

export async function runSharedProcess(
  opts: RunSharedOptions,
  ops: McpAssemblyOps,
): Promise<number> {
  const { paths, configPath, log } = opts;
  // Read by the runtime at its start; its children run with the default.
  delete process.env[SHARED_GC_TIMER_ENV];
  const standIn = process.env[SHARED_STAND_IN_ENV] === "1";
  delete process.env[SHARED_STAND_IN_ENV];
  const problem = await prepareSharedFolder(paths.dir);
  if (problem !== null) {
    log(`server: ${problem}; not serving`);
    return SHARED_NOT_SERVED_EXIT;
  }
  const asService = standIn ? "stand-in" : "yes";
  const { takePlace } = await loadSharedLock();
  const place = await takePlace({
    lockPath: paths.lock,
    ask: (request, timeoutMs) => sharedControlRequest(paths.socket, request, timeoutMs),
    watchService: opts.takeOver ? asService : "no",
    log,
  });
  if (place.kind === "answered") {
    log(`server: pid ${String(place.pid)} serves already; exiting`);
    return 0;
  }
  if (place.kind === "late") {
    log("server: another process has the place and answers nobody; exiting");
    return SHARED_NO_PLACE_EXIT;
  }
  if (place.kind === "unavailable") {
    log(`server: no lock can be taken: ${place.cause}; not serving`);
    return SHARED_NOT_SERVED_EXIT;
  }
  const held = place.lock;
  // It serves every session from here on, and is none of them. A start that
  // cannot serve after all leaves its caller as it was: the watch service
  // then runs by itself.
  const restoreSession = dropSession();
  try {
    // Holding the lock, no other shared server for this key listens, so a
    // socket file left here is a dead one's or one that handed over.
    try {
      unlinkSync(paths.socket);
    } catch {
      // none
    }
    const { installMcpFaultGuard } = await import("./mcp-fault-guard.ts");
    const faults = installMcpFaultGuard();
    try {
      const { loadMcpAssembly, resolveMcpLaunch } = ops;
      const { startSharedServer, SharedAddressError } = await loadSharedListener();
      const { readSurroundings } = await loadSharedProtocol();
      const { installMcpSignalDrain } = await import("./mcp-drain.ts");
      const { isOriginChannel, ORIGIN_CHANNEL, originChannelStamp, setOriginChannel } =
        await import("../core/origin-channel.ts");
      const { pulseWatchModule, WatchModuleConfigError } = await loadSharedWatchModule();
      const callersChannel = originChannelStamp();
      setOriginChannel(ORIGIN_CHANNEL.mcpTool);
      const ownEnv = { ...process.env };
      const idleExitS = resolveMcpSharedIdleExitS(configPath, (raw) =>
        log(`server: mcp_shared_idle_exit_s ${JSON.stringify(raw)} ignored`),
      );
      const watch =
        opts.watch === "off"
          ? undefined
          : pulseWatchModule({ mode: opts.watch, configPath, env: ownEnv, log });
      const surroundings = readSurroundings(opts.surroundings ?? (await askInherited()));
      if (surroundings === null) {
        log("server: what this process inherited is not known; every session gets its own server");
      }
      let handle: Awaited<ReturnType<typeof startSharedServer>>;
      try {
        handle = await startSharedServer({
          assembly: await loadMcpAssembly(),
          socketPath: paths.socket,
          configPath,
          root: SHARED_CODE_ROOT,
          version: OPEN_SECOND_BRAIN_VERSION,
          idleExitMs: idleExitS * 1000,
          log,
          ownEnv,
          surroundings,
          resolveLaunch: resolveMcpLaunch,
          held: opts.watch === "held",
          standIn,
          releaseLock: () => held.release(),
          ...(watch !== undefined ? { watch } : {}),
          onFirstToolsList: async (launch) => {
            if (launch.vault === null) return;
            const vault = launch.vault;
            await Promise.all([
              import("../core/maintenance/ensure-current.ts"),
              import("./store-migration-host.ts"),
              searchConfigOperations(configPath),
            ])
              .then(([maintenance, host, searchOperations]) =>
                maintenance.ensureVaultCurrent(vault, {
                  storeMigrationHost: host.storeMigrationHost,
                  platformDirsEnv: processDirsEnv(),
                  protectToOwner: restrictToOwner,
                  searchOperations,
                  background: true,
                  configPath,
                }),
              )
              .catch((error: unknown) => {
                // best-effort, as on a process of its own; a missing
                // operation is named the same way.
                if (error instanceof MissingOperationError) {
                  log(`server: vault refresh: ${error.message}`);
                }
              });
          },
        });
      } catch (err) {
        if (err instanceof SharedAddressError) {
          log(`server: no session can reach ${paths.socket}: ${err.message}; not serving`);
          restoreSession();
          if (isOriginChannel(callersChannel)) setOriginChannel(callersChannel);
          return SHARED_NOT_SERVED_EXIT;
        }
        if (!(err instanceof WatchModuleConfigError)) throw err;
        log(`server: the watch service cannot run here: ${err.message}`);
        try {
          unlinkSync(paths.socket);
        } catch {
          // none
        }
        const { PULSE_WATCH_CONFIG_EXIT } = await import("../core/pages/pulse/watch-unit.ts");
        return PULSE_WATCH_CONFIG_EXIT;
      }
      const signals = installMcpSignalDrain({
        close: () => handle.drain(),
        // The watch service's stop is a clean end (its unit and launchd
        // agent restart only a failure), as the service of its own's was.
        ...(opts.watch === "held" ? { exit: () => process.exit(0) } : {}),
      });
      try {
        const how = await handle.done;
        log(`server: stopped (${how})`);
        // The watch service's exit codes, as its unit reads them: a stop
        // (a signal) is a clean end, as it always was; a hand-over asks the
        // unit to start it again once its last session ended.
        if (opts.watch === "held") return how === "handed-over" ? SHARED_HANDED_OVER_EXIT : 0;
      } finally {
        signals.release();
      }
      return signals.exitCode() ?? 0;
    } finally {
      faults.release();
    }
  } finally {
    held.release();
  }
}

/** The paths the watch service's start uses: those its sessions derive for this machine config. */
export function watchServicePaths(configPath: string): SharedPaths {
  return sharedPaths({
    root: SHARED_CODE_ROOT,
    version: OPEN_SECOND_BRAIN_VERSION,
    argv: ["--config", configPath],
    cwd: process.cwd(),
    env: process.env,
  });
}

/** One stamped line of the shared process's log, on its standard error. */
function logLine(line: string): void {
  process.stderr.write(stamp(line));
}

async function serve(flags: Record<string, unknown>, ops: McpAssemblyOps): Promise<number> {
  const log = logLine;
  const socketFlag = flags["socket"] as string | undefined;
  if (socketFlag === undefined) {
    log("server: --socket is required");
    return 2;
  }
  const watchFlag = (flags["watch"] as string | undefined) ?? "auto";
  if (watchFlag !== "held" && watchFlag !== "auto" && watchFlag !== "off") {
    log(`server: --watch ${JSON.stringify(watchFlag)} is not held, auto or off`);
    return 2;
  }
  const surroundings = flags["surroundings"];
  return await runSharedProcess(
    {
      paths: pathsBeside(resolve(socketFlag)),
      configPath: resolve((flags["config"] as string | undefined) ?? defaultConfigPath()),
      watch: watchFlag,
      takeOver: watchFlag === "held",
      log,
      ...(typeof surroundings === "string" ? { surroundings } : {}),
    },
    ops,
  );
}

/** `yes` for `true`, `no` for anything else. */
function yes(value: unknown): string {
  return value === true ? "yes" : "no";
}

/** `o2b mcp shared <serve|status|drain|handover>`. */
export async function cmdMcpShared(argv: string[], ops: McpAssemblyOps): Promise<number> {
  const sub = argv[0];
  const { flags } = parseFlags(argv.slice(1), {
    socket: { type: "string" },
    config: { type: "string" },
    watch: { type: "string" },
    surroundings: { type: "string" },
    json: { type: "boolean" },
  });
  if (sub === "serve") return await serve(flags, ops);
  if (sub === "status" || sub === "drain" || sub === "handover") {
    const paths = pathsFor(flags, []);
    const answer = await control(paths.socket, { o2b_control: sub });
    if (answer === null) {
      if (flags["json"]) process.stdout.write(`${JSON.stringify({ running: false })}\n`);
      else process.stdout.write(`no shared server answers on ${paths.socket}\n`);
      return sub === "status" ? 0 : 1;
    }
    if (flags["json"] || sub === "drain" || sub === "handover") {
      process.stdout.write(`${JSON.stringify({ running: true, ...answer })}\n`);
      return 0;
    }
    const connections = (answer["connections"] as Array<Record<string, unknown>> | undefined) ?? [];
    const watch = answer["watch"] as { state?: unknown } | null | undefined;
    process.stdout.write(
      [
        `shared server pid ${String(answer["pid"])}, version ${String(answer["version"])}`,
        `socket ${String(answer["socket"] ?? paths.socket)}`,
        `config ${String(answer["config"])}`,
        `held ${yes(answer["held"])}, stand-in ${yes(answer["stand_in"])}, ` +
          `handed over ${yes(answer["handed_over"])}, ` +
          `watch module ${typeof watch?.state === "string" ? watch.state : "none"}`,
        `connections ${connections.length}, served ${String(answer["served_total"])}, refused ${String(answer["refused_total"])}`,
        ...((answer["refusals"] as Array<Record<string, unknown>> | undefined) ?? []).map(
          (r) => `  refused ${String(r["at"])} ${String(r["reason"])}: ${String(r["message"])}`,
        ),
        ...connections.map((c) =>
          `  ${String(c["id"])} scope ${String(c["scope"])} harness ${String(c["harness"] ?? "-")} cwd ${String(c["cwd"])} ${String(c["transport"] ?? "")}`.trimEnd(),
        ),
      ].join("\n") + "\n",
    );
    return 0;
  }
  process.stderr.write(
    "usage: o2b mcp shared <serve|status|drain|handover> [--socket <path>] [--config <path>]\n",
  );
  return 2;
}
