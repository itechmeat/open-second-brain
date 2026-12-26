/**
 * The shared MCP process across an update and an uninstall
 * (`docs/updating.md` "The shared MCP process").
 *
 * `o2b update` installs a new version; new sessions already go to the new
 * version's shared process, since the version is part of the socket's key.
 * This step makes the older processes of this code root and machine config
 * step aside: each is asked to hand over (`o2b_control: handover`), so it
 * stops accepting, removes its socket, releases its lock, stops its pulse
 * watch module, keeps serving the sessions it has until they end, and
 * exits. When one of them ran the watch module, the watch service is
 * started again for the new version at once (detached, as a session start
 * starts it), so the board is watched again within a second, not at the
 * next session. A process that handed over by itself, because a call hung,
 * may have kept the module: it is asked for it at its own address.
 *
 * Both steps also clear what no process holds any more in the socket
 * folder: a socket nothing answers on and the lock, start lock, log and
 * unplaced address of a key no process holds. A process that handed over and still serves its
 * sessions answers on a socket of its own (`handedOverSocketPath`): its
 * key's files stay while it runs. `o2b uninstall --apply-local` drains
 * every shared process of this code root instead, those that handed over
 * among them, and leaves the folder empty of its files.
 */

import {
  findHandedOverProcesses,
  handedOverSocketPath,
  HANDED_OVER_SOCKET_NAME,
  loadSharedLock,
  pathsBeside,
  sharedSocketDir,
  SOCKET_PATH_MAX_BYTES,
} from "../core/serving/index.ts";
import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import { compareVersions } from "../core/text/index.ts";
export interface SharedMcpOps {
  readonly control: (
    socketPath: string,
    request: object,
  ) => Promise<Record<string, unknown> | null>;
  readonly privateFolder: (dir: string) => boolean;
  readonly SHARED_CODE_ROOT: string;
}

/** One shared process the step found, and what it did. */
export interface SharedProcessOutcome {
  readonly socket: string;
  readonly pid: number | null;
  readonly version: string | null;
  readonly action:
    | "handed-over"
    | "would-hand-over"
    | "drained"
    | "would-drain"
    | "current"
    | "other-install"
    | "no-answer-removed";
  /** Sessions it keeps serving until they end (a hand-over). */
  readonly connections: number;
  /** Whether its watch module ran and was stopped. */
  readonly watch: "stopped" | "off";
}

/** The step's outcome: one line of the run and the `shared_mcp` field of `--json`. */
export interface SharedUpdateReport {
  readonly processes: readonly SharedProcessOutcome[];
  /** The pid of the watch service started for the new version, `null` when none was. */
  readonly watch_started: number | null;
  /** Files of keys no process holds that the step removed. */
  readonly removed: readonly string[];
  readonly detail: string;
}

/** What {@link sharedUpdateStep} takes. */
export interface SharedUpdateInput {
  readonly configPath: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** This update's version. */
  readonly running: string;
  readonly dryRun: boolean;
  /** `uninstall`: drain every process of this code root, whatever its version. */
  readonly uninstall?: boolean;
  /** Start the watch service again for the new version; its pid, `null` when it did not start. */
  readonly startWatch: () => Promise<number | null>;
  /** Test seam: the code root whose processes are this install's. */
  readonly root?: string;
  /** Test seam: the system whose process ids count. */
  readonly platform?: NodeJS.Platform;
}

/**
 * Hold the lock and the start lock of a key no process holds, without
 * creating either: `null` when a process holds one (a shared process that
 * runs, or a forwarder starting one) or when it cannot be told.
 */
async function holdIdleKey(lockPath: string, startPath: string): Promise<(() => void) | null> {
  const { takeExistingSharedLock } = await loadSharedLock();
  const lock = await takeExistingSharedLock(lockPath);
  if (lock.kind === "held" || lock.kind === "unavailable") return null;
  const letGo = (): void => {
    if (lock.kind === "taken") lock.release();
  };
  const start = await takeExistingSharedLock(startPath);
  if (start.kind === "held" || start.kind === "unavailable") {
    letGo();
    return null;
  }
  return () => {
    if (start.kind === "taken") start.release();
    letGo();
  };
}

/**
 * An address on its way to its name (`../core/serving/shared/address.ts`),
 * left by a process that ended before it was there.
 */
const UNPLACED_ADDRESS = /^s-[0-9a-f]{16}\.sock\.\d+\.tmp$/;

/** The longest process id a system gives: macOS stops at 99999, Linux at 4194304. */
const longestPid = (platform: NodeJS.Platform): number =>
  platform === "darwin" ? 99_999 : 4_194_304;

/**
 * Whether a process that handed over from the key of `socket` may serve
 * unseen: the name it would answer on is too long to bind, so it closed its
 * listener instead (`../core/serving/shared/server.ts`), and silence does not
 * say that it is gone.
 */
function mayServeUnseen(socket: string, platform: NodeJS.Platform): boolean {
  if (platform === "win32") return false; // a file there, never too long to move aside
  const longest = handedOverSocketPath(socket, longestPid(platform));
  return Buffer.byteLength(longest) > SOCKET_PATH_MAX_BYTES;
}

