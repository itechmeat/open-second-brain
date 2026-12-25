/**
 * What the migration puts into this machine's device config (design D14
 * items 3 and 15), and what a rollback takes back out:
 *
 *  - The MCP token map: the per-vault `mcp-tokens.json` is copied to the
 *    device-config copy beside the machine config
 *    (`brain/secrets/device-token-path.ts`), which the MCP transport reads
 *    first, so a server with no vault still authenticates the tokens
 *    minted before the switch. The copy is written owner-only from its
 *    first byte and exclusively, so a device copy already there (or one a
 *    concurrent mint writes meanwhile) is never overwritten. The copy is
 *    noted in the migration folder; a rollback makes the per-vault file the
 *    token map again: an unchanged copy is removed, and a copy that changed
 *    since (tokens minted, rotated or revoked after the switch) is written
 *    back over the per-vault file when that file did not change since the
 *    copy, so no revoked token authenticates again and no newer one stops.
 *    When both changed, the device copy is set aside and reported. A map
 *    that was on the machine before the migration and differs from the
 *    vault's stays where it is, noted as such. In both cases the rollback
 *    first revokes in the vault's map every token the device map says was
 *    revoked or rotated away, so none of them authenticates again, and
 *    takes over the limits the device map holds for a token of both.
 *  - The device keys of `_brain.yaml`: each changed device key the import
 *    reports is appended to the machine config as `<key>: <JSON value>`,
 *    the form the settings reader parses, unless the config already sets
 *    that key (the user's value stays). `setConfigValue` is not used: it
 *    rewrites every line as a quoted string, which would turn the user's
 *    typed device values into strings.
 */

import { createHash } from "node:crypto";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { narrowerTokenLimits, tokenMapVersion } from "../brain/secrets/index.ts";
import type { deviceTokenStorePath, tokenStorePath } from "../brain/secrets/index.ts";
import { requireMembers, type OwnerProtection } from "../paths/index.ts";
import { withLocalLock } from "../store/local-lock.ts";
import { restrictToOwner } from "./owner-acl.ts";
import { discoverConfig, privateConfigMode } from "../config.ts";
import {
  atomicCopyFileSync,
  atomicWriteFileSync,
  isFileAlreadyExists,
  removeTreeSync,
  renameWithRetry,
} from "../fs-atomic.ts";

const TOKEN_COPY_NOTE = "device-tokens.json";

const sha256 = (path: string): string =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

/** Where the token map of a vault and its copy on this device lie, from the door of the secrets. */
export interface TokenMapPaths {
  readonly tokenStorePath: typeof tokenStorePath;
  readonly deviceTokenStorePath: typeof deviceTokenStorePath;
}

/** What became of the vault's MCP token map. */
export type DeviceTokenPlacement =
  | { readonly status: "none" }
  | {
      readonly status: "copied" | "same" | "kept";
      readonly path: string;
      /** Where a device copy that could not be parsed was moved, when there was one. */
      readonly set_aside?: string;
    };

/** Whether the token map at `path` parses as JSON. */
function parses(path: string): boolean {
  try {
    JSON.parse(readFileSync(path, "utf8"));
    return true;
  } catch {
    return false;
  }
}

/**
 * Create `target` with the bytes of `source`, owner-only and whole or not
 * at all. False when something is there already. The bytes are written in a
 * folder of their own that is restricted to its owner first, and reach
 * `target` with their restriction: Windows ignores the mode, and the folder
 * of the machine config is not the secrets folder.
 */
export function createOwnerOnly(
  source: string,
  target: string,
  protectToOwner: OwnerProtection,
): boolean {
  if (existsSync(target)) return false;
  const staging = `${target}.place-${randomBytes(6).toString("hex")}`;
  let failure: unknown;
  try {
    mkdirSync(staging, { recursive: true, mode: 0o700 });
    const staged = join(staging, "map.json");
    const restricted = (path: string, kind: "directory" | "file"): void => {
      if (protectToOwner(path, kind)) return;
      throw new Error(
        `the MCP token map was not placed at ${target}: ${path} could not be restricted to the ` +
          "current user. Resolve the icacls warning above and run the command again",
      );
    };
    restricted(staging, "directory");
    atomicCopyFileSync(source, staged, { mode: 0o600, exactMode: true });
    restricted(staged, "file");
    try {
      linkSync(staged, target);
    } catch (error) {
      if (isFileAlreadyExists(error)) return false;
      // A file system without hard links: a rename, once nothing is there,
      // under the lock a writer of the map takes, since a rename replaces.
      return withLocalLock(target, () => {
        if (existsSync(target)) return false;
        renameWithRetry(staged, target);
        return true;
      });
    }
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    removeTreeSync(staging, { after: failure });
  }
  return true;
}

