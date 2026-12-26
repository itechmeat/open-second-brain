/**
 * One control request to a shared MCP process (`./server.ts`): connect,
 * send one line, read the one-line answer. Used by `o2b mcp shared
 * status|drain|handover`, `o2b update`, `o2b doctor` and the session
 * start's notice (`./handed-over.ts`).
 */

import { connect } from "node:net";

import { DOOR_FIELD, serverAddress } from "../shared-socket.ts";

/** The answer, or `null` when nothing answers within `timeoutMs` or the answer is not JSON. */
export function controlRequest(
  socketPath: string,
  request: object,
  timeoutMs = 5000,
): Promise<Record<string, unknown> | null> {
  const address = serverAddress(socketPath);
  if (address === null) return Promise.resolve(null);
  const line = address.door === null ? request : { ...request, [DOOR_FIELD]: address.door };
  return new Promise((answer) => {
    const socket = connect(address.listensOn);
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      socket.destroy();
      answer(null);
    }, timeoutMs);
    socket.on("connect", () => socket.write(`${JSON.stringify(line)}\n`));
    socket.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    socket.on("error", () => {
      clearTimeout(timer);
      answer(null);
    });
    socket.on("close", () => {
      clearTimeout(timer);
      // Decoded as a whole: a piece may end inside a character.
      const said = Buffer.concat(chunks).toString("utf8").split("\n")[0] ?? "";
      try {
        const parsed: unknown = JSON.parse(said);
        answer(
          typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : null,
        );
      } catch {
        answer(null);
      }
    });
  });
}
