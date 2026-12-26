/**
 * The shared MCP process: one Bun process per OS user, code root, version
 * and machine config, serving every MCP session of that user over a Unix
 * socket, behind the `OPEN_SECOND_BRAIN_SHARED_SERVER` switch.
 *
 * Each session's launcher (`scripts/o2b mcp ...`) runs the native
 * forwarder instead of a Bun server of its own. The forwarder connects
 * here, sends a hello (its argv, folder and environment, see
 * `./protocol.ts`), and then copies the session's stdio both ways. This
 * process:
 *
 * 1. resolves the hello's argv with the same code `o2b mcp` uses
 *    (`resolveMcpLaunch`), inside the connection's context, so the
 *    connection's scope, tool window, harness and folder are exactly what
 *    a process of its own would have had, and refuses what a process of
 *    its own would refuse;
 * 2. builds one MCP server per connection, with its own tool table, at
 *    local reach (the socket's folder admits only this OS user, the same
 *    fact that makes stdio local), and serves it with the stdio loop;
 * 3. runs every request of the connection inside `runInConnection`, and
 *    routes `process.env` and `process.cwd()` by connection
 *    (`src/core/runtime/connection-context.ts`);
 * 4. holds ONE write gate for every connection, so writes of all sessions
 *    run one at a time in arrival order, and ONE set of read slots, so all
 *    sessions together run at most `SHARED_READ_CONCURRENCY` reads at once
 *    (each connection keeps its own cap of four as well);
 * 5. exits by itself after `mcp_shared_idle_exit_s` with no connection,
 *    and answers two control requests, `status` and `drain`.
 *
 * A hello is refused - and the session runs as a process of its own - for
 * another protocol, version, code root or machine config, for a
 * process-wide variable that differs from this process's, and for an argv
 * this process does not serve (HTTP, a probe, the dream executor). A
 * connection can never claim a reach: there is no such field.
 */

import { DRAIN_STATE, type DrainOutcome } from "../drain-state.ts";
import { DOOR_FIELD, handedOverSocketPath, wholeWindowsPath } from "../shared-socket.ts";
import {
  requireAssembly,
  TRANSPORT_NAME,
  type McpAssembly,
  type McpEndpoint,
  type TransportRuntime,
} from "../transport-contract.ts";
import { createServer, type Server, type Socket } from "node:net";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

import {
  armSynchronousStretch,
  eventLoopTurn,
  spendingSynchronousCommand,
  synchronousWaitLimitMs,
} from "../../lock-wait-allowance.ts";
import { expandTilde } from "../../paths/index.ts";
import { writerSessionKey } from "../../text/index.ts";
import {
  boundCommandWaits,
  type ConnectionContext,
  connectionFrom,
  installConnectionScopedProcess,
  runInConnection,
} from "../../runtime/index.ts";
import {
  ReadSlots,
  SHARED_READ_CONCURRENCY,
  STDIO_TRANSPORT_REACH,
  serveStdio,
  WriteGate,
  writeFrame,
} from "../stdio.ts";
import type { StdioTransportHandle } from "../stdio.ts";
import { ownAddress, SharedAddressError } from "./address.ts";
import { socketChannel, takeOverSocket, type ConnectionChannel } from "./fd-channel.ts";
import type { McpLaunch } from "./launch.ts";
import { loadLibc } from "./libc.ts";
import { WaitingCalls } from "./turns.ts";
import type { SharedWatchModule, WatchModuleState } from "./watch-module.ts";
import {
  PATH_FLAGS,
  PROCESS_PRIVATE_ENV,
  PROCESS_WIDE_ENV,
  PROCESS_WIDE_ENV_PREFIXES,
  PROCESS_WIDE_PATH_ENV,
  SHARED_HELLO_MAX_BYTES,
  SHARED_HELLO_TIMEOUT_MS,
  SHARED_PROTOCOL,
  SHARED_REFUSAL,
  surroundingsProblem,
  type SharedRefusal,
} from "./protocol.ts";

/**
 * How long the process stays quiet after work before it collects its heap
 * once: one wake per burst of work, and no timer at all while it idles.
 */
export const SHARED_QUIET_COLLECT_MS = 10_000;

/**
 * How long a call may wait for its turn behind calls of other sessions.
 * Longer than any call takes in ordinary work, and shorter than the time
 * hosts give a tool.
 */
const SHARED_TURN_WAIT_MS = 60_000;

/** The launch of one connection this process serves. */
export type ServedLaunch = Extract<McpLaunch, { kind: "serve" }>;

/**
 * The runtime options the shared process gives every connection's server:
 * the facts of that connection's launch.
 */