/** The note of the copy: where it is and what was copied. */
interface TokenCopyNote {
  readonly path: string;
  readonly sha256: string;
  /** The device file was there already, with the same bytes: a rollback leaves it. */
  readonly found?: boolean;
  /**
   * Whether the copy was made: a device file that differs from it is that copy,
   * changed since. False in the note written before the copy; absent in one of
   * 2.6.4 or earlier, which wrote its note only after the copy.
   */
  readonly placed?: boolean;
}

function readTokenNote(migrationDir: string): TokenCopyNote | null {
  try {
    const note = JSON.parse(
      readFileSync(join(migrationDir, TOKEN_COPY_NOTE), "utf8"),
    ) as Partial<TokenCopyNote> | null;
    return typeof note?.path === "string" && typeof note.sha256 === "string"
      ? (note as TokenCopyNote)
      : null;
  } catch {
    return null;
  }
}

/** The device map that was there before the migration and stayed (`kept`), or null. */
function readKeptMap(migrationDir: string): string | null {
  try {
    const note = JSON.parse(readFileSync(join(migrationDir, TOKEN_COPY_NOTE), "utf8")) as {
      readonly kept?: unknown;
    } | null;
    return typeof note?.kept === "string" ? note.kept : null;
  } catch {
    return null;
  }
}

function writeTokenNote(migrationDir: string, note: TokenCopyNote): void {
  atomicWriteFileSync(join(migrationDir, TOKEN_COPY_NOTE), `${JSON.stringify(note)}\n`);
}

/**
 * Copy `vault`'s MCP token map to the device-config copy (see the module
 * header). `kept`: a different device copy was already there and stays. One
 * that does not parse authenticates nobody (an earlier release stopped in
 * the middle of this copy): it is set aside and the vault's map is copied.
 *
 * The note is written before the copy, so a run stopped between the two, and
 * run again, still knows the copy as its own: without it a rollback would
 * bring the vault's old map back, revoked tokens included. A copy of its own
 * that nobody changed gives way to the vault's map, which is the live one
 * until the switch.
 */
export function placeDeviceTokens(
  vault: string,
  configPath: string,
  migrationDir: string,
  paths: TokenMapPaths,
): DeviceTokenPlacement {
  requireMembers(
    paths,
    ["tokenStorePath", "deviceTokenStorePath"],
    "the placing of the MCP token map",
  );
  const source = paths.tokenStorePath(vault, restrictToOwner);
  if (!existsSync(source)) return { status: "none" };
  const target = paths.deviceTokenStorePath(configPath);
  const noted = readTokenNote(migrationDir);
  let aside: string | null = null;
  if (existsSync(target)) {
    const [there, wanted] = [sha256(target), sha256(source)];
    const own = noted !== null && noted.found !== true && noted.path === target;
    if (there === wanted) {
      if (!own || noted.sha256 !== there || noted.placed !== true) {
        writeTokenNote(migrationDir, {
          path: target,
          sha256: there,
          ...(own ? { placed: true } : { found: true }),
        });
      }
      return { status: "same", path: target };
    }
    if (own && noted.sha256 === there) rmSync(target, { force: true });
    else if (!parses(target) && parses(source)) {
      aside = `${target}.unreadable`;
      try {
        renameWithRetry(target, aside);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        // Another process set it aside first.
        aside = null;
      }
    }
  }
  const claimed = !existsSync(target);
  const wanted = sha256(source);
  if (claimed) writeTokenNote(migrationDir, { path: target, sha256: wanted, placed: false });
  // Owner-only from its first byte, and exclusive: a device copy already
  // there, or one a concurrent mint writes meanwhile, is never replaced.
  if (!createOwnerOnly(source, target, restrictToOwner)) {
    // The note of a copy an earlier run made stays, whatever changed since: a
    // rollback hands that map back or sets it aside. A map someone else made
    // with the same bytes is noted as found, as above. Any other map there is
    // not the migration's to hand back or to remove.
    const changedCopy =
      !claimed &&
      noted !== null &&
      noted.found !== true &&
      noted.placed !== false &&
      noted.path === target;
    const same = sha256(target) === wanted;
    if (!changedCopy && same) {
      writeTokenNote(migrationDir, { path: target, sha256: wanted, found: true });
    } else if (!changedCopy) {
      // Named without a hash, so no release reads a copy of its own in it: a
      // rollback takes the revocations of this map to the vault's.
      atomicWriteFileSync(
        join(migrationDir, TOKEN_COPY_NOTE),
        `${JSON.stringify({ kept: target })}\n`,
      );
    }
    return {
      status: same ? "same" : "kept",
      path: target,
      ...(aside !== null ? { set_aside: aside } : {}),
    };
  }
  writeTokenNote(migrationDir, { path: target, sha256: wanted, placed: true });
  return { status: "copied", path: target, ...(aside !== null ? { set_aside: aside } : {}) };
}

