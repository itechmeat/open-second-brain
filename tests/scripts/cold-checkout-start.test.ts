/**
 * Every start of ours works from a checkout without `node_modules`: a
 * marketplace update can replace the checkout that way, and Bun fetches no
 * package on its own under the flags of our starts (`--no-install`).
 *
 * The real launchers, hooks and command line run from a copy of this
 * checkout, never a stub: a stub imports no package, which is how a start
 * that cannot find one passes unseen.
 */
import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

import { openInstall } from "../../src/core/install/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { homeEnv, IS_WINDOWS } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const REPO = resolve(import.meta.dir, "..", "..");
const mkTemp = tempDirs();
/** Whose install a checkout waits for: the file holds the process number. */
const CLAIM = ".deps-install.lock";
const PROBE = ["node_modules", "proper-lockfile", "package.json"];

/** The hooks a host starts together when a session starts. */
const SESSION_START_HOOKS = [
  "active-inject",
  "gap-agenda",
  "backlog-nudge",
  "log-catchup",
  "view-render",
  "session-capture",
];

let home = "";
let cache = "";

beforeAll(() => {
  home = mkTemp("o2b-cold-home-");
  // One package cache for the file, so the network is asked once.
  cache = mkTemp("o2b-cold-cache-");
});

/** This checkout as a marketplace update leaves it: the sources and the lockfile, no packages. */
function coldCheckout(): string {
  const root = mkTemp("o2b-cold-");
  for (const name of ["src", "hooks", "scripts", "patches"]) {
    cpSync(join(REPO, name), join(root, name), { recursive: true });
  }
  for (const name of ["package.json", "bun.lock", "bunfig.toml"]) {
    cpSync(join(REPO, name), join(root, name));
  }
  return root;
}

function startEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) env[name] = value;
  }
  for (const name of [
    "O2B_SKIP_DEP_BOOTSTRAP",
    "CLAUDE_PLUGIN_ROOT",
    "O2B_PLUGIN_ROOT",
    "OSB_PLUGIN_ROOT",
    "VAULT_DIR",
    "BUN_OPTIONS",
  ]) {
    delete env[name];
  }
  return { ...env, ...homeEnv(home), BUN_INSTALL_CACHE_DIR: cache };
}

interface Ended {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly ms: number;
}

async function start(argv: string[], input = ""): Promise<Ended> {
  const began = Date.now();
  const child = Bun.spawn(argv, {
    cwd: home,
    env: startEnv(),
    stdin: new TextEncoder().encode(input),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, stdout, stderr, ms: Date.now() - began };
}

function launcher(root: string, name: string): string[] {
  return IS_WINDOWS
    ? ["cmd.exe", "/d", "/c", join(root, "scripts", `${name}.cmd`)]
    : ["bash", join(root, "scripts", name)];
}

const hook = (root: string, name: string) =>
  start(
    [...launcher(root, "o2b-hook"), name],
    '{"hook_event_name":"SessionStart","session_id":"cold"}\n',
  );

/** What a hook that ran to its end prints of its start: nothing. */
const RAN = { code: 0, stderr: "" };

/** What installs leave in the checkout beside the tree. */
const leftovers = (root: string) =>
  readdirSync(root).filter((name) => name.startsWith(".deps-install"));

/** The tool server command the installer writes for Grok, which starts no launcher. */
async function registeredCommand(): Promise<string[]> {
  const { buildPayload, grokMcpServers } = await openInstall().adapters();
  const payload = buildPayload({ vault: home, agent_name: null, timezone: null });
  const { command, args } = grokMcpServers(payload)["open-second-brain"]!;
  return [command, ...args];
}

const INITIALIZE =
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05",' +
  '"capabilities":{},"clientInfo":{"name":"cold","version":"1"}}}\n';

describe("a checkout without its packages", () => {
  test("serves every hook of a session start, all started at once", async () => {
    const root = coldCheckout();
    const ended = await Promise.all(SESSION_START_HOOKS.map((name) => hook(root, name)));
    expect(ended.map(({ code, stderr }) => ({ code, stderr }))).toEqual(
      SESSION_START_HOOKS.map(() => RAN),
    );
    expect(existsSync(join(root, ...PROBE))).toBe(true);
    expect(leftovers(root)).toEqual([]);
  });

  test("serves a hook after the process that installed was killed", async () => {
    const root = coldCheckout();
    const gone = Bun.spawnSync([process.execPath, "--version"]).pid;
    writeFileSync(join(root, CLAIM), `${gone}\n`);
    mkdirSync(join(root, `.deps-install-${gone}`, "node_modules"), { recursive: true });
    const { code, stderr } = await hook(root, "session-capture");
    expect({ code, stderr }).toEqual(RAN);
    expect(existsSync(join(root, ...PROBE))).toBe(true);
    expect(leftovers(root)).toEqual([]);
  });

  test("a hook waits for the process that installs no longer than its host allows", async () => {
    const root = coldCheckout();
    writeFileSync(join(root, CLAIM), `${process.pid}\n`);
    const { code, stderr, ms } = await hook(root, "gap-promote");
    expect(code).toBe(0);
    expect(stderr).toContain("not installed yet");
    // The wait of a hook that also runs at a session's end, and no more by much.
    expect(ms).toBeGreaterThanOrEqual(2_000);
    expect(existsSync(join(root, "node_modules"))).toBe(false);
    // The other's claim stays its own.
    expect(readFileSync(join(root, CLAIM), "utf8")).toBe(`${process.pid}\n`);
  });

  test("answers through the command line a host registers without a launcher", async () => {
    const root = coldCheckout();
    // The registered command of this checkout, with the copy in its place.
    const argv = (await registeredCommand()).map((word) => word.replace(REPO, root));
    const [one, two] = await Promise.all([start(argv, INITIALIZE), start(argv, INITIALIZE)]);
    for (const { stdout, stderr } of [one, two]) {
      expect(stderr).not.toContain("Cannot find package");
      expect(stdout).toStartWith('{"jsonrpc":"2.0","id":1,"result"');
    }
    expect(leftovers(root)).toEqual([]);
  });
});

describe("a root a package manager installed", () => {
  test("is never taken for a checkout without its packages", async () => {
    const cold = coldCheckout();
    const root = join(mkTemp("o2b-cold-pm-"), "node_modules", "open-second-brain");
    mkdirSync(join(root, ".."), { recursive: true });
    renameSync(cold, root);
    mkdirSync(cold);
    const ended = await start([...launcher(root, "o2b"), "version"]);
    expect(ended).toMatchObject({ code: 0, stderr: "" });
    await hook(root, "gap-agenda");
    expect(existsSync(join(root, "node_modules"))).toBe(false);
  });
});
