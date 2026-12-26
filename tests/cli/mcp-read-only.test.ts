/**
 * `o2b mcp --read-only` and `OPEN_SECOND_BRAIN_MCP_READ_ONLY`, as a program
 * starts them: the real command line in a child process over a throwaway
 * home, vault and configuration. The server refuses a note, starts no vault
 * refresh whichever moment would start it, and leaves every byte. The shell
 * bridge obeys the variable, the flag contradicts the writer flags, and the
 * connection check expects the tools such a server lists.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { resolveMcpLaunch } from "../../src/cli/dispatch.ts";
import { brainManualPath } from "../../src/core/brain/paths.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { runInConnection } from "../../src/core/runtime/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { pathWithLauncher } from "../helpers/launcher-path.ts";
import { homeEnv, IS_WINDOWS } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { treeEntries } from "../helpers/vault-digest.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 2);

const ROOT = join(import.meta.dir, "../..");
const CLI = join(ROOT, "src/cli/main.ts");
/** Every worker the child starts is recorded, never run. */
const RECORD_SPAWNS = join(ROOT, "tests/hooks/fixtures/record-spawns-preload.ts");
const SHORT_TIMER = join(ROOT, "tests/cli/fixtures/short-refresh-timer-preload.ts");

const VARIABLE = "OPEN_SECOND_BRAIN_MCP_READ_ONLY";
const mkTemp = tempDirs();

const children: Bun.Subprocess[] = [];
afterEach(async () => {
  for (const child of children.splice(0)) {
    child.kill("SIGKILL");
    // oxlint-disable-next-line no-await-in-loop -- one child after the other
    await child.exited;
  }
});

/**
 * The one cache a reading call fills here: the search index, built from the
 * pages, which a vault that keeps its own brain holds itself.
 */
const SEARCH_INDEX = /^\.open-second-brain(\/brain\.sqlite(-shm|-wal)?)?$/u;

interface Machine {
  readonly root: string;
  readonly vault: string;
  readonly spawns: string;
  readonly env: Record<string, string>;
  /** Every entry of the vault but the search index, and the configuration file. */
  readonly bytes: () => ReadonlyArray<readonly [string, string]>;
}

/** An initialised vault whose managed files are behind, so a refresh has a worker to start. */
async function machine(): Promise<Machine> {
  const root = mkTemp("o2b-mcp-read-only-");
  const vault = join(root, "vault");
  const home = join(root, "home");
  const tmp = join(root, "tmp");
  const configPath = join(root, "config.yaml");
  for (const dir of [vault, home, tmp]) mkdirSync(dir, { recursive: true });
  writeFileSync(configPath, `vault: ${JSON.stringify(vault)}\nagent_name: ada\n`);
  (await openInstall().brain()).bootstrapBrain(vault, { configPath });
  writeFileSync(brainManualPath(vault), "stale operator copy\n");
  const spawns = join(root, "spawns.log");
  return {
    root,
    vault,
    spawns,
    env: {
      PATH: pathWithLauncher(),
      // Without it a Windows child cannot initialise Winsock.
      ...(process.env["SYSTEMROOT"] ? { SYSTEMROOT: process.env["SYSTEMROOT"] } : {}),
      ...homeEnv(home),
      OPEN_SECOND_BRAIN_CONFIG: configPath,
      TMPDIR: tmp,
      TMP: tmp,
      TEMP: tmp,
      RECORD_SPAWNS_TO: spawns,
    },
    bytes: () => [
      ...[...treeEntries(vault)]
        .filter(([path]) => !SEARCH_INDEX.test(path))
        .toSorted(([a], [b]) => a.localeCompare(b)),
      ["config", readFileSync(configPath, "utf8")],
    ],
  };
}

const recorded = (at: Machine): ReadonlyArray<ReadonlyArray<string>> =>
  existsSync(at.spawns)
    ? readFileSync(at.spawns, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as string[])
    : [];
/** The upgrade workers the refresh of a server started. */
const refreshes = (at: Machine): number =>
  recorded(at).filter((argv) => argv.includes("upgrade") && argv.includes("--self-heal")).length;

