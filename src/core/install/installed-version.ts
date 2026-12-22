/**
 * The installed version, from a checked record.
 *
 * One reader decides which Open Second Brain version a machine has
 * installed for a working folder, and whether a given code root is that
 * version. Three later parts read it: the writer of the launcher's
 * pointer, the outdated-server guard and the notice to an outdated
 * session.
 *
 * For code under a Claude Code plugin cache
 * (`<home>/plugins/cache/<marketplace>/<plugin>/<folder>`) the record is
 * the host's `installed_plugins.json`, found from the code's own path
 * with no environment variable. The record counts only as the user's own
 * regular file that others cannot write, and an entry counts only when
 * it names a folder that is canonically a direct child of the plugin's
 * cache folder, named as a version, whose `package.json` names the
 * package at that version, or when it names the code's own folder whose
 * manifest names the package at any version (replaced in place); either
 * folder and its manifest are the user's, and a manifest or a record
 * that is a symbolic link is never read. A project entry counts only with
 * an absolute project path. For a checkout or a registry package the
 * `package.json` at the root decides, as before.
 *
 * What cannot be checked is never a verdict: an unreadable record, an
 * entry of another shape or a root of another shape give `unknown`.
 */

import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  opendirSync,
  openSync,
  readSync,
  realpathSync,
  type Dir,
  type Stats,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

import { underPluginCache } from "./origin.ts";
import { compareVersions, parseVersion } from "../text/index.ts";

export { compareVersions, parseVersion, type SemVer } from "../text/index.ts";

const PACKAGE_NAME = "open-second-brain";
/** The host's record of its installs, beside the `cache` folder it describes. */
const RECORD_NAME = "installed_plugins.json";
/** A record above this size is not read. */
const RECORD_MAX_BYTES = 1024 * 1024;
/** A `package.json` above this size is not read: no version is read from it. */
const MANIFEST_MAX_BYTES = 1024 * 1024;
/** How many entries of a plugin folder one listing looks at: a hook asks for the list. */
export const VERSION_FOLDERS_LOOKED_AT = 256;

/** Why the install record is not trusted. */
export type RecordReason =
  | "missing"
  | "unreadable"
  | "link"
  | "not-a-file"
  | "owner"
  | "others-writable"
  | "group"
  | "too-large"
  | "unparsable"
  | "no-entry";

/** Why a version folder is not trusted. */
export type VersionFolderReason =
  | "missing"
  | "link"
  | "not-a-version"
  | "manifest"
  | "manifest-link"
  | "owner";

const RECORD_TEXTS: Readonly<Record<RecordReason, string>> = {
  missing: "does not exist",
  unreadable: "cannot be read",
  link: "is a symbolic link",
  "not-a-file": "is not a regular file",
  owner: "is owned by another user",
  "others-writable": "can be written by others",
  group: "can be written by a group that is not the user's primary group",
  "too-large": "is larger than 1 MiB",
  unparsable: "does not parse",
  "no-entry": "names no installed version of Open Second Brain in the plugin cache",
};

const FOLDER_TEXTS: Readonly<Record<VersionFolderReason, string>> = {
  missing: "does not exist",
  link: "is not a direct child of its plugin folder once every link is resolved",
  "not-a-version": "is not named as a version",
  manifest: "holds no package.json naming Open Second Brain at the folder's own version",
  "manifest-link": "holds a package.json that is a symbolic link",
  owner: "is owned by another user",
};

/** The fixed text of a reason not to trust the install record at `path`. */
export function recordReasonText(reason: RecordReason, path: string): string {
  return `the install record ${path} ${RECORD_TEXTS[reason]}`;
}

/** The fixed text of a reason not to trust the version folder at `path`. */
export function versionFolderReasonText(reason: VersionFolderReason, path: string): string {
  return `${path} ${FOLDER_TEXTS[reason]}`;
}

const posix = process.platform !== "win32";

/**
 * The identity every owner check compares with: the user and the primary
 * group a file must be the user's own to count. The process's own by
 * default; a caller that runs for another account passes that account's.
 */
export interface Identity {
  /** The user's id, or `null` where the platform has no owner check. */
  readonly uid: number | null;
  /** The user's primary group id, or `null` where the platform has none. */
  readonly gid: number | null;
}

/** The options of the reader's functions: the identity to compare with. */
export interface IdentityOptions {
  readonly identity?: Identity;
}

