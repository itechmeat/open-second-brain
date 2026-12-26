/**
 * Shared external-command JSON bridge (continuity-hygiene-freshness
 * suite).
 *
 * The Brain core stays deterministic: no LLM (or any other external
 * judgment) ever runs inside the harness. When a feature wants an
 * external opinion - the bench judge, the hygiene conflict resolver -
 * it goes through this one boundary: a configured shell command
 * receives the question as JSON on stdin and answers with JSON on
 * stdout. The bridge is advisory and fail-open by contract: an absent
 * command skips, and every failure mode (non-zero exit, signal kill,
 * timeout, malformed JSON) reports `error` instead of throwing, so a
 * broken bridge can never take down the deterministic path around it.
 */

import type { MachineCommand } from "../paths/index.ts";
import { callerSpawnCwd } from "../runtime/connection-context.ts";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { win32 } from "node:path";

export interface JsonCommandBridgeOptions {
  /** Kill the command after this many milliseconds (default 60s). */
  readonly timeoutMs?: number;
  /** Noun used in error details, e.g. "judge command" (default "command"). */
  readonly label?: string;
}

export type JsonCommandBridgeResult =
  | { readonly status: "skipped" }
  | { readonly status: "ran"; readonly output: unknown }
  | { readonly status: "error"; readonly detail: string };

const DEFAULT_TIMEOUT_MS = 60_000;

/**
 * The shell an operator-configured command line runs under: `sh -c` on
 * POSIX, `cmd.exe /d /s /c` on native Windows (the same invocation Node
 * uses for `shell: true`; `/d` skips AutoRun, whose output would corrupt
 * the JSON on stdout). Exported because the maintenance lane's custom
 * tasks run an operator-configured command line too, and one invocation
 * form for both keeps the Windows quoting in one place. It takes a command
 * this machine names (`MachineCommand`) and no other text, and so does all
 * that ends here.
 */
export function shellArgv(cmd: MachineCommand): [string, string[]] {
  if (process.platform === "win32") {
    return [windowsVariable("ComSpec", "cmd.exe"), ["/d", "/s", "/c", `"${cmd}"`]];
  }
  return ["sh", ["-c", cmd]];
}

/** What the variable `name` of Windows says, or `fallback`. */
function windowsVariable(name: "ComSpec" | "SystemRoot", fallback: string): string {
  return process.env[name] || fallback;
}

/** The most a bridge command may write to one stream, as `spawnSync` limits it by default. */
const MAX_OUTPUT_BYTES = 1024 * 1024;

/** How the shell of a bridge command ended, and what it wrote. */
interface BridgeRun {
  /** The exit code; null when it was stopped, ended by a signal or never started. */
  readonly status: number | null;
  readonly stdout: string;
}

/** The result a finished bridge command stands for. */
function bridgeResult(run: BridgeRun, label: string): JsonCommandBridgeResult {
  if (run.status !== 0) {
    return Object.freeze({
      status: "error",
      detail: `${label} exited ${run.status ?? "by signal"}`,
    });
  }
  return Object.freeze({ status: "ran", output: JSON.parse(run.stdout) as unknown });
}

/** The result of a bridge call that threw: a payload or an answer that is no JSON. */
function bridgeFailure(error: unknown, label: string): JsonCommandBridgeResult {
  return Object.freeze({
    status: "error",
    detail: error instanceof Error ? error.message : `${label} failed`,
  });
}

/**
 * Run `cmd` through the platform shell with `input` serialized as JSON on
 * stdin and parse its stdout as JSON. Never throws. The process does
 * nothing else until the command ends: a server that answers others
 * meanwhile takes {@link runJsonCommandBridgeAwaited}.
 */
