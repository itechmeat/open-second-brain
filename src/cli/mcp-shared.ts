/**
 * `o2b mcp shared serve|status|drain`: the shared MCP process and its two
 * control requests (`docs/mcp.md` "Shared server").
 *
 * `serve` is what the forwarder starts, detached, when no shared process
 * answers on its socket; an operator rarely runs it by hand. `status` and
 * `drain` find the socket the same way the forwarder does (code root,
 * version, `--config` and the environment) unless `--socket` names one.
 */

import { connect } from "node:net";
import { lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { defaultConfigPath, resolveMcpSharedIdleExitS } from "../core/config.ts";
import { SERVER_VERSION } from "../mcp/protocol.ts";
import { parseFlags } from "./argparse.ts";
import {
  pathsBeside,
  SHARED_GC_TIMER_ENV,
  sharedPaths,
  type SharedPaths,
} from "../mcp/shared/protocol.ts";

/** The code root this CLI runs from (`<root>/src/cli/mcp-shared.ts`). */
export const SHARED_CODE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Whether `dir` is a folder only this user can enter: a real folder (not a
 * link), owned by this user, with no permission for group or others.
 */
export function privateFolder(dir: string): boolean {
  try {
    const stat = lstatSync(dir);
    const uid = typeof process.getuid === "function" ? process.getuid() : -1;
    return stat.isDirectory() && stat.uid === uid && (stat.mode & 0o077) === 0;
  } catch {
    return false;
  }
}

function pathsFor(flags: Record<string, unknown>, argv: string[]): SharedPaths {
  const socket = flags["socket"] as string | undefined;
  if (socket !== undefined) return pathsBeside(resolve(socket));
  const config = flags["config"] as string | undefined;
  return sharedPaths({
    root: SHARED_CODE_ROOT,
    version: SERVER_VERSION,
    argv: config !== undefined ? ["--config", config] : argv.filter(() => false),
    cwd: process.cwd(),
    env: process.env,
  });
}

/** Send one control line and read the one-line answer. */
export function control(
  socketPath: string,
  request: object,
): Promise<Record<string, unknown> | null> {
  return new Promise((answer) => {
    const socket = connect(socketPath);
    let buffer = "";
    const timer = setTimeout(() => {
      socket.destroy();
      answer(null);
    }, 5000);
    socket.on("connect", () => socket.write(`${JSON.stringify(request)}\n`));
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
    });
    socket.on("error", () => {
      clearTimeout(timer);
      answer(null);
    });
    socket.on("close", () => {
      clearTimeout(timer);
      const line = buffer.split("\n")[0] ?? "";
      try {
        answer(JSON.parse(line) as Record<string, unknown>);
      } catch {
        answer(null);
      }
    });
  });
}

function stamp(line: string): string {
  return `${new Date().toISOString()} ${line}\n`;
}

/** The exit code of a held process (the watch service's) that handed over and served its last session. */
export const SHARED_HANDED_OVER_EXIT = 75;

/** How a shared process runs the pulse watch module (`../mcp/shared/watch-module.ts`). */
export type SharedWatchFlag = "held" | "auto" | "off";

/** What {@link runSharedProcess} takes. */
export interface RunSharedOptions {
  readonly paths: SharedPaths;
  readonly configPath: string;
  readonly watch: SharedWatchFlag;
  /**
   * When another shared process holds the lock, ask it to hand over and
   * take its place (the watch service's start); else exit 0 at once.
   */
  readonly takeOver: boolean;
  /** One line of the process log, without its time stamp. */
  readonly log: (line: string) => void;
}

/**
 * Run the shared process on `paths` until it stops: the lock, the server,
 * the watch module, the signal drain. Exit codes: 0 stopped (or another
 * process holds the lock and `takeOver` is off); 2 not served (the folder
 * or `flock`); 78 a held watch module that cannot run on this machine's
 * configuration; {@link SHARED_HANDED_OVER_EXIT} a held process that
 * handed over and served its last session (its unit starts it again).
 */
