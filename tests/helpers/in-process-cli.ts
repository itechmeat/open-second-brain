/**
 * Test helper: run a CLI entry function inside the test process and give
 * the process back as it was.
 *
 * A run swaps process-wide state: the environment object, the working
 * directory, both output writers and `process.exit`. It restores each of
 * them when it closes, whatever the entry did: returned, threw, rejected
 * or called `process.exit`. It also restores `process.exitCode` and
 * removes the listeners the entry left on the process events a command
 * may register for, so a command can neither end the suite nor change its
 * exit status nor leave a handler behind.
 *
 * Nothing here imports the product: the entry is a parameter, so the
 * guarantees are proven with entries written for the proof
 * (`in-process-cli.test.ts`) and `run-cli.ts` passes `main()`.
 *
 * The limit of the guarantee: a `process.exit` call made from a callback
 * that runs after the run closed reaches the real function, and one made
 * while the run is open from a callback outside the awaited chain of the
 * entry surfaces as an error of that callback. A command that ends itself
 * from a timer or a signal handler runs in a child (`subprocess: true`).
 */

// The lock library installs its process-lifetime signal handlers when it
// is first loaded (`signal-exit`, through `onExit` at module load). Loading
// it here installs them before the first run takes its listener snapshot,
// so a command that takes the first lock of the process never makes those
// handlers look like ones the command left. The test preload loads it
// already through the product; this keeps the guarantee independent of
// what the preload happens to import.
import "proper-lockfile";

/** A CLI entry: the arguments in, the exit code out. */
export type CliEntry = (args: ReadonlyArray<string>) => Promise<number>;

export interface InProcessRunOptions {
  /** The object `process.env` is while the entry runs. */
  readonly env: Record<string, string>;
  /** The working directory of the run; a missing one leaves it unchanged. */
  readonly cwd: string;
}

export interface InProcessRunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly returncode: number;
  /** The listeners the run left and that were removed, by event and count. */
  readonly warning?: string;
}

/**
 * The process events whose listeners a run cleans up. `exit` is not among
 * them: the product installs its `exit` listeners once per process behind
 * a flag (`store-exit.ts`, `sync-lockfile.ts`), and removing one would
 * leave the flag set with no listener for the rest of the process.
 */
export const WATCHED_PROCESS_EVENTS: ReadonlyArray<string> = Object.freeze([
  "beforeExit",
  "uncaughtException",
  "unhandledRejection",
  "SIGINT",
  "SIGTERM",
  "SIGHUP",
]);

/**
 * Thrown when an in-process run or tool call starts while an operation it
 * cannot overlap is open. The message names both: a run by its arguments
 * as a JSON list, a tool call by its label.
 */
export class ConcurrentInProcessRunError extends Error {
  constructor(attempted: string, open: string) {
    super(
      `${attempted} started while ${open} was still open. In-process runs swap ` +
        "process.env, the working directory, both output streams and process.exit, " +
        "so they overlap neither each other nor a tool call: await each one, or pass " +
        "{ subprocess: true } to runCli for the runs that must run concurrently.",
    );
    this.name = "ConcurrentInProcessRunError";
  }
}

/**
 * What the replaced `process.exit` throws so that the call never returns
 * to its caller. A command that catches it and goes on keeps the exit
 * code of the call; one that lets it escape ends the run with that code
 * and nothing written.
 */
class InProcessExit extends Error {
  constructor(readonly code: number) {
    super(`process.exit(${code}) was called inside an in-process run and ended the run`);
    this.name = "InProcessExit";
  }
}

/** The arguments of the open run as a JSON list, or null. */
let openRun: string | null = null;
/** The labels of the tool calls in flight, by call. */
const openToolCalls = new Map<symbol, string>();

function runName(args: ReadonlyArray<string>): string {
  return `the in-process run ${JSON.stringify(args)}`;
}

function toolName(label: string): string {
  return `the tool call ${JSON.stringify(label)}`;
}

/**
 * Runs `body` as one tool call: refused while a run is open, free to
 * overlap other tool calls, counted in flight until `body` settles.
 */
export async function withToolCall<T>(label: string, body: () => Promise<T>): Promise<T> {
  if (openRun !== null) throw new ConcurrentInProcessRunError(toolName(label), openRun);
  const key = Symbol(label);
  openToolCalls.set(key, label);
  try {
    return await body();
  } finally {
    openToolCalls.delete(key);
  }
}

/** The current directory, or null once the directory it names is gone. */
function currentDirectoryOrNull(): string | null {
  try {
    return process.cwd();
  } catch {
    return null;
  }
}

/** A `process.stdout.write`-shaped sink that appends decoded chunks. */
function captureWrite(sink: (s: string) => void): typeof process.stdout.write {
  return ((chunk: unknown, ...rest: unknown[]): boolean => {
    sink(typeof chunk === "string" ? chunk : Buffer.from(chunk as Uint8Array).toString("utf8"));
    const cb = rest[rest.length - 1];
    if (typeof cb === "function") (cb as () => void)();
    return true;
  }) as typeof process.stdout.write;
}

