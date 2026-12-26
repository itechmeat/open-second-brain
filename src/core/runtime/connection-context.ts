/**
 * The caller a piece of work runs for, as an ambient scope.
 *
 * A process of its own per MCP session (the default) reads its caller from
 * the process: `process.env` is the environment the host started it with,
 * `process.cwd()` the folder it started in. The shared MCP process
 * (`src/core/serving/shared/`) serves many sessions at once, so the same reads must
 * answer for the session whose call is running. Each connection's
 * environment and working folder are frozen at its hello into a
 * {@link ConnectionContext}, and every request of that connection runs
 * inside {@link runInConnection}, carried across awaits, timers and
 * callbacks by `AsyncLocalStorage`.
 *
 * Two layers read it:
 *
 * 1. {@link callerEnv} and {@link callerCwd}: the explicit accessors. Code
 *    of the MCP serving path reads every per-connection variable through
 *    them (`tests/mcp/shared/context-census.test.ts` holds the census).
 *    Outside a connection they answer exactly `process.env` and
 *    `process.cwd()`, so a process of its own behaves as before.
 * 2. {@link installConnectionScopedProcess}: only the shared process calls
 *    it. It replaces `process.env` with a view that answers from the
 *    running connection (and from the real environment outside one), and
 *    `process.cwd` likewise, so an indirect read - a library, a default
 *    parameter, a spread into a child's environment - cannot see another
 *    session's values either. A child started by `node:child_process`
 *    inherits the view; `Bun.spawn` without an explicit `env` inherits the
 *    native environment, which is why the census also lists those sites.
 *
 * A connection's environment is its own copy: a write by its work changes
 * only that copy, never the shared process's environment or another
 * connection's.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { isAbsolute, resolve } from "node:path";

/** One connection's caller facts, frozen at its hello. */
export interface ConnectionContext {
  /** Names the connection in the shared process's log and status. */
  readonly id: string;
  /** The session's environment: its own copy, mutable only by its own work. */
  readonly env: Record<string, string | undefined>;
  /** The folder the session's launcher ran in. */
  readonly cwd: string;
}

const storage = new AsyncLocalStorage<ConnectionContext>();

/** The real environment object and folder reader, kept before any install. */
const realEnv: NodeJS.ProcessEnv = process.env;
const realCwd: () => string = process.cwd.bind(process);

let installed = false;

/** Run `fn` for `connection`; a promise it returns keeps the scope across awaits. */
export function runInConnection<T>(connection: ConnectionContext, fn: () => T): T {
  return storage.run(connection, fn);
}

/** The connection whose work runs now, or `null` outside any (a process of its own). */
export function currentConnection(): ConnectionContext | null {
  return storage.getStore() ?? null;
}

/**
 * The environment of the caller of the work running now: the connection's
 * own inside the shared process, `process.env` everywhere else.
 */
export function callerEnv(): NodeJS.ProcessEnv {
  const connection = storage.getStore();
  return connection === undefined ? process.env : (connection.env as NodeJS.ProcessEnv);
}

/** The working folder of the caller of the work running now (see {@link callerEnv}). */
export function callerCwd(): string {
  const connection = storage.getStore();
  return connection === undefined ? realCwd() : connection.cwd;
}

/**
 * A vault root as the filesystem reads it: a relative one against the
 * working folder of the process, the folder every relative file operation
 * of the process resolves against, an absolute one unchanged. The claims
 * door takes absolute vault roots only, so a host that hands a vault it
 * was given to a claims call passes it through here.
 */
export function absoluteVaultRoot(vault: string): string {
  return isAbsolute(vault) ? vault : resolve(realCwd(), vault);
}

/**
 * The `env` option a child process needs to inherit the caller's
 * environment: none outside a connection (the child inherits as it always
 * did), the connection's own copy inside one. `Bun.spawn` without an
 * explicit `env` hands the child the native environment, which in the
 * shared process is the process's own, not the session's.
 */
export function callerSpawnEnv(): { env?: Record<string, string | undefined> } {
  const connection = storage.getStore();
  return connection === undefined ? {} : { env: { ...connection.env } };
}

/**
 * The `cwd` option a child process needs to run in the caller's folder:
 * none outside a connection (the child inherits the process's folder, as
 * it always did), the connection's folder inside one. The shared process
 * itself runs in `/`, and a child started with no `cwd` runs there.
 */
export function callerSpawnCwd(): { cwd?: string } {
  const connection = storage.getStore();
  return connection === undefined ? {} : { cwd: connection.cwd };
}

/** Whether this process routes `process.env` and `process.cwd()` by connection. */
export function connectionScopedProcess(): boolean {
  return installed;
}

/**
 * The environment view the shared process installs as `process.env`.
 *
 * Every trap answers from the running connection's copy when there is one
 * and from the real environment otherwise, so property reads, `in`,
 * `Object.keys`, spreads and `JSON.stringify` all agree with each other.
 */
function environmentView(): NodeJS.ProcessEnv {
  const target = (): Record<string, string | undefined> => storage.getStore()?.env ?? realEnv;
  return new Proxy(realEnv, {
    get(_base, key) {
      if (typeof key !== "string") return Reflect.get(target(), key);
      return target()[key];
    },
    has(_base, key) {
      return Reflect.has(target(), key);
    },
    ownKeys() {
      return Reflect.ownKeys(target());
    },
    getOwnPropertyDescriptor(_base, key) {
      const descriptor = Reflect.getOwnPropertyDescriptor(target(), key);
      // A proxy may report a property the target object lacks only as
      // configurable; the real environment object is the formal target.
      return descriptor === undefined ? undefined : { ...descriptor, configurable: true };
    },
    set(_base, key, value) {
      if (typeof key !== "string") return false;
      target()[key] = String(value);
      return true;
    },
    deleteProperty(_base, key) {
      if (typeof key !== "string") return false;
      delete target()[key];
      return true;
    },
    defineProperty(_base, key, descriptor) {
      if (typeof key !== "string") return false;
      target()[key] = String(descriptor.value);
      return true;
    },
  });
}

