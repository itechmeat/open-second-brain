/**
 * The process side of the custom maintenance commands: it starts a command
 * the machine's configuration declares, ends it, and says how it ended.
 *
 * The lane keeps every judgement: which declarations are valid, which
 * variables the command may see, and what becomes of its error output. So
 * the error output is handed over as it was written and MUST be redacted by
 * the caller before it is stored or shown.
 *
 * A runner holds the commands of one resolution and runs nothing else. The
 * runners of a process share the list of process groups that may still have
 * members, and the one exit listener that ends them.
 */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { statSync } from "node:fs";
import { homedir } from "node:os";

import type { MachineCommand } from "../paths/index.ts";
import { shellArgv } from "../reliability/command-bridge.ts";
import { waitingForCommand } from "./connection-context.ts";

/*
 * The shapes of the runner. The port of `core/upkeep` states the same ones: an
 * import from there would close a cycle of modules, and the compiler compares
 * the two where a caller passes the runner to the lane.
 */

/** One command of a resolution, as the lane resolved it. */
export interface CustomCommand {
  readonly name: string;
  readonly id: string;
  readonly command: MachineCommand;
  /** Absent = the running user's home directory. */
  readonly cwd?: string;
  readonly timeoutSeconds: number;
}

/** How a command ended. */
export type CustomTaskOutcome =
  | {
      readonly status: "exited";
      readonly code: number | null;
      readonly signal: NodeJS.Signals | null;
      /** The last {@link STDERR_HOLD_BYTES} of the error output, NOT redacted. */
      readonly stderr: string;
    }
  | { readonly status: "timed-out"; readonly timeoutMs: number }
  | { readonly status: "aborted" }
  /** The home directory, the default working directory, cannot be resolved. */
  | { readonly status: "no-home" }
  | { readonly status: "not-started"; readonly error: string };

export interface CustomTaskRunOptions {
  /** The whole environment of the command; nothing is added to it. */
  readonly env: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

export interface CustomTaskRunner {
  /** A copy of this process's variables, for the caller to filter. */
  environment(): Record<string, string>;
  /** Run the command of `id`; rejects, starting nothing, for an id the resolution does not hold. */
  run(id: string, options: CustomTaskRunOptions): Promise<CustomTaskOutcome>;
}

/** How much stderr is held in memory; only the tail is ever reported. */
const STDERR_HOLD_BYTES = 64 * 1024;
/**
 * How long the stderr pipe may stay open after the shell exited. A process
 * the command left in the background can hold the pipe for as long as it
 * lives; the outcome is the shell's exit status, so the runner reads what
 * arrived in this window and stops waiting.
 */
const STDERR_DRAIN_MS = 200;
/** Between SIGTERM and SIGKILL to a timed-out or aborted process group. */
const KILL_GRACE_MS = 1000;

/**
 * POSIX process groups of custom children that may still have members.
 * The lane does not wait for what a command left in the background, but
 * it does not leave it behind either: every group still listed when this
 * process exits is killed then.
 */
const liveGroups = new Set<number>();
let exitHookInstalled = false;

function trackGroup(pgid: number): void {
  liveGroups.add(pgid);
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.on("exit", () => {
    for (const group of liveGroups) signalGroup(group, "SIGKILL");
    liveGroups.clear();
  });
}

/** Signal a whole POSIX process group. ESRCH (the group is gone) is not an error. */
function signalGroup(pgid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pgid, signal);
  } catch {
    // ESRCH: no member of the group is left.
  }
}

/** Whether any member of a POSIX process group is still running. */
function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The runner of the commands `resolution` holds. */
export function createCustomTaskRunner(resolution: {
  readonly specs: ReadonlyArray<CustomCommand>;
}): CustomTaskRunner {
  const commands = new Map(resolution.specs.map((spec) => [spec.id, spec]));
  return {
    environment: () => ({ ...process.env }) as Record<string, string>,
    run: async (id, options) => {
      const spec = commands.get(id);
      if (spec === undefined) throw new Error(`no custom task ${id} is configured`);
      return await runCommand(spec, options);
    },
  };
}

/**
 * Run one command through the shared platform shell form ({@link shellArgv})
 * with stdin closed and stdout discarded (the caller's own stdout may be the
 * JSON somebody parses).
 *
 * The outcome is the shell's exit status: processes the command left in the
 * background are not waited for, but still belong to it. On POSIX the
 * command runs in its own process group, and that group is killed when the
 * time limit elapses or when this process exits, whichever comes first, also
 * after the shell itself has exited. Past the limit, and on an aborted
 * signal, the group gets SIGTERM, then SIGKILL after a short grace
 * (`taskkill /T /F` on Windows).
 */
