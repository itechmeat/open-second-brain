/**
 * The host operations of the pulse dispatcher: the runner that hands the
 * operator's command one document on standard input through the platform
 * shell, the stop of a command with what it started, the stop signals of
 * this process and the looks at a running one. This file knows nothing of
 * the board; `o2b brain pulse trigger` loads it, and nothing else does.
 */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";

import type { MachineCommand } from "../paths/index.ts";
import { shellArgv } from "../reliability/command-bridge.ts";
import { holderLiveness, type HolderLiveness } from "../store/holder-liveness.ts";
import { processAlive } from "./process-alive.ts";
import { processStartIdentity } from "./process-identity.ts";
import { treeKillInvocation } from "./run-program.ts";

/** What {@link runCommand} takes. */
interface CommandRequest {
  readonly command: MachineCommand;
  readonly input: string;
  readonly timeoutMs: number;
  /** How long after a stop the run settles at the latest. */
  readonly settleMs: number;
  /** The bytes kept of each output stream; `null` drops the output. */
  readonly captureLimit: number | null;
  readonly onSpawn?: (pid: number) => void;
  readonly onEnd?: () => void;
}

/** One run of the command. */
interface CommandRun {
  readonly status: number | null;
  readonly signal: string | null;
  readonly timedOut: boolean;
  readonly error: string | null;
  readonly truncated: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly stopFailure: string | null;
}

/** How long the Windows tree stop (`taskkill`) may take before it is given up. */
const TREE_STOP_LIMIT_MS = 5_000;

/**
 * Stop a command with the processes of its process group: on POSIX the
 * group (the command leads one of its own) gets the kill signal, which no
 * command can ignore; on Windows its process tree is ended with
 * `taskkill /T /F`, given up after {@link TREE_STOP_LIMIT_MS}. A process
 * that left the group (a new session) is not stopped. Returns the log
 * line of a Windows stop that failed or timed out (the tree may run on),
 * `null` otherwise.
 */
function stopCommandTree(pid: number): string | null {
  const invocation = treeKillInvocation(pid, process.platform);
  if (invocation === null) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // The group is gone already.
    }
    return null;
  }
  let result: ReturnType<typeof spawnSync>;
  try {
    result = spawnSync(invocation.command, [...invocation.args], {
      stdio: "ignore",
      windowsHide: true,
      timeout: TREE_STOP_LIMIT_MS,
    });
  } catch (err) {
    return `the stop of the change command ${pid} failed: ${err instanceof Error ? err.message : String(err)}`;
  }
  const failure = result.error as NodeJS.ErrnoException | undefined;
  if (failure?.code === "ETIMEDOUT")
    return `the stop of the change command ${pid} was given up after ${TREE_STOP_LIMIT_MS} ms: a program it started may run on`;
  if (failure !== undefined)
    return `the stop of the change command ${pid} failed: ${failure.message}`;
  if (result.status !== 0)
    return `the stop of the change command ${pid} ended with status ${result.status}: a program it started may run on`;
  return null;
}

/** Up to `limit` bytes of one captured stream. */
class CapturedStream {
  private readonly chunks: Buffer[] = [];
  private bytes = 0;
  cut = false;

  constructor(private readonly limit: number) {}

  add(chunk: Buffer): void {
    const room = this.limit - this.bytes;
    if (room <= 0) {
      this.cut = true;
      return;
    }
    const kept = chunk.length > room ? chunk.subarray(0, room) : chunk;
    if (kept.length < chunk.length) this.cut = true;
    this.chunks.push(kept);
    this.bytes += kept.length;
  }

  text(): string {
    return Buffer.concat(this.chunks).toString("utf8");
  }
}

/** The run of a command that could not start. */
function notStarted(err: unknown): CommandRun {
  return {
    status: null,
    signal: null,
    timedOut: false,
    error: err instanceof Error ? err.message : String(err),
    truncated: false,
    stdout: "",
    stderr: "",
    stopFailure: null,
  };
}

/**
 * Run `command` once through the platform shell with `input` on standard
 * input, stopped at `timeoutMs` with the processes of its process group
 * (on POSIX it runs in a process group of its own, which gets the kill
 * signal at the limit; on Windows its tree is ended; a process that left
 * the group, in a session of its own, is not stopped). A child the command leaves running
 * when it exits before the limit is its own, unless it holds the captured
 * output: a captured run ends when its output closes, so such a child is
 * stopped at the limit. The run settles at most
 * `settleMs` after the stop, even when a process
 * the stop cannot reach (one that left the group, a tree `taskkill`
 * missed) holds an output pipe. With `captureLimit` `null` the output is dropped, else
 * up to that many bytes of each stream are kept. `onSpawn` hears
 * the command's pid once it runs, and `onEnd` that the run is over.
 */
