/**
 * A project's identity (change topics-by-project): the one function that
 * names the project of a working folder, for every reader and writer that
 * needs one (the records a session writes, the topics and their hubs, the
 * session start, the scoped rules, the pulse board and the task board).
 *
 * The first that applies:
 *
 *  1. **The pointer.** The nearest `.o2b-vault.json` up the tree that names
 *     the serving vault and that this machine linked (`o2b brain project
 *     link`; one that came with the project counts for nothing): its `project` field
 *     when the operator wrote one (a monorepo package, an alias; via
 *     `named`), else the linked folder's own name (via `linked`), the key
 *     every record written under a link already carries. A pointer naming
 *     another vault neither names nor hides a project, and neither does a
 *     pointer in a folder step 4 refuses (the home folder, a root, a temp
 *     root, inside the vault): the home folder's name is the account's.
 *  2. **The repository's remote.** The repository the folder is in, found
 *     by reading files (`core/fs`, no process is started): its
 *     common directory, so every linked worktree is the main repository,
 *     and from that directory's `config` the remote `origin` (else the
 *     only remote) reduced to the repository's name: no scheme, host,
 *     port, owner, group or credential, no `.git` (via `remote`). Two
 *     clones on two machines, under any folder names, are one project.
 *  3. **The repository's folder.** Without a usable remote, the main
 *     working tree's folder name (a bare repository's without `.git`; via
 *     `repository`).
 *  4. **No project.** A folder in no repository, never a guess from an
 *     arbitrary folder's name. A repository whose folder is the home
 *     folder, a file system root, a temp root (the system's temp folder,
 *     `/tmp`, `/var/tmp`) or lies inside the vault names no project
 *     either, so working in a dotfiles home or a scratch folder files
 *     nothing under a project.
 *
 * Two repositories can carry one name. What keeps them apart where it
 * matters (the pinned note of a project) is the project's origin
 * ({@link projectOriginOf}), a hash.
 *
 * Only the key, the name and that hash leave this module, never a path, a
 * host, a user name or a remote URL. The key is the scoped-rule key of the name
 * (`scoped-rule-key.ts`), the key records, topic scopes, scoped rules and
 * the pulse board compare.
 *
 * Never throws: a folder, pointer or config that cannot be read names no
 * project, or the next step's.
 */

import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import {
  bareRepositoryRoot,
  isNoProjectFolder,
  isPathInside,
  readOwnRegularFile,
  realOrResolved,
  repositoryRoot,
  type RepositoryRoot,
  systemTempRoots,
} from "../fs/index.ts";
import { linkedPointersAbove } from "../paths/index.ts";
import { scopedRuleKey } from "../text/index.ts";

/** How a project was found. */
export type ProjectVia = "named" | "linked" | "remote" | "repository";

/** A working folder's project. */
export interface ProjectIdentity {
  /** The project key (`scopedRuleKey` of the name). */
  readonly key: string;
  /** The name as it was found: the pointer's, the remote repository's or the folder's. */
  readonly name: string;
  readonly via: ProjectVia;
}

/** A project with the folder it was found from, for the readers that show that folder's files. */
export interface ProjectPlace {
  readonly identity: ProjectIdentity;
  /** The linked folder, or the repository's main folder (a bare repository itself). */
  readonly root: string;
}

export interface ProjectIdentityOptions {
  /** The config files whose registry of links counts (`linkConfigPaths` of the paths door). */
  readonly configPaths: ReadonlyArray<string>;
  /** The home folder; the user's home when absent. */
  readonly homeDir?: string;
  /** Temp roots a repository folder must not be; the system's when absent. */
  readonly tempRoots?: ReadonlyArray<string>;
}

/** The largest git `config` read, in bytes. */
const CONFIG_MAX_BYTES = 256 * 1024;

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** A URL with a scheme (`https://`, `ssh://`, `file://`, `git+ssh://`). */
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;
/** An scp-like remote, `[user@]host:path`; a one-letter host alias too (`h:org/x`). */
const SCP_RE = /^(?:[^@/\\\s]+@)?[^@/\\:\s]+:(.*)$/;
/** A Windows drive path (`C:\x`, `C:/x`, `C:`), which is on this machine, never an scp host. */
const DRIVE_RE = /^[a-z]:(?:[/\\]|$)/i;

