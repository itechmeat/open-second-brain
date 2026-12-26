/**
 * The hosts whose settings file Open Second Brain edits itself, a vault and
 * a home of their own for each case, and the steps a user, a host and an
 * update take there. The hosts with a command line of their own get an
 * absent one, so no program of this machine is started.
 */
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Writable } from "node:stream";

import {
  openInstall,
  type ApplyOpts,
  type InstallEnv,
  type UpdateTargetResult,
} from "../../../../src/core/install/index.ts";
import type { InstallTargetId } from "../../../../src/core/paths/index.ts";
import { loadInstallBlockSafe } from "../../../helpers/install-settings.ts";

const { buildPayload, defaultRegistry, driftedRegistrations, registerAllAdapters, runUpdate } =
  await openInstall().groups("adapters", "update");
registerAllAdapters();

export const FULL = "open-second-brain";
export const WRITER = "open-second-brain-writer";

export type Entry = Record<string, unknown>;
export type Servers = Record<string, Entry>;

export interface JsonHost {
  readonly name: string;
  readonly target: InstallTargetId;
  /** The path of the file in the home folder, by its parts. */
  readonly file: ReadonlyArray<string>;
  /** Where the servers stand in it. */
  readonly servers: ReadonlyArray<string>;
  /** A key the host itself keeps in an entry, with a value the user chose there. */
  readonly hostKey: readonly [name: string, value: unknown];
}

export const JSON_HOSTS: ReadonlyArray<JsonHost> = [
  {
    name: "Cursor",
    target: "cursor",
    file: [".cursor", "mcp.json"],
    servers: ["mcpServers"],
    hostKey: ["envFile", "/home/u/servers.env"],
  },
  {
    name: "Kiro",
    target: "kiro",
    file: [".kiro", "settings.json"],
    servers: ["mcpServers"],
    hostKey: ["disabled", true],
  },
  {
    name: "Gemini CLI",
    target: "gemini-cli",
    file: [".gemini", "settings.json"],
    servers: ["mcpServers"],
    hostKey: ["excludeTools", ["brain_dream"]],
  },
  {
    name: "Copilot CLI",
    target: "copilot-cli",
    file: [".config", "github-copilot", "mcp.json"],
    servers: ["mcpServers"],
    hostKey: ["tools", ["brain_search"]],
  },
  {
    name: "OpenCode",
    target: "opencode",
    file: [".config", "opencode", "opencode.json"],
    servers: ["mcp"],
    hostKey: ["enabled", false],
  },
  {
    name: "OpenCode with a map of servers",
    target: "opencode",
    file: [".config", "opencode", "opencode.json"],
    servers: ["mcp", "servers"],
    hostKey: ["disabled", true],
  },
  {
    name: "OpenCode with comments",
    target: "opencode",
    file: [".config", "opencode", "opencode.jsonc"],
    servers: ["mcp"],
    hostKey: ["enabled", false],
  },
];

/**
 * Take the programs of this machine, Codex and Copilot CLI among them, from
 * the search path: only this folder is on it.
 */
export function withoutHostCommands(): void {
  process.env["PATH"] = import.meta.dir;
}

const PATH = process.env["PATH"];
export function withHostCommands(): void {
  process.env["PATH"] = PATH;
}

/** The object in a file, the comments of which stand on lines of their own. */
export const parsed = (text: string): Entry =>
  JSON.parse(text.replace(/^\s*\/\/.*$/gm, "")) as Entry;

export interface Place {
  readonly home: string;
  readonly vault: string;
}

export function placeIn(root: string, vault = "vault"): Place {
  const place = { home: join(root, "home"), vault: join(root, vault) };
  mkdirSync(place.home, { recursive: true });
  mkdirSync(join(place.vault, "Brain"), { recursive: true });
  return place;
}

/** The settings of the user when the host was registered, and since: every entry changes with them. */
export const THEN = "UTC";
export const SINCE = "Europe/Paris";

export function envOf(place: Place, timezone: string, over: Partial<InstallEnv> = {}): InstallEnv {
  return {
    ...place,
    cwd: place.home,
    env: { VAULT_AGENT_NAME: "claude-dev-agent", VAULT_TIMEZONE: timezone },
    now: new Date(),
    loadInstallBlockSafe,
    ...over,
  };
}

