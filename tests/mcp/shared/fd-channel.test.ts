/**
 * The descriptor channel (`src/core/serving/shared/fd-channel.ts`): a connection the
 * shared MCP process accepted is served as a plain descriptor, so an idle
 * open session does not wake the process, and it carries bytes exactly as a
 * socket does: large frames under backpressure, a half-close each way, a
 * peer that goes away, and the descriptor closed once at the end.
 *
 * Real sockets in folders the test owns; the one real process (the wakeup
 * count) is started and ended by its pid here.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";

import {
  socketChannel,
  socketDescriptor,
  takeOverSocket,
  untilEndLine,
  withoutAskLines,
  type ConnectionChannel,
} from "../../../src/core/serving/shared/fd-channel.ts";
import { loadLibc } from "../../../src/core/serving/shared/libc.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const posix = process.platform !== "win32";
const servers: Server[] = [];
const clients: Socket[] = [];
const children: Array<ReturnType<typeof Bun.spawn>> = [];

afterEach(async () => {
  for (const c of clients.splice(0)) c.destroy();
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((d) => s.close(() => d()))));
  for (const child of children.splice(0)) {
    child.kill("SIGKILL");
    // oxlint-disable-next-line no-await-in-loop -- each child in turn
    await child.exited;
  }
});

/** A listener whose every accepted socket is handed to `serve` as a channel. */
async function listen(
  mode: "descriptor" | "socket",
  serve: (channel: ConnectionChannel) => void,
): Promise<string> {
  const path = join(mkTemp("o2b-fdchan-"), "s.sock");
  const libc = mode === "descriptor" ? await loadLibc() : null;
  const server = createServer({ allowHalfOpen: true }, (socket) => {
    socket.pause();
    const channel =
      takeOverSocket(socket, libc, Buffer.alloc(0)) ?? socketChannel(socket, Buffer.alloc(0));
    serve(channel);
  });
  servers.push(server);
  await new Promise<void>((ready) => server.listen(path, () => ready()));
  return path;
}

function dial(path: string): Promise<Socket> {
  return new Promise((ready, fail) => {
    const socket = connect({ path, allowHalfOpen: true });
    clients.push(socket);
    socket.once("connect", () => ready(socket));
    socket.once("error", fail);
  });
}

/** How often, and how far apart, a child's socket is dialed before it listens. */
const LISTEN_ATTEMPTS = 200;
const LISTEN_POLL_MS = 25;
/** What a dial meets before the child listens: no path yet, or a path from `bind()` before `listen()`. */
const NOT_YET_LISTENING = new Set(["ENOENT", "ECONNREFUSED"]);

/**
 * A connection to a child's socket once the child listens. The path exists
 * from the child's `bind()`, and a dial before its `listen()` is refused, so
 * readiness is a dial that connects, never the path alone. Any other error,
 * or the last attempt's, is thrown as it is.
 */
async function dialWhenListening(path: string): Promise<Socket> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- one attempt at a time
      return await dial(path);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (attempt >= LISTEN_ATTEMPTS || !NOT_YET_LISTENING.has(code)) throw error;
    }
    // oxlint-disable-next-line no-await-in-loop -- waiting for the child's listen()
    await Bun.sleep(LISTEN_POLL_MS);
  }
}

/** Everything the peer sends until its end of file. */
function readAll(socket: Socket): Promise<Buffer> {
  return new Promise((done) => {
    const chunks: Buffer[] = [];
    socket.on("data", (c: Buffer) => chunks.push(c));
    socket.on("end", () => done(Buffer.concat(chunks)));
  });
}

/** The socket inodes this process holds open (`socket:[n]`), Linux only. */
function ownSockets(): Set<string> {
  const held = new Set<string>();
  for (const name of readdirSync("/proc/self/fd")) {
    try {
      const target = readlinkSync(`/proc/self/fd/${name}`);
      if (target.startsWith("socket:")) held.add(target);
    } catch {
      // closed between the listing and the look
    }
  }
  return held;
}

