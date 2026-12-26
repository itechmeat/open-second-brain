/**
 * The portable half of the machine configuration: where the config file
 * lives for a given environment, and reading it at an explicit path.
 *
 * Everything here takes its inputs explicitly - the path to read, the
 * environment record to resolve a default path from - and reads no
 * process state but the config file a running operation was given
 * ({@link withConfigFile}). The host reader (`core/config.ts`) keeps the
 * zero-argument forms that resolve against the running process and
 * delegates here. The absent and present-but-unreadable conditions are
 * kept apart exactly as the host reader kept them: absent means no
 * operator settings, present but unreadable is a {@link ConfigReadError}
 * naming the file.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync, statSync, type Stats } from "node:fs";
import { join } from "node:path";

import { APP_DIR_NAME, configBaseDir, type PlatformDirsEnv } from "./platform-dirs.ts";

/**
 * Platforms whose per-user configuration root this build cannot derive.
 * Empty since native Windows gained its own layout; kept as a named list
 * so adding a platform without a layout is a visible decision.
 */
const UNSUPPORTED_CONFIG_PLATFORMS: ReadonlyArray<string> = Object.freeze([]);

/**
 * Raised when the config path cannot be derived on the given platform.
 */
export class UnsupportedPlatformError extends Error {
  readonly platform: string;

  constructor(platform: string) {
    super(
      `open-second-brain has no configuration layout for platform '${platform}': ` +
        "this build does not know where per-user configuration lives there. Set " +
        "OPEN_SECOND_BRAIN_CONFIG to an explicit config file, or XDG_CONFIG_HOME " +
        "to a configuration root, to choose the location yourself.",
    );
    this.name = "UnsupportedPlatformError";
    this.platform = platform;
  }
}

/**
 * Raised when the plugin config file is PRESENT but its contents cannot
 * be obtained: a directory where the file should be, a path that cannot
 * be stat'ed, a file that cannot be opened, or bytes that are not UTF-8.
 * Absent means "no operator settings, defaults apply"; every gate
 * resolved from this file is default-OFF, so absorbing an unreadable
 * file would turn the operator's flags off silently.
 */
export class ConfigReadError extends Error {
  /** The config file that could not be read. */
  readonly path: string;

  constructor(path: string, reason: string) {
    // The remedy rides in the message rather than in each reporting
    // surface. This error escapes through four channels with nothing in
    // common - the CLI dispatch, an MCP error envelope, a hook's stderr,
    // and a subcommand that wraps it in its own prose - and a remedy
    // rendered per surface would drift between them or be dropped by the
    // wrappers. Long and instructive matches
    // {@link UnsupportedPlatformError}, for the same reason: the whole
    // value of a refusal is telling the operator what to do next.
    super(
      `failed to read plugin config ${path}: ${reason}. The file is present, so its ` +
        "settings are NOT in force and are not read as absent; make it readable " +
        `(chmod u+r "${path}") or set OPEN_SECOND_BRAIN_CONFIG to a readable config file.`,
    );
    this.name = "ConfigReadError";
    this.path = path;
  }
}

/** Injected view of the environment {@link resolveDefaultConfigPath} reads. */
export type ConfigPathEnv = PlatformDirsEnv;

const operationConfig = new AsyncLocalStorage<string>();

/**
 * Run `fn` with `configPath` as the config file of everything under it: a
 * reader that was handed no path resolves this one, never the file the
 * process environment names. An operation that was given a config reaches
 * readers and writers far below it that ask for the default on their own;
 * without the scope one of them would read or write another brain.
 *
 * Holds for the synchronous body and across its awaits. An absent path
 * changes nothing; an inner scope wins over an outer one.
 */
export function withConfigFile<T>(configPath: string | null | undefined, fn: () => T): T {
  return configPath === undefined || configPath === null || configPath === ""
    ? fn()
    : operationConfig.run(configPath, fn);
}

