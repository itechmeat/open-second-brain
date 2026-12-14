/**
 * Public MCP barrel: re-exports the MCP-owned API that callers (CLI, tests,
 * OpenClaw plugin) consume. It no longer forwards the HTTP and stdio
 * transports: they belong to the serving unit (`src/core/serving/`), which
 * its own door and lazy operations expose. It still forwards the JSON-RPC
 * facts of the serving unit and `PLACEHOLDER_AGENT_VALUES` of
 * `core/agent-identity.ts`, the pending forwards the direction test lists.
 */

export {
  PROTOCOL_VERSION,
  SERVER_NAME,
  SERVER_VERSION,
  JSONRPC_VERSION,
  PARSE_ERROR,
  INVALID_REQUEST,
  METHOD_NOT_FOUND,
  INVALID_PARAMS,
  INTERNAL_ERROR,
  MCPError,
  type JsonRpcNotification,
} from "./protocol.ts";
export {
  MCP_ASSEMBLY,
  MCPServer,
  errorResponse,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from "./server.ts";
export { buildToolTable, PLACEHOLDER_AGENT_VALUES } from "./tools.ts";
export type { ToolDefinition } from "./tool-contract.ts";
export { evaluateToolCapabilities } from "./capabilities.ts";
export { buildInstructions } from "./instructions.ts";
