/**
 * What a transport needs of the MCP server it carries (OpenSpec change
 * `decouple-store-and-diagnostics`, Decision 1): a structural view of one
 * server and the operations that build one and answer an error. The
 * transports (`src/core/serving/http.ts`, `src/core/serving/stdio.ts`,
 * `src/core/serving/shared/server.ts`) receive these operations from their caller
 * and import no MCP assembly, so they can sit below the entry units; the
 * real operations stay in MCP (`src/mcp/server.ts` `MCP_ASSEMBLY`) and the
 * command line supplies them where it already loads the server.
 */

import type { TransportReach } from "../paths/index.ts";
import type {
  JsonRpcErrorCode,
  JsonRpcNotification,
  JsonRpcRequest,
  JsonRpcResponse,
} from "./json-rpc.ts";

/**
 * The per-request identity a transport resolved from a credential
 * (write-side-trust, Task 7): the agent it names and how it was proven.
 */
export interface RequestIdentity {
  readonly agent: string;
  readonly via: "token" | "shared-key";
  /** Set for a token whose stored record allows reading only, never for any other caller. */
  readonly readOnly?: true;
}

/** The vault, config and checkout a server is built for. */
export interface TransportServerContext {
  /** The vault served, or `null` for a server with no vault (design D14). */
  readonly vault: string | null;
  readonly configPath?: string | null;
  readonly repoRoot?: string | null;
}

/**
 * The runtime facts a transport establishes for every server it builds,
 * set after the caller's runtime options so no option can override them.
 */
export interface TransportRuntime {
  /** How the transport writes a frame nobody asked for; absent where it cannot. */
  readonly sendNotification?: (notification: JsonRpcNotification) => void;
  /** The reach the transport established for every caller it accepts. */
  readonly reach?: TransportReach;
  /**
   * Set where one server answers clients of several projects and no request
   * says in which folder its caller works (HTTP): the folder the server was
   * started in is then no caller's.
   */
  readonly callerFolderUnknown?: true;
}

/** One server, as much of it as a transport uses. */
export interface McpEndpoint {
  readonly vault: string | null;
  readonly configPath: string | null;
  readonly reach: TransportReach;
  /** Whether a request is dispatched as a write (serialized) rather than a read. */
  classifiesWrite(request: JsonRpcRequest): boolean;
  /** Process one request or notification; `null` answers a notification. */
  handleRequest(
    request: JsonRpcRequest,
    identity?: RequestIdentity,
  ): Promise<JsonRpcResponse | null>;
}

/**
 * The operations a transport is given: build a server for a context with
 * the caller's runtime options and the transport's own facts, answer a
 * transport-level error, and answer a throw no handler mapped.
 *
 * `createServer` applies `facts` after `runtime`, so a runtime option can
 * never claim a reach or a notification channel the transport did not
 * establish.
 */
export interface McpAssembly<R extends TransportRuntime = TransportRuntime> {
  createServer(
    context: TransportServerContext,
    runtime: R | undefined,
    facts: TransportRuntime,
  ): McpEndpoint;
  errorResponse(requestId: unknown, code: JsonRpcErrorCode, message: string): JsonRpcResponse;
  internalErrorResponse(
    requestId: unknown,
    exc: unknown,
    vault: string | null,
    reach: TransportReach,
  ): JsonRpcResponse;
  /** Remember the shipped paths of the code just loaded: the first server may come much later. */
  rememberPackagePaths(): void;
}

/** The two error answers a transport builds itself. */
export type TransportResponses = Pick<McpAssembly, "errorResponse" | "internalErrorResponse">;

/** The transports that receive an {@link McpAssembly}, as their refusals name them. */
export const TRANSPORT_NAME = Object.freeze({
  http: "HTTP",
  stdio: "stdio",
  shared: "shared",
} as const);

/** One of {@link TRANSPORT_NAME}. */
export type TransportName = (typeof TRANSPORT_NAME)[keyof typeof TRANSPORT_NAME];

/** A transport was started without the server operations it must be given. */
export class TransportAssemblyMissingError extends Error {
  constructor(transport: TransportName) {
    super(`the ${transport} transport was started without its MCP server operations`);
    this.name = "TransportAssemblyMissingError";
  }
}

/** `assembly`, or a {@link TransportAssemblyMissingError} naming `transport`. */
export function requireAssembly<R extends TransportRuntime>(
  assembly: McpAssembly<R> | undefined,
  transport: TransportName,
): McpAssembly<R> {
  if (assembly === undefined) throw new TransportAssemblyMissingError(transport);
  return assembly;
}
