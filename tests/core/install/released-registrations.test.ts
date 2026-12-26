/**
 * The registrations released versions wrote: those of four for Grok Build,
 * byte for byte (`tests/fixtures/install/released`, only the folder names
 * are replaced), and the forms of an entry in the JSON file of a host. These
 * versions kept no hash of what they wrote, so an update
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

const { buildPayload, defaultRegistry, driftedRegistrations, registerAllAdapters, runUpdate } =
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

/** The record of `brain` as a version kept it that wrote no hash. */
function forgetHashes(brain: string): void {
  const file = join(brain, ".open-second-brain", "install.lock.json");
  const kept = JSON.parse(read(file)) as { installs: { grok: { written?: object } } };
  delete kept.installs.grok.written;
  writeFileSync(file, JSON.stringify(kept));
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
  // A server turned off by a comment starts nothing, whatever its command lacks.
  const old = released("v2.6.4.grok.toml").replace(/^(?=\S)/gm, "# ");
  put(grokConfig(), old, NOW);
  expect(drifted()).toMatchObject([{ byHand: true, unprotected: false }]);
});

describe("a host that works with another brain", () => {
  let second = "";
  const theirs = () => env({ vault: second, env: { VAULT_AGENT_NAME: "second" } });
  /** What `o2b install` does for the brain of `of`. */
  const install = (of: InstallEnv) => {
    const adapter = defaultRegistry.get("grok")!;
    const agent_name = of.env["VAULT_AGENT_NAME"]!;
    const payload = buildPayload({ vault: of.vault, agent_name, timezone: null });
    const { stdout, stderr } = process;
    const opts = { dryRun: false, force: false, stdout, stderr };
    adapter.apply(adapter.plan(payload, of), payload, of, opts);
  };
  const files = () => [read(grokConfig()), read(grokHooks())];
  beforeEach(() => {
    second = mkTemp("o2b-released-o-");
    mkdirSync(join(second, "Brain"));
    oldGrok("v2.6.4");
    update("grok");
  });

  test("an update leaves it there, forced or not, and an install takes it back", () => {
    install(theirs());
    const registered = files();
    for (const force of [false, true]) {
      expect(update("grok", { force })).toMatchObject({ status: "skipped", brain: second });
    }
    expect(files()).toEqual(registered);
    expect(drifted()).toEqual([]);
    install(env());
    const back = files();
    expect(back).not.toEqual(registered);
    expect(update("grok").brain).toBeUndefined();
    expect(files()).toEqual(back);
  });

  test("its commands without the flags are named with that brain, and that brain writes them", () => {
    install(theirs());
    const old = released("v2.6.4.grok.toml").replaceAll('"/srv/brain"', JSON.stringify(second));
    put(grokConfig(), old, NOW);
    forgetHashes(second);
    expect(update("grok")).toMatchObject({
      status: "error",
      error: expect.stringContaining("still starts commands"),
      brain: second,
    });
    expect(read(grokConfig())).toBe(old);
    expect(drifted()).toMatchObject([{ unprotected: true, byHand: false, brain: second }]);
    install(theirs());
    expect(read(grokConfig())).toContain(FLAG);
    expect(drifted()).toEqual([]);
  });

  test("its commands without the flags are named between single quotes too", () => {
    install(theirs());
    const old = released("v2.6.4.grok.toml")
      .replaceAll('"/srv/brain"', JSON.stringify(second))
      .replace(/^args = (.*)$/gm, (_, list: string) => {
        const args = JSON.parse(list) as string[];
        return `args = [${args.map((arg) => `'${arg}'`).join(", ")}]`;
      });
    expect(old).toContain(`'${second}'`);
    put(grokConfig(), old, NOW);
    expect(update("grok")).toMatchObject({ status: "error", brain: second });
    expect(drifted()).toMatchObject([{ unprotected: true, brain: second }]);
  });

  test("an install keeps an edit made while the other brain had the host", () => {
    install(theirs());
    const edited = edit(grokConfig(), "env = { ", PROXY);
    expect(() => install(env())).toThrow("by hand");
    expect(read(grokConfig())).toBe(edited);
  });

  test("a brain without a record keeps an edited hooks file at the first install and the next", () => {
    const third = mkTemp("o2b-released-t-");
    mkdirSync(join(third, "Brain"));
    const edited = edit(grokHooks(), '"timeout": ', '"note": "mine", "timeout": ');
    for (const _ of [1, 2]) {
      expect(() => install(env({ vault: third }))).toThrow(grokHooks());
      expect(read(grokHooks())).toBe(edited);
    }
  });

  test.each([
    ["no JSON", (file: string) => writeFileSync(file, "{")],
    ["of an unknown form", (file: string) => writeFileSync(file, '{ "schema_version": 9 }')],
    [
      "without our entry",
      (file: string) => writeFileSync(file, '{ "schema_version": 1, "installs": { "grok": {} } }'),
    ],
    ["a folder", (file: string) => mkdirSync(file)],
    // Opening it would wait without end. Windows has no such file.
    ...(process.platform === "win32"
      ? []
      : [["a named pipe", (file: string) => void Bun.spawnSync(["mkfifo", file])] as const]),
  ])("a record there that is %s counts as none", (_name, make) => {
    const old = released("v2.6.4.grok.toml").replaceAll('"/srv/brain"', JSON.stringify(second));
    oldGrok("v2.6.4");
    put(grokConfig(), old, NOW);
    mkdirSync(join(second, ".open-second-brain"));
    make(join(second, ".open-second-brain", "install.lock.json"));
    expect(drifted()).toMatchObject([{ byHand: false }]);
    expect(update("grok").status).toBe("applied");
    expect(read(grokConfig())).toContain(FLAG);
  });
});

