/**
 * Shared MCP processes that handed over (`o2b update`, `./server.ts`
 * `handOver`) and still serve the sessions they had, and the one line a
 * session start gives such a session.
 *
 * After an update the sessions a process of the older version serves keep
 * running that version until they end: the hand-over never cuts a session.
 * The process answers control requests on a socket of its own name
 * (`handedOverSocketPath`), and its status names each connection's session
 * stamp, so the session start of one of those sessions (a resume, a clear,
 * a compaction in the same host process) is told once that a restart runs
 * the installed version, and `o2b doctor` names the process with the same
 * advice. The process remembers who was told (`told`); it is gone with its
 * last session, and so is the advice.
 *
 * Never throws; what cannot be read says nothing. A folder that does not
 * exist costs one `stat`.
 */

import {
  HANDED_OVER_SOCKET_NAME,
  privateFolder,
  sharedSocketDir,
} from "../../core/serving/index.ts";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { sessionStamp } from "../../core/agent-context/session-identity.ts";
import { compareVersions } from "../../core/install/semver.ts";
import { controlRequest } from "./control.ts";
import type { SharedStatus } from "./server.ts";

/** How long a session start waits for one handed-over process to answer. */
export const HANDED_OVER_ANSWER_MS = 500;

/** One handed-over process: the socket it answers on and its status. */
export interface HandedOverProcess {
  readonly socket: string;
  /** The key's stem (`s-<16 hex>`) it served before it handed over. */
  readonly stem: string;
  readonly status: SharedStatus;
}

/** The handed-over processes that answer in `dir`, in name order. */
export async function handedOverProcesses(
  dir: string,
  timeoutMs = HANDED_OVER_ANSWER_MS,
): Promise<HandedOverProcess[]> {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const found: HandedOverProcess[] = [];
  for (const name of names.toSorted()) {
    const match = HANDED_OVER_SOCKET_NAME.exec(name);
    if (match === null) continue;
    const socket = join(dir, name);
    // oxlint-disable-next-line no-await-in-loop -- one process at a time
    const answer = await controlRequest(socket, { o2b_control: "status" }, timeoutMs);
    if (answer === null || answer["o2b_status"] !== 1 || answer["handed_over"] !== true) continue;
    if (!Array.isArray(answer["connections"]) || typeof answer["version"] !== "string") continue;
    found.push({ socket, stem: match[1]!, status: answer as unknown as SharedStatus });
  }
  return found;
}

/** The line a session start gives a session an older handed-over process still serves. */
export function sharedOutdatedSessionText(installed: string, running: string): string {
  return (
    `Open Second Brain ${installed} is installed, and this session's MCP server still runs ` +
    `${running} in a shared process that handed over after the update: ` +
    `restart the session to run ${installed}.`
  );
}

/** What {@link sharedOutdatedSessionNotice} takes. */
export interface SharedOutdatedSessionInput {
  /** The session's environment (the hook's: the host's, as its MCP server got it). */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The host's own session id (a hook's payload `session_id`), or `null`. */
  readonly hostSessionId: string | null;
  /** The code root of the install the session start runs. */
  readonly root: string;
  /** The version that install runs. */
  readonly installed: string;
  readonly timeoutMs?: number;
}

/**
 * The line for a session that a handed-over process of this install and an
 * older version still serves and that was not told yet, then marks it told
 * there; `null` otherwise. The session is found by its stamp, the rule a
 * writer and a hook share (`sessionStamp`): a session that names no id is
 * never matched, so nothing is said to it. Never throws.
 */
export async function sharedOutdatedSessionNotice(
  input: SharedOutdatedSessionInput,
): Promise<string | null> {
  try {
    const session = sessionStamp({ env: input.env, hostSessionId: input.hostSessionId });
    if (session === null) return null;
    const dir = sharedSocketDir(input.env);
    if (!existsSync(dir) || !privateFolder(dir)) return null;
    const timeoutMs = input.timeoutMs ?? HANDED_OVER_ANSWER_MS;
    for (const found of await handedOverProcesses(dir, timeoutMs)) {
      const { status } = found;
      if (status.root !== input.root) continue;
      const order = compareVersions(status.version, input.installed);
      if (order === null || order >= 0) continue;
      const mine = status.connections.some((c) => c.session === session && c.told !== true);
      if (!mine) continue;
      // oxlint-disable-next-line no-await-in-loop -- the first match ends the loop
      await controlRequest(found.socket, { o2b_control: "told", session }, timeoutMs);
      return sharedOutdatedSessionText(input.installed, status.version);
    }
    return null;
  } catch {
    return null;
  }
}
