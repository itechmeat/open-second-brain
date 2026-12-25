/**
 * Pi adapter — skill symlink, no MCP.
 *
 * Pi (pi.dev / pi-mono) intentionally chose "CLI-tool + README + skill"
 * over MCP. For O2B this means: drop the `brain-memory` skill into
 * Pi's `~/.pi/skills/` directory as a symlink and let the agent
 * invoke `o2b brain *` CLI commands from there.
 *
 * Plugin-source resolution order:
 *   1. `opts.piSkillSource` (tests)
 *   2. `O2B_PLUGIN_ROOT` env var + `/skills/brain-memory` (the name a released
 *      version read still works, `short-name.ts`)
 *   3. `import.meta.url` based — walks up to repo root
 *
 * Target-side resolution order:
 *   1. `opts.piSkillDir` → `<piSkillDir>/brain-memory`
 *   2. `PI_HOME` env var → `<PI_HOME>/skills/brain-memory`
 *   3. `~/.pi/skills/brain-memory`
 */

import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  type Stats,
} from "node:fs";

import { moveAside, renameWithRetry } from "../../fs-atomic.ts";
import {
  InstallError,
  namingCopies,
  type ApplyOpts,
  type ApplyResult,
  type DetectResult,
  type InstallAdapter,
  type InstallEnv,
  type InstallPlan,
  type ManifestEntry,
  type McpPayload,
  type UninstallResult,
  type VerifyResult,
  type SessionPathsResult,
} from "../types.ts";
import { sessionPathsFor } from "../session-paths.ts";
import { assertManifestWritable, recordEntry, readManifest, removeEntry } from "../manifest.ts";
import { defaultRegistry } from "../registry.ts";
import { envValue } from "../../short-name.ts";

const TARGET = "pi";
const LABEL = "Pi (pi.dev)";

function repoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
}

function resolveSourcePath(opts: ApplyOpts): string {
  if (opts.piSkillSource) return opts.piSkillSource;
  const envRoot = envValue(process.env, "O2B_PLUGIN_ROOT");
  if (envRoot) return join(envRoot, "skills", "brain-memory");
  return join(repoRoot(), "skills", "brain-memory");
}

function resolveTargetPath(env: InstallEnv, opts: ApplyOpts | { piSkillDir?: string }): string {
  if ("piSkillDir" in opts && opts.piSkillDir) {
    return join(opts.piSkillDir, "brain-memory");
  }
  const piHome = env.env["PI_HOME"];
  const base = piHome && piHome.length > 0 ? piHome : join(env.home, ".pi");
  return join(base, "skills", "brain-memory");
}

function targetPathFromEnvOnly(env: InstallEnv): string {
  const piHome = env.env["PI_HOME"];
  const base = piHome && piHome.length > 0 ? piHome : join(env.home, ".pi");
  return join(base, "skills", "brain-memory");
}

function lstatOrNull(p: string): Stats | null {
  try {
    return lstatSync(p) as Stats;
  } catch {
    return null;
  }
}

function ensureParent(target: string): void {
  const parent = dirname(target);
  if (!existsSync(parent)) mkdirSync(parent, { recursive: true });
}