/** A property of an object put back as it was found, own or inherited. */
function savedProperty(target: object, key: PropertyKey): () => void {
  const own = Object.getOwnPropertyDescriptor(target, key);
  return () => {
    if (own !== undefined) Object.defineProperty(target, key, own);
    else Reflect.deleteProperty(target, key);
  };
}

type Listener = (...args: unknown[]) => void;

function listenerSnapshot(): Map<string, ReadonlyArray<Listener>> {
  return new Map(
    WATCHED_PROCESS_EVENTS.map((event) => [
      event,
      process.listeners(event as "SIGINT") as Listener[],
    ]),
  );
}

/**
 * Removes the registrations added since `before` and still present, and
 * names what it removed by event and count; null when nothing was.
 * Registrations present before stay, a function added again included:
 * `removeListener` takes the newest registration of a function first.
 */
function removeLeftListeners(before: Map<string, ReadonlyArray<Listener>>): string | null {
  const removed: string[] = [];
  for (const event of WATCHED_PROCESS_EVENTS) {
    const earlier = new Map<Listener, number>();
    for (const fn of before.get(event) ?? []) earlier.set(fn, (earlier.get(fn) ?? 0) + 1);
    const extra: Listener[] = [];
    for (const fn of process.listeners(event as "SIGINT") as Listener[]) {
      const left = earlier.get(fn) ?? 0;
      if (left > 0) earlier.set(fn, left - 1);
      else extra.push(fn);
    }
    for (const fn of extra) process.removeListener(event, fn);
    if (extra.length > 0) removed.push(`${event} (${extra.length})`);
  }
  if (removed.length === 0) return null;
  return `the run left process listeners, removed: ${removed.join(", ")}`;
}

/**
 * Puts `process.exitCode` back to `saved`. Bun ignores an assignment of
 * `undefined` and its property cannot be redefined, so an unset code the
 * entry set becomes 0, which ends the process the same way an unset code
 * does.
 */
function restoreExitCode(saved: typeof process.exitCode): void {
  if (process.exitCode === saved) return;
  process.exitCode = saved ?? 0;
}

/**
 * Runs `entry(args)` in the test process with `options.env` as the
 * environment and `options.cwd` as the working directory, captures what
 * it writes through the two output writers, and restores the process when
 * the run closes. See the module comment for what is restored.
 */
export async function runInProcess(
  entry: CliEntry,
  args: ReadonlyArray<string>,
  options: InProcessRunOptions,
): Promise<InProcessRunResult> {
  if (openRun !== null) throw new ConcurrentInProcessRunError(runName(args), openRun);
  if (openToolCalls.size > 0) {
    const pending = [...openToolCalls.values()].map(toolName).join(" and ");
    throw new ConcurrentInProcessRunError(runName(args), pending);
  }
  openRun = runName(args);
  // Everything below runs under the claim, set-up included, and the claim
  // is released in the outer `finally`, so a throw anywhere never leaves
  // it raised for the rest of the process.
  const restores: Array<() => void> = [];
  let stdout = "";
  let stderr = "";
  let returncode: number;
  // Set by the listener restore; a holder, since a closure assigns it.
  const left: { warning: string | null } = { warning: null };
  try {
    const savedEnv = process.env;
    restores.push(() => {
      process.env = savedEnv;
    });
    const savedCwd = currentDirectoryOrNull();
    restores.push(() => {
      if (savedCwd === null) return;
      try {
        process.chdir(savedCwd);
      } catch {
        // the directory is gone: there is nowhere to go back to
      }
    });
    const savedExitCode = process.exitCode;
    restores.push(() => restoreExitCode(savedExitCode));
    restores.push(savedProperty(process, "exit"));
    restores.push(savedProperty(process.stdout, "write"));
    restores.push(savedProperty(process.stderr, "write"));
    const listeners = listenerSnapshot();
    restores.push(() => {
      left.warning = removeLeftListeners(listeners);
    });

    let exitCode: number | null = null;
    process.env = options.env;
    try {
      process.chdir(options.cwd);
    } catch {
      // A missing directory would also fail the start of a child.
    }
    process.stdout.write = captureWrite((s) => (stdout += s));
    process.stderr.write = captureWrite((s) => (stderr += s));
    process.exit = ((code?: unknown): never => {
      if (exitCode === null) {
        const inherited = process.exitCode;
        exitCode = typeof code === "number" ? code : typeof inherited === "number" ? inherited : 0;
      }
      throw new InProcessExit(exitCode);
    }) as typeof process.exit;

    try {
      const resolved = await entry(args);
      returncode = exitCode ?? resolved;
    } catch (err) {
      if (!(err instanceof InProcessExit)) {
        stderr += `${(err as Error)?.stack ?? String(err)}\n`;
      }
      returncode = exitCode ?? 1;
    }
  } finally {
    // In the reverse order of saving; one failed restore does not keep
    // the others from running.
    for (const restore of restores.toReversed()) {
      try {
        restore();
      } catch {
        // restore the rest
      }
    }
    openRun = null;
  }
  return left.warning === null
    ? { stdout, stderr, returncode }
    : { stdout, stderr, returncode, warning: left.warning };
}
