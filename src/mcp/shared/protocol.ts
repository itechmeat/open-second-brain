/**
 * The words the stdio forwarder (`native/forward/o2b-forward.c`) and the
 * shared MCP process (`./server.ts`) speak before the MCP stream starts,
 * and where the process listens.
 *
 * One connection is one MCP session. Its first line is a hello (or a
 * control request); the process answers one line, a welcome or a refusal,
 * and from then on the connection carries the session's newline-delimited
 * JSON-RPC frames unchanged, both ways. A refusal names its reason; the
 * forwarder then runs the session the way it ran before this process
 * existed, as a Bun server of its own, so a refusal never fails a session.
 *
 * The socket lives in a folder only this OS user can enter (0700, owned by
 * the user, not a link), and its name is keyed by the code root, the
 * installed version and what picks the machine config, so two installs or
 * two versions never share a process: an update leaves the old process to
 * its sessions and the new sessions start a new one.
 */

import { join } from "node:path";
import { tmpdir } from "node:os";

/** The hello's protocol number; a hello of another is refused. */
export const SHARED_PROTOCOL = 1;

/** The launcher switch: `on` makes `scripts/o2b mcp` use the forwarder. */
export const SHARED_SERVER_SWITCH_ENV = "OPEN_SECOND_BRAIN_SHARED_SERVER";

/** The largest first line the process reads (a hello carries an environment). */
export const SHARED_HELLO_MAX_BYTES = 1024 * 1024;

/** How long the process waits for a connection's first line. */
export const SHARED_HELLO_TIMEOUT_MS = 10_000;

/** Why the process refused a hello (the `o2b_refused` member). */
export const SHARED_REFUSAL = Object.freeze({
  /** The first line is not a hello or a control request this process reads. */
  malformed: "malformed",
  /** Another hello protocol number. */
  protocol: "protocol",
  /** Another installed version (the forwarder runs a version of its own). */
  version: "version",
  /** Another code root. */
  root: "root",
  /** A process-wide variable differs from this process's (see {@link PROCESS_WIDE_ENV}). */
  environment: "environment",
  /** Another machine config than the one this process serves. */
  config: "config",
  /** The argv asks for what this process does not serve (HTTP, a probe, the dream executor). */
  notShareable: "not_shareable",
  /** The argv is refused as `o2b mcp` would refuse it. */
  launch: "launch",
  /** The process is draining and accepts no new session. */
  draining: "draining",
});

export type SharedRefusal = (typeof SHARED_REFUSAL)[keyof typeof SHARED_REFUSAL];

/**
 * The variables that choose what one process reads and writes as a whole:
 * the machine config, the store, the per-user folders, the device and the
 * vault. Module-level caches of this process are keyed by them or by what
 * they resolve to, so a connection whose value differs from the process's
 * would read another machine's data through this process's caches. Such a
 * hello is refused (`environment`), and its session runs as a process of
 * its own. Every other variable is the connection's own
 * (`docs/mcp.md` "Shared server"; the audit is pinned by
 * `tests/mcp/shared/context-census.test.ts`).
 */
export const PROCESS_WIDE_ENV: readonly string[] = Object.freeze([
  "HOME",
  "USERPROFILE",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
  "LOCALAPPDATA",
  "APPDATA",
  "OPEN_SECOND_BRAIN_CONFIG",
  "OPEN_SECOND_BRAIN_STORE_ROOT",
  "OPEN_SECOND_BRAIN_STORE_DUAL_WRITE",
  "OPEN_SECOND_BRAIN_SEARCH_DB",
  "OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR",
  "O2B_DEVICE_ID",
  "O2B_INSTALLATION_SECRET",
  "VAULT_DIR",
  "OPEN_SECOND_BRAIN_VAULT",
  "O2B_PLUGIN_ROOT",
  "O2B_SKIP_DEP_BOOTSTRAP",
]);

/**
 * Prefixes of process-wide variables: every variable that starts with one
 * must be equal too. The embedding and rerank settings pick the vectors of
 * the shared index and one request ceiling per provider endpoint, which a
 * second value would be refused by (`provider-semaphore.ts`).
 */
export const PROCESS_WIDE_ENV_PREFIXES: readonly string[] = Object.freeze([
  "OPEN_SECOND_BRAIN_EMBEDDING_",
  "OPEN_SECOND_BRAIN_SEARCH_RERANK_",
]);

/**
 * Variables a connection may not bring at all. The secret store's
 * passphrase unlocks a key the process then holds for every later caller
 * (`brain/secrets/envelope.ts`), so a session that carries it runs as a
 * process of its own.
 */
