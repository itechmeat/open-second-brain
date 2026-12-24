/**
 * The registrations four released versions wrote for Grok Build, byte for
 * byte (`tests/fixtures/install/released`, only the folder names are
 * replaced). These versions kept no hash of what they wrote, so an update
 * tells their text from an edit by its content: what the host wrote to the
 * same file later changes nothing, and what the user changed stays.
 */
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { openInstall } from "../../../src/core/install/index.ts";
import { loadInstallBlockSafe } from "../../helpers/install-settings.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();
const HOUR = 3_600_000;
const NOW = new Date();
const INSTALLED = new Date(NOW.getTime() - 24 * HOUR);
/** What the host writes to its file on its own, a day after the install. */
const LATER = '\n[models]\ndefault = "other"\n';
const PROXY = 'env = { HTTPS_PROXY = "http://proxy", ';

const { defaultRegistry, driftedRegistrations, registerAllAdapters, runUpdate } =
  await openInstall().groups("adapters", "update");
registerAllAdapters();
type InstallEnv = Parameters<typeof runUpdate>[1];

let home = "";
let vault = "";
beforeEach(() => {
  home = mkTemp("o2b-released-h-");
  vault = mkTemp("o2b-released-v-");
  mkdirSync(join(vault, "Brain"));
});

const env = (over: Partial<InstallEnv> = {}): InstallEnv => ({
  vault,
  home,
  cwd: home,
  env: { VAULT_AGENT_NAME: "tester" },
  now: NOW,
  loadInstallBlockSafe,
  ...over,
});
const drifted = (of = env()) => driftedRegistrations(defaultRegistry, of);
const update = (target: string, over: { env?: InstallEnv; force?: boolean } = {}) =>
  runUpdate(defaultRegistry, over.env ?? env(), {
    dryRun: false,
    force: over.force === true,
    target,
  }).targets[0]!;
const read = (file: string) => readFileSync(file, "utf8");
const released = (name: string) =>
  read(join(import.meta.dir, "../../fixtures/install/released", name));

const grokConfig = () => join(home, ".grok", "config.toml");
const grokHooks = () => join(home, ".grok", "hooks", "open-second-brain.json");

function put(file: string, text: string, at: Date): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  utimesSync(file, at, at);
}

const manifest = () => join(vault, ".open-second-brain", "install.lock.json");

/** The record such a version kept of `target`: no hash, and written a day ago. */
function record(target: string, files: object): void {
  const entry = { target, applied_at: INSTALLED.toISOString(), operation: "managed-block" };
  const installs = { [target]: { ...entry, ...files } };
  put(manifest(), JSON.stringify({ schema_version: 1, installs }), INSTALLED);
}

/** Grok as `version` registered it a day ago, the host's own file written to since. */
function oldGrok(version: string): { tables: string; hooks: string } {
  const [tables, hooks] = [
    released(`${version}.grok.toml`),
    released(`${version}.grok-hooks.json`),
  ];
  put(grokConfig(), `[ui]\ntheme = "dark"\n\n${tables}${LATER}`, NOW);
  put(grokHooks(), hooks, INSTALLED);
  record("grok", { config_path: grokConfig(), owned_paths: [grokHooks()] });
  return { tables, hooks };
}

/** Change one of the files as a user does, long after the install. */
function edit(file: string, from: string | RegExp, to: string): string {
  const before = read(file);
  const after = before.replace(from, to);
  expect(after).not.toBe(before);
  put(file, after, NOW);
  return after;
}

const FLAG = "--env-file=";
const VERSIONS = ["v1.4.0", "v1.98.0", "v2.0.0", "v2.6.4"];

describe.each(VERSIONS)("Grok Build registered by %s", (version) => {
  test("is written again, though the host wrote to its file later", () => {
    const { tables, hooks } = oldGrok(version);
    expect([tables, hooks].join()).not.toContain(FLAG);
    expect(drifted()).toMatchObject([{ byHand: false }]);
    expect(update("grok").status).toBe("applied");
    expect(read(grokConfig())).toStartWith('[ui]\ntheme = "dark"\n');
    expect(read(grokConfig())).toContain(LATER.trim());
    for (const file of [grokConfig(), grokHooks()]) expect(read(file)).toContain(FLAG);
    expect(drifted()).toEqual([]);
    const { written } = JSON.parse(read(manifest())).installs.grok;
    expect(Object.keys(written)).toEqual(["config.toml", "hooks"]);
  });

  test("a variable the user added to a server stays, and the hooks are written all the same", () => {
    oldGrok(version);
    const edited = edit(grokConfig(), "env = { ", PROXY);
    // The second time the record of the partial update is read.
    for (const _ of [1, 2]) {
      const kept = update("grok");
      expect(kept).toMatchObject({ status: "error", kind: "user-modified-block" });
      expect(kept.error).toContain(grokConfig());
      expect(kept.error).not.toContain(grokHooks());
      expect(kept.error).toContain("still starts commands");
      expect(read(grokConfig())).toBe(edited);
      expect(read(grokHooks())).toContain(FLAG);
    }
    const [found] = drifted();
    expect(found).toMatchObject({ byHand: true, unprotected: true });

    expect(update("grok", { force: true }).status).toBe("applied");
    expect(read(grokConfig())).not.toContain("HTTPS_PROXY");
    expect(drifted()).toEqual([]);
  });

  test("a hook the user took out stays out, and the servers are written all the same", () => {
    oldGrok(version);
    const file = JSON.parse(read(grokHooks())) as { hooks: Record<string, unknown> };
    delete file.hooks["Stop"];
    const edited = `${JSON.stringify(file, null, 2)}\n`;
    put(grokHooks(), edited, NOW);
    for (const _ of [1, 2]) {
      const kept = update("grok");
      expect(kept).toMatchObject({ status: "error", kind: "user-modified-block" });
      expect(kept.error).toContain(grokHooks());
      expect(kept.error).not.toContain(grokConfig());
      expect(read(grokHooks())).toBe(edited);
      expect(read(grokConfig())).toContain(FLAG);
    }
    expect(drifted()).toMatchObject([{ unprotected: true }]);
  });
});

