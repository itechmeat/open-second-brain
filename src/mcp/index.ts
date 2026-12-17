/**
 * Public MCP barrel: re-exports the MCP-owned API that callers (CLI, tests,
 * OpenClaw plugin) consume. The HTTP and stdio transports belong to the
 * serving unit (`src/core/serving/`), which its own door and lazy operations
 * expose, and the JSON-RPC facts live in that unit's door as well. This door
 * forwards no name another unit declares.
 */

export { PROTOCOL_VERSION, SERVER_NAME, SERVER_VERSION, MCPError } from "./protocol.ts";
export { MCP_ASSEMBLY, MCPServer, errorResponse } from "./server.ts";
export { buildToolTable } from "./tools.ts";
export type { ToolDefinition } from "./tool-contract.ts";
export { evaluateToolCapabilities } from "./capabilities.ts";
export { buildInstructions } from "./instructions.ts";