test("the variables of a server in a table of their own are an edit, and go with --force", () => {
  oldGrok("v2.6.4");
  const edited = read(grokConfig()).replace(
    /^env = \{ (.*) \}$/m,
    (_, pairs: string) =>
      `\n[mcp_servers.open-second-brain.env]\nHTTPS_PROXY = "p"\n${pairs.replaceAll(", ", "\n")}`,
  );
  expect(edited).toContain(".env]");
  put(grokConfig(), edited, NOW);
  expect(update("grok").kind).toBe("user-modified-block");
  expect(read(grokConfig())).toBe(edited);
  expect(update("grok", { force: true }).status).toBe("applied");
  expect(read(grokConfig())).not.toContain(".env]");
  const { mcp_servers } = Bun.TOML.parse(read(grokConfig())) as { mcp_servers: object };
  expect(Object.keys(mcp_servers)).toEqual(["open-second-brain", "open-second-brain-writer"]);
});

test("the file written beside a kept one is known as ours when its text changes later", () => {
  oldGrok("v2.6.4");
  edit(grokConfig(), "env = { ", PROXY);
  update("grok");
  const renamed = env({ env: { VAULT_AGENT_NAME: "renamed" } });
  const { error } = update("grok", { env: renamed });
  expect(error).toContain(grokConfig());
  expect(error).not.toContain(grokHooks());
  expect(read(grokHooks())).toContain("renamed");
});

describe("a hooks file of 2.6.4 whose time says nothing", () => {
  test.each([
    ["a program in front of our command", "env HTTPS_PROXY=http://proxy /opt/bun/bin/bun run "],
    ["a program with a full path in front", "/usr/bin/env A=1 /opt/bun/bin/bun run "],
    ["a program in front of a path in the home folder", "/usr/bin/nice ~/.bun/bin/bun run "],
    ["a program in front of a path with a variable", "/usr/bin/nice $HOME/.bun/bin/bun run "],
    ["the same between quotes", '/usr/bin/nice \\"$HOME\\"/.bun/bin/bun run '],
    ["the same as Windows writes it", "C:/tools/nice.exe %USERPROFILE%/.bun/bin/bun.exe run "],
    ["a flag of Bun", "/opt/bun/bin/bun run --smol "],
  ])("%s stays", (_name, start) => {
    oldGrok("v2.6.4");
    const edited = read(grokHooks()).replace("/opt/bun/bin/bun run ", start);
    expect(edited).toContain(start);
    put(grokHooks(), edited, INSTALLED);
    expect(update("grok").error).toContain(grokHooks());
    expect(read(grokHooks())).toBe(edited);
  });

  test("a folder name with a space is no program", () => {
    oldGrok("v2.6.4");
    const spaced = read(grokHooks()).replaceAll("/opt/bun/", "/opt/my tools/");
    put(grokHooks(), spaced, INSTALLED);
    expect(update("grok").status).toBe("applied");
  });
});

