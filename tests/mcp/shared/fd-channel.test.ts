/**
 * The descriptor channel (`src/mcp/shared/fd-channel.ts`): a connection the
 * shared MCP process accepted is served as a plain descriptor, so an idle
 * open session does not wake the process, and it carries bytes exactly as a
 * socket does: large frames under backpressure, a half-close each way, a
 * peer that goes away, and the descriptor closed once at the end.
 *
 * Real sockets in folders the test owns; the one real process (the wakeup
 * count) is started and ended by its pid here.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";

import {
  socketChannel,
  socketDescriptor,
  takeOverSocket,
  type ConnectionChannel,
} from "../../../src/mcp/shared/fd-channel.ts";
import { loadLibc } from "../../../src/mcp/shared/libc.ts";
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

/** Everything the peer sends until its end of file. */
function readAll(socket: Socket): Promise<Buffer> {
  return new Promise((done) => {
    const chunks: Buffer[] = [];
    socket.on("data", (c: Buffer) => chunks.push(c));
    socket.on("end", () => done(Buffer.concat(chunks)));
  });
}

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
async function wakesWith(mode: "descriptor" | "socket"): Promise<number> {
  const path = join(mkTemp("o2b-fdchan-idle-"), "s.sock");
  const child = Bun.spawn({
    cmd: [process.execPath, join(import.meta.dir, "fixtures", "idle-listener.ts"), path, mode],
    env: { ...process.env, BUN_GC_TIMER_DISABLE: "1" },
    stdout: "ignore",
    stderr: "pipe",
  });
  children.push(child);
  for (let i = 0; i < 200 && !existsSync(path); i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- waiting for the child's socket
    await Bun.sleep(25);
  }
  const peer = await dial(path);
  const first = await new Promise<string>((done) =>
    peer.once("data", (c: Buffer) => done(c.toString())),
  );
  expect(first.trim()).toBe(mode);
  await Bun.sleep(2000);
  const before = mainThreadWakes(child.pid);
  await Bun.sleep(6000);
  return mainThreadWakes(child.pid) - before;
}

describe.skipIf(process.platform !== "linux")("an idle open connection", () => {
  test("taken over as a descriptor, it does not wake the process; on the runtime's socket it does", async () => {
    const [descriptor, socket] = await Promise.all([wakesWith("descriptor"), wakesWith("socket")]);
    // The runtime's socket housekeeping wakes once a second (and once every
    // four): about seven or more in six seconds. The descriptor: none, plus
    // at most a stray one.
    expect(socket).toBeGreaterThanOrEqual(5);
    expect(descriptor).toBeLessThanOrEqual(2);
  }, 30_000);
});
