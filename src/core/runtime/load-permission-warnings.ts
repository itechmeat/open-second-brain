/**
 * The loaders of the files of this module that read the configuration, start
 * a program or serve one command: the writer of permission warnings first,
 * which gave the file its name, and the others beside it. Each file loads at
 * its point of use and never with the door, so a caller awaits the loader
 * and takes the name it needs.
 */

export const loadPermissionWarnings = (): Promise<
  Pick<typeof import("./permission-warnings.ts"), "permissionWarningSinkFor">
> => import("./permission-warnings.ts");

/** The `vault_path` field of a response and the host path policy behind it. */
export const loadVaultPathField = (): Promise<
  Pick<
    typeof import("./vault-path-field.ts"),
    "foldHostHome" | "hostPathReference" | "vaultPathField"
  >
> => import("./vault-path-field.ts");

/** The mode of the markdown neutralization gate of this process. */
export const loadMarkdownNeutralizeMode = (): Promise<
  Pick<typeof import("./markdown-neutralize-mode.ts"), "resolveMarkdownNeutralizeModeForProcess">
> => import("./markdown-neutralize-mode.ts");

/** The start of the agents' programs, and the end of one with all it started. */
export const loadAgentPrograms = (): Promise<
  Pick<typeof import("./run-program.ts"), "AGENT_PROGRAMS" | "endTree" | "programInvocation">
> => import("./run-program.ts");

/** The runner of the custom tasks of a dream lane. */
export const loadCustomTasks = (): Promise<
  Pick<typeof import("./custom-task-host.ts"), "createCustomTaskRunner">
> => import("./custom-task-host.ts");

/** The start of a command with a named secret in its environment. */
export const loadSecretInvocation = (): Promise<
  Pick<typeof import("./secret-invocation.ts"), "bindSecretInvocation">
> => import("./secret-invocation.ts");

/** The device's own settings and tokens that a store migration places and hands back. */
export const loadDeviceConfig = (): Promise<
  Pick<
    typeof import("./device-config.ts"),
    "handBackDeviceTokens" | "placeDeviceTokens" | "removeDeviceTokens" | "writeDeviceSettings"
  >
> => import("./device-config.ts");

/** The modes of the answer quote check of this process. */
export const loadAnswerQuoteCheckModes = (): Promise<
  Pick<typeof import("./quote-check-modes.ts"), "resolveAnswerQuoteCheckModes">
> => import("./quote-check-modes.ts");

/** Whether a launcher declared this session a child, and what a child is told of its report. */
export const loadSessionRole = (): Promise<typeof import("./session-role.ts")> =>
  import("./session-role.ts");

/** The host of the commands of the pulse board. */
export const loadPulseDispatcher = (): Promise<
  Pick<typeof import("./pulse-command.ts"), "pulseDispatcherHost">
> => import("./pulse-command.ts");