describe.skipIf(process.platform !== "linux")("descriptor channel: children", () => {
  test("a child process never inherits a taken-over session's descriptor", async () => {
    const before = ownSockets();
    let taken: ConnectionChannel | null = null;
    const path = await listen("descriptor", (channel) => {
      taken = channel;
    });
    const peer = await dial(path);
    await Bun.sleep(50);
    expect(taken).not.toBeNull();
    expect(taken!.kind).toBe("descriptor");
    const session = [...ownSockets()].filter((link) => !before.has(link));
    expect(session.length).toBeGreaterThan(0);
    // What a child started by each runtime API holds open, as `readlink` names it.
    const viaBun = Bun.spawnSync({
      cmd: ["sh", "-c", 'for f in /proc/$$/fd/*; do readlink "$f"; done'],
      stdout: "pipe",
    });
    const viaNode = spawnSync("sh", ["-c", 'for f in /proc/$$/fd/*; do readlink "$f"; done'], {
      encoding: "utf8",
    });
    const inherited = [
      ...viaBun.stdout.toString().split("\n"),
      ...String(viaNode.stdout).split("\n"),
    ].filter((link) => session.includes(link));
    expect(inherited).toEqual([]);
    taken!.end();
    peer.destroy();
  });

  test("close() lets go of the descriptor once its writes are out, though the peer stays open", async () => {
    let taken: ConnectionChannel | null = null;
    const path = await listen("descriptor", (channel) => {
      taken = channel;
    });
    const peer = await dial(path);
    let text = "";
    peer.on("data", (c: Buffer) => {
      text += c.toString();
    });
    await Bun.sleep(50);
    expect(taken).not.toBeNull();
    const open = ownSockets();
    taken!.output.write("refused\n");
    taken!.close();
    // The peer keeps its own side open and goes on sending.
    peer.write("more\n");
    await Bun.sleep(200);
    expect(text).toBe("refused\n");
    const left = [...open].filter((link) => !ownSockets().has(link));
    // The process's own descriptor of the connection is gone (the peer may
    // lose its socket too, writing to a connection shut both ways), and its
    // reading side has ended, so nothing more is buffered.
    expect(left.length).toBeGreaterThanOrEqual(1);
    const ended = await new Promise<boolean>((done) => {
      taken!.input.on("end", () => done(true));
      taken!.input.resume();
      setTimeout(() => done(false), 500);
    });
    expect(ended).toBe(true);
    peer.destroy();
  });
});

describe("an input that ends with a line of its own", () => {
  const TEXT = '{"id":1}\n{"id":2}\n';
  const read = (pieces: readonly string[]): { text: string; ended: boolean } => {
    const next = untilEndLine();
    let text = "";
    for (const piece of pieces) {
      const { pass, ended } = next(Buffer.from(piece));
      text += pass.toString();
      if (ended) return { text, ended };
    }
    return { text, ended: false };
  };

  test("ends there, wherever the pieces are cut", () => {
    const whole = `${TEXT}\x04\n`;
    for (let first = 0; first <= whole.length; first += 1) {
      for (let second = first; second <= whole.length; second += 1) {
        const pieces = [whole.slice(0, first), whole.slice(first, second), whole.slice(second)];
        expect([first, second, read(pieces)]).toEqual([first, second, { text: TEXT, ended: true }]);
      }
    }
  });

  test("ends at once when nothing came before", () => {
    expect(read(["\x04\n"])).toEqual({ text: "", ended: true });
  });

  test("goes on at a line that only holds the byte among others", () => {
    for (const line of ["\x04x\n", "x\x04\n", " \x04\n", "\x04\x04\n"]) {
      expect(read([...line, ..."y\n"])).toEqual({ text: `${line}y\n`, ended: false });
    }
  });
});