/** The effective user's id, or `null` where the platform has none. */
function processUid(): number | null {
  if (!posix) return null;
  return typeof process.geteuid === "function" ? process.geteuid() : null;
}

/** The effective user's primary group id, or `null` where the platform has none. */
function processGid(): number | null {
  if (!posix) return null;
  return typeof process.getegid === "function" ? process.getegid() : null;
}

/** The identity an option names, else the process's own. */
function identityOf(options: IdentityOptions | undefined): Identity {
  return options?.identity ?? { uid: processUid(), gid: processGid() };
}

/** Whether a path is the user's own; true where the platform has no owner check. */
function ownedByUser(stat: { uid: number }, identity: Identity): boolean {
  return identity.uid === null || stat.uid === identity.uid;
}

/** The real path of `path`, or `null` when it cannot be resolved. */
function realPath(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/** The version a manifest's text names for the package, or `null`. */
function manifestVersionOf(text: string): string | null {
  try {
    const manifest = JSON.parse(text) as { name?: unknown; version?: unknown };
    return manifest.name === PACKAGE_NAME && typeof manifest.version === "string"
      ? manifest.version
      : null;
  } catch {
    return null;
  }
}

/**
 * The `package.json` of `folder` naming the package, or `null`: a
 * checkout's, read as it is (a link to it followed), but only as a regular
 * file of at most {@link MANIFEST_MAX_BYTES}, so a hook that asks the
 * verdict never waits on a FIFO or reads without end.
 */
function ownManifestVersion(folder: string): string | null {
  const real = realPath(join(folder, "package.json"));
  if (real === null) return null;
  let seen: Stats;
  try {
    seen = lstatSync(real);
  } catch {
    return null;
  }
  if (!seen.isFile()) return null;
  const text = readSeenFile(real, seen, MANIFEST_MAX_BYTES);
  return text === null ? null : manifestVersionOf(text);
}

/** `open(2)` refuses a link in the last segment; `0` where the platform has no such flag. */
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;
/** `open(2)` does not wait (a FIFO swapped in after the look); `0` where the platform has no such flag. */
const NO_WAIT = constants.O_NONBLOCK ?? 0;

/**
 * The text of the regular file `path` that `seen` (its `lstat`) describes,
 * read through a descriptor opened without following a link and without
 * waiting, and only when that descriptor is the same file: a link, a FIFO
 * or another file put in its place after the look is never read; nor is
 * one of more than `maxBytes` (by default 1 MiB), even one that grew after
 * the look. `null` when it cannot be read so. The launcher's writer reads
 * its pointer the same way.
 */
export function readSeenFile(
  path: string,
  seen: Stats,
  maxBytes: number = RECORD_MAX_BYTES,
): string | null {
  let fd: number;
  try {
    fd = openSync(path, constants.O_RDONLY | NO_FOLLOW | NO_WAIT);
  } catch {
    return null;
  }
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile()) return null;
    if (posix && (opened.ino !== seen.ino || opened.dev !== seen.dev)) return null;
    if (opened.size > maxBytes) return null;
    // One byte past the bound tells a file that grew past it.
    const buffer = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const read = readSync(fd, buffer, length, buffer.length - length, length);
      if (read === 0) break;
      length += read;
    }
    return length > maxBytes ? null : buffer.subarray(0, length).toString("utf8");
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/**
 * The version the `package.json` of the real folder `real` names, read only
 * when it is a regular file of the user and not a symbolic link (design
 * D1.2): a link of the user may lead to a manifest of anyone. Gives the
 * version, or why the manifest is not trusted.
 */
function trustedManifestVersion(
  real: string,
  identity: Identity,
): { readonly version: string } | { readonly reason: VersionFolderReason } {
  const path = join(real, "package.json");
  let seen: Stats;
  try {
    seen = lstatSync(path);
  } catch {
    return { reason: "manifest" };
  }
  if (seen.isSymbolicLink()) return { reason: "manifest-link" };
  if (!seen.isFile()) return { reason: "manifest" };
  if (posix && !ownedByUser(seen, identity)) return { reason: "owner" };
  const text = readSeenFile(path, seen, MANIFEST_MAX_BYTES);
  const version = text === null ? null : manifestVersionOf(text);
  return version === null ? { reason: "manifest" } : { version };
}

