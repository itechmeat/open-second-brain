/**
 * What the folder of a captured event came to when it happened: the vault it
 * was linked to and the project it belongs to, as an entry of the capture
 * outbox keeps them (`capture-entry.ts`), for a folder that is gone or
 * linked elsewhere by the time the event is captured.
 *
 * Like the entry this is on the route of the short hook and imports the
 * kernel's paths and file reads, nothing else.
 */

import { realpathSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";

import {
  isNoProjectFolder,
  type NoProjectPlaces,
  readOwnRegularFile,
  repositoryRoot,
  systemTempRoots,
} from "../fs/index.ts";
import {
  type ConfigPathEnv,
  expandTilde,
  linkConfigPaths,
  linkedPointersAbove,
  resolvePointerVault,
} from "../paths/index.ts";

/** The project of a folder as it was when the event happened, for a folder that is gone later. */
export interface RecordedProject {
  /** The linked folder, or the main folder of the repository. */
  readonly folder: string;
  /** What the project is named by: the link's own word, the linked folder or the repository's. */
  readonly via: "named" | "linked" | "repository";
  /**
   * The name; absent for a repository whose `config` names a remote or
   * another file, because that may name it otherwise and is read where the
   * event is captured (`brain/project-identity.ts`).
   */
  readonly name?: string;
}

/** What the folder of an event came to when it happened. */
export interface RecordedPlace {
  /** The vault the nearest pointer named that this machine linked; absent when none did, or `VAULT_DIR` decided. */
  readonly vault?: string;
  readonly project?: RecordedProject;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** The largest git `config` read, as in `brain/project-identity.ts`. */
const GIT_CONFIG_MAX_BYTES = 256 * 1024;
const NAMED_ELSEWHERE_RE = /^\s*\[\s*(?:remote|include)/im;

/** The project of the real folder `dir`, whose links to the vault of `places` count. */
function projectAt(
  dir: string,
  places: NoProjectPlaces,
  configPaths: ReadonlyArray<string>,
): RecordedProject | undefined {
  const link =
    places.vault === null
      ? undefined
      : linkedPointersAbove(dir, places.vault, configPaths).find(
          (above) => !isNoProjectFolder(above.dir, places),
        );
  if (link !== undefined) {
    const { project } = link.pointer;
    return project === null
      ? { folder: link.dir, via: "linked", name: basename(link.dir) }
      : { folder: link.dir, via: "named", name: project };
  }
  const repository = repositoryRoot(dir);
  if (repository === null || repository.gitDir === null) return undefined;
  const { folder, name, gitDir } = repository;
  const config = join(gitDir, "config");
  const text = readOwnRegularFile(config, GIT_CONFIG_MAX_BYTES, { whole: true });
  // One that is there and cannot be read whole may name a remote as well.
  const certain = text === null ? !isThere(config) : !NAMED_ELSEWHERE_RE.test(text);
  return { folder, via: "repository", ...(certain ? { name } : {}) };
}

function isThere(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * What the folder `cwd` of the process `source` describes comes to now;
 * `projectDir` is the folder of its session. Never throws.
 */
export function recordedPlaceOf(
  cwd: string,
  source: ConfigPathEnv,
  projectDir: string = cwd,
): RecordedPlace {
  const configPaths = linkConfigPaths(source);
  const set = source.env["VAULT_DIR"];
  const vault = set ? null : resolvePointerVault(cwd, configPaths).vault;
  const serving = set ? expandTilde(set, source.platform, source.home) : vault;
  let dir = resolve(projectDir);
  try {
    dir = realpathSync.native(projectDir);
  } catch {
    // Not there: walked as it is written.
  }
  const places = { homeDir: source.home, tempRoots: systemTempRoots(), vault: serving };
  const project = projectAt(dir, places, configPaths);
  return {
    ...(vault === null ? {} : { vault }),
    ...(project === undefined ? {} : { project }),
  };
}

/** The recorded place in `stored`, or `null` when it is not one. */
export function placeIn({ vault, project }: Record<string, unknown>): RecordedPlace | null {
  if (vault !== undefined && nonEmpty(vault) === undefined) return null;
  const place = vault === undefined ? {} : { vault: vault as string };
  if (project === undefined) return place;
  const known = recordedProjectIn(project);
  return known === null ? null : { ...place, project: known };
}

/** `value` as a recorded project, or `null` when it is not one. */
function recordedProjectIn(value: unknown): RecordedProject | null {
  if (!isRecord(value)) return null;
  const { folder, via, name } = value;
  if (nonEmpty(folder) === undefined) return null;
  if (via !== "named" && via !== "linked" && via !== "repository") return null;
  if (name !== undefined && typeof name !== "string") return null;
  return { folder: folder as string, via, ...(name === undefined ? {} : { name }) };
}
