/**
 * The board's machine settings (change task-board, WP18; design D14, D11):
 * how "show the board" opens on this machine. Each key has an environment
 * twin `OPEN_SECOND_BRAIN_<KEY in upper case>`; the precedence, lowest
 * first, is the default, the machine config, the environment, the request.
 *
 *  - `board_surface`: `auto` (default), `vault`, `html` or `text`.
 *  - `board_open_command`: unset (the platform's opener), `none` (open
 *    nothing), or a JSON array whose first element names a program and one
 *    of whose elements holds the placeholder `{target}`. The array is the
 *    program and its arguments: it is never handed to a shell and never
 *    split, and the target replaces the placeholder inside its element.
 *  - `board_obsidian_page`: `auto` (default), `board` or `base`.
 *  - `board_html_reuse_minutes`: 30 (default), 0 to 1440; 0 opens the HTML
 *    page on every request of a person at the command line, while an
 *    agent's launches keep the default window (closure review of WP18,
 *    finding 2).
 *
 * A value a key does not take leaves that key at the source below it and
 * is named in `problems`, so the answer can say it was ignored.
 *
 * One key of this file is not about showing the board but about where the
 * session logs the board's dream step reads live:
 *
 *  - `claude_session_roots`: unset (no extra root), or a JSON array of
 *    absolute directories, each a Claude Code `projects` folder; the
 *    environment twin is `OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS`. The
 *    scanners walk the roots the host declares itself
 *    (`resolveSessionRootsFor`) plus these.
 */

import { isAbsolute } from "node:path";

/** The surfaces "show the board" can use (design D11). */
export const BOARD_SURFACES = Object.freeze(["auto", "vault", "html", "text"] as const);
export type BoardSurface = (typeof BOARD_SURFACES)[number];

/** The pages Obsidian may be asked to open for the common board (design D11.3). */
export const BOARD_OBSIDIAN_PAGES = Object.freeze(["auto", "board", "base"] as const);
export type BoardObsidianPage = (typeof BOARD_OBSIDIAN_PAGES)[number];

/** The placeholder of `board_open_command` the target replaces. */
export const BOARD_OPEN_TARGET = "{target}";

/** Each key's environment twin and machine config name, in the pair the catalog reads. */
const SURFACE_KEY = ["OPEN_SECOND_BRAIN_BOARD_SURFACE", "board_surface"] as const;
const OPEN_COMMAND_KEY = ["OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND", "board_open_command"] as const;
const OBSIDIAN_PAGE_KEY = ["OPEN_SECOND_BRAIN_BOARD_OBSIDIAN_PAGE", "board_obsidian_page"] as const;
const REUSE_MINUTES_KEY = [
  "OPEN_SECOND_BRAIN_BOARD_HTML_REUSE_MINUTES",
  "board_html_reuse_minutes",
] as const;

/** The machine config key of the extra Claude Code session roots, with its environment twin. */
export const CLAUDE_SESSION_ROOTS_KEY = [
  "OPEN_SECOND_BRAIN_CLAUDE_SESSION_ROOTS",
  "claude_session_roots",
] as const;

/** The four machine config keys (design D14). */
export const BOARD_MACHINE_KEYS = Object.freeze([
  SURFACE_KEY[1],
  OPEN_COMMAND_KEY[1],
  OBSIDIAN_PAGE_KEY[1],
  REUSE_MINUTES_KEY[1],
]);

/**
 * The default of `board_html_reuse_minutes`, and the window of an agent's
 * launches when the setting is 0 (closure review of WP18, finding 2).
 */
export const REUSE_MINUTES_DEFAULT = 30;
const REUSE_MINUTES_MAX = 1440;

/** What `board_open_command` says. */
export type BoardOpenCommand =
  | { readonly kind: "unset" }
  | { readonly kind: "none" }
  | { readonly kind: "command"; readonly argv: ReadonlyArray<string> };

export interface BoardMachineSettings {
  readonly surface: BoardSurface;
  readonly openCommand: BoardOpenCommand;
  readonly obsidianPage: BoardObsidianPage;
  readonly htmlReuseMinutes: number;
  /** The values that were ignored, one line each naming the key and its source. */
  readonly problems: ReadonlyArray<string>;
}

type Parse<T> = (raw: string) => T | null;

const oneOf =
  <T extends string>(values: ReadonlyArray<T>): Parse<T> =>
  (raw) => {
    const value = raw.trim().toLowerCase();
    return (values as ReadonlyArray<string>).includes(value) ? (value as T) : null;
  };

const reuseMinutes: Parse<number> = (raw) => {
  const value = raw.trim();
  if (!/^\d+$/u.test(value)) return null;
  const minutes = Number(value);
  return minutes <= REUSE_MINUTES_MAX ? minutes : null;
};