export interface VersionFolderCheck {
  readonly folder: string;
  /** The version the folder is named as, or `null` when it is not trusted. */
  readonly version: string | null;
  readonly trusted: boolean;
  readonly reason: VersionFolderReason | null;
}

/**
 * What a folder of a plugin folder holds, before its name is compared
 * with its version: the real folder must be a direct child of the plugin
 * folder's real path, named as a version and, on Linux and macOS, the
 * user's, and its manifest a regular file of the user naming the package.
 */
function trustedFolderVersion(
  folder: string,
  pluginFolder: string,
  identity: Identity,
): { readonly real: string; readonly version: string } | { readonly reason: VersionFolderReason } {
  const realPlugin = realPath(pluginFolder);
  const real = realPath(folder);
  if (realPlugin === null || real === null) return { reason: "missing" };
  if (dirname(real) !== realPlugin) return { reason: "link" };
  if (parseVersion(basename(real)) === null) return { reason: "not-a-version" };
  if (posix) {
    try {
      if (!ownedByUser(lstatSync(real), identity)) return { reason: "owner" };
    } catch {
      return { reason: "missing" };
    }
  }
  const manifest = trustedManifestVersion(real, identity);
  return "reason" in manifest ? manifest : { real, version: manifest.version };
}

/**
 * A folder is a version folder of a plugin folder when its real path is a
 * direct child of the plugin folder's real path, its name is a version,
 * and its `package.json` names the package with that same version. On
 * Linux and macOS the folder and its manifest must be the user's; their
 * mode is not checked, since a user whose umask is 002 has group-writable
 * cache folders. A manifest that is a symbolic link is not trusted: a
 * link of the user may lead to a manifest of anyone.
 */
export function checkVersionFolder(
  folder: string,
  pluginFolder: string,
  options?: IdentityOptions,
): VersionFolderCheck {
  const found = trustedFolderVersion(folder, pluginFolder, identityOf(options));
  if ("reason" in found) return { folder, version: null, trusted: false, reason: found.reason };
  const name = basename(found.real);
  if (found.version !== name) {
    return { folder, version: null, trusted: false, reason: "manifest" };
  }
  return { folder, version: name, trusted: true, reason: null };
}

/**
 * The version of the code's own folder replaced in place (design D1.3, the
 * second case): every rule of a version folder holds but the equality of
 * the folder's name and its manifest's version, which must still be a
 * version (a `dev` or a broken manifest is not). `null` when the folder is
 * not trusted so.
 */
function ownFolderVersion(own: string, pluginFolder: string, identity: Identity): string | null {
  const found = trustedFolderVersion(own, pluginFolder, identity);
  if ("reason" in found || parseVersion(found.version) === null) return null;
  return found.version;
}

export interface VersionFolder {
  readonly folder: string;
  readonly version: string;
}

/**
 * The version folders of a plugin folder, lowest version first, among the
 * first {@link VERSION_FOLDERS_LOOKED_AT} entries it lists: a hook asks
 * this, so a flood of entries costs a bounded look.
 */
export function listVersionFolders(
  pluginFolder: string,
  options?: IdentityOptions,
): VersionFolder[] {
  const names: string[] = [];
  let dir: Dir;
  try {
    dir = opendirSync(pluginFolder);
  } catch {
    return [];
  }
  try {
    for (let entry = dir.readSync(); entry !== null; entry = dir.readSync()) {
      names.push(entry.name);
      if (names.length === VERSION_FOLDERS_LOOKED_AT) break;
    }
  } catch {
    // what was listed stands
  } finally {
    dir.closeSync();
  }
  const folders: VersionFolder[] = [];
  for (const name of names) {
    const check = checkVersionFolder(join(pluginFolder, name), pluginFolder, options);
    if (check.trusted && check.version !== null)
      folders.push({ folder: check.folder, version: check.version });
  }
  const byVersion = (a: VersionFolder, b: VersionFolder): number =>
    compareVersions(a.version, b.version) ?? 0;
  return folders.toSorted(byVersion);
}

/** Where the code root lies, which decides what is read. */
export type InstallLayout = "plugin-cache" | "cache-other-shape" | "other";

interface CacheLocation {
  readonly home: string;
  readonly marketplace: string;
  readonly plugin: string;
  readonly folder: string;
  readonly pluginFolder: string;
  readonly recordPath: string;
  readonly key: string;
}