/** Replace `target` with the bytes of `source`, owner-only, through a temp name. */
function writeOwnerOnlyOver(source: string, target: string): void {
  const temp = `${target}.rollback-${randomBytes(6).toString("hex")}`;
  try {
    createOwnerOnly(source, temp, restrictToOwner);
    renameWithRetry(temp, target);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** The token map in the vault, as a rollback found it. */
export interface VaultTokenMap {
  /**
   * The file in the vault. Not `tokenStorePath`: while the device is switched
   * that names the copy in this machine's state.
   */
  readonly path: string;
  /** The hash of the version the rollback's restore put back, or null. */
  readonly restored: string | null;
}

/**
 * Whether the vault's map is one the device copy came after: the map the
 * migration copied, or the one the rollback's restore put back.
 */
function isEarlierMap(map: VaultTokenMap, note: TokenCopyNote): boolean {
  if (!existsSync(map.path)) return false;
  const sum = sha256(map.path);
  return sum === note.sha256 || sum === map.restored;
}

interface TokenMapEntry {
  status?: string;
  /** The limits as the file holds them; the door of the secrets says what they mean. */
  access?: unknown;
  expires_at?: unknown;
  readonly token_hash?: string;
  readonly created_at?: string;
  readonly rotated_at?: string;
}

interface TokenMapFile {
  version?: number;
  readonly tokens?: Record<string, TokenMapEntry>;
}

function tokenMapAt(path: string): TokenMapFile | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as TokenMapFile | null;
  } catch {
    return null;
  }
}

/** Whether the device map no longer accepts the material the vault's map still accepts. */
function endedOnDevice(token: TokenMapEntry, here: TokenMapEntry): boolean {
  if (token.status === "revoked") return false;
  if ((token.rotated_at ?? "") > (here.rotated_at ?? "")) return false;
  return here.status === "revoked" || here.token_hash !== token.token_hash;
}

/** Hold `token` to the narrower of its limits and those of `here`; true when that changed it. */
function takeLimits(token: TokenMapEntry, here: TokenMapEntry): boolean {
  const { access, expires_at } = narrowerTokenLimits(token, here);
  if (access === token.access && expires_at === token.expires_at) return false;
  // The narrower limit is absent only where this token has none either.
  if (access !== undefined) token.access = access;
  if (expires_at !== undefined) token.expires_at = expires_at;
  return true;
}

/**
 * Take over into the map at `vaultPath` what the device map took away from
 * a token since: one it holds as revoked and one it rotated are revoked, and
 * of two sets of limits the narrower holds. A token is the same in both maps
 * by its name and the time it was minted; the material of one rotated in the
 * vault later than on the device stays, as does any other token. A map that
 * holds a limit is written in the version that says so, or a release that
 * knows no limits would read the token as a full one. The map keeps the
 * restriction to its owner, and one with nothing to take over keeps its bytes.
 */
function restrictInVaultMap(devicePath: string, vaultPath: string): void {
  const vaultMap = tokenMapAt(vaultPath);
  const tokens = vaultMap?.tokens;
  if (vaultMap === null || tokens === undefined) return;
  const device = tokenMapAt(devicePath)?.tokens ?? {};
  let changed = false;
  for (const [name, token] of Object.entries(tokens)) {
    const here = device[name];
    if (here === undefined || here.created_at !== token.created_at) continue;
    if (endedOnDevice(token, here)) {
      token.status = "revoked";
      changed = true;
    }
    if (takeLimits(token, here)) changed = true;
  }
  if (!changed) return;
  const version = tokenMapVersion(tokens);
  if (version > (vaultMap.version ?? 1)) vaultMap.version = version;
  atomicWriteFileSync(vaultPath, `${JSON.stringify(vaultMap, null, 2)}\n`, {
    mode: 0o600,
    exactMode: true,
  });
  restrictToOwner(vaultPath, "file");
}

