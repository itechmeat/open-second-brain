/**
 * The connections of the recorded hosts, each file as its host keeps it and
 * a small server (`fixtures/wire-server.ts`) behind the entries: what is
 * started, against which names it is held, and what is said of an entry that
 * is not started. The readiness report shows the same results.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

import { openInstall, type ExpectedTools } from "../../../src/core/install/index.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import {
  CONNECTION_CHECK_ENV,
  processAlive,
  processDirsEnv,
  restrictToOwner,
} from "../../../src/core/runtime/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { markedProcesses, PROCESS_MARK_ENV } from "../../helpers/process-mark.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { standInServer } from "../../helpers/stand-in-server.ts";
import type { WireServerScript } from "./fixtures/wire-server.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const {
  CONNECTION_STATUS,
  READINESS_STATUS,
  checkConnections,
  connectionDeadline,
  manifestPath,
  runReadinessProbes,
} = await openInstall().groups("connection", "environment", "readiness");
type ReadinessOptions = Parameters<typeof runReadinessProbes>[0];

const SERVER = join(import.meta.dir, "fixtures", "wire-server.ts");
const FULL = "open-second-brain";
const WRITER = "open-second-brain-writer";
const TOOLS = ["brain_context", "brain_note", "brain_search"];
/** Long enough for a cold start of the small server on a loaded machine. */
const PATIENT_MS = 30_000;

let root: string;
let vault: string;
let home: string;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "o2b-connections-")));
  [vault, home] = [join(root, "vault"), join(root, "home")];
  mkdirSync(vault);
  mkdirSync(home);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** The arguments with which this runtime is the small server. */
const serving = (script: WireServerScript): string[] => [SERVER, JSON.stringify(script)];

/** The file each host reads, below the home folder. */
const HOST_FILES: Readonly<Record<string, ReadonlyArray<string>>> = {
  aider: [".aider.conf.yml"],
  codex: [".codex", "config.toml"],
  "copilot-cli": [".config", "github-copilot", "mcp.json"],
  cursor: [".cursor", "mcp.json"],
  "gemini-cli": [".gemini", "settings.json"],
  grok: [".grok", "config.toml"],
  kiro: [".kiro", "settings.json"],
  opencode: [".config", "opencode", "opencode.json"],
};
const hostFile = (target: string): string => join(home, ...HOST_FILES[target]!);

/** The caller's environment without the variables that move the folder of a host. */
const HOST_ENV: Readonly<Record<string, string | undefined>> = {
  ...process.env,
  XDG_CONFIG_HOME: undefined,
  CODEX_HOME: undefined,
  GROK_HOME: undefined,
};

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Record each host with the text of its file, or with none; `at` is the path of every record. */
function record(files: Readonly<Record<string, string | null>>, at?: string): void {
  const installs = Object.entries(files).map(([target, text]) => {
    if (text !== null) put(hostFile(target), text);
    const path = at ?? (text === null ? null : hostFile(target));
    return [
      target,
      { target, applied_at: "2026-01-01", operation: "json-merge", config_path: path },
    ];
  });
  put(
    manifestPath(vault),
    JSON.stringify({ schema_version: 1, installs: Object.fromEntries(installs) }),
  );
}

const mcpServers = (entries: Readonly<Record<string, unknown>>): string =>
  JSON.stringify({ mcpServers: entries });

const check = (
  expectedTools: ExpectedTools,
  targets?: ReadonlyArray<string>,
  env: Readonly<Record<string, string | undefined>> = HOST_ENV,
) =>
  checkConnections({
    vault,
    ...(targets && { targets }),
    env,
    home,
    deadlineMs: connectionDeadline(PATIENT_MS),
    expectedTools,
  });

const everyTool: ExpectedTools = async () => TOOLS;

/** The caller's environment in which `o2b` is the small server of `script`. */
const ours = (script: WireServerScript): Readonly<Record<string, string | undefined>> => ({
  ...HOST_ENV,
  PATH: [standInServer(join(root, "bin"), script), process.env["PATH"] ?? ""].join(delimiter),
});