/**
 * The plugin cache a root lies in: the last `plugins/cache` pair of its
 * real path followed by exactly three segments (marketplace, plugin,
 * folder), or `null` for any other shape.
 */
function locateCache(root: string): CacheLocation | null {
  const real = realPath(root) ?? resolve(root);
  const parts = real.replaceAll("\\", "/").split("/").filter(Boolean);
  let found = -1;
  for (let index = 0; index + 1 < parts.length; index += 1) {
    if (parts[index]?.toLowerCase() === "plugins" && parts[index + 1]?.toLowerCase() === "cache") {
      found = index;
    }
  }
  if (found === -1 || parts.length !== found + 5) return null;
  let home = real;
  for (let level = 0; level < 5; level += 1) home = dirname(home);
  const [marketplace, plugin, folder] = parts.slice(found + 2) as [string, string, string];
  return {
    home,
    marketplace,
    plugin,
    folder,
    pluginFolder: dirname(real),
    recordPath: join(home, "plugins", RECORD_NAME),
    key: `${plugin}@${marketplace}`,
  };
}

/**
 * The host's install record a code root's own path names (design D1.3):
 * `<home>/plugins/installed_plugins.json` for a root under
 * `<home>/plugins/cache/<marketplace>/<plugin>/<folder>`, else `null`. The
 * one rule every reader of the record follows; nothing but this module
 * reads the record.
 */
export function installRecordPathOf(root: string): string | null {
  return locateCache(root)?.recordPath ?? null;
}

/** A counted entry of the record: a version the host installed, and where. */
export interface InstalledEntry {
  readonly scope: "user" | "project" | "local";
  /** The real path of the entry's `projectPath`, or `null` for `user`. */
  readonly projectPath: string | null;
  /** The real path of the folder the entry names. */
  readonly installPath: string;
  /** The version that folder's `package.json` holds. */
  readonly version: string;
}

export interface SkippedEntry {
  readonly path: string;
  readonly reason: VersionFolderReason;
  readonly text: string;
}

/** The host's record as the code's root sees it. */
export interface InstallRecord {
  readonly layout: InstallLayout;
  /** The record's path, or `null` when the root lies in no plugin cache of the known shape. */
  readonly path: string | null;
  /** The key the entries are read under: `<plugin>@<marketplace>`. */
  readonly key: string | null;
  readonly usable: boolean;
  /** Why the record is not trusted, or `null`. */
  readonly reason: RecordReason | null;
  /** The fixed text of the reason, or `null`. */
  readonly text: string | null;
  /** The counted entries. */
  readonly entries: readonly InstalledEntry[];
  /** The entries that named no trusted version folder, with their reasons. */
  readonly skipped: readonly SkippedEntry[];
}

function unusableRecord(
  location: CacheLocation | null,
  layout: InstallLayout,
  reason: RecordReason | null,
): InstallRecord {
  const path = location?.recordPath ?? null;
  return {
    layout,
    path,
    key: location?.key ?? null,
    usable: false,
    reason,
    text: reason !== null && path !== null ? recordReasonText(reason, path) : null,
    entries: [],
    skipped: [],
  };
}

/** Whether a project path is absolute on this platform: a root, a drive or a UNC path. */
function absoluteProjectPath(path: string): boolean {
  return posix ? isAbsolute(path) : /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(path);
}

function entryScope(value: unknown): InstalledEntry["scope"] | null {
  return value === "user" || value === "project" || value === "local" ? value : null;
}

/**
 * Reads the install record that the code root's own path names, and
 * counts its entries: the root's plugin cache decides the record, so a
 * relocated Claude Code home works and no environment variable is read.
 */
