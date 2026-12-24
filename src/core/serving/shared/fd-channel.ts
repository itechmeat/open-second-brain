/**
 * The descriptor channel: one session's connection to the shared MCP
 * process, read and written as a plain file descriptor once its hello is
 * accepted, instead of through the runtime's socket layer.
 *
 * Why (measured, `docs/mcp.md` "Shared server", "Wakeups"): while a
 * runtime before Bun 1.5 holds any connected socket of its own, its event
 * loop arms a 1 s and a 4 s timer (socket timeout housekeeping), so an idle process
 * with one open session wakes about 75 times a minute on its main thread,
 * plus the threads each wake hands work to; a listening socket alone, or
 * the same connection read as a descriptor, wakes it not at all. A
 * session idles for hours, so the shared process takes each accepted
 * connection over: it duplicates the descriptor (`dup`), lets the runtime
 * close its own socket object, and serves the duplicate with
 * `Bun.file(fd).stream()` for reading (readiness-driven, no timer) and
 * `node:fs` writes for writing.
 *
 * Writes go out with `fs.write`. The descriptor is non-blocking (the
 * runtime set it so), so a peer that reads slowly answers `EAGAIN`; the
 * write is retried with a short backoff, a timer that exists only while a
 * write is blocked. A peer that went away answers `EPIPE` or `ECONNRESET`:
 * the channel is then broken and every later write is dropped, as a
 * socket's would be. No error of the peer reaches the process as an
 * uncaught one.
 *
 * Ending: `end()` finishes the queued writes, then shuts the write
 * direction (`shutdown(SHUT_WR)`), so the peer reads its end of file while
 * this side can still read; `close()`, what the process calls once it is
 * done with the connection, does the same and then shuts both directions,
 * so the reader sees its end even while the peer keeps its own side open.
 * The descriptor is closed once, after the reader has seen its end and the
 * writer has finished, never while the reader may still poll it or a write
 * is still out.
 *
 * Where the runtime does not expose the accepted socket's descriptor, or
 * the C library cannot be reached, {@link takeOverSocket} answers `null`
 * and the connection stays on the runtime's socket: it works the same and,
 * before Bun 1.5, costs the wakeups above.
 */

import { closeSync, write as fsWrite } from "node:fs";
import type { Socket } from "node:net";
import { PassThrough, type Readable, Writable } from "node:stream";

import { SHUT_RDWR, SHUT_WR, type Libc } from "./libc.ts";

/** The longest pause between two tries of a write the peer is not reading yet. */
export const FD_WRITE_RETRY_MAX_MS = 50;

/** One connection's two directions, however they are carried. */
export interface ConnectionChannel {
  /** `"descriptor"` when taken over, `"socket"` on the runtime's socket. */
  readonly kind: "descriptor" | "socket";
  /** What the session sends, after the hello. */
  readonly input: Readable;
  /** What the process answers. */
  readonly output: Writable;
  /** Finish the queued writes, then tell the peer this side is done writing. */
  end(): void;
  /**
   * The process is done with the connection: finish the queued writes, then
   * end both directions, so its descriptor goes even while the peer keeps
   * its own side open, and nothing the peer still sends is buffered.
   */
  close(): void;
}

/** The runtime's descriptor of an accepted socket, or `null` when it does not expose one. */
export function socketDescriptor(socket: Socket): number | null {
  // Bun's `node:net` socket keeps the native socket in `_handle`, whose
  // `fd` is the descriptor (not in the typed API; pinned by
  // `tests/mcp/shared/fd-channel.test.ts`, so a runtime that drops it fails
  // a test instead of silently costing wakeups).
  // oxlint-disable-next-line no-underscore-dangle -- the runtime's own member name
  const handle = (socket as unknown as { _handle?: { fd?: unknown } })._handle;
  const fd = handle?.fd;
  return typeof fd === "number" && Number.isInteger(fd) && fd >= 0 ? fd : null;
}

