/**
 * Per-user base directories for the files this tool owns, per platform,
 * computed from an explicit environment record.
 *
 * One place answers "where does Open Second Brain keep its config, data,
 * state and cache", so the config resolver, the session spools and the
 * install surfaces cannot disagree about a path. Every function here
 * takes its {@link PlatformDirsEnv} as a required argument and reads no
 * process state: the running process as an environment record is the
 * host reader's job (`core/platform-dirs.ts`), which delegates here.
 *
 * POSIX (Linux, macOS, the BSDs): the XDG Base Directory layout, with the
 * `XDG_*_HOME` variables honoured and `$HOME/.config`, `$HOME/.local/share`,
 * `$HOME/.local/state`, `$HOME/.cache` as the defaults. Windows: the
 * `XDG_*_HOME` variables still win when set (an operator who sets one
 * has said where the files go), otherwise every root is
 * `%LOCALAPPDATA%` - the per-machine, non-roaming application-data root.
 * Local rather than Roaming because what lives here is machine-bound:
 * the vault path, the agent name (which carries the host), the search
 * index cursor, the session spools. A roaming profile carrying a vault
 * path or an agent name with a host in it to another machine would be
 * wrong there. Launchers go to `%USERPROFILE%\.local\bin`, the directory
 * the native installers already put on the user's PATH.
 */

import { join, posix, win32 } from "node:path";

/** Injected view of the environment the resolvers read. */
export interface PlatformDirsEnv {
  /** `process.platform` value. */
  readonly platform: string;
  /** `homedir()` value. */
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}

/**
 * Return `source` itself, or refuse by name when a caller omitted it.
 *
 * Portable code receives the platform directories as a required input
 * from host or entry code. Several resolvers default an absent record to
 * the running process, so an entry point checks the input here, before
 * any write or effect, rather than letting the default read the host.
 */
export function requirePlatformDirsEnv(
  source: PlatformDirsEnv | undefined,
  consumer: string,
): PlatformDirsEnv {
  if (
    typeof source !== "object" ||
    source === null ||
    typeof source.platform !== "string" ||
    typeof source.home !== "string" ||
    typeof source.env !== "object" ||
    source.env === null
  ) {
    throw new MissingOperationError(
      `${consumer} requires the platform directories from host or entry code`,
    );
  }
  return source;
}

/**
 * Answers this machine's device id, or `null` when the machine has none (it
 * opted out, or none is configured yet). It never mints one. Entry code hands
 * it over, and it is asked only where a name takes the tag of the device.
 */
export type DeviceIdReader = () => string | null;

/**
 * The reader itself, or a refusal that names it when a caller omitted it. An
 * operation asks this at its entry, also for a vault that keeps files and
 * takes no tag, so a caller that forgot the reader is told on every vault.
 */
export function requireDeviceIdReader(
  readDeviceId: DeviceIdReader | undefined,
  consumer: string,
): DeviceIdReader {
  if (typeof readDeviceId !== "function") {
    throw new MissingOperationError(`${consumer} requires readDeviceId from host or entry code`);
  }
  return readDeviceId;
}

/** The directory name this tool uses under every base directory. */
export const APP_DIR_NAME = "open-second-brain";

/** True on native Windows (not WSL, which reports `linux`). */
export function isWindows(source: Pick<PlatformDirsEnv, "platform">): boolean {
  return source.platform === "win32";
}

function nonEmpty(value: string | undefined): string | null {
  return value !== undefined && value.length > 0 ? value : null;
}

/**
 * `%LOCALAPPDATA%`, or `%USERPROFILE%\AppData\Local` when a stripped
 * environment lacks it.
 */
export function windowsLocalAppData(source: PlatformDirsEnv): string {
  return nonEmpty(source.env["LOCALAPPDATA"]) ?? win32.join(source.home, "AppData", "Local");
}

/**
 * `%APPDATA%` (Roaming), or `%USERPROFILE%\AppData\Roaming` when unset.
 */
export function windowsRoamingAppData(source: PlatformDirsEnv): string {
  return nonEmpty(source.env["APPDATA"]) ?? win32.join(source.home, "AppData", "Roaming");
}

export type BaseKind = "config" | "data" | "state" | "cache";

const XDG_VARIABLE: Readonly<Record<BaseKind, string>> = Object.freeze({
  config: "XDG_CONFIG_HOME",
  data: "XDG_DATA_HOME",
  state: "XDG_STATE_HOME",
  cache: "XDG_CACHE_HOME",
});

const POSIX_DEFAULT: Readonly<Record<BaseKind, ReadonlyArray<string>>> = Object.freeze({
  config: [".config"],
  data: [".local", "share"],
  state: [".local", "state"],
  cache: [".cache"],
});

function baseDir(kind: BaseKind, source: PlatformDirsEnv): string {
  const xdg = nonEmpty(source.env[XDG_VARIABLE[kind]]);
  if (xdg) return xdg;
  if (isWindows(source)) return windowsLocalAppData(source);
  // A POSIX layout keeps POSIX separators even when resolved on a Windows
  // host (an injected source), so callers joining onto it stay consistent.
  return posix.join(source.home, ...POSIX_DEFAULT[kind]);
}

