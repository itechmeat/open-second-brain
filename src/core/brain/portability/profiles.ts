/**
 * Named multi-vault profiles (Vault portability suite, Feature 4).
 *
 * A profile registry (name -> vault path) stored as JSON in a
 * `profiles.json` beside the config file, with list / create / switch.
 * Activation is a pointer in that file - NOT a filesystem symlink, which
 * syncs inconsistently across devices under Syncthing. `resolveVault`
 * consults {@link resolveActiveProfileVault} before the bare config
 * `vault` key; with no profiles file the brain behaves exactly as before.
 *
 * This module is standalone (no import of config.ts) so config.ts can
 * depend on it without a cycle.
 *
 * The registry is read only as a regular file (a link followed only to
 * one) of at most {@link PROFILES_MAX_BYTES}, opened without waiting: a
 * FIFO or a device at its place is read as a malformed registry, so
 * resolving the vault (the Stop hook does) never waits on it.
 */

import { existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import { readRegularHeadBytes } from "../../board/regular-file.ts";
import { atomicWriteFileSync } from "../../fs-atomic.ts";
import { lockDirSync } from "../../fs-lock.ts";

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

interface ProfilesFile {
  active: string | null;
  profiles: Record<string, { vault: string }>;
}

const EMPTY: ProfilesFile = { active: null, profiles: {} };

/** The largest registry read; one holds a name and a path per profile. */
export const PROFILES_MAX_BYTES = 1024 * 1024;

/** The registry's text, read as the module docblock says; throws when it is no such file. */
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

function load(configPath: string, opts: { tolerateParseError?: boolean } = {}): ProfilesFile {
  const path = profilesPath(configPath);
  if (!existsSync(path)) return { active: null, profiles: {} };
  try {
    const raw = JSON.parse(readRegistryText(path)) as Partial<ProfilesFile>;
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
    // Read-only callers tolerate a malformed registry (treat as empty);
    // mutating callers must fail fast so a save() does not clobber a file
    // we could not parse, silently dropping every stored profile.
    if (!opts.tolerateParseError) {
      throw new Error(`profiles registry is malformed: ${path}`, { cause: exc });
    }
    return { ...EMPTY };
  }
}

function save(configPath: string, data: ProfilesFile): void {
  const path = profilesPath(configPath);
  mkdirSync(dirname(path), { recursive: true });
  // Stable key order for byte-identical writes under Syncthing.
  const ordered: ProfilesFile = {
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
  const data = load(configPath, { tolerateParseError: true });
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
 * Refuses three things it used to accept:
 *
 *   - an existing name. The assignment was a silent overwrite, so a typo'd
 *     `create` retargeted a live profile and the old path was gone with no
 *     record of it. Renaming or repointing is a deliberate act, not a
 *     side effect of `create`.
 *   - a target that is not a directory, with the same error shape
 *     {@link switchProfile} already uses. Checking only at switch time let
 *     a mistyped path sit in the registry until activation.
 *   - an unserialized mutation. Load-mutate-save over one JSON file loses
 *     an update when two processes (CLI plus MCP server, two agents)
 *     create at once, and the loser vanishes without an error.
 *
 * The exclusivity check is inside the lock, so it is a decision on the
 * same bytes that are written back rather than a TOCTOU read.
 */
export function createProfile(configPath: string, name: string, vault: string): void {
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new Error("profile name must not be empty");
  const trimmedVault = vault.trim();
  if (trimmedVault.length === 0) throw new Error("profile vault must not be empty");
  assertVaultDirectory(trimmed, trimmedVault);

  withRegistryLock(configPath, () => {
    const data = load(configPath);
    if (Object.hasOwn(data.profiles, trimmed)) {
      throw new Error(`profile '${trimmed}' already exists`);
    }
    data.profiles[trimmed] = { vault: trimmedVault };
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
    const data = load(configPath);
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

/**
 * Vault path of the active profile, or `null` when no profile is active
 * (or the active pointer dangles). Read-only; never throws.
 */
export function resolveActiveProfileVault(configPath: string): string | null {
  const data = load(configPath, { tolerateParseError: true });
  if (data.active === null) return null;
  return data.profiles[data.active]?.vault ?? null;
}
