/**
 * Minimal TOML editor for grok's `~/.grok/config.toml` `[mcp_servers.<name>]`
 * tables.
 *
 * `config.toml` is grok's PRIMARY, highest-priority MCP source: verified
 * against live grok 0.2.45 that a server declared here is spawned and
 * handshakes in a real session (the plugin `.mcp.json` source is lower
 * priority and a bare `o2b` command does not resolve on grok's session-spawn
 * PATH). So the grok install target writes the two Open Second Brain servers
 * here, with an absolute command.
 *
 * Codex names the same `[mcp_servers.<name>]` table with the same value
 * shapes, so `./adapters/codex.ts` reuses this editor rather than adding
 * a second one - a change here changes both hosts.
 *
 * The project ships `dependencies = []`, so rather than pull in a TOML
 * library this edits by line-section: it only ever writes/removes the
 * `[mcp_servers.open-second-brain]` / `[mcp_servers.open-second-brain-writer]`
 * tables, an uninstall also what the host keeps below them, and leaves every
 * other section (`[cli]`, `[marketplace]`,
 * `[[marketplace.sources]]`, foreign `[mcp_servers.*]`, ...) byte-for-byte
 * intact. It handles only the value shapes we emit: a string `command`, a
 * string-array `args`, and an optional inline-table `env`.
 */

import { OWN_VARIABLES, ownEntries, vaultNamedBy } from "./payload-host.ts";
import { O2B_KEY_FULL, O2B_KEY_WRITER } from "./json-merge.ts";

export interface GrokMcpEntry {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env?: Readonly<Record<string, string>>;
}

/** TOML basic-string: wrap in double quotes, escaping backslash then quote. */
function tomlString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * The keys Codex and Grok Build keep in a table of ours themselves: the
 * switch of a server. No comparison looks at their lines, nor at the tables
 * they keep below ours, such as the approval of a single tool.
 * https://learn.chatgpt.com/docs/config-file/config-reference
 */
export const TABLE_HOST_KEYS: ReadonlyArray<string> = ["enabled"];
const HOST_LINE_RE = new RegExp(`^\\s*(?:${TABLE_HOST_KEYS.join("|")})\\s*=`);

function tableHeader(name: string): string {
  return `[mcp_servers.${name}]`;
}

