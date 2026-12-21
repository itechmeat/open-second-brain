/**
 * The child process one MCP route load measurement spawns: start a local
 * server over the copied fixture, call one tool at the captured instant
 * and print its outcome.
 */
import { setSystemTime } from "bun:test";

import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { MCPServer } from "../../src/mcp/server.ts";

const payload = JSON.parse(await Bun.stdin.text()) as {
  readonly vault: string;
  readonly configPath: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
  readonly now: string;
};
setSystemTime(new Date(payload.now));
process.env["OPEN_SECOND_BRAIN_CONFIG"] = payload.configPath;
const server = new MCPServer(
  { vault: payload.vault, configPath: payload.configPath },
  { reach: TRANSPORT_REACH.local },
);
const response = (await server.handleRequest({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name: payload.name, arguments: payload.args },
})) as {
  readonly error?: { readonly code?: unknown; readonly data?: { readonly code?: unknown } };
  readonly result?: {
    readonly isError?: boolean;
    readonly structuredContent?: { readonly code?: unknown };
  };
} | null;
// The outcome the parent holds to the captured one: whether the call
// failed, by a protocol error or a tool error, and the code it named.
const failed = response?.error !== undefined || response?.result?.isError === true;
const code = response?.error?.data?.code ?? response?.result?.structuredContent?.code ?? null;
process.stdout.write(JSON.stringify({ isError: failed, code: failed ? code : null }));