export const piAdapter: InstallAdapter = {
  target: TARGET,
  label: LABEL,

  detect(env: InstallEnv): DetectResult {
    const path = targetPathFromEnvOnly(env);
    const stat = lstatOrNull(path);
    if (stat === null) {
      return { target: TARGET, status: "not-installed", configPath: path, notes: [] };
    }
    if (!stat.isSymbolicLink()) {
      return {
        target: TARGET,
        status: "drift",
        configPath: path,
        notes: ["path exists but is not a symlink"],
      };
    }
    return { target: TARGET, status: "installed", configPath: path, notes: [] };
  },

  plan(_payload: McpPayload, env: InstallEnv): InstallPlan {
    const target = targetPathFromEnvOnly(env);
    return {
      target: TARGET,
      steps: [
        {
          kind: "symlink",
          path: target,
          preview: `symlink ${target} → <plugin>/skills/brain-memory`,
        },
      ],
      postNotes: ["Pi reads skills from its own skills directory; no MCP registration needed."],
    };
  },

  apply(_plan: InstallPlan, _payload: McpPayload, env: InstallEnv, opts: ApplyOpts): ApplyResult {
    assertManifestWritable(env.vault, opts);
    const target = resolveTargetPath(env, opts);
    const source = resolveSourcePath(opts);

    if (!existsSync(source)) {
      throw new InstallError(
        `pi: skill source not found at ${source}; cannot create symlink`,
        TARGET,
        "config-missing",
        "verify the plugin checkout is intact",
      );
    }

    const stat = lstatOrNull(target);
    if (stat) {
      if (stat.isSymbolicLink()) {
        // Resolve the link target relative to the symlink's directory so
        // `current === source` holds for both absolute and relative link
        // targets (e.g. `../../skills/brain-memory`).
        const current = resolve(dirname(target), readlinkSync(target));
        const canonicalSource = resolve(source);
        if (current === canonicalSource) {
          const stored = readManifest(env.vault).installs[TARGET];
          const fresh = buildManifest(env, target);
          const manifest = stored ? { ...fresh, applied_at: stored.applied_at } : fresh;
          if (!opts.dryRun) recordEntry(env, manifest);
          return { target: TARGET, manifest, steps_executed: 0 };
        }
      } else if (!opts.force) {
        throw new InstallError(
          `pi: target ${target} exists and is not a symlink; refusing to clobber`,
          TARGET,
          "user-modified-block",
          "re-run with --force to overwrite, or move the existing directory aside",
        );
      }
    }

    const copies: string[] = [];
    if (!opts.dryRun) {
      ensureParent(target);
      // Pi takes every folder of its skill directory for a skill, so what
      // stood here goes beside that directory.
      const beside = join(dirname(dirname(target)), basename(target));
      const aside = stat && moveAside(target, beside);
      try {
        symlinkSync(source, target);
      } catch (err) {
        if (aside !== null) renameWithRetry(aside, target);
        throw err;
      }
      // An old link holds nothing; a folder is the user's own.
      if (aside !== null && stat!.isSymbolicLink()) rmSync(aside, { force: true });
      else if (aside !== null) copies.push(aside);
    }

    const manifest = buildManifest(env, target);
    if (!opts.dryRun) namingCopies(TARGET, copies, () => recordEntry(env, manifest));
    return {
      target: TARGET,
      manifest,
      steps_executed: opts.dryRun ? 0 : 1,
      ...(copies.length > 0 && { copies }),
    };
  },

  uninstall(env: InstallEnv, opts: ApplyOpts & { fromSnippet?: boolean }): UninstallResult {
    assertManifestWritable(env.vault, opts);
    const stored = readManifest(env.vault).installs[TARGET];
    const skipped: Array<readonly [string, string]> = [];
    const removed_paths: string[] = [];

    const targets = stored?.owned_paths ?? [];
    if (targets.length === 0 && !opts.fromSnippet) {
      throw new InstallError(
        "pi: no install manifest entry found",
        TARGET,
        "manifest-missing",
        "o2b uninstall --target pi --apply --force-from-snippet",
      );
    }
    const list = targets.length > 0 ? targets : [targetPathFromEnvOnly(env)];

    for (const t of list) {
      const stat = lstatOrNull(t);
      if (!stat) {
        skipped.push([t, "not present"]);
        continue;
      }
      if (!stat.isSymbolicLink()) {
        skipped.push([t, "not a symlink — refusing to remove"]);
        continue;
      }
      if (!opts.dryRun) rmSync(t, { force: true });
      removed_paths.push(t);
    }
    if (!opts.dryRun) removeEntry(env.vault, TARGET);
    return { target: TARGET, removed_keys: [], removed_paths, skipped };
  },

  verify(env: InstallEnv): VerifyResult {
    const stored = readManifest(env.vault).installs[TARGET];
    if (!stored) {
      return {
        target: TARGET,
        status: "not-installed",
        details: ["no install manifest entry"],
        fix_hint: null,
      };
    }
    const path = stored.owned_paths?.[0] ?? targetPathFromEnvOnly(env);
    const stat = lstatOrNull(path);
    if (!stat || !stat.isSymbolicLink()) {
      return {
        target: TARGET,
        status: "drift",
        details: [stat ? `${path} is not a symlink` : `${path} not present`],
        fix_hint: "o2b install --target pi --apply",
      };
    }
    const linkTarget = readlinkSync(path);
    const resolvedTarget = resolve(dirname(path), linkTarget);
    if (!existsSync(resolvedTarget)) {
      return {
        target: TARGET,
        status: "drift",
        details: [`${path} → ${linkTarget} (target missing)`],
        fix_hint: "o2b install --target pi --apply",
      };
    }
    return {
      target: TARGET,
      status: "ok",
      details: [`${path} → ${linkTarget}`],
      fix_hint: null,
    };
  },

  /**
   * Where this runtime keeps session logs, from the one declaration.
   * `Pi is installed as a skill symlink and keeps no transcript store, so the declaration is empty and the answer is null.`
   */
  sessionPaths(env: InstallEnv): SessionPathsResult | null {
    return sessionPathsFor(TARGET, env);
  },
};

function buildManifest(env: InstallEnv, target: string): ManifestEntry {
  return {
    target: TARGET,
    applied_at: env.now.toISOString(),
    operation: "symlink",
    config_path: null,
    owned_paths: [target],
  };
}

defaultRegistry.register(piAdapter);
