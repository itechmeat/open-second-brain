/**
 * MCP / JSON-RPC 2.0 protocol constants and shared error type.
 *
 * Mirrors the constants exposed by the legacy Python `open_second_brain.mcp`
 * module so cross-runtime tooling (clients, integration tests) can re-use the
 * same JSON-RPC error codes.
 */

import { OPEN_SECOND_BRAIN_VERSION } from "../core/version.ts";
import {
  INTERNAL_ERROR,
  INVALID_PARAMS,
  INVALID_REQUEST,
  JSONRPC_VERSION,
  METHOD_NOT_FOUND,
  PARSE_ERROR,
  type JsonRpcErrorCode,
  type JsonRpcNotification,
} from "../core/serving/index.ts";

// The JSON-RPC facts live below both entry units (`core/serving/json-rpc.ts`)
// so a transport frames without loading this module; MCP code keeps
// reading them here, beside the error class and the server identity.
export {
  INTERNAL_ERROR,
  INVALID_PARAMS,
  INVALID_REQUEST,
  JSONRPC_VERSION,
  METHOD_NOT_FOUND,
  PARSE_ERROR,
};
export type { JsonRpcErrorCode, JsonRpcNotification };

export const PROTOCOL_VERSION = "2025-06-18";
export const SERVER_NAME = "open-second-brain";
export const SERVER_VERSION: string = OPEN_SECOND_BRAIN_VERSION;

/**
 * What an {@link MCPError} may carry as `data`: an object or nothing. The
 * single builder `errorResponse` merges the stable string code into it,
 * and a primitive payload would leave it no member to merge into. It is
 * `object` rather than a `Record` so the named payload interfaces the
 * refusal modules declare (argument guard, reach refusal, frozen vault)
 * are accepted without an index signature; every site passes a record.
 *
 * `object` also admits an array, which the merge would turn into numbered
 * keys, so the {@link MCPError} constructor refuses one by name. A `code`
 * member that is not a string is replaced by the JSON-RPC default.
 */
export type MCPErrorData = object;

/** An {@link MCPError} was built with an array as its `data`. */
export class MCPErrorDataArrayError extends TypeError {
  constructor() {
    super("MCPError data must be a record, not an array: wrap the list in a named member");
    this.name = "MCPErrorDataArrayError";
  }
}

/** A JSON-RPC error a handler throws, answered through `errorResponse`. */
export class MCPError extends Error {
  readonly code: JsonRpcErrorCode;
  readonly data: MCPErrorData | undefined;

  constructor(code: JsonRpcErrorCode, message: string, data?: MCPErrorData) {
    if (Array.isArray(data)) throw new MCPErrorDataArrayError();
    super(message);
    this.name = "MCPError";
    this.code = code;
    this.data = data;
  }
}