export function runJsonCommandBridge(
  cmd: MachineCommand | undefined,
  input: unknown,
  opts: JsonCommandBridgeOptions = {},
): JsonCommandBridgeResult {
  if (cmd === undefined || cmd.trim() === "") return Object.freeze({ status: "skipped" });
  const label = opts.label ?? "command";
  try {
    const [shell, argv] = shellArgv(cmd);
    const proc = spawnSync(shell, argv, {
      // The session's folder in the shared MCP process; inherited elsewhere.
      ...callerSpawnCwd(),
      input: JSON.stringify(input),
      windowsVerbatimArguments: process.platform === "win32",
      encoding: "utf8",
      timeout: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    return bridgeResult(proc, label);
  } catch (error) {
    return bridgeFailure(error, label);
  }
}

/**
 * {@link runJsonCommandBridge} without blocking the process: the same
 * command, limits and results, awaited.
 */
export async function runJsonCommandBridgeAwaited(
  cmd: MachineCommand | undefined,
  input: unknown,
  opts: JsonCommandBridgeOptions = {},
): Promise<JsonCommandBridgeResult> {
  if (cmd === undefined || cmd.trim() === "") return Object.freeze({ status: "skipped" });
  const label = opts.label ?? "command";
  try {
    const [shell, argv] = shellArgv(cmd);
    const run = await awaitCommand({
      command: shell,
      args: argv,
      ...callerSpawnCwd(),
      input: JSON.stringify(input),
      verbatimArguments: true,
      timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxOutputBytes: MAX_OUTPUT_BYTES,
    }).catch((): BridgeRun => ({ status: null, stdout: "" })); // no start: no exit code either
    return bridgeResult(run, label);
  } catch (error) {
    return bridgeFailure(error, label);
  }
}

/**
 * The steps of a reading that asks another program, answered without
 * blocking the process. Such a reading is written once as a generator that
 * stops at every question; its synchronous caller answers in place, and the
 * shared MCP server, which serves every session on one thread, answers here.
 */
export async function awaitSteps<Question, Answer, Result>(
  steps: Generator<Question, Result, Answer>,
  answer: (question: Question) => Promise<Answer>,
): Promise<Result> {
  let step = steps.next();
  // oxlint-disable-next-line no-await-in-loop -- each step goes on from the answer before it
  while (step.done !== true) step = steps.next(await answer(step.value));
  return step.value;
}

/** What {@link awaitCommand} takes. */
export interface AwaitedCommand {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  /** The working folder; the process's own when absent. */
  readonly cwd?: string;
  /** The environment; the process's own when absent. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Text for standard input, which is empty when absent. */
  readonly input?: string;
  /** Pass the arguments to Windows as they are, for a command line of `cmd.exe`. */
  readonly verbatimArguments?: boolean;
  /** Stop the command after this many milliseconds. */
  readonly timeoutMs: number;
  /** Stop the command once one stream wrote more than this. */
  readonly maxOutputBytes: number;
}

/** How an awaited command ended. */
export interface AwaitedCommandRun {
  /** The exit code; null when it was stopped at a limit or ended by a signal. */
  readonly status: number | null;
  /** Whether the time limit ended it. */
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

/** How long after its stop a command is waited for before the call ends without it. */
const STOP_GRACE_MS = 1_000;

/**
 * Stop a command that {@link awaitCommand} started with what it started in
 * turn: on POSIX its process group, which it leads; on Windows its process
 * tree, which is found only while the command itself runs, so the command
 * is ended last. A process that left the group is not reached.
 */
function stopStarted(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform !== "win32") {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // The group is gone already.
    }
    return;
  }
  // The pid of a command that ended may be another program's by now.
  if (child.exitCode !== null || child.signalCode !== null) return;
  const last = (): void => void child.kill("SIGKILL");
  try {
    // By its path, as every tool of the system is started.
    const tool = win32.join(
      windowsVariable("SystemRoot", "C:\\Windows"),
      "System32",
      "taskkill.exe",
    );
    const stop = spawn(tool, ["/T", "/F", "/PID", String(child.pid)], {
      stdio: "ignore",
      windowsHide: true,
    });
    stop.once("error", last);
    stop.once("exit", last);
  } catch {
    last();
  }
}

/**
 * Run a program and await its end; the process goes on answering others
 * meanwhile. At the time limit, or past the output limit, the program is
 * killed with its process group and its pipes are closed, so a process it
 * left behind that still holds one keeps nobody waiting. A program that
 * exited before the limit while such a process holds its output is waited
 * for until the limit, as a synchronous call waits, and keeps its exit
 * code. Rejects when the program cannot be started.
 */
export function awaitCommand(request: AwaitedCommand): Promise<AwaitedCommandRun> {
  const windows = process.platform === "win32";
  return new Promise((resolve, reject) => {
    const child = spawn(request.command, [...request.args], {
      ...(request.cwd === undefined ? {} : { cwd: request.cwd }),
      ...(request.env === undefined ? {} : { env: request.env as NodeJS.ProcessEnv }),
      // A process group of its own, so that the stop reaches what it started.
      detached: !windows,
      windowsHide: true,
      windowsVerbatimArguments: windows && request.verbatimArguments === true,
      stdio: [request.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    const written = { stdout: [] as Buffer[], stderr: [] as Buffer[] };
    let exit: { readonly status: number | null } | null = null;
    let stopped = false;
    let timedOut = false;
    let grace: ReturnType<typeof setTimeout> | null = null;

    const settle = (): void => {
      clearTimeout(limit);
      if (grace !== null) clearTimeout(grace);
      resolve({
        status: stopped ? null : (exit?.status ?? null),
        timedOut,
        stdout: Buffer.concat(written.stdout).toString("utf8"),
        stderr: Buffer.concat(written.stderr).toString("utf8"),
      });
    };
    const stop = (): void => {
      if (stopped) return;
      const running = exit === null;
      stopped = running;
      stopStarted(child);
      child.stdin?.destroy();
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (running) grace = setTimeout(settle, STOP_GRACE_MS);
      else settle();
    };
    const limit = setTimeout(() => {
      if (stopped) return;
      timedOut = exit === null;
      stop();
    }, request.timeoutMs);

    for (const name of ["stdout", "stderr"] as const) {
      let bytes = 0;
      child[name]?.on("data", (chunk: Buffer) => {
        if (stopped) return;
        written[name].push(chunk);
        bytes += chunk.length;
        if (bytes <= request.maxOutputBytes) return;
        // Too much is a failure even when the program itself is done.
        exit = null;
        stop();
      });
    }
    child.once("exit", (status) => {
      if (stopped) settle();
      else exit = { status };
    });
    child.once("close", settle);
    child.once("error", (error) => {
      clearTimeout(limit);
      if (grace !== null) clearTimeout(grace);
      reject(error);
    });
    // A program that does not read its input closes the pipe; that is no failure.
    child.stdin?.on("error", () => {});
    child.stdin?.end(request.input);
  });
}