describe("the connections of the recorded hosts", () => {
  test("each entry is started as its host's file states it, once every name is known", async () => {
    const seen = (name: string) => join(root, `${name}.json`);
    const script = (name: string): WireServerScript => ({
      pages: [TOOLS],
      started: { file: seen(name), names: ["OF_THE_ENTRY", CONNECTION_CHECK_ENV] },
    });
    const command = process.execPath;
    const env = { OF_THE_ENTRY: "yes" };
    record({
      cursor: mcpServers({ [FULL]: { command, args: serving(script("cursor")), env } }),
      opencode: JSON.stringify({
        mcp: { [FULL]: { command: [command, ...serving(script("opencode"))], environment: env } },
      }),
      codex:
        `[mcp_servers.${FULL}]\ncommand = ${JSON.stringify(command)}\n` +
        `args = ${JSON.stringify(serving(script("codex")))}\nenv = { OF_THE_ENTRY = "yes" }\n`,
    });
    const hosts = ["cursor", "opencode", "codex"];
    const asked: Array<{ args: ReadonlyArray<string>; entry: string | undefined }> = [];
    const results = await check(async (args, given) => {
      expect(hosts.filter((host) => existsSync(seen(host)))).toEqual([]);
      asked.push({ args, entry: given["OF_THE_ENTRY"] });
      return TOOLS;
    });
    expect(results.map(({ target, entry, status }) => [target, entry, status])).toEqual(
      hosts.map((host) => [host, FULL, CONNECTION_STATUS.passed]),
    );
    for (const host of hosts) {
      expect(JSON.parse(readFileSync(seen(host), "utf8"))).toEqual({
        cwd: home,
        env: { OF_THE_ENTRY: "yes", [CONNECTION_CHECK_ENV]: "1" },
      });
    }
    // The command is none of ours: its names are those of a start without
    // arguments, under the variables of the entry, and the result says so.
    expect(asked).toEqual(hosts.map(() => ({ args: [], entry: "yes" })));
    for (const { detail } of results) expect(detail).toContain("without arguments");
  });

  test("a file the environment of the caller moves is read where the host reads it", async () => {
    const moved = join(root, "moved");
    const args = JSON.stringify(serving({ pages: [TOOLS] }));
    const command = JSON.stringify(process.execPath);
    record({ codex: null }, hostFile("codex"));
    put(
      join(moved, "config.toml"),
      `[mcp_servers.${FULL}]\ncommand = ${command}\nargs = ${args}\n`,
    );
    const results = await check(everyTool, undefined, { ...HOST_ENV, CODEX_HOME: moved });
    expect(results).toMatchObject([{ entry: FULL, status: CONNECTION_STATUS.passed }]);
  });

  test("a missing tool fails its entry alone", async () => {
    const other = { command: process.execPath, args: serving({ pages: [TOOLS] }) };
    record({
      cursor: mcpServers({ [FULL]: { command: "o2b", args: ["mcp"] }, [WRITER]: other }),
    });
    const [full, writer] = await check(everyTool, undefined, ours({ pages: [TOOLS.slice(0, 2)] }));
    expect(full).toMatchObject({ entry: FULL, status: CONNECTION_STATUS.failed });
    expect(full!.detail).toContain("brain_search");
    expect(writer).toMatchObject({ entry: WRITER, status: CONNECTION_STATUS.passed });
  });

  test("an error of the check fails its entry alone, and an operation the caller left out ends it", async () => {
    const entry = { command: process.execPath, args: serving({ pages: [TOOLS] }) };
    record({
      cursor: mcpServers({ [FULL]: { ...entry, env: { OF_THE_ENTRY: "broken" } } }),
      kiro: mcpServers({ [FULL]: entry }),
    });
    const refusing =
      (error: Error): ExpectedTools =>
      async (_, env) => {
        if (env["OF_THE_ENTRY"] === "broken") throw error;
        return TOOLS;
      };
    expect(await check(refusing(new Error("no such list")))).toMatchObject([
      {
        target: "cursor",
        entry: FULL,
        status: CONNECTION_STATUS.failed,
        detail: "the check broke off: no such list",
      },
      { target: "kiro", entry: FULL, status: CONNECTION_STATUS.passed },
    ]);
    const missing = new MissingOperationError("no names given");
    await expect(check(refusing(missing))).rejects.toBe(missing);
  });

  test("a missing name proves nothing where the names are a guess, and why they are one is told", async () => {
    const few: WireServerScript = { pages: [TOOLS.slice(0, 2)] };
    record({
      cursor: mcpServers({
        [FULL]: { command: process.execPath, args: serving(few) },
        [WRITER]: { command: "o2b", args: ["mcp", "--of-another-version"] },
      }),
    });
    const [other, refused] = await check(
      async (args) => (args.length === 0 ? TOOLS : null),
      undefined,
      ours(few),
    );
    for (const result of [other, refused]) {
      expect(result).toMatchObject({ status: CONNECTION_STATUS.notChecked });
      expect(result!.detail).toContain("does not list brain_search");
    }
    expect(other!.detail).toContain("another command");
    expect(refused!.detail).toContain("refuses the arguments");
    expect(refused!.detail).not.toContain("another command");
  });

  test("the folder of an entry is followed where the host has that key", async () => {
    const seen = join(root, "seen.json");
    const args = serving({ pages: [TOOLS], started: { file: seen, names: [] } });
    const entry = { command: process.execPath, args, cwd: vault };
    const asked: string[] = [];
    const inFolder = async (
      target: string,
      text = mcpServers({ [FULL]: entry }),
    ): Promise<string> => {
      record({ [target]: text });
      const results = await check(async (_, __, cwd) => {
        asked.push(cwd);
        return TOOLS;
      });
      expect(results).toMatchObject([{ status: CONNECTION_STATUS.passed }]);
      return (JSON.parse(readFileSync(seen, "utf8")) as { cwd: string }).cwd;
    };
    const lines = Object.entries(entry).map(
      ([key, value]) => `${key} = ${JSON.stringify(value)}\n`,
    );
    const table = `[mcp_servers.${FULL}]\n${lines.join("")}`;
    expect([
      await inFolder("gemini-cli"),
      await inFolder("codex", table),
      await inFolder("kiro"),
    ]).toEqual([vault, vault, home]);
    expect(asked).toEqual([vault, vault, home]);
  });

  test("time that was over before the start is no silence of the server", async () => {
    const file = join(root, "started");
    const args = serving({ pages: [TOOLS], started: { file, names: [] } });
    record({ cursor: mcpServers({ [FULL]: { command: process.execPath, args } }) });
    const [result] = await checkConnections({
      vault,
      env: HOST_ENV,
      home,
      deadlineMs: Date.now(),
      expectedTools: everyTool,
    });
    expect(result).toMatchObject({ entry: FULL, status: CONNECTION_STATUS.notChecked });
    expect(result!.detail).toContain("time");
    expect(existsSync(file)).toBe(false);
  });

  test("a server this version has no names for is not passed", async () => {
    record({
      cursor: mcpServers({
        [FULL]: { command: process.execPath, args: serving({ pages: [TOOLS] }) },
      }),
    });
    const [result] = await check(async () => null);
    expect(result).toMatchObject({ entry: FULL, status: CONNECTION_STATUS.notChecked });
    expect(result!.detail).toContain("not compared");
  });

  test("what cannot be tried is not checked, with the reason, and nothing is started", async () => {
    const started = join(root, "started");
    const args = serving({ started: { file: started, names: [] } });
    record({
      kiro: mcpServers({ [FULL]: { command: process.execPath, args, disabled: true } }),
      codex: `[mcp_servers.${FULL}]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify(args)}\nenabled = false\n`,
      cursor: mcpServers({ [FULL]: { url: "http://127.0.0.1:9/mcp" }, [WRITER]: { command: 7 } }),
      aider: "read:\n  - notes.md\n",
      "copilot-cli": null,
    });
    const results = await check(everyTool, [
      "kiro",
      "codex",
      "cursor",
      "aider",
      "copilot-cli",
      "grok",
    ]);
    expect(results.map(({ status }) => status)).toEqual(
      results.map(() => CONNECTION_STATUS.notChecked),
    );
    expect(results.map(({ target, entry }) => [target, entry])).toEqual([
      ["kiro", FULL],
      ["codex", FULL],
      ["cursor", FULL],
      ["cursor", WRITER],
      ["aider", null],
      ["copilot-cli", null],
      ["grok", null],
    ]);
    const reasons = ["switched off", "switched off", "address", "command", "no entry", "no entry"];
    reasons.push("recorded");
    results.forEach(({ detail }, at) => expect(detail).toContain(reasons[at]!));
    expect(existsSync(started)).toBe(false);
  });
});

