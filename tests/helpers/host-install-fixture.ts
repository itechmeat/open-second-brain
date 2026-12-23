/**
 * The install adapters on scratch homes: one vault, one home and one
 * configuration file for each run, built as the install command builds
 * them, and the bytes under a folder before and after.
 */
import { mkdirSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { Writable } from "node:stream";

import { registerAllAdapters } from "../../src/core/install/adapters/all.ts";
import { buildInstallEnv } from "../../src/core/install/env.ts";
import { loadInstallBlockSafe } from "./install-settings.ts";
import { buildPayload } from "../../src/core/install/payload.ts";
import type {
  ApplyOpts,
  ApplyResult,
  InstallAdapter,
  InstallEnv,
  McpPayload,
} from "../../src/core/install/types.ts";

/**
 * The adapters whose apply may start the host's own command line tool when
 * it is on the path. No test here runs them; their own tests hand them a
 * stand-in for that tool.
 */
const CLI_BACKED: ReadonlySet<string> = new Set(["codex", "copilot-cli"]);

/** Every adapter that writes its files itself. */
export const FILE_ADAPTERS: ReadonlyArray<InstallAdapter> = registerAllAdapters()
  .list()
  .filter((adapter) => !CLI_BACKED.has(adapter.target));

/** The two servers of another tool, as a user keeps them, and an unrelated key. */
function userJson(block: string): string {
  return `${JSON.stringify({ theme: "dark", [block]: { other: { command: "other-server" } } }, null, 2)}\n`;
}

/** A configuration the user wrote, by adapter: its path in the home, its text, and text that does not parse. */
export const USER_CONFIG: Readonly<Record<string, { path: string; text: string }>> = {
  aider: { path: ".aider.conf.yml", text: "# mine\nmodel: one\n" },
  cursor: { path: ".cursor/mcp.json", text: userJson("mcpServers") },
  "gemini-cli": { path: ".gemini/settings.json", text: userJson("mcpServers") },
  grok: {
    path: ".grok/config.toml",
    text: '# mine\n[mcp_servers.other]\ncommand = "other-server"\n',
  },
  kiro: { path: ".kiro/settings.json", text: userJson("mcpServers") },
  opencode: { path: ".config/opencode/opencode.json", text: userJson("mcp") },
};

export interface HostRun {
  readonly vault: string;
  readonly home: string;
  readonly env: InstallEnv;
  readonly payload: McpPayload;
}

/**
 * A vault, a home and the environment of an install over them, all inside
 * `root`. `inherited` stands for the variables the command was started with.
 */
export function hostRun(
  root: string,
  config: ReadonlyArray<string> = [],
  inherited: Readonly<Record<string, string>> = {},
): HostRun {
  const vault = join(root, "vault");
  const home = join(root, "home");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(home, { recursive: true });
  const configPath = join(root, "config.yaml");
  const facts = [`vault: "${vault}"`, 'agent_name: "claude-vps"', 'timezone: "UTC"', ...config];
  writeFileSync(configPath, `${facts.join("\n")}\n`);
  const env = buildInstallEnv({
    loadInstallBlockSafe,
    vault,
    configPath,
    home,
    cwd: home,
    env: inherited,
    now: new Date("2026-05-20T12:00:00.000Z"),
  });
  const payload = buildPayload({
    vault,
    agent_name: "claude-vps",
    timezone: "UTC",
    ...(env.origin === undefined ? {} : { origin: env.origin }),
  });
  return { vault, home, env, payload };
}

export function quietOpts(): ApplyOpts {
  const sink = new Writable({
    write(_chunk, _enc, cb) {
      cb();
    },
  });
  return { dryRun: false, force: false, stdout: sink, stderr: sink };
}

/** Plan and apply `adapter`, at `now` when given. */
export function install(adapter: InstallAdapter, run: HostRun, now?: Date): ApplyResult {
  const env = now === undefined ? run.env : { ...run.env, now };
  return adapter.apply(adapter.plan(run.payload, env), run.payload, env, quietOpts());
}

/** Write a file of the user into the home of `run`. */
export function seedHome(run: HostRun, path: string, text: string): string {
  const file = join(run.home, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

/** Everything under `root`, by path relative to it: a file's bytes, a link's target, a folder's mark. */
export function treeOf(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    const key = relative(root, path).split("\\").join("/");
    if (entry.isSymbolicLink()) out[key] = `link: ${readlinkSync(path)}`;
    else if (entry.isDirectory()) out[`${key}/`] = "folder";
    else if (entry.isFile()) out[key] = readFileSync(path, "utf8");
  }
  return out;
}
