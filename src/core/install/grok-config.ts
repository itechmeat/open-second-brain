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
 * library this edits by line-section: it only ever writes/removes the exact
 * `[mcp_servers.open-second-brain]` / `[mcp_servers.open-second-brain-writer]`
 * tables and leaves every other section (`[cli]`, `[marketplace]`,
 * `[[marketplace.sources]]`, foreign `[mcp_servers.*]`, ...) byte-for-byte
 * intact. It handles only the value shapes we emit: a string `command`, a
 * string-array `args`, and an optional inline-table `env`.
 */

import { OWN_VARIABLES, ownCommand, vaultNamedBy } from "./payload-host.ts";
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
 * switch of a server. No comparison looks at their lines.
 * https://learn.chatgpt.com/docs/config-file/config-reference
 */
export const TABLE_HOST_KEYS: ReadonlyArray<string> = ["enabled"];
const HOST_LINE_RE = new RegExp(`^\\s*(?:${TABLE_HOST_KEYS.join("|")})\\s*=`);

function tableHeader(name: string): string {
  return `[mcp_servers.${name}]`;
}

/** The variables of a server as a table of its own, another form of its `env` line. */
function envHeader(name: string): string {
  return `[mcp_servers.${name}.env]`;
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

/** A line of a comment, or an empty one. */
const COMMENT_RE = /^\s*(?:#.*)?$/;

/**
 * Remove the named `[mcp_servers.<name>]` sections: a section runs from its
 * header line to the line before the next table/array-of-table header (a line
 * starting with `[`) or end of file, and the table of its variables goes
 * with it. Other sections are preserved verbatim, and so are comments
 * between the last line of a removed section and the next header: they
 * speak of what follows.
 */
export function removeMcpServers(toml: string, names: ReadonlyArray<string>): string {
  const targets = new Set(names.flatMap((name) => [tableHeader(name), envHeader(name)]));
  const out: string[] = [];
  let skipping = false;
  let after: string[] = [];
  const keepComments = () => {
    if (after.some((line) => line.trim() !== "")) out.push(...after);
    after = [];
  };
  for (const line of toml.split("\n")) {
    if (/^\s*\[/.test(line)) {
      keepComments();
      skipping = targets.has(line.trim());
      if (skipping) continue;
    }
    if (!skipping) out.push(line);
    else if (COMMENT_RE.test(line)) after.push(line);
    else after = [];
  }
  keepComments();
  return out.join("\n");
}

/**
 * The named tables as they stand in the text, each with the table of its
 * variables if it has one, in the order of `names`, without the lines of
 * the host ({@link TABLE_HOST_KEYS}) and the comments after their last
 * line; empty when none stands there.
 */
export function mcpServerTables(toml: string, names: ReadonlyArray<string>): string {
  const headers = names.flatMap((name) => [tableHeader(name), envHeader(name)]);
  const lines = new Map(headers.map((header) => [header, [] as string[]]));
  const main = new Set(names.map(tableHeader));
  let own: string[] | undefined;
  let hosted = false;
  for (const line of toml.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) {
      own = lines.get(line.trim());
      hosted = main.has(line.trim());
    }
    if (!hosted || !HOST_LINE_RE.test(line)) own?.push(line);
  }
  return [...lines.values()]
    .map((table) => table.slice(0, table.findLastIndex((line) => !COMMENT_RE.test(line)) + 1))
    .filter((table) => table.length > 0)
    .map((table) => table.join("\n"))
    .join("\n\n");
}

/** The lines of the host ({@link TABLE_HOST_KEYS}) in each named table, by its header. */
function hostLines(toml: string, names: ReadonlyArray<string>): Map<string, string[]> {
  const found = new Map(names.map((name) => [tableHeader(name), [] as string[]]));
  let own: string[] | undefined;
  for (const line of toml.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) own = found.get(line.trim());
    else if (HOST_LINE_RE.test(line)) own?.push(line);
  }
  return found;
}

/**
 * `next` with the lines of the host that the named tables have in `before`,
 * each below the header of its table; a table that has such lines keeps its own.
 */
export function withHostLines(next: string, before: string, names: ReadonlyArray<string>): string {
  const own = hostLines(next, names);
  const kept = [...hostLines(before, names)].filter(
    ([header, lines]) => lines.length > 0 && own.get(header)!.length === 0,
  );
  if (kept.length === 0) return next;
  const lines = new Map(kept);
  return next
    .split("\n")
    .flatMap((line) => [line, ...(lines.get(line.trim()) ?? [])])
    .join("\n");
}

/**
 * Ensure the config text declares exactly the given servers: a text whose
 * tables are these already is returned as it is, wherever they stand in it;
 * otherwise existing copies are dropped and fresh ones appended, with the
 * lines of the host that stood in them.
 */
export function upsertMcpServers(
  toml: string,
  entries: Readonly<Record<string, GrokMcpEntry>>,
): string {
  const tables = Object.entries(entries)
    .map(([name, entry]) => serializeMcpServerTable(name, entry).trimEnd())
    .join("\n\n");
  const names = Object.keys(entries);
  if (mcpServerTables(toml, names) === tables) return toml;
  const base = removeMcpServers(toml, names).replace(/\s*$/, "");
  return `${base.length > 0 ? `${base}\n\n` : ""}${withHostLines(tables, toml, names)}\n`;
}

/**
 * True when every expected server table is present verbatim. Drift (an edited
 * command, a removed table, a reformat) yields false so `verify` reports it.
 */
export function hasMcpServers(
  toml: string,
  entries: Readonly<Record<string, GrokMcpEntry>>,
): boolean {
  return Object.entries(entries).every(
    ([name, entry]) =>
      mcpServerTables(toml, [name]) === serializeMcpServerTable(name, entry).trimEnd(),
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
 * Whether the tables {@link mcpServerTables} found are ones a version that
 * kept no hash wrote, for each of `names`: our command, our flags and our
 * variables, whatever their values are.
 */
export function ownServerTables(text: string, names: ReadonlyArray<string>): boolean {
  const tables = text.split("\n\n").map((table) => OWN_TABLE_RE.exec(table));
  return (
    tables.length === names.length &&
    tables.every((table, i) => {
      if (table === null || table[1] !== names[i]) return false;
      const [command, args] = [parsedJson(table[2]!), parsedJson(table[3]!)];
      if (typeof command !== "string" || !Array.isArray(args)) return false;
      if (table[4] !== undefined && !OWN_ENV_RE.test(table[4])) return false;
      return ownCommand(command, args.map(String));
    })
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
