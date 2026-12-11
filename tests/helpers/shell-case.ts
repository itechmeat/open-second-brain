/**
 * Run a command string from a test's case table in a real shell, and
 * never leave a process of it behind.
 *
 * A command a test hands `sh -c` is data the test does not control the
 * shape of: a matcher's case table, a step of a workflow file, a hook
 * command, a line the product rendered. Some shapes never end on their
 * own. `tee /dev/stdin <<'EOF'` opens the write end of its own standard
 * input pipe and copies what it reads back into it, so it feeds itself
 * forever; one such process, run from a probe of the pulse gate's
 * here-document cases, burned a full core for nine days after the shell
 * that started it was gone. A `timeout` on the shell alone does not help:
 * it ends the shell and leaves the shell's children running, re-parented
 * to the init process, where no test sees them.
 *
 * So every run here:
 *
 *  - is screened first. A case marked with {@link stringOnly} is refused,
 *    and so is a command of a shape that feeds itself or never ends
 *    ({@link refusalReason}): nothing starts, and the caller gets a
 *    {@link ShellCaseRefused}. Such a case is classified as a string only.
 *  - starts in a process group of its own (a new session on POSIX, which
 *    `detached: true` gives), so its pid is the id of the whole group.
 *  - has a hard timeout ({@link SHELL_CASE_TIMEOUT_MS} unless the caller
 *    gives one): at the deadline the whole group is killed.
 *  - ends its group when the shell exits: a background child the command
 *    left behind is killed then, and the result says so (`strays`).
 *  - is tracked by pid until its group is gone. The preload
 *    (`tests/setup.ts`) calls {@link endShellCaseLeftovers} after every
 *    test, which ends and names a run the test did not await, and fails
 *    that test.
 *
 * Exact tracking, never a scan of the process table: only groups this
 * module started are looked at or killed. On POSIX a group is probed with
 * `kill(-pgid, 0)` and ended with `kill(-pgid, SIGKILL)`; a group id stays
 * reserved while any member lives, so a signal to it reaches only what
 * this run started (the one gap is a group that emptied a moment before
 * and whose id was handed out again within that moment, which needs the
 * whole pid space to wrap). On Windows there are no POSIX groups: the
 * tree under the shell is ended with `taskkill /T /F` while the shell
 * lives, and only the shell itself is tracked, so a child that outlived
 * its shell is not found there. The callers that run a real shell skip on
 * Windows today.
 *
 * A probe outside the suite that runs these cases by hand should import
 * this module for the same reasons.
 */
import { spawn, spawnSync } from "node:child_process";

/** The deadline of a run when the caller gives none. */
export const SHELL_CASE_TIMEOUT_MS = 10_000;

/** How long a killed group may take to be reaped before the run fails. */
const GROUP_GONE_MS = 5_000;

/** How often a dying group is probed again. */
const LOOK_EVERY_MS = 10;

/** A command of a case table, optionally marked as never to be run. */
export interface ShellCase {
  readonly command: string;
  /** Set when the case is classified as a string only, with the reason. */
  readonly stringOnly?: string;
}

/** Mark a case of a table as classified only, with the reason beside it. */
export function stringOnly(command: string, reason: string): ShellCase {
  return { command, stringOnly: reason };
}

/** The command text of a case, marked or plain. */
export function caseText(entry: string | ShellCase): string {
  return typeof entry === "string" ? entry : entry.command;
}

/**
 * Shapes that feed themselves or never end, each with the reason. A
 * screen of the text, wider than strictly needed on purpose: a command a
 * test must run never needs any of them, and a false refusal names its
 * reason, while a false pass leaves a process running for days.
 */