/**
 * Remove the files of a key held by {@link holdIdleKey}, its locks last: while
 * they are held, so no process takes a lock that is then removed under it. On
 * Windows a held lock file cannot be removed, and neither can one that
 * another process took meanwhile, so there the locks go first.
 */
function removeKey(
  paths: { readonly socket: string; readonly lock: string; readonly log: string },
  start: string,
  release: () => void,
  removed: string[],
): void {
  const dir = dirname(paths.socket);
  for (const name of readdirSync(dir).toSorted()) {
    if (UNPLACED_ADDRESS.test(name) && name.startsWith(`${basename(paths.socket)}.`)) {
      remove(join(dir, name), removed);
    }
  }
  remove(paths.log, removed);
  if (process.platform === "win32") release();
  remove(paths.lock, removed);
  remove(start, removed);
}

function remove(path: string, removed: string[]): void {
  try {
    unlinkSync(path);
    removed.push(path);
  } catch {
    // gone already
  }
}

/**
 * Load what {@link sharedUpdateStep} takes on demand, for an update that
 * writes before the step runs: the files on disk may be another release's by
 * then. A machine without the socket folder has no process to ask, and loads
 * nothing.
 */
export async function loadSharedUpdateStep(
  env: Readonly<Record<string, string | undefined>>,
): Promise<void> {
  const dir = sharedSocketDir(env);
  if (!existsSync(dir)) return;
  // The inspection of handed-over processes loads the control channel with it.
  await Promise.all([loadSharedLock(), findHandedOverProcesses(dir, 5000)]);
}

