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
 *
 * It also says which folders are never meant as a vault, a source or a
 * project ({@link broadRootReason}) and refuses one that is chosen anew
 * ({@link refuseBroadRoot}): what names a vault here tells a folder that
 * is one already.
 */

import { existsSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, posix, resolve, win32 } from "node:path";

import {
  configPathFromEnv,
  discoverConfigAt,
  expandTilde,
  type ConfigPathEnv,
} from "./config-file.ts";
import { stateRootDir, type PlatformDirsEnv } from "./platform-dirs.ts";
import {
  BRAIN_ROOT_REL,
  KEY_FOLDERS,
  STORE_VAULT_DIR,
  isOwnRegularFile,
  landingPath,
  readOwnRegularFile,
  readRegularHeadBytes,
} from "../fs/index.ts";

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

// ----- Folders that are no vault ---------------------------------------------

/** Why a folder is too wide, or too secret, for a vault, a source or a project. */
export type BroadRootReason = "filesystem-root" | "system-folder" | "home-folder" | "key-folder";

/** What {@link broadRootReason} judges a path by; it reads nothing itself. */
export interface BroadRootPlace {
  /** `process.platform` value: it decides the path rules, the case and the system folders. */
  readonly platform: string;
  /** The user's home folder, or null when it cannot be determined. */
  readonly home: string | null;
  /** The real path of the judged path, when it is known. */
  readonly real?: string | null;
  /** The real path of the home folder, when it is known. */
  readonly realHome?: string | null;
}

/** The top system folders themselves; a folder inside one is not on the list. */
const SYSTEM_FOLDERS: ReadonlySet<string> = new Set([
  "/bin",
  "/boot",
  "/dev",
  "/etc",
  "/home",
  "/lib",
  "/lib64",
  "/proc",
  "/root",
  "/run",
  "/sbin",
  "/sys",
  "/usr",
  "/var",
]);

/**
 * The ones macOS has besides, in the lower case they are compared in.
 * `/private/etc` and `/private/var` are where `/etc` and `/var` lead there;
 * the temporary folders below the second stay usable.
 */
const MACOS_SYSTEM_FOLDERS: ReadonlySet<string> = new Set([
  "/applications",
  "/library",
  "/private",
  "/private/etc",
  "/private/var",
  "/system",
  "/users",
  "/volumes",
]);

/** The ones of Windows, on any drive, in the lower case they are compared in. */
const WINDOWS_SYSTEM_FOLDER = /^[a-z]:\\(?:windows|program files|program files \(x86\)|users)$/;

/**
 * Why `path`, an absolute path, is no folder for a vault: it, or the place
 * it leads to, is the root of a file system, the home folder itself, a
 * folder that holds keys ({@link KEY_FOLDERS}) or one below it, or a top
 * system folder. Null for every other folder, so one inside the home
 * folder passes. Case makes no difference on Windows and macOS.
 */
export function broadRootReason(path: string, place: BroadRootPlace): BroadRootReason | null {
  const windows = place.platform === "win32";
  const paths = windows ? win32 : posix;
  const plain = (given: string): string => {
    // `\\?\C:\x` and `\\?\UNC\server\share` are long spellings of `C:\x` and `\\server\share`.
    const short = windows
      ? given.replace(/^\\\\[?.]\\(?=[a-z]:)/i, "").replace(/^\\\\[?.]\\UNC\\/i, "\\\\")
      : given;
    const full = paths.resolve(short);
    return windows || place.platform === "darwin" ? full.toLowerCase() : full;
  };
  const known = (given: string | null | undefined): given is string =>
    typeof given === "string" && paths.isAbsolute(given);
  const homes = new Set([place.home, place.realHome].filter(known).map(plain));
  for (const folder of [path, place.real].filter(known).map(plain)) {
    if (paths.dirname(folder) === folder) return "filesystem-root";
    if (homes.has(folder)) return "home-folder";
    if (folder.split(paths.sep).some((name) => KEY_FOLDERS.includes(name))) return "key-folder";
    const system = windows
      ? WINDOWS_SYSTEM_FOLDER.test(folder)
      : SYSTEM_FOLDERS.has(folder) ||
        (place.platform === "darwin" && MACOS_SYSTEM_FOLDERS.has(folder));
    if (system) return "system-folder";
  }
  return null;
}

/** A folder that is no vault, in the words of a message about it. */
export interface BroadRoot {
  readonly reason: BroadRootReason;
  /** What the path is, after its name: `is your home folder`. */
  readonly what: string;
  /** A folder that would do in its place, or null when none can be named. */
  readonly example: string | null;
}

const BROAD_ROOT_NAMES: Readonly<Record<BroadRootReason, string>> = Object.freeze({
  "filesystem-root": "the root of a file system",
  "system-folder": "a system folder",
  "home-folder": "your home folder",
  "key-folder": "a folder that holds keys, or a folder inside one,",
});

/** `path` with every link and spelling resolved, as far as it exists. */
function realPlace(path: string): string {
  const landing = landingPath(path);
  return realFolder(landing) ?? landing;
}

