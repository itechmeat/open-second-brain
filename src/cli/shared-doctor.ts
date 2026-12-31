/**
 * `o2b doctor`'s check of the shared MCP process (`shared_mcp`): which mode
 * a session of this user and machine config takes, the shared process that
 * serves it (pid, version, sessions, whether the watch service's start
 * holds it, the watch module on or off), a value of the setting that is
 * ignored because it is no word, every older process of this
 * install that handed over and still serves sessions (a restart of those
 * sessions runs the installed version), and what no process holds any
 * more in the socket folder (a socket nothing answers on, a lock no
 * process holds). Only those leftovers fail the check; `o2b update`
 * removes them.
 *
 * Beside it stand two more lines of the same report: the network server in
 * the background, and the variable that declares a session a child.
 *
 * On the CLI side, not in `core/doctor.ts`: it opens a socket, and the core
 * doctor is bundled into the OpenClaw artifact.
 */

import {
  findHandedOverProcesses,
  forwarderBinaryOf,
  HANDED_OVER_SOCKET_NAME,
  loadSharedLock,
  networkServerKnown,
  pathsBeside,
  SHARED_SERVER_SWITCH_ENV,
  sharedPaths,
  sharedServerWanted,
  sharedSocketDir,
} from "../core/serving/index.ts";
import { accessSync, constants, existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { resolveMcpSharedServer } from "../core/config.ts";
import { type PlatformDirsEnv, stateRootDir } from "../core/paths/index.ts";
import type { CheckResult } from "../core/types.ts";
import { compareVersions } from "../core/text/index.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../core/version.ts";
import { inChildSession } from "./helpers.ts";
export interface SharedMcpOps {
  readonly control: (
    socketPath: string,
    request: object,
  ) => Promise<Record<string, unknown> | null>;
  readonly privateFolder: (dir: string) => boolean;
  readonly SHARED_CODE_ROOT: string;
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

/**
 * Why the sessions of this environment and machine config share no process,
 * `null` when the switch lets them.
 */
function switchedOff(input: SharedDoctorInput): string | null {
  if (!sharedServerWanted(input.env)) return `${SHARED_SERVER_SWITCH_ENV} is not on`;
  if (sharedServerWanted(input.env, resolveMcpSharedServer(input.configPath))) return null;
  return "mcp_shared_server is off in the machine config, or the config cannot be read";
}

/** The value of the setting that is no word and so turns nothing off, in words; `null` when none is. */
function ignoredSetting(configPath: string): string | null {
  let ignored: string | null = null;
  resolveMcpSharedServer(configPath, (raw) => {
    ignored =
      `mcp_shared_server ${JSON.stringify(raw)} in the machine config is ignored: ` +
      "it takes on or off";
  });
  return ignored;
}

/** The mode a session takes, in words. */
function modeWords(input: SharedDoctorInput, root: string): { shared: boolean; words: string } {
  const off = switchedOff(input);
  if (off !== null) return { shared: false, words: `a process per session (${off})` };
  const binary = forwarderBinaryOf(root);
  if (binary === null) {
    return { shared: false, words: `a process per session (no forwarder for ${process.platform})` };
  }
  if (!executable(binary)) {
    return {
      shared: false,
      words: `a process per session (the switch is on, but ${binary} is not there or not executable)`,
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
  const ignored = ignoredSetting(input.configPath);
  if (ignored !== null) parts.push(ignored);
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
    const refusals = Array.isArray(status["refusals"]) ? status["refusals"] : [];
    const last = refusals.at(-1) as { at?: unknown; message?: unknown } | undefined;
    if (last !== undefined) {
      parts.push(
        `${String(status["refused_total"])} connection(s) refused ` +
          `(a refused session runs as a process of its own; the last at ${String(last.at)}: ${String(last.message)})`,
      );
    }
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
  let noLocks: string | null = null;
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
      if (lock.kind === "held") continue;
      if (lock.kind === "unavailable") {
        noLocks ??= lock.cause;
        continue;
      }
      if (lock.kind === "taken") lock.release();
      // oxlint-disable-next-line no-await-in-loop
      const answer = await control(`${stem}.sock`, { o2b_control: "status" });
      // One that answers here is alive whatever its lock says.
      if (answer === null) stale.push(name);
    }
  }
  if (noLocks !== null) {
    parts.push(`whether a process holds a lock cannot be told here: ${noLocks}`);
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
 * machine that has its files or whose service manager knows it. Without
 * either there is nothing to check, and nothing about that server is loaded.
 */
export async function networkMcpResults(dirs: PlatformDirsEnv): Promise<CheckResult[]> {
  if (!networkServerKnown(stateRootDir(dirs), dirs)) return [];
  const { checkNetworkMcp } = await import("./mcp-http.ts");
  return [checkNetworkMcp()];
}

/**
 * The `session_role` line: how whoever starts an agent session declares that
 * it works for another one, and what this shell declares. Never a fault.
 */
export async function checkSessionRole(
  env: Readonly<Record<string, string | undefined>>,
): Promise<CheckResult> {
  const value = env["OPEN_SECOND_BRAIN_SESSION_ROLE"];
  const here = inChildSession(env)
    ? "this shell declares a child session"
    : value === undefined || value === ""
      ? "this shell declares none"
      : `this shell sets it to ${JSON.stringify(value)}, which declares nothing`;
  return {
    name: "session_role",
    ok: true,
    message:
      "OPEN_SECOND_BRAIN_SESSION_ROLE=child, set for an agent session that works for another one, " +
      "gives it the rules without the owner's board, the reminders and the tools that write, and has it " +
      `report to the session that started it, whose agent tells the owner; ${here}`,
  };
}