export interface SharedServerRuntime extends TransportRuntime {
  readonly scope: ServedLaunch["scope"];
  readonly readOnly: ServedLaunch["readOnly"];
  readonly serverName: ServedLaunch["serverName"];
  readonly capabilityWindow: ServedLaunch["capabilityWindow"];
  readonly hostTarget: ServedLaunch["hostTarget"];
  readonly harness: ServedLaunch["harness"];
  readonly workspaceDir: ServedLaunch["workspaceDir"];
  readonly keepsOutdatedMark: boolean;
}

export interface SharedServerOptions {
  /**
   * The MCP operations every connection's server is built and answered
   * with (`core/serving/transport-contract.ts`). Required: the command
   * line supplies the real ones after it took the lock.
   */
  readonly assembly: McpAssembly<SharedServerRuntime>;
  readonly socketPath: string;
  /** The machine config this process serves (absolute). */
  readonly configPath: string;
  readonly root: string;
  readonly version: string;
  readonly idleExitMs: number;
  /** One line of the process log, without its time stamp. */
  readonly log: (line: string) => void;
  /** The process's own environment, against which process-wide variables are compared. */
  readonly ownEnv: Readonly<Record<string, string | undefined>>;
  /**
   * What the process inherited (`surroundingsProblem` of `./protocol.ts`), as
   * the forwarder reads it; `null` when that is not known, and then no session
   * is served.
   */
  readonly surroundings: Readonly<Record<string, unknown>> | null;
  /** Resolves a hello's argv; `resolveMcpLaunch` in the product. */
  readonly resolveLaunch: (
    argv: string[],
    err: (text: string) => void,
  ) => Promise<McpLaunch | number>;
  /**
   * Builds the server of one connection. Defaults to the server
   * {@link assembly} builds; tests pass one whose handlers they control.
   */
  readonly makeServer?: (launch: ServedLaunch, send: (frame: object) => void) => McpEndpoint;
  /**
   * The start-up maintenance of a session (the vault refresh, with the
   * content repairs' start check): called in a full-scope connection's own
   * context when it first lists tools, as a process of its own calls it at
   * its start, so every session start counts, with its own environment.
   * Never two at once for one vault: a connection whose vault is being
   * refreshed by another's call skips its own, which would read the same
   * state.
   */
  readonly onFirstToolsList?: (launch: ServedLaunch) => Promise<void> | void;
  /** Test seam: the clock of the idle exit, the turns and the quiet collection. */
  readonly setTimer?: (fn: () => void, ms: number) => { cancel(): void };
  /**
   * Serve each accepted connection as a plain descriptor (`./fd-channel.ts`)
   * rather than through the runtime's socket layer, which before Bun 1.5
   * wakes the process every second while any connection is open. Default `true`; `false`
   * keeps every connection on the runtime's socket (tests of that path).
   */
  readonly takeOver?: boolean;
  /** Test seam: the process-wide read cap; {@link SHARED_READ_CONCURRENCY} when absent. */
  readonly readConcurrency?: number;
  /**
   * The pulse watch module (`./watch-module.ts`), started once the process
   * listens and stopped when it stops or hands over. Absent: no module.
   */
  readonly watch?: SharedWatchModule;
  /**
   * Started as the watch service (`o2b brain pulse watch`): the process
   * does not exit for idleness while it holds the module.
   */
  readonly held?: boolean;
  /**
   * Held by a detached start of the watch service (`SHARED_STAND_IN_ENV`):
   * the service's own start takes its place.
   */
  readonly standIn?: boolean;
  /**
   * One full collection, run once the process has been quiet for
   * {@link SHARED_QUIET_COLLECT_MS} after work (`Bun.gc(true)`; a test
   * passes a counter). The process starts with the runtime's repeating heap
   * timer off, which would otherwise keep a burst's heap until the next
   * allocation: measured, 76 MiB of a burst stayed for as long as it idled.
   */
  readonly collect?: () => void;
  /** Test seam: the quiet period before that collection. */
  readonly quietCollectMs?: number;
  /** Test seam: what the process waits synchronously at most between two turns of its loop. */
  readonly stretchMs?: number;
  /**
   * Release the single-instance lock: called when the process hands over,
   * drains or stops, after its address went and its watch module stopped and
   * before its calls ended. The watch service's process that hands over
   * because a call hangs keeps the module. May be called more than once.
   */
  readonly releaseLock?: () => void;
}

