/**
 * Where a board record comes from (design D4; spec `pulse-board` "A
 * project is an association or a repository, and everything else is
 * outside projects", "A session's group is its project, with no setup",
 * "The server stamps where an item comes from").
 *
 * The project of a caller is resolved from its working directory by the
 * one identity rule of every reader (`brain/project-identity.ts`), the
 * first that applies:
 *
 *  1. an association: the folder holding the nearest pointer that names
 *     the serving vault, which may hold no `.git`, named by the pointer's
 *     `project` field or by the folder;
 *  2. a repository: the repository name its remote names, else the name of
 *     its root folder, the main repository's for a linked worktree, found
 *     by reading files; a repository whose folder is the home folder, a
 *     file system root or a temp root is none;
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

import { existsSync, realpathSync } from "node:fs";
import { basename, resolve } from "node:path";

import { scopedRuleKey, writerSessionKey } from "../text/index.ts";
import { requireOperationFacts } from "../paths/index.ts";
import {
  type GoneProject,
  goneProjectPlaceOf,
  type ProjectPlace,
  projectPlaceOf,
} from "../brain/project-identity.ts";
import { resolveProjectScope } from "../brain/scope-identity.ts";
import { PULSE_OUTSIDE_GROUP, type PulseProjectOrigin } from "./constants.ts";
import type { PulsePlaceHost } from "./host-facts.ts";
import type { PulseSnapshot } from "./types.ts";

/** Every member a reader of a folder's project uses, checked before its early answers. */
const PLACE_HOST: ReadonlyArray<keyof PulsePlaceHost> = [
  "homeDir",
  "tempRoots",
  "linkConfigPaths",
  "repositoryRoot",
  "repositoryRootNameBefore",
];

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
 * The project of a caller in `dir` serving `vault`; `null` with no working
 * directory. The folder is resolved from its real path, once, so a link to
 * a folder inside a repository or an association belongs to it; a path
 * that cannot be resolved is walked as written.
 */
export function pulseProjectOf(
  dir: string | null,
  vault: string | null,
  host: PulsePlaceHost,
  known?: PulseKnownProject,
): PulseProject | null {
  return pulseProjectAt(dir, vault, host, known)?.project ?? null;
}

/**
 * Whether the board holds a project of key `key` (a project record, empty
 * ones included): the test that keeps a folder in the group an earlier
 * release gave it ({@link pulseEarlierProjectOf}).
 */
export type PulseKnownProject = (key: string) => boolean;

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
export function pulseProjectAt(
  dir: string | null,
  vault: string | null,
  host: PulsePlaceHost,
  known?: PulseKnownProject,
): PulseProjectPlace | null {
  requireOperationFacts(host, PLACE_HOST, "pulseProjectAt");
  if (dir === null || dir.trim() === "") return null;
  const folder = canonical(dir);
  const place = projectOfFolder(folder, vault, host);
  if (known === undefined) return place;
  const earlier = earlierProjectOf(folder, place.project, host);
  if (earlier === null || !known(earlier.key)) return place;
  return { project: earlier, root: host.repositoryRoot(folder)?.folder ?? null };
}

/**
 * The project the release before change topics-by-project gave a caller in
 * `dir` serving `vault`, when the board may hold a group under it that the
 * project rule now names otherwise; `null` when the two agree, when the
 * caller is in an associated folder (both name it alike, and a pointer's
 * `project` field is the owner's own later word), and with no working
 * directory.
 *
 * That release named a folder outside an association by its repository's
 * root folder by its own rules (`repositoryRootNameBefore`, the main
 * repository's for a linked worktree, a bare repository's `.git` suffix
 * dropped in lower case only), refused no folder, and read no remote. A folder whose group
 * the board holds under that key keeps it: upgrading renames, splits and
 * orphans no group, and the project rule names only a project the board
 * holds no group of yet. Nothing is moved; the owner moves a group.
 */
export function pulseEarlierProjectOf(
  dir: string | null,
  vault: string | null,
  host: PulsePlaceHost,
): PulseProjectIdentity | null {
  requireOperationFacts(host, PLACE_HOST, "pulseEarlierProjectOf");
  if (dir === null || dir.trim() === "") return null;
  const folder = canonical(dir);
  return earlierProjectOf(folder, projectOfFolder(folder, vault, host).project, host);
}

