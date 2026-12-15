/**
 * Git workspace identity facts shared by the lineage kernel and the git
 * reader (cut-remaining-cycles group 2). The identity record shape and
 * the remote canonicalizer are pure facts with no host read, so they
 * live in the audit-owned lineage unit; the reader that probes a
 * workspace imports them downward and keeps its exports.
 */

/**
 * What a working directory can attest about itself. Every field is
 * explicitly `null` when git could not report it (no remote, detached
 * HEAD, unborn branch), never absent - a caller comparing two
 * identities must be able to distinguish "not attested" from "attested
 * differently" without probing for key presence.
 */
export interface GitWorkspaceIdentity {
  /** Canonical remote identity - see {@link canonicalizeGitRemote}. */
  readonly repo: string | null;
  /** Short branch name; `null` on a detached HEAD. */
  readonly branch: string | null;
  /** Full 40-hex commit sha; `null` on an unborn branch. */
  readonly commit: string | null;
}

/** `user@host:path` - the scp-like remote syntax, which is not a URL. */
const SCP_REMOTE_RE = /^(?<user>[^\s/@]+)@(?<host>[^\s/:]+):(?<path>(?!\/).+)$/;

/** `C:\` or `C:/` - an absolute Windows drive path, which is not a URL. */
const WINDOWS_DRIVE_PATH_RE = /^[A-Za-z]:[\\/]/;

/** `\\server\share\...` - a Windows UNC path, which is not a URL either. */
const UNC_PATH_RE = /^\\\\(?<host>[^\\/]+)[\\/](?<path>.+)$/;

/** A `file:` pathname that starts with a drive: `/c:/...` or a bare `/c:`. */
const FILE_URL_DRIVE_RE = /^\/([A-Za-z]):(?=\/|$)/;

/** A trailing `.git`, with or without trailing slashes already stripped. */
const DOT_GIT_SUFFIX_RE = /\.git$/;

/**
 * Reduce a git remote URL to a COMPARABLE repository identity of the
 * form `scheme://host/org/repo`, or `null` when the input names no
 * repository.
 *
 * This is a canonicalizer, NOT a redactor. `redactor.ts` rewrites
 * embedded credentials to a placeholder, which is right for a log and
 * useless as an identity key: two clones carrying different tokens
 * would produce the same placeholder string but a different one from a
 * credential-free clone of the same repository. Here userinfo, port, a
 * `.git` suffix and trailing slashes are normalized AWAY, so all three
 * clones compare equal - and, as a direct consequence, the credential
 * cannot survive into any recorded field.
 *
 * Host case is normalized (DNS is case-insensitive); path case is not
 * (many forges are case-sensitive, and folding it would merge two
 * genuinely distinct repositories) - except a Windows drive letter,
 * which is case-insensitive and is folded to upper case.
 *
 * Path remotes (POSIX, drive, UNC, scp-like) are escaped before parsing,
 * so their identity carries `#`, `?` and `%` percent-encoded.
 */
export function canonicalizeGitRemote(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;

  const url = parseRemote(trimmed);
  if (url === null) return null;
  // A URL-shaped string with no authority is not a remote - except for
  // `file:`, whose authority is empty by construction.
  const isFile = url.protocol === "file:";
  if (!isFile && url.hostname.length === 0) return null;

  const path = canonicalRemotePath(isFile ? foldDriveLetter(url.pathname) : url.pathname);
  if (path === null) return null;
  return `${url.protocol}//${url.hostname}${path}`;
}

/**
 * Upper-case the drive letter of a `file:` pathname. Windows drive
 * letters are case-insensitive and git reports whichever spelling the
 * clone was made with, so `c:\x.git` and `C:\x.git` are one repository.
 * Only the letter is folded; the rest of the path keeps its case. Doing
 * it here rather than in the drive-path branch also folds an explicit
 * `file:///c:/...` remote and the identity an older version recorded.
 */
function foldDriveLetter(pathname: string): string {
  return pathname.replace(FILE_URL_DRIVE_RE, (_m, drive: string) => `/${drive.toUpperCase()}:`);
}

/**
 * Escape the characters of a filesystem path that are URL syntax, before
 * the path is placed into a URL to be parsed. `#` and `?` are legal in
 * directory names and would otherwise end the path (`/repos/c#1` and
 * `/repos/c#2` both parse as `/repos/c`); `%` goes first, so a literal
 * `%23` in a name stays distinct from an escaped `#`.
 */
function toFileUrlPath(path: string): string {
  return path.replaceAll("%", "%25").replaceAll("#", "%23").replaceAll("?", "%3F");
}

function parseRemote(value: string): URL | null {
  const scp = SCP_REMOTE_RE.exec(value);
  if (scp?.groups !== undefined) {
    return safeUrl(`ssh://${scp.groups["host"]}/${toFileUrlPath(scp.groups["path"]!)}`);
  }
  // An absolute filesystem path is a legitimate git remote and is not a
  // URL; give it the `file:` scheme so it lands in the same shape.
  if (value.startsWith("/")) return safeUrl(`file://${toFileUrlPath(value)}`);
  // A UNC path (`\\server\share\repo.git`) names a host, so it becomes a
  // `file:` URL WITH that authority instead of failing to parse at all.
  const unc = UNC_PATH_RE.exec(value);
  if (unc?.groups !== undefined) {
    const path = toFileUrlPath(unc.groups["path"]!.replaceAll("\\", "/"));
    return safeUrl(`file://${unc.groups["host"]}/${path}`);
  }
  // A Windows drive path (`C:\srv\git\x.git`, or git's own `C:/srv/...`
  // spelling) is the same kind of remote. Left to `new URL` it parses as
  // a `c:` scheme with no host and the identity is lost. Matched by shape
  // rather than host platform, so the identity is the same on every
  // device that reads the remote.
  if (WINDOWS_DRIVE_PATH_RE.test(value)) {
    return safeUrl(`file:///${toFileUrlPath(value.replaceAll("\\", "/"))}`);
  }
  return safeUrl(value);
}

function safeUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function canonicalRemotePath(pathname: string): string | null {
  let path = pathname;
  while (path.endsWith("/")) path = path.slice(0, -1);
  path = path.replace(DOT_GIT_SUFFIX_RE, "");
  while (path.endsWith("/")) path = path.slice(0, -1);
  // `https://host` alone identifies a forge, not a repository.
  return path.length === 0 || path === "/" ? null : path;
}
