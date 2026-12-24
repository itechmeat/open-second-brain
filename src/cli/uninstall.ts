/**
 * Read-only uninstall planner. Mirrors `src/open_second_brain/uninstall.py`.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";

import { discoverConfig } from "../core/config.ts";
import { removeTreeSync } from "../core/fs-atomic.ts";
import { findLegacyDisciplineJobs } from "../core/discipline/legacy-jobs.ts";
import { installedIntegrations } from "../core/install/integrations.ts";
import { stateRootDir, type PlatformDirsEnv } from "../core/paths/index.ts";
import { NETWORK_SERVER_RECORD } from "../core/serving/index.ts";
import type { UninstallPlan } from "../core/types.ts";
import type { NetworkServerRemoval } from "./mcp-http.ts";

export const PLUGIN_NAME = "open-second-brain";

export const HERMES_COMMANDS: ReadonlyArray<string> = [
  `hermes mcp remove ${PLUGIN_NAME}`,
  `hermes plugins remove ${PLUGIN_NAME}`,
  "hermes gateway restart",
];

export const SAFE_CONFIG_DIR_NAMES: ReadonlySet<string> = new Set([
  "open-second-brain",
  "open_second_brain",
]);

function isSafeLocalConfigDir(target: string): readonly [boolean, string] {
  const name = basename(target);
  if (!SAFE_CONFIG_DIR_NAMES.has(name)) {
    return [
      false,
      `directory name '${name}' is not a recognized Open Second Brain config directory; refusing to remove`,
    ];
  }
  const partsLower = new Set(target.split(sep).map((p) => p.toLowerCase()));
  if (partsLower.has(".hermes") || partsLower.has("hermes")) {
    return [false, "config directory is inside a Hermes-owned path; refusing to remove"];
  }
  if (existsSync(join(target, ".git"))) {
    return [false, "config directory looks like a git repository; refusing to remove"];
  }
  return [true, ""];
}

function vaultPathFromConfig(data: Record<string, string>): string | null {
  for (const key of ["vault_path", "vault", "vault_dir", "path"]) {
    const value = data[key];
    if (value) return value;
  }
  return null;
}

function listEntries(dir: string): string[] {
  if (!existsSync(dir)) return [];
  try {
    if (!statSync(dir).isDirectory()) return [];
    return readdirSync(dir).toSorted();
  } catch {
    return [];
  }
}

export interface PlanUninstallOptions {
  readonly configPath: string;
  readonly applyLocal?: boolean;
}

export function planUninstall(opts: PlanUninstallOptions): UninstallPlan {
  const applyLocal = opts.applyLocal ?? false;
  const discovery = discoverConfig(opts.configPath);
  const cfgDir = dirname(discovery.path);
  const cfgDirExists = existsSync(cfgDir) && statSync(cfgDir).isDirectory();
  const entries = listEntries(cfgDir);
  const vaultPath = vaultPathFromConfig(discovery.data);
  const integrations = installedIntegrations(vaultPath);

  const removed: string[] = [];
  const skipped: Array<readonly [string, string]> = [];
  const errors: Array<readonly [string, string]> = [];

  if (applyLocal) {
    if (!cfgDirExists) {
      skipped.push([cfgDir, "config directory does not exist"]);
    } else {
      const [safe, reason] = isSafeLocalConfigDir(cfgDir);
      if (!safe) {
        skipped.push([cfgDir, reason]);
      } else {
        try {
          removeTreeSync(cfgDir);
          removed.push(cfgDir);
        } catch (exc) {
          errors.push([cfgDir, (exc as Error).message ?? String(exc)]);
        }
      }
    }
  }

  return {
    configPath: discovery.path,
    configExists: discovery.exists,
    configDir: cfgDir,
    configDirExists: cfgDirExists,
    configDirEntries: entries,
    vaultPath,
    applyLocal,
    hermesCommands: integrations.has("hermes") ? HERMES_COMMANDS : [],
    legacyDisciplineJobs: findLegacyDisciplineJobs(),
    removedPaths: removed,
    skippedPaths: skipped,
    errors,
  };
}

/**
 * The network server in the background: `--apply-local` stops it and removes
 * its files, a run without it only says so. Where the folder of those files
 * is not there, nothing about that server is loaded.
 */