/** Hand over (or, uninstalling, drain) the older shared processes of this install. */
export async function sharedUpdateStep(
  input: SharedUpdateInput,
  ops: SharedMcpOps,
): Promise<SharedUpdateReport> {
  const { control, privateFolder, SHARED_CODE_ROOT } = ops;
  const root = input.root ?? SHARED_CODE_ROOT;
  const dir = sharedSocketDir(input.env);
  const processes: SharedProcessOutcome[] = [];
  const removed: string[] = [];
  if (!existsSync(dir) || !privateFolder(dir)) {
    return { processes, watch_started: null, removed, detail: "no shared MCP process" };
  }
  const names = readdirSync(dir);
  // Processes that handed over and still serve: their keys' files stay,
  // and an uninstall drains those of this install. A handed-over socket
  // nothing answers on is left by a process that is gone.
  const serving = new Set<string>();
  const answered = new Set<string>();
  // The keys of this install's processes an uninstall drained: only their
  // files are waited for and removed at its end.
  const drained = new Set<string>();
  let watchStopped = false;
  for (const found of await findHandedOverProcesses(dir, 5000)) {
    serving.add(found.stem);
    answered.add(found.socket);
    const { status } = found;
    const mine = status.root === root && resolve(status.config) === resolve(input.configPath);
    if (!mine) continue;
    const watchOn = status.watch?.state === "on";
    const base = {
      socket: found.socket,
      pid: status.pid,
      version: status.version,
      connections: status.connections.length,
      watch: watchOn ? ("stopped" as const) : ("off" as const),
    };
    if (input.uninstall !== true) {
      // It has handed over: only the watch module it kept is asked for.
      const order = compareVersions(status.version, input.running);
      if (!watchOn || order === null || order >= 0) continue;
      if (input.dryRun) {
        processes.push({ ...base, action: "would-hand-over" });
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop -- one process at a time
      const answer = await control(found.socket, { o2b_control: "handover" });
      const stopped = answer?.["watch"] === "stopped";
      watchStopped ||= stopped;
      processes.push({ ...base, action: "handed-over", watch: stopped ? "stopped" : "off" });
      continue;
    }
    if (input.dryRun) {
      processes.push({ ...base, action: "would-drain" });
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop -- one process at a time
    await control(found.socket, { o2b_control: "drain" });
    drained.add(found.stem);
    processes.push({ ...base, action: "drained" });
  }
  if (!input.dryRun) {
    for (const name of names.filter((n) => HANDED_OVER_SOCKET_NAME.test(n)).toSorted()) {
      if (!answered.has(join(dir, name))) remove(join(dir, name), removed);
    }
  }
  const stems = new Set(
    names
      .filter((n) => /^s-[0-9a-f]{16}\.(sock|lock|start|log)$/.test(n) || UNPLACED_ADDRESS.test(n))
      .map((n) => n.slice(0, n.indexOf("."))),
  );
  // Keys whose lock and log stay because a process may still serve from them.
  let unseen = 0;
  for (const stem of [...stems].toSorted()) {
    const paths = pathsBeside(join(dir, `${stem}.sock`));
    const start = join(dir, `${stem}.start`);
    const status = existsSync(paths.socket)
      ? // oxlint-disable-next-line no-await-in-loop -- one process at a time
        await control(paths.socket, { o2b_control: "status" })
      : null;
    if (status === null) {
      // Nothing answers: its files go once no process holds its lock, and
      // no process that handed over from this key still serves.
      if (input.dryRun || serving.has(stem)) continue;
      // oxlint-disable-next-line no-await-in-loop
      const release = await holdIdleKey(paths.lock, start);
      if (release === null) continue;
      try {
        if (existsSync(paths.socket)) {
          remove(paths.socket, removed);
          processes.push({
            socket: paths.socket,
            pid: null,
            version: null,
            action: "no-answer-removed",
            connections: 0,
            watch: "off",
          });
        }
        if (mayServeUnseen(paths.socket, input.platform ?? process.platform)) {
          unseen += 1;
          continue;
        }
        removeKey(paths, start, release, removed);
      } finally {
        release();
      }
      continue;
    }
    const pid = typeof status["pid"] === "number" ? status["pid"] : null;
    const version = typeof status["version"] === "string" ? status["version"] : null;
    const connections = Array.isArray(status["connections"]) ? status["connections"].length : 0;
    const watchOn =
      typeof status["watch"] === "object" &&
      status["watch"] !== null &&
      (status["watch"] as { state?: unknown }).state === "on";
    const base = { socket: paths.socket, pid, version, connections };
    const ours =
      status["root"] === root &&
      typeof status["config"] === "string" &&
      resolve(status["config"]) === resolve(input.configPath);
    if (!ours) {
      processes.push({ ...base, action: "other-install", watch: "off" });
      continue;
    }
    if (input.uninstall === true) {
      if (input.dryRun) {
        processes.push({ ...base, action: "would-drain", watch: watchOn ? "stopped" : "off" });
        continue;
      }
      // oxlint-disable-next-line no-await-in-loop
      await control(paths.socket, { o2b_control: "drain" });
      drained.add(stem);
      processes.push({ ...base, action: "drained", watch: watchOn ? "stopped" : "off" });
      continue;
    }
    const order = version === null ? -1 : compareVersions(version, input.running);
    if (order === null || order >= 0) {
      processes.push({ ...base, action: "current", watch: watchOn ? "stopped" : "off" });
      continue;
    }
    if (input.dryRun) {
      processes.push({ ...base, action: "would-hand-over", watch: watchOn ? "stopped" : "off" });
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop
    const answer = await control(paths.socket, { o2b_control: "handover" });
    const stopped = answer?.["watch"] === "stopped";
    watchStopped ||= stopped;
    processes.push({
      ...base,
      action: "handed-over",
      connections:
        typeof answer?.["connections"] === "number" ? answer["connections"] : connections,
      watch: stopped ? "stopped" : "off",
    });
  }
  if (input.uninstall === true && !input.dryRun) {
    // The drained processes remove their sockets; their locks, start locks
    // and logs go once no process holds them.
    const deadline = Date.now() + 5000;
    for (const stem of [...drained].toSorted()) {
      const paths = pathsBeside(join(dir, `${stem}.sock`));
      const start = join(dir, `${stem}.start`);
      // oxlint-disable-next-line no-await-in-loop -- waiting for each drained process to let go
      let release = await holdIdleKey(paths.lock, start);
      while (release === null && Date.now() < deadline) {
        // oxlint-disable-next-line no-await-in-loop
        await Bun.sleep(50);
        // oxlint-disable-next-line no-await-in-loop
        release = await holdIdleKey(paths.lock, start);
      }
      if (release === null) continue;
      try {
        if (existsSync(paths.socket)) remove(paths.socket, removed);
        removeKey(paths, start, release, removed);
      } finally {
        release();
      }
    }
  }
  const watchStarted = watchStopped && !input.dryRun ? await input.startWatch() : null;
  return {
    processes,
    watch_started: watchStarted,
    removed,
    detail: detailOf(processes, watchStarted, removed, unseen, input.uninstall === true),
  };
}

function detailOf(
  processes: readonly SharedProcessOutcome[],
  watchStarted: number | null,
  removed: readonly string[],
  unseen: number,
  uninstall: boolean,
): string {
  const words: string[] = [];
  for (const p of processes) {
    const who = `pid ${p.pid ?? "?"} (${p.version ?? "unknown version"})`;
    if (p.action === "handed-over") {
      words.push(
        `${who} handed over: it serves its ${p.connections} session(s) until they end, then exits` +
          (p.watch === "stopped" ? "; its watch module stopped" : ""),
      );
    } else if (p.action === "would-hand-over") words.push(`would hand over ${who}`);
    else if (p.action === "drained") words.push(`drained ${who}`);
    else if (p.action === "would-drain") words.push(`would drain ${who}`);
  }
  if (watchStarted !== null) words.push(`the watch service started again (pid ${watchStarted})`);
  if (removed.length > 0) words.push(`removed ${removed.length} file(s) no process holds`);
  if (unseen > 0) {
    words.push(
      `kept the lock and log of ${unseen} key(s): the runtime folder's path is too long to tell ` +
        "whether a process that handed over still serves",
    );
  }
  if (words.length === 0) {
    return uninstall ? "no shared MCP process of this install" : "no older shared MCP process";
  }
  return words.join("; ");
}

/** The line a run prints for the step. */
export function describeSharedUpdate(report: SharedUpdateReport): string {
  return `shared MCP process: ${report.detail}`;
}