export function readInstallRecord(root: string, options?: IdentityOptions): InstallRecord {
  const identity = identityOf(options);
  const location = locateCache(root);
  if (location === null) {
    return unusableRecord(null, underPluginCache(root) ? "cache-other-shape" : "other", null);
  }
  const { recordPath, pluginFolder } = location;
  let stat;
  try {
    stat = lstatSync(recordPath);
  } catch (error) {
    return unusableRecord(
      location,
      "plugin-cache",
      (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable",
    );
  }
  if (stat.isSymbolicLink()) return unusableRecord(location, "plugin-cache", "link");
  if (!stat.isFile()) return unusableRecord(location, "plugin-cache", "not-a-file");
  if (posix) {
    if (!ownedByUser(stat, identity)) return unusableRecord(location, "plugin-cache", "owner");
    if ((stat.mode & 0o002) !== 0)
      return unusableRecord(location, "plugin-cache", "others-writable");
    if ((stat.mode & 0o020) !== 0 && identity.gid !== null && stat.gid !== identity.gid) {
      return unusableRecord(location, "plugin-cache", "group");
    }
  }
  if (stat.size > RECORD_MAX_BYTES) return unusableRecord(location, "plugin-cache", "too-large");
  // Read through the file that was checked, never a link put in its place.
  const text = readSeenFile(recordPath, stat);
  if (text === null) return unusableRecord(location, "plugin-cache", "unreadable");
  if (Buffer.byteLength(text) > RECORD_MAX_BYTES)
    return unusableRecord(location, "plugin-cache", "too-large");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return unusableRecord(location, "plugin-cache", "unparsable");
  }
  const plugins = (parsed as { plugins?: unknown } | null)?.plugins;
  const list =
    typeof plugins === "object" && plugins !== null
      ? (plugins as Record<string, unknown>)[location.key]
      : undefined;
  if (!Array.isArray(list)) return unusableRecord(location, "plugin-cache", "no-entry");

  const own = realPath(root);
  const entries: InstalledEntry[] = [];
  const skipped: SkippedEntry[] = [];
  for (const item of list) {
    if (typeof item !== "object" || item === null) continue;
    const { scope, projectPath, installPath } = item as Record<string, unknown>;
    const kind = entryScope(scope);
    if (kind === null || typeof installPath !== "string") continue;
    // An empty or relative project path would apply to whatever folder the
    // reader resolves it against: it applies to nothing.
    if (kind !== "user" && (typeof projectPath !== "string" || !absoluteProjectPath(projectPath)))
      continue;
    const check = checkVersionFolder(installPath, pluginFolder, options);
    let version: string | null = null;
    if (check.trusted && check.version !== null) {
      version = check.version;
    } else if (own !== null && realPath(installPath) === own) {
      version = ownFolderVersion(own, pluginFolder, identity);
    }
    if (version === null) {
      if (check.reason !== null)
        skipped.push({
          path: installPath,
          reason: check.reason,
          text: versionFolderReasonText(check.reason, installPath),
        });
      continue;
    }
    entries.push({
      scope: kind,
      projectPath:
        kind === "user"
          ? null
          : (realPath(projectPath as string) ?? resolve(projectPath as string)),
      installPath: realPath(installPath) ?? resolve(installPath),
      version,
    });
  }
  if (entries.length === 0) {
    return { ...unusableRecord(location, "plugin-cache", "no-entry"), skipped };
  }
  return {
    layout: "plugin-cache",
    path: recordPath,
    key: location.key,
    usable: true,
    reason: null,
    text: null,
    entries,
    skipped,
  };
}

/** Whether `folder` is `ancestor` or lies under it. */
function within(ancestor: string, folder: string): boolean {
  const rel = relative(ancestor, folder);
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith("/") && !/^[A-Za-z]:/.test(rel));
}

/** Of two entries of one scope and path, the one whose version is the higher. */
function higherVersion(current: InstalledEntry, next: InstalledEntry): InstalledEntry {
  const order = compareVersions(next.version, current.version);
  return order !== null && order > 0 ? next : current;
}

/**
 * The entry that applies to a working folder: the counted `project` or
 * `local` entry whose `projectPath` is the folder or its nearest
 * ancestor, else the counted `user` entry; with no working folder, the
 * `user` entry. `null` when nothing applies.
 */
export function applyingEntry(record: InstallRecord, cwd: string | null): InstalledEntry | null {
  if (cwd !== null) {
    const folder = realPath(cwd) ?? resolve(cwd);
    let best: InstalledEntry | null = null;
    let bestDepth = -1;
    for (const entry of record.entries) {
      if (
        entry.scope === "user" ||
        entry.projectPath === null ||
        !within(entry.projectPath, folder)
      )
        continue;
      const depth = entry.projectPath.split(/[\\/]/).filter(Boolean).length;
      if (best === null || depth > bestDepth) {
        best = entry;
        bestDepth = depth;
      } else if (depth === bestDepth) {
        best = higherVersion(best, entry);
      }
    }
    if (best !== null) return best;
  }
  return machineEntry(record);
}

