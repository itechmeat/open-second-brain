/**
 * Where a board record comes from (design D4; spec `pulse-board` "A
 * project is an association or a repository, and everything else is
 * outside projects", "A session's group is its project, with no setup",
 * "The server stamps where an item comes from").
 *
 * The project of a caller is resolved from its working directory, the
 * first that applies:
 *
 *  1. an association: the folder holding the nearest pointer that names
 *     the serving vault, which may hold no `.git` (the walk of
 *     `resolveProjectScope`);
 *  2. a repository: the name of its root folder, the main repository's
 *     for a linked worktree, found by reading files (`repositoryRootName`);
 *  3. "Outside projects" for any other folder: a folder name alone is
 *     never a project.
 *
 * The working directory is read from its real path (links resolved) before
 * the walk, and as written when it cannot be resolved.
 *
 * A project is named by its folder's name and keyed by `scopedRuleKey`,
 * the key 2.2.0 gave the same folder. A 2.2.0 group named after a folder
 * is adopted, not classified: the first write from a folder whose 2.2.0
 * key ({@link pulseFolderKeyOf}) equals the group's binds the group to what
 * the folder resolves to now (design D4.3). A repository whose name keys
 * to nothing is outside projects too. No working directory is no group.
 */

import { realpathSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";

import { writerSessionKey } from "../agent-context/session-identity.ts";
import { repositoryRoot, repositoryRootName } from "../brain/git/repo-root.ts";
import { findVaultPointer } from "../brain/portability/pointer.ts";
import { resolveProjectScope } from "../brain/scope-identity.ts";
import { scopedRuleKey } from "../brain/scoped-rule-key.ts";
import { PULSE_OUTSIDE_GROUP, type PulseProjectOrigin } from "./constants.ts";

/** A project a working folder resolves to. */
export interface PulseProjectIdentity {
  readonly origin: PulseProjectOrigin;
  /** The name of the project's folder, as the folder is named. */
  readonly name: string;
  /** The name under the scoped-rule key rule. */
  readonly key: string;
}

/** A caller's project, or `outside` for "Outside projects". */
export type PulseProject = PulseProjectIdentity | "outside";

/** The real path, or the resolved path when it cannot be resolved. */
function canonical(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

/**
 * The folder associated with `vault` that holds `dir`: the nearest one up
 * the tree whose pointer names the serving vault. A pointer naming another
 * vault, or a malformed one, does not stop the walk (the rule of
 * `resolveProjectScope`, which keys the same folder).
 */
function associatedFolder(dir: string, vault: string): string | null {
  const serving = canonical(vault);
  let probe = findVaultPointer(dir);
  while (probe !== null) {
    if (probe.pointer !== null && canonical(resolve(probe.dir, probe.pointer.vault)) === serving) {
      return probe.dir;
    }
    const parent = dirname(probe.dir);
    if (parent === probe.dir) return null;
    probe = findVaultPointer(parent);
  }
  return null;
}

/**
 * The project of a caller in `dir` serving `vault`; `null` with no working
 * directory. The folder is resolved from its real path, once, so a link to
 * a folder inside a repository or an association belongs to it; a path
 * that cannot be resolved is walked as written.
 */
export function pulseProjectOf(dir: string | null, vault: string | null): PulseProject | null {
  return pulseProjectAt(dir, vault)?.project ?? null;
}

/** A caller's project and the folder it is named after, `null` outside projects. */
export interface PulseProjectPlace {
  readonly project: PulseProject;
  /**
   * The folder the project's name is taken from (the associated folder, or
   * the repository's folder: the main one for a linked worktree); `null`
   * outside projects.
   */
  readonly root: string | null;
}

/**
 * The project of a caller in `dir` serving `vault` (see
 * {@link pulseProjectOf}) with the folder it is named after; `null` with no
 * working directory.
 */
export function pulseProjectAt(dir: string | null, vault: string | null): PulseProjectPlace | null {
  if (dir === null || dir.trim() === "") return null;
  return projectOfFolder(canonical(dir), vault);
}

/** The project of the real folder `dir` (see {@link pulseProjectOf}). */
function projectOfFolder(dir: string, vault: string | null): PulseProjectPlace {
  if (vault !== null) {
    const folder = associatedFolder(dir, vault);
    const name = folder === null ? null : basename(folder);
    const key = name === null ? null : scopedRuleKey(name);
    if (name !== null && key !== null) {
      return { project: { origin: "association", name, key }, root: folder };
    }
  }
  const repository = repositoryRoot(dir);
  const key = repository === null ? null : scopedRuleKey(repository.name);
  if (repository !== null && key !== null) {
    return {
      project: { origin: "repository", name: repository.name, key },
      root: repository.folder,
    };
  }
  return { project: "outside", root: null };
}

/**
 * The group key 2.2.0 gave a caller in `dir` serving `vault` (design
 * D4.3): the key of the associated folder, else of the repository, else
 * of the working folder's own name, by the scoped-rule key rule; `null`
 * with no working directory or no key. A 2.2.0 group whose key equals it
 * is adopted by the caller's first write; it never names a project.
 */
export function pulseFolderKeyOf(dir: string | null, vault: string | null): string | null {
  if (dir === null || dir.trim() === "") return null;
  if (vault !== null) {
    const linked = resolveProjectScope(dir, vault);
    if (linked !== null) return linked;
  }
  const repository = repositoryRootName(dir);
  const fromRepository = repository === null ? null : scopedRuleKey(repository);
  if (fromRepository !== null) return fromRepository;
  return scopedRuleKey(basename(resolve(dir)));
}

/** The group of a project on the folded board: its key, or the group of outside projects. */
export function pulseGroupKey(project: PulseProject): string {
  return project === "outside" ? PULSE_OUTSIDE_GROUP : project.key;
}

/** The group of a caller in `dir` serving `vault`, or `null` for no group. */
export function pulseGroupOf(dir: string | null, vault: string | null): string | null {
  const project = pulseProjectOf(dir, vault);
  return project === null ? null : pulseGroupKey(project);
}

/**
 * The session stamp of a local caller: the session its host names in the
 * environment (`writerSessionKey`), or `null` when none.
 */
export function pulseSessionOf(
  env: Readonly<Record<string, string | undefined>>,
  harness: string | null,
): string | null {
  return writerSessionKey({ env, harness });
}
