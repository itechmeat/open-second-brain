/**
 * The portable face of the machine configuration: the plugin config read
 * from an explicit environment record and path, and the values that resolve
 * from it.
 *
 * The host reader (`core/config.ts`) reads the running process and delegates
 * here; a portable module receives the platform directories from host or
 * entry code and resolves the same config file and values with no process
 * state.
 */

import { discoverConfigAt, resolveDefaultConfigPath } from "./config-file.ts";
import { agentNameFrom, sharedNamespaceFrom } from "./config-values.ts";
import type { PlatformDirsEnv } from "./platform-dirs.ts";

/** The parsed plugin config at `configPath`, or at the path `source` resolves. */
export function pluginConfigData(
  source: PlatformDirsEnv,
  configPath?: string,
): Readonly<Record<string, string>> {
  return discoverConfigAt(configPath ?? resolveDefaultConfigPath(source)).data;
}

/** `resolveAgentName` over an explicit environment record and config path. */
export function resolveAgentNameWith(source: PlatformDirsEnv, configPath?: string): string {
  return agentNameFrom(pluginConfigData(source, configPath), source.env["VAULT_AGENT_NAME"]);
}

/** `resolveSharedNamespace` over an explicit environment record and config path. */
export function resolveSharedNamespaceWith(
  source: PlatformDirsEnv,
  configPath?: string | null,
): string | null {
  return sharedNamespaceFrom(pluginConfigData(source, configPath ?? undefined));
}
