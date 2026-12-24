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

import { runScriptIndex } from "./payload.ts";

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
 * starting with `[`) or end of file. Other sections are preserved verbatim,
 * and so are comments between the last line of a removed section and the
 * next header: they speak of what follows.
 */
export function removeMcpServers(toml: string, names: ReadonlyArray<string>): string {
  const targets = new Set(names.map(tableHeader));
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
 * The named tables as they stand in the text, in the order of `names` and
 * without the comments after their last line; empty when none stands there.
 */
export function mcpServerTables(toml: string, names: ReadonlyArray<string>): string {
  const lines = new Map(names.map((name) => [tableHeader(name), [] as string[]]));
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

const ENTRY_FILE_RE = /[\\/](?:src[\\/]cli[\\/](?:main|deps-bootstrap)\.ts|bin[\\/]o2b\.js)$/;

/** The arguments of ours in a server command, or null when it is none a version of ours wrote. */
function ownArguments(command: string, args: ReadonlyArray<string>): ReadonlyArray<string> | null {
  const program = basename(command.replaceAll("\\", "/"));
  let own = args;
  if (program === "cmd" && args[2] === "o2b") own = args.slice(3);
  else if (/^bun\b/.test(program) && args[0] === "run") {
    const at = runScriptIndex(args);
    if (!ENTRY_FILE_RE.test(args[at] ?? "")) return null;
    own = args.slice(at + 1);
  } else if (program !== "o2b") return null;
  return own[0] === "mcp" ? own : null;
}

/** `WrittenPart.plain` (`manifest.ts`) of `[mcp_servers.*]` tables as `serializeMcpServerTable` writes them. */
export function plainServerTables(text: string): string | null {
  const out: string[] = [];
  let command: string | null = null;
  for (const line of text.split("\n")) {
    const value = /^(command|args) = (.+)$/.exec(line);
    if (value === null) {
      if (line !== "" && !/^(?:\[mcp_servers\.[\w-]+\]|env = \{ .+ \})$/.test(line)) return null;
      out.push(line);
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(value[2]!);
    } catch {
      return null;
    }
    if (value[1] === "command" && typeof parsed === "string") command = parsed;
    else if (command !== null && Array.isArray(parsed)) {
      const own = ownArguments(command, parsed.map(String));
      if (own === null) return null;
      out.push(JSON.stringify(own));
      command = null;
    } else return null;
  }
  return out.join("\n");
}