describe("the file that is read", () => {
  /** An entry of ours in the form of `target` that leaves `file` behind when it is started. */
  const leaving = (target: string, file: string): string => {
    const command = process.execPath;
    const args = serving({ pages: [TOOLS], started: { file, names: [] } });
    if (target === "opencode") {
      return JSON.stringify({ mcp: { [FULL]: { command: [command, ...args] } } });
    }
    return target === "codex" || target === "grok"
      ? `[mcp_servers.${FULL}]\ncommand = ${JSON.stringify(command)}\nargs = ${JSON.stringify(args)}\n`
      : mcpServers({ [FULL]: { command, args } });
  };
  const WITH_FILE = ["codex", "copilot-cli", "cursor", "gemini-cli", "grok", "kiro", "opencode"];

  test.each(WITH_FILE)("%s: its own, whatever path the record holds", async (target) => {
    const [own, other] = [join(root, "own"), join(root, "other")];
    const elsewhere = join(root, "elsewhere.conf");
    put(elsewhere, leaving(target, other));
    record({ [target]: null }, elsewhere);
    expect(await check(everyTool)).toMatchObject([
      { target, entry: null, status: CONNECTION_STATUS.notChecked },
    ]);
    record({ [target]: leaving(target, own) }, elsewhere);
    expect(await check(everyTool)).toMatchObject([
      { target, entry: FULL, status: CONNECTION_STATUS.passed },
    ]);
    expect([own, other].map((file) => existsSync(file))).toEqual([true, false]);
  });

  test.each(["aider", "generic", "pi"])("%s has none, and nothing is started", async (target) => {
    const other = join(root, "other");
    const elsewhere = join(root, "elsewhere.conf");
    put(elsewhere, leaving(target, other));
    record({ [target]: null }, elsewhere);
    const [result] = await check(everyTool);
    expect(result).toMatchObject({ entry: null, status: CONNECTION_STATUS.notChecked });
    expect(result!.detail).toContain("no entry");
    expect(existsSync(other)).toBe(false);
  });
});

