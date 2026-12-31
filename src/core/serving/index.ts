/**
 * The door of the serving host unit: what the command line and the MCP
 * transports share about serving a tool surface, without either entry unit
 * importing the other. Only light facts and string operations are reachable
 * from here: tool scopes, the drain states and their description, the
 * shared process's socket names, key and paths, the types of a
 * launch's tool window and of the fault counts, the choice of a named tool
 * profile, the JSON-RPC facts a transport frames with, and the contract
 * through which a transport is given its server operations.
 *
 * The heavy parts of the unit (the HTTP and stdio transports, the token
 * lookup, the network server in the background, the shared control channel,
 * lock, C library, listener and watch module, the host record of the
 * diagnostics) are reached through lazy
 * operations of the internal leaf files `load-transports.ts` and
 * `shared/load-shared.ts`, each a literal dynamic import at its demand
 * point, so loading this door loads none of them.
 */

export { DRAIN_DEADLINE_ENV, DRAIN_STATE, describeAbandonedRequests } from "./drain-state.ts";
export type { DrainOutcome, DrainState, InFlightRequest } from "./drain-state.ts";
export { isToolScope, TOOL_SCOPE, TOOL_SCOPES } from "./scopes.ts";
export type { ToolScope } from "./scopes.ts";
export type { McpFaultCounts, RuntimeCapabilityWindow } from "./serving-types.ts";
export {
  resolveLaunchProfile,
  resolveToolProfile,
  TOOL_PROFILES,
  toolProfileNames,
} from "./tool-profiles.ts";
export type {
  ResolvedToolProfile,
  ResolveToolProfileOptions,
  ToolProfile,
} from "./tool-profiles.ts";
export {
  configArgOf,
  configForKey,
  fnv1a64Hex,
  HANDED_OVER_SOCKET_NAME,
  forwarderBinaryOf,
  handedOverSocketPath,
  networkServerKnown,
  pathsBeside,
  privateFolder,
  serverAddress,
  SHARED_GC_TIMER_ENV,
  SHARED_SERVER_SWITCH_ENV,
  SHARED_STAND_IN_ENV,
  sharedPaths,
  sharedServerWanted,
  sharedSocketDir,
  sharedSocketKey,
  SOCKET_PATH_MAX_BYTES,
} from "./shared-socket.ts";
export type { ServerAddress, SharedPaths } from "./shared-socket.ts";
export {
  INTERNAL_ERROR,
  INVALID_PARAMS,
  INVALID_REQUEST,
  JSONRPC_VERSION,
  METHOD_NOT_FOUND,
  PARSE_ERROR,
} from "./json-rpc.ts";
export type {
  JsonRpcErrorBody,
  JsonRpcErrorCode,
  JsonRpcErrorData,
  JsonRpcNotification,
  JsonRpcRequest,
  JsonRpcResponse,
} from "./json-rpc.ts";
export {
  requireAssembly,
  TRANSPORT_NAME,
  TransportAssemblyMissingError,
} from "./transport-contract.ts";
export type {
  McpAssembly,
  McpEndpoint,
  RequestIdentity,
  TransportName,
  TransportResponses,
  TransportRuntime,
  TransportServerContext,
} from "./transport-contract.ts";
export {
  loadDiagnosticHost,
  loadHttpTransport,
  loadNetworkServer,
  loadStdioTransport,
  mcpTokenMinted,
} from "./load-transports.ts";
export type { HttpTransport } from "./load-transports.ts";
export type { HttpServerHandle } from "./http.ts";
export type {
  NetworkServerReadout,
  NetworkServerRecord,
  NetworkServiceNames,
  NetworkServiceStart,
  NetworkServiceState,
} from "./network-server.ts";
export type { TokenSourceContext } from "./token-source.ts";
export {
  findHandedOverProcesses,
  loadSharedListener,
  loadSharedLock,
  loadSharedProtocol,
  loadSharedWatchModule,
  prepareSharedFolder,
  sharedControlRequest,
} from "./shared/load-shared.ts";
export type { McpLaunch } from "./shared/launch.ts";
