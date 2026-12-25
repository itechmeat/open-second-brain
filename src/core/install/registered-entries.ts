/**
 * Our entries in the text of a host's file, whatever the host: the one
 * reader of what a registration says. It knows the JSON hosts (`mcpServers`,
 * and the `mcp` and `mcp.servers` of opencode, comments included) and the
 * `[mcp_servers.*]` tables of Codex and Grok Build, a command as a text with
 * its arguments or as one list, the variables under `env` or `environment`,
 * and the folder under `cwd`. What a host fills in itself is named and not
 * filled in here.
 */

import { looksLikeServerEntry } from "./adapters/opencode.ts";
import { mcpServerTables, parsedServerTables } from "./grok-config.ts";
import { O2B_KEY_FULL, O2B_KEY_WRITER } from "./json-merge.ts";
import { parseJsoncObject } from "./jsonc.ts";

/** What stands in every entry. */
interface EntryPlace {
  /** The name of the server. */
  readonly key: string;
  /** Where the entry stands in the file, for a message. */
  readonly place: string;
  /** The switch by which the host has the entry off, as it stands there; null when it is on. */
  readonly off: string | null;
}

/** An entry that starts a program, as the file states it. */
export interface RegisteredCommandEntry extends EntryPlace {
  readonly kind: "command";
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
  /** The folder the host starts it in, where the host has such a key and the entry names one. */
  readonly cwd?: string;
  /** What the host fills in before it starts the program, so that the entry alone does not tell it. */
  readonly filledIn?: string;
  /** The words of the command and its arguments with a placeholder, when there are any. */
  readonly filledWords?: ReadonlyArray<string>;
}

/** An entry that names the address of a running server. */
export interface RegisteredAddressEntry extends EntryPlace {
  readonly kind: "address";
}

/** An entry that is neither. */
export interface UnreadableEntry extends EntryPlace {
  readonly kind: "unreadable";
  readonly reason: string;
}

export type RegisteredEntry = RegisteredCommandEntry | RegisteredAddressEntry | UnreadableEntry;

/** The names of our entries. */
const OUR_NAMES: ReadonlyArray<string> = [O2B_KEY_FULL, O2B_KEY_WRITER];

/** Where the JSON hosts keep their servers, beside {@link NATIVE_KEY}. */
const TOP_LEVEL_KEYS: ReadonlyArray<string> = ["mcpServers", "mcp"];
/** The map of servers of opencode V2. */
const NATIVE_KEY = "mcp.servers";
/** Where the TOML hosts keep theirs. */
const TABLES_KEY = "mcp_servers";

/** The keys under which hosts write the address of a server. */
const ADDRESS_KEYS: ReadonlyArray<string> = ["url", "httpUrl", "serverUrl"];

/** The switches of the hosts, and the value of each that turns an entry off. */
const SWITCHES: Readonly<Record<string, boolean>> = { enabled: false, disabled: true };

/** The key of the folder a program is started in. */
const FOLDER_KEY = "cwd";
/** The key of a file with more variables. */
const VARIABLES_FILE_KEY = "envFile";

/**
 * The places a host fills in: `${NAME}` and `${env:NAME}`, `{env:NAME}` and
 * `{file:path}`, and `$NAME` as a whole value, as a part of a path or of
 * a list of paths, or behind an equals sign.
 */
const PLACEHOLDER_RE =
  /\$\{[^}]*\}|\{(?:file|env):[^}]*\}|(?:^|[\\/=:;])\$[A-Za-z_]\w*(?=$|[\\/:;])/;

type Fields = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is Fields =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Our entries in `raw`. `hostKeys` are the keys the host keeps in an entry
 * itself (`InstallAdapter.hostKeys`): a switch counts only for a host that
 * has it.
 */
export function readRegisteredEntries(
  raw: string,
  hostKeys: ReadonlyArray<string> = [],
): ReadonlyArray<RegisteredEntry> {
  const root = parsedJson(raw);
  if (root !== undefined) return jsonEntries(root, hostKeys);
  return OPEN_OBJECT_RE.test(raw)
    ? unreadableEntries((name) => raw.includes(`"${name}"`), "", "the file is no valid JSON")
    : tomlEntries(raw, hostKeys);
}