/**
 * Give the vault's token map the content of the device copy while the device
 * is still switched, and note it: once the switch is cleared the vault's map
 * is read, and a rollback stopped right there would else leave it as it was
 * before the migration, with every token revoked since live again. The copy
 * stays until {@link removeDeviceTokens}.
 */
export function handBackDeviceTokens(migrationDir: string, map: VaultTokenMap): void {
  const note = readTokenNote(migrationDir);
  if (note === null) {
    const kept = readKeptMap(migrationDir);
    if (kept !== null) restrictInVaultMap(kept, map.path);
    return;
  }
  if (!existsSync(note.path)) return;
  if (!isEarlierMap(map, note)) {
    restrictInVaultMap(note.path, map.path);
    return;
  }
  if (sha256(map.path) !== sha256(note.path)) writeOwnerOnlyOver(note.path, map.path);
  writeTokenNote(migrationDir, { ...note, sha256: sha256(map.path) });
}

/**
 * Undo {@link placeDeviceTokens} for a rollback (see the module header):
 * the device copy is written back over the vault's token map when that map
 * is an earlier one ({@link isEarlierMap}), then removed; when both changed
 * since the copy it is set aside as `<file>.rolled-back`. Nothing is deleted
 * that the migration did not write. Returns the path set aside, or null.
 */
export function removeDeviceTokens(migrationDir: string, map: VaultTokenMap): string | null {
  const note = readTokenNote(migrationDir);
  if (note === null) {
    rmSync(join(migrationDir, TOKEN_COPY_NOTE), { force: true });
    return null;
  }
  let aside: string | null = null;
  if (existsSync(note.path)) {
    handBackDeviceTokens(migrationDir, map);
    const device = sha256(note.path);
    const same = existsSync(map.path) && sha256(map.path) === device;
    if (same || device === note.sha256) {
      if (note.found !== true) rmSync(note.path, { force: true });
    } else {
      aside = `${note.path}.rolled-back`;
      renameSync(note.path, aside);
    }
  }
  rmSync(join(migrationDir, TOKEN_COPY_NOTE), { force: true });
  return aside;
}

/** What the migration did with the device keys of `_brain.yaml`. */
export interface DeviceConfigWrite {
  /** The machine config the keys went to. */
  readonly path: string;
  /** Config lines appended. */
  readonly written: ReadonlyArray<string>;
  /** Config keys the machine config already set, left as they were. */
  readonly kept: ReadonlyArray<string>;
}

/** The keys a machine config file sets (`key:` at the start of a line). */
function configKeys(text: string): Set<string> {
  const keys = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const at = line.indexOf(":");
    if (at > 0) keys.add(line.slice(0, at).trim());
  }
  return keys;
}

/** Append each `<key>: <value>` line whose key the machine config does not set yet. */
export function writeDeviceSettings(
  lines: ReadonlyArray<{ readonly line: string }>,
  configPath: string | undefined,
): DeviceConfigWrite {
  const path = discoverConfig(configPath).path;
  const before = existsSync(path) ? readFileSync(path, "utf8") : "";
  const present = configKeys(before);
  const written: string[] = [];
  const kept: string[] = [];
  for (const { line } of lines) {
    const key = line.slice(0, line.indexOf(":")).trim();
    if (present.has(key)) kept.push(key);
    else {
      written.push(line);
      present.add(key);
    }
  }
  if (written.length > 0) {
    const sep = before === "" || before.endsWith("\n") ? "" : "\n";
    let mode = 0o600;
    if (process.platform !== "win32") {
      const dir = dirname(path);
      const existed = existsSync(dir);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (!existed) chmodSync(dir, 0o700);
      if (existsSync(path)) mode = privateConfigMode(statSync(path).mode);
    }
    atomicWriteFileSync(
      path,
      `${before}${sep}${written.join("\n")}\n`,
      process.platform === "win32" ? { followLink: true } : { mode, followLink: true },
    );
  }
  return { path, written, kept };
}
