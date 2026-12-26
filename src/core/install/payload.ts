/**
 * Canonical MCP server payload builder.
 *
 * Pure function: given the plugin config (vault + identity), return the
 * two `McpServerEntry` objects that every adapter writes verbatim.
 * Same input → byte-identical output; this is what lets `--apply`
 * be idempotent and `verify` detect drift via re-construction rather
 * than a stored hash.
 */

import type { McpServerEntry, WritingPayload } from "./types.ts";
import type { InstallOrigin } from "./origin.ts";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { bunStartFlags, configPathFromEnv, type ConfigPathEnv } from "../paths/index.ts";

export class PayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayloadError";
  }
}

export interface PayloadConfig {
  readonly vault: string;
  readonly agent_name: string | null;
  readonly timezone: string | null;
  readonly origin?: InstallOrigin;
  readonly configPath?: string;
}

/** Whether the launched server needs an explicit path to find this config. */
export function shouldIncludeConfigPath(
  configPath: string | undefined,
  source: ConfigPathEnv,
): boolean {
  if (!configPath) return false;
  const env = { ...source.env };
  delete env["OPEN_SECOND_BRAIN_CONFIG"];
  delete env["XDG_CONFIG_HOME"];
  const serverDefault = configPathFromEnv({ ...source, env });
  return resolve(configPath) !== resolve(serverDefault);
}

const COMMAND = "o2b";

/**
 * `command` + leading args that start the `o2b` launcher on `platform`.
 *
 * POSIX: `o2b` straight off PATH (the `install-cli` symlink). Native
 * Windows: `cmd /d /c o2b` - the launcher there is `o2b.cmd`, and a batch
 * file is not something every host can spawn directly (Node refuses `.cmd`
 * without a shell since the 2024 BatBadBut fix; Rust and Bun resolve only
 * `.exe` from a bare name). `cmd /c <name>` is the form several MCP hosts'
 * Windows docs give for `npx`, and it resolves `o2b.cmd` through PATH and
 * PATHEXT. `/d` skips cmd's AutoRun, whose output would corrupt the
 * JSON-RPC stream on stdout.
 *
 * cmd.exe looks for a bare name in the current directory BEFORE PATH, and
 * an MCP host starts its servers in the project it opened - so a repository
 * that ships an `o2b.cmd` would run it. The Windows payload therefore
 * carries {@link WINDOWS_LAUNCHER_ENV}, which turns that lookup off for
 * this cmd.exe and everything it starts (the launcher's own `bun` lookup
 * included). An absolute launcher path was the alternative, but cmd's
 * quote stripping (`cmd /c "<path with a space>" ... "<vault>"`) breaks it
 * for any profile or vault path with a space in it.
 *
 * A registry install runs Bun itself on the packaged script, with
 * `bunStartFlags`: the files of the project the host opened do not steer it.
 */
export function launcherCommand(
  originOrPlatform: InstallOrigin | string = process.platform,
  requestedPlatform: string = process.platform,
): {
  readonly command: string;
  readonly prefix: ReadonlyArray<string>;
} {
  const origin = typeof originOrPlatform === "string" ? undefined : originOrPlatform;
  const platform = typeof originOrPlatform === "string" ? originOrPlatform : requestedPlatform;
  if (origin?.kind === "registry") {
    return {
      command: process.execPath,
      prefix: ["run", ...bunStartFlags(origin.root, platform), join(origin.root, "bin", "o2b.js")],
    };
  }
  if (platform === "win32") return { command: "cmd", prefix: ["/d", "/c", COMMAND] };
  return { command: COMMAND, prefix: [] };
}

/**
 * Characters `cmd.exe` interprets even inside an argument a host did not
 * quote (hosts quote only arguments with whitespace). A vault path holding
 * one would be split or executed by the `cmd /c` launcher, so the Windows
 * payload refuses it by name instead of writing a config that breaks - or
 * runs something - at spawn time.
 */