/** One open connection, as the status request lists it. */
export interface SharedConnectionStatus {
  readonly id: string;
  readonly scope: string;
  readonly harness: string | null;
  readonly cwd: string;
  readonly since: string;
  /** How the connection is carried: a taken-over descriptor or the runtime's socket. */
  readonly transport: "descriptor" | "socket";
  /**
   * The session's stamp (`sessionKey` of its id, never the id), as a writer
   * of this connection stamps its records; `null` when it names none.
   */
  readonly session: string | null;
  /** Whether a session start was already told this process is older than the install. */
  readonly told: boolean;
}

/** One refused hello, as the status request lists it. */
export interface SharedRefusalRecord {
  readonly at: string;
  readonly reason: SharedRefusal;
  readonly message: string;
}

/** How many refusals the status keeps. */
const REFUSALS_KEPT = 5;

export interface SharedStatus {
  readonly o2b_status: 1;
  readonly pid: number;
  /** Held by the watch service's start: no idle exit. */
  readonly held: boolean;
  /** Held by a detached start that the service's own start replaces. */
  readonly stand_in: boolean;
  /** Stopped accepting for a newer process; exits after its last connection. */
  readonly handed_over: boolean;
  readonly watch: WatchModuleState | null;
  readonly version: string;
  readonly root: string;
  readonly config: string;
  /** The socket it answers on: its key's, or its own after a hand-over. */
  readonly socket: string;
  readonly started_at: string;
  readonly idle_exit_s: number;
  readonly draining: boolean;
  readonly served_total: number;
  readonly refused_total: number;
  /** The last refusals, oldest first: why sessions run servers of their own. */
  readonly refusals: readonly SharedRefusalRecord[];
  readonly connections: readonly SharedConnectionStatus[];
}

/**
 * How the process stopped serving: idle with no connection, drained, or
 * handed over to another process and then left by its last connection.
 */
export type SharedServerEnd = "idle" | "drained" | "handed-over";

/** What a `handover` control request answers. */
export interface SharedHandover {
  readonly o2b_handover: true;
  readonly pid: number;
  readonly version: string;
  /** Whether the watch module ran here and was stopped for the newer process. */
  readonly watch: "stopped" | "off";
  /** Sessions this process keeps serving until they end. */
  readonly connections: number;
}

export interface SharedServerHandle {
  /** Resolves when the process stops serving: by idle exit or a drain. */
  readonly done: Promise<SharedServerEnd>;
  status(): SharedStatus;
  /** Stop accepting, let every connection finish its in-flight requests, stop. */
  drain(): Promise<DrainOutcome>;
  /**
   * Stop accepting, release the lock and the watch module for a newer
   * process, keep serving the open connections, and stop after the last. Also
   * takes the module from a process that handed over by itself and kept it.
   */
  handOver(): Promise<SharedHandover>;
}

interface LiveConnection {
  readonly context: ConnectionContext;
  readonly launch: ServedLaunch;
  readonly since: string;
  readonly channel: ConnectionChannel;
  /** The session's stamp, `null` when it names none (see {@link SharedConnectionStatus}). */
  readonly session: string | null;
  told: boolean;
  handle: StdioTransportHandle | null;
}

/**
 * The only line this side has to say, then the connection ends. A pipe of
 * Windows has no half that could end, so there it is closed once the line is
 * out; a peer that waits for the end would wait for good.
 */
function sayLast(socket: Socket, answer: object): void {
  const line = `${JSON.stringify(answer)}\n`;
  if (process.platform === "win32") socket.end(line, () => socket.destroy());
  else socket.end(line);
}

/** A refusal line, then the connection ends. */
function refuse(socket: Socket, reason: SharedRefusal, message: string): void {
  sayLast(socket, { o2b_refused: reason, message });
}

/** Read one line (the hello) from a fresh socket; the rest of the chunk is handed back. */
function readFirstLine(socket: Socket): Promise<{ line: string; rest: Buffer } | null> {
  return new Promise((resolveLine) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => finish(null), SHARED_HELLO_TIMEOUT_MS);
    const finish = (result: { line: string; rest: Buffer } | null): void => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("end", onEnd);
      socket.off("error", onEnd);
      if (result === null) socket.destroy();
      else socket.pause();
      resolveLine(result);
    };
    const onEnd = (): void => finish(null);
    const onData = (chunk: Buffer): void => {
      chunks.push(chunk);
      size += chunk.length;
      const all = Buffer.concat(chunks);
      const newline = all.indexOf(0x0a);
      if (newline >= 0) {
        finish({
          line: all.subarray(0, newline).toString("utf8"),
          rest: all.subarray(newline + 1),
        });
      } else if (size > SHARED_HELLO_MAX_BYTES) {
        finish(null);
      }
    };
    socket.on("data", onData);
    socket.on("end", onEnd);
    socket.on("error", onEnd);
  });
}