/** The begin of a JSON object, which is none of a TOML file; comments may stand before it. */
const OPEN_OBJECT_RE = /^\ufeff?(?:\s|\/\/[^\n]*\n|\/\*(?:[^*]|\*(?!\/))*\*\/)*\{/;

/** Our entries in a file that cannot be read, by the names that stand in its text. */
function unreadableEntries(
  named: (name: string) => boolean,
  under: string,
  reason: string,
): RegisteredEntry[] {
  return OUR_NAMES.filter(named).map((key) => ({
    kind: "unreadable",
    key,
    place: `${under}${key}`,
    off: null,
    reason,
  }));
}

/** The JSON value in `raw`, comments and trailing commas allowed; undefined when it is no JSON. */
function parsedJson(raw: string): unknown {
  // An editor may save a byte order mark, which JSON.parse refuses.
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  try {
    return JSON.parse(text);
  } catch {
    try {
      return parseJsoncObject(raw);
    } catch {
      return undefined;
    }
  }
}

/** Walk a (possibly dotted) key path; null when a step is missing or no object. */
function objectAt(root: Fields, dottedKey: string): Fields | null {
  let current: unknown = root;
  for (const segment of dottedKey.split(".")) {
    if (!isObject(current)) return null;
    current = current[segment];
  }
  return isObject(current) ? current : null;
}

function jsonEntries(root: unknown, hostKeys: ReadonlyArray<string>): RegisteredEntry[] {
  if (!isObject(root)) return [];
  // A file of opencode V2 may still hold old copies under `mcp`, which the
  // host does not read. Its map counts alone, unless it is itself an entry:
  // then a user named a server `servers`, and the file has the old shape.
  const native = objectAt(root, NATIVE_KEY);
  const keys = native !== null && !looksLikeServerEntry(native) ? [NATIVE_KEY] : TOP_LEVEL_KEYS;
  const found = new Map<string, RegisteredEntry>();
  for (const topKey of keys) {
    for (const [key, value] of Object.entries(objectAt(root, topKey) ?? {})) {
      if (!OUR_NAMES.includes(key) || found.has(key)) continue;
      found.set(key, entryOf(key, `${topKey}.${key}`, value, hostKeys));
    }
  }
  return [...found.values()];
}

function tomlEntries(raw: string, hostKeys: ReadonlyArray<string>): RegisteredEntry[] {
  const tables = Object.entries(parsedServerTables(raw, OUR_NAMES));
  if (tables.length > 0) {
    return tables.map(([key, table]) => entryOf(key, `${TABLES_KEY}.${key}`, table, hostKeys));
  }
  // No table was read: the file has none of ours, or it is no TOML.
  return unreadableEntries(
    (name) => mcpServerTables(raw, [name]) !== "",
    `${TABLES_KEY}.`,
    "the file is no valid TOML",
  );
}

function entryOf(
  key: string,
  place: string,
  value: unknown,
  hostKeys: ReadonlyArray<string>,
): RegisteredEntry {
  const fields = isObject(value) ? value : {};
  const at = { key, place, off: switchedOff(fields, hostKeys) };
  const unreadable = (reason: string): UnreadableEntry => ({ kind: "unreadable", ...at, reason });
  const { command } = fields;
  if (command === undefined) {
    return ADDRESS_KEYS.some((name) => typeof fields[name] === "string")
      ? { kind: "address", ...at }
      : unreadable("it names no command");
  }
  // opencode writes the program and its arguments as one list.
  const words = isTexts(command) ? command : [command];
  const [program] = words;
  if (typeof program !== "string" || program.trim() === "") {
    return unreadable("its command is no text");
  }
  const args = fields["args"] ?? [];
  if (!isTexts(args)) return unreadable("its arguments are no list of texts");
  const env = fields["env"] ?? fields["environment"] ?? {};
  if (!isObject(env) || !isTexts(Object.values(env))) {
    return unreadable("its environment is no list of names with a text each");
  }
  const cwd = hostKeys.includes(FOLDER_KEY) ? fields[FOLDER_KEY] : undefined;
  if (cwd !== undefined && typeof cwd !== "string") return unreadable("its folder is no text");
  const entry = {
    command: program,
    args: [...(words.slice(1) as string[]), ...args],
    env: env as Record<string, string>,
    ...(cwd !== undefined && { cwd }),
  };
  const filledIn =
    hostKeys.includes(VARIABLES_FILE_KEY) && fields[VARIABLES_FILE_KEY] !== undefined
      ? `the variables of the file under ${VARIABLES_FILE_KEY}`
      : placeholderIn(entry);
  const filledWords = [entry.command, ...entry.args].filter((word) => PLACEHOLDER_RE.test(word));
  return {
    kind: "command",
    ...at,
    ...entry,
    ...(filledIn !== null && { filledIn }),
    ...(filledWords.length > 0 && { filledWords }),
  };
}

/** Which part of an entry holds a placeholder, without its text; null when none does. */
function placeholderIn({
  command,
  args,
  env,
  cwd = "",
}: Pick<RegisteredCommandEntry, "command" | "args" | "env" | "cwd">): string | null {
  if (PLACEHOLDER_RE.test(command)) return "a placeholder in its command";
  if (args.some((arg) => PLACEHOLDER_RE.test(arg))) return "a placeholder in its arguments";
  if (PLACEHOLDER_RE.test(cwd)) return "a placeholder in its folder";
  const name = Object.keys(env).find((key) => PLACEHOLDER_RE.test(env[key]!));
  return name === undefined ? null : `a placeholder in its variable ${name}`;
}

const isTexts = (value: unknown): value is ReadonlyArray<string> =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

function switchedOff(fields: Fields, hostKeys: ReadonlyArray<string>): string | null {
  for (const [name, off] of Object.entries(SWITCHES)) {
    if (hostKeys.includes(name) && fields[name] === off) return `${name} = ${off}`;
  }
  return null;
}