/**
 * Record `target` with a file that holds `text` and look at its entry with an
 * empty search path, where no program is found: what the check asks the names
 * for, and what it says.
 */
async function lookAt(target: string, text: string) {
  record({ [target]: text });
  const asked: Array<{ args: ReadonlyArray<string>; env: Readonly<Record<string, string>> }> = [];
  const results = await check(
    async (args, env) => {
      asked.push({ args, env });
      return TOOLS;
    },
    undefined,
    {},
  );
  return { asked, results };
}

/** `entry` as our only one, under the keys of `path`. */
const under = (path: ReadonlyArray<string>, entry: unknown): string =>
  JSON.stringify(
    path.toReversed().reduce<unknown>((inner, key) => ({ [key]: inner }), { [FULL]: entry }),
  );

describe("what the file of a host says", () => {
  const ENV = { OF_THE_ENTRY: "yes" };
  const PLAIN = { command: "o2b", args: ["mcp", "--writer-only"], env: ENV };
  const LISTED = { command: ["o2b", "mcp", "--writer-only"], environment: ENV };
  const HEADER = `[mcp_servers.${FULL}]\n`;

  test.each<[string, string, string]>([
    ["a command with its arguments", "cursor", under(["mcpServers"], PLAIN)],
    ["behind a byte order mark", "cursor", `\uFEFF${under(["mcpServers"], PLAIN)}`],
    ["one list, and `environment`", "opencode", under(["mcp"], LISTED)],
    ["a map of servers and a comment", "opencode", `// mine\n${under(["mcp", "servers"], LISTED)}`],
    [
      "a table, its variables on a line",
      "codex",
      `${HEADER}command = "o2b"\nargs = ["mcp", "--writer-only"]\nenv = { OF_THE_ENTRY = "yes" }\n`,
    ],
    [
      "a table, its variables in another, between single quotes",
      "grok",
      `${HEADER}command = 'o2b'\nargs = [\n  'mcp',\n  '--writer-only',\n]\n\n` +
        `[mcp_servers.${FULL}.env]\nOF_THE_ENTRY = 'yes'\n`,
    ],
  ])("%s", async (_, target, text) => {
    const { asked, results } = await lookAt(target, text);
    expect(asked).toEqual([
      { args: ["--writer-only"], env: { ...ENV, [CONNECTION_CHECK_ENV]: "1" } },
    ]);
    expect(results).toMatchObject([{ target, entry: FULL, status: CONNECTION_STATUS.notFound }]);
    expect(results[0]!.detail).toContain("o2b was not found");
  });

  test("the map of opencode counts alone beside old copies", async () => {
    const old = { command: ["old"] };
    const text = JSON.stringify({
      mcp: { [FULL]: old, servers: { [FULL]: { command: ["new"] } } },
    });
    const { results } = await lookAt("opencode", text);
    expect(results.map(({ detail }) => detail)).toEqual([expect.stringContaining("new")]);
  });

  test.each<[string, string, string]>([
    ["httpUrl", under(["mcpServers"], { httpUrl: "http://127.0.0.1:9/mcp" }), "address"],
    ["serverUrl", under(["mcpServers"], { serverUrl: "http://127.0.0.1:9/mcp" }), "address"],
    ["url in a table", `${HEADER}url = "http://127.0.0.1:9/mcp"\n`, "address"],
    ["no object", under(["mcpServers"], "o2b mcp"), "names no command"],
    ["an empty list", under(["mcp"], { command: [] }), "command is no text"],
    ["arguments as one text", under(["mcpServers"], { ...PLAIN, args: "mcp" }), "arguments"],
    ["a number as a variable", under(["mcpServers"], { ...PLAIN, env: { A: 1 } }), "environment"],
    ["broken JSON", `// mine\n${under(["mcpServers"], PLAIN).slice(0, -1)}`, "no valid JSON"],
    ["broken TOML", `${HEADER}command = "o2b\n`, "TOML"],
    ["servers of others", under(["mcpServers"], PLAIN).replace(FULL, "another"), "no server"],
  ])("no command to start: %s", async (_, text, named) => {
    const { asked, results } = await lookAt("cursor", text);
    expect(asked).toEqual([]);
    expect(results).toMatchObject([{ status: CONNECTION_STATUS.notChecked }]);
    expect(results[0]!.detail).toContain(named);
  });

  test.each<[string, string, string, string]>([
    ["the command", "cursor", under(["mcpServers"], { command: "${userHome}/o2b" }), "command"],
    [
      "an argument",
      "opencode",
      under(["mcp"], { command: ["o2b", "mcp", "--vault", "{env:HOME}/v"] }),
      "arguments",
    ],
    [
      "a variable that is another one",
      "gemini-cli",
      under(["mcpServers"], { ...PLAIN, env: { OF_THE_ENTRY: "$HOME/config.yaml" } }),
      "OF_THE_ENTRY",
    ],
    [
      "a part of an argument",
      "gemini-cli",
      under(["mcpServers"], { ...PLAIN, args: ["mcp", "--config=$HOME/config.yaml"] }),
      "arguments",
    ],
    [
      "the search path behind another folder",
      "gemini-cli",
      under(["mcpServers"], { ...PLAIN, env: { PATH: "/opt/bin:$PATH" } }),
      "PATH",
    ],
    [
      "the search path before another folder",
      "gemini-cli",
      under(["mcpServers"], { ...PLAIN, env: { PATH: "$PATH;/opt/bin" } }),
      "PATH",
    ],
    [
      "a folder inside a path",
      "gemini-cli",
      under(["mcpServers"], { ...PLAIN, args: ["mcp", "--config", "/data/$USER/config.yaml"] }),
      "arguments",
    ],
    [
      "the text of a file",
      "opencode",
      under(["mcp"], { ...LISTED, environment: { OF_THE_ENTRY: "{file:~/x}" } }),
      "OF_THE_ENTRY",
    ],
    [
      "the folder",
      "gemini-cli",
      under(["mcpServers"], { ...PLAIN, cwd: "${workspaceFolder}" }),
      "folder",
    ],
    [
      "a file of variables",
      "cursor",
      under(["mcpServers"], { ...PLAIN, envFile: "/x/.env" }),
      "envFile",
    ],
  ])("not started, the host fills it in: %s", async (_, target, text, named) => {
    const { asked, results } = await lookAt(target, text);
    expect(asked).toEqual([]);
    expect(results).toMatchObject([{ entry: FULL, status: CONNECTION_STATUS.notChecked }]);
    expect(results[0]!.detail).toContain(named);
    expect(results[0]!.detail).not.toContain("$HOME");
  });

  test("a sign that fills nothing in stands as it is", async () => {
    const env = { OF_THE_ENTRY: "pa$$w0rd {x} $5" };
    expect((await lookAt("cursor", under(["mcpServers"], { ...PLAIN, env }))).asked).toHaveLength(
      1,
    );
  });

  test("a switch counts only for a host that has it", async () => {
    const off = under(["mcpServers"], { ...PLAIN, disabled: true });
    expect((await lookAt("kiro", off)).asked).toEqual([]);
    expect((await lookAt("cursor", off)).asked).toHaveLength(1);
  });

  test.each<[string, string, ReadonlyArray<string>, ReadonlyArray<string>]>([
    ["a path", "/absent/bin/o2b", ["mcp"], []],
    ["the Windows form", "C:\\absent\\cmd.exe", ["/d", "/c", "o2b", "mcp", "--x"], ["--x"]],
    ["Bun on the package", "/absent/bun", ["run", "--config=/x", "/p/bin/o2b.js", "mcp"], []],
    [
      "Bun on a checkout",
      "C:\\absent\\bun.exe",
      ["run", "C:\\p\\src\\cli\\main.ts", "mcp", "--x"],
      ["--x"],
    ],
    ["a program made of it", "C:\\absent\\o2b.exe", ["mcp", "--x"], ["--x"]],
    ["a script around it", "/absent/start-o2b.sh", ["mcp", "--x"], []],
    ["another verb", "/absent/o2b", ["status", "--x"], []],
    ["the name of the server alone", "o2b-mcp", ["--x"], ["--x"]],
    ["it in the Windows form", "cmd", ["/d", "/c", "o2b-mcp", "--x"], ["--x"]],
    ["Bun on it", "/absent/bun", ["run", "/p/bin/o2b-mcp.js", "--x"], ["--x"]],
    ["Bun on another file", "/absent/bun", ["run", "/p/server.ts", "mcp", "--x"], []],
  ])("the arguments of the server behind %s", async (_, command, words, own) => {
    const { asked } = await lookAt("cursor", mcpServers({ [FULL]: { command, args: words } }));
    expect(asked.map(({ args }) => args)).toEqual([own]);
  });
});