export const read = (file: string): string => readFileSync(file, "utf8");

export function put(file: string, text: string): string {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return text;
}

const silent = () => new Writable({ write: (_chunk, _encoding, done) => done() });

/** What `o2b install --target <target> --apply` does. */
export function install(target: InstallTargetId, env: InstallEnv, over: Partial<ApplyOpts> = {}) {
  const adapter = defaultRegistry.get(target)!;
  const payload = buildPayload({
    vault: env.vault,
    agent_name: env.env["VAULT_AGENT_NAME"]!,
    timezone: env.env["VAULT_TIMEZONE"]!,
  });
  const opts = { dryRun: false, force: false, stdout: silent(), stderr: silent(), ...over };
  return adapter.apply(adapter.plan(payload, env), payload, env, opts);
}

export function uninstall(target: InstallTargetId, env: InstallEnv) {
  const opts = { dryRun: false, force: false, stdout: silent(), stderr: silent() };
  return defaultRegistry.get(target)!.uninstall(env, opts);
}

export const verify = (target: InstallTargetId, env: InstallEnv) =>
  defaultRegistry.get(target)!.verify(env);

export const drifted = (env: InstallEnv) => driftedRegistrations(defaultRegistry, env);

/** What `o2b update --target <target>` does. */
export function update(
  target: InstallTargetId,
  env: InstallEnv,
  force = false,
): UpdateTargetResult & { readonly copies?: ReadonlyArray<string> } {
  return runUpdate(defaultRegistry, env, { dryRun: false, force, target }).targets[0]!;
}

/** How long after the install a host or a user saves a file here. */
const LATER_MS = 3_600_000;

/** Write the file as a host or a user does, long after the install. */
export function saveLater(file: string, text: string): string {
  put(file, text);
  const saved = new Date(Date.now() + LATER_MS);
  utimesSync(file, saved, saved);
  return text;
}

/** The servers of a JSON file with the object they stand in, changed by `change` and saved later. */
export function editServers(
  file: string,
  path: ReadonlyArray<string>,
  change: (servers: Servers, root: Entry) => void,
): string {
  const text = read(file);
  const root = parsed(text);
  change(at(root, path), root);
  return saveLater(
    file,
    `${text.startsWith("//") ? COMMENT : ""}${JSON.stringify(root, null, 2)}\n`,
  );
}

const COMMENT = "// my servers\n";

/** A file of `host` that holds what the user has there and none of our entries. */
export function usersFile(host: JsonHost, rest: Entry = { theme: "dark" }): string {
  const other = { other: { command: host.target === "opencode" ? ["x"] : "x" } };
  const block = host.servers.toReversed().reduce<Entry>((inner, key) => ({ [key]: inner }), other);
  const comment = host.file.at(-1)!.endsWith(".jsonc") ? COMMENT : "";
  return `${comment}${JSON.stringify({ ...rest, ...block }, null, 2)}\n`;
}

function at(root: Entry, path: ReadonlyArray<string>): Servers {
  let current: Entry = root;
  for (const key of path) current = current[key] as Entry;
  return current as Servers;
}

export const serversIn = (file: string, path: ReadonlyArray<string>): Servers =>
  at(parsed(read(file)), path);

/** The variables of an entry, whatever the host calls them. */
export const variables = (entry: Entry): Record<string, string> =>
  (entry["env"] ?? entry["environment"]) as Record<string, string>;

/** Replace the program an entry starts. */
export function setProgram(entry: Entry, program: string): void {
  const { command } = entry;
  entry["command"] = Array.isArray(command) ? [program, ...command.slice(1)] : program;
}

export const manifestOf = (vault: string): string =>
  join(vault, ".open-second-brain", "install.lock.json");

/** What the record of `target` keeps, as a release before the hashes left it, or none at all. */
export function forget(vault: string, target: string, what: "hash" | "record"): void {
  const file = manifestOf(vault);
  const manifest = JSON.parse(read(file)) as { installs: Record<string, Entry> };
  if (what === "record") delete manifest.installs[target];
  else {
    delete manifest.installs[target]!["written"];
    delete manifest.installs[target]!["payload_hash"];
  }
  writeFileSync(file, JSON.stringify(manifest));
}
