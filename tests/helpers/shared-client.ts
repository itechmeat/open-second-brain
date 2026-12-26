/**
 * A test client of the shared MCP process's socket: sends the hello (or a
 * control request) and then newline-delimited JSON-RPC frames, and hands
 * back answers by id.
 */

import { connect, type Socket } from "node:net";

import { loadSharedProtocol, serverAddress } from "../../src/core/serving/index.ts";

const { inheritedFacts, SHARED_PROTOCOL } = await loadSharedProtocol();

export interface SharedTestClient {
  /** The process's one-line answer to the hello. */
  readonly reply: Record<string, unknown>;
  /** Send a request and wait for the answer with its id. */
  request(method: string, params?: unknown): Promise<Record<string, unknown>>;
  /** Send a notification (no answer). */
  notify(method: string, params?: unknown): void;
  /** End the connection's writing side and wait for the socket to close. */
  close(): Promise<void>;
  /** Frames that arrived without a pending id (notifications). */
  readonly unsolicited: Record<string, unknown>[];
}

let nextId = 1;

/** What a peer writes for the end of its input where a pipe cannot be closed in one direction. */
export const END_LINE = "\x04\n";

/** What a connection to the socket path of a key needs; throws when nobody published it. */
function addressOf(socketPath: string): { listensOn: string; door: { o2b_door?: string } } {
  const address = serverAddress(socketPath);
  if (address === null) throw new Error(`nobody published an address under ${socketPath}`);
  const { listensOn, door } = address;
  return { listensOn, door: door === null ? {} : { o2b_door: door } };
}

/** A connection that has said nothing yet, and a way to say its first line. */
export async function openSilent(
  socketPath: string,
): Promise<{ readonly socket: Socket; say(first: object): void }> {
  const { listensOn, door } = addressOf(socketPath);
  const socket = await new Promise<Socket>((ready, failed) => {
    const opened: Socket = connect(listensOn, () => ready(opened));
    opened.once("error", failed);
  });
  return {
    socket,
    say: (first) => void socket.write(`${JSON.stringify({ ...door, ...first })}\n`),
  };
}

/** Connect, send `first` as the first line, and read the one-line reply. */
export function openShared(
  socketPath: string,
  first: Record<string, unknown>,
  timeoutMs = 10_000,
): Promise<SharedTestClient> {
  return new Promise((resolveClient, reject) => {
    const { listensOn, door } = addressOf(socketPath);
    const socket: Socket = connect(listensOn);
    let buffer = "";
    let reply: Record<string, unknown> | null = null;
    const pending = new Map<unknown, (frame: Record<string, unknown>) => void>();
    const unsolicited: Record<string, unknown>[] = [];
    let closed = false;
    const closedWaiters: Array<() => void> = [];
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("no reply to the first line"));
    }, timeoutMs);
    socket.on("error", (err) => {
      if (reply === null) {
        clearTimeout(timer);
        reject(err);
      }
    });
    socket.on("close", () => {
      closed = true;
      if (reply === null) {
        clearTimeout(timer);
        reject(new Error("closed before a reply"));
      }
      for (const waiter of closedWaiters.splice(0)) waiter();
    });
    socket.on("connect", () => socket.write(`${JSON.stringify({ ...door, ...first })}\n`));
    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        if (line.trim() === "") continue;
        const frame = JSON.parse(line) as Record<string, unknown>;
        if (reply === null) {
          reply = frame;
          clearTimeout(timer);
          resolveClient(client);
          continue;
        }
        const waiter = pending.get(frame["id"]);
        if (waiter !== undefined) {
          pending.delete(frame["id"]);
          waiter(frame);
        } else {
          unsolicited.push(frame);
        }
      }
    });
    const client: SharedTestClient = {
      get reply() {
        return reply ?? {};
      },
      unsolicited,
      request(method, params) {
        const id = nextId++;
        return new Promise((answer, fail) => {
          if (closed) {
            fail(new Error("connection closed"));
            return;
          }
          pending.set(id, answer);
          socket.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params: params ?? {} })}\n`);
        });
      },
      notify(method, params) {
        socket.write(`${JSON.stringify({ jsonrpc: "2.0", method, params: params ?? {} })}\n`);
      },
      close() {
        return new Promise((done) => {
          if (closed) {
            done();
            return;
          }
          closedWaiters.push(done);
          if (door.o2b_door !== undefined) socket.write(END_LINE);
          else socket.end();
        });
      },
    };
  });
}

/** What a server of a test and the sessions it means to serve inherited. */
export const TEST_SURROUNDINGS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.keys(inheritedFacts(process.platform)).map((name) => [name, "the same"]),
);

/** A hello for this code root and version, with the given argv, folder and environment. */
export function helloFor(input: {
  readonly root: string;
  readonly version: string;
  readonly argv?: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly protocol?: number;
  readonly surroundings?: unknown;
}): Record<string, unknown> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(input.env)) {
    if (value !== undefined) env[name] = value;
  }
  return {
    o2b_hello: 1,
    protocol: input.protocol ?? SHARED_PROTOCOL,
    version: input.version,
    root: input.root,
    argv: input.argv ?? [],
    cwd: input.cwd,
    env,
    surroundings: "surroundings" in input ? input.surroundings : TEST_SURROUNDINGS,
  };
}
