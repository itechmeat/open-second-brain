/**
 * Reading what names the vault beside the configuration: the
 * `.o2b-vault.json` pointer an operator writes into a project folder to
 * link it to a vault, with the walk up the tree that finds the nearest
 * one, and the `profiles.json` registry of named vaults beside the
 * configuration file, with the vault of its active profile.
 *
 * This is the read side only, and it sits in the paths module because
 * the vault resolution (`core/config.ts`), the project identity
 * (`brain/project-identity.ts`) and the scope identity
 * (`brain/scope-identity.ts`) read it. All of them follow a pointer only
 * where the `projects.json` registry of this machine holds the link, so
 * that registry is read here too. The writers stay with the
 * portability module (`brain/portability/pointer.ts` and `profiles.ts`);
 * readers take these names from the paths door. Nothing here writes.
 */

import { existsSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

import { configPathFromEnv, type ConfigPathEnv } from "./config-file.ts";
import { isOwnRegularFile, readOwnRegularFile, readRegularHeadBytes } from "../fs/index.ts";

export const VAULT_POINTER_FILE = ".o2b-vault.json";

/** The largest pointer file read; a pointer is about a hundred bytes. */
export const VAULT_POINTER_MAX_BYTES = 64 * 1024;

export interface VaultPointer {
  readonly vault: string;
  readonly linkedAt: string | null;
  /**
   * The project's name the operator wrote into the pointer by hand (a
   * monorepo package, an alias), or `null`: the linked folder's own name
   * names the project then.
   */
  readonly project: string | null;
}

export interface PointerProbe {
  /** Pointer file location. */
  readonly path: string;
  /** Directory that contains the pointer file. */
  readonly dir: string;
  /** Parsed pointer, or null when the file is malformed. */
  readonly pointer: VaultPointer | null;
  /** Malformation reason, or null when the pointer parsed cleanly. */
  readonly error: string | null;
}

function probeAt(dir: string): PointerProbe | null {
  const path = join(dir, VAULT_POINTER_FILE);
  // Only a regular file that is no link: anything else at the name is no pointer here.
  if (!isOwnRegularFile(path)) return null;
  const text = readOwnRegularFile(path, VAULT_POINTER_MAX_BYTES, { whole: true });
  if (text === null) {
    return Object.freeze({
      path,
      dir,
      pointer: null,
      error: `pointer cannot be read whole within ${VAULT_POINTER_MAX_BYTES} bytes`,
    });
  }
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    const vault = raw["vault"];
    if (typeof vault !== "string" || vault.trim() === "") {
      return Object.freeze({ path, dir, pointer: null, error: "pointer has no vault field" });
    }
    const linkedAt = typeof raw["linked_at"] === "string" ? raw["linked_at"] : null;
    const named = raw["project"];
    const project = typeof named === "string" && named.trim() !== "" ? named.trim() : null;
    return Object.freeze({
      path,
      dir,
      pointer: Object.freeze({ vault, linkedAt, project }),
      error: null,
    });
  } catch (exc) {
    return Object.freeze({
      path,
      dir,
      pointer: null,
      error: `pointer is not valid JSON: ${(exc as Error).message}`,
    });
  }
}

/** Read the pointer file in exactly this directory (no walk-up). */
export function readVaultPointer(projectDir: string): PointerProbe | null {
  return probeAt(resolve(projectDir));
}

/**
 * Walk up from `startDir` to the filesystem root and return the first
 * pointer file found - malformed pointers included (with `error` set),
 * so callers can report them. Null when no pointer exists anywhere up
 * the tree.
 */