/** Base directory for user configuration, from `source`. */
export function configBaseDir(source: PlatformDirsEnv): string {
  return baseDir("config", source);
}

/** Base directory for user data, from `source`. */
export function dataBaseDir(source: PlatformDirsEnv): string {
  return baseDir("data", source);
}

/** Base directory for user state, from `source`. */
export function stateBaseDir(source: PlatformDirsEnv): string {
  return baseDir("state", source);
}

/** Base directory for user cache, from `source`. */
export function cacheBaseDir(source: PlatformDirsEnv): string {
  return baseDir("cache", source);
}

/** This tool's own root under the state base directory, from `source`. */
export function stateRootDir(source: PlatformDirsEnv): string {
  return join(baseDir("state", source), APP_DIR_NAME);
}

/** Machine-side state directory for the decision-model feature, from `source`. */
export function decisionModelStateDir(source: PlatformDirsEnv): string {
  return join(stateRootDir(source), "decision-model");
}

/** Directory `o2b install-cli` publishes launchers into, from `source`. */
export function userBinDir(source: PlatformDirsEnv): string {
  return join(source.home, ".local", "bin");
}

/**
 * The same directories written for humans, with the variables unexpanded:
 * what documentation and ownership listings print so the text is right on
 * the platform named by `platform`.
 */
export function describeBaseDir(kind: BaseKind, platform: string): string {
  const xdg = XDG_VARIABLE[kind];
  if (platform === "win32") return `%${xdg}% if set, else %LOCALAPPDATA%`;
  return `\${${xdg}:-~/${POSIX_DEFAULT[kind].join("/")}}`;
}

/**
 * The stand-in vault path of a machine with no vault, computed from
 * `source`: a path below the state root that is never created.
 */
export function noVaultRootFrom(source: PlatformDirsEnv): string {
  return join(stateRootDir(source), "no-vault");
}

/**
 * The flags every start of our own code hands Bun, right after `run`. Bun
 * reads `.env*`, `bunfig.toml`, `tsconfig.json` and, for a package it would
 * install by itself, `.npmrc` from the folder it starts in, before any code
 * of ours. An agent host starts us in the project it opened, so those files
 * are not the user's settings: an empty file stands in for each, and nothing
 * is installed on the way. Exported variables, `BUN_OPTIONS` among them,
 * reach the process as before. `root` is the checkout or package the code
 * runs from: Windows has no `/dev/null`, so there the empty file is the one
 * that ships in `scripts/`. The launchers carry the same list
 * (`scripts/_bun-precheck.sh`).
 */
export function bunStartFlags(root: string, platform: string): string[] {
  const none = platform === "win32" ? win32.join(root, "scripts", "_empty-settings") : "/dev/null";
  return ["--no-install", `--config=${none}`, `--env-file=${none}`, `--tsconfig-override=${none}`];
}

/** One run of git: what follows `git`, and the environment of the child. */
export interface GitCall {
  readonly args: string[];
  readonly env: NodeJS.ProcessEnv;
}

/**
 * The run of `git <args>` on `folder`, which a project somebody else wrote
 * may be: the `.git/config` of that folder can name programs git starts by
 * itself, and every reading of a repository goes through here so that none
 * runs. Left out are the file system monitor, the check of signatures, the
 * hooks and the pager; no protocol is allowed, so a partial clone is not
 * completed from its remote, whose address and transport are in the same
 * file. Nor does a reading write the index again for the sake of speed, an
 * event the folder may tie a program to under a name of its own choice.
 * `git status` also runs the filters of the folder, whose names only
 * its caller can read ({@link repositoryFiltersOff}).
 */
export function gitFolderCall(
  folder: string,
  args: ReadonlyArray<string>,
  env: NodeJS.ProcessEnv,
): GitCall {
  const off = [
    "core.fsmonitor=false",
    "core.hooksPath=/dev/null",
    "log.showSignature=false",
    "gpg.program=",
  ].flatMap((setting) => ["-c", setting]);
  return {
    args: ["-C", folder, "--no-pager", ...off, ...args],
    env: { ...env, GIT_ALLOW_PROTOCOL: "none", GIT_OPTIONAL_LOCKS: "0" },
  };
}

/** What git calls the files of the repository's own configuration, those they include with them. */
const REPOSITORY_SCOPES: ReadonlySet<string> = new Set(["local", "worktree"]);

/** A key of a named content filter: anything between the first dot and the last names it. */
const FILTER_KEY_RE = /^filter\.[^]*\./i;

/**
 * Such a key whose name an option repeats byte for byte. `-c` ends the key
 * at the first `=`, a byte that is no text does not come back as it was,
 * and a line break or an empty name is easily lost on the way, so only
 * plain characters count.
 */
const PLAIN_FILTER_KEY_RE = /^filter\.([\w @+/:.-]+)\.[a-z][a-z0-9-]*$/i;