export async function networkServerUninstall(
  applyLocal: boolean,
  dirs: PlatformDirsEnv,
): Promise<NetworkServerRemoval> {
  const record = join(stateRootDir(dirs), ...NETWORK_SERVER_RECORD);
  if (!existsSync(dirname(record))) return { lines: [], stillRuns: false };
  const { networkServerRemovalPreview, removeNetworkServer } = await import("./mcp-http.ts");
  return applyLocal
    ? await removeNetworkServer()
    : { lines: networkServerRemovalPreview(), stillRuns: false };
}

export function renderPlan(plan: UninstallPlan): string {
  const lines: string[] = [];
  const title = "Open Second Brain - Uninstall plan";
  lines.push(title);
  lines.push("=".repeat(title.length));
  lines.push("");

  const mode = plan.applyLocal
    ? "apply-local (machine-local config directory may be removed)"
    : "dry-run (read-only)";
  lines.push(`Mode: ${mode}`);
  lines.push("");

  lines.push("Local config:");
  const configState = plan.configExists ? "exists" : "missing";
  lines.push(`  config file: ${plan.configPath} (${configState})`);
  if (plan.configDirExists) {
    const n = plan.configDirEntries.length;
    lines.push(`  config dir:  ${plan.configDir} (${n} entr${n === 1 ? "y" : "ies"})`);
    for (const entry of plan.configDirEntries) {
      const full = join(plan.configDir, entry);
      const suffix = existsSync(full) && statSync(full).isDirectory() ? "/" : "";
      lines.push(`    - ${entry}${suffix}`);
    }
  } else {
    lines.push(`  config dir:  ${plan.configDir} (missing)`);
  }
  lines.push("");

  if (plan.hermesCommands.length > 0) {
    lines.push("Hermes integration (run these yourself; this tool will not):");
    for (const cmd of plan.hermesCommands) {
      lines.push(`  $ ${cmd}`);
    }
    lines.push("");
    lines.push("  Hermes owns plugin installation and MCP registration. Open Second");
    lines.push("  Brain never edits ~/.hermes/config.yaml on your behalf.");
    lines.push("");
  }
  if (plan.legacyDisciplineJobs !== null) {
    lines.push("Legacy Open Second Brain Hermes jobs (not changed by this tool):");
    lines.push(`  file: ${plan.legacyDisciplineJobs.file}`);
    for (const id of plan.legacyDisciplineJobs.ids) lines.push(`  job: ${id}`);
    lines.push("  remove with: hermes cron remove <id>");
    lines.push("");
  }

  lines.push("Vault (NEVER removed by this tool):");
  if (plan.vaultPath !== null) {
    lines.push(`  ${plan.vaultPath}`);
  } else {
    lines.push("  (no vault path recorded in config; check your runtime settings)");
  }
  lines.push("  Your Markdown notes stay exactly as they are.");
  lines.push("");

  if (plan.applyLocal) {
    lines.push("Apply-local results:");
    for (const p of plan.removedPaths) lines.push(`  removed: ${p}`);
    for (const [p, reason] of plan.skippedPaths) lines.push(`  skipped: ${p} - ${reason}`);
    for (const [p, reason] of plan.errors) lines.push(`  error:   ${p} - ${reason}`);
    if (
      plan.removedPaths.length === 0 &&
      plan.skippedPaths.length === 0 &&
      plan.errors.length === 0
    ) {
      lines.push("  (nothing to do)");
    }
    lines.push("");
  } else {
    lines.push("Next steps:");
    let step = 1;
    if (plan.hermesCommands.length > 0) {
      lines.push(
        `  ${step++}. Run the Hermes commands above to deregister the MCP server and plugin.`,
      );
    }
    lines.push(
      `  ${step++}. Re-run with --apply-local to remove the machine-local config directory.`,
    );
    lines.push(
      `  ${step++}. Add --remove-cli to also remove the o2b, o2b-hook, o2b-mcp and vault-log symlinks from ~/.local/bin.`,
    );
    lines.push(
      `  ${step}. Delete the vault yourself if and only if you really want to lose your notes.`,
    );
    lines.push("");
  }

  return lines.join("\n").replace(/\s+$/g, "") + "\n";
}
