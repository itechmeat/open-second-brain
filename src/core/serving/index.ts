/**
 * The door of the serving host unit: what the command line and the MCP
 * transports share about serving a tool surface, without either entry unit
 * importing the other. Only light facts and string operations are reachable
 * from here: tool scopes, the drain states and their description, the
 * shared process's socket names, key and paths, and the types of a
 * launch's tool window and of the fault counts.
 */

export { DRAIN_DEADLINE_ENV, DRAIN_STATE, describeAbandonedRequests } from "./drain-state.ts";
export type { DrainOutcome, DrainState, InFlightRequest } from "./drain-state.ts";
export { isToolScope, TOOL_SCOPE, TOOL_SCOPES } from "./scopes.ts";
export type { ToolScope } from "./scopes.ts";
export type { McpFaultCounts, RuntimeCapabilityWindow } from "./serving-types.ts";
export {
  configArgOf,
  configForKey,
  fnv1a64Hex,
  HANDED_OVER_SOCKET_NAME,
  handedOverSocketPath,
  pathsBeside,
  privateFolder,
  SHARED_GC_TIMER_ENV,
  SHARED_SERVER_SWITCH_ENV,
  SHARED_STAND_IN_ENV,
  sharedPaths,
  sharedSocketDir,
  sharedSocketKey,
  SOCKET_PATH_MAX_BYTES,
} from "./shared-socket.ts";
export type { SharedPaths } from "./shared-socket.ts";