const UNBOUNDED_SHAPES: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /\/+dev\/+(?:stdin|fd\/+0)(?![\w/])|\/+proc\/+(?:self|\$\$|\d+)\/+fd\/+0(?![\w/])/,
    "names the process's own standard input: a writer there feeds itself forever",
  ],
  [
    /\/+dev\/+(?:zero|u?random|full|tty)(?![\w/])/,
    "reads an endless device or waits on a terminal",
  ],
  [/\/+dev\/+(?:tcp|udp)\//, "opens a network connection that can wait without end"],
  [/(?:^|[;&|(`{\n]|\$\()\s*yes(?=\s|$|[;&|)])/, "runs yes, which never stops writing"],
  [/:\s*\(\s*\)\s*\{/, "defines the fork loop"],
  [
    /\bwhile\s+(?:true|:)(?=\s|;|$)|\buntil\s+false(?=\s|;|$)|\bfor\s*\(\(\s*;\s*;\s*\)\)/,
    "loops without an end",
  ],
  [
    /\btail\s+(?:-[A-Za-z]*f|--follow)|\bsleep\s+inf(?:inity)?\b/,
    "follows or sleeps without an end",
  ],
];

/** Why `entry` must not run in a real shell, or undefined when it may. */
export function refusalReason(entry: string | ShellCase): string | undefined {
  if (typeof entry !== "string" && entry.stringOnly !== undefined) {
    return `string-only case: ${entry.stringOnly}`;
  }
  const command = caseText(entry);
  for (const [shape, reason] of UNBOUNDED_SHAPES) {
    if (shape.test(command)) return reason;
  }
  return undefined;
}

/** A case the runner refused; nothing was started. */
export class ShellCaseRefused extends Error {
  constructor(
    readonly command: string,
    readonly reason: string,
  ) {
    super(`refused to run ${JSON.stringify(command)} in a real shell: ${reason}`);
    this.name = "ShellCaseRefused";
  }
}

export interface ShellCaseOptions {
  /** The shell; `sh` unless given. */
  readonly shell?: string;
  /** Options before `-c` (`["-e"]`). */
  readonly shellArgs?: ReadonlyArray<string>;
  /** Words after the command: `$0`, `$1`, ... */
  readonly args?: ReadonlyArray<string>;
  readonly cwd?: string;
  /** The whole environment of the shell; this process's when not given. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Written to standard input, which is then closed (closed at once when not given). */
  readonly input?: string;
  /** The hard deadline; {@link SHELL_CASE_TIMEOUT_MS} when not given. */
  readonly timeoutMs?: number;
}

export interface ShellCaseResult {
  /** The shell's pid, which is also the id of its process group. */
  readonly pid: number;
  readonly status: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  /** The deadline passed and the group was killed. */
  readonly timedOut: boolean;
  /** A process of the group was still alive when the shell exited, and was killed. */
  readonly strays: boolean;
}

interface LiveRun {
  readonly command: string;
}

/** The runs whose group may still have a live member, by group id. */
const live = new Map<number, LiveRun>();
let started = 0;

/** How many shells this module has started in this process. */
export function startedShellCaseCount(): number {
  return started;
}

const POSIX = process.platform !== "win32";

/** True while the group (POSIX) or the shell (Windows) of `pid` has a live member. */
function groupAlive(pid: number): boolean {
  try {
    process.kill(POSIX ? -pid : pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Kill every member of the group of `pid`; a group already gone is no error. */
function killGroup(pid: number): void {
  if (POSIX) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // ESRCH: nothing left in the group.
    }
    return;
  }
  spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
}

/** Resolve once the group of `pid` is gone; reject at the deadline. */
async function groupGone(pid: number, command: string): Promise<void> {
  const until = Date.now() + GROUP_GONE_MS;
  while (groupAlive(pid)) {
    if (Date.now() >= until) {
      throw new Error(
        `process group ${pid} of ${JSON.stringify(command)} is still alive ` +
          `${GROUP_GONE_MS} ms after it was killed`,
      );
    }
    await new Promise((resolveLook) => setTimeout(resolveLook, LOOK_EVERY_MS));
  }
}

/**
 * Run `entry` with `shell -c` in a process group of its own, under a hard
 * deadline, and resolve once the shell has exited and nothing of its group
 * is alive. Rejects with {@link ShellCaseRefused}, before anything starts,
 * for a case marked string-only or of a shape that never ends.
 */
export async function runShellCase(
  entry: string | ShellCase,
  options: ShellCaseOptions = {},
): Promise<ShellCaseResult> {
  const command = caseText(entry);
  const refused = refusalReason(entry);
  if (refused !== undefined) throw new ShellCaseRefused(command, refused);

  const child = spawn(
    options.shell ?? "sh",
    [...(options.shellArgs ?? []), "-c", command, ...(options.args ?? [])],
    {
      cwd: options.cwd,
      env: options.env ?? process.env,
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  const pid = child.pid;
  if (pid === undefined) {
    // The spawn failed (no such shell): report it the way the error event does.
    const err = await new Promise<Error>((resolveError) => child.once("error", resolveError));
    throw err;
  }
  started += 1;
  live.set(pid, { command });

  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  const closed = new Promise<void>((resolveClosed) => child.once("close", () => resolveClosed()));

  let timedOut = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    killGroup(pid);
  }, options.timeoutMs ?? SHELL_CASE_TIMEOUT_MS);

  child.stdin.on("error", () => {
    // EPIPE: the shell exited before it read its input.
  });
  child.stdin.end(options.input ?? "");

  const [status, signal] = await new Promise<[number | null, NodeJS.Signals | null]>(
    (resolveExit) => child.once("exit", (code, sig) => resolveExit([code, sig])),
  );
  clearTimeout(deadline);

  // The shell is gone; whatever of its group is still alive is a stray.
  const strays = !timedOut && groupAlive(pid);
  killGroup(pid);
  try {
    await groupGone(pid, command);
  } finally {
    live.delete(pid);
  }
  // A stray held the output pipes open; with the group gone they close.
  await closed;
  return { pid, status, signal, stdout, stderr, timedOut, strays };
}

/**
 * End every run whose group is still alive and name each one, `pid
 * command`. The preload calls this after every test: a run listed here is
 * one its test did not await, and the test fails.
 */
export function endShellCaseLeftovers(): string[] {
  const named: string[] = [];
  for (const [pid, run] of live) {
    if (!groupAlive(pid)) continue;
    killGroup(pid);
    named.push(`${pid} ${JSON.stringify(run.command)}`);
  }
  return named;
}