/** The config file of the operation running now ({@link withConfigFile}), if it was given one. */
export function operationConfigPath(): string | undefined {
  return operationConfig.getStore();
}

/** What the command line running now says about its config file. */
export interface CommandLineConfig {
  /** The value of `--config` the whole run stands under, if the line has one. */
  readonly given: string | undefined;
  /**
   * What a printed command needs to act on that file, when printed plain it
   * would act on another one: the one the environment names.
   */
  readonly printed:
    | {
        /** `--config` with the file as one word of the shell; `null` where the shells of the platform read no one form alike. */
        readonly flag: string | null;
        /** The variable that names the file, set in front of a command; `null` where no one form serves every shell. */
        readonly variable: string | null;
      }
    | undefined;
}

const commandLine = new AsyncLocalStorage<CommandLineConfig | undefined>();

/** Run `fn` as the command line `config` describes; an inner command line replaces it, one that says nothing too. */
export function withCommandLineConfig<T>(config: CommandLineConfig | undefined, fn: () => T): T {
  return commandLine.run(config, fn);
}

/** The command line running now ({@link withCommandLineConfig}), if one said so. */
export function commandLineConfig(): CommandLineConfig | undefined {
  return commandLine.getStore();
}

/** The verbs of `o2b brain` a next step names that take `--config`. */
const BRAIN_VERBS_WITH_CONFIG: ReadonlySet<string> = new Set([
  "claims",
  "init",
  "redaction",
  "rules",
]);

/** Whether `command`, a printed `o2b` command line, takes `--config`. */
export function takesConfigFlag(command: string): boolean {
  const [, name, verb] = command.split(" ");
  if (name === "brain") return BRAIN_VERBS_WITH_CONFIG.has(verb ?? "");
  return name !== "vault";
}

/**
 * `command`, a printed `o2b` command line, so that it acts on the config
 * the running command line was given: with `--config`, or, where the
 * command takes none, behind the variable that names the file. Unchanged
 * when no command line runs (an MCP answer never names a path of this
 * machine), when the environment names the same file, and when no one form
 * of the flag or the variable serves the shells of the platform: the note
 * at the end of the run then says what the command needs.
 */
export function commandForGivenConfig(command: string): string {
  const printed = commandLine.getStore()?.printed;
  if (printed === undefined) return command;
  if (takesConfigFlag(command))
    return printed.flag === null ? command : `${command} ${printed.flag}`;
  return printed.variable === null ? command : `${printed.variable} ${command}`;
}

/** `~` and `~/x` (and `~\x` on Windows) against `home`. */
export function expandTilde(p: string, platform: string, home: string): string {
  if (p === "~") return home;
  if (p.startsWith("~/")) return join(home, p.slice(2));
  if (platform === "win32" && p.startsWith("~\\")) return join(home, p.slice(2));
  return p;
}

/**
 * Resolve the location of the plugin config file from an injected
 * environment.
 *
 * Order: the file the running operation was given ({@link withConfigFile}),
 * `OPEN_SECOND_BRAIN_CONFIG`, `XDG_CONFIG_HOME`, then the platform default: `%LOCALAPPDATA%\open-second-brain\config.yaml` on
 * Windows, `$HOME/.config/open-second-brain/config.yaml` elsewhere.
 */
export function resolveDefaultConfigPath(source: ConfigPathEnv): string {
  return operationConfigPath() ?? configPathFromEnv(source);
}

/**
 * The config file `source` alone names, whatever the running operation was
 * given: where another process started with that environment looks.
 */
export function configPathFromEnv(source: ConfigPathEnv): string {
  const override = source.env["OPEN_SECOND_BRAIN_CONFIG"];
  if (override) return expandTilde(override, source.platform, source.home);

  const xdg = source.env["XDG_CONFIG_HOME"];
  if (xdg) return join(expandTilde(xdg, source.platform, source.home), APP_DIR_NAME, "config.yaml");

  if (UNSUPPORTED_CONFIG_PLATFORMS.includes(source.platform)) {
    throw new UnsupportedPlatformError(source.platform);
  }
  return join(configBaseDir(source), APP_DIR_NAME, "config.yaml");
}