export async function runSharedProcess(opts: RunSharedOptions): Promise<number> {
  const { paths, configPath, log } = opts;
  // Read by the runtime at its start; its children run with the default.
  delete process.env[SHARED_GC_TIMER_ENV];
  if (!privateFolder(paths.dir)) {
    log(`server: ${paths.dir} is not a folder only this user can enter; not serving`);
    return 2;
  }
  const { takeSharedLock } = await import("../mcp/shared/lock.ts");
  let lock = await takeSharedLock(paths.lock);
  if (lock === "held" && opts.takeOver) {
    const answer = await control(paths.socket, { o2b_control: "handover" });
    log(
      answer === null
        ? "server: the process that holds the lock does not answer; waiting for its lock"
        : `server: pid ${String(answer["pid"])} (${String(answer["version"])}) handed over; ` +
            `it serves its ${String(answer["connections"])} session(s) until they end`,
    );
    const end = Date.now() + 5000;
    while (lock === "held" && Date.now() < end) {
      // oxlint-disable-next-line no-await-in-loop -- waiting for the old process to let go
      await Bun.sleep(50);
      // oxlint-disable-next-line no-await-in-loop
      lock = await takeSharedLock(paths.lock);
    }
  }
  if (lock === "held") {
    log("server: another shared server holds the lock; exiting");
    return 0;
  }
  if (lock === "unavailable") {
    log("server: no flock on this platform; not serving");
    return 2;
  }
  const held = lock;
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
      const { resolveMcpLaunch } = await import("./dispatch.ts");
      const { startSharedServer } = await import("../mcp/shared/server.ts");
      const { installMcpSignalDrain } = await import("./mcp-drain.ts");
      const { setOriginChannel, ORIGIN_CHANNEL } = await import("../core/origin-channel.ts");
      const { pulseWatchModule, WatchModuleConfigError } =
        await import("../mcp/shared/watch-module.ts");
      setOriginChannel(ORIGIN_CHANNEL.mcpTool);
      const ownEnv = { ...process.env };
      const idleExitS = resolveMcpSharedIdleExitS(configPath, (raw) =>
        log(`server: mcp_shared_idle_exit_s ${JSON.stringify(raw)} ignored`),
      );
      const watch =
        opts.watch === "off"
          ? undefined
          : pulseWatchModule({ mode: opts.watch, configPath, env: ownEnv, log });
      let handle: Awaited<ReturnType<typeof startSharedServer>>;
      try {
        handle = await startSharedServer({
          socketPath: paths.socket,
          configPath,
          root: SHARED_CODE_ROOT,
          version: SERVER_VERSION,
          idleExitMs: idleExitS * 1000,
          log,
          ownEnv,
          resolveLaunch: resolveMcpLaunch,
          held: opts.watch === "held",
          releaseLock: () => held.release(),
          ...(watch !== undefined ? { watch } : {}),
          onFirstToolsList: (launch) => {
            if (launch.vault === null) return;
            const vault = launch.vault;
            void import("../core/maintenance/ensure-current.ts")
              .then((maintenance) =>
                maintenance.ensureVaultCurrent(vault, { background: true, configPath }),
              )
              .catch(() => {
                // best-effort, as on a process of its own
              });
          },
        });
      } catch (err) {
        if (!(err instanceof WatchModuleConfigError)) throw err;
        log(`server: the watch service cannot run here: ${err.message}`);
        try {
          unlinkSync(paths.socket);
        } catch {
          // none
        }
        const { PULSE_WATCH_CONFIG_EXIT } = await import("../core/pulse/watch-unit.ts");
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
    version: SERVER_VERSION,
    argv: ["--config", configPath],
    cwd: process.cwd(),
    env: process.env,
  });
}

/** One stamped line of the shared process's log, on its standard error. */
function logLine(line: string): void {
  process.stderr.write(stamp(line));
}

async function serve(flags: Record<string, unknown>): Promise<number> {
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
  return await runSharedProcess({
    paths: pathsBeside(resolve(socketFlag)),
    configPath: resolve((flags["config"] as string | undefined) ?? defaultConfigPath()),
    watch: watchFlag,
    takeOver: watchFlag === "held",
    log,
  });
}

/** `o2b mcp shared <serve|status|drain|handover>`. */
export async function cmdMcpShared(argv: string[]): Promise<number> {
  const sub = argv[0];
  const { flags } = parseFlags(argv.slice(1), {
    socket: { type: "string" },
    config: { type: "string" },
    watch: { type: "string" },
    json: { type: "boolean" },
  });
  if (sub === "serve") return await serve(flags);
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
    process.stdout.write(
      [
        `shared server pid ${String(answer["pid"])}, version ${String(answer["version"])}`,
        `socket ${paths.socket}`,
        `config ${String(answer["config"])}`,
        `connections ${connections.length}, served ${String(answer["served_total"])}, refused ${String(answer["refused_total"])}`,
        ...connections.map(
          (c) =>
            `  ${String(c["id"])} scope ${String(c["scope"])} harness ${String(c["harness"] ?? "-")} cwd ${String(c["cwd"])}`,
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

/** Make the socket folder: 0700, this user's (the forwarder does the same). */
export function ensurePrivateFolder(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch {
    return false;
  }
  return privateFolder(dir);
}
