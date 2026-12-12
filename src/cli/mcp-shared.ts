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
import { pathsBeside, sharedPaths, type SharedPaths } from "../mcp/shared/protocol.ts";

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
function control(socketPath: string, request: object): Promise<Record<string, unknown> | null> {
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

async function serve(flags: Record<string, unknown>): Promise<number> {
  const socketFlag = flags["socket"] as string | undefined;
  if (socketFlag === undefined) {
    process.stderr.write(stamp("server: --socket is required"));
    return 2;
  }
  const paths = pathsBeside(resolve(socketFlag));
  if (!privateFolder(paths.dir)) {
    process.stderr.write(
      stamp(`server: ${paths.dir} is not a folder only this user can enter; not serving`),
    );
    return 2;
  }
  const configPath = resolve((flags["config"] as string | undefined) ?? defaultConfigPath());
  const { takeSharedLock } = await import("../mcp/shared/lock.ts");
  const lock = await takeSharedLock(paths.lock);
  if (lock === "held") {
    process.stderr.write(stamp("server: another shared server holds the lock; exiting"));
    return 0;
  }
  if (lock === "unavailable") {
    process.stderr.write(stamp("server: no flock on this platform; not serving"));
    return 2;
  }
  try {
    // Holding the lock, no other shared server for this key is alive, so a
    // socket file left here is a dead one's.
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
      setOriginChannel(ORIGIN_CHANNEL.mcpTool);
      const ownEnv = { ...process.env };
      const idleExitS = resolveMcpSharedIdleExitS(configPath, (raw) =>
        process.stderr.write(
          stamp(`server: mcp_shared_idle_exit_s ${JSON.stringify(raw)} ignored`),
        ),
      );
      const handle = await startSharedServer({
        socketPath: paths.socket,
        configPath,
        root: SHARED_CODE_ROOT,
        version: SERVER_VERSION,
        idleExitMs: idleExitS * 1000,
        log: (line) => process.stderr.write(stamp(line)),
        ownEnv,
        resolveLaunch: resolveMcpLaunch,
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
      const signals = installMcpSignalDrain({
        close: () => handle.drain(),
      });
      try {
        const how = await handle.done;
        process.stderr.write(stamp(`server: stopped (${how})`));
      } finally {
        signals.release();
      }
      return signals.exitCode() ?? 0;
    } finally {
      faults.release();
    }
  } finally {
    lock.release();
  }
}

/** `o2b mcp shared <serve|status|drain>`. */
export async function cmdMcpShared(argv: string[]): Promise<number> {
  const sub = argv[0];
  const { flags } = parseFlags(argv.slice(1), {
    socket: { type: "string" },
    config: { type: "string" },
    json: { type: "boolean" },
  });
  if (sub === "serve") return await serve(flags);
  if (sub === "status" || sub === "drain") {
    const paths = pathsFor(flags, []);
    const answer = await control(paths.socket, { o2b_control: sub });
    if (answer === null) {
      if (flags["json"]) process.stdout.write(`${JSON.stringify({ running: false })}\n`);
      else process.stdout.write(`no shared server answers on ${paths.socket}\n`);
      return sub === "status" ? 0 : 1;
    }
    if (flags["json"] || sub === "drain") {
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
    "usage: o2b mcp shared <serve|status|drain> [--socket <path>] [--config <path>]\n",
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