describe("the lines that ask are taken out of an input", () => {
  const ASK = "\x05";

  /** What passes of `text` cut into pieces of `size`, and how many questions were heard. */
  function passed(text: string, size: number): { text: string; asked: number } {
    let asked = 0;
    const lines = withoutAskLines(() => (asked += 1));
    const all = Buffer.from(text);
    const out: Buffer[] = [];
    for (let at = 0; at < all.length; at += size) out.push(lines(all.subarray(at, at + size)));
    return { text: Buffer.concat(out).toString(), asked };
  }
  test.each([
    ["alone", `${ASK}\n`, "", 1],
    ["before a frame", `${ASK}\n{"id":1}\n`, '{"id":1}\n', 1],
    ["between frames", `{"id":1}\n${ASK}\n{"id":2}\n`, '{"id":1}\n{"id":2}\n', 1],
    ["twice in a row", `{}\n${ASK}\n${ASK}\n{}\n`, "{}\n{}\n", 2],
    ["inside a line it is no question", `a${ASK}\nb\n`, `a${ASK}\nb\n`, 0],
    ["with more on its line it is none", `\n${ASK}a\n${ASK}\n`, `\n${ASK}a\n`, 1],
  ])("%s, in pieces of every size", (_, text, rest, asked) => {
    for (let size = 1; size <= text.length; size += 1) {
      expect(passed(text, size)).toEqual({ text: rest, asked });
    }
  });

  test.skipIf(!posix).each(["descriptor", "socket"] as const)(
    "a %s channel replies to each at once, beside the frames, whoever reads them",
    async (mode) => {
      const path = await listen(mode, (channel) => {
        // The one that serves reads nothing yet, as behind a call that takes long.
        setTimeout(() => {
          channel.input.on("data", (frame: Buffer) => channel.output.write(frame));
          channel.input.on("end", () => channel.end());
        }, 300);
      });
      const client = connect({ path, allowHalfOpen: true });
      clients.push(client);
      const read: string[] = [];
      client.on("data", (piece: Buffer) => read.push(piece.toString()));
      const ended = new Promise<void>((done) => client.once("end", () => done()));
      client.write(`{"id":1}\n${ASK}\n`);
      await Bun.sleep(150);
      expect(read.join("")).toBe("\x06\n");
      client.end(`${ASK}\n{"id":2}\n`);
      await ended;
      expect(read.join("")).toBe('\x06\n\x06\n{"id":1}\n{"id":2}\n');
    },
  );
});

describe.skipIf(!posix)("descriptor channel", () => {
  test("the runtime exposes an accepted socket's descriptor, and the channel takes it over", async () => {
    let seen: { fd: number | null; kind: string } | null = null;
    const path = join(mkTemp("o2b-fdchan-"), "s.sock");
    const libc = await loadLibc();
    expect(libc).not.toBeNull();
    const server = createServer((socket) => {
      socket.pause();
      const fd = socketDescriptor(socket);
      const channel = takeOverSocket(socket, libc, Buffer.alloc(0));
      seen = { fd, kind: channel?.kind ?? "none" };
      channel?.end();
    });
    servers.push(server);
    await new Promise<void>((ready) => server.listen(path, () => ready()));
    const peer = await dial(path);
    await readAll(peer);
    expect(seen).not.toBeNull();
    expect(typeof seen!.fd).toBe("number");
    expect(seen!.kind).toBe("descriptor");
  });

  test("eight megabytes echo intact through a peer that reads slowly", async () => {
    const path = await listen("descriptor", (channel) => {
      expect(channel.kind).toBe("descriptor");
      channel.input.on("data", (c: Buffer) => channel.output.write(c));
      channel.input.on("end", () => channel.end());
    });
    const peer = await dial(path);
    const payload = Buffer.alloc(8 * 1024 * 1024);
    for (let i = 0; i < payload.length; i += 1) payload[i] = (i * 31 + 7) & 0xff;
    // The peer reads nothing for a while, so the channel's writes meet a
    // full buffer (EAGAIN) and must retry.
    peer.pause();
    const received = readAll(peer);
    setTimeout(() => peer.resume(), 300);
    peer.end(payload);
    const echoed = await received;
    expect(echoed.length).toBe(payload.length);
    expect(echoed.equals(payload)).toBe(true);
  }, 30_000);

  test("end() lets the peer read its end of file while the peer can still send", async () => {
    let afterEnd = "";
    const gotAfterEnd = Promise.withResolvers<void>();
    const path = await listen("descriptor", (channel) => {
      channel.output.write("bye\n");
      channel.end();
      channel.input.on("data", (c: Buffer) => {
        afterEnd += c.toString();
      });
      channel.input.on("end", () => gotAfterEnd.resolve());
    });
    const peer = await dial(path);
    const text = await readAll(peer);
    expect(text.toString()).toBe("bye\n");
    peer.end("still here\n");
    await gotAfterEnd.promise;
    expect(afterEnd).toBe("still here\n");
  });

  test("a peer that goes away mid-write breaks the channel without an uncaught error", async () => {
    const faults: unknown[] = [];
    const onFault = (e: unknown): void => {
      faults.push(e);
    };
    process.on("uncaughtException", onFault);
    process.on("unhandledRejection", onFault);
    try {
      const ended = Promise.withResolvers<void>();
      const path = await listen("descriptor", (channel) => {
        const big = Buffer.alloc(4 * 1024 * 1024, 0x61);
        let writes = 0;
        const more = (): void => {
          writes += 1;
          if (writes > 6) {
            channel.end();
            ended.resolve();
            return;
          }
          channel.output.write(big, () => setTimeout(more, 20));
        };
        more();
      });
      const peer = await dial(path);
      await new Promise((d) => setTimeout(d, 30));
      peer.destroy();
      await ended.promise;
      await new Promise((d) => setTimeout(d, 50));
    } finally {
      process.off("uncaughtException", onFault);
      process.off("unhandledRejection", onFault);
    }
    expect(faults).toEqual([]);
  }, 30_000);

  test.skipIf(process.platform !== "linux")(
    "the descriptor is closed once, after both directions end",
    async () => {
      const fds: number[] = [];
      const closed = Promise.withResolvers<void>();
      const path = join(mkTemp("o2b-fdchan-"), "s.sock");
      const libc = await loadLibc();
      const server = createServer({ allowHalfOpen: true }, (socket) => {
        socket.pause();
        const before = new Set(openDescriptors());
        const channel = takeOverSocket(socket, libc, Buffer.alloc(0))!;
        const added = openDescriptors().filter((fd) => !before.has(fd));
        fds.push(...added);
        channel.input.resume();
        channel.input.on("end", () => {
          channel.end();
          setTimeout(() => closed.resolve(), 50);
        });
      });
      servers.push(server);
      await new Promise<void>((ready) => server.listen(path, () => ready()));
      const peer = await dial(path);
      const read = readAll(peer);
      peer.end();
      await read;
      await closed.promise;
      expect(fds.length).toBeGreaterThan(0);
      for (const fd of fds) expect(existsSync(`/proc/self/fd/${fd}`)).toBe(false);
    },
  );
});