function serve(
  at: Machine,
  argv: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
  preloads: ReadonlyArray<string> = [RECORD_SPAWNS],
): Bun.Subprocess<"pipe", "pipe", "pipe"> {
  const child = Bun.spawn(
    [process.execPath, ...preloads.flatMap((file) => ["--preload", file]), CLI, "mcp", ...argv],
    { cwd: at.root, env: { ...at.env, ...env }, stdin: "pipe", stdout: "pipe", stderr: "pipe" },
  );
  children.push(child);
  return child;
}

const request = (id: number, method: string, params: object = {}): string =>
  `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`;
const INITIALIZE = request(1, "initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "probe", version: "0" },
});
const NOTE = { path: "notes/new.md", frontmatter: { title: "New" }, content: "text" };

interface Answer {
  readonly id: number;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly message: string; readonly data: Record<string, unknown> };
}

/** Send `lines` to a server, close its input, and read its answers in the order of their ids. */
async function session(
  at: Machine,
  argv: ReadonlyArray<string>,
  lines: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
): Promise<ReadonlyArray<Answer>> {
  const child = serve(at, argv, env);
  const out = new Response(child.stdout).text();
  const err = new Response(child.stderr).text();
  child.stdin.write(lines.join(""));
  await child.stdin.end();
  const [text, said, code] = await Promise.all([out, err, child.exited]);
  expect([code, said.includes("listening on stdio")]).toEqual([0, true]);
  return text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Answer)
    .toSorted((a, b) => a.id - b.id);
}

const toolNames = (list: Answer | undefined): string[] =>
  (list!.result!["tools"] as ReadonlyArray<{ readonly name: string }>).map((tool) => tool.name);

async function until(what: string, holds: () => boolean): Promise<void> {
  const deadline = Date.now() + CLI_SPAWN_BUDGET_MS;
  while (!holds()) {
    if (Date.now() > deadline) throw new Error(`${what} did not happen in time`);
    // oxlint-disable-next-line no-await-in-loop -- one look after the other
    await Bun.sleep(20);
  }
}

/** The two ways a server is started to read only, each by itself. */
const WAYS = [
  ["the flag", ["--read-only"], {}],
  ["the variable", [], { [VARIABLE]: "1" }],
] as const;

/** A plain server with the refreshes it starts, and one that only reads. */
const PLAIN_AND_READING = [
  [[], 1],
  [["--read-only"], 0],
] as const;

describe("a server on stdio", () => {
  for (const [way, argv, env] of WAYS) {
    test(`started with ${way} alone answers a search, refuses a note and changes nothing`, async () => {
      const at = await machine();
      const before = at.bytes();
      const lines = [
        INITIALIZE,
        request(2, "tools/list"),
        request(3, "tools/call", { name: "brain_search", arguments: { query: "widgets" } }),
        request(4, "tools/call", { name: "brain_create_note", arguments: NOTE }),
      ];
      const [greeting, list, search, note] = await session(at, argv, lines, env);
      expect(String(greeting!.result!["instructions"])).toContain(
        "This server was started to read only",
      );
      expect(toolNames(list)).toContain("brain_search");
      expect(toolNames(list)).not.toContain("brain_create_note");
      expect(search!.result!["isError"]).toBe(false);
      expect(note!.error!.data).toEqual({ code: "server_read_only", tool: "brain_create_note" });
      // Neither the first list nor the end of the input started a refresh.
      expect(refreshes(at)).toBe(0);
      expect(at.bytes()).toEqual(before);
    });
  }

  test("started plainly writes the note and refreshes the vault", async () => {
    const at = await machine();
    const lines = [
      INITIALIZE,
      request(2, "tools/list"),
      request(3, "tools/call", { name: "brain_create_note", arguments: NOTE }),
    ];
    const answers = await session(at, [], lines);
    expect(answers[2]!.result!["isError"]).toBe(false);
    expect(existsSync(join(at.vault, "notes", "new.md"))).toBe(true);
    expect(refreshes(at)).toBe(1);
  });

  test("lets the delay of the refresh pass and ends without a list, a plain one refreshes", async () => {
    for (const [argv, count] of PLAIN_AND_READING) {
      const at = await machine();
      const before = at.bytes();
      // No call here: the preload would end the time limit of a search as well.
      const child = serve(at, argv, {}, [RECORD_SPAWNS, SHORT_TIMER]);
      child.stdin.write(INITIALIZE);
      void child.stdin.flush();
      const delayOver = () => recorded(at).some((line) => line[0] === "refresh-delay-passed");
      // oxlint-disable-next-line no-await-in-loop -- one server after the other
      await until("the delay of the refresh", delayOver);
      // oxlint-disable-next-line no-await-in-loop -- as above
      if (count > 0) await until("the refresh", () => refreshes(at) === count);
      void child.stdin.end();
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await child.exited).toBe(0);
      expect(refreshes(at)).toBe(count);
      if (count === 0) expect(at.bytes()).toEqual(before);
    }
  });
});