/**
 * {@link broadRootReason} for a folder of this machine, by its text and by
 * where it leads; a folder that does not exist yet is judged by the nearest
 * one above it that does. Null for a folder that may be a vault.
 */
export function broadRootOf(
  path: string,
  dirs: Pick<PlatformDirsEnv, "platform" | "home">,
): BroadRoot | null {
  const home = isAbsolute(dirs.home) ? dirs.home : null;
  const place: BroadRootPlace = {
    platform: dirs.platform,
    home,
    realHome: home === null ? null : realPlace(home),
  };
  const typed = broadRootReason(resolve(path), place);
  const reason = typed ?? broadRootReason(resolve(path), { ...place, real: realPlace(path) });
  if (reason === null) return null;
  const parent = reason === "home-folder" ? path : home;
  return {
    reason,
    what: `${typed === null ? "leads to" : "is"} ${BROAD_ROOT_NAMES[reason]}`,
    example: parent === null ? null : join(parent, "Brain-vault"),
  };
}

/** The machine a folder is chosen on: its platform folders and the config file in force. */
export interface RootMachine {
  readonly dirs: PlatformDirsEnv;
  readonly configPath: string;
}

/** What a folder is chosen as. */
export type RootUse = "vault" | "source" | "project";

/**
 * The vaults the bindings of this machine name: the one each store is used
 * with and those it was used with before. The file is written by
 * `core/vault-adapter/vault-binding.ts` (`vaultBindingPath`), which the
 * kernel cannot import. One that cannot be read names none.
 */
function boundVaults(dirs: PlatformDirsEnv): string[] {
  try {
    const path = join(stateRootDir(dirs), "stores", "vault-binding.json");
    const { bindings } = JSON.parse(readRegistryText(path)) as { bindings?: unknown };
    if (!Array.isArray(bindings)) return [];
    return bindings.flatMap((binding) =>
      [binding, ...(Array.isArray(binding?.earlier) ? binding.earlier : [])].flatMap((bound) =>
        typeof bound?.vault === "string" ? [bound.vault] : [],
      ),
    );
  } catch {
    return [];
  }
}

/**
 * The vault the config at `path` names. The config in force that cannot be
 * read is the fault to report; another one of the account names none.
 */
function vaultOfConfig(path: string, inForce: boolean): string | undefined {
  try {
    return discoverConfigAt(path).data["vault"];
  } catch (err) {
    if (inForce) throw err;
    return undefined;
  }
}

/**
 * Whether `path` is in use already, so that an update never stops a brain
 * that works: it holds a brain store or a `Brain/` folder, or it is a vault
 * this machine names (`VAULT_DIR`, the config, a profile, a linked project,
 * a binding of a store). As a project it is in use when it is linked.
 */
function isInUse(path: string, machine: RootMachine, use: RootUse): boolean {
  if (isDirectory(join(path, STORE_VAULT_DIR)) || isDirectory(join(path, BRAIN_ROOT_REL))) {
    return true;
  }
  const { dirs } = machine;
  const configPaths = [...new Set([machine.configPath, ...linkConfigPaths(dirs)])];
  const links = linksOf(configPaths);
  const named = [
    dirs.env["VAULT_DIR"],
    ...configPaths.map((config) => vaultOfConfig(config, config === machine.configPath)),
    ...configPaths.flatMap((config) =>
      Object.values(readProfilesRegistry(config, { tolerateParseError: true }).profiles).map(
        (profile) => profile.vault,
      ),
    ),
    ...links.map(([project, vault]) => (use === "project" ? project : vault)),
    ...boundVaults(dirs),
  ];
  const real = realPlace(path);
  return named.some(
    (vault) => vault && realPlace(expandTilde(vault, dirs.platform, dirs.home)) === real,
  );
}

/** A folder refused as a vault, a source or a project ({@link refuseBroadRoot}). */
export class BroadRootError extends Error {
  constructor(
    readonly path: string,
    readonly reason: BroadRootReason,
    message: string,
  ) {
    super(message);
    this.name = "BroadRootError";
  }
}

const CANNOT_BE: Readonly<Record<RootUse, string>> = Object.freeze({
  vault: "cannot be a vault",
  source: "cannot be a source",
  project: "cannot be linked as a project",
});

/**
 * Refuse `path` as a new vault, source or project when it is a folder of
 * {@link broadRootReason}: a brain there would hold the whole system, the
 * whole home folder, or keys. What is in use already passes, and that is
 * looked up only for a folder of the list.
 */
export function refuseBroadRoot(path: string, machine: RootMachine, use: RootUse = "vault"): void {
  const broad = broadRootOf(path, machine.dirs);
  if (broad === null || isInUse(path, machine, use)) return;
  const other =
    broad.reason === "home-folder"
      ? "name a folder inside it"
      : broad.reason === "key-folder"
        ? "name another folder, not one inside it"
        : "name a folder of its own";
  const example = use === "vault" && broad.example !== null ? `, for example ${broad.example}` : "";
  throw new BroadRootError(
    path,
    broad.reason,
    `${path} ${broad.what} and ${CANNOT_BE[use]}; ${other}${example}`,
  );
}
