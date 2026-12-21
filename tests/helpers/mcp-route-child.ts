/**
 * The child process one MCP route load measurement spawns: start a local
 * server over the copied fixture and call one tool.
 */
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { MCPServer } from "../../src/mcp/server.ts";

const payload = JSON.parse(await Bun.stdin.text()) as {
  readonly vault: string;
  readonly configPath: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
};
process.env["OPEN_SECOND_BRAIN_CONFIG"] = payload.configPath;
const server = new MCPServer(
  { vault: payload.vault, configPath: payload.configPath },
  { reach: TRANSPORT_REACH.local },
);
await server.handleRequest({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name: payload.name, arguments: payload.args },
});