test("a network server started to read only refreshes nothing at its start and refuses a note", async () => {
  for (const [argv, count] of PLAIN_AND_READING) {
    const at = await machine();
    const before = at.bytes();
    const child = serve(at, ["--transport", "http", ...argv]);
    let said = "";
    const url = (): string | undefined => /listening on (http\S+)/.exec(said)?.[1];
    const reading = (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of child.stderr) said += decoder.decode(chunk);
    })();
    // oxlint-disable-next-line no-await-in-loop -- one server after the other
    await until("the network server", () => url() !== undefined);
    // oxlint-disable-next-line no-await-in-loop -- as above
    const response = await fetch(url()!, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: request(1, "tools/call", { name: "brain_create_note", arguments: NOTE }),
    });
    // oxlint-disable-next-line no-await-in-loop -- as above
    const code = ((await response.json()) as Answer).error?.data["code"];
    expect([argv, code]).toEqual([argv, count === 0 ? "server_read_only" : undefined]);
    // oxlint-disable-next-line no-await-in-loop -- as above
    if (count > 0) await until("the refresh", () => refreshes(at) === count);
    child.kill("SIGTERM");
    // oxlint-disable-next-line no-await-in-loop -- as above
    await Promise.all([child.exited, reading]);
    expect(refreshes(at)).toBe(count);
    if (count === 0) expect(at.bytes()).toEqual(before);
  }
});

interface Launched {
  /** The exit code of a refusal, `null` for a launch. */
  readonly code: number | null;
  readonly readOnly: boolean | null;
  readonly said: string;
}

/** What `o2b mcp <argv>` resolves to in the environment `env`, and what it says. */
async function launched(argv: string[], env: Record<string, string> = {}): Promise<Launched> {
  const at = await machine();
  let said = "";
  const context = { id: "launch", env: { ...at.env, ...env }, cwd: at.root };
  const launch = await runInConnection(context, () =>
    resolveMcpLaunch([...argv, "--config", at.env["OPEN_SECOND_BRAIN_CONFIG"]!], (text) => {
      said += text;
    }),
  );
  if (typeof launch === "number") return { code: launch, readOnly: null, said };
  return { code: null, readOnly: launch.kind === "serve" ? launch.readOnly : null, said };
}

