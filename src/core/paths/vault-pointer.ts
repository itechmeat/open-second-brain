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
 * (`brain/scope-identity.ts`) read it. The writers and the
 * linked-projects registry stay with the portability module
 * (`brain/portability/pointer.ts` and `profiles.ts`); readers take these
 * names from the paths door. Nothing here writes.
 */

import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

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

/**
 * Fail-soft pointer resolution for `resolveVault`: the nearest pointer's
 * vault when it parses cleanly AND the vault directory exists; null
 * otherwise. A malformed pointer or a dangling target never throws here -
 * `project status` is the surface that reports those.
 */
export function resolvePointerVault(startDir: string): string | null {
  const probe = findVaultPointer(startDir);
  if (probe === null || probe.pointer === null) return null;
  if (!isDirectory(probe.pointer.vault)) return null;
  return probe.pointer.vault;
}

// ----- The profiles registry -------------------------------------------------

/** The parsed profiles registry: the active name and the vault of each profile. */
export interface ProfilesRegistry {
  active: string | null;
  profiles: Record<string, { vault: string }>;
}

/** The largest registry read; one holds a name and a path per profile. */
export const PROFILES_MAX_BYTES = 1024 * 1024;

/**
 * The registry's text, read only as a regular file (a link followed only
 * to one) of at most {@link PROFILES_MAX_BYTES}, opened without waiting: a
 * FIFO or a device at its place is a malformed registry, so resolving the
 * vault (the Stop hook does) never waits on it. Throws when it is no such
 * file.
 */
function readRegistryText(path: string): string {
  const read = readRegularHeadBytes(path, PROFILES_MAX_BYTES, Number.MAX_SAFE_INTEGER);
  if (read === null) throw new Error("not a regular file that can be read");
  if (!read.atEndOfFile) throw new Error(`larger than ${PROFILES_MAX_BYTES} bytes`);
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