/**
 * The entry a server whose code runs from `real` answers to in working
 * folder `cwd`: the applying entry ({@link applyingEntry}), except where
 * that is a `project` or `local` entry naming a version no higher than
 * the `user` entry's while the `user` entry names `real`. Then the `user`
 * entry: a project entry an older install left behind (one for the home
 * folder applies to every working folder) never makes the code the user
 * install names outdated, so its server is not refused writes for good
 * by a restart that starts the same code again. A project entry of a
 * higher version still outdates it, and a server a project entry names
 * answers to that entry, as before.
 */
function entryForRoot(
  record: InstallRecord,
  cwd: string | null,
  real: string,
): InstalledEntry | null {
  const applying = applyingEntry(record, cwd);
  if (applying === null || applying.scope === "user" || applying.installPath === real)
    return applying;
  const machine = machineEntry(record);
  if (machine === null || machine.installPath !== real) return applying;
  const order = compareVersions(applying.version, machine.version);
  return order !== null && order <= 0 ? machine : applying;
}

/** The machine-wide installed version: the counted `user` entry, or `null` with none. */
export function machineEntry(record: InstallRecord): InstalledEntry | null {
  let best: InstalledEntry | null = null;
  for (const entry of record.entries) {
    if (entry.scope !== "user") continue;
    if (best === null || higherVersion(best, entry) === entry) best = entry;
  }
  return best;
}

export type VerdictState = "current" | "outdated" | "unknown";

export interface InstalledVerdict {
  readonly state: VerdictState;
  /** The installed version, or `null` for `unknown`. */
  readonly installed: string | null;
  /** The folder that holds the installed version, or `null` for `unknown`. */
  readonly folder: string | null;
  readonly layout: InstallLayout;
  /** The record the verdict was taken from, with its reasons. */
  readonly record: InstallRecord;
}

export interface InstalledVerdictInput {
  /** The running code's root. */
  readonly root: string;
  /** The version this process runs. */
  readonly running: string;
  /** The working folder, or `null`. */
  readonly cwd?: string | null;
  /** The identity the owner checks compare with; the process's own by default. */
  readonly identity?: Identity;
}

/**
 * The verdict for a code root: `current` when it is the version
 * installed for the working folder, `outdated`, carrying the installed
 * version and folder, when another version is, and `unknown` when
 * nothing checked can say.
 */
export function installedVerdict(input: InstalledVerdictInput): InstalledVerdict {
  const { root, running } = input;
  const cwd = input.cwd ?? null;
  const options = input.identity === undefined ? undefined : { identity: input.identity };
  const record = readInstallRecord(root, options);
  if (record.layout === "cache-other-shape") {
    return { state: "unknown", installed: null, folder: null, layout: record.layout, record };
  }
  if (record.layout === "other") {
    const version = ownManifestVersion(root);
    if (version === null || parseVersion(version) === null) {
      return { state: "unknown", installed: null, folder: null, layout: record.layout, record };
    }
    return version === running
      ? { state: "current", installed: version, folder: root, layout: record.layout, record }
      : { state: "outdated", installed: version, folder: root, layout: record.layout, record };
  }

  const real = realPath(root) ?? resolve(root);
  const entry = record.usable ? entryForRoot(record, cwd, real) : null;
  if (entry !== null) {
    if (entry.installPath !== real) {
      return {
        state: "outdated",
        installed: entry.version,
        folder: entry.installPath,
        layout: record.layout,
        record,
      };
    }
    const location = locateCache(root);
    const version =
      location === null ? null : ownFolderVersion(real, location.pluginFolder, identityOf(options));
    if (version === null || version === running) {
      return { state: "current", installed: running, folder: root, layout: record.layout, record };
    }
    return { state: "outdated", installed: version, folder: root, layout: record.layout, record };
  }
  // No usable record or no applying entry: only a gone own folder beside
  // a version folder says `outdated`; the newest folder alone never does.
  if (realPath(root) !== null) {
    return { state: "unknown", installed: null, folder: null, layout: record.layout, record };
  }
  const location = locateCache(root);
  const folders = location === null ? [] : listVersionFolders(location.pluginFolder, options);
  const highest = folders.at(-1) ?? null;
  if (highest === null)
    return { state: "unknown", installed: null, folder: null, layout: record.layout, record };
  return {
    state: "outdated",
    installed: highest.version,
    folder: highest.folder,
    layout: record.layout,
    record,
  };
}
