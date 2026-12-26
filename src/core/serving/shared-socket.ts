/**
 * Where the shared MCP process listens and the switches that start it,
 * read alike by the process (`src/core/serving/shared/server.ts`), the stdio
 * forwarder (`native/forward/o2b-forward.c`, which repeats the key in C)
 * and the command line that starts, inspects, updates and stops it.
 *
 * The socket lives in a folder only this OS user can enter (0700, owned by
 * the user, not a link), and its name is keyed by the code root, the
 * installed version and what picks the machine config, so two installs or
 * two versions never share a process: an update leaves the old process to
 * its sessions and the new sessions start a new one. Constants, strings,
 * paths, one file status and one small file read; nothing of that opens a
 * socket.
 *
 * Windows has no socket file. There the file of the address holds the name
 * of a pipe and a word ({@link serverAddress}); everything said of the
 * address holds for that file.
 *
 * It also holds the names of the network server in the background and the
 * question whether this machine has one, so the doctor and the uninstall
 * ask it before they load that server's module, and no command loads a file
 * for the question alone.
 */

import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, join, win32 } from "node:path";

import {
  MCP_SHARED_SERVER_ENV,
  mcpSharedServerWanted,
  sharedForwarderPath,
} from "../text/index.ts";

/** The record of the network server in the background, below the state folder of the product. */
export const NETWORK_SERVER_RECORD = Object.freeze(["mcp-http", "server.json"] as const);

/** The names a service manager knows the network server by. */
export const NETWORK_SERVICE = Object.freeze({
  /** The transient unit of systemd, without its suffix. */
  unit: "open-second-brain-mcp-http" as string,
  /** The label of the launchd agent. */
  label: "open-second-brain.mcp-http" as string,
});

/**
 * Whether this machine has or had the network server in the background: its
 * folder is there below `stateRoot`, or the service manager knows the service, whose files may
 * be gone or lie below another state folder while it runs.
 */
export function networkServerKnown(
  stateRoot: string,
  machine: {
    readonly platform: string;
    readonly env: Readonly<Record<string, string | undefined>>;
  },
): boolean {
  if (existsSync(dirname(join(stateRoot, ...NETWORK_SERVER_RECORD)))) return true;
  const { platform, env } = machine;
  const uid = process.getuid?.();
  const ask =
    platform === "linux"
      ? ["systemctl", "--user", "show", "--property=LoadState", `${NETWORK_SERVICE.unit}.service`]
      : platform === "darwin" && uid !== undefined
        ? ["launchctl", "print", `gui/${uid}/${NETWORK_SERVICE.label}`]
        : null;
  if (ask === null) return false;
  try {
    const { exitCode, stdout } = Bun.spawnSync({
      cmd: ask,
      env: { ...env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: 5_000,
    });
    if (exitCode !== 0) return false;
    return platform === "darwin" || stdout.toString().trim() === "LoadState=loaded";
  } catch {
    return false; // no such program: no service either
  }
}

/** The switch: with it on, a launcher hands a stdio `mcp` server to the forwarder. */
export const SHARED_SERVER_SWITCH_ENV = MCP_SHARED_SERVER_ENV;

/**
 * Whether sessions share the MCP process: the variable of `env` goes before
 * the machine setting (`resolveMcpSharedServer`), which goes before the
 * default (`MCP_SHARED_SERVER`). The rule and the default are declared in
 * `core/text`; every launcher repeats them.
 */
export function sharedServerWanted(
  env: Readonly<Record<string, string | undefined>>,
  setting?: boolean,
): boolean {
  return mcpSharedServerWanted(env, setting);
}

/** The forwarder binary of this platform in `root`, or `null` for a platform with none. */
export function forwarderBinaryOf(
  root: string,
  platform: string = process.platform,
  arch: string = process.arch,
): string | null {
  const path = sharedForwarderPath(platform, arch);
  return path === null ? null : join(root, ...path);
}

/**
 * The runtime setting the shared process starts with: Bun's own repeating
 * heap timer off. With it on, an idle shared process wakes about thirty
 * times a minute (a 1 s timer that reads `/proc/self/statm` for about
 * thirty seconds after any work, then a 30 s one, and the garbage
 * collector's helper threads each time it collects); off, about twice a
 * minute, for about 3 MiB more memory at rest (measured, `docs/mcp.md`
 * "Wakeups"). The collector still runs when the program allocates. Not a
 * documented setting of the runtime: where it is ignored the process only
 * wakes more. Set by whoever starts the shared process (the forwarder, the
 * launcher, the watch service's start) and removed from the process's
 * environment once it runs, so its children run with the runtime's default.
 */
export const SHARED_GC_TIMER_ENV = "BUN_GC_TIMER_DISABLE";

/**
 * The mark of a shared process held by a detached start of the watch
 * service (a session start's, or `o2b update`'s restart after a hand-over):
 * `1`. Such a process stands in until the service's own start (its unit,
 * or a start by hand) takes its place; a held process without the mark is
 * that start, and a later start beside it is told the service runs. Removed
 * from the process's environment once it runs.
 */
export const SHARED_STAND_IN_ENV = "O2B_PULSE_WATCH_STAND_IN";

/**
 * The 64-bit FNV-1a digest of `text`'s UTF-8 bytes, as 16 hex digits: the
 * same function the forwarder computes in C, chosen because it needs no
 * library there. It names a socket, it guards nothing.
 */
export function fnv1a64Hex(bytes: Uint8Array): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}

