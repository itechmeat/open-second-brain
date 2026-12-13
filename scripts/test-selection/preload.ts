/**
 * The preloads a test run loads before its files, and the rows they apply
 * to: the common preloads of `bunfig.toml` for every test, and the shared
 * MCP preload only for the shared row of `scripts/test-mcp-modes.ts`.
 */

import { InputError } from "./inputs.ts";

/** The shared row's preload, as `scripts/test-mcp-modes.ts` names it. */
export const SHARED_PRELOAD = "tests/helpers/shared-mode-preload.ts";
/** The population the shared preload applies to. */
export const SHARED_AREA = "tests/mcp/";

/**
 * The `[test] preload` entries of a `bunfig.toml`, as repository paths.
 * `null` text means the file is absent: no entries. Anything this reader
 * cannot parse exactly is an invalid configuration.
 */
export function readPreloads(text: string | null): string[] {
  if (text === null) return [];
  let section = "";
  const entries: string[] = [];
  let seen = false;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!.replace(/\s+#.*$/, "").trim();
    if (line === "" || line.startsWith("#")) continue;
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header !== null) {
      section = header[1]!.trim();
      continue;
    }
    const key = /^([A-Za-z0-9_.-]+)\s*=\s*(.*)$/.exec(line);
    if (key === null)
      throw new InputError("invalid-preload", `bunfig.toml line ${i + 1} is not a key`);
    const name = section === "" ? key[1]! : `${section}.${key[1]!}`;
    if (name !== "test.preload" && name !== "preload") continue;
    if (seen) throw new InputError("invalid-preload", "bunfig.toml names preload twice");
    seen = true;
    let value = key[2]!;
    while (value.startsWith("[") && !value.includes("]") && i + 1 < lines.length) {
      i += 1;
      value += lines[i]!.replace(/\s+#.*$/, "").trim();
    }
    entries.push(...parseStrings(value));
  }
  return entries.map(toRepoPath);
}

function parseStrings(value: string): string[] {
  const single = /^"([^"\\]*)"$/.exec(value);
  if (single !== null) return [single[1]!];
  const list = /^\[(.*)\]$/.exec(value);
  if (list === null) throw new InputError("invalid-preload", `unsupported preload value ${value}`);
  const items = list[1]!
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
  return items.map((item) => {
    const match = /^"([^"\\]*)"$/.exec(item);
    if (match === null)
      throw new InputError("invalid-preload", `unsupported preload entry ${item}`);
    return match[1]!;
  });
}

function toRepoPath(entry: string): string {
  if (entry.startsWith("/") || /^[A-Za-z]:/.test(entry) || entry.includes("\\")) {
    throw new InputError("invalid-preload", `preload ${entry} is not a repository path`);
  }
  const parts = entry.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.some((part) => part === "..") || parts.length === 0)
    throw new InputError("invalid-preload", `preload ${entry} leaves the repository`);
  return parts.join("/");
}
