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

import { accessSync, constants, existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import type { CheckResult } from "../core/types.ts";
import { compareVersions } from "../core/install/semver.ts";
import { SERVER_VERSION } from "../mcp/protocol.ts";
import { handedOverProcesses } from "../mcp/shared/handed-over.ts";
import {
  HANDED_OVER_SOCKET_NAME,
  pathsBeside,
  SHARED_SERVER_SWITCH_ENV,
  sharedPaths,
  sharedSocketDir,
} from "../mcp/shared/protocol.ts";
import { control, privateFolder, SHARED_CODE_ROOT } from "./mcp-shared.ts";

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
export async function checkSharedMcp(input: SharedDoctorInput): Promise<CheckResult> {
  const root = input.root ?? SHARED_CODE_ROOT;
  const mode = modeWords(input, root);
  const parts = [`mode: ${mode.words}`];
  const paths = sharedPaths({
    root,
    version: SERVER_VERSION,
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
  for (const found of folder ? await handedOverProcesses(dir) : []) {
    serving.add(found.stem);
    const { status } = found;
    if (status.root !== root || resolve(status.config) !== resolve(input.configPath)) continue;
    const order = compareVersions(status.version, SERVER_VERSION);
    parts.push(
      `pid ${String(status.pid)} (${status.version}) handed over and still serves ` +
        `${status.connections.length} session(s)` +
        (order !== null && order < 0
          ? `: a restart of those sessions runs ${SERVER_VERSION}`
          : " until they end"),
    );
  }
  // Leftovers: a socket nothing answers on, a lock no process holds.
  const stale: string[] = [];
  if (folder) {
    const { takeSharedLock } = await import("../mcp/shared/lock.ts");
    for (const name of readdirSync(dir).toSorted()) {
      const aside = HANDED_OVER_SOCKET_NAME.exec(name);
      if (aside !== null) {
        // A handed-over socket that answered is listed above; one that
        // does not is left behind.
        if (!serving.has(aside[1]!)) stale.push(name);
        continue;
      }
      const match = /^(s-[0-9a-f]{16})\.(sock|lock)$/.exec(name);
      if (match === null || serving.has(match[1]!)) continue;
      const stem = join(dir, match[1]!);
      const kind = match[2]!;
      // oxlint-disable-next-line no-await-in-loop -- one file at a time
      const lock = await takeSharedLock(pathsBeside(`${stem}.sock`).lock);
      const free = lock !== "held" && lock !== "unavailable";
      if (free) lock.release();
      if (!free) continue;
      if (kind === "sock") {
        // oxlint-disable-next-line no-await-in-loop
        const answer = await control(`${stem}.sock`, { o2b_control: "status" });
        // A process that handed over still answers on no socket; one that
        // answers here is alive whatever its lock says.
        if (answer === null) stale.push(name);
      } else if (!existsSync(`${stem}.sock`)) {
        stale.push(name);
      }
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