/** The channel of a connection left on the runtime's socket. */
export function socketChannel(socket: Socket, rest: Buffer): ConnectionChannel {
  const input = new PassThrough();
  if (rest.length > 0) input.write(rest);
  socket.on("data", (chunk: Buffer) => input.write(chunk));
  socket.on("end", () => input.end());
  socket.on("close", () => input.end());
  socket.resume();
  return {
    kind: "socket",
    input,
    output: socket,
    end: () => {
      if (!socket.destroyed) socket.end();
    },
    close: () => {
      if (socket.destroyed) return;
      socket.end(() => socket.destroy());
    },
  };
}

/** Serve `fd` (a connected stream socket this channel now owns) as a channel. */
export function descriptorChannel(fd: number, libc: Libc, rest: Buffer): ConnectionChannel {
  const input = new PassThrough();
  if (rest.length > 0) input.write(rest);
  let readDone = false;
  let writeDone = false;
  let closed = false;
  const closeWhenDone = (): void => {
    if (!readDone || !writeDone || closed) return;
    closed = true;
    try {
      closeSync(fd);
    } catch {
      // already closed
    }
  };
  void (async () => {
    try {
      for await (const chunk of Bun.file(fd).stream()) input.write(chunk);
    } catch {
      // The peer reset the connection: its end, as a socket would report it.
    } finally {
      input.end();
      readDone = true;
      closeWhenDone();
    }
  })();

  let broken = false;
  const output = new Writable({
    write(chunk: Buffer, _encoding, done) {
      if (broken) {
        done();
        return;
      }
      let offset = 0;
      let delay = 1;
      const step = (): void => {
        fsWrite(fd, chunk, offset, chunk.length - offset, null, (error, written) => {
          if (error !== null) {
            if (error.code === "EAGAIN" || error.code === "EWOULDBLOCK") {
              setTimeout(step, delay);
              delay = Math.min(delay * 2, FD_WRITE_RETRY_MAX_MS);
              return;
            }
            // EPIPE, ECONNRESET, EBADF: the peer is gone; drop the rest.
            broken = true;
            done();
            return;
          }
          offset += written;
          delay = 1;
          if (offset < chunk.length) step();
          else done();
        });
      };
      step();
    },
    final(done) {
      if (!closed) libc.shutdown(fd, SHUT_WR);
      writeDone = true;
      closeWhenDone();
      done();
    },
  });
  // A write after `end()` is dropped, as on a socket, never thrown.
  output.on("error", () => {});
  const shutBoth = (): void => {
    if (!closed) libc.shutdown(fd, SHUT_RDWR);
  };

  return {
    kind: "descriptor",
    input,
    output,
    end: () => {
      if (!output.writableEnded) output.end();
    },
    close: () => {
      // After the last write is out (the writer's `final`), the read
      // direction is shut too: the reader sees its end of file, and the
      // descriptor closes once, after both.
      if (output.writableFinished) shutBoth();
      else output.once("finish", shutBoth);
      if (!output.writableEnded) output.end();
    },
  };
}

/**
 * Take an accepted, paused socket over as a descriptor channel: duplicate
 * its descriptor, let the runtime close its own object, and serve the
 * duplicate. `null` (the socket untouched) when the descriptor or the C
 * library is not available.
 */
export function takeOverSocket(
  socket: Socket,
  libc: Libc | null,
  rest: Buffer,
): ConnectionChannel | null {
  if (libc === null) return null;
  const fd = socketDescriptor(socket);
  if (fd === null) return null;
  const copy = libc.dup(fd);
  if (copy < 0) return null;
  // The runtime closes its descriptor and stops its socket housekeeping;
  // the duplicate keeps the connection open (closing one descriptor of two
  // sends nothing to the peer).
  socket.removeAllListeners("data");
  socket.destroy();
  return descriptorChannel(copy, libc, rest);
}