/** Whether `path` reads the same in every folder and on every drive. */
function wholePath(path: string, platform: string): boolean {
  return platform === "win32" ? wholeWindowsPath(path) : isAbsolute(path);
}

/**
 * Why a connection's environment cannot share this process, or `null`: a
 * process-wide variable that differs (absent and empty count as equal), a
 * relative process-wide path, or a variable no connection may bring.
 */
export function environmentProblem(
  connection: Readonly<Record<string, string | undefined>>,
  own: Readonly<Record<string, string | undefined>>,
  platform: string = process.platform,
): string | null {
  // The system finds a variable whatever its letters' case, and so does this.
  const spelled = (name: string): string => (platform === "win32" ? name.toUpperCase() : name);
  const read = (env: Readonly<Record<string, string | undefined>>) =>
    new Map(Object.entries(env).map(([name, value]) => [spelled(name), value ?? ""]));
  const theirs = read(connection);
  const ours = read(own);
  // `HOME` on Windows is a shell's own, often in that shell's form of a path;
  // the home folder there is `USERPROFILE`.
  const counts = (name: string): boolean => platform !== "win32" || name !== "HOME";
  const names = new Set(PROCESS_WIDE_ENV.filter(counts).map(spelled));
  for (const name of [...theirs.keys(), ...ours.keys()]) {
    if (PROCESS_WIDE_ENV_PREFIXES.some((prefix) => name.startsWith(prefix))) names.add(name);
  }
  const differ = [...names].filter((name) => (theirs.get(name) ?? "") !== (ours.get(name) ?? ""));
  if (differ.length > 0) {
    return `process-wide variables differ from this server's: ${differ.toSorted().join(", ")}`;
  }
  const relative = PROCESS_WIDE_PATH_ENV.filter(counts).filter((name) => {
    const value = theirs.get(name) ?? "";
    return value !== "" && !wholePath(value, platform);
  });
  if (relative.length > 0) return `process-wide paths are relative: ${relative.join(", ")}`;
  const brought = PROCESS_PRIVATE_ENV.filter((name) => (theirs.get(name) ?? "") !== "");
  if (brought.length > 0) return `the session carries ${brought.join(", ")}`;
  return null;
}

/**
 * `argv` with the value of every path flag made absolute against `cwd`. The
 * tilde `--vault` starts with is the home folder, as the flag parser of a
 * process of its own reads it, and a blank value stays one for the parser
 * to refuse.
 */
export function absolutePathFlags(argv: readonly string[], cwd: string): string[] {
  const absolute = (flag: string, value: string): string =>
    value.trim() === ""
      ? value
      : resolve(cwd, flag === "--vault" ? expandTilde(value, process.platform, homedir()) : value);
  const out: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const word = argv[i] ?? "";
    const eq = word.indexOf("=");
    const flag = eq > 0 ? word.slice(0, eq) : word;
    if (PATH_FLAGS.includes(flag) && eq > 0) {
      out.push(`${flag}=${absolute(flag, word.slice(eq + 1))}`);
    } else if (PATH_FLAGS.includes(word) && i + 1 < argv.length) {
      out.push(word, absolute(word, argv[i + 1] ?? ""));
      i += 1;
    } else {
      out.push(word);
    }
  }
  return out;
}

/**
 * Listen on `opts.socketPath` and serve. The caller holds the
 * single-instance lock and has removed a stale socket file.
 */