export const PROCESS_PRIVATE_ENV: readonly string[] = Object.freeze([
  "OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE",
]);

/**
 * The process-wide variables that name a path. A relative value would
 * resolve against the shared process's folder (`/`) instead of the
 * session's, so a hello with one is refused.
 */
export const PROCESS_WIDE_PATH_ENV: readonly string[] = Object.freeze([
  "HOME",
  "USERPROFILE",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
  "LOCALAPPDATA",
  "APPDATA",
  "OPEN_SECOND_BRAIN_CONFIG",
  "OPEN_SECOND_BRAIN_STORE_ROOT",
  "OPEN_SECOND_BRAIN_SEARCH_DB",
  "OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR",
  "VAULT_DIR",
  "OPEN_SECOND_BRAIN_VAULT",
]);

/** The `o2b mcp` flags whose value is a path, made absolute against the hello's folder. */
export const PATH_FLAGS: readonly string[] = Object.freeze(["--config", "--vault", "--repo"]);

/** A connection's first line when it opens an MCP session. */
export interface SharedHello {
  readonly o2b_hello: 1;
  readonly protocol: number;
  readonly version: string;
  readonly root: string;
  /** The launcher's argv after `mcp`. */
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

/** A connection's first line when it asks the process itself. */
export interface SharedControl {
  readonly o2b_control: "status" | "drain";
}

/**
 * The 64-bit FNV-1a digest of `text`'s UTF-8 bytes, as 16 hex digits: the
 * same function the forwarder computes in C, chosen because it needs no
 * library there. It names a socket, it guards nothing.
 */
export function fnv1a64Hex(bytes: Uint8Array): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * The `--config` value of a launcher argv (`--config X` or `--config=X`),
 * made absolute against `cwd` by plain joining (as the forwarder does), or "".
 */
export function configArgOf(argv: readonly string[], cwd: string): string {
  let found = "";
  for (let i = 0; i < argv.length; i += 1) {
    const word = argv[i] ?? "";
    if (word === "--config" && i + 1 < argv.length) {
      found = argv[i + 1] ?? "";
      i += 1;
    } else if (word.startsWith("--config=")) {
      found = word.slice("--config=".length);
    }
  }
  if (found === "" || found.startsWith("/")) return found;
  return `${cwd}/${found}`;
}

/**
 * The socket key: root, version, the `--config` argument and the three
 * variables that pick the default config, joined by NUL bytes.
 */
export function sharedSocketKey(input: {
  readonly root: string;
  readonly version: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}): string {
  const parts = [
    input.root,
    input.version,
    configArgOf(input.argv, input.cwd),
    input.env["OPEN_SECOND_BRAIN_CONFIG"] ?? "",
    input.env["HOME"] ?? "",
    input.env["XDG_CONFIG_HOME"] ?? "",
  ];
  return fnv1a64Hex(new TextEncoder().encode(parts.join("\0")));
}

/**
 * The folder the sockets live in: `$XDG_RUNTIME_DIR/open-second-brain`
 * when that variable names an absolute folder, else
 * `<temp>/open-second-brain-<uid>` (`$TMPDIR`, else `/tmp`).
 */
export function sharedSocketDir(env: Readonly<Record<string, string | undefined>>): string {
  const runtime = env["XDG_RUNTIME_DIR"];
  if (runtime !== undefined && runtime.startsWith("/")) return join(runtime, "open-second-brain");
  const temp = env["TMPDIR"] !== undefined && env["TMPDIR"] !== "" ? env["TMPDIR"] : "/tmp";
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  return join(temp.startsWith("/") ? temp : tmpdir(), `open-second-brain-${uid}`);
}

/** The socket, lock and log paths of one key. */
export interface SharedPaths {
  readonly dir: string;
  readonly socket: string;
  readonly lock: string;
  readonly log: string;
}

/** The paths of the shared process a launcher with this root, version, argv and environment uses. */
export function sharedPaths(input: {
  readonly root: string;
  readonly version: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}): SharedPaths {
  const dir = sharedSocketDir(input.env);
  return pathsBeside(join(dir, `s-${sharedSocketKey(input)}.sock`));
}

/** The lock and log paths that sit beside a socket path. */
export function pathsBeside(socket: string): SharedPaths {
  const stem = socket.endsWith(".sock") ? socket.slice(0, -".sock".length) : socket;
  const dir = socket.slice(0, Math.max(0, socket.lastIndexOf("/")));
  return { dir, socket, lock: `${stem}.lock`, log: `${stem}.log` };
}