/** This process's open descriptors (Linux). */
function openDescriptors(): number[] {
  return readdirSync("/proc/self/fd").map(Number);
}

/** Voluntary context switches of a process's main thread (Linux). */
function mainThreadWakes(pid: number): number {
  const status = readFileSync(`/proc/${pid}/task/${pid}/status`, "utf8");
  const line = status.split("\n").find((l) => l.startsWith("voluntary_ctxt_switches:"));
  return Number(line?.split(":")[1]?.trim() ?? "NaN");
}

// The runtime's own heap timer runs about a second after start-up work,
// whatever the socket; it is switched off in these children so the count
// shows the socket alone (`docs/mcp.md` "Shared server", "Wakeups").
async function wakesWith(mode: "descriptor" | "socket" | "ticking"): Promise<number> {
  const path = join(mkTemp("o2b-fdchan-idle-"), "s.sock");
  const child = Bun.spawn({
    cmd: [process.execPath, join(import.meta.dir, "fixtures", "idle-listener.ts"), path, mode],
    env: { ...process.env, BUN_GC_TIMER_DISABLE: "1" },
    stdout: "ignore",
    stderr: "pipe",
  });
  children.push(child);
  const peer = await dialWhenListening(path);
  const first = await new Promise<string>((done) =>
    peer.once("data", (c: Buffer) => done(c.toString())),
  );
  expect(first.trim()).toBe(mode === "ticking" ? "descriptor" : mode);
  await Bun.sleep(2000);
  const before = mainThreadWakes(child.pid);
  await Bun.sleep(6000);
  return mainThreadWakes(child.pid) - before;
}

describe.skipIf(process.platform !== "linux")("an idle open connection", () => {
  test("taken over as a descriptor, it does not wake the process; on the socket of a Bun before 1.5 it does", async () => {
    const [descriptor, ticking, socket] = await Promise.all([
      wakesWith("descriptor"),
      wakesWith("ticking"),
      wakesWith("socket"),
    ]);
    // The descriptor: none, plus at most a stray one.
    expect(descriptor).toBeLessThanOrEqual(2);
    // The same process with a one-second timer of its own: the count sees wakes.
    expect(ticking).toBeGreaterThanOrEqual(5);
    // The socket housekeeping of a Bun before 1.5 wakes once a second (and
    // once every four): about seven or more in six seconds. Bun 1.5 arms no
    // such timer for an idle connection.
    if (Bun.semver.satisfies(Bun.version, "<1.5.0")) expect(socket).toBeGreaterThanOrEqual(5);
  }, 30_000);
});