describe("the flag and the variable", () => {
  test("any value of the variable but an empty one, 0 and false counts as yes", async () => {
    const no = ["", "0", "false"];
    const yes = ["1", "true", "yes", "no", "off", "FALSE", " "];
    for (const value of [...no, ...yes]) {
      // oxlint-disable-next-line no-await-in-loop -- one value after the other
      const { readOnly } = await launched([], { [VARIABLE]: value });
      expect([value, readOnly]).toEqual([value, yes.includes(value)]);
    }
  });

  test("neither undoes the other", async () => {
    expect((await launched([])).readOnly).toBe(false);
    expect((await launched(["--read-only"], { [VARIABLE]: "0" })).readOnly).toBe(true);
    expect((await launched(["--read-only"], { [VARIABLE]: "1" })).readOnly).toBe(true);
  });

  test("the flag contradicts a writer server, in either spelling: exit code 2", async () => {
    for (const writer of [
      ["--writer-only"],
      ["--scope", "writer"],
      ["--scope=writer"],
      ["--tool-profile", "writer"],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one spelling after the other
      const { code, said } = await launched(["--read-only", ...writer]);
      expect([writer, code]).toEqual([writer, 2]);
      expect(said).toContain(`--read-only conflicts with ${writer.join(" ").replace("=", " ")}`);
    }
    const run = await runCli(["mcp", "--read-only", "--writer-only"]);
    expect(run.returncode).toBe(2);
  });

  test("the variable leaves a writer server its reading forms and refuses the rest", async () => {
    const at = await machine();
    const before = at.bytes();
    const lines = [
      INITIALIZE,
      request(2, "tools/list"),
      request(3, "tools/call", { name: "brain_pinned_context", arguments: {} }),
      request(4, "tools/call", { name: "brain_note", arguments: { text: "counted" } }),
    ];
    const [, list, read, note] = await session(at, ["--writer-only"], lines, { [VARIABLE]: "1" });
    expect(toolNames(list).toSorted()).toEqual([
      "brain_context",
      "brain_pinned_context",
      "brain_pulse",
    ]);
    expect(read!.result!["isError"]).toBe(false);
    expect(note!.error!.data["code"]).toBe("server_read_only");
    expect(at.bytes()).toEqual(before);
  });

  test("the server of a dream session refuses both and starts no run", async () => {
    const at = await machine();
    const argv = ["mcp", "--tool-profile", "dream-executor"];
    for (const [, given, env] of WAYS) {
      // oxlint-disable-next-line no-await-in-loop -- one way after the other
      const run = await runCli([...argv, ...given], { env: { ...at.env, ...env } });
      expect(run.returncode).toBe(2);
      expect(run.stderr).toContain("a dream session writes its answers");
    }
  });

  test("a probe counts the tools such a server lists", async () => {
    const at = await machine();
    const count = async (env: Record<string, string>): Promise<number> => {
      const run = await runCli(["mcp", "--probe", "--json"], { env: { ...at.env, ...env } });
      expect(run.returncode).toBe(0);
      const { capabilities } = JSON.parse(run.stdout) as {
        readonly capabilities: { readonly advertised_tool_count: number };
      };
      return capabilities.advertised_tool_count;
    };
    expect(await count({ [VARIABLE]: "1" })).toBeLessThan(await count({}));
  });
});

test("the shell bridge is refused a note with the variable set and writes it without", async () => {
  const at = await machine();
  const before = at.bytes();
  const argv = Object.entries(NOTE).flatMap(([name, value]) => [
    "--tool-arg",
    `${name}=${typeof value === "string" ? value : JSON.stringify(value)}`,
  ]);
  const call = (value: string) =>
    runCli(["tool-call", "brain_create_note", ...argv], {
      env: { ...at.env, [VARIABLE]: value },
    });
  const refused = await call("1");
  expect(refused.returncode).toBe(1);
  expect(refused.stderr).toContain(
    "brain_create_note: refused, this server was started to read only",
  );
  expect(at.bytes()).toEqual(before);

  expect((await call("0")).returncode).toBe(0);
  expect(existsSync(join(at.vault, "notes", "new.md"))).toBe(true);
});

// The launcher a host's entry names is a shell script here.
test.skipIf(IS_WINDOWS)(
  "the check of a registered connection expects of a plain, a writer and a reading server what it lists",
  async () => {
    const at = await machine();
    const env = { ...at.env, VAULT_DIR: at.vault };
    // The adapters take their home as they load, so each run is a process of its own.
    const options = { env, subprocess: true };
    const applied = await runCli(["install", "--target", "cursor", "--apply", "--yes"], options);
    expect(applied.returncode).toBe(0);
    const statuses = async (): Promise<ReadonlyArray<string>> => {
      const run = await runCli(["install", "--check", "--target", "cursor", "--json"], options);
      const { connections } = JSON.parse(run.stdout) as {
        readonly connections: ReadonlyArray<{ readonly status: string }>;
      };
      return connections.map(({ status }) => status);
    };
    expect(await statuses()).toEqual(["passed", "passed"]);
    const file = join(at.env["HOME"]!, ".cursor", "mcp.json");
    const config = JSON.parse(readFileSync(file, "utf8")) as {
      readonly mcpServers: Record<string, { args: string[]; env?: Record<string, string> }>;
    };
    config.mcpServers["open-second-brain"]!.args.push("--read-only");
    const writer = config.mcpServers["open-second-brain-writer"]!;
    writer.env = { ...writer.env, [VARIABLE]: "1" };
    writeFileSync(file, JSON.stringify(config, null, 2));
    expect(await statuses()).toEqual(["passed", "passed"]);
  },
);
