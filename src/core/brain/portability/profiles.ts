/**
 * Named multi-vault profiles (Vault portability suite, Feature 4).
 *
 * A profile registry (name -> vault path) stored as JSON in a
 * `profiles.json` beside the config file, with list / create / switch.
 * Activation is a pointer in that file - NOT a filesystem symlink, which
 * syncs inconsistently across devices under Syncthing. `resolveVault`
 * consults the active profile (`resolveActiveProfileVault` of the paths
 * door) before the bare config `vault` key; with no profiles file the
 * brain behaves exactly as before.
 *
 * The read side of the registry, its path, its size limit and its one
 * parser, lives in the kernel paths module
 * (`core/paths/vault-pointer.ts`), where the vault resolution reads it.
 * This file holds the writers and the listing.
 */

import { mkdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { atomicWriteFileSync } from "../../fs-atomic.ts";
import { lockDirSync } from "../../fs-lock.ts";
import {
  profilesPath,
  readProfilesRegistry,
  refuseBroadRoot,
  requirePlatformDirsEnv,
  type PlatformDirsEnv,
  type ProfilesRegistry,
} from "../../paths/index.ts";

/** Bounded-retry budget for the registry lock: 10 x 50ms ~ 500ms. */
const LOCK_MAX_ATTEMPTS = 10;
const LOCK_RETRY_MS = 50;
const LOCK_STALE_MS = 10_000;

export interface VaultProfile {
  readonly name: string;
  readonly vault: string;
  readonly active: boolean;
}

export interface ProfilesListing {
  readonly profiles: ReadonlyArray<VaultProfile>;
  readonly active: string | null;
}

function save(configPath: string, data: ProfilesRegistry): void {
  const path = profilesPath(configPath);
  mkdirSync(dirname(path), { recursive: true });
  // Stable key order for byte-identical writes under Syncthing.
  const ordered: ProfilesRegistry = {
    active: data.active,
    profiles: Object.fromEntries(
      Object.keys(data.profiles)
        .toSorted()
        .map((k) => [k, data.profiles[k]!]),
    ),
  };
  atomicWriteFileSync(path, JSON.stringify(ordered, null, 2) + "\n");
}

/** List every profile plus the active pointer. */
export function listProfiles(configPath: string): ProfilesListing {
  const data = readProfilesRegistry(configPath, { tolerateParseError: true });
  const profiles = Object.keys(data.profiles)
    .toSorted()
    .map((name) => ({
      name,
      vault: data.profiles[name]!.vault,
      active: data.active === name,
    }));
  return { profiles, active: data.active };
}

/**
 * Create a named profile pointing at a vault path.
 *
 * Refuses four things it used to accept:
 *
 *   - an existing name. The assignment was a silent overwrite, so a typo'd
 *     `create` retargeted a live profile and the old path was gone with no
 *     record of it. Renaming or repointing is a deliberate act, not a
 *     side effect of `create`.
 *   - a target that is not a directory, with the same error shape
 *     {@link switchProfile} already uses. Checking only at switch time let
 *     a mistyped path sit in the registry until activation.
 *   - a folder that is no vault (`refuseBroadRoot`): the root of a file
 *     system, a system folder, the home folder or a folder that holds keys,
 *     unless a brain stands there already.
 *   - an unserialized mutation. Load-mutate-save over one JSON file loses
 *     an update when two processes (CLI plus MCP server, two agents)
 *     create at once, and the loser vanishes without an error.
 *
 * The exclusivity check is inside the lock, so it is a decision on the
 * same bytes that are written back rather than a TOCTOU read.
 */
export function createProfile(
  configPath: string,
  name: string,
  vault: string,
  dirs: PlatformDirsEnv,
): void {
  requirePlatformDirsEnv(dirs, "createProfile");
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new Error("profile name must not be empty");
  const trimmedVault = vault.trim();
  if (trimmedVault.length === 0) throw new Error("profile vault must not be empty");
  assertVaultDirectory(trimmed, trimmedVault);
  refuseBroadRoot(trimmedVault, { dirs, configPath });
  // Kept in full: a relative path would name another folder for a command
  // that runs elsewhere, one the check above never saw.
  const kept = resolve(trimmedVault);

  withRegistryLock(configPath, () => {
    const data = readProfilesRegistry(configPath);
    if (Object.hasOwn(data.profiles, trimmed)) {
      throw new Error(`profile '${trimmed}' already exists`);
    }
    data.profiles[trimmed] = { vault: kept };
    save(configPath, data);
  });
}

/**
 * Serialize a registry mutation on the directory that holds it - the same
 * bounded-retry sync lock `resolveDeviceId` and the log writer take on
 * their own directories. `proper-lockfile`'s sync API refuses the
 * `retries` option, so the loop is spelled out; a lock still busy after
 * the budget surfaces as ELOCKED rather than a lost update.
 */
function withRegistryLock<T>(configPath: string, mutate: () => T): T {
  const dir = dirname(profilesPath(configPath));
  mkdirSync(dir, { recursive: true });
  let release: (() => void) | undefined;
  let lastError: unknown;
  for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS; attempt++) {
    try {
      release = lockDirSync(dir, { stale: LOCK_STALE_MS });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ELOCKED") throw err;
      lastError = err;
      if (attempt < LOCK_MAX_ATTEMPTS - 1) Bun.sleepSync(LOCK_RETRY_MS);
    }
  }
  if (!release) throw lastError;
  try {
    return mutate();
  } finally {
    release();
  }
}

/** Shared by create and switch so both refuse a bad target identically. */
function assertVaultDirectory(name: string, vault: string): void {
  if (!isDirectory(vault)) {
    throw new Error(`profile '${name}' points at a path that is not a directory: ${vault}`);
  }
}

/**
 * Activate a named profile. Throws if the profile does not exist, or if
 * its recorded vault path is not an existing directory.
 *
 * The directory check exists because activation used to succeed against
 * a path that was never there, and the failure surfaced in a LATER
 * process - as a Brain tree materialized under the mis-resolved root by
 * the first write, which is indistinguishable from a vault where
 * nothing has been recorded yet (context-integrity-gates, Unit J). The
 * check is on the MUTATING call only; `resolveActiveProfileVault` stays
 * read-only and never throws.
 */
export function switchProfile(configPath: string, name: string): void {
  withRegistryLock(configPath, () => {
    const data = readProfilesRegistry(configPath);
    const profile = data.profiles[name];
    if (!profile) {
      throw new Error(`unknown profile '${name}'`);
    }
    assertVaultDirectory(name, profile.vault);
    data.active = name;
    save(configPath, data);
  });
}

/** True when `path` exists and is a directory. Never throws. */
function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
