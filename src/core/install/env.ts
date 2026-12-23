/**
 * The `InstallEnv` every adapter on a run is handed, built once.
 *
 * `InstallEnv` is documented as the complete description of a run, and
 * building it was private to the `o2b install` verb. The MCP `hosts`
 * view answers the same question over the same adapters, and a second
 * env builder would be a second answer to "which machine is being
 * verified" - the split this constructor's own docblock in the CLI was
 * written to close, one surface over.
 *
 * Core rather than CLI because both callers need it and core is the
 * layer they share; nothing here writes to stdout or exits.
 */

import { callerCwd } from "../runtime/connection-context.ts";
import { homedir } from "node:os";

import { discoverConfig } from "../config.ts";
import { requirePolicyOperations } from "../paths/index.ts";
import { installOrigin } from "./origin.ts";
import type { InstallBlockReader, InstallEnv } from "./types.ts";

/**
 * Why a run with no vault refuses instead of verifying.
 *
 * `verify()` reads the per-vault sidecar manifest, so with an unset
 * vault every adapter reports `not-installed` off a bogus path and the
 * operator is told ten runtimes are absent when the real condition is
 * that nothing was configured. Named here rather than in each surface
 * so the CLI's usage error and the MCP refusal say the same sentence.
 */
export const VAULT_NOT_CONFIGURED_REASON =
  "vault not configured. Pass --vault <path>, set VAULT_DIR, or run `o2b init`.";

/** What an install run needs to know before it can build its env. */
export interface InstallEnvInput {
  /** The resolved vault; the empty string when nothing resolved one. */
  readonly vault: string;
  /** The config file that parameterises the whole run. */
  readonly configPath: string;
  readonly home?: string;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly now?: Date;
  /**
   * The read of the `install:` settings, from {@link openInstallBlockReader}
   * or a policy handle; `null` for a run that asks for no setting. Required,
   * so a caller says which of the two it is.
   */
  readonly loadInstallBlockSafe: InstallBlockReader | null;
}

/** The read of the `install:` settings, from the policy door. */
export async function openInstallBlockReader(): Promise<InstallBlockReader> {
  const { openPolicy } = await import("../brain/policy/index.ts");
  const reads = await openPolicy({ vault: null, configPath: "unused" }).groups("settingReads");
  // Named where a run asks for it, so no entry reads or writes before the refusal.
  requirePolicyOperations(reads, ["loadInstallBlockSafe"], "an install environment");
  return reads.loadInstallBlockSafe;
}

/**
 * The environment adapters see.
 *
 * `OPEN_SECOND_BRAIN_CONFIG` is stamped from the resolved config path so
 * that ONE file parameterises the run: the agent name, timezone and
 * vault came from `--config` while `install_hook_timeout_seconds` and
 * `mcp_tool_profile` were read out of the machine default, and on a box
 * with both files populated `--apply` generated from one and `--check`
 * verified against the other.
 */
export function buildInstallEnv(input: InstallEnvInput): InstallEnv {
  const cfg = discoverConfig(input.configPath).data;
  const env = { ...(input.env ?? process.env) } as Record<string, string>;
  env["OPEN_SECOND_BRAIN_CONFIG"] = input.configPath;
  if (cfg["agent_name"]) env["VAULT_AGENT_NAME"] = cfg["agent_name"];
  if (cfg["timezone"]) env["VAULT_TIMEZONE"] = cfg["timezone"];
  return {
    vault: input.vault,
    home: input.home ?? homedir(),
    cwd: input.cwd ?? callerCwd(),
    env,
    now: input.now ?? new Date(),
    origin: installOrigin(),
    ...(input.loadInstallBlockSafe === null
      ? {}
      : { loadInstallBlockSafe: input.loadInstallBlockSafe }),
  };
}