test("a kept registration of a host with a JSON file is named too, when its command lacks the flags", () => {
  const file = join(home, ".cursor", "mcp.json");
  // A half registration, which a forced update completes.
  put(file, '{ "mcpServers": { "open-second-brain": {} } }', INSTALLED);
  const root = join(home, "package");
  const registry = env({ origin: { kind: "registry", root, version: "2.6.4" } });
  expect(update("cursor", { env: registry, force: true }).status).toBe("applied");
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

describe("an entry in the JSON file of a host", () => {
  const PACKAGE = "/opt/node_modules/open-second-brain/bin/o2b.js";
  interface Form {
    readonly version: string;
    /** The command in front of `mcp`. */
    readonly start: ReadonlyArray<string>;
    /** What the version added to the arguments and to the variables. */
    readonly flags?: ReadonlyArray<string>;
    readonly added?: Readonly<Record<string, string>>;
  }
  const FORMS: ReadonlyArray<Form> = [
    { version: "1.4.0", start: ["o2b"] },
    {
      version: "1.98.0",
      start: ["o2b"],
      flags: ["--tool-profile", "catalog", "--host-target", "cursor"],
    },
    {
      version: "1.98.0 on Windows",
      start: ["cmd", "/d", "/c", "o2b"],
      added: { NoDefaultCurrentDirectoryInExePath: "1" },
    },
    {
      version: "2.6.4 from the registry",
      start: ["/opt/bun/bin/bun", "run", PACKAGE],
      flags: ["--host-target", "cursor"],
      added: { OPEN_SECOND_BRAIN_CONFIG: "/home/u/config.yaml" },
    },
    {
      version: "2.6.4 from the registry on Windows",
      start: ["C:\\bun\\bun.exe", "run", "C:\\npm\\open-second-brain\\bin\\o2b.js"],
    },
  ];
  const KEYS = ["open-second-brain", "open-second-brain-writer"];

  /** The two command lines and the variables of such a version. */
  const lines = ({ start, flags = [], added }: Form) => ({
    commands: [[], ["--writer-only"]].map((writer) => [
      ...start,
      "mcp",
      ...writer,
      "--vault",
      vault,
      ...flags,
    ]),
    variables: { VAULT_AGENT_NAME: "former", ...added },
  });

  test.each(FORMS)("$version: Cursor's is written again, whenever its file was saved", (form) => {
    const file = join(home, ".cursor", "mcp.json");
    const { commands, variables } = lines(form);
    const entries = commands.map(([command, ...args]) => ({ command, args, env: variables }));
    const mcpServers = Object.fromEntries(KEYS.map((key, at) => [key, entries[at]]));
    put(file, JSON.stringify({ theme: "dark", mcpServers }), NOW);
    record("cursor", { config_path: file });
    expect(drifted()).toMatchObject([{ byHand: false }]);
    expect(update("cursor").status).toBe("applied");
    expect(read(file)).not.toContain("former");
    expect(drifted()).toEqual([]);
  });

  test.each(FORMS)("$version: OpenCode's is written again, in its own form", (form) => {
    const file = join(home, ".config", "opencode", "opencode.json");
    const { commands, variables } = lines(form);
    const entries = commands.map((command) => ({
      type: "local",
      command,
      environment: variables,
      enabled: true,
    }));
    const mcp = Object.fromEntries(KEYS.map((key, at) => [key, entries[at]]));
    put(file, JSON.stringify({ theme: "dark", mcp }), NOW);
    record("opencode", { config_path: file });
    expect(update("opencode").status).toBe("applied");
    expect(read(file)).not.toContain("former");
    expect(drifted()).toEqual([]);
  });
});