/**
 * Parse the simple `key: value` YAML subset used for the plugin config.
 *
 * Intentionally not a real YAML parser - keeping this dependency-free
 * and matching the legacy Python `parse_simple_yaml` exactly so
 * round-trips are stable. Lines that are not `key: value` are skipped.
 */
export function parseSimpleYaml(text: string): Record<string, string> {
  const data: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    if (!key) continue;
    let value = line.slice(idx + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    data[key] = value;
  }
  return data;
}

/**
 * Each `brain_*` line of a config text as it is written, by the lines and the
 * first colon {@link parseSimpleYaml} goes by. The one reader of these lines
 * for whoever takes a value from them and whoever writes them again, so that
 * no character inside a value begins a line for one of the two only.
 */
export function brainLinesOf(
  text: string,
): Array<{ readonly key: string; readonly raw: string; readonly line: number }> {
  return text.split(/\r?\n/).flatMap((rawLine, at) => {
    const line = rawLine.trim();
    const idx = line.indexOf(":");
    if (!line.startsWith("brain_") || idx === -1) return [];
    return [{ key: line.slice(0, idx).trim(), raw: line.slice(idx + 1).trim(), line: at + 1 }];
  });
}

/** The setting that holds the owner's list of words to hide, a JSON array. */
export const DECLARED_PATTERNS_SETTING = "secret_patterns";

