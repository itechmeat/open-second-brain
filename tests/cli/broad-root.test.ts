/**
 * The commands that name a vault, a source or a project refuse a folder
 * that is no place for one, and write nothing; a brain that stands in one
 * already goes on working.
 *
 * The rule itself is held by `tests/core/broad-root.test.ts`. Here a folder
 * inside a key folder stands for all of them, since it needs no home
 * folder; the cases about the home folder run in a process of their own,
 * because `os.homedir()` is fixed when a process starts.
 */

import { beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve, win32 } from "node:path";

import { vaultFolder } from "../../src/cli/argparse.ts";
import { expandTilde } from "../../src/core/paths/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { runCli, type RunResult } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

// Some cases spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 2);

const mkTemp = tempDirs();
// Outside the folder the cases compare: a child keeps its transpiler cache there.
const cacheRoot = mkTemp("broad-root-cache-");

let root: string;
let home: string;
let keys: string;
let plain: string;
let configPath: string;
let env: Record<string, string>;

beforeEach(() => {
  root = mkTemp("broad-root-cli-");
  home = join(root, "home");
  keys = join(root, "elsewhere", ".ssh", "notes");
  plain = join(root, "plain");
  configPath = join(root, "config", "open-second-brain", "config.yaml");
  for (const folder of [home, keys, plain, join(root, "tmp")]) {
    mkdirSync(folder, { recursive: true });
  }
  env = {
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_DATA_HOME: join(root, "data"),
    XDG_STATE_HOME: join(root, "state"),
    XDG_CACHE_HOME: cacheRoot,
    LOCALAPPDATA: join(root, "local"),
    APPDATA: join(root, "roaming"),
    CLAUDE_CONFIG_DIR: join(root, "claude"),
    CODEX_HOME: join(root, "codex"),
    HERMES_HOME: join(root, "hermes"),
    OPEN_SECOND_BRAIN_CONFIG: configPath,
    OPEN_SECOND_BRAIN_STORE_ROOT: join(root, "store"),
    TMPDIR: join(root, "tmp"),
  };
});

function configure(vault: string): void {
  mkdirSync(join(root, "config", "open-second-brain"), { recursive: true });
  writeFileSync(configPath, `vault: ${JSON.stringify(vault)}\nagent_name: tester\n`);
}

/** Every file and folder below the root of the case, with the text of each file. */
function everything(): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      const text = entry.isFile() ? `: ${readFileSync(path, "utf8")}` : "";
      return `${relative(root, path)}${text}`;
    })
    .toSorted();
}

/** Run in this process, with a folder below the key folder as the one named. */
const run = (args: ReadonlyArray<string>): Promise<RunResult> => runCli([...args], { env });

/** Run in a process of its own, whose home folder is the one of the case. */
const runAtHome = (
  args: ReadonlyArray<string>,
  more: Record<string, string> = {},
): Promise<RunResult> =>
  runCli([...args], { env: { ...env, ...more }, stdin: "", subprocess: true });

/** The commands that choose and keep a vault, by the words before it. */
const CHOOSES_A_VAULT: ReadonlyArray<readonly [args: string[], code: number]> = [
  [["init"], 2],
  [["brain", "init"], 1],
];

/** Those that set up a host: they write into the home folder when nothing stops them. */
const SETS_UP_A_HOST: ReadonlyArray<string[]> = [
  ["install", "--target", "cursor", "--apply", "--yes"],
  ["bootstrap", "--target", "claude-code"],
  ["setup", "--target", "cursor", "--agent-name", "tester", "--timezone", "UTC"],
];

/** The commands that work on the vault named, and whether they say what it is. */
const WORKS_ON_A_VAULT: ReadonlyArray<readonly [args: string[], warns: boolean]> = [
  [["doctor"], true],
  [["onboarding"], true],
  [["search", "words"], true],
  [["search", "status"], true],
  [["tool-call", "second_brain_status"], true],
  [["brain", "doctor", "--json"], true],
  [["brain", "note", "words"], true],
  [["brain", "query", "--topic", "words"], true],
  [["brain", "source", "list"], true],
  [["mcp", "--probe"], true],
  [["mcp", "--probe", "--json"], true],
  [["status"], false],
  [["status", "--json"], false],
  [["secrets", "list"], false],
  [["secrets", "status", "NAME"], false],
  [["decision-model", "check"], false],
  [["dream", "status"], false],
  [["dream", "queue"], false],
  [["partner", "codegraph", "report"], false],
  [["install", "--check"], false],
  [["bootstrap", "--check", "--target", "claude-code"], false],
];