const HEADER_RE = /^\s*\[/;
const KEY = String.raw`(?:[\w-]+|"[^"\\]*"|'[^']*')`;
const KEYS_RE = new RegExp(KEY, "g");
const TABLE_RE = new RegExp(
  String.raw`^\s*\[{1,2}\s*(${KEY}(?:\s*\.\s*${KEY})*)\s*\]{1,2}\s*(?:#.*)?$`,
);
/** The table of the variables of a server, another form of its `env` line. */
const ENV_PART = "env";

/** A table of a server: of the entry itself, whose part is "", or below it, by its key there. */
interface ServerTable {
  readonly name: string;
  readonly part: string;
}

/**
 * The table of a server a line opens. Spaces, a comment behind the header
 * and quotes around a key change nothing. Undefined for every other line.
 */
function serverTable(line: string): ServerTable | undefined {
  const keys = TABLE_RE.exec(line.trimEnd())?.[1]?.match(KEYS_RE) ?? [];
  const [root, name, ...part] = keys.map((key) => key.replace(/^(["'])(.*)\1$/, "$2"));
  return root === "mcp_servers" && name !== undefined ? { name, part: part.join(".") } : undefined;
}

/** Render one `[mcp_servers.<name>]` table (no leading/trailing blank lines). */
export function serializeMcpServerTable(name: string, entry: GrokMcpEntry): string {
  const lines = [tableHeader(name), `command = ${tomlString(entry.command)}`];
  lines.push(`args = [${entry.args.map(tomlString).join(", ")}]`);
  if (entry.env && Object.keys(entry.env).length > 0) {
    const inner = Object.entries(entry.env)
      .map(([k, v]) => `${k} = ${tomlString(v)}`)
      .join(", ");
    lines.push(`env = { ${inner} }`);
  }
  return lines.join("\n") + "\n";
}

/**
 * Every string and comment of a text: the strings over several lines first,
 * for their quotes begin like an empty one. Up to two quotes of the text may
 * stand right before the three that end it.
 */
const STRING_OR_COMMENT_RE =
  /"""(?:[^"\\]|\\[\s\S]|"(?!""))*"{3,5}|'''(?:[^']|'(?!''))*'{3,5}|"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|#[^\n]*/g;

/** A line, and whether it begins inside a string, where nothing in it is a header, a key or a comment. */
interface TomlLine {
  readonly line: string;
  readonly inString: boolean;
}

function linesOf(toml: string): ReadonlyArray<TomlLine> {
  const inside = new Set<number>();
  let at = 0;
  let last = 0;
  for (const { 0: found, index } of toml.matchAll(STRING_OR_COMMENT_RE)) {
    const breaks = found.split("\n").length - 1;
    if (breaks === 0) continue;
    at += toml.slice(last, index).split("\n").length - 1;
    last = index;
    for (let next = 1; next <= breaks; next += 1) inside.add(at + next);
  }
  return toml.split("\n").map((line, i) => ({ line, inString: inside.has(i) }));
}

/** A line of a comment, or an empty one. */
const COMMENT_RE = /^\s*(?:#.*)?$/;

/**
 * A line of the text and whose it is: of our entry; of the host, which are
 * its keys in our table ({@link TABLE_HOST_KEYS}) and its own tables below
 * ours, each with the comments right above it; or of the rest of the file.
 */
interface OwnedLine extends ServerTable {
  readonly line: string;
  readonly of: "entry" | "host" | "rest";
}

/**
 * Every line of the text with its owner. A table runs from its header to the
 * line before the next one or to the end. Comments behind its last line
 * speak of what follows: they are of the rest, unless that is of the host.
 */
function ownedLines(toml: string, names: ReadonlyArray<string>): ReadonlyArray<OwnedLine> {
  const out: OwnedLine[] = [];
  let table: ServerTable | undefined;
  let comments: string[] = [];
  const give = (lines: ReadonlyArray<string>, of: OwnedLine["of"]): void => {
    for (const line of lines) out.push({ line, of, name: "", part: "", ...table });
    comments = [];
  };
  const giveComments = (): void => {
    const empty = comments.every((line) => line.trim() === "");
    give(comments, empty ? ownerOf(table) : "rest");
  };
  for (const { line, inString } of linesOf(toml)) {
    if (inString) {
      give([line], ownerOf(table));
      continue;
    }
    if (COMMENT_RE.test(line.trimEnd())) {
      comments.push(line);
      continue;
    }
    if (HEADER_RE.test(line)) {
      const opened = serverTable(line);
      const next = opened && names.includes(opened.name) ? opened : undefined;
      if (ownerOf(next) !== "host") giveComments();
      else {
        // The block right above the header is of that table, an earlier one is not.
        const above = comments.slice(comments.findLastIndex((text) => text.trim() === "") + 1);
        const earlier = comments.slice(0, comments.length - above.length);
        if (earlier.some((text) => text.trim() !== "")) {
          give(earlier, "rest");
          comments = above;
        }
      }
      table = next;
    }
    const key = table?.part === "" && HOST_LINE_RE.test(line);
    give([...comments, line], key ? "host" : ownerOf(table));
  }
  giveComments();
  return out;
}

const ownerOf = (table: ServerTable | undefined): OwnedLine["of"] =>
  table === undefined ? "rest" : table.part === "" || table.part === ENV_PART ? "entry" : "host";

const textOf = (lines: ReadonlyArray<OwnedLine>): string =>
  lines
    .map(({ line }) => line)
    .join("\n")
    .trimEnd();

/** Whether the text has the table of the server itself; one in a comment is none. */
export function declaresServer(toml: string, name: string): boolean {
  return linesOf(toml).some(({ line, inString }) => {
    const table = inString ? undefined : serverTable(line);
    return table?.name === name && table.part === "";
  });
}

/**
 * The text without the named servers, the lines of the host included. Other
 * sections stay as they are, and so do the comments between the last line of
 * a removed table and what follows it.
 */
export function removeMcpServers(toml: string, names: ReadonlyArray<string>): string {
  return ownedLines(toml, names)
    .filter(({ of }) => of === "rest")
    .map(({ line }) => line)
    .join("\n");
}

/**
 * The named tables as they stand in the text, each with the table of its
 * variables if it has one, in the order of `names`, without the lines of
 * the host and the comments after their last line; empty when none stands
 * there.
 */
export function mcpServerTables(toml: string, names: ReadonlyArray<string>): string {
  const own = ownedLines(toml.replaceAll("\r\n", "\n"), names).filter(({ of }) => of === "entry");
  return names
    .flatMap((name) => ["", ENV_PART].map((part) => ({ name, part })))
    .map((table) => textOf(own.filter((l) => l.name === table.name && l.part === table.part)))
    .filter((text) => text !== "")
    .join("\n\n");
}

/** Whether the tables {@link mcpServerTables} found carry a comment. */
export function haveComment(tables: string): boolean {
  return tables.replace(/"(?:[^"\\\n]|\\.)*"|'[^'\n]*'/g, "").includes("#");
}

/**
 * `next` with the lines of the host that the named servers have in `before`
 * and not in `next`: its keys below the header of the table, its own tables
 * at the end.
 */
export function withHostLines(next: string, before: string, names: ReadonlyArray<string>): string {
  const own = ownedLines(next, names).filter(({ of }) => of === "host");
  const lost = ownedLines(before.replaceAll("\r\n", "\n"), names).filter(
    ({ of, name, part }) =>
      of === "host" && !own.some((there) => there.name === name && there.part === part),
  );
  if (lost.length === 0) return next;
  const text = linesOf(next)
    .flatMap(({ line, inString }) => {
      const table = inString ? undefined : serverTable(line);
      const keys = lost.filter(({ name, part }) => part === "" && name === table?.name);
      return table?.part === "" ? [line, ...keys.map((key) => key.line)] : [line];
    })
    .join("\n");
  const tables = textOf(lost.filter(({ part }) => part !== "")).trimStart();
  return tables === "" ? text : `${text.trimEnd()}\n\n${tables}\n`;
}

const OUR_NAMES: ReadonlyArray<string> = [O2B_KEY_FULL, O2B_KEY_WRITER];

/** Our names `entries` has none for: a program that only reads has no writer. */
const namesWithout = (entries: Readonly<Record<string, GrokMcpEntry>>): ReadonlyArray<string> =>
  OUR_NAMES.filter((name) => !Object.hasOwn(entries, name));

/**
 * Ensure the config text declares exactly the given servers: a text whose
 * tables are these already is returned as it is, wherever they stand in it;
 * otherwise existing copies are dropped and fresh ones appended, with the
 * keys of the host that stood in them. The tables of the host stay in place.
 * A server of ours that is not given goes with everything of the host in it.
 */
export function upsertMcpServers(
  given: string,
  entries: Readonly<Record<string, GrokMcpEntry>>,
): string {
  const left = removeMcpServers(given, namesWithout(entries));
  const toml = left === given ? given : `${left.trimEnd()}\n`;
  const tables = Object.entries(entries)
    .map(([name, entry]) => serializeMcpServerTable(name, entry).trimEnd())
    .join("\n\n");
  const names = Object.keys(entries);
  if (mcpServerTables(toml, names) === tables) return toml;
  const base = ownedLines(toml, names)
    .filter(({ of, part }) => of === "rest" || (of === "host" && part !== ""))
    .map(({ line }) => line)
    .join("\n")
    .trimEnd();
  return withHostLines(`${base.length > 0 ? `${base}\n\n` : ""}${tables}\n`, toml, names);
}

/**
 * True when every expected server table is present verbatim and no other of
 * ours is. Drift (an edited command, a removed table, a reformat, a writer
 * that came back) yields false so `verify` reports it.
 */
export function hasMcpServers(
  toml: string,
  entries: Readonly<Record<string, GrokMcpEntry>>,
): boolean {
  return (
    !namesWithout(entries).some((name) => declaresServer(toml, name)) &&
    Object.entries(entries).every(
      ([name, entry]) =>
        mcpServerTables(toml, [name]) === serializeMcpServerTable(name, entry).trimEnd(),
    )
  );
}

/** One table exactly as {@link serializeMcpServerTable} lays it out. */
const OWN_TABLE_RE =
  /^\[mcp_servers\.([\w-]+)\]\ncommand = (".*")\nargs = (\[.*\])(?:\nenv = \{ (.+) \})?$/;

/** The variables of a table, each of ours, as {@link serializeMcpServerTable} writes them. */
const OWN_ENV_RE = new RegExp(
  `^(?:(?:${OWN_VARIABLES.join("|")}) = "(?:[^"\\\\]|\\\\.)*"(?:, |$))+$`,
);

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Whether the tables {@link mcpServerTables} found are the ones of a seat
 * ({@link ownEntries}) as a version of ours lays them out: our command, our
 * flags and our variables, whatever their values are.
 */
export function ownServerTables(text: string): boolean {
  const tables = text.split("\n\n").map((table) => OWN_TABLE_RE.exec(table));
  if (!tables.every((table) => table !== null)) return false;
  if (tables.some(([, , , , env]) => env !== undefined && !OWN_ENV_RE.test(env))) return false;
  return ownEntries(
    Object.fromEntries(
      tables.map(([, name, command, args]) => [
        name!,
        { command: parsedJson(command!), args: parsedJson(args!) },
      ]),
    ),
  );
}

/**
 * The named tables as TOML reads them, whoever laid them out; empty when
 * the text is none. A host writes a Windows path between single quotes,
 * for one.
 */
export function parsedServerTables(
  text: string,
  names: ReadonlyArray<string>,
): Readonly<Record<string, Readonly<Record<string, unknown>>>> {
  let servers: Record<string, Record<string, unknown>>;
  try {
    servers = (Bun.TOML.parse(text) as { mcp_servers?: typeof servers }).mcp_servers ?? {};
  } catch {
    return {};
  }
  return Object.fromEntries(
    names.filter((name) => Object.hasOwn(servers, name)).map((name) => [name, servers[name]!]),
  );
}

/** The brain the commands of the tables {@link mcpServerTables} found name, if they name one. */
export function serverTablesVault(text: string): string | undefined {
  return vaultNamedBy(Object.values(parsedServerTables(text, [O2B_KEY_FULL, O2B_KEY_WRITER])));
}