describe("tables of 2.6.4 a user changed", () => {
  const args = /^args = \["run", /m;
  test.each([
    ["another program in front", /^command = .*$/m, 'command = "/home/u/bin/with-proxy"'],
    ["a flag of Bun", args, 'args = ["run", "--env-file=/home/u/my.env", '],
    ["a flag of the server", '"mcp", ', '"mcp", "--read-only", '],
    ["a line of its own", args, 'startup_timeout_sec = 60\nargs = ["run", '],
    ["one server taken out", /\[mcp_servers\.open-second-brain-writer\][^[]*/, ""],
  ])("%s stays", (_name, from, to) => {
    oldGrok("v2.6.4");
    const edited = edit(grokConfig(), from, to);
    expect(update("grok").kind).toBe("user-modified-block");
    expect(read(grokConfig())).toBe(edited);
  });

  test("values of our own flags and variables are ours", () => {
    oldGrok("v2.6.4");
    edit(grokConfig(), /grok-tester/g, "grok-other");
    edit(grokConfig(), '"--host-target", ', '"--tool-profile", "minimal", "--host-target", ');
    expect(update("grok").status).toBe("applied");
  });
});

test("a kept registration whose commands carry the flags is named as safe", () => {
  oldGrok("v2.6.4");
  update("grok");
  edit(grokConfig(), "env = { ", PROXY);
  expect(drifted()).toMatchObject([{ byHand: true, unprotected: false }]);
  // A server turned off by a comment starts nothing.
  edit(grokConfig(), /^(?=\S)/gm, "# ");
  expect(drifted()).toMatchObject([{ unprotected: false }]);
});

test("after another brain was registered and the first one again, nothing counts as an edit", () => {
  oldGrok("v2.6.4");
  update("grok");
  const second = mkTemp("o2b-released-o-");
  mkdirSync(join(second, "Brain"));
  const other = env({ vault: second, env: { VAULT_AGENT_NAME: "second" } });
  expect(update("grok", { env: other }).status).toBe("applied");
  const theirs = read(grokConfig());
  expect(update("grok").status).toBe("applied");
  expect(read(grokConfig())).not.toBe(theirs);
  // An edit made while the other brain was registered is still one.
  update("grok", { env: other });
  const edited = edit(grokConfig(), "env = { ", PROXY);
  expect(update("grok").kind).toBe("user-modified-block");
  expect(read(grokConfig())).toBe(edited);
});

test("a kept registration of a host with a JSON file is named too, when its command lacks the flags", () => {
  const file = join(home, ".cursor", "mcp.json");
  // A half registration, which an update completes.
  put(file, '{ "mcpServers": { "open-second-brain": {} } }', INSTALLED);
  const root = join(home, "package");
  const registry = env({ origin: { kind: "registry", root, version: "2.6.4" } });
  expect(update("cursor", { env: registry }).status).toBe("applied");
  const flagged = read(file);
  const servers = JSON.parse(flagged) as { mcpServers: Record<string, { args: string[] }> };
  for (const server of Object.values(servers.mcpServers)) {
    server.args = server.args.filter((word) => !/^--(?:no-install|.+=)/.test(word));
  }
  const old = JSON.stringify(servers, null, 2);
  expect(old).not.toContain(FLAG);
  put(file, old, new Date(NOW.getTime() + HOUR));
  expect(drifted(registry)).toMatchObject([{ target: "cursor", byHand: true, unprotected: true }]);
  // With the flags in place an edit is no fault.
  put(file, flagged.replaceAll('"mcp"', '"mcp", "--read-only"'), new Date(NOW.getTime() + HOUR));
  expect(drifted(registry)).toMatchObject([{ byHand: true, unprotected: false }]);
});