/** The `--config` value of a launcher argv (`--config X` or `--config=X`), or "". */
function configWordOf(argv: readonly string[]): string {
  let found = "";
  for (let i = 0; i < argv.length; i += 1) {
    const word = argv[i] ?? "";
    if (word === "--config" && i + 1 < argv.length) {
      found = argv[i + 1] ?? "";
      i += 1;
    } else if (word.startsWith("--config=")) {
      found = word.slice("--config=".length);
    }
  }
  return found;
}

/**
 * The `--config` value of a launcher argv, made absolute against `cwd` by
 * plain joining (as the forwarder does), or "".
 */
export function configArgOf(argv: readonly string[], cwd: string): string {
  const found = configWordOf(argv);
  if (found === "" || found.startsWith("/")) return found;
  return `${cwd}/${found}`;
}

/** `text` without trailing slashes (one `/` stays). */
function trimSlashes(text: string): string {
  let end = text.length;
  while (end > 1 && text[end - 1] === "/") end -= 1;
  return text.slice(0, end);
}

/**
 * The machine config a launcher with this argv and environment reads, by
 * plain string rules the forwarder repeats in C: the `--config` argument
 * (made absolute against `cwd`), else `OPEN_SECOND_BRAIN_CONFIG` (a leading
 * `~/` against `HOME`), else `$XDG_CONFIG_HOME/open-second-brain/config.yaml`,
 * else `$HOME/.config/open-second-brain/config.yaml` (`defaultConfigPath` on
 * Linux and macOS). It names the socket; the process itself compares the
 * resolved paths.
 *
 * On Windows the home folder is `USERPROFILE`, the last default lies in
 * {@link windowsLocalFolder}, and the result is made whole as the system does it.
 */
export function configForKey(
  argv: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: string = process.platform,
): string {
  if (platform === "win32") return windowsConfigForKey(argv, cwd, env);
  const arg = configArgOf(argv, cwd);
  if (arg !== "") return arg;
  const home = trimSlashes(env["HOME"] ?? "");
  const tilde = (value: string): string => {
    if (value === "~") return home;
    return value.startsWith("~/") ? `${home}/${value.slice(2)}` : value;
  };
  const override = env["OPEN_SECOND_BRAIN_CONFIG"] ?? "";
  if (override !== "") return tilde(override);
  const xdg = env["XDG_CONFIG_HOME"] ?? "";
  if (xdg !== "") return `${trimSlashes(tilde(xdg))}/open-second-brain/config.yaml`;
  return `${home}/.config/open-second-brain/config.yaml`;
}

/** `%LOCALAPPDATA%` when it is a whole path, else its place below `USERPROFILE`. */
function windowsLocalFolder(env: Readonly<Record<string, string | undefined>>): string {
  const local = env["LOCALAPPDATA"] ?? "";
  return wholeWindowsPath(local) ? local : `${env["USERPROFILE"] ?? ""}\\AppData\\Local`;
}

/** Whether `path` names a drive or a share, so that no folder of a process plays a part in it. */
export function wholeWindowsPath(path: string): boolean {
  return /^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(path);
}

function windowsConfigForKey(
  argv: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
): string {
  const home = env["USERPROFILE"] ?? "";
  const tilde = (value: string): string => {
    if (value === "~") return home;
    return /^~[\\/]/.test(value) ? `${home}\\${value.slice(2)}` : value;
  };
  const below = (folder: string): string => `${folder}\\open-second-brain\\config.yaml`;
  const xdg = env["XDG_CONFIG_HOME"] ?? "";
  const named =
    configWordOf(argv) ||
    tilde(env["OPEN_SECOND_BRAIN_CONFIG"] ?? "") ||
    below(xdg === "" ? windowsLocalFolder(env) : tilde(xdg));
  return win32.resolve(cwd, named);
}

/**
 * The socket key: root, version, the machine config the launcher reads
 * ({@link configForKey}) and `HOME` (`USERPROFILE` on Windows), joined by NUL bytes. The config is
 * keyed by the file it resolves to, not by how it was named, so a session
 * that names no config and the watch service's unit, which always names
 * the one the installer read, meet on one socket.
 */
export function sharedSocketKey(input: {
  readonly root: string;
  readonly version: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Test seam: the system whose rules count. */
  readonly platform?: string;
}): string {
  const platform = input.platform ?? process.platform;
  const parts = [
    input.root,
    input.version,
    configForKey(input.argv, input.cwd, input.env, platform),
    input.env[platform === "win32" ? "USERPROFILE" : "HOME"] ?? "",
  ];
  return fnv1a64Hex(new TextEncoder().encode(parts.join("\0")));
}

