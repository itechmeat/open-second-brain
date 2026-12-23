/**
 * One program run under a time limit, ended with everything it started.
 *
 * Stopping the program alone is not enough: a server it started keeps the
 * inherited output streams open, and a reader of those streams waits for
 * that server and not for the program. So the program leads a process
 * group of its own. At the limit the whole group is killed, and when the
 * program ends by itself the rest of its group is killed too. On Windows,
 * which has no such group, the tree is ended with `taskkill /T /F` at the
 * limit, while its root still runs.
 */

import { spawn, spawnSync } from "node:child_process";

/** How long the streams may stay open after the program and its group ended. */
const STREAM_GRACE_MS = 5_000;

const POSIX = process.platform !== "win32";

/** The groups that may still have a member, by the process id that leads them. */
const running = new Set<number>();

export interface BoundedRun {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
}

export interface BoundedResult {
  /** The exit code of a normal exit; `null` after a signal, the limit or a failed start. */
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  /** Whether the run was stopped at its limit. */
  readonly timedOut: boolean;
}

function endTree(pid: number): void {
  if (!POSIX) {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // Nothing is left in the group.
  }
}

/** End every run in progress, for a caller that is itself being stopped. */
export function endRunning(): void {
  for (const pid of running) endTree(pid);
}

/** Run `program` with `args`; resolves within the limit and a short grace, and never rejects. */
export function runBounded(
  program: string,
  args: ReadonlyArray<string>,
  options: BoundedRun,
): Promise<BoundedResult> {
  return new Promise((resolve) => {
    const child = spawn(program, [...args], {
      cwd: options.cwd,
      env: options.env,
      detached: POSIX,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const { pid } = child;
    const output = { stdout: "", stderr: "" };
    let timedOut = false;
    let exitCode: number | null = null;
    let grace: ReturnType<typeof setTimeout> | undefined;
    for (const name of ["stdout", "stderr"] as const)
      child[name].setEncoding("utf8").on("data", (chunk: string) => (output[name] += chunk));
    if (pid !== undefined) running.add(pid);
    const limit = setTimeout(() => {
      timedOut = true;
      if (pid !== undefined) endTree(pid);
    }, options.timeoutMs);
    const finish = (): void => {
      clearTimeout(limit);
      clearTimeout(grace);
      if (pid !== undefined) running.delete(pid);
      resolve({ exitCode: timedOut ? null : exitCode, ...output, timedOut });
    };
    child.once("error", (error) => {
      output.stderr += error.message;
      finish();
    });
    child.once("exit", (code) => {
      exitCode = code;
      clearTimeout(limit);
      if (pid !== undefined && POSIX) endTree(pid);
      // A process that left the group can still hold a stream: it is not waited for.
      grace = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        finish();
      }, STREAM_GRACE_MS);
    });
    child.once("close", finish);
  });
}
