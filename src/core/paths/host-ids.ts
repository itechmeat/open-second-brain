/**
 * The closed vocabularies of install targets and setup hosts. Defined in
 * the kernel paths module so the board, the installer and the bridge name
 * one set of host ids without importing the host layer.
 */

/** The runtimes `o2b install --target` can name, in registration order. */
export const INSTALL_TARGET_ID = Object.freeze({
  aider: "aider",
  codex: "codex",
  copilotCli: "copilot-cli",
  cursor: "cursor",
  geminiCli: "gemini-cli",
  generic: "generic",
  grok: "grok",
  kiro: "kiro",
  opencode: "opencode",
  pi: "pi",
} as const);

export type InstallTargetId = (typeof INSTALL_TARGET_ID)[keyof typeof INSTALL_TARGET_ID];

/** The installable targets, in registration order. */
export const INSTALL_TARGET_IDS: ReadonlyArray<InstallTargetId> = Object.freeze([
  INSTALL_TARGET_ID.aider,
  INSTALL_TARGET_ID.codex,
  INSTALL_TARGET_ID.copilotCli,
  INSTALL_TARGET_ID.cursor,
  INSTALL_TARGET_ID.geminiCli,
  INSTALL_TARGET_ID.generic,
  INSTALL_TARGET_ID.grok,
  INSTALL_TARGET_ID.kiro,
  INSTALL_TARGET_ID.opencode,
  INSTALL_TARGET_ID.pi,
]);

export function isInstallTargetId(value: unknown): value is InstallTargetId {
  return typeof value === "string" && (INSTALL_TARGET_IDS as ReadonlyArray<string>).includes(value);
}

/** The four plugin hosts that setup names beyond the install targets. */
export const PLUGIN_HOST_ID = Object.freeze({
  claudeCode: "claude-code",
  hermes: "hermes",
  openclaw: "openclaw",
  zcode: "zcode",
} as const);

export type PluginHostId = (typeof PLUGIN_HOST_ID)[keyof typeof PLUGIN_HOST_ID];

export const PLUGIN_HOST_IDS: ReadonlyArray<PluginHostId> = Object.freeze([
  PLUGIN_HOST_ID.claudeCode,
  PLUGIN_HOST_ID.hermes,
  PLUGIN_HOST_ID.openclaw,
  PLUGIN_HOST_ID.zcode,
]);

/** Every host id setup names: install targets and plugin hosts. */
export const SETUP_HOST_ID = Object.freeze({ ...INSTALL_TARGET_ID, ...PLUGIN_HOST_ID });

export type SetupHostId = (typeof SETUP_HOST_ID)[keyof typeof SETUP_HOST_ID];

export const SETUP_HOST_IDS: ReadonlyArray<SetupHostId> = Object.freeze([
  ...INSTALL_TARGET_IDS,
  ...PLUGIN_HOST_IDS,
]);
