/**
 * `o2b doctor`'s check of the shared MCP process (`shared_mcp`): which mode
 * a session of this user and machine config takes, the shared process that
 * serves it (pid, version, sessions, whether the watch service's start
 * holds it, the watch module on or off), every older process of this
 * install that handed over and still serves sessions (a restart of those
 * sessions runs the installed version), and what no process holds any
 * more in the socket folder (a socket nothing answers on, a lock no
 * process holds). Only those leftovers fail the check; `o2b update`
 * removes them.
 *
 * On the CLI side, not in `core/doctor.ts`: it opens a socket, and the core
 * doctor is bundled into the OpenClaw artifact.
 */

import {
  findHandedOverProcesses,
  HANDED_OVER_SOCKET_NAME,
  loadSharedLock,
  NETWORK_SERVER_RECORD,
  pathsBeside,
  SHARED_SERVER_SWITCH_ENV,
  sharedPaths,
  sharedSocketDir,
} from "../core/serving/index.ts";
import { accessSync, constants, existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { type PlatformDirsEnv, stateRootDir } from "../core/paths/index.ts";
import type { CheckResult } from "../core/types.ts";
import { compareVersions } from "../core/text/index.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../core/version.ts";
export interface SharedMcpOps {
  readonly control: (
    socketPath: string,
    request: object,
  ) => Promise<Record<string, unknown> | null>;
  readonly privateFolder: (dir: string) => boolean;
  readonly SHARED_CODE_ROOT: string;
}

/** The forwarder binary of this platform in `root`, or `null` for a platform with none. */
export function forwarderBinaryOf(
  root: string,
  platform = process.platform,
  arch = process.arch,
): string | null {
  const os = platform === "linux" ? "linux" : platform === "darwin" ? "darwin" : null;
  const cpu = arch === "x64" ? "x64" : arch === "arm64" ? "arm64" : null;
  if (os === null || cpu === null) return null;
  return join(root, "native", "forward", "bin", `${os}-${cpu}`, "o2b-forward");
}

function executable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** What {@link checkSharedMcp} takes. */
export interface SharedDoctorInput {
  readonly configPath: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Test seam: the code root. */
  readonly root?: string;
}

/** The mode a session takes, in words. */
function modeWords(input: SharedDoctorInput, root: string): { shared: boolean; words: string } {
  const on = input.env[SHARED_SERVER_SWITCH_ENV] === "on";
  if (!on)
    return {
      shared: false,
      words: `a process per session (${SHARED_SERVER_SWITCH_ENV} is not on)`,
    };
  const binary = forwarderBinaryOf(root);
  if (binary === null) {
    return { shared: false, words: `a process per session (no forwarder for ${process.platform})` };
  }
  if (!executable(binary)) {
    return {
      shared: false,
      words: `a process per session (the switch is on, but ${binary} is not there)`,
    };
  }
  return { shared: true, words: "shared (one MCP process, sessions join through the forwarder)" };
}

/** The `shared_mcp` check. */
export async function checkSharedMcp(
  input: SharedDoctorInput,
  ops: SharedMcpOps,
): Promise<CheckResult> {
  const { control, privateFolder, SHARED_CODE_ROOT } = ops;
  const root = input.root ?? SHARED_CODE_ROOT;
  const mode = modeWords(input, root);
  const parts = [`mode: ${mode.words}`];
  const paths = sharedPaths({
    root,
    version: OPEN_SECOND_BRAIN_VERSION,
    argv: ["--config", input.configPath],
    cwd: "/",
    env: input.env,
  });
  const status = existsSync(paths.socket)
    ? await control(paths.socket, { o2b_control: "status" })
    : null;
  if (status !== null) {
    const connections = Array.isArray(status["connections"]) ? status["connections"].length : 0;
    const watch = status["watch"] as { state?: string } | null | undefined;
    parts.push(
      `shared process pid ${String(status["pid"])}, version ${String(status["version"])}, ` +
        `${connections} session(s), ${status["held"] === true ? "held by the watch service" : "started by a session"}, ` +
        `watch module ${watch?.state === "on" ? "on" : "off"}`,
    );
  } else if (mode.shared) {
    parts.push("no shared process runs now (the next session starts one)");
  }
  const dir = sharedSocketDir(input.env);
  const folder = existsSync(dir) && privateFolder(dir);
  // Processes that handed over and still serve the sessions they had: the
  // stems they served are not left behind while they run.
  const serving = new Set<string>();
  for (const found of folder ? await findHandedOverProcesses(dir) : []) {
    serving.add(found.stem);
    const aside = found.status;
    if (aside.root !== root || resolve(aside.config) !== resolve(input.configPath)) continue;
    const order = compareVersions(aside.version, OPEN_SECOND_BRAIN_VERSION);
    parts.push(
      `pid ${String(aside.pid)} (${aside.version}) handed over and still serves ` +
        `${aside.connections.length} session(s)` +
        (order !== null && order < 0
          ? `: a restart of those sessions runs ${OPEN_SECOND_BRAIN_VERSION}`
          : " until they end"),
    );
  }
  // Leftovers: a socket nothing answers on and no process holds the lock
  // of. A lock, start lock or log with no socket is what every exit leaves
  // (`o2b update` clears them), never a fault.
  const stale: string[] = [];
  if (folder) {
    const { takeExistingSharedLock } = await loadSharedLock();
    for (const name of readdirSync(dir).toSorted()) {
      const aside = HANDED_OVER_SOCKET_NAME.exec(name);
      if (aside !== null) {
        // A handed-over socket that answered is listed above; one that
        // does not is left behind.
        if (!serving.has(aside[1]!)) stale.push(name);
        continue;
      }
      const match = /^(s-[0-9a-f]{16})\.sock$/.exec(name);
      if (match === null || serving.has(match[1]!)) continue;
      const stem = join(dir, match[1]!);
      // oxlint-disable-next-line no-await-in-loop -- one file at a time
      const lock = await takeExistingSharedLock(pathsBeside(`${stem}.sock`).lock);
      if (lock === "held" || lock === "unavailable") continue;
      if (lock !== "absent") lock.release();
      // oxlint-disable-next-line no-await-in-loop
      const answer = await control(`${stem}.sock`, { o2b_control: "status" });
      // One that answers here is alive whatever its lock says.
      if (answer === null) stale.push(name);
    }
  }
  if (stale.length > 0) {
    parts.push(`left behind with no process: ${stale.join(", ")}`);
    return {
      name: "shared_mcp",
      ok: false,
      message: parts.join("; "),
      fix: "o2b update",
    };
  }
  return { name: "shared_mcp", ok: true, message: parts.join("; ") };
}

/**
 * The check of the network server in the background (`network_mcp`), on a
 * machine that has a record of one, or the definition of its last start
 * (`start.json` beside the record): that server may run without a record.
 * Without either there is nothing to check, and nothing about that server
 * is loaded.
 */
export async function networkMcpResults(dirs: PlatformDirsEnv): Promise<CheckResult[]> {
  const record = join(stateRootDir(dirs), ...NETWORK_SERVER_RECORD);
  if (!existsSync(record) && !existsSync(join(dirname(record), "start.json"))) return [];
  const { checkNetworkMcp } = await import("./mcp-http.ts");
  return [checkNetworkMcp()];
}
