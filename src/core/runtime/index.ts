/**
 * The door of `core/runtime`: what the other modules take of this process and
 * of the host programs around it. It exports names of seven light files: the
 * working folder and environment of a connection, the published facts of each
 * host, the base folders of this process, the liveness and the start identity
 * of a process, and the restriction of a file to its owner. Each name stands
 * in the file that declares it; names of the kernel doors are not repeated.
 *
 * The files that start a program, read the configuration or serve one command
 * do not load with it. Each loads at its point of use, through the loader of
 * its name.
 */

export {
  callerCwd,
  callerEnv,
  callerSpawnCwd,
  callerSpawnEnv,
  CONNECTION_CHECK_ENV,
  CONNECTION_CHECK_ON,
  connectionFrom,
  installConnectionScopedProcess,
  runInConnection,
  SHARED_SESSION_ONLY_ENV,
  startedForCheck,
  absoluteVaultRoot,
  currentConnection,
  boundCommandWaits,
  waitingForCommand,
} from "./connection-context.ts";
export type { ConnectionContext } from "./connection-context.ts";
export {
  codexHome,
  isSessionRuntimeId,
  resolveSessionRoots,
  resolveSessionRootsFor,
  RUNTIME_FACTS,
  SESSION_RUNTIME_ID,
  SESSION_RUNTIME_IDS,
  TOOL_CEILING_KIND,
  TOOL_CEILING_KINDS,
} from "./host-facts.ts";
export type {
  HostContext,
  HostProbeSpec,
  ResolvedSessionRoot,
  SessionRuntimeId,
  ToolCeilingKind,
} from "./host-facts.ts";
export {
  loadAgentPrograms,
  loadAnswerQuoteCheckModes,
  loadCustomTasks,
  loadDeviceConfig,
  loadMarkdownNeutralizeMode,
  loadPermissionWarnings,
  loadPulseDispatcher,
  loadSecretInvocation,
  loadSessionRole,
  loadVaultPathField,
} from "./load-permission-warnings.ts";
export { restrictToOwner } from "./owner-acl.ts";
export {
  describeBaseDir,
  processDirsEnv,
  isWindows,
  noVaultRoot,
  userBinDir,
} from "./platform-dirs.ts";
export { collectBetweenSteps, processAlive, RUNNING_PROCESS } from "./process-alive.ts";
export {
  ownAccount,
  processFacts,
  processStartIdentity,
  readProcessFacts,
  ownStartInstant,
} from "./process-identity.ts";
export type { AnswerQuoteCheckReads } from "./quote-check-modes.ts";
export type { HostPathPolicySource } from "./vault-path-field.ts";