async function runCommand(request: CommandRequest): Promise<CommandRun> {
  const { command, input, timeoutMs, settleMs, captureLimit, onSpawn, onEnd } = request;
  const capture = captureLimit !== null;
  const [shell, argv] = shellArgv(command);
  const windows = process.platform === "win32";
  return await new Promise<CommandRun>((settle) => {
    let child: ChildProcess;
    try {
      child = spawn(shell, argv, {
        // A process group of its own on POSIX, so the limit reaches its children.
        detached: process.platform !== "win32",
        windowsVerbatimArguments: windows,
        windowsHide: true,
        stdio: ["pipe", capture ? "pipe" : "ignore", capture ? "pipe" : "ignore"],
      });
    } catch (err) {
      settle(notStarted(err));
      return;
    }
    if (child.pid !== undefined) onSpawn?.(child.pid);
    const stdout = new CapturedStream(captureLimit ?? 0);
    const stderr = new CapturedStream(captureLimit ?? 0);
    let settled = false;
    let exited = false;
    let timedOut = false;
    let exitStatus: number | null = null;
    let exitSignal: NodeJS.Signals | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let stopFailure: string | null = null;
    const ran = (status: number | null, signal: NodeJS.Signals | null): CommandRun => ({
      status: timedOut ? null : status,
      signal,
      timedOut,
      error: null,
      truncated: stdout.cut || stderr.cut,
      stdout: capture ? stdout.text() : "",
      stderr: capture ? stderr.text() : "",
      stopFailure,
    });
    const timer = setTimeout(() => {
      // Still running at the limit: stop it with its children. A command
      // that exited, leaving a child that holds its output open, has that
      // child stopped here too, so the run ends by the limit.
      timedOut = !exited;
      if (child.pid !== undefined) stopFailure = stopCommandTree(child.pid);
      // "close" waits for every output pipe, and a process the stop cannot
      // reach may hold one: settle from what is known a short grace later.
      settleTimer = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish(ran(exitStatus, exitSignal));
      }, settleMs);
    }, timeoutMs);
    const finish = (run: CommandRun): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (settleTimer !== null) clearTimeout(settleTimer);
      onEnd?.();
      settle(run);
    };
    child.once("exit", (status: number | null, signal: NodeJS.Signals | null) => {
      exited = true;
      exitStatus = status;
      exitSignal = signal;
    });
    child.once("error", (err) => {
      // A command that could not start has no pid; one that did ends with "close".
      if (child.pid === undefined) finish(notStarted(err));
    });
    child.stdout?.on("data", (chunk: Buffer) => stdout.add(chunk));
    child.stderr?.on("data", (chunk: Buffer) => stderr.add(chunk));
    // A command that does not read its input closes the pipe; that is no failure.
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(input);
    child.once("close", (status: number | null, signal: NodeJS.Signals | null) => {
      finish(ran(status, signal));
    });
  });
}

/**
 * Hear the first SIGTERM and the first SIGINT of this process. Returns
 * what stops listening.
 */
function onStop(handler: (signal: "SIGTERM" | "SIGINT") => void): () => void {
  const onTerm = (): void => handler("SIGTERM");
  const onInt = (): void => handler("SIGINT");
  process.once("SIGTERM", onTerm);
  process.once("SIGINT", onInt);
  return () => {
    process.removeListener("SIGTERM", onTerm);
    process.removeListener("SIGINT", onInt);
  };
}

/** Whether the process recorded with `started` runs, by the liveness rule of storage. */
function liveness(pid: number, started: string | null): HolderLiveness {
  return holderLiveness(pid, started, { alive: processAlive, identity: processStartIdentity });
}

/** The operations the pulse dispatcher and `trigger test` take from their command. */
export function pulseDispatcherHost() {
  return {
    pid: process.pid,
    alive: processAlive,
    startIdentity: (pid: number): string | null => processStartIdentity(pid),
    liveness,
    onStop,
    runCommand,
    stopCommandTree,
  };
}
