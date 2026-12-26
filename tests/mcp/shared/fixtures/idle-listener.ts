/**
 * A real process for `fd-channel.test.ts`: listens on `argv[2]` and echoes
 * every connection, either taken over as a descriptor (`argv[3]` =
 * `descriptor`) or left on the runtime's socket (`socket`), so the test can
 * count how often an idle process with one open connection wakes. `ticking`
 * is `descriptor` with a one-second timer: a process known to wake.
 */

import { createServer } from "node:net";

import { socketChannel, takeOverSocket } from "../../../../src/core/serving/shared/fd-channel.ts";
import { loadLibc } from "../../../../src/core/serving/shared/libc.ts";

const [path, mode] = process.argv.slice(2);
const libc = mode === "socket" ? null : await loadLibc();
if (mode === "ticking") setInterval(() => {}, 1000);
const server = createServer({ allowHalfOpen: true }, (socket) => {
  socket.pause();
  const channel =
    takeOverSocket(socket, libc, Buffer.alloc(0)) ?? socketChannel(socket, Buffer.alloc(0));
  channel.output.write(`${channel.kind}\n`);
  channel.input.on("data", (chunk: Buffer) => channel.output.write(chunk));
  channel.input.on("end", () => channel.end());
});
server.listen(path as string);