/**
 * Make `process.env` and `process.cwd()` answer for the running connection.
 *
 * Called once, by the shared process at its start (and by the suite's
 * shared mode, `tests/setup.ts`). Idempotent. Never called by a process of
 * its own, which therefore keeps the runtime's own objects untouched.
 */
export function installConnectionScopedProcess(): void {
  if (installed) return;
  installed = true;
  (process as { env: NodeJS.ProcessEnv }).env = environmentView();
  process.cwd = callerCwd;
}

/** How a process that serves several sessions bounds the commands it waits for on its one thread. */
export interface CommandWaitBound {
  /** Run `fn` with the time limit it may use of the `limitMs` it asks for. */
  readonly run: <T>(limitMs: number, fn: (allowedMs: number) => T) => T;
  /** The longest a command that asks for `limitMs` may take now, whatever was spent. */
  readonly longest: (limitMs: number) => number;
}

/** The bound of this process, or null in a process of one session, which has none. */
let commandWaitBound: CommandWaitBound | null = null;

/**
 * Bound every command this process waits for synchronously, for the shared
 * process at its start (`src/core/lock-wait-allowance.ts` holds the
 * allowance). It lies here so that a process of one session loads nothing
 * for it. Returns what ends it.
 */
export function boundCommandWaits(bound: CommandWaitBound): () => void {
  commandWaitBound = bound;
  return () => {
    if (commandWaitBound === bound) commandWaitBound = null;
  };
}

/**
 * Run `fn`, which waits synchronously for a command with a time limit of
 * `limitMs`, and hand it the limit to use: less than `limitMs` only in a
 * process with a bound.
 */
export function waitingForCommand<T>(limitMs: number, fn: (allowedMs: number) => T): T {
  return commandWaitBound === null ? fn(limitMs) : commandWaitBound.run(limitMs, fn);
}

/** Whether a command that asks for `limitMs` may be ended before it, so that no answer proves little. */
export function commandWaitCut(limitMs: number): boolean {
  return commandWaitBound !== null && commandWaitBound.longest(limitMs) < limitMs;
}

/**
 * A frozen-at-hello connection built from what a launcher sent: its own
 * copy of the environment (string values only; on Windows found in any
 * letter case) and its folder.
 */
export function connectionFrom(
  id: string,
  env: Readonly<Record<string, unknown>>,
  cwd: string,
  platform: string = process.platform,
): ConnectionContext {
  const own: Record<string, string | undefined> = platform === "win32" ? readInAnyCase({}) : {};
  for (const [name, value] of Object.entries(env)) {
    if (typeof value === "string") own[name] = value;
  }
  return Object.freeze({ id, env: own, cwd });
}

/**
 * An environment as Windows keeps one: a variable is found whatever the case
 * of its letters, and keeps the spelling it came with.
 */
function readInAnyCase(
  base: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const spelled = new Map<string, string>();
  const known = (key: string | symbol): string | symbol =>
    typeof key === "string" ? (spelled.get(key.toUpperCase()) ?? key) : key;
  return new Proxy(base, {
    get: (kept, key) => Reflect.get(kept, known(key)),
    has: (kept, key) => Reflect.has(kept, known(key)),
    getOwnPropertyDescriptor: (kept, key) => Reflect.getOwnPropertyDescriptor(kept, known(key)),
    defineProperty(kept, key, descriptor) {
      if (typeof key === "string" && !spelled.has(key.toUpperCase())) {
        spelled.set(key.toUpperCase(), key);
      }
      return Reflect.defineProperty(kept, known(key), descriptor);
    },
    deleteProperty(kept, key) {
      const gone = Reflect.deleteProperty(kept, known(key));
      if (typeof key === "string") spelled.delete(key.toUpperCase());
      return gone;
    },
  });
}

/**
 * Variables that name one session, its agent or its secret, and never the
 * shared process: whoever starts the shared process removes them from the
 * environment it starts it with (the forwarder, `native/forward/o2b-forward.c`,
 * which lists the same names; a test holds them equal; the launcher and the
 * watch service's detached start), so the first
 * session's identity is not the process's own, outside every connection
 * and in every child it starts. Each connection still brings its own.
 */
export const SHARED_SESSION_ONLY_ENV: readonly string[] = Object.freeze([
  "OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE",
  "OPEN_SECOND_BRAIN_SESSION_ID",
  "CLAUDE_CODE_SESSION_ID",
  "OPEN_SECOND_BRAIN_SESSION_ROLE",
  "OPEN_SECOND_BRAIN_LANE_ID",
  "OPEN_SECOND_BRAIN_WORK_ID",
  "VAULT_AGENT_NAME",
]);

/**
 * The mark of a server started only to see whether it answers (the check of
 * a registered connection, `src/core/install/wire-probe.ts`). A server that
 * sees it answers and does nothing else: no upkeep, no migration, no dream,
 * no repair, no shared process. `scripts/_shared-forward.sh` reads the same
 * name. It is no setting: only the check sets it.
 */
export const CONNECTION_CHECK_ENV = "OPEN_SECOND_BRAIN_CONNECTION_CHECK";

/** The value the check gives {@link CONNECTION_CHECK_ENV}. */
export const CONNECTION_CHECK_ON = "1";

/** Whether this server was started only to see whether it answers. */
export function startedForCheck(): boolean {
  return callerEnv()[CONNECTION_CHECK_ENV] === CONNECTION_CHECK_ON;
}
