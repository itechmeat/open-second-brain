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
import { ASK_BYTE, THERE_LINE } from "./protocol.ts";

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

/** The byte whose line ends an input. No JSON text holds it. */
const END_OF_INPUT = 0x04;
const NEWLINE = 0x0a;
const END_LINE = Buffer.from([NEWLINE, END_OF_INPUT, NEWLINE]);

/**
 * Reads pieces up to a line that holds only the byte 0x04, the end of an
 * input that comes through a pipe of Windows: such a pipe cannot be closed in
 * one direction. The line may lie in several pieces.
 */
export function untilEndLine(): (piece: Buffer) => { pass: Buffer; ended: boolean } {
  let atLineStart = true;
  let kept: Buffer = Buffer.alloc(0);
  return (piece) => {
    const all = Buffer.concat([kept, piece]);
    kept = Buffer.alloc(0);
    if (all.length === 0) return { pass: all, ended: false };
    if (atLineStart && all[0] === END_OF_INPUT) {
      if (all.length === 1) {
        kept = all;
        return { pass: Buffer.alloc(0), ended: false };
      }
      if (all[1] === NEWLINE) return { pass: Buffer.alloc(0), ended: true };
    }
    const end = all.indexOf(END_LINE);
    if (end >= 0) return { pass: all.subarray(0, end + 1), ended: true };
    let pass = all;
    if (all.length > 1 && all.at(-1) === END_OF_INPUT && all.at(-2) === NEWLINE) {
      pass = all.subarray(0, -1);
      kept = all.subarray(-1);
    }
    atLineStart = pass.at(-1) === NEWLINE;
    return { pass, ended: false };
  };
}

/**
 * Takes the lines that hold only {@link ASK_BYTE} out of an input and calls
 * `asked` for each. The line may lie in several pieces.
 */
export function withoutAskLines(asked: () => void): (piece: Buffer) => Buffer {
  let atLineStart = true;
  // The byte came at the start of a line, and what follows it did not yet.
  let kept = false;
  return (piece) => {
    if (piece.length === 0 || (!kept && !piece.includes(ASK_BYTE))) {
      if (piece.length > 0) atLineStart = piece.at(-1) === NEWLINE;
      return piece;
    }
    const all = kept ? Buffer.concat([Buffer.from([ASK_BYTE]), piece]) : piece;
    kept = false;
    const pass: Buffer[] = [];
    let from = 0;
    for (let at = all.indexOf(ASK_BYTE); at >= 0; at = all.indexOf(ASK_BYTE, at + 1)) {
      if (at === 0 ? !atLineStart : all[at - 1] !== NEWLINE) continue;
      if (at + 1 === all.length) {
        kept = true;
        pass.push(all.subarray(from, at));
        from = all.length;
      } else if (all[at + 1] === NEWLINE) {
        pass.push(all.subarray(from, at));
        from = at + 2;
        asked();
      }
    }
    pass.push(all.subarray(from));
    atLineStart = kept || all.at(-1) === NEWLINE;
    return Buffer.concat(pass);
  };
}

/** Answers a question of the forwarder, beside the frames: each write is whole lines. */
function answersAsks(output: () => Writable): (piece: Buffer) => Buffer {
  return withoutAskLines(() => {
    const to = output();
    if (!to.writableEnded) to.write(THERE_LINE);
  });
}

/**
 * The channel of a connection left on the runtime's socket. `endLine`: the
 * peer says the end of its input with a line of its own ({@link untilEndLine}).
 */
export function socketChannel(socket: Socket, rest: Buffer, endLine = false): ConnectionChannel {
  const input = new PassThrough();
  const read = endLine ? untilEndLine() : (piece: Buffer) => ({ pass: piece, ended: false });
  const lines = answersAsks(() => socket);
  const take = (piece: Buffer): void => {
    if (input.writableEnded) return;
    const { pass, ended } = read(lines(piece));
    if (pass.length > 0) input.write(pass);
    if (ended) input.end();
  };
  take(rest);
  socket.on("data", take);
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
  const lines = answersAsks(() => output);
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
  const readAll = async (): Promise<void> => {
    try {
      for await (const chunk of Bun.file(fd).stream()) {
        const pass = lines(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
        if (pass.length > 0) input.write(pass);
      }
    } catch {
      // The peer reset the connection: its end, as a socket would report it.
    } finally {
      input.end();
      readDone = true;
      closeWhenDone();
    }
  };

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
  const first = lines(rest);
  if (first.length > 0) input.write(first);
  void readAll();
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
