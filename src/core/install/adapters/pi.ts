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
 *
 * A folder there, or a link that leads out of our package, is the user's:
 * it is kept and named, and only an install with `--force` replaces it.
 */

import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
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

function resolveSourcePath(opts: { readonly piSkillSource?: string } = {}): string {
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

/**
 * Where the link at `path` leads, when that is not the skill of a package of
 * ours. One to a package that is gone since is ours still.
 */
function foreignLink(path: string): string | null {
  const leads = resolve(dirname(path), readlinkSync(path));
  if (leads === resolve(resolveSourcePath())) return null;
  const root = dirname(dirname(leads));
  if (leads !== join(root, "skills", "brain-memory")) return leads;
  if (!existsSync(leads)) return null;
  try {
    const { name } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    return name === "open-second-brain" ? null : leads;
  } catch {
    return leads;
  }
}

function ensureParent(target: string): void {
  const parent = dirname(target);
  if (!existsSync(parent)) mkdirSync(parent, { recursive: true });
}

/**
 * Undo the move of what stood at `target` after `failed`, which stays the
 * error either way. What another program put there meanwhile is not replaced.
 */
function putBack(aside: string, target: string, failed: Error): void {
  const moved = (): boolean => {
    try {
      renameWithRetry(aside, target);
      return true;
    } catch {
      return false;
    }
  };
  if (lstatOrNull(target) === null && moved()) return;
  const message = `${failed.message}; what stood at ${target} is kept at ${aside}`;
  const error = new InstallError(message, TARGET, "other", undefined, [aside]);
  error.cause = failed;
  throw error;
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
    const foreign = foreignLink(path);
    if (foreign !== null) {
      return {
        target: TARGET,
        status: TARGET in readManifest(env.vault).installs ? "drift" : "not-installed",
        configPath: path,
        notes: [`${path} leads to ${foreign}, not to the skill of Open Second Brain`],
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
    let foreign: string | null = null;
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
        foreign = foreignLink(target);
        if (foreign !== null && !opts.force) {
          throw new InstallError(
            `pi: ${target} leads to ${foreign}, not to the skill of Open Second Brain; ` +
              "refusing to replace the link",
            TARGET,
            "user-modified-block",
            "re-run with --force to replace the link, or remove it first",
          );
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
      // Pi takes every folder of its skill directory for a skill, so a folder
      // that stood here goes beside that directory. An old link is deleted below.
      const beside = join(dirname(dirname(target)), basename(target));
      const aside = stat && moveAside(target, stat.isSymbolicLink() ? target : beside);
      try {
        symlinkSync(source, target);
      } catch (err) {
        if (aside !== null) putBack(aside, target, err as Error);
        throw err;
      }
      if (foreign !== null) opts.stderr.write(`pi: ${target} led to ${foreign} before\n`);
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

    const recorded = stored?.owned_paths ?? [];
    if (recorded.length === 0 && !opts.fromSnippet) {
      throw new InstallError(
        "pi: no install manifest entry found",
        TARGET,
        "manifest-missing",
        "o2b uninstall --target pi --apply --force-from-snippet",
      );
    }
    const target = resolveTargetPath(env, opts);
    const stat = lstatOrNull(target);
    const foreign = stat?.isSymbolicLink() ? foreignLink(target) : null;
    if (!stat) skipped.push([target, "not present"]);
    else if (!stat.isSymbolicLink()) skipped.push([target, "not a symlink — refusing to remove"]);
    else if (foreign !== null) skipped.push([target, `leads to ${foreign}; left as it is`]);
    else {
      if (!opts.dryRun) rmSync(target, { force: true });
      removed_paths.push(target);
    }
    for (const path of recorded) {
      if (resolve(path) === resolve(target)) continue;
      // PI_HOME can change between install and uninstall.
      const isLink = basename(path) === "brain-memory" && lstatOrNull(path)?.isSymbolicLink();
      if (isLink && foreignLink(path) === null) {
        if (!opts.dryRun) rmSync(path, { force: true });
        removed_paths.push(path);
      } else skipped.push([path, "recorded, but no link to our skill; left as it is"]);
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
    const foreign = foreignLink(path);
    if (foreign !== null) {
      return {
        target: TARGET,
        status: "drift",
        details: [`${path} leads to ${foreign}, not to the skill of Open Second Brain`],
        fix_hint: "o2b install --target pi --apply --force",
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