const WARNING =
  /^warning: .* and everything in it counts as notes; a folder of its own is better.*\n/gmu;

describe("a folder that is no vault", () => {
  test.each(CHOOSES_A_VAULT)("%j refuses it and writes nothing", async (args, code) => {
    const before = everything();
    const result = await run([...args, "--vault", keys]);
    expect(result.stderr).toContain("a folder inside one, and cannot be a vault");
    expect(result.stderr).not.toContain("warning:");
    expect(result.returncode).toBe(code);
    expect(everything()).toEqual(before);
  });

  test.each(SETS_UP_A_HOST.map((args) => [args]))("%j sets up no host for it", async (args) => {
    const before = everything();
    const result = await runAtHome([...args, "--vault", keys]);
    expect(result.stderr).toContain("a folder inside one, and cannot be a vault");
    expect(result.returncode).toBe(2);
    expect(everything()).toEqual(before);
  });

  // The other folder has a name of the same length, for the output that is set in columns.
  test.each(WORKS_ON_A_VAULT)("%j goes on as with any other folder", async (args, warns) => {
    const other = join(root, "elsewhere", "ssh-", "notes");
    mkdirSync(other, { recursive: true });
    const [broad, usual] = [
      await runAtHome([...args, "--vault", keys]),
      await runAtHome([...args, "--vault", other]),
    ];
    const plainly = (text: string): string =>
      text
        .replaceAll(JSON.stringify(keys).slice(1, -1), "<vault>")
        .replaceAll(JSON.stringify(other).slice(1, -1), "<vault>")
        .replaceAll(keys, "<vault>")
        .replaceAll(other, "<vault>")
        .replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/gu, "<time>");
    expect(broad.stderr.match(WARNING) ?? []).toHaveLength(warns ? 1 : 0);
    expect(plainly(broad.stderr.replace(WARNING, ""))).toBe(plainly(usual.stderr));
    expect(broad.returncode).toBe(usual.returncode);
    // The doctor has its own finding, and this tool answers with a digest of the path.
    const differs = args.includes("doctor") || args.includes("second_brain_status");
    if (!differs) expect(plainly(broad.stdout)).toBe(plainly(usual.stdout));
    if (args.includes("--json")) expect(() => JSON.parse(broad.stdout)).not.toThrow();
  });

  test("a profile does not take it, and one inside the home folder is taken", async () => {
    const before = everything();
    const result = await run(["vault", "profile", "create", "work", keys]);
    expect(result.stderr).toContain("cannot be a vault");
    expect(result.returncode).toBe(1);
    expect(everything()).toEqual(before);
    const inside = join(home, "notes");
    mkdirSync(inside);
    expect((await runAtHome(["vault", "profile", "create", "home", home])).stderr).toContain(
      "is your home folder and cannot be a vault",
    );
    expect((await runAtHome(["vault", "profile", "create", "work", inside])).returncode).toBe(0);
  });

  test("a source is not added from it", async () => {
    configure(plain);
    const before = everything();
    const result = await run(["brain", "source", "add", keys, "--alias", "other"]);
    expect(result.stderr).toContain("cannot be a source; name another folder, not one inside it");
    expect(result.returncode).toBe(1);
    expect(everything()).toEqual(before);
    expect((await run(["brain", "source", "add", home, "--alias", "other"])).returncode).toBe(0);
  });

  test("a project is linked neither from it nor to it", async () => {
    configure(plain);
    const project = join(root, "project");
    mkdirSync(project);
    const before = everything();
    const from = await run(["brain", "project", "link", keys]);
    expect(from.stderr).toContain("cannot be linked as a project");
    expect(from.returncode).toBe(1);
    const to = await run(["brain", "project", "link", project, "--vault", keys]);
    expect(to.stderr).toContain("cannot be a vault");
    expect(to.stderr).not.toContain("warning:");
    expect(to.returncode).toBe(1);
    expect(everything()).toEqual(before);
    expect((await run(["brain", "project", "link", project])).returncode).toBe(0);
  });

  test("the home folder is refused when no shell has expanded the tilde", async () => {
    const before = everything();
    for (const [verb, code] of [
      [["init"], 2],
      [["brain", "init"], 1],
    ] as const) {
      const result = await runCli([...verb, "--vault=~"], {
        env,
        cwd: plain,
        stdin: "",
        subprocess: true,
      });
      expect(result.stderr).toContain(`${home} is your home folder and cannot be a vault`);
      expect(result.returncode).toBe(code);
    }
    expect(everything()).toEqual(before);
  });

  test("a tilde no shell has expanded names the same folder to the check and to the command", async () => {
    const from = (args: ReadonlyArray<string>): Promise<RunResult> =>
      runCli([...args], { env, cwd: plain, stdin: "", subprocess: true });
    const kept = (): string => /^vault: (.*)$/mu.exec(readFileSync(configPath, "utf8"))![1]!;
    const slashed = (path: string): string => path.replaceAll("\\", "/");
    expect((await from(["init", "--vault=~/notes"])).returncode).toBe(0);
    expect(kept()).toContain(slashed(join(home, "notes")));
    // A vault in use stays where it is.
    configure(home);
    expect((await from(["init", "--vault=~"])).returncode).toBe(0);
    expect(kept().replaceAll('"', "")).toBe(slashed(home));
    expect(readdirSync(plain)).toEqual([]);
  });

  test("the parser reads a tilde as the core does", () => {
    for (const given of [
      "~",
      "~/a b",
      "~/",
      "~a",
      "a/~",
      "./~",
      "~\\a",
      "/x",
      "C:\\x",
      " notes ",
    ]) {
      const folder = expandTilde(given, process.platform, homedir());
      expect([given, vaultFolder(given)]).toEqual([
        given,
        win32.isAbsolute(folder) ? folder : resolve(folder),
      ]);
    }
  });

  test("white space before a full path is not part of it, and before a relative name it is", () => {
    const full = join(root, "notes");
    for (const space of [" ", "\t", "  "]) {
      expect(vaultFolder(space + full)).toBe(resolve(full));
      // The white space behind it is, as it is without any before it.
      expect(vaultFolder(`${space}${full} `)).toBe(resolve(`${full} `));
      expect(vaultFolder(`${space}notes `)).toBe(resolve(`${space}notes `));
    }
  });

  test("a link that fails puts the earlier one back and names its own cause", async () => {
    configure(plain);
    const project = join(root, "project");
    mkdirSync(project);
    // The home folder is in use by the registry alone, and the registry breaks.
    const registry = join(root, "config", "open-second-brain", "projects.json");
    writeFileSync(registry, JSON.stringify({ projects: { [project]: { vault: home } } }));
    expect(
      (await runAtHome(["brain", "project", "link", project, "--vault", home])).returncode,
    ).toBe(0);
    const pointer = join(project, ".o2b-vault.json");
    const linked = readFileSync(pointer, "utf8");
    writeFileSync(registry, "{ broken");
    const result = await runAtHome(["brain", "project", "link", project, "--vault", plain]);
    expect(result.stderr).toContain("projects.json");
    expect(result.stderr).not.toContain("home folder");
    expect(result.returncode).toBe(1);
    expect(readFileSync(pointer, "utf8")).toBe(linked);
    // A pointer that names no vault is the user's file all the same.
    const mine = Buffer.from([0x7b, 0xe9, 0xff]);
    writeFileSync(pointer, mine);
    const again = await runAtHome(["brain", "project", "link", project, "--vault", plain]);
    expect(again.returncode).toBe(1);
    expect(readFileSync(pointer)).toEqual(mine);
  });

  test("a command with a parser of its own reads the tilde too", async () => {
    const memory = join(root, "memory");
    mkdirSync(memory);
    mkdirSync(join(home, "notes", "Brain"), { recursive: true });
    const result = await runCli(
      ["brain", "import-claude-memory", "--vault", "~", "--memory", memory],
      { env, cwd: plain, stdin: "", subprocess: true },
    );
    expect(result.stderr).toContain(`warning: ${home} is your home folder`);
    expect(readdirSync(plain)).toEqual([]);
  });

  test("the home folder is refused by name and through a link", async () => {
    const link = join(root, "link");
    symlinkSync(home, link, "junction");
    const before = everything();
    const named = await runAtHome(["init", "--vault", home]);
    expect(named.stderr).toContain("is your home folder and cannot be a vault");
    expect(named.stderr).toContain(join(home, "Brain-vault"));
    expect(named.returncode).toBe(2);
    const linked = await runAtHome(["init", "--vault", link]);
    expect(linked.stderr).toContain("leads to your home folder and cannot be a vault");
    expect(linked.returncode).toBe(2);
    expect(everything()).toEqual(before);
    const inside = await runAtHome(["init", "--vault", join(home, "Brain-vault")]);
    expect(inside.stderr).not.toContain("cannot be a vault");
    expect(inside.returncode).toBe(0);
  });
});

