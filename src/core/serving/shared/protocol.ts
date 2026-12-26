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
 * Where the process listens, the switches that start it and the socket's
 * key are shared with the command line, which starts, inspects and stops
 * the process, so they lie below both in `src/core/serving/shared-socket.ts`.
 */

import { SHARED_SESSION_ONLY_ENV } from "../../runtime/index.ts";

/** The hello's protocol number; a hello of another is refused. */
export const SHARED_PROTOCOL = 2;

/**
 * The line a forwarder asks with whether the process it waits for is there,
 * and the line that answers. They travel beside the JSON-RPC lines, none of
 * which holds either byte, and are answered as soon as the process reads: no
 * running call, gate or slot holds the answer up, so its absence says that the
 * process itself is stopped or stuck (`ASK_LINE` and `THERE_BYTE` in
 * `native/forward/forward-core.h`).
 */
export const ASK_BYTE = 0x05;
export const THERE_LINE = "\x06\n";

/** The largest first line the process reads (a hello carries an environment). */
export const SHARED_HELLO_MAX_BYTES = 1024 * 1024;

/** How long the process waits for a connection's first line. */
export const SHARED_HELLO_TIMEOUT_MS = 10_000;

/** Why the process refused a hello (the `o2b_refused` member). */
export const SHARED_REFUSAL = Object.freeze({
  /** The first line is not a hello or a control request this process reads. */
  malformed: "malformed",
  /** The first line lacks the word of the address: it came from elsewhere. */
  door: "door",
  /** Another hello protocol number. */
  protocol: "protocol",
  /** Another installed version (the forwarder runs a version of its own). */
  version: "version",
  /** Another code root. */
  root: "root",
  /**
   * A process-wide variable (see {@link PROCESS_WIDE_ENV}) or an inherited fact
   * (see {@link surroundingsProblem}) differs from this process's.
   */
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
 *
 * `OPEN_SECOND_BRAIN_CONFIG` is not on the list: the process compares the
 * config file each hello resolves to with its own and refuses another
 * (`config`), so a session that names no config and a process started with
 * the same file named (the watch service's unit) share it. A relative value
 * is still refused ({@link PROCESS_WIDE_PATH_ENV}).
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
  // Read by the runtime for the whole process, not by the code of a call: how
  // it reaches a provider, which certificates it trusts, and the time zone of
  // every date it writes.
  "HTTP_PROXY",
  "http_proxy",
  "HTTPS_PROXY",
  "https_proxy",
  "ALL_PROXY",
  "all_proxy",
  "NO_PROXY",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "NODE_TLS_REJECT_UNAUTHORIZED",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "TZ",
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
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
]);

/** The `o2b mcp` flags whose value is a path, made absolute against the hello's folder. */
export const PATH_FLAGS: readonly string[] = Object.freeze(["--config", "--vault", "--repo"]);

/**
 * What a process inherits and cannot change for one session alone, by the name
 * the forwarder gives it (`read_inherited` in `native/forward/`), with the
 * words of a refusal. A value is compared as text and read by nobody.
 */
const INHERITED: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  posix: {
    umask: "the file creation mask",
    root: "the root folder",
    groups: "the groups",
    limits: "the resource limits",
    confinement: "the sandbox or security label",
  },
  linux: {
    mount: "the mount namespace",
    network: "the network namespace",
    user: "the user namespace",
    process: "the process namespace",
    host: "the host name namespace",
    time: "the time namespace",
    capabilities: "the capabilities",
    rights: "the system call filter or the ban on new privileges",
  },
  win32: {
    logon: "the logon session",
    integrity: "the integrity level",
    elevation: "the elevation",
    rights: "the restricted token",
  },
});

/** The inherited facts a forwarder of `platform` names, each with its words. */
export function inheritedFacts(platform: string): Readonly<Record<string, string>> {
  if (platform === "win32") return INHERITED["win32"]!;
  return { ...INHERITED["posix"], ...(platform === "darwin" ? {} : INHERITED["linux"]) };
}

/** `text`, the line of the forwarder's facts, or `null` when it is none. */
export function readSurroundings(text: string): Readonly<Record<string, unknown>> | null {
  try {
    const facts: unknown = JSON.parse(text);
    return typeof facts === "object" && facts !== null && !Array.isArray(facts)
      ? (facts as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Why a session with the facts `theirs` cannot be served by a process with the
 * facts `own`, or `null`. The first session's host starts the process, so a
 * read-only sandbox, another network or a mask of that host would hold for
 * every later session, and a sandboxed session would act through a process
 * outside its sandbox. A fact one side could not read, or does not name, counts
 * as different, and there is no setting for that.
 */
export function surroundingsProblem(
  theirs: unknown,
  own: Readonly<Record<string, unknown>> | null,
  platform: string = process.platform,
): string | null {
  const session = (typeof theirs === "object" ? theirs : null) as Record<string, unknown> | null;
  const words = inheritedFacts(platform);
  const names = new Set([
    ...Object.keys(words),
    ...Object.keys(session ?? {}),
    ...Object.keys(own ?? {}),
  ]);
  const differ = [...names].filter((name) => {
    const value = session?.[name];
    return typeof value !== "string" || value === "" || value !== own?.[name];
  });
  return differ.length === 0
    ? null
    : `what the session inherited differs from what this server did, or cannot be read: ${differ
        .map((name) => words[name] ?? name)
        .join(", ")}`;
}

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
  /** What the session's process inherited ({@link surroundingsProblem}). */
  readonly surroundings: Readonly<Record<string, string | null>>;
  /** The word of the address, where it has one (`DOOR_FIELD` of `../shared-socket.ts`). */
  readonly o2b_door?: string;
}

/** A connection's first line when it asks the process itself. */
export interface SharedControl {
  readonly o2b_control: "status" | "drain" | "handover" | "told";
  /** `told` only: the stamp of the session a session start told. */
  readonly session?: string;
  readonly o2b_door?: string;
}
