/**
 * What a change of a host's files leaves when one of its steps fails, when a
 * file cannot be read, and when the user took part of a registration out.
 * Nothing that was there gets lost unnamed, and nothing comes back unasked.
 */
import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { openInstall } from "../../../src/core/install/index.ts";
import { treeOf } from "../../helpers/host-install-fixture.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../helpers/platform.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  FULL,
  JSON_HOSTS,
  SINCE,
  THEN,
  WRITER,
  editServers,
  envOf,
  forget,
  install,
  manifestOf,
  parsed,
  placeIn,
  put,
  read,
  saveLater,
  serversIn,
  uninstall,
  update,
  verify,
  withHostCommands,
  withoutHostCommands,
  type Entry,
  type Place,
} from "./fixtures/host-files.ts";

const { defaultRegistry, runUpdate } = await openInstall().groups("adapters", "update");

const mkTemp = tempDirs();
const LATER = "America/New_York";

let place: Place;
const locked: string[] = [];
beforeEach(() => {
  withoutHostCommands();
  place = placeIn(mkTemp("o2b-host-steps-"));
});
afterEach(() => {
  for (const folder of locked.splice(0)) chmodSync(folder, 0o700);
});
afterAll(withHostCommands);

const at = (...parts: string[]) => join(place.home, ...parts);
const envAt = (timezone: string) => envOf(place, timezone);
/** Let nothing new be written in `folder` until {@link unlock} or the end of the case. */
function lock(folder: string): void {
  chmodSync(folder, 0o500);
  locked.push(folder);
}
const unlock = () => locked.splice(0).forEach((folder) => chmodSync(folder, 0o700));

const OPENCODE = () => at(".config", "opencode", "opencode.json");
const PLUGINS = () => at(".config", "opencode", "plugins");
const OLD_OPENCODE = () => at(".config", "opencode", "mcp.json");
const GROK = () => at(".grok", "config.toml");
const GROK_HOOKS = () => at(".grok", "hooks", "open-second-brain.json");

/** The old file of opencode as the first releases wrote it. */
function oldOpencodeFile(rest: Entry = {}): string {
  const from = at("elsewhere.json");
  install("cursor", envAt(THEN));
  const servers = serversIn(at(".cursor", "mcp.json"), ["mcpServers"]);
  rmSync(at(".cursor"), { recursive: true });
  rmSync(from, { force: true });
  forget(place.vault, "cursor", "record");
  return put(OLD_OPENCODE(), JSON.stringify({ ...rest, mcpServers: servers }));
}