describe("the readiness probe", () => {
  const options = (over: Partial<ReadinessOptions> = {}): ReadinessOptions => ({
    configPath: join(root, "config.yaml"),
    vault,
    home,
    env: HOST_ENV,
    searchOperations,
    platformDirsEnv: processDirsEnv(),
    protectToOwner: restrictToOwner,
    perCheckTimeoutMs: PATIENT_MS,
    clientVersionRunner: async () => ({ exitCode: 0, stdout: "" }),
    expectedTools: everyTool,
    ...over,
  });
  const probed = async (over: Partial<ReadinessOptions> = {}) =>
    (await runReadinessProbes(options(over))).probes.find(({ name }) => name === "connections")!;
  const cursor = (script: WireServerScript): string =>
    mcpServers({ [FULL]: { command: process.execPath, args: serving(script) } });
  const BARE = mcpServers({ [FULL]: { command: "o2b-no-such-program", args: ["mcp"] } });
  const ABSENT = mcpServers({ [FULL]: { command: "/absent/o2b", args: ["mcp"] } });

  test.each<[string, Record<string, string | null>, string, string]>([
    ["every tool", { cursor: cursor({ pages: [TOOLS] }) }, READINESS_STATUS.pass, "3 tools"],
    [
      "a wrapper with a tool less",
      { cursor: cursor({ pages: [["brain_note"]] }) },
      "skipped",
      "brain_search",
    ],
    ["a name that is not found here", { cursor: BARE }, READINESS_STATUS.unknown, "not found"],
    ["a path that is not there", { cursor: ABSENT }, READINESS_STATUS.fail, "not found"],
    [
      "one failed beside one not tried",
      { cursor: cursor({ exit: 3 }), kiro: null },
      READINESS_STATUS.fail,
      "exit code 3",
    ],
    ["nothing to try", { kiro: null }, READINESS_STATUS.skipped, "not checked"],
    ["no recorded host", {}, READINESS_STATUS.skipped, "no installs"],
  ])("%s", async (_, files, status, named) => {
    record(files);
    const verdict = await probed();
    expect(verdict.status as string).toBe(status);
    expect(verdict.detail).toContain(named);
  });

  test("a tool less fails", async () => {
    record({ cursor: mcpServers({ [FULL]: { command: "o2b", args: ["mcp"] } }) });
    const verdict = await probed({ env: ours({ pages: [["brain_note"]] }) });
    expect(verdict).toMatchObject({ status: READINESS_STATUS.fail });
    expect(verdict.detail).toContain("brain_search");
  });

  test("silence is unknown inside the limit of the report, and no process is left", async () => {
    const pids = join(root, "pids");
    record({ cursor: cursor({ silentFrom: "tools/list", lingerPidFile: pids, stubborn: true }) });
    const env = { ...HOST_ENV, [PROCESS_MARK_ENV]: root };
    const verdict = await probed({ env, perCheckTimeoutMs: 10_000 });
    expect(verdict.status).toBe(READINESS_STATUS.unknown);
    // Its own words and not those of the cutoff around it.
    expect(verdict.detail).toMatch(/no answer to (initialize|tools\/list)/);
    expect(markedProcesses(root)).toEqual([]);
    // A start slower than the limit is ended before it wrote anything.
    if (!existsSync(pids)) return;
    const running = readFileSync(pids, "utf8").split(" ").map(Number);
    expect(running).toHaveLength(2);
    expect(running.filter((pid) => processAlive(pid))).toEqual([]);
  });

  test("a recorded host without the names of this version is refused by name", async () => {
    record({ cursor: cursor({ pages: [TOOLS] }) });
    const { expectedTools: _, ...without } = options();
    await expect(runReadinessProbes(without)).rejects.toThrow(MissingOperationError);
  });
});