const ITEM_RE = /^-(?:\s|$)/;
const BRACKET_RE = /^[[{]/;
/** A line of a list in brackets that reads as a key: the end of one, a word in quotes. */
const IN_BRACKETS_RE = /^[\]}"']/;
const ENTRY_FIELD_RE = /^(["']?)(?:pattern|except)\1\s*:/;
const DOCUMENT_MARK_RE = /^(?:---|\.\.\.)$/;
const EMPTY_VALUE_RE = /^(?:""|'')?$/;
const EMPTY_LIST_RE = /^\[\s*\]$/;

/** Whether `key` names the list, in quotes too. */
const isListKey = (key: string): boolean =>
  key.replace(/^(["'])(.*)\1$/, "$2") === DECLARED_PATTERNS_SETTING;

/** How many more brackets `line` opens than it closes, those in double quotes left out. */
function bracketsOpened(line: string): number {
  let opened = 0;
  for (const sign of line.replace(/"(?:[^"\\]|\\.?)*(?:"|$)/g, "")) {
    if (sign === "[" || sign === "{") opened += 1;
    else if (sign === "]" || sign === "}") opened -= 1;
  }
  return opened;
}

/**
 * `text` with the owner's list of words to hide on one line, whatever lines it
 * was written on. {@link parseSimpleYaml} skips a line without a key, so words
 * below the key would be shown and the next write would drop them: up to the
 * next key every line it skips is part of the list, and so are the items,
 * brackets and fields of an entry that it takes for keys. Two values of the
 * key are joined too, so that neither is passed over. Every other line stays.
 */
function withListOnOneLine(text: string): string {
  if (!text.includes(DECLARED_PATTERNS_SETTING)) return text;
  const lines: string[] = [];
  const pieces: string[] = [];
  let keyAt = -1;
  let keyDepth = 0;
  // Whether the lines at hand stand below the key, and what the list lacks there.
  let below = false;
  let noEntry = false;
  let brackets = 0;
  const take = (piece: string): void => {
    pieces.push(piece);
    noEntry &&= EMPTY_LIST_RE.test(piece);
    brackets = Math.max(0, brackets + bracketsOpened(piece));
  };
  for (const written of text.split(/\r?\n/)) {
    const line = written.trim();
    const colon = line.indexOf(":");
    const depth = written.length - written.trimStart().length;
    const deeper = depth > keyDepth;
    const ofList =
      colon <= 0 ||
      ITEM_RE.test(line) ||
      (BRACKET_RE.test(line) && (noEntry || brackets > 0)) ||
      (IN_BRACKETS_RE.test(line) && brackets > 0) ||
      (ENTRY_FIELD_RE.test(line) && (deeper || brackets > 0));
    if (line === "" || line.startsWith("#") || DOCUMENT_MARK_RE.test(line)) lines.push(written);
    else if (below && ofList) take(line);
    else if (colon > 0 && isListKey(line.slice(0, colon).trim())) {
      const value = line.slice(colon + 1).trim();
      [below, noEntry, brackets, keyDepth] = [true, true, 0, depth];
      if (!EMPTY_VALUE_RE.test(value)) take(value);
      if (keyAt < 0) keyAt = lines.push("") - 1;
    } else {
      lines.push(written);
      if (!deeper) below = false;
    }
  }
  if (keyAt >= 0) lines[keyAt] = `${DECLARED_PATTERNS_SETTING}: ${pieces.join(" ")}`;
  return lines.join("\n");
}

/** What {@link discoverConfigAt} found at one explicit path. */
export interface ConfigFileDiscovery {
  readonly path: string;
  readonly exists: boolean;
  readonly data: Readonly<Record<string, string>>;
}

/**
 * Read and parse the config file at `path`, or report it as missing.
 *
 * TWO conditions, not one, and they are kept apart on purpose:
 *
 *   - ABSENT - nothing at this path: `exists: false` with no data. There
 *     are no operator settings to contradict, so every resolver falls
 *     back to its documented default. This is the common case on any
 *     install that has not run `o2b init`.
 *   - PRESENT BUT UNREADABLE - a non-regular file (a directory in the
 *     file's place), a path that cannot be stat'ed, a file that cannot
 *     be opened, or bytes that are not UTF-8: {@link ConfigReadError}
 *     names the file instead. The operator's settings exist and are NOT
 *     the ones in force. Reporting that as absent would turn every
 *     default-OFF gate resolved from this file back to its default and
 *     leave the install looking exactly like one that never set a flag.
 *
 * The parse itself has no third condition: {@link parseSimpleYaml} skips
 * whatever it cannot represent (comments, blank lines, nested blocks),
 * and that tolerance is deliberate. That tolerance is about SHAPE, not
 * encoding: the decode in `readConfigText` is FATAL, so bytes that are
 * not UTF-8 are the present-but-unreadable condition rather than a
 * lossy parse. A lossy decode drops whichever keys the undecodable run
 * straddles, and merging onto it would persist the operator's file with
 * every undecodable byte replaced.
 *
 * The stat split matters the same way: only ENOENT on this path is an
 * absence. `throwIfNoEntry: false` suppresses ENOENT alone and still
 * raises every other errno, so a readable config behind a directory
 * lacking the execute bit is a named failure, not a silent absent.
 */
export function discoverConfigAt(path: string): ConfigFileDiscovery {
  const stat = statConfigPath(path);
  if (stat === undefined) {
    return { path, exists: false, data: {} };
  }
  if (!stat.isFile()) {
    throw new ConfigReadError(path, "path exists but is not a regular file");
  }
  return { path, exists: true, data: parseSimpleYaml(withListOnOneLine(readConfigText(path))) };
}

function statConfigPath(resolved: string): Stats | undefined {
  try {
    return statSync(resolved, { throwIfNoEntry: false });
  } catch (err) {
    throw new ConfigReadError(resolved, (err as Error).message ?? String(err));
  }
}

function readConfigText(resolved: string): string {
  let bytes: Buffer;
  try {
    bytes = readFileSync(resolved);
  } catch (err) {
    throw new ConfigReadError(resolved, (err as Error).message ?? String(err));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (err) {
    throw new ConfigReadError(
      resolved,
      `not valid UTF-8: ${(err as Error).message ?? String(err)}`,
    );
  }
}