export function findVaultPointer(startDir: string): PointerProbe | null {
  let dir = resolve(startDir);
  for (;;) {
    const probe = probeAt(dir);
    if (probe !== null) return probe;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * True when `path` is a directory, a link to one included. Never throws:
 * a missing path and one that cannot be examined are no directory.
 */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** The vault a pointer names, as a path: a relative one is taken from the pointer's folder. */
function vaultOf(dir: string, pointer: VaultPointer): string {
  return isAbsolute(pointer.vault) ? pointer.vault : resolve(dir, pointer.vault);
}

/** `path` with every link and spelling resolved; null when it cannot be examined. */
function realFolder(path: string): string | null {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
}

/** The links this machine recorded beside `configPaths`: a project folder and its vault each. */
type Links = ReadonlyArray<readonly [project: string, vault: string]>;

function linksOf(configPaths: ReadonlyArray<string>): Links {
  return configPaths.flatMap((path) =>
    Object.entries(readProjectsRegistry(path, { tolerateParseError: true }).projects).map(
      ([project, entry]) => [project, entry.vault] as const,
    ),
  );
}

/** Whether this machine linked the folder `dir`, to `vault` when that is known. */
function isLinked(links: Links, dir: string, vault: string | null): boolean {
  const real = realFolder(dir);
  return links.some(
    ([project, linkedVault]) =>
      (vault === null || resolve(linkedVault) === resolve(vault)) &&
      (resolve(project) === dir || (real !== null && realFolder(project) === real)),
  );
}

/**
 * The config files whose registry of links counts for a caller: its own,
 * and the one this account has without `OPEN_SECOND_BRAIN_CONFIG`, for a
 * host started with a config file of its own keeps the links made in a
 * shell. Empty where the platform has no standard place.
 */
export function linkConfigPaths(source: ConfigPathEnv): ReadonlyArray<string> {
  try {
    const env = { ...source.env, OPEN_SECOND_BRAIN_CONFIG: undefined };
    return [...new Set([configPathFromEnv(source), configPathFromEnv({ ...source, env })])];
  } catch {
    const own = source.env["OPEN_SECOND_BRAIN_CONFIG"];
    return own ? [own] : [];
  }
}

/**
 * The pointers from `startDir` up that this machine linked, the nearest
 * first; only those that name `vault`, unless it is null. A pointer that
 * came with a project is none of them, so it neither names that project
 * nor hides the link of a folder above it. A malformed one is left out.
 */
export function linkedPointersAbove(
  startDir: string,
  vault: string | null,
  configPaths: ReadonlyArray<string>,
): ReadonlyArray<PointerProbe & { readonly pointer: VaultPointer }> {
  const found: Array<PointerProbe & { readonly pointer: VaultPointer }> = [];
  const serving = vault === null ? null : (realFolder(vault) ?? resolve(vault));
  let links: Links | null = null;
  for (let dir = resolve(startDir); ; dir = dirname(dir)) {
    const probe = probeAt(dir);
    if (probe !== null && probe.pointer !== null) {
      const named = vaultOf(dir, probe.pointer);
      const same = serving === null || (realFolder(named) ?? resolve(named)) === serving;
      if (same && isLinked((links ??= linksOf(configPaths)), dir, named)) {
        found.push({ ...probe, pointer: probe.pointer });
      }
    }
    if (dirname(dir) === dir) return found;
  }
}

/** What the pointers above a folder come to on this machine. */
export interface PointerResolution {
  /** The vault of the nearest pointer this machine linked, or null. */
  readonly vault: string | null;
  /**
   * The nearest pointer passed over because this machine never linked its
   * folder to the vault it names, when that vault is a folder here; else null.
   */
  readonly unlinked: { readonly dir: string; readonly vault: string } | null;
}

/**
 * Pointer resolution for `resolveVault`. A pointer is a file of the
 * project, so whoever wrote the project can have written it: it counts
 * only where a `projects.json` beside one of `configPaths` holds the same
 * link, which `o2b brain project link` records. Any other pointer is as
 * good as absent, and the walk goes on to the parent. The linked pointer
 * nearest to `startDir` decides: null when it is malformed or its vault is
 * gone, which `project status` reports. Never throws.
 */
export function resolvePointerVault(
  startDir: string,
  configPaths: ReadonlyArray<string>,
): PointerResolution {
  let unlinked: PointerResolution["unlinked"] = null;
  let links: Links | null = null;
  for (let dir = resolve(startDir); ; dir = dirname(dir)) {
    const probe = probeAt(dir);
    if (probe !== null) {
      const vault = probe.pointer === null ? null : vaultOf(dir, probe.pointer);
      const usable = vault !== null && isDirectory(vault);
      if (isLinked((links ??= linksOf(configPaths)), dir, vault))
        return { vault: usable ? vault : null, unlinked };
      if (usable) unlinked ??= { dir, vault };
    }
    if (dirname(dir) === dir) return { vault: null, unlinked };
  }
}

// ----- The linked-projects registry -------------------------------------------

/** The parsed registry of linked projects: the vault of each project folder. */
export interface ProjectsRegistry {
  projects: Record<string, { vault: string }>;
}

/** Path of the linked-projects registry that accompanies a config file. */
export function projectsRegistryPath(configPath: string): string {
  return join(dirname(configPath), "projects.json");
}

/**
 * The one parser of the linked-projects registry. A read-only caller
 * passes `tolerateParseError` and reads a malformed registry as empty; a
 * writer does not, and the refusal keeps its save from replacing a file it
 * could not parse (the contract of {@link readProfilesRegistry}).
 */
export function readProjectsRegistry(
  configPath: string,
  opts: { readonly tolerateParseError?: boolean } = {},
): ProjectsRegistry {
  const path = projectsRegistryPath(configPath);
  if (!existsSync(path)) return { projects: {} };
  try {
    const raw = JSON.parse(readRegistryText(path)) as Partial<ProjectsRegistry>;
    const projects: Record<string, { vault: string }> = {};
    if (raw.projects && typeof raw.projects === "object") {
      for (const [project, entry] of Object.entries(raw.projects)) {
        if (entry && typeof entry === "object" && typeof entry.vault === "string") {
          projects[project] = { vault: entry.vault };
        }
      }
    }
    return { projects };
  } catch (exc) {
    if (!opts.tolerateParseError) {
      throw new Error(`projects registry is malformed: ${path}`, { cause: exc });
    }
    return { projects: {} };
  }
}

// ----- The profiles registry -------------------------------------------------

/** The parsed profiles registry: the active name and the vault of each profile. */
export interface ProfilesRegistry {
  active: string | null;
  profiles: Record<string, { vault: string }>;
}

/** The largest registry read; one holds a name and a path per entry. */
const REGISTRY_MAX_BYTES = 1024 * 1024;

/**
 * The registry's text, read only as a regular file (a link followed only
 * to one) of at most {@link REGISTRY_MAX_BYTES}, opened without waiting: a
 * FIFO or a device at its place is a malformed registry, so resolving the
 * vault (the Stop hook does) never waits on it. Throws when it is no such
 * file.
 */
function readRegistryText(path: string): string {
  const read = readRegularHeadBytes(path, REGISTRY_MAX_BYTES, Number.MAX_SAFE_INTEGER);
  if (read === null) throw new Error("not a regular file that can be read");
  if (!read.atEndOfFile) throw new Error(`larger than ${REGISTRY_MAX_BYTES} bytes`);
  return read.bytes.toString("utf8");
}

/** Path of the profiles registry that accompanies a config file. */
export function profilesPath(configPath: string): string {
  return join(dirname(configPath), "profiles.json");
}

/**
 * The one parser of the registry. A read-only caller passes
 * `tolerateParseError` and reads a malformed registry as empty; a writer
 * does not, and the refusal keeps its save from replacing a file it could
 * not parse.
 */
export function readProfilesRegistry(
  configPath: string,
  opts: { readonly tolerateParseError?: boolean } = {},
): ProfilesRegistry {
  const path = profilesPath(configPath);
  if (!existsSync(path)) return { active: null, profiles: {} };
  try {
    const raw = JSON.parse(readRegistryText(path)) as Partial<ProfilesRegistry>;
    // Keep only well-shaped entries so a hand-edited file can't yield a
    // profile whose `vault` is undefined downstream.
    const profiles: Record<string, { vault: string }> = {};
    if (raw.profiles && typeof raw.profiles === "object") {
      for (const [name, entry] of Object.entries(raw.profiles)) {
        if (entry && typeof entry === "object" && typeof entry.vault === "string") {
          profiles[name] = { vault: entry.vault };
        }
      }
    }
    return { active: typeof raw.active === "string" ? raw.active : null, profiles };
  } catch (exc) {
    if (!opts.tolerateParseError) {
      throw new Error(`profiles registry is malformed: ${path}`, { cause: exc });
    }
    return { active: null, profiles: {} };
  }
}

/**
 * Vault path of the active profile, or `null` when no profile is active
 * (or the active pointer dangles). Read-only; never throws.
 */
export function resolveActiveProfileVault(configPath: string): string | null {
  const data = readProfilesRegistry(configPath, { tolerateParseError: true });
  if (data.active === null) return null;
  return data.profiles[data.active]?.vault ?? null;
}