/**
 * The folder the sockets live in: `$XDG_RUNTIME_DIR/open-second-brain`
 * when that variable names an absolute folder, else
 * `<temp>/open-second-brain-<uid>` (`$TMPDIR`, else `/tmp`). On Windows
 * `%LOCALAPPDATA%\open-second-brain\run`.
 */
export function sharedSocketDir(
  env: Readonly<Record<string, string | undefined>>,
  platform: string = process.platform,
): string {
  if (platform === "win32") return win32.join(windowsLocalFolder(env), "open-second-brain", "run");
  const runtime = env["XDG_RUNTIME_DIR"];
  if (runtime !== undefined && runtime.startsWith("/")) return join(runtime, "open-second-brain");
  // A relative TMPDIR is not used, as the forwarder does not use it.
  const temp =
    env["TMPDIR"] !== undefined && env["TMPDIR"].startsWith("/") ? env["TMPDIR"] : "/tmp";
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  return join(temp, `open-second-brain-${uid}`);
}

/** The socket, lock and log paths of one key. */
export interface SharedPaths {
  readonly dir: string;
  readonly socket: string;
  readonly lock: string;
  readonly log: string;
}

/** The paths of the shared process a launcher with this root, version, argv and environment uses. */
export function sharedPaths(input: {
  readonly root: string;
  readonly version: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}): SharedPaths {
  const dir = sharedSocketDir(input.env);
  return pathsBeside(join(dir, `s-${sharedSocketKey(input)}.sock`));
}

/** The lock and log paths that sit beside a socket path. */
export function pathsBeside(socket: string): SharedPaths {
  const stem = socket.endsWith(".sock") ? socket.slice(0, -".sock".length) : socket;
  const dir = dirname(socket);
  return { dir, socket, lock: `${stem}.lock`, log: `${stem}.log` };
}

/**
 * The socket a process that handed over keeps, for control requests only:
 * `<stem>.h<pid>.sock` beside the socket of its key. It stops accepting
 * sessions, so the name of the key is free for the newer process, and it
 * still answers `status` (and `drain`) until its last session ends, so a
 * session start and `o2b doctor` can tell a session it still serves that a
 * restart runs the installed version (`./handed-over.ts`).
 */
export function handedOverSocketPath(socket: string, pid: number): string {
  const stem = socket.endsWith(".sock") ? socket.slice(0, -".sock".length) : socket;
  return `${stem}.h${pid}.sock`;
}

/** A handed-over socket's file name: the key's stem and the pid. */
export const HANDED_OVER_SOCKET_NAME = /^(s-[0-9a-f]{16})\.h(\d+)\.sock$/;

/**
 * The longest socket path every supported system binds (macOS: 104 bytes
 * with the terminating NUL; Linux allows 108).
 */
export const SOCKET_PATH_MAX_BYTES = 103;

/** Where a shared process listens, and the word it wants to hear first. */
export interface ServerAddress {
  /** What a connection names: the socket, or the pipe. */
  readonly listensOn: string;
  /**
   * The word of the `o2b_door` member of a connection's first line; `null`
   * where the file system already keeps everybody else out. A pipe is also
   * reached over the network, by the same account; the file with the word is not.
   */
  readonly door: string | null;
}

/** The member of a first line that carries the word of the address. */
export const DOOR_FIELD = "o2b_door";

/** The text of an address file on Windows: the pipe and the word, a line each. */
const ADDRESS_FILE = /^(\\\\\.\\pipe\\o2b-[0-9a-f]{32})\n([0-9a-f]{32})\n$/;

/** The address behind the socket path of a key, `null` when nothing stands there. */
export function serverAddress(
  path: string,
  platform: string = process.platform,
): ServerAddress | null {
  if (platform !== "win32") return { listensOn: path, door: null };
  try {
    const found = ADDRESS_FILE.exec(readFileSync(path, "utf8"));
    return found === null ? null : { listensOn: found[1]!, door: found[2]! };
  } catch {
    return null; // no such file: nobody listens
  }
}

/**
 * Whether `dir` is a folder only this user can enter: a real folder (not a
 * link), owned by this user, with no permission for group or others. On
 * Windows a real folder counts here: whoever only asks a process reveals
 * nothing by it, and the process and the forwarder look at the owner before
 * they serve or send (`./shared/win32.ts`).
 */
export function privateFolder(dir: string): boolean {
  try {
    const stat = lstatSync(dir);
    if (process.platform === "win32") return stat.isDirectory() && !stat.isSymbolicLink();
    const uid = typeof process.getuid === "function" ? process.getuid() : -1;
    return stat.isDirectory() && stat.uid === uid && (stat.mode & 0o077) === 0;
  } catch {
    return false;
  }
}
