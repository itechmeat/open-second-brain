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

import { basename } from "node:path";

import { HOST_TARGET_FLAG, TOOL_PROFILE_FLAG } from "./payload-host.ts";

/** Names the brain a registered server works with. */
const VAULT_FLAG = "--vault";

export interface GrokMcpEntry {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env?: Readonly<Record<string, string>>;
}

/** TOML basic-string: wrap in double quotes, escaping backslash then quote. */
function tomlString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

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
 * variables if it has one, in the order of `names` and without the
 * comments after their last line; empty when none stands there.
 */
export function mcpServerTables(toml: string, names: ReadonlyArray<string>): string {
  const headers = names.flatMap((name) => [tableHeader(name), envHeader(name)]);
  const lines = new Map(headers.map((header) => [header, [] as string[]]));
  let own: string[] | undefined;
  for (const line of toml.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) own = lines.get(line.trim());
    own?.push(line);
  }
  return [...lines.values()]
    .map((table) => table.slice(0, table.findLastIndex((line) => !COMMENT_RE.test(line)) + 1))
    .filter((table) => table.length > 0)
    .map((table) => table.join("\n"))
    .join("\n\n");
}

/**
 * Ensure the config text declares exactly the given servers: drop any existing
 * copies of our tables, then append fresh ones. Idempotent - re-running with
 * the same entries returns byte-identical text.
 */
export function upsertMcpServers(
  toml: string,
  entries: Readonly<Record<string, GrokMcpEntry>>,
): string {
  const base = removeMcpServers(toml, Object.keys(entries)).replace(/\s*$/, "");
  const tables = Object.entries(entries)
    .map(([name, entry]) => serializeMcpServerTable(name, entry).trimEnd())
    .join("\n\n");
  return (base.length > 0 ? `${base}\n\n` : "") + tables + "\n";
}

/**
 * True when every expected server table is present verbatim. Drift (an edited
 * command, a removed table, a reformat) yields false so `verify` reports it.
 */
export function hasMcpServers(
  toml: string,
  entries: Readonly<Record<string, GrokMcpEntry>>,
): boolean {
  return Object.entries(entries).every(([name, entry]) =>
    toml.includes(serializeMcpServerTable(name, entry).trimEnd()),
  );
}

/** One table exactly as {@link serializeMcpServerTable} lays it out. */
const OWN_TABLE_RE =
  /^\[mcp_servers\.([\w-]+)\]\ncommand = (".*")\nargs = (\[.*\])(?:\nenv = \{ (.+) \})?$/;

/** The variables a version of ours writes into a table, and no other. */
const OWN_ENV_RE =
  /^(?:(?:VAULT_AGENT_NAME|VAULT_TIMEZONE|OPEN_SECOND_BRAIN_CONFIG|NoDefaultCurrentDirectoryInExePath) = "(?:[^"\\]|\\.)*"(?:, |$))+$/;

const ENTRY_FILE_RE = /^[^-].*[\\/](?:src[\\/]cli[\\/]main\.ts|bin[\\/]o2b\.js)$/;

/** The flags of `o2b mcp` a registration holds: one alone, the others with a value. */
const WRITER_FLAG = "--writer-only";
const VALUE_FLAGS: ReadonlySet<string> = new Set([VAULT_FLAG, TOOL_PROFILE_FLAG, HOST_TARGET_FLAG]);

/** Whether a version that wrote no start flags wrote this command. */
function ownCommand(command: string, args: ReadonlyArray<string>): boolean {
  const bun = /^bun[\w-]*(?:\.exe)?$/.test(basename(command.replaceAll("\\", "/")));
  let own = args;
  if (bun && args[0] === "run" && ENTRY_FILE_RE.test(args[1] ?? "")) own = args.slice(2);
  else if (command === "cmd" && args.slice(0, 3).join(" ") === "/d /c o2b") own = args.slice(3);
  else if (command !== "o2b") return false;
  if (own[0] !== "mcp") return false;
  for (let at = 1; at < own.length; at += 1) {
    if (own[at] === WRITER_FLAG) continue;
    if (!VALUE_FLAGS.has(own[at]!) || own[at + 1] === undefined) return false;
    at += 1;
  }
  return true;
}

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
 * The brain the commands of the tables name, if they name one. Read as
 * TOML: a host lays out what it writes itself in its own way, a Windows
 * path between single quotes for one.
 */
export function serverTablesVault(text: string): string | undefined {
  let servers: Record<string, { args?: unknown }>;
  try {
    const parsed = Bun.TOML.parse(text) as { mcp_servers?: typeof servers };
    servers = parsed.mcp_servers ?? {};
  } catch {
    return undefined;
  }
  for (const { args } of Object.values(servers)) {
    if (!Array.isArray(args) || !args.includes(VAULT_FLAG)) continue;
    const vault: unknown = args[args.indexOf(VAULT_FLAG) + 1];
    if (typeof vault === "string") return vault;
  }
  return undefined;
}
