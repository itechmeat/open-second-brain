/**
 * The JSON-RPC 2.0 facts a transport shares with the server it carries:
 * the protocol version, the error codes, and the shapes of a request, an
 * answer and a notification. They sit below both entry units, so a
 * transport reads and writes frames without loading the MCP server, which
 * keeps its error class and its own identity (`src/mcp/protocol.ts`).
 */

export const JSONRPC_VERSION = "2.0";

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;

/**
 * The closed set of JSON-RPC error codes this server answers with. Every
 * error response is built from one of these, so the boundary registry can
 * map each to a stable string code with a total table and no fallback.
 */
export type JsonRpcErrorCode =
  | typeof PARSE_ERROR
  | typeof INVALID_REQUEST
  | typeof METHOD_NOT_FOUND
  | typeof INVALID_PARAMS
  | typeof INTERNAL_ERROR;

/**
 * A frame the server writes without having been asked for it, addressed
 * to no request id. The transports need the shape and the server needs it
 * too, so it lives beside the codes.
 */
export interface JsonRpcNotification {
  readonly jsonrpc: string;
  readonly method: string;
  readonly params?: unknown;
}

/** One JSON-RPC request or notification as a transport received it. */
export interface JsonRpcRequest {
  readonly jsonrpc?: string;
  readonly id?: unknown;
  readonly method?: unknown;
  readonly params?: unknown;
}

/** `error.data`: the thrower's record plus the stable string code. */
export type JsonRpcErrorData = object & { readonly code: string };

/**
 * The `error` member of a JSON-RPC answer. `data` is always present and
 * always carries the string code, because the server's one error builder
 * adds it when the thrower did not.
 */
export interface JsonRpcErrorBody {
  readonly code: JsonRpcErrorCode;
  readonly message: string;
  readonly data: JsonRpcErrorData;
}

/** One JSON-RPC answer. */
export interface JsonRpcResponse {
  readonly jsonrpc: string;
  readonly id: unknown;
  readonly result?: unknown;
  readonly error?: JsonRpcErrorBody;
}