const openCommand: Parse<BoardOpenCommand> = (raw) => {
  const value = raw.trim();
  if (value === "") return { kind: "unset" };
  if (value.toLowerCase() === "none") return { kind: "none" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length < 2) return null;
  if (!parsed.every((part): part is string => typeof part === "string")) return null;
  if (parsed[0]!.trim() === "" || parsed[0]!.includes(BOARD_OPEN_TARGET)) return null;
  if (!parsed.slice(1).some((part) => part.includes(BOARD_OPEN_TARGET))) return null;
  return { kind: "command", argv: Object.freeze([...parsed]) };
};

/** The key's value: the request, then the environment, then the config, then `fallback`. */
function resolve<T>(
  key: readonly [env: string, config: string],
  parse: Parse<T>,
  sources: {
    readonly config: Readonly<Record<string, string | undefined>>;
    readonly env: Readonly<Record<string, string | undefined>>;
  },
  fallback: T,
  problems: string[],
): T {
  let value = fallback;
  const layers: Array<[string, string | undefined]> = [
    [`${key[1]} in the machine config`, sources.config[key[1]]],
    [key[0], sources.env[key[0]]],
  ];
  for (const [source, raw] of layers) {
    if (raw === undefined) continue;
    const parsed = parse(raw);
    if (parsed === null) problems.push(`${key[1]}: ${source} holds a value it does not take`);
    else value = parsed;
  }
  return value;
}

/** What the extra Claude Code session roots setting gives. */
export interface ClaudeSessionRootsSetting {
  /** The extra `projects` folders, absolute paths, in the order they were named. */
  readonly roots: ReadonlyArray<string>;
  /** The values that were ignored, one line each naming the key and its source. */
  readonly problems: ReadonlyArray<string>;
}

/** The array of absolute directories `claude_session_roots` takes, or `null`. */
const claudeRoots: Parse<string[]> = (raw) => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  if (!parsed.every((part): part is string => typeof part === "string")) return null;
  if (!parsed.every((part) => part.trim() !== "" && isAbsolute(part))) return null;
  return [...parsed];
};

/**
 * The extra Claude Code session roots from the machine config's value and
 * the environment (the environment wins), with a value the key does not
 * take ignored and named (see the module docblock).
 */
export function claudeSessionRootsSetting(
  config: Readonly<Record<string, string | undefined>>,
  env: Readonly<Record<string, string | undefined>>,
): ClaudeSessionRootsSetting {
  const problems: string[] = [];
  const roots = resolve(CLAUDE_SESSION_ROOTS_KEY, claudeRoots, { config, env }, [], problems);
  return { roots, problems };
}

/**
 * The line named when the machine config of this process is present but
 * cannot be read or parsed. Fixed words that hold nothing of the file's
 * content: a report that echoes the failure's detail echoes the operator's
 * file, and the scanners have no place for that.
 */
export const MACHINE_CONFIG_UNREADABLE_PROBLEM =
  "machine config could not be read; its settings are not in force";

/**
 * The extra Claude Code session roots of what the caller reads: the machine
 * config `readConfig` answers and the environment twin in `env`. A config
 * that is absent reads as no setting; a config that is present and cannot
 * be read is named in `problems` and its settings are not in force - the
 * environment twin is still parsed, so a root named there still holds.
 */
export function claudeSessionRootsSettingOf(
  readConfig: () => Readonly<Record<string, string | undefined>>,
  env: Readonly<Record<string, string | undefined>>,
): ClaudeSessionRootsSetting {
  try {
    return claudeSessionRootsSetting(readConfig(), env);
  } catch {
    // A config that is absent does not throw: the catch is only the
    // present-but-unreadable condition, and the environment twin is still
    // parsed there, so a root named there still holds.
    const twin = claudeSessionRootsSetting({}, env);
    return {
      roots: twin.roots,
      problems: [MACHINE_CONFIG_UNREADABLE_PROBLEM, ...twin.problems],
    };
  }
}

/**
 * The machine settings from the machine config's values, the environment
 * and the request (see the module docblock).
 */
export function boardMachineSettings(
  config: Readonly<Record<string, string | undefined>>,
  env: Readonly<Record<string, string | undefined>>,
  request: { readonly surface?: BoardSurface },
): BoardMachineSettings {
  const problems: string[] = [];
  const sources = { config, env };
  const surface = resolve(SURFACE_KEY, oneOf(BOARD_SURFACES), sources, "auto" as const, problems);
  return {
    surface: request.surface ?? surface,
    openCommand: resolve(OPEN_COMMAND_KEY, openCommand, sources, { kind: "unset" }, problems),
    obsidianPage: resolve(
      OBSIDIAN_PAGE_KEY,
      oneOf(BOARD_OBSIDIAN_PAGES),
      sources,
      "auto" as const,
      problems,
    ),
    htmlReuseMinutes: resolve(
      REUSE_MINUTES_KEY,
      reuseMinutes,
      sources,
      REUSE_MINUTES_DEFAULT,
      problems,
    ),
    problems,
  };
}