describe("a brain that stands in such a folder", () => {
  /**
   * The setup nothing on disk tells of: the brain is a store outside the
   * vault, and the host starts the server with the home folder named.
   */
  test("a store elsewhere: the server and a note go on, with one line of warning", async () => {
    expect((await runAtHome(["init", "--agent-name", "tester"])).returncode).toBe(0);
    // Windows itself makes AppData in the home folder of a program it starts.
    const made = readdirSync(home).filter((name) => !(IS_WINDOWS && name === "AppData"));
    expect(made).toEqual([]);
    const oneWarning = (result: RunResult): void => {
      expect(result.stderr.match(WARNING)).toHaveLength(1);
      expect(result.stderr).toContain(`warning: ${home} is your home folder`);
      expect(result.stderr).toContain(join(home, "Brain-vault"));
      expect(result.returncode).toBe(0);
    };
    const probe = await runAtHome(["mcp", "--probe", "--json", "--vault", home]);
    oneWarning(probe);
    expect(JSON.parse(probe.stdout)).toMatchObject({ ok: true, vault: home });
    const hello = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "tester", version: "1" },
      },
    });
    const served = await runCli(["mcp", "--vault", home], { env, stdin: `${hello}\n` });
    oneWarning(served);
    for (const line of served.stdout.trim().split("\n")) {
      expect(JSON.parse(line)).toMatchObject({ jsonrpc: "2.0" });
    }
    oneWarning(await runAtHome(["brain", "note", "words", "--vault", home]));
  });

  test("a server entry that names it still starts, by its store and by its Brain folder", async () => {
    for (const sign of [".open-second-brain-store", "Brain"]) {
      const vault = join(keys, sign === "Brain" ? "old" : "new");
      mkdirSync(join(vault, sign), { recursive: true });
      const result = await run(["mcp", "--probe", "--vault", vault]);
      expect(result.stderr).toBe("");
      expect(result.returncode).toBe(0);
    }
  });

  test("a vault of the configuration is served, named or not", async () => {
    configure(home);
    expect((await runAtHome(["status"])).returncode).toBe(0);
    expect((await runAtHome(["mcp", "--probe"])).returncode).toBe(0);
    expect((await runAtHome(["mcp", "--probe", "--vault", home])).returncode).toBe(0);
    expect((await runAtHome(["brain", "doctor"])).stdout).toContain("vault-root-broad");
  });

  test("a vault of the environment is served, named or not", async () => {
    const more = { VAULT_DIR: home };
    expect((await runAtHome(["mcp", "--probe"], more)).returncode).toBe(0);
    expect((await runAtHome(["mcp", "--probe", "--vault", home], more)).returncode).toBe(0);
  });

  test("a token for a server that runs on such a folder is minted, with one line of warning", async () => {
    expect((await runAtHome(["init", "--agent-name", "tester"])).returncode).toBe(0);
    // The owner's command asks no terminal of a brain that says it is one for trials.
    appendFileSync(configPath, "scratch_brain: true\n");
    const minted = await runAtHome(["mcp", "token", "mint", "--agent", "tester", "--vault", keys]);
    expect(minted.stderr.match(WARNING) ?? []).toHaveLength(1);
    expect(minted.stderr.replace(WARNING, "")).toBe("");
    expect(minted.returncode).toBe(0);
    expect(minted.stdout).toContain("minted for agent");
  });

  test("what removes and what ends a token is not refused", async () => {
    for (const args of [
      ["uninstall", "--target", "cursor"],
      ["bootstrap", "--remove", "claude-code"],
      ["mcp", "token", "list"],
      ["mcp", "token", "revoke", "x"],
    ]) {
      expect((await runAtHome([...args, "--vault", keys])).stderr).not.toContain(
        "cannot be a vault",
      );
    }
  });
});