const CMD_METACHARACTERS = /[&|<>^%"!]/;

/**
 * Environment every Windows payload entry carries: cmd.exe and the Win32
 * search it drives stop looking in the current directory for a bare
 * command name (see {@link launcherCommand}).
 */
export const WINDOWS_LAUNCHER_ENV: Readonly<Record<string, string>> = Object.freeze({
  NoDefaultCurrentDirectoryInExePath: "1",
});

/**
 * The two registrations every adapter writes, verbatim.
 *
 * The entries register a STDIO server - `o2b mcp --vault <vault>` - and
 * carry no credential: the env block names identity and timezone only.
 * That is why a minted MCP token changes nothing for a harness
 * bootstrapped with this payload: stdio identity is config-derived (one
 * caller per process that already owns the process tree), and the token
 * authenticates the HTTP transport's hand-configured clients instead.
 */
export function buildPayload(
  cfg: PayloadConfig,
  platform: string = process.platform,
): WritingPayload {
  if (typeof cfg.vault !== "string") {
    throw new PayloadError("buildPayload: vault must be a string");
  }
  const { command, prefix } = cfg.origin
    ? launcherCommand(cfg.origin, platform)
    : launcherCommand(platform);
  if (
    cfg.vault &&
    platform === "win32" &&
    command === "cmd" &&
    CMD_METACHARACTERS.test(cfg.vault)
  ) {
    throw new PayloadError(
      `buildPayload: the vault path ${cfg.vault} contains a character cmd.exe interprets ` +
        '(& | < > ^ % " !); MCP hosts on Windows start o2b through `cmd /c`, which would split ' +
        "or execute it. Move or rename the vault so its path has none of them.",
    );
  }
  const env = buildEnv(cfg, platform);
  const vaultArgs = cfg.vault ? ["--vault", cfg.vault] : [];
  const full: McpServerEntry = {
    command,
    args: [...prefix, "mcp", ...vaultArgs],
    ...(env ? { env } : {}),
  };
  const writer: McpServerEntry = {
    command,
    args: [...prefix, "mcp", "--writer-only", ...vaultArgs],
    ...(env ? { env } : {}),
  };
  return { full, writer };
}

/**
 * Where the script stands in the arguments `run [flags] <script> ...` of a
 * registered command: the first word after `run` that is no flag. Every flag
 * is one word (`--config=<path>`); an entry an earlier release wrote has none.
 */
export function runScriptIndex(args: ReadonlyArray<string>): number {
  let at = 1;
  while (args[at]?.startsWith("-") === true) at += 1;
  return at;
}

/**
 * The arguments `o2b` itself receives from a payload entry, with the
 * Windows launcher words (`cmd /d /c o2b`) taken off the front.
 *
 * A host that does not start the launcher - grok runs
 * `bun run <repo>/src/cli/main.ts` directly - appends the entry's args to
 * its own command. Handing it the Windows args unchanged would make the
 * CLI see `/d /c o2b mcp …` and refuse an unknown verb. The check looks at
 * the entry's own shape rather than the current platform, so a payload
 * built for either platform strips correctly on any host.
 */
export function cliArgs(entry: McpServerEntry): ReadonlyArray<string> {
  const win = launcherCommand("win32");
  const hasPrefix =
    entry.command === win.command && win.prefix.every((word, i) => entry.args[i] === word);
  if (hasPrefix) return entry.args.slice(win.prefix.length);
  const at = runScriptIndex(entry.args);
  const launcher = entry.args[at];
  if (
    entry.command === process.execPath &&
    entry.args[0] === "run" &&
    typeof launcher === "string" &&
    /(?:^|[\\/])bin[\\/]o2b\.js$/.test(launcher)
  ) {
    return entry.args.slice(at + 1);
  }
  return entry.args;
}

function buildEnv(cfg: PayloadConfig, platform: string): Record<string, string> | undefined {
  const env: Record<string, string> = platform === "win32" ? { ...WINDOWS_LAUNCHER_ENV } : {};
  if (cfg.agent_name) env["VAULT_AGENT_NAME"] = cfg.agent_name;
  if (cfg.timezone) env["VAULT_TIMEZONE"] = cfg.timezone;
  if (
    shouldIncludeConfigPath(cfg.configPath, {
      platform,
      home: homedir(),
      env: process.env,
    })
  ) {
    env["OPEN_SECOND_BRAIN_CONFIG"] = resolve(cfg.configPath!);
  }
  return Object.keys(env).length > 0 ? env : undefined;
}