function runCommand(
  spec: CustomCommand,
  options: CustomTaskRunOptions,
): Promise<CustomTaskOutcome> {
  return new Promise<CustomTaskOutcome>((resolve) => {
    if (options.signal?.aborted === true) {
      resolve({ status: "aborted" });
      return;
    }
    const cwd = spec.cwd ?? homedir();
    if (spec.cwd === undefined && cwd === "") {
      resolve({ status: "no-home" });
      return;
    }
    // Named before the spawn: a missing directory otherwise surfaces as
    // `ENOENT ... posix_spawn 'sh'`, which names the shell, not the path.
    const stat = statSync(cwd, { throwIfNoEntry: false });
    if (stat === undefined || !stat.isDirectory()) {
      const fault = stat === undefined ? "does not exist" : "is not a directory";
      resolve({
        status: "not-started",
        error: `custom task ${spec.name}: cwd ${fault}: ${cwd}`,
      });
      return;
    }
    const [shell, argv] = shellArgv(spec.command);
    const posix = process.platform !== "win32";
    let child: ChildProcess;
    try {
      child = spawn(shell, argv, {
        cwd,
        env: { ...options.env },
        stdio: ["ignore", "ignore", "pipe"],
        windowsVerbatimArguments: !posix,
        // Its own process group on POSIX, so a kill reaches whatever the
        // shell started, not only the shell.
        detached: posix,
        windowsHide: true,
      });
    } catch (err) {
      resolve({
        status: "not-started",
        error: `${spec.id}: could not start: ${(err as Error).message ?? String(err)}`,
      });
      return;
    }
    const pgid = posix ? child.pid : undefined;
    if (pgid !== undefined) trackGroup(pgid);

    let stderr = Buffer.alloc(0);
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = Buffer.concat([stderr, chunk]);
      if (stderr.length > STDERR_HOLD_BYTES) stderr = stderr.subarray(-STDERR_HOLD_BYTES);
    });

    let settled = false;
    let exit: { code: number | null; signal: NodeJS.Signals | null } | undefined;
    let drainTimer: ReturnType<typeof setTimeout> | undefined;
    const timeoutMs = spec.timeoutSeconds * 1000;
    const finish = (outcome: CustomTaskOutcome): void => {
      if (settled) return;
      settled = true;
      clearTimeout(drainTimer);
      options.signal?.removeEventListener("abort", onAbort);
      // A background holder of the pipe must not keep this process alive.
      child.stderr?.destroy();
      if (pgid !== undefined && groupAlive(pgid)) {
        // The deadline outlives the outcome while the group still has
        // members: it then only kills what the command left behind.
        deadline.unref();
      } else {
        clearTimeout(deadline);
        if (pgid !== undefined) liveGroups.delete(pgid);
      }
      resolve(outcome);
    };
    const killGroup = (): void => {
      if (pgid === undefined) {
        killWindowsTree(child);
        return;
      }
      signalGroup(pgid, "SIGTERM");
      const hard = setTimeout(() => {
        signalGroup(pgid, "SIGKILL");
        liveGroups.delete(pgid);
      }, KILL_GRACE_MS);
      hard.unref();
    };
    const deadline = setTimeout(() => {
      killGroup();
      // The shell already exited and only the stderr drain is pending: its
      // status is the outcome, and the deadline only kills the leftovers.
      if (exit !== undefined) {
        settleExit();
        return;
      }
      finish({ status: "timed-out", timeoutMs });
    }, timeoutMs);
    const onAbort = (): void => {
      clearTimeout(deadline);
      killGroup();
      finish({ status: "aborted" });
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const settleExit = (): void => {
      if (exit === undefined) return;
      finish({ status: "exited", ...exit, stderr: stderr.toString("utf8") });
    };
    child.on("error", (err) => {
      killGroup();
      finish({ status: "not-started", error: `${spec.id}: could not run: ${err.message}` });
    });
    child.on("exit", (code, signal) => {
      exit = { code, signal };
      drainTimer = setTimeout(settleExit, STDERR_DRAIN_MS);
    });
    child.on("close", (code, signal) => {
      exit ??= { code, signal };
      settleExit();
    });
  });
}

/** How long `taskkill` may take over the tree of one task. */
const KILL_TREE_TIMEOUT_MS = 5_000;

/**
 * Windows: kill the shell and the tree it started. `taskkill /T` walks the
 * tree from a live parent, so once the shell has exited there is no tree
 * left to walk. Never throws.
 */
function killWindowsTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  let ended = false;
  try {
    const args = ["/pid", String(child.pid), "/T", "/F"];
    const run = waitingForCommand(KILL_TREE_TIMEOUT_MS, (timeout) =>
      spawnSync("taskkill", args, { windowsHide: true, timeout }),
    );
    // One that did not start, or was stopped at its limit, has no status and does not throw.
    ended = run.status === 0;
  } catch {
    // The shell itself is ended below.
  }
  if (ended) return;
  try {
    child.kill("SIGKILL");
  } catch {
    // Already gone.
  }
}