describe("a step that fails after another one wrote", () => {
  test.skipIf(CHMOD_CANNOT_DENY)(
    "opencode: the copy of the settings file is named, and recorded",
    () => {
      install("opencode", envAt(THEN));
      const plugin = join(PLUGINS(), readdirSync(PLUGINS())[0]!);
      writeFileSync(plugin, "an older version");
      const before = read(OPENCODE());
      lock(PLUGINS());

      const failed = update("opencode", envAt(SINCE));
      expect(failed).toMatchObject({ status: "error", error: expect.stringContaining(plugin) });
      expect(failed.copies!.map(read)).toEqual([before]);

      unlock();
      expect(update("opencode", envAt(LATER)).status).toBe("applied");
      expect(verify("opencode", envAt(LATER)).status).toBe("ok");
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "opencode: the step that failed is the one named, when the record fails after it too",
    () => {
      install("opencode", envAt(THEN));
      const plugin = join(PLUGINS(), readdirSync(PLUGINS())[0]!);
      writeFileSync(plugin, "an older version");
      const before = read(OPENCODE());
      lock(PLUGINS());
      lock(dirname(manifestOf(place.vault)));

      const failed = update("opencode", envAt(SINCE));
      expect(failed).toMatchObject({ status: "error", error: expect.stringContaining(plugin) });
      expect(failed.copies!.map(read)).toEqual([before]);
    },
  );

  test.each([false, true])(
    "aider: markers that do not match are refused before the first write (dry run: %p)",
    (dryRun) => {
      put(at(".aider.conf.yml"), "# >>> open-second-brain managed >>>\nmodel: one\n");
      const before = [treeOf(place.home), treeOf(place.vault)];
      expect(() => install("aider", envAt(THEN), { dryRun })).toThrow("without matching end");
      expect([treeOf(place.home), treeOf(place.vault)]).toEqual(before);
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY)(
    "grok: the copy of the settings file is named, and recorded",
    () => {
      install("grok", envAt(THEN));
      // The hooks of an earlier version, as its install recorded them.
      const hooks = put(GROK_HOOKS(), read(GROK_HOOKS()).replace(/"timeout": \d+/, '"timeout": 7'));
      const manifest = JSON.parse(read(manifestOf(place.vault))) as {
        installs: { grok: { written: Record<string, string> } };
      };
      manifest.installs.grok.written["hooks"] = createHash("sha256").update(hooks).digest("hex");
      writeFileSync(manifestOf(place.vault), JSON.stringify(manifest));
      const before = read(GROK());
      lock(dirname(GROK_HOOKS()));

      const failed = update("grok", envAt(SINCE));
      expect(failed).toMatchObject({
        status: "error",
        error: expect.stringContaining(GROK_HOOKS()),
      });
      expect(failed.copies!.map(read)).toEqual([before]);

      unlock();
      expect(update("grok", envAt(LATER)).status).toBe("applied");
      expect(verify("grok", envAt(LATER)).status).toBe("ok");
    },
  );

  test.skipIf(CHMOD_CANNOT_DENY).each(JSON_HOSTS.slice(0, 1))(
    "$name: the record cannot be written, and the copy is named",
    ({ target, file }) => {
      const path = at(...file);
      install(target, envAt(THEN));
      const before = read(path);
      lock(dirname(manifestOf(place.vault)));
      expect(update(target, envAt(SINCE)).copies!.map(read)).toEqual([before]);
    },
  );
});

describe("a link at the place of the plugin", () => {
  test.skipIf(IS_WINDOWS)("opencode: one that leads nowhere gets another name", () => {
    install("opencode", envAt(THEN));
    const plugin = join(PLUGINS(), readdirSync(PLUGINS())[0]!);
    rmSync(plugin);
    symlinkSync(at("gone", "plugin.ts"), plugin);
    const { status, copies } = update("opencode", envAt(SINCE));
    expect(status).toBe("applied");
    expect(lstatSync(plugin).isFile()).toBe(true);
    expect(copies!.filter((copy) => copy.startsWith(plugin))).toHaveLength(1);
  });

  test.skipIf(IS_WINDOWS)(
    "opencode: an uninstall takes one that leads nowhere away as well",
    () => {
      install("opencode", envAt(THEN));
      const plugin = join(PLUGINS(), readdirSync(PLUGINS())[0]!);
      rmSync(plugin);
      symlinkSync(at("gone", "plugin.ts"), plugin);
      expect(uninstall("opencode", envAt(THEN)).removed_paths).toContain(plugin);
      expect(lstatSync(plugin, { throwIfNoEntry: false })).toBeUndefined();
    },
  );
});

describe("a file that cannot be read", () => {
  /** Make `path` a link into a folder that is not there, which no read follows. */
  function unreachable(path: string): void {
    rmSync(path, { force: true });
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(at("gone", "settings.json"), path);
  }

  test.skipIf(IS_WINDOWS).each(JSON_HOSTS.slice(0, 5))(
    "$name: a plan has no preview of the change, and the check gives a verdict",
    ({ target, file }) => {
      install(target, envAt(THEN));
      unreachable(at(...file));
      const adapter = defaultRegistry.get(target)!;
      const entry = { command: "o2b", args: ["mcp"] };
      const steps = adapter.plan({ full: entry, writer: entry } as never, envAt(THEN)).steps;
      expect(steps.map((step) => "diff" in step)).not.toContain(true);
      expect(verify(target, envAt(THEN)).status).toBe("drift");
    },
  );

  test.skipIf(IS_WINDOWS)(
    "opencode: an old file of a host never registered is none of ours",
    () => {
      put(OPENCODE(), "{}\n");
      unreachable(OLD_OPENCODE());
      expect(update("opencode", envAt(THEN)).status).toBe("skipped");
      // One that was registered there is an error with the reason.
      rmSync(OLD_OPENCODE());
      oldOpencodeFile();
      install("opencode", envAt(THEN));
      const manifest = JSON.parse(read(manifestOf(place.vault))) as {
        installs: { opencode: { config_path: string } };
      };
      manifest.installs.opencode.config_path = OLD_OPENCODE();
      writeFileSync(manifestOf(place.vault), JSON.stringify(manifest));
      put(OPENCODE(), "{}\n");
      unreachable(OLD_OPENCODE());
      expect(update("opencode", envAt(THEN)).status).toBe("error");
    },
  );

  test.skipIf(IS_WINDOWS)("opencode: the check and the list say why", () => {
    install("opencode", envAt(THEN));
    unreachable(OPENCODE());
    const { details } = verify("opencode", envAt(THEN));
    expect(details.join()).toContain(OPENCODE());
    expect(details.join()).not.toContain("parseable");
    expect(defaultRegistry.get("opencode")!.detect(envAt(THEN)).notes).toEqual([...details]);
  });

  const TEXTS: Readonly<Record<string, readonly [string[], string]>> = {
    ...Object.fromEntries(JSON_HOSTS.map((host) => [host.target, [[...host.file], "{}\n"]])),
    opencode: [[".config", "opencode", "opencode.json"], "{}\n"],
    codex: [[".codex", "config.toml"], 'model = "one"\n'],
    grok: [[".grok", "config.toml"], "# mine\n"],
    aider: [[".aider.conf.yml"], "model: one\n"],
    pi: [[".pi", "notes.md"], "mine\n"],
  };
  test.each(Object.entries(TEXTS))(
    "%s: a record that is no JSON stops an install before its first write",
    (target, [file, text]) => {
      put(at(...file), text);
      put(manifestOf(place.vault), "{ broken");
      const before = treeOf(place.home);
      expect(() => install(target as never, envAt(THEN))).toThrow("install manifest is corrupted");
      expect(treeOf(place.home)).toEqual(before);
    },
  );
});

describe("a key of the host", () => {
  const TYPED = JSON_HOSTS.filter(({ target }) => target === "cursor" || target === "copilot-cli");

  test.each(TYPED)("$name: the type of a local server stays", ({ target, file, servers }) => {
    const path = at(...file);
    install(target, envAt(THEN));
    editServers(path, servers, (entries) => void (entries[FULL]!["type"] = "stdio"));
    expect(update(target, envAt(THEN)).status).toBe("up-to-date");
    expect(update(target, envAt(SINCE)).status).toBe("applied");
    expect(serversIn(path, servers)[FULL]).toMatchObject({ type: "stdio" });
  });

  test.each(TYPED)(
    "$name: the type of a remote server goes with the entry it belongs to",
    ({ target, file, servers }) => {
      const path = at(...file);
      install(target, envAt(THEN));
      editServers(path, servers, (entries) => {
        entries[FULL] = { type: "http", url: "http://127.0.0.1:1/mcp" };
      });
      expect(verify(target, envAt(THEN)).status).toBe("drift");
      expect(update(target, envAt(THEN))).toMatchObject({ kind: "user-modified-block" });
      expect(update(target, envAt(THEN), true).status).toBe("applied");
      expect(Object.keys(serversIn(path, servers)[FULL]!)).not.toContain("type");
    },
  );

  test("opencode: what the user set in an entry moves with it to the map of servers", () => {
    install("opencode", envAt(THEN));
    const own = { cwd: "/srv", codemode: true, protocol: "2025-06-18", pool: { max: 2 } };
    editServers(OPENCODE(), ["mcp"], (entries) => {
      Object.assign(entries[FULL]!, own, { timeout: 60_000, enabled: false });
      Object.assign(entries[WRITER]!, { timeout: { startup: 1 } });
      (entries as Entry)["servers"] = {};
    });
    expect(update("opencode", envAt(THEN)).status).toBe("applied");
    const servers = serversIn(OPENCODE(), ["mcp", "servers"]);
    const timeout = { startup: 60_000, catalog: 60_000, execution: 60_000 };
    expect(servers[FULL]).toMatchObject({ ...own, timeout, disabled: true });
    expect(servers[FULL]).not.toHaveProperty("enabled");
    expect(servers[WRITER]).toMatchObject({ timeout: { startup: 1 }, disabled: false });
  });
});

describe("what stands in and below a table of ours", () => {
  const CODEX = () => at(".codex", "config.toml");
  const TOML_HOSTS = [
    ["codex", CODEX],
    ["grok", GROK],
  ] as const;
  const serversOf = (text: string) =>
    (Bun.TOML.parse(text) as { mcp_servers?: Record<string, Entry> }).mcp_servers ?? {};

  const HEADERS = [
    `[mcp_servers.${FULL}] # the brain`,
    `[ mcp_servers . "${FULL}" ]`,
    `[mcp_servers.'${FULL}']`,
  ];
  test.each(TOML_HOSTS.flatMap(([target, file]) => HEADERS.map((h) => [target, h, file] as const)))(
    "%s: a table whose header reads %s is ours",
    (target, header, file) => {
      install(target, envAt(THEN));
      const text = saveLater(file(), read(file()).replace(`[mcp_servers.${FULL}]`, header));
      expect(update(target, envAt(SINCE))).toMatchObject({ kind: "user-modified-block" });
      expect(read(file())).toBe(text);
      expect(update(target, envAt(SINCE), true).status).toBe("applied");
      expect(Object.keys(serversOf(read(file())))).toEqual([FULL, WRITER]);
      saveLater(file(), read(file()).replace(`[mcp_servers.${FULL}]`, header));
      uninstall(target, envAt(SINCE));
      expect(serversOf(read(file()))).toEqual({});
    },
  );

  test.each(TOML_HOSTS)("%s: an uninstall names the tables that were there", (target, file) => {
    install(target, envAt(THEN));
    const text = read(file());
    saveLater(file(), text.slice(0, text.indexOf(`[mcp_servers.${WRITER}]`)));
    expect(uninstall(target, envAt(THEN)).removed_keys).toEqual([FULL]);
  });

  test.each(TOML_HOSTS)("%s: an uninstall takes the tables below ours away too", (target, file) => {
    install(target, envAt(THEN));
    const team = '# keep: the server of my team\n[mcp_servers.team]\ncommand = "x"\n';
    const tools = `[mcp_servers.${FULL}.tools.brain_search]\napproval_mode = "prompt"\n`;
    saveLater(file(), `${read(file())}\n${tools}\n${team}`);
    uninstall(target, envAt(THEN));
    expect(read(file()).trimStart()).toBe(team);
  });

  test.each(TOML_HOSTS)(
    "%s: an uninstall leaves a comment that an empty line parts from a table below ours",
    (target, file) => {
      install(target, envAt(THEN));
      const tools =
        `# ask before a search\n[mcp_servers.${FULL}.tools.brain_search]\n` +
        'approval_mode = "prompt"\n';
      const text = saveLater(file(), `# my settings\n\n${tools}\n${read(file())}`);
      expect(update(target, envAt(SINCE)).status).toBe("applied");
      expect(read(file())).toStartWith(`# my settings\n\n${tools}`);
      saveLater(file(), text);
      uninstall(target, envAt(THEN));
      expect(read(file()).trim()).toBe("# my settings");
    },
  );

  test.each(["mcp", "mcp.servers"])(
    "opencode: a comment in an entry is an edit where the entry is to be written again (%s)",
    (key) => {
      const file = at(".config", "opencode", "opencode.jsonc");
      const servers = key
        .split(".")
        .toReversed()
        .reduce<Entry>((inner, name) => ({ [name]: inner }), {});
      put(file, `// mine\n${JSON.stringify(servers, null, 2)}\n`);
      install("opencode", envAt(THEN));
      const note = "// off until the audit is done, ask Ann";
      const text = saveLater(file, read(file).replace(/"type": ?"local"/, `${note}\n$&`));
      expect(text).toContain(note);
      expect(update("opencode", envAt(THEN)).status).toBe("up-to-date");
      expect(update("opencode", envAt(SINCE))).toMatchObject({ kind: "user-modified-block" });
      expect(read(file)).toBe(text);
      expect(update("opencode", envAt(SINCE), true).status).toBe("applied");
      expect(read(file)).toStartWith("// mine\n");
    },
  );
});

describe("a comment and the entry it stands in", () => {
  const file = () => at(".config", "opencode", "opencode.jsonc");
  const note = "// ask Ann";

  test("opencode: one in an entry that stays as it is stops no clean-up beside it", () => {
    put(file(), '// mine\n{ "mcp": { "servers": {} } }\n');
    install("opencode", envAt(THEN));
    const old = JSON.stringify(serversIn(file(), ["mcp", "servers"])).slice(1, -1);
    const text = read(file()).replace(/"type": ?"local"/, `\n${note}\n$&`);
    saveLater(file(), text.replace('"servers":', `${old},\n"servers":`));
    expect(update("opencode", envAt(THEN)).status).toBe("applied");
    expect(Object.keys(serversIn(file(), ["mcp"]))).toEqual(["servers"]);
    expect(read(file())).toContain(note);
  });

  test("opencode: the repair of an entry the user changed says --force, that of a stale one does not", () => {
    put(file(), "// mine\n{}\n");
    install("opencode", envAt(THEN));
    const plain = "o2b install --target opencode --apply";
    expect(verify("opencode", envAt(SINCE)).fix_hint).toBe(plain);
    saveLater(file(), read(file()).replace(/"type": ?"local"/, `${note}\n$&`));
    expect(verify("opencode", envAt(THEN)).status).toBe("ok");
    expect(verify("opencode", envAt(SINCE)).fix_hint).toBe(`${plain} --force`);
  });
});

describe("what the user took out", () => {
  test.each([true, false])("grok: tables taken out stay out (with a record: %p)", (recorded) => {
    install("grok", envAt(THEN));
    if (!recorded) forget(place.vault, "grok", "record");
    const text = saveLater(GROK(), "# mine\n");
    const hooks = read(GROK_HOOKS());
    put(GROK_HOOKS(), hooks.replaceAll(place.vault, at("former")));
    for (const force of [false, true]) {
      // The hooks are judged by themselves, and the way back is an install.
      expect(update("grok", envAt(THEN), force)).toMatchObject({
        kind: "user-modified-block",
        hint: expect.stringContaining("o2b install --target grok --apply --force"),
      });
      expect(read(GROK())).toBe(text);
    }
    expect(read(GROK_HOOKS())).toBe(hooks);
    install("grok", envAt(THEN), { force: true });
    expect(verify("grok", envAt(THEN)).status).toBe("ok");
  });

  test("grok: tables in comments are none, for an update and for an uninstall", () => {
    install("grok", envAt(THEN));
    const text = saveLater(GROK(), read(GROK()).replace(/^(?=.)/gm, "# "));
    rmSync(GROK_HOOKS());
    expect(update("grok", envAt(SINCE)).status).toBe("skipped");
    expect(uninstall("grok", envAt(SINCE)).removed_keys).toEqual([]);
    expect(read(GROK())).toBe(text);
  });

  test.each([{}, { theme: "dark" }])(
    "opencode: an uninstall takes our entries out of the old file too (beside them: %j)",
    (rest) => {
      const text = oldOpencodeFile(rest);
      install("opencode", envAt(THEN));
      put(OLD_OPENCODE(), text);
      const { copies = [], removed_keys } = uninstall("opencode", envAt(THEN));
      expect(copies.map(read)).toContain(text);
      expect(removed_keys).toContain(`mcpServers.${FULL}`);
      if (Object.keys(rest).length === 0) expect(existsSync(OLD_OPENCODE())).toBe(false);
      else expect(parsed(read(OLD_OPENCODE()))).toEqual({ ...rest, mcpServers: {} });
      expect(update("opencode", envAt(THEN)).status).toBe("skipped");
    },
  );

  test("opencode: with no other file than the old one as well", () => {
    oldOpencodeFile();
    expect(uninstallUnrecorded().removed_paths).toContain(OLD_OPENCODE());
    expect(update("opencode", envAt(THEN)).status).toBe("skipped");
  });
  const uninstallUnrecorded = () => {
    const opts = { dryRun: false, force: false, stdout: process.stdout, stderr: process.stderr };
    return defaultRegistry.get("opencode")!.uninstall(envAt(THEN), { ...opts, fromSnippet: true });
  };
});

describe("the file a record names", () => {
  test("aider: another file that holds a block of ours for another purpose is left", () => {
    install("aider", envAt(THEN));
    const block =
      "# >>> open-second-brain managed >>>\ndeny = true\n# <<< open-second-brain managed <<<\n";
    const other = at(".codex", "config.toml");
    put(other, block);
    record("aider", { config_path: other });
    const env = { ...envAt(THEN), cwd: place.home };
    update("aider", env, true);
    expect(read(other)).toBe(block);
  });

  test("aider: the recorded file is worked on while its block is ours", () => {
    const conf = at("team", "aider.yml");
    const env = envOf(place, THEN);
    install("aider", { ...env, env: { ...env.env, AIDER_CONFIG: conf } });
    const block = read(conf);
    saveLater(conf, block.replace(place.vault, join(place.home, "former")));
    forget(place.vault, "aider", "hash");
    expect(update("aider", env).status).toBe("applied");
    expect(read(conf)).toBe(block);
  });

  test("copilot: only its own file is written and checked", () => {
    const [host] = JSON_HOSTS.filter(({ target }) => target === "copilot-cli");
    install("copilot-cli", envAt(THEN));
    const other = at("other.json");
    const text = put(other, read(at(...host!.file)));
    record("copilot-cli", { config_path: other, fallback_file: other });
    expect(update("copilot-cli", envAt(SINCE)).status).toBe("applied");
    expect(read(other)).toBe(text);
    expect(verify("copilot-cli", envAt(SINCE)).details[0]).toContain(at(...host!.file));

    record("copilot-cli", { config_path: other, fallback_file: other });
    const { skipped } = uninstall("copilot-cli", envAt(SINCE));
    expect(read(other)).toBe(text);
    expect(skipped.map(([path]) => path)).toEqual([other]);
    expect(serversIn(at(...host!.file), host!.servers)).toEqual({});
  });

  test("aider: an uninstall takes away its own block and context file and no other", () => {
    install("aider", envAt(THEN));
    const [conf, notes] = [at(".codex", "config.toml"), at("notes.md")];
    const block =
      "# >>> open-second-brain managed >>>\ndeny = true\n# <<< open-second-brain managed <<<\n";
    put(conf, block);
    put(notes, "mine\n");
    record("aider", { config_path: conf, owned_paths: [notes] });
    const { skipped, removed_paths } = uninstall("aider", envAt(THEN));
    expect([read(conf), read(notes)]).toEqual([block, "mine\n"]);
    expect(skipped.map(([path]) => path)).toEqual([conf, notes]);
    expect(removed_paths).toEqual([join(place.vault, ".open-second-brain", "aider-context.md")]);
    expect(read(at(".aider.conf.yml"))).not.toContain("aider-context.md");
  });

  test("aider: an uninstall leaves the block of another brain in a file that is not recorded", () => {
    const second = { ...place, vault: join(dirname(place.vault), "second") };
    mkdirSync(join(second.vault, "Brain"), { recursive: true });
    const conf = at("team", "aider.yml");
    const env = envAt(THEN);
    install("aider", { ...env, env: { ...env.env, AIDER_CONFIG: conf } });
    put(conf, "model: one\n");
    install("aider", envOf(second, THEN));
    const theirs = read(at(".aider.conf.yml"));
    const { skipped } = uninstall("aider", env);
    expect(read(at(".aider.conf.yml"))).toBe(theirs);
    expect(skipped.map(([path]) => path)).toContain(at(".aider.conf.yml"));
  });

  test("aider: an uninstall leaves the block of a brain that took over the recorded file", () => {
    const second = { ...place, vault: join(dirname(place.vault), "second") };
    mkdirSync(join(second.vault, "Brain"), { recursive: true });
    install("aider", envAt(THEN));
    install("aider", envOf(second, THEN));
    const theirs = read(at(".aider.conf.yml"));
    expect(theirs).toContain(second.vault);
    uninstall("aider", envAt(THEN));
    expect(read(at(".aider.conf.yml"))).toBe(theirs);
  });

  test.skipIf(IS_WINDOWS)("pi: an uninstall takes away the recorded link to our skill", () => {
    const env = envAt(THEN);
    install("pi", { ...env, env: { ...env.env, PI_HOME: at("other-pi") } });
    const link = at("other-pi", "skills", "brain-memory");
    expect(uninstall("pi", env).removed_paths).toEqual([link]);
    expect(readdirSync(dirname(link))).toEqual([]);
  });

  test.skipIf(IS_WINDOWS)("pi: an uninstall takes away its own link and no other", () => {
    install("pi", envAt(THEN));
    const other = at("bin", "tool");
    mkdirSync(dirname(other), { recursive: true });
    symlinkSync(place.vault, other);
    record("pi", { owned_paths: [other] });
    const { skipped, removed_paths } = uninstall("pi", envAt(THEN));
    expect(lstatSync(other).isSymbolicLink()).toBe(true);
    expect(skipped.map(([path]) => path)).toEqual([other]);
    expect(removed_paths).toEqual([at(".pi", "skills", "brain-memory")]);
  });

  function record(target: string, over: Entry): void {
    const manifest = JSON.parse(read(manifestOf(place.vault))) as {
      installs: Record<string, Entry>;
    };
    Object.assign(manifest.installs[target]!, over);
    writeFileSync(manifestOf(place.vault), JSON.stringify(manifest));
  }
});

test.each([false, true])("a dry run refuses what the update refuses (forced: %p)", (force) => {
  const path = at(".cursor", "mcp.json");
  install("cursor", envAt(THEN));
  editServers(path, ["mcpServers"], (entries) => void (entries[FULL]!["command"] = "/mine"));
  const before = treeOf(place.home);
  const opts = { force, target: "cursor" as const };
  const [planned] = runUpdate(defaultRegistry, envAt(THEN), { ...opts, dryRun: true }).targets;
  expect(treeOf(place.home)).toEqual(before);
  const [real] = runUpdate(defaultRegistry, envAt(THEN), { ...opts, dryRun: false }).targets;
  expect(planned!.status).toBe(force ? "would-apply" : "error");
  if (!force) expect(planned).toEqual(real!);
});

describe("the skill folder of Pi", () => {
  const SKILL = () => at(".pi", "skills", "brain-memory");

  test.skipIf(IS_WINDOWS)(
    "a folder of the user is set aside where Pi looks for no skill, and named",
    () => {
      put(join(SKILL(), "SKILL.md"), "mine\n");
      const { copies } = install("pi", envAt(THEN), { force: true });
      expect(readdirSync(dirname(SKILL()))).toEqual(["brain-memory"]);
      expect(copies!.map((copy) => read(join(copy, "SKILL.md")))).toEqual(["mine\n"]);
      expect(dirname(copies![0]!)).toBe(at(".pi"));
    },
  );

  /** A folder of skills in the home of the user, of the package `name` if one is given. */
  function skillOf(folder: string, name?: string): string {
    if (name !== undefined) put(at(folder, "package.json"), JSON.stringify({ name }));
    put(at(folder, "skills", "brain-memory", "SKILL.md"), "mine\n");
    return at(folder, "skills", "brain-memory");
  }
  function link(to: string): string {
    rmSync(SKILL(), { force: true });
    mkdirSync(dirname(SKILL()), { recursive: true });
    symlinkSync(to, SKILL());
    return to;
  }
  const FOREIGN = [
    ["a folder of the user", () => skillOf("mine")],
    ["another package", () => skillOf("fork", "my-brain")],
    ["a folder that is away", () => at("usb", "my-skill")],
  ] as const;

  test.skipIf(IS_WINDOWS).each(FOREIGN)("a link to %s stays, and is named", (_name, target) => {
    const to = link(target());
    expect(update("pi", envAt(THEN)).status).toBe("skipped");
    expect(() => install("pi", envAt(THEN))).toThrow(to);
    install("pi", envAt(THEN), { force: true });
    expect(readlinkSync(SKILL())).not.toBe(to);
    link(to);
    expect(update("pi", envAt(THEN))).toMatchObject({
      kind: "user-modified-block",
      error: expect.stringContaining(to),
    });
    expect(uninstall("pi", envAt(THEN)).skipped).toEqual([[SKILL(), expect.stringContaining(to)]]);
    expect(readlinkSync(SKILL())).toBe(to);
  });

  test.skipIf(IS_WINDOWS).each([
    ["an earlier package of ours", () => skillOf("before", "open-second-brain")],
    ["one that is gone since", () => at("before", "skills", "brain-memory")],
  ])("a link to %s is written again", (_name, target) => {
    install("pi", envAt(THEN));
    const to = link(target());
    expect(update("pi", envAt(THEN)).status).toBe("applied");
    expect(readlinkSync(SKILL())).not.toBe(to);
  });

  test.skipIf(CHMOD_CANNOT_DENY)("an old link is replaced within its own folder", () => {
    install("pi", envAt(THEN));
    const to = link(at("before", "skills", "brain-memory"));
    lock(at(".pi"));
    expect(update("pi", envAt(THEN)).status).toBe("applied");
    expect(readlinkSync(SKILL())).not.toBe(to);
    expect(readdirSync(dirname(SKILL()))).toEqual(["brain-memory"]);
  });

  test.each([
    ["a folder", "SKILL.md"],
    ["a file", ""],
  ])("%s is named where it is when it cannot be put back, beside what failed first", (_n, part) => {
    put(join(SKILL(), part), "mine\n");
    const real = { ...fs };
    const refuse = () => {
      real.writeFileSync(SKILL(), "of another program");
      throw new Error("EPERM: operation not permitted, symlink");
    };
    mock.module("node:fs", () => ({ ...real, default: real, symlinkSync: refuse }));
    let failed: Partial<Error & { copies: string[] }> = {};
    try {
      install("pi", envAt(THEN), { force: true });
    } catch (exc) {
      failed = exc as typeof failed;
    } finally {
      mock.module("node:fs", () => real);
    }
    expect(failed.message).toContain("EPERM: operation not permitted, symlink");
    expect(failed.copies!.map((copy) => read(join(copy, part)))).toEqual(["mine\n"]);
    expect(failed.message).toContain(failed.copies![0]!);
    expect(read(SKILL())).toBe("of another program");
  });

  test("stays when no link can be made in its place", () => {
    put(join(SKILL(), "SKILL.md"), "mine\n");
    const real = { ...fs };
    const refuse = () => {
      throw new Error("EPERM: operation not permitted, symlink");
    };
    mock.module("node:fs", () => ({ ...real, default: real, symlinkSync: refuse }));
    try {
      expect(() => install("pi", envAt(THEN), { force: true })).toThrow("EPERM");
    } finally {
      mock.module("node:fs", () => real);
    }
    expect(read(join(SKILL(), "SKILL.md"))).toBe("mine\n");
    expect(readdirSync(at(".pi"))).toEqual(["skills"]);
  });
});