export async function startSharedServer(opts: SharedServerOptions): Promise<SharedServerHandle> {
  const assembly = requireAssembly(opts.assembly, TRANSPORT_NAME.shared);
  installConnectionScopedProcess();
  const libc = opts.takeOver === false ? null : await loadLibc();
  const startedAt = new Date().toISOString();
  // One thread answers every session: what it waits for synchronously shares
  // one short allowance between two turns of its event loop.
  const disarmStretch = armSynchronousStretch(opts.stretchMs);
  const unboundWaits = boundCommandWaits({
    run: spendingSynchronousCommand,
    longest: synchronousWaitLimitMs,
  });
  const disarmWaits = (): void => {
    unboundWaits();
    disarmStretch();
  };
  const writeGate = new WriteGate(eventLoopTurn);
  const readSlots = new ReadSlots(opts.readConcurrency ?? SHARED_READ_CONCURRENCY);
  const live = new Map<string, LiveConnection>();
  let pending = 0;
  let sequence = 0;
  let servedTotal = 0;
  let refusedTotal = 0;
  const refusals: SharedRefusalRecord[] = [];
  const noteRefusal = (reason: SharedRefusal, message: string): void => {
    refusedTotal += 1;
    refusals.push({ at: new Date().toISOString(), reason, message });
    if (refusals.length > REFUSALS_KEPT) refusals.shift();
  };
  let draining = false;
  const refreshingVaults = new Set<string>();
  const setTimer =
    opts.setTimer ??
    ((fn: () => void, ms: number) => {
      const timer = setTimeout(fn, ms);
      return { cancel: () => clearTimeout(timer) };
    });

  // One collection after work: a timer armed at the end of each request,
  // pushed back by the next, gone once it ran.
  let quietTimer: { cancel(): void } | null = null;
  const collect = opts.collect ?? (() => Bun.gc(true));
  const afterWork = (): void => {
    quietTimer?.cancel();
    quietTimer = setTimer(() => {
      quietTimer = null;
      collect();
    }, opts.quietCollectMs ?? SHARED_QUIET_COLLECT_MS);
  };

  let finish!: (how: SharedServerEnd) => void;
  const done = new Promise<SharedServerEnd>((resolveDone) => {
    finish = resolveDone;
  });
  void done.then(disarmWaits);

  let handedOver = false;
  let idleTimer: { cancel(): void } | null = null;
  const armIdle = (): void => {
    idleTimer?.cancel();
    idleTimer = null;
    if (handedOver) {
      // Handed over: the last connection ending is the end.
      if (live.size === 0 && pending === 0) void stop("handed-over");
      return;
    }
    if (draining || live.size > 0 || pending > 0) return;
    // Held by the watch service's start: it runs until stopped.
    if (opts.held === true) return;
    idleTimer = setTimer(() => {
      if (live.size > 0 || pending > 0 || draining) return;
      opts.log(
        `server: idle for ${Math.round(opts.idleExitMs / 1000)} s with no connection, exiting`,
      );
      void stop("idle");
    }, opts.idleExitMs);
  };

  const server: Server = createServer({ allowHalfOpen: true }, (socket) => {
    pending += 1;
    idleTimer?.cancel();
    idleTimer = null;
    socket.on("error", () => {
      // A peer that went away mid-write: its connection ends below.
    });
    void serveConnection(socket).finally(() => {
      pending -= 1;
      armIdle();
    });
  });

  // Published under the key's name, or its own after a hand-over
  // (`handedOverSocketPath`).
  const address = ownAddress(opts.socketPath);
  let stopped = false;
  // What a next process waits for: the watch module stops, then the lock
  // goes, so whoever takes the lock finds the store's watch claim free. One
  // stop for every way out, since a second one would not wait for the first.
  let lettingLockGo: Promise<void> | null = null;
  const letLockGo = (): Promise<void> => {
    lettingLockGo ??= (async () => {
      try {
        await opts.watch?.stop();
      } catch (error) {
        opts.log(`server: the watch module did not stop cleanly: ${(error as Error).message}`);
      } finally {
        opts.releaseLock?.();
      }
    })();
    return lettingLockGo;
  };
  // The way out of every stop but a hand-over, in the order a next process
  // relies on. The address goes first: a session that connects now starts
  // the next process instead of being welcomed by this one. Then the watch
  // module and the lock. None of them waits for a running call.
  let leaving: { readonly listenerClosed: Promise<void>; readonly left: Promise<void> } | null =
    null;
  const leave = (): NonNullable<typeof leaving> => {
    leaving ??= {
      listenerClosed: new Promise<void>((closed) => {
        if (!server.listening) closed();
        else server.close(() => closed());
      }),
      left: (async () => {
        try {
          address.remove();
        } catch {
          // Nobody answers there any more, and the next start removes it.
        }
        await letLockGo();
      })(),
    };
    return leaving;
  };
  const stop = async (how: SharedServerEnd): Promise<void> => {
    if (stopped) return;
    stopped = true;
    idleTimer?.cancel();
    quietTimer?.cancel();
    const { listenerClosed, left } = leave();
    await left;
    await listenerClosed;
    finish(how);
  };

  // A call that waited too long for its turn: the sessions go on with the
  // next process instead of waiting for a call that may never end. This one
  // hands over once. It tells the waiting calls that they were not carried out
  // and closes every connection without a running call, the others as their
  // call ends; and it does so each time a call waited too long, since a session
  // kept for a call that runs may send another one, which waits as well.
  let lettingGo = false;
  const letGoIfIdle = (connection: LiveConnection): void => {
    const { handle, channel } = connection;
    if (handle === null || handle.drain.inFlight > 0) return;
    void handle.close().finally(() => channel.close());
  };
  const turns = new WaitingCalls(SHARED_TURN_WAIT_MS, setTimer, () => {
    const first = !lettingGo;
    if (first) {
      lettingGo = true;
      handOverUnasked();
    }
    const waited = turns.dismissAll();
    if (first) {
      opts.log(
        `server: a call waited ${SHARED_TURN_WAIT_MS / 1000} s for its turn; ${waited} waiting ` +
          "call(s) answered as not carried out, sessions without a running call let go",
      );
    }
    for (const connection of live.values()) letGoIfIdle(connection);
  });

  /** Count, log and answer a refusal: the one way out for every first line not served. */
  const refused = (socket: Socket, reason: SharedRefusal, text: string): void => {
    noteRefusal(reason, text);
    opts.log(`server: refused a hello (${reason}): ${text}`);
    refuse(socket, reason, text);
  };

  const serveConnection = async (socket: Socket): Promise<void> => {
    const first = await readFirstLine(socket);
    if (first === null) return;
    let message: unknown;
    try {
      message = JSON.parse(first.line);
    } catch {
      refused(socket, SHARED_REFUSAL.malformed, "the first line is not JSON");
      return;
    }
    if (typeof message !== "object" || message === null) {
      refused(socket, SHARED_REFUSAL.malformed, "the first line is not a hello");
      return;
    }
    const record = message as Record<string, unknown>;
    if (address.door !== null && record[DOOR_FIELD] !== address.door) {
      refused(socket, SHARED_REFUSAL.door, "the first line does not carry the word of the address");
      return;
    }
    if (record["o2b_control"] === "status") {
      sayLast(socket, status());
      return;
    }
    if (record["o2b_control"] === "handover") {
      const answer = await handOver();
      sayLast(socket, answer);
      return;
    }
    if (record["o2b_control"] === "told") {
      // A session start told this session (by its stamp) that a restart
      // runs the installed version: it is told once.
      const session = record["session"];
      let marked = 0;
      for (const c of live.values()) {
        if (typeof session === "string" && c.session === session && !c.told) {
          c.told = true;
          marked += 1;
        }
      }
      sayLast(socket, { o2b_told: marked });
      return;
    }
    if (record["o2b_control"] === "drain") {
      sayLast(socket, { o2b_draining: true, connections: live.size });
      void drain();
      return;
    }
    if (record["o2b_hello"] !== 1) {
      refused(socket, SHARED_REFUSAL.malformed, "the first line is not a hello");
      return;
    }
    await serveHello(socket, record, first.rest);
  };

  const serveHello = async (
    socket: Socket,
    hello: Record<string, unknown>,
    rest: Buffer,
  ): Promise<void> => {
    if (draining || stopped) {
      return refused(socket, SHARED_REFUSAL.draining, "the shared server is draining");
    }
    if (handedOver) {
      return refused(
        socket,
        SHARED_REFUSAL.draining,
        "the shared server handed over to a newer one",
      );
    }
    if (hello["protocol"] !== SHARED_PROTOCOL) {
      return refused(
        socket,
        SHARED_REFUSAL.protocol,
        `hello protocol ${JSON.stringify(hello["protocol"])} is not ${SHARED_PROTOCOL}`,
      );
    }
    if (hello["version"] !== opts.version) {
      return refused(
        socket,
        SHARED_REFUSAL.version,
        `the launcher is version ${JSON.stringify(hello["version"])}, this server ${opts.version}`,
      );
    }
    if (hello["root"] !== opts.root) {
      return refused(socket, SHARED_REFUSAL.root, `the launcher's code root is not ${opts.root}`);
    }
    const argv = hello["argv"];
    const cwd = hello["cwd"];
    const env = hello["env"];
    if (
      !Array.isArray(argv) ||
      !argv.every((word) => typeof word === "string") ||
      typeof cwd !== "string" ||
      !wholePath(cwd, process.platform) ||
      typeof env !== "object" ||
      env === null ||
      Array.isArray(env)
    ) {
      return refused(
        socket,
        SHARED_REFUSAL.malformed,
        "the hello lacks argv, an absolute cwd or env",
      );
    }
    const context = connectionFrom(`c${++sequence}`, env as Record<string, unknown>, cwd);
    const problem =
      environmentProblem(context.env, opts.ownEnv) ??
      surroundingsProblem(hello["surroundings"], opts.surroundings);
    if (problem !== null) return refused(socket, SHARED_REFUSAL.environment, problem);
    let launchText = "";
    let launch: McpLaunch | number;
    try {
      launch = await runInConnection(context, () =>
        opts.resolveLaunch(absolutePathFlags(argv as string[], cwd), (text) => {
          launchText += text;
        }),
      );
    } catch (exc) {
      return refused(socket, SHARED_REFUSAL.launch, (exc as Error).message);
    }
    if (typeof launch === "number") {
      return refused(
        socket,
        SHARED_REFUSAL.launch,
        launchText.trim() || `o2b mcp would exit ${launch}`,
      );
    }
    if (launch.kind !== "serve" || launch.transport !== "stdio") {
      return refused(
        socket,
        SHARED_REFUSAL.notShareable,
        "only a stdio server is served by the shared server",
      );
    }
    if (resolve(launch.config) !== resolve(opts.configPath)) {
      return refused(
        socket,
        SHARED_REFUSAL.config,
        `the launcher's config is not ${opts.configPath}`,
      );
    }
    // The launch was resolved after an await: a drain, a stop or a hand-over
    // that came meanwhile still keeps this session out.
    if (draining || stopped || handedOver) {
      return refused(
        socket,
        SHARED_REFUSAL.draining,
        "the shared server stopped accepting sessions",
      );
    }
    const served = launch;
    // From here the connection is the session's: taken over as a plain
    // descriptor where possible (no runtime timer while it idles), else
    // left on the runtime's socket.
    const channel =
      takeOverSocket(socket, libc, rest) ?? socketChannel(socket, rest, address.door !== null);
    const send = (frame: object): void => {
      if (!channel.output.writableEnded) {
        writeFrame(channel.output, frame as Parameters<typeof writeFrame>[1]);
      }
    };
    let mcp: McpEndpoint;
    try {
      mcp = runInConnection(context, () =>
        opts.makeServer !== undefined
          ? opts.makeServer(served, send)
          : assembly.createServer(
              { vault: served.vault, configPath: served.config, repoRoot: served.repoRoot },
              {
                scope: served.scope,
                readOnly: served.readOnly,
                serverName: served.serverName,
                capabilityWindow: served.capabilityWindow,
                hostTarget: served.hostTarget,
                harness: served.harness,
                workspaceDir: served.workspaceDir,
                keepsOutdatedMark: true,
              },
              { sendNotification: send, reach: STDIO_TRANSPORT_REACH },
            ),
      );
    } catch (exc) {
      const text = (exc as Error).message;
      noteRefusal(SHARED_REFUSAL.launch, text);
      opts.log(`server: refused a hello (${SHARED_REFUSAL.launch}): ${text}`);
      channel.output.write(
        `${JSON.stringify({ o2b_refused: SHARED_REFUSAL.launch, message: text })}\n`,
      );
      channel.close();
      return;
    }

    const connection: LiveConnection = {
      context,
      launch: served,
      since: new Date().toISOString(),
      channel,
      session: writerSessionKey({ env: context.env, harness: served.harness ?? null }),
      told: false,
      handle: null,
    };
    live.set(context.id, connection);
    servedTotal += 1;
    opts.log(
      `${context.id}: open, scope ${served.scope}, harness ${served.harness ?? "-"}, cwd ${cwd}, ${channel.kind}`,
    );
    channel.output.write(
      `${JSON.stringify({ o2b_welcome: 1, connection: context.id, pid: process.pid })}\n`,
    );

    try {
      await serveStdio(
        assembly,
        { vault: served.vault, configPath: served.config, repoRoot: served.repoRoot },
        {
          stdin: channel.input,
          stdout: channel.output,
          server: mcp,
          writeGate,
          readSlots,
          turns,
          withinRequest: (fn) => {
            const ran = runInConnection(context, fn);
            const settled = (): void => {
              afterWork();
              // Once the answer is written and the request's window closed.
              if (lettingGo) setImmediate(() => letGoIfIdle(connection));
            };
            void Promise.resolve(ran).then(settled, settled);
            return ran;
          },
          onStart: (handle) => {
            connection.handle = handle;
          },
          afterFirstToolsList: () => {
            const refresh = opts.onFirstToolsList;
            const key = served.vault;
            if (refresh === undefined || served.scope !== "full" || key === null) return;
            // A session that only reads leaves the refresh to the next one that writes.
            if (served.readOnly) return;
            if (refreshingVaults.has(key)) {
              opts.log(`${context.id}: vault refresh skipped, another session's runs`);
              return;
            }
            refreshingVaults.add(key);
            const settled = (): void => {
              refreshingVaults.delete(key);
            };
            try {
              void Promise.resolve(runInConnection(context, () => refresh(served))).then(
                settled,
                settled,
              );
            } catch {
              settled();
            }
          },
        },
      );
    } catch (exc) {
      opts.log(`${context.id}: loop ended by an error: ${(exc as Error).message}`);
    } finally {
      live.delete(context.id);
      channel.close();
      opts.log(`${context.id}: closed`);
    }
  };

  const status = (): SharedStatus => ({
    o2b_status: 1,
    pid: process.pid,
    held: opts.held === true,
    stand_in: opts.held === true && opts.standIn === true,
    handed_over: handedOver,
    watch: opts.watch?.state() ?? null,
    version: opts.version,
    root: opts.root,
    config: opts.configPath,
    socket: address.path(),
    started_at: startedAt,
    idle_exit_s: Math.round(opts.idleExitMs / 1000),
    draining,
    served_total: servedTotal,
    refused_total: refusedTotal,
    refusals: [...refusals],
    connections: [...live.values()].map((c) => ({
      id: c.context.id,
      scope: c.launch.scope,
      harness: c.launch.harness ?? null,
      cwd: c.context.cwd,
      since: c.since,
      transport: c.channel.kind,
      session: c.session,
      told: c.told,
    })),
  });

  // The first step of a hand-over.
  const stopAccepting = (): void => {
    handedOver = true;
    idleTimer?.cancel();
    idleTimer = null;
    // No new session: the newer process takes them, under the key's
    // name. The listener moves to a name of its own, where it answers
    // control requests (status, drain, told) and refuses every hello, so
    // a session start and `o2b doctor` still find a session it serves.
    // The file moves only while it is still the one this process bound;
    // where it cannot (replaced, or the new name too long to bind), the
    // listener closes as before.
    if (!address.moveTo(handedOverSocketPath(opts.socketPath, process.pid))) {
      if (server.listening) server.close();
      try {
        address.remove();
      } catch {
        // already gone
      }
    }
  };

  let handing: Promise<SharedHandover> | null = null;
  const handOver = (): Promise<SharedHandover> => {
    handing ??= (async () => {
      if (!handedOver) stopAccepting();
      const watchWasOn = opts.watch?.state().state === "on";
      await letLockGo();
      opts.log(
        `server: handed over (watch module ${watchWasOn ? "stopped" : "off"}); serving ${live.size} session(s) until they end`,
      );
      return {
        o2b_handover: true as const,
        pid: process.pid,
        version: opts.version,
        watch: watchWasOn ? ("stopped" as const) : ("off" as const),
        connections: live.size,
      };
    })();
    return handing;
  };

  // A hand-over nobody asked for, because a call hangs. The next process is
  // one a session starts, and it leaves the watch module to the watch service.
  // The service's own process therefore keeps the module: its unit starts it
  // again only once this process ended, which the call may hold up for good.
  // It stops with the process, or when a hand-over is asked for (an update).
  const handOverUnasked = (): void => {
    const service = opts.held === true && opts.standIn !== true;
    if (!service || handedOver || draining) {
      void handOver();
      return;
    }
    stopAccepting();
    opts.releaseLock?.();
    opts.log(
      `server: handed over (watch module ${opts.watch?.state().state ?? "off"}, kept); serving ${live.size} session(s) until they end`,
    );
  };

  let drained: Promise<DrainOutcome> | null = null;
  const drain = (): Promise<DrainOutcome> => {
    drained ??= (async () => {
      draining = true;
      idleTimer?.cancel();
      const started = Date.now();
      opts.log(`server: draining ${live.size} connection(s)`);
      // Its calls may take the whole deadline; the next process does not wait.
      void leave();
      const outcomes = await Promise.all(
        [...live.values()].map(async (c) => {
          try {
            return (await c.handle?.close()) ?? null;
          } finally {
            c.channel.close();
          }
        }),
      );
      await stop("drained");
      const abandoned = outcomes.flatMap((o) => (o === null ? [] : [...o.abandoned]));
      const deadline = outcomes.reduce((most, o) => Math.max(most, o?.deadline_ms ?? 0), 0);
      return {
        state: abandoned.length > 0 ? DRAIN_STATE.deadlineExpired : DRAIN_STATE.drained,
        waited_ms: Date.now() - started,
        deadline_ms: deadline,
        abandoned,
      };
    })();
    return drained;
  };

  try {
    await new Promise<void>((listening, failed) => {
      server.once("error", failed);
      server.listen(address.listensOn, () => {
        server.off("error", failed);
        listening();
      });
    });
    address.publish();
  } catch (error) {
    // Nobody would find it, and it would hold the lock.
    if (server.listening) server.close();
    disarmWaits();
    throw new SharedAddressError((error as Error).message, { cause: error });
  }
  opts.log(
    `server: listening on ${opts.socketPath} (pid ${process.pid}, version ${opts.version}, config ${opts.configPath})`,
  );
  armIdle();
  if (opts.watch !== undefined) {
    // A held module that cannot run ends the start (the caller's
    // configuration exit); an auto module that does not start only says why.
    await opts.watch.start();
  }

  return { done, status, drain, handOver };
}