/** A URL whose scheme names this machine's files, never a host. */
const FILE_SCHEME_RE = /^file:\/\//i;

/**
 * The repository name a network remote URL names: the last segment of its
 * path without `.git`. `null` when the remote names no path (a host alone,
 * an empty value) and for a remote on this machine's files (a path, a
 * `file://` URL): such a remote names a folder another clone does not
 * share, so the repository's own folder names the project instead. Never
 * returns any other part of the URL.
 */
export function remoteRepositoryName(url: string): string | null {
  const value = url.trim().replace(/^["']|["']$/g, "");
  if (value === "" || FILE_SCHEME_RE.test(value)) return null;
  let path: string;
  if (SCHEME_RE.test(value)) {
    // A query or a fragment ends the authority too (`https://host?x=/y`):
    // cut before looking for the path, so its text never names one.
    const afterScheme = value.replace(SCHEME_RE, "").replace(/[?#].*$/s, "");
    const slash = afterScheme.indexOf("/");
    // `https://host` with no slash names no path.
    path = slash === -1 ? "" : afterScheme.slice(slash);
  } else {
    const scp = DRIVE_RE.test(value) ? null : SCP_RE.exec(value);
    // A plain path (`/srv/git/x.git`, `../x`, `C:\\x`) is on this machine.
    if (scp === null) return null;
    path = scp[1]!;
  }
  // A query or a fragment (`?token=…`, `#main`) is no part of the name.
  const bare = path.replace(/[?#].*$/s, "");
  const segments = bare.split(/[/\\]+/).filter((s) => s !== "" && s !== "." && s !== "..");
  const last = segments.at(-1);
  if (last === undefined) return null;
  const name = last.replace(/\.git$/i, "");
  return name === "" ? null : name;
}

/** How deep `[include]` files are followed, as git bounds it. */
const INCLUDE_DEPTH_MAX = 10;
/** How many config files one resolution reads at most, the repository's own included. */
const INCLUDE_FILES_MAX = 32;
/** How many bytes of config one resolution reads at most, all files together. */
const INCLUDE_BYTES_MAX = 1024 * 1024;

/** What one resolution has read so far: every file once, within a fixed budget. */
interface IncludeBudget {
  readonly seen: Set<string>;
  files: number;
  bytes: number;
}

/**
 * The remotes the git `config` file `file` names, `name` to `url`, in
 * order, with each `[include] path` read where it stands, as git reads
 * it: a relative path from the including file's folder, `~/` from the
 * home folder, at most {@link INCLUDE_DEPTH_MAX} deep. Each file is read
 * at most once per resolution (a file included again, or including
 * itself, adds nothing: the first definition of a remote wins), and the
 * whole traversal reads at most {@link INCLUDE_FILES_MAX} files and
 * {@link INCLUDE_BYTES_MAX} bytes, so a crafted include tree cannot make
 * the resolution slow. A conditional `[includeIf]` is not followed: git
 * decides it from facts this rule does not read.
 */
function remotesOfFile(
  file: string,
  home: string,
  depth = 0,
  out: Array<{ name: string; url: string }> = [],
  budget: IncludeBudget = { seen: new Set(), files: 0, bytes: 0 },
): Array<{ name: string; url: string }> {
  if (depth > INCLUDE_DEPTH_MAX) return out;
  const place = realOrResolved(file);
  if (budget.seen.has(place)) return out;
  budget.seen.add(place);
  if (budget.files >= INCLUDE_FILES_MAX) return out;
  budget.files++;
  const room = INCLUDE_BYTES_MAX - budget.bytes;
  if (room <= 0) return out;
  const text = readOwnRegularFile(file, Math.min(CONFIG_MAX_BYTES, room), { whole: true });
  if (text === null) return out;
  budget.bytes += Buffer.byteLength(text, "utf8");
  let section: "remote" | "include" | null = null;
  let remote: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith(";")) continue;
    const header = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]/.exec(line);
    if (header !== null) {
      const name = header[1]!.toLowerCase();
      remote = name === "remote" && header[2] !== undefined ? header[2] : null;
      section =
        remote !== null
          ? "remote"
          : name === "include" && header[2] === undefined
            ? "include"
            : null;
      continue;
    }
    if (section === null) continue;
    const kv = /^([A-Za-z][A-Za-z0-9-]*)\s*=\s*(.*)$/.exec(line);
    if (kv === null) continue;
    const key = kv[1]!.toLowerCase();
    if (section === "include" && key === "path") {
      const path = configValue(kv[2]!);
      if (path === "") continue;
      const target = path.startsWith("~/")
        ? join(home, path.slice(2))
        : resolve(dirname(file), path);
      remotesOfFile(target, home, depth + 1, out, budget);
      continue;
    }
    if (section !== "remote" || remote === null || key !== "url") continue;
    if (out.some((r) => r.name === remote)) continue;
    out.push({ name: remote, url: configValue(kv[2]!) });
  }
  return out;
}

/**
 * A git config value as git reads it: double quotes taken off, and an
 * unquoted `#` or `;` starting a comment that is no part of it.
 */
function configValue(raw: string): string {
  let out = "";
  let quoted = false;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!;
    if (c === "\\" && i + 1 < raw.length) {
      out += raw[++i]!;
    } else if (c === '"') {
      quoted = !quoted;
    } else if (!quoted && (c === "#" || c === ";")) {
      break;
    } else {
      out += c;
    }
  }
  return out.trim();
}

/**
 * The repository name of `gitDir`'s remote `origin`, else of its only
 * remote, else `null`; a remote an `[include]` file defines counts too.
 */
export function remoteNameOfGitDir(gitDir: string, home: string = homedir()): string | null {
  const url = remoteUrlOfGitDir(gitDir, home);
  return url === null ? null : remoteRepositoryName(url);
}

/** The URL of `gitDir`'s remote `origin`, else of its only remote, else `null`. */
function remoteUrlOfGitDir(gitDir: string, home: string): string | null {
  const remotes = remotesOfFile(join(gitDir, "config"), home);
  const chosen =
    remotes.find((r) => r.name === "origin") ?? (remotes.length === 1 ? remotes[0] : undefined);
  return chosen?.url ?? null;
}

/**
 * The folder of the nearest pointer naming the serving vault that this
 * machine linked, with the name it gives. One that came with the project
 * names nothing. A pointer in a refused folder ({@link refusedFolder}: the
 * home folder, a root, a temp root, inside the vault) names no project
 * and hides none, as a pointer naming another vault: the walk goes on up,
 * then to the repository, so the account name a home folder carries never
 * becomes a project key.
 */
function pointerPlace(
  dir: string,
  vault: string,
  options: ProjectIdentityOptions,
): ProjectPlace | null {
  const links = linkedPointersAbove(dir, vault, options.configPaths);
  const probe = links.find((link) => !refusedFolder(link.dir, vault, options));
  if (probe === undefined) return null;
  const named = probe.pointer.project;
  const name = named ?? basename(probe.dir);
  const key = scopedRuleKey(name);
  if (key === null) return null;
  return { identity: { key, name, via: named !== null ? "named" : "linked" }, root: probe.dir };
}

/**
 * Whether a repository's folder is no project's: home, a root, a temp
 * root, inside the vault. The task board's resolver refuses by it too.
 */
export function refusedFolder(
  folder: string,
  vault: string | null,
  options: Omit<ProjectIdentityOptions, "configPaths">,
): boolean {
  return isNoProjectFolder(folder, {
    homeDir: options.homeDir ?? homedir(),
    tempRoots: options.tempRoots ?? systemTempRoots(),
    vault,
  });
}

/**
 * The project of a caller working in `dir` against `vault` (see the
 * module docblock) with the folder it was found from; `null` for none.
 */
export function projectPlaceOf(
  dir: string | null | undefined,
  vault: string | null,
  options: ProjectIdentityOptions,
): ProjectPlace | null {
  if (dir === null || dir === undefined || dir.trim() === "") return null;
  try {
    const start = realOrResolved(dir);
    if (vault !== null) {
      const linked = pointerPlace(start, vault, options);
      if (linked !== null) return linked;
      if (isPathInside(start, realOrResolved(vault), process.platform)) return null;
    }
    const repository = repositoryRoot(start);
    if (repository === null || !isDirectory(repository.folder)) return null;
    // A `.git` that leads to no git directory (a worktree whose main
    // repository moved, a file naming nothing) is no repository: git
    // itself refuses to work there, and a folder's name alone is no project.
    if (repository.gitDir === null || !isDirectory(repository.gitDir)) return null;
    // Both the caller's own checkout (a linked worktree's folder) and the
    // repository's main folder: a worktree checked out at the home folder
    // is no project, as the task board refuses it.
    if (
      refusedFolder(repository.checkout, vault, options) ||
      refusedFolder(repository.folder, vault, options)
    ) {
      return null;
    }
    return repositoryPlace(repository, options);
  } catch {
    return null;
  }
}

/** The project of a repository: its remote's name, or its own. */
function repositoryPlace(
  { gitDir, folder, name }: RepositoryRoot,
  options: ProjectIdentityOptions,
): ProjectPlace | null {
  const remote = gitDir === null ? null : remoteNameOfGitDir(gitDir, options.homeDir ?? homedir());
  const remoteKey = remote === null ? null : scopedRuleKey(remote);
  if (remote !== null && remoteKey !== null) {
    return { identity: { key: remoteKey, name: remote, via: "remote" }, root: folder };
  }
  const key = scopedRuleKey(name);
  return key === null ? null : { identity: { key, name, via: "repository" }, root: folder };
}

/**
 * What keeps two projects of one name apart (change lighter-faster-context,
 * design D14). `hash` is `null` where a link or a given name declares the
 * identity. An origin that is not `certain` is a remote that names a
 * repository at no certain address: such a project is nobody's but unknown,
 * so what is kept by origin is neither read nor written there.
 */
export type ProjectOrigin =
  | { readonly certain: true; readonly hash: string | null }
  | { readonly certain: false };

export interface ProjectOriginOptions {
  /** This machine's device id: a folder is the same one on one machine only. */
  readonly device: string;
  /** The home folder; the user's home when absent. */
  readonly homeDir?: string;
}

/** The port a protocol uses when its URL names none. */
const DEFAULT_PORTS: Readonly<Record<string, number>> = {
  ftp: 21,
  ftps: 990,
  git: 9418,
  "git+ssh": 22,
  http: 80,
  https: 443,
  ssh: 22,
  "ssh+git": 22,
};

/** Host and port of a URL's authority without its user; an address in brackets keeps them. */
const HOST_PORT_RE = /^(\[[^\]]+\]|[^:[\]]+)(?::(.*))?$/;

/** Host (lower case), port (`null` for the protocol's default) and path as written. */
type RemoteAddress = readonly [host: string, port: number | null, path: string];

/**
 * The address of a remote {@link remoteRepositoryName} names a repository
 * for, equal for every protocol that reaches one place; `null` when it is
 * not certain: no host, a port that is no port number, `.` or `..` in the
 * path, or a query or fragment, which can select the repository.
 */
function remoteAddress(url: string): RemoteAddress | null {
  const value = url.trim().replace(/^["']|["']$/g, "");
  const scheme = SCHEME_RE.exec(value);
  let authority: string;
  let path: string;
  let defaultPort: number | undefined;
  if (scheme !== null) {
    const rest = value.slice(scheme[0].length);
    const slash = rest.indexOf("/");
    if (slash === -1) return null;
    authority = rest.slice(0, slash);
    path = rest.slice(slash);
    defaultPort = DEFAULT_PORTS[scheme[0].slice(0, -"://".length).toLowerCase()];
  } else {
    const scp = SCP_RE.exec(value);
    if (scp === null) return null;
    path = scp[1]!;
    authority = value.slice(0, value.length - path.length - 1);
  }
  if (/[?#]/.test(authority + path)) return null;
  if (path.split(/[/\\]+/).some((segment) => segment === "." || segment === "..")) return null;
  const found = HOST_PORT_RE.exec(authority.slice(authority.lastIndexOf("@") + 1));
  if (found === null) return null;
  const digits = found[2] ?? "";
  if (!/^\d{0,5}$/.test(digits)) return null;
  const port = digits === "" ? defaultPort : Number(digits);
  if (port !== undefined && (port < 1 || port > 65_535)) return null;
  // One slash or none before the path is one place (`host:org/x`, `ssh://host/org/x`).
  const bare = path
    .replace(/^\//, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/i, "");
  return [found[1]!.toLowerCase(), port === undefined || port === defaultPort ? null : port, bare];
}

const originHash = (parts: ReadonlyArray<string | number | null>): string =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

/**
 * The origin of the project at `place` (see {@link ProjectOrigin}): none for
 * a link or a given name, a hash of the remote's address for a repository
 * its remote names, else a hash of the device and the real path of the main
 * repository folder. No origin holds a readable address or path.
 */
export function projectOriginOf(place: ProjectPlace, options: ProjectOriginOptions): ProjectOrigin {
  const { root } = place;
  switch (place.identity.via) {
    case "linked":
    case "named":
      return { certain: true, hash: null };
    case "repository":
      return {
        certain: true,
        hash: originHash(["folder", options.device, realOrResolved(root)]),
      };
    case "remote": {
      const gitDir = (bareRepositoryRoot(root) ?? repositoryRoot(root))?.gitDir ?? null;
      const url = gitDir === null ? null : remoteUrlOfGitDir(gitDir, options.homeDir ?? homedir());
      const address = url === null ? null : remoteAddress(url);
      return address === null
        ? { certain: false }
        : { certain: true, hash: originHash(["remote", ...address]) };
    }
  }
}

/** A project as an event recorded it, for a working folder that is gone since. */
export interface GoneProject {
  /** The linked folder, or the repository's main folder. */
  readonly folder: string;
  readonly via: Exclude<ProjectVia, "remote">;
  /** The name, when it does not depend on the repository's remotes. */
  readonly name?: string;
}

/**
 * The project of a caller whose working folder is gone: what the folder of
 * the project comes to when that is still there (a linked worktree was
 * removed), else what was recorded of it.
 */
export function goneProjectPlaceOf(
  recorded: GoneProject,
  vault: string | null,
  options: ProjectIdentityOptions,
): ProjectPlace | null {
  const { folder, via, name } = recorded;
  const isThere = isDirectory(folder);
  if (isThere && via !== "repository") return projectPlaceOf(folder, vault, options);
  if (refusedFolder(folder, vault, options)) return null;
  // No link applied to the folder that is gone, so none above the main folder names it now.
  const bare = isThere ? bareRepositoryRoot(folder) : null;
  if (bare !== null) return repositoryPlace(bare, options);
  if (isThere) return projectPlaceOf(folder, null, options);
  if (name === undefined) return null;
  const key = scopedRuleKey(name);
  return key === null ? null : { identity: { key, name, via }, root: folder };
}

/** The project of a caller working in `dir` against `vault`, or `null`. */
export function projectIdentityOf(
  dir: string | null | undefined,
  vault: string | null,
  options: ProjectIdentityOptions,
): ProjectIdentity | null {
  return projectPlaceOf(dir, vault, options)?.identity ?? null;
}

/** The project key of a caller working in `dir` against `vault`, or `null`. */
export function projectKeyOf(
  dir: string | null | undefined,
  vault: string | null,
  options: ProjectIdentityOptions,
): string | null {
  return projectIdentityOf(dir, vault, options)?.key ?? null;
}