/** The options that turn the content filters of a repository off. */
export interface RepositoryFiltersOff {
  readonly options: ReadonlyArray<string>;
  /** The key of a filter no option can turn off: with one, nothing that runs filters may be started. */
  readonly refused: string | null;
}

/**
 * The options that take the programs out of every content filter the
 * repository's own configuration declares, from `settings`: the scope and the
 * key of each entry `git config --show-scope --list` gives. `git status` runs
 * a filter on each changed file, and a file of the repository says which. A
 * filter the user set for the machine, as Git LFS is, stays.
 */
export function repositoryFiltersOff(
  settings: ReadonlyArray<readonly [scope: string, key: string]>,
): RepositoryFiltersOff {
  const names = new Set<string>();
  let refused: string | null = null;
  for (const [scope, key] of settings) {
    if (!REPOSITORY_SCOPES.has(scope) || !FILTER_KEY_RE.test(key)) continue;
    const name = PLAIN_FILTER_KEY_RE.exec(key)?.[1];
    if (name === undefined) refused ??= key;
    else names.add(name);
  }
  const options = [...names].flatMap((name) =>
    ["clean=", "smudge=", "process=", "required=false"].flatMap((setting) => [
      "-c",
      `filter.${name}.${setting}`,
    ]),
  );
  return { options, refused };
}

/** Restrict `path` to the current user: the Windows ACL, a no-op elsewhere. */
export type OwnerRestriction = (
  path: string,
  kind: "file" | "directory",
  platform?: NodeJS.Platform,
  force?: boolean,
) => boolean;

/** Report a warning the operation continues past; the host writes it to standard error. */
export type OwnerWarning = (text: string) => void;

/** Brand that only the host restriction carries; never declared at run time. */
declare const ownerOnlyRestriction: unique symbol;

/**
 * The restriction as the custody files take it, with its warning
 * channel. The brand has no value and no exported name, so a plain
 * function does not type-check here:
 * the one value of this type is `restrictToOwner`, branded where it is
 * defined in `core/runtime/owner-acl.ts`, and every other supply forwards
 * a value it received. `tests/core/architecture/owner-protection-census.test.ts`
 * holds the one branding cast to that file.
 */
export type OwnerProtection = OwnerRestriction & {
  readonly warn: OwnerWarning;
  readonly [ownerOnlyRestriction]: true;
};

/**
 * Return `protectToOwner` itself, or refuse by name when it is absent or
 * is a plain function without the warning channel of the restriction. The
 * current-user restriction only host code may supply is required wherever
 * protection runs, and nothing silently skips it.
 */
export function requireOwnerProtection(
  protectToOwner: OwnerProtection | undefined,
): OwnerProtection {
  if (typeof protectToOwner !== "function" || typeof protectToOwner.warn !== "function") {
    throw new MissingOperationError(
      "owner protection is required: supply the current-user restriction from host or entry code",
    );
  }
  return protectToOwner;
}

/**
 * The refusal of a call whose caller left out an operation it has to
 * pass. A class of its own, so that a catch that absorbs a failed read can
 * rethrow the defect of the composition and keep absorbing every other
 * `TypeError`.
 */
export class MissingOperationError extends TypeError {
  override readonly name: string = "MissingOperationError";
}

/**
 * Refuse `record` by name, before any effect, when its caller left out one
 * of `members`. Only an absent member is refused: an empty text, a `false`
 * and a `null` are values.
 */
export function requireMembers(
  record: unknown,
  members: ReadonlyArray<string>,
  consumer: string,
): void {
  const found = record as Record<string, unknown> | null | undefined;
  const missing = members.filter((name) => found?.[name] === undefined);
  if (missing.length > 0) {
    throw new MissingOperationError(`${consumer} requires ${missing.join(", ")} from its caller`);
  }
}

/**
 * Refuse, before any read or write, a policy value that lacks an
 * operation the caller's envelope reads. A missing value, or one without
 * a member, fails here with a `TypeError` naming the member, never later
 * as a client refusal, a default or a permissive verdict.
 */
export function requirePolicyOperations(
  policy: unknown,
  members: ReadonlyArray<string>,
  consumer: string,
): void {
  if (policy === null || typeof policy !== "object") {
    throw new MissingOperationError(
      `${consumer} requires its policy operations from the caller; missing the policy value`,
    );
  }
  for (const member of members) {
    if (typeof (policy as Readonly<Record<string, unknown>>)[member] !== "function") {
      throw new MissingOperationError(
        `${consumer} requires the policy operation ${member} from the caller`,
      );
    }
  }
}

/**
 * Refuse a caller that left out a constant an operation reads beside its
 * functions, by the name of the operation and of the constant.
 */
export function requireOperationFacts(
  facts: unknown,
  members: ReadonlyArray<string>,
  consumer: string,
): void {
  for (const member of members) {
    if ((facts as Readonly<Record<string, unknown>> | null | undefined)?.[member] === undefined) {
      throw new MissingOperationError(
        `${consumer} requires the policy fact ${member} from the caller`,
      );
    }
  }
}