/** {@link pulseEarlierProjectOf} of the real folder `dir`, whose project is now `now`. */
function earlierProjectOf(
  dir: string,
  now: PulseProject,
  host: PulsePlaceHost,
): PulseProjectIdentity | null {
  if (now !== "outside" && now.origin === "association") return null;
  const name = host.repositoryRootNameBefore(dir);
  const key = name === null ? null : scopedRuleKey(name);
  if (name === null || key === null) return null;
  if (now !== "outside" && now.key === key) return null;
  return { origin: "repository", name, key };
}

/**
 * Whether snapshot `snapshot` names a project of a key: its projects, empty
 * ones included, and for a snapshot of an earlier build its groups.
 */
export function pulseKnownIn(snapshot: PulseSnapshot): PulseKnownProject {
  const keys = new Set([
    ...(snapshot.projects ?? []).map((p) => p.project),
    ...snapshot.groups.map((g) => g.project),
  ]);
  return (key) => keys.has(key);
}

/**
 * The caller's project `project`, or the earlier one `earlier` when the
 * board holds a project of that key (see {@link pulseEarlierProjectOf}).
 */
export function settledPulseProject(
  project: PulseProject | null,
  earlier: PulseProjectIdentity | null | undefined,
  known: PulseKnownProject,
): PulseProject | null {
  if (project === null || earlier === null || earlier === undefined) return project;
  return known(earlier.key) ? earlier : project;
}

/**
 * {@link pulseProjectOf} and {@link pulseEarlierProjectOf} of a caller whose
 * working folder is gone, by what was recorded of its project.
 */
export function pulseGoneProjectOf(
  recorded: GoneProject,
  vault: string | null,
  host: PulsePlaceHost,
): { readonly project: PulseProject; readonly earlier: PulseProjectIdentity | null } {
  requireOperationFacts(host, PLACE_HOST, "pulseGoneProjectOf");
  const { project } = pulsePlaceOf(goneProjectPlaceOf(recorded, vault, placeOptions(host)));
  const { folder } = recorded;
  // From a folder that is gone the walk would end in whatever repository encloses it.
  const earlier = existsSync(folder) ? earlierProjectOf(canonical(folder), project, host) : null;
  return { project, earlier };
}

const placeOptions = (host: PulsePlaceHost) => ({
  homeDir: host.homeDir(),
  tempRoots: host.tempRoots(),
  configPaths: host.linkConfigPaths(),
});

/** The project of the real folder `dir` (see {@link pulseProjectOf}). */
function projectOfFolder(
  dir: string,
  vault: string | null,
  host: PulsePlaceHost,
): PulseProjectPlace {
  return pulsePlaceOf(projectPlaceOf(dir, vault, placeOptions(host)));
}

function pulsePlaceOf(place: ProjectPlace | null): PulseProjectPlace {
  if (place === null) return { project: "outside", root: null };
  const { key, name, via } = place.identity;
  const origin = via === "linked" || via === "named" ? "association" : "repository";
  return { project: { origin, name, key }, root: place.root };
}

/**
 * The group key 2.2.0 gave a caller in `dir` serving `vault` (design
 * D4.3): the key of the associated folder, else of the repository, else
 * of the working folder's own name, by the scoped-rule key rule; `null`
 * with no working directory or no key. A 2.2.0 group whose key equals it
 * is adopted by the caller's first write; it never names a project.
 */
export function pulseFolderKeyOf(
  dir: string | null,
  vault: string | null,
  host: Pick<PulsePlaceHost, "linkConfigPaths" | "repositoryRootNameBefore">,
): string | null {
  requireOperationFacts(host, ["linkConfigPaths", "repositoryRootNameBefore"], "pulseFolderKeyOf");
  if (dir === null || dir.trim() === "") return null;
  if (vault !== null) {
    const linked = resolveProjectScope(dir, vault, host.linkConfigPaths());
    if (linked !== null) return linked;
  }
  const repository = host.repositoryRootNameBefore(dir);
  const fromRepository = repository === null ? null : scopedRuleKey(repository);
  if (fromRepository !== null) return fromRepository;
  return scopedRuleKey(basename(resolve(dir)));
}

/** The group of a project on the folded board: its key, or the group of outside projects. */
export function pulseGroupKey(project: PulseProject): string {
  return project === "outside" ? PULSE_OUTSIDE_GROUP : project.key;
}

/** The group of a caller in `dir` serving `vault`, or `null` for no group. */
export function pulseGroupOf(
  dir: string | null,
  vault: string | null,
  host: PulsePlaceHost,
  known?: PulseKnownProject,
): string | null {
  const project = pulseProjectOf(dir, vault, host, known);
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
