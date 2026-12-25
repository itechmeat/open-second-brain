/**
 * What a user changed in a registration by hand outlives `o2b update`,
 * which names it and ends with exit 4; `o2b doctor` reports it as a fact,
 * not as a failure. The edits here are the ones a user makes: another
 * program in front of the server, a hook of their own, a server taken out.
 */
import { beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { homeEnv } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

// Every case starts the command line several times.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 2);

const mkTemp = tempDirs();
let home = "";
let vault = "";
let env: Record<string, string> = {};

beforeEach(() => {
  home = mkTemp("o2b-hand-edits-");
  vault = join(home, "mine");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  mkdirSync(join(home, "config"));
  const config = join(home, "config", "config.yaml");
  writeFileSync(config, `vault: "${vault.replaceAll("\\", "\\\\")}"\n`);
  env = {
    ...homeEnv(home),
    OPEN_SECOND_BRAIN_CONFIG: config,
    XDG_DATA_HOME: join(home, "data"),
    XDG_CONFIG_HOME: join(home, "xdg"),
    XDG_STATE_HOME: join(home, "state"),
    GROK_HOME: join(home, ".grok"),
    CODEX_HOME: join(home, ".codex"),
    VAULT_DIR: "",
  };
});

const cli = (...args: string[]) => runCli(args, { env, cwd: home, subprocess: true });
const update = (target: string, ...args: string[]) => cli("update", "--target", target, ...args);
const read = (file: string) => readFileSync(file, "utf8");

async function install(target: string, of = vault): Promise<void> {
  const args = ["install", "--target", target, "--vault", of, "--apply", "--yes"];
  const { returncode, stderr } = await cli(...args);
  expect({ returncode, stderr }).toMatchObject({ returncode: 0 });
}

/** What the doctor says of the registrations, undefined when they are as this version writes them. */
async function registrations(): Promise<object | undefined> {
  const { checks } = JSON.parse((await cli("doctor", "--json")).stdout) as {
    checks: Array<{ name: string }>;
  };
  return checks.find((check) => check.name === "host_registrations");
}

const grokConfig = () => join(home, ".grok", "config.toml");
const grokHooks = () => join(home, ".grok", "hooks", "open-second-brain.json");

/** A program of the user that starts another one. */
const proxy = () => join(home, "with-proxy");

/** The user starts the first server through a program of their own. */
function wrapCommand(): string {
  writeFileSync(proxy(), "");
  const before = read(grokConfig());
  const after = before.replace(/^command = ".*"$/m, () => `command = ${JSON.stringify(proxy())}`);
  expect(after).not.toBe(before);
  writeFileSync(grokConfig(), after);
  return after;
}

/** The user adds a hook of their own to our file. */
function addHook(): string {
  const file = JSON.parse(read(grokHooks())) as { hooks: Record<string, unknown[]> };
  file.hooks["Stop"]!.push({ hooks: [{ type: "command", command: "/home/u/bin/notify done" }] });
  const after = `${JSON.stringify(file, null, 2)}\n`;
  writeFileSync(grokHooks(), after);
  return after;
}

/** The registration as a version before the hashes and the start flags left it. */
function asEarlierVersion(of = vault): void {
  const manifest = join(of, ".open-second-brain", "install.lock.json");
  const record = JSON.parse(read(manifest)) as { installs: Record<string, { written?: object }> };
  delete record.installs["grok"]!.written;
  writeFileSync(manifest, JSON.stringify(record));
  for (const file of [grokConfig(), grokHooks()]) {
    const old = read(file)
      .replaceAll("deps-bootstrap.ts", "main.ts")
      .replace(/"--(?:no-install|(?:config|env-file|tsconfig-override)=[^"]+)", /g, "")
      .replace(/--(?:no-install|(?:config|env-file|tsconfig-override|preload)=[^\s"]+) /g, "");
    expect(old).not.toContain("--no-install");
    writeFileSync(file, old);
  }
}

describe("Grok Build", () => {
  test("a changed command and a hook of the user stay, are named, and go only with --force", async () => {
    await install("grok");
    const toml = wrapCommand();
    const hooks = addHook();

    const kept = await update("grok");
    expect(kept.returncode).toBe(4);
    expect(kept.stdout).toContain(grokConfig());
    expect(kept.stdout).toContain(grokHooks());
    expect(kept.stdout).toContain("--force");
    expect([read(grokConfig()), read(grokHooks())]).toEqual([toml, hooks]);

    expect(await registrations()).toMatchObject({
      ok: true,
      message: expect.stringContaining("changed by hand"),
    });

    const forced = await update("grok", "--force");
    expect({ code: forced.returncode, out: forced.stdout }).toMatchObject({ code: 0 });
    expect(read(grokConfig())).not.toContain("with-proxy");
    expect(read(grokHooks())).not.toContain("notify done");
    expect((await update("grok")).returncode).toBe(0);
  });

  test("a file that cannot be read is an error of the run, not its end", async () => {
    await install("grok");
    mkdirSync(join(vault, "Brain", "_brain.yaml"), { recursive: true });
    const ran = await update("grok");
    expect(ran.returncode).toBe(1);
    expect(ran.stderr).toContain("error: grok could not be compared: ");
  });

  test("a registration of an earlier version is written again, an edited one is kept", async () => {
    await install("grok");
    asEarlierVersion();
    expect((await update("grok")).returncode).toBe(0);
    expect(read(grokHooks())).toContain("--no-install");
    expect(read(grokConfig())).toContain("--no-install");

    asEarlierVersion();
    const hooks = addHook();
    const kept = await update("grok");
    expect({ code: kept.returncode, named: kept.stdout.includes(grokHooks()) }).toEqual({
      code: 4,
      named: true,
    });
    // Each file is judged by itself: the one the user left alone is written.
    expect(read(grokHooks())).toBe(hooks);
    expect(read(grokConfig())).toContain("--no-install");

    // What stayed has no start flags, so the doctor does not call it fine.
    const command = "o2b update --target grok --force";
    expect(await registrations()).toMatchObject({
      ok: false,
      message: expect.stringContaining("still starts commands"),
      fix: command,
    });
    expect((await update("grok", "--force")).returncode).toBe(0);
    expect(await registrations()).toBeUndefined();
  });

  test("a server the user turned off by a comment stays off", async () => {
    await install("grok");
    const off = read(grokConfig()).replace(/^(?=\S)/gm, "# ");
    writeFileSync(grokConfig(), off);
    expect((await update("grok")).returncode).toBe(4);
    expect(read(grokConfig())).toBe(off);
  });

  test("a note above a server of the user is neither an edit of ours nor lost", async () => {
    await install("grok");
    const mine = '\n# the server of my team\n[mcp_servers.team]\ncommand = "team"\n';
    writeFileSync(grokConfig(), read(grokConfig()) + mine);
    expect((await update("grok")).returncode).toBe(0);
    expect((await update("grok", "--force")).returncode).toBe(0);
    expect(read(grokConfig())).toContain(mine.trim());
  });
});

test("a host that moved to another brain stays there, and the command the update names repairs it", async () => {
  await install("grok");
  // A space, so the printed command has to quote it.
  const other = join(home, "the other");
  mkdirSync(join(other, "Brain"), { recursive: true });
  await install("grok", other);
  const theirs = read(grokConfig());
  const left = await update("grok");
  expect({ code: left.returncode, out: left.stdout }).toMatchObject({
    code: 0,
    out: expect.stringContaining(other),
  });
  expect(read(grokConfig())).toBe(theirs);
  expect(await registrations()).toBeUndefined();

  asEarlierVersion(other);
  // An update would work on the configured brain, so the repair of this one names it.
  const { checks } = JSON.parse((await cli("doctor", "--vault", other, "--json")).stdout) as {
    checks: Array<{ name: string; fix?: string }>;
  };
  expect(checks.find(({ name }) => name === "host_registrations")!.fix).toMatch(
    /^o2b install --target grok --vault ['"].*the other['"] --apply$/,
  );
  const old = read(grokConfig());
  const named = await update("grok");
  expect({ code: named.returncode, out: named.stdout }).toMatchObject({
    code: 1,
    out: expect.stringContaining("still starts commands"),
  });
  expect(read(grokConfig())).toBe(old);
  const { fix } = (await registrations()) as { fix: string };
  expect(fix).toMatch(/^o2b install --target grok --vault ['"].*the other['"] --apply$/);
  expect(named.stdout).toContain(fix);
  await install("grok", other);
  expect(read(grokConfig())).toBe(theirs);
  expect(await registrations()).toBeUndefined();
});

test("Codex left with another brain is no drift", async () => {
  // Without the Codex CLI the registration is a merge, which the update compares.
  env["PATH"] = dirname(process.execPath);
  await install("codex");
  const other = join(home, "other");
  mkdirSync(join(other, "Brain"), { recursive: true });
  await install("codex", other);
  expect(read(join(other, ".open-second-brain", "install.lock.json"))).toContain("managed-block");
  const config = join(home, ".codex", "config.toml");
  const theirs = read(config);
  const { returncode, stdout, stderr } = await update("codex");
  expect({ returncode, stdout }).toMatchObject({
    returncode: 0,
    stdout: expect.stringContaining(other),
  });
  expect(stderr).not.toContain("drift detected");
  expect(read(config)).toBe(theirs);
});

describe("a kept entry whose program is gone", () => {
  const cursorConfig = () => join(home, ".cursor", "mcp.json");
  const programs = () =>
    Object.values(
      (JSON.parse(read(cursorConfig())) as { mcpServers: Record<string, { command: string }> })
        .mcpServers,
    ).map(({ command }) => command);
  const command = "o2b update --target cursor --force";

  /** The user starts the first server through `program`; the programs we wrote are returned. */
  async function startThrough(program: string): Promise<string[]> {
    mkdirSync(join(home, ".cursor"));
    await install("cursor");
    const ours = programs();
    const config = JSON.parse(read(cursorConfig())) as {
      mcpServers: Record<string, { command: string }>;
    };
    config.mcpServers["open-second-brain"]!.command = program;
    writeFileSync(cursorConfig(), JSON.stringify(config, null, 2));
    return ours;
  }

  test("fails the doctor, which names the program and the command that repairs it", async () => {
    const ours = await startThrough(proxy());
    expect((await update("cursor")).returncode).toBe(4);
    expect(programs()).toContain(proxy());

    expect(await registrations()).toMatchObject({
      ok: false,
      message: expect.stringContaining(proxy()),
      fix: command,
    });
    // The report asks the agent programs it finds, so it finds none here.
    const { returncode, stdout } = await runCli(["doctor", "--readiness", "--json"], {
      env: { ...env, PATH: home },
      cwd: home,
    });
    const { readiness } = JSON.parse(stdout) as {
      readiness: Array<{ status: string; detail: string }>;
    };
    const probe = readiness.find(({ detail }) => detail.includes(proxy()));
    expect({ returncode, probe }).toMatchObject({
      returncode: 1,
      probe: { status: "fail", detail: expect.stringContaining(`fix: ${command}`) },
    });

    // The printed line, run as it stands.
    expect((await cli(...command.split(" ").slice(1))).returncode).toBe(0);
    expect(programs()).toEqual(ours);
    expect(await registrations()).toBeUndefined();
  });

  test("is no fault while the program is only a name the host may find", async () => {
    await startThrough("with-proxy-of-mine");
    expect(await registrations()).toMatchObject({
      ok: true,
      message: expect.stringContaining("changed by hand"),
    });
  });
});

test("a host file that cannot be read hides no fault of another host", async () => {
  mkdirSync(join(home, ".cursor"));
  await install("cursor");
  await install("grok");
  wrapCommand();
  rmSync(proxy());
  const file = join(home, ".cursor", "mcp.json");
  for (const text of ["{", '{"mcpServers": []}']) {
    writeFileSync(file, text);
    const found = (await registrations()) as { message: string };
    expect(found).toMatchObject({ ok: false, fix: "o2b update --target grok --force" });
    expect(found.message).toContain(proxy());
    expect(found.message).toContain(`cursor: could not be checked: ${file}`);
  }
});

test("the doctor says when it cannot compare the registrations", async () => {
  await install("grok");
  writeFileSync(join(vault, ".open-second-brain", "install.lock.json"), "{");
  expect(await registrations()).toMatchObject({
    ok: true,
    message: expect.stringContaining("could not check"),
  });
});

test("Cursor alone, changed by hand, ends the update with exit 4", async () => {
  mkdirSync(join(home, ".cursor"));
  await install("cursor");
  const file = join(home, ".cursor", "mcp.json");
  const config = JSON.parse(read(file)) as { mcpServers: Record<string, { command: string }> };
  config.mcpServers["open-second-brain"]!.command = "/home/u/bin/with-proxy";
  const edited = JSON.stringify(config, null, 2);
  writeFileSync(file, edited);
  const later = new Date(Date.now() + 5_000);
  utimesSync(file, later, later);
  const kept = await update("cursor");
  expect(kept.returncode).toBe(4);
  expect(kept.stdout).toContain(file);
  expect(read(file)).toBe(edited);
});
