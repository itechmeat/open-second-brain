/**
 * `--read-only` and `--allow-writes` of `o2b install` and `o2b setup`, as a
 * person types them: what is written, what the plan, the receipt and the
 * check say of the seat, which calls are refused, and that the one server of
 * such a seat answers when the check starts it.
 */
import { beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, parse } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { pathWithLauncher } from "../helpers/launcher-path.ts";
import { homeEnv } from "../helpers/platform.ts";
import { markedProcesses, PROCESS_MARK_ENV } from "../helpers/process-mark.ts";
import { runCli } from "../helpers/run-cli.ts";
import { sqliteVecLoadable } from "../helpers/sqlite-vec.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { pathWithoutClaude } from "../helpers/without-claude.ts";

// Every case spawns processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** Setup ends with the self-test of the store, which needs the extension. */
const testWithSelftest = test.skipIf(!sqliteVecLoadable());

const mkTemp = tempDirs();
const FULL = "open-second-brain";
const WRITER = "open-second-brain-writer";
/** A vault that is no scratch one and does not exist. */
const FAR_VAULT = join(parse(import.meta.dir).root, "no-such-open-second-brain-vault");

interface Entry {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}

let root: string;
let home: string;
let vault: string;
let env: Record<string, string>;

beforeEach(() => {
  root = mkTemp("o2b-read-only-");
  home = join(root, "home");
  vault = join(root, "vault");
  mkdirSync(home);
  mkdirSync(vault);
  env = {
    ...homeEnv(home),
    CODEX_HOME: join(home, ".codex"),
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    HERMES_HOME: join(home, ".hermes"),
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_DATA_HOME: join(root, "data"),
    XDG_CACHE_HOME: join(root, "cache"),
    XDG_STATE_HOME: join(root, "state"),
    OPEN_SECOND_BRAIN_CONFIG: join(root, "config.yaml"),
    OPEN_SECOND_BRAIN_STORE_ROOT: join(root, "store"),
    OPEN_SECOND_BRAIN_SESSION_ROLE: "",
    VAULT_DIR: "",
    // The mark of an agent's call: a terminal of whoever runs the tests counts for nothing.
    CODEX_CI: "1",
    PATH: pathWithLauncher(pathWithoutClaude()),
    [PROCESS_MARK_ENV]: root,
  };
  configure(vault);
});

const configure = (path: string): void =>
  writeFileSync(
    env["OPEN_SECOND_BRAIN_CONFIG"]!,
    `vault: ${JSON.stringify(path)}\nagent_name: tester\ntimezone: UTC\n`,
  );

const run = (...args: ReadonlyArray<string>) => runCli([...args], { env, subprocess: true });

async function json(...args: ReadonlyArray<string>): Promise<Record<string, unknown>> {
  const { returncode, stdout, stderr } = await run(...args, "--json");
  expect(`${returncode} ${stderr}`).toBe("0 ");
  return JSON.parse(stdout) as Record<string, unknown>;
}

const cursorFile = () => join(home, ".cursor", "mcp.json");
const servers = () =>
  (JSON.parse(readFileSync(cursorFile(), "utf8")) as { mcpServers: Record<string, Entry> })
    .mcpServers;

/** Every path under the home and the vault. */
const paths = () =>
  [home, vault].flatMap((folder) =>
    readdirSync(folder, { recursive: true, encoding: "utf8" }).toSorted(),
  );

const CURSOR = ["install", "--target", "cursor"];
const APPLY = ["--apply", "--yes"];

describe("o2b install", () => {
  test("writes one entry, whose server answers the check with the tools of such a seat", async () => {
    mkdirSync(dirname(cursorFile()));
    writeFileSync(cursorFile(), '{ "mcpServers": { "team": { "command": "x" } } }\n');
    const receipt = await json(...CURSOR, "--read-only", ...APPLY);
    expect(receipt).toMatchObject({ read_only: true, manifest: { read_only: true } });
    expect(Object.keys(servers())).toEqual(["team", FULL]);
    expect(servers()[FULL]!.args).toContain("--read-only");

    const check = await json(...CURSOR, "--check");
    expect(check["targets"]).toMatchObject([{ target: "cursor", status: "ok", read_only: true }]);
    expect(check["connections"]).toMatchObject([{ entry: FULL, status: "passed" }]);
    expect(markedProcesses(root)).toEqual([]);
  });

  test("a check tells of an entry that lost the flag of its seat", async () => {
    await json(...CURSOR, "--read-only", ...APPLY);
    const text = readFileSync(cursorFile(), "utf8");
    writeFileSync(cursorFile(), text.replace(/\s*"--read-only",/, ""));
    const { returncode, stdout } = await run(...CURSOR, "--check");
    expect(returncode).toBe(3);
    expect(stdout).toContain("drift");
  });

  test("narrows a seat that writes, keeps it, and widens it on the word of the owner", async () => {
    await json(...CURSOR, ...APPLY);
    expect(Object.keys(servers())).toEqual([FULL, WRITER]);
    await json(...CURSOR, "--read-only", ...APPLY);
    expect(Object.keys(servers())).toEqual([FULL]);
    expect(await json(...CURSOR, ...APPLY)).toMatchObject({ read_only: true });
    expect(Object.keys(servers())).toEqual([FULL]);
    const updated = await run("update", "--target", "cursor");
    expect(updated.returncode).toBe(0);
    expect(Object.keys(servers())).toEqual([FULL]);
    // The brain of this test is a scratch one, which takes the owner's commands as they stand.
    expect(await json(...CURSOR, "--allow-writes", ...APPLY)).toMatchObject({ read_only: false });
    expect(Object.keys(servers())).toEqual([FULL, WRITER]);
    expect(await json(...CURSOR, "--check")).not.toHaveProperty(["targets", "0", "read_only"]);
  });

  test("the plan names the seat, its one entry and the one that goes, and writes nothing", async () => {
    await json(...CURSOR, ...APPLY);
    const before = readFileSync(cursorFile(), "utf8");
    const { plan } = (await json(...CURSOR, "--read-only")) as {
      plan: { read_only?: boolean; steps: ReadonlyArray<{ preview: string }> };
    };
    expect(plan.read_only).toBe(true);
    expect(plan.steps[0]!.preview).toMatch(/--read-only.*open-second-brain-writer → removed/);
    const shown = await run(...CURSOR, "--read-only");
    expect(shown.stdout).toContain("seat: read-only");
    // A plan is anybody's, that of a seat which writes too.
    expect((await json(...CURSOR, "--allow-writes"))["plan"]).toMatchObject({ read_only: false });
    expect((await json(...CURSOR))["plan"]).not.toHaveProperty("read_only");
    expect(readFileSync(cursorFile(), "utf8")).toBe(before);
  });

  test("a text receipt names the seat", async () => {
    const { stdout } = await run(...CURSOR, "--read-only", ...APPLY);
    expect(stdout).toMatch(/seat: +read-only/);
    expect((await run("install", "--target", "kiro", ...APPLY)).stdout).not.toContain("seat:");
  });

  test("a printed payload of such a seat has one entry", async () => {
    const generic = ["install", "--target", "generic", "--read-only"];
    const { returncode, stdout } = await run(...generic, ...APPLY);
    expect(returncode).toBe(0);
    const [text] = /^\{[\s\S]*?^\}/m.exec(stdout)!;
    const { mcpServers } = JSON.parse(text) as { mcpServers: Record<string, Entry> };
    expect(Object.keys(mcpServers)).toEqual([FULL]);
    expect(mcpServers[FULL]!.args).toContain("--read-only");
  });
});

/** The calls that end with a usage error, and what the error names. */
const REFUSED: ReadonlyArray<readonly [ReadonlyArray<string>, ReadonlyArray<string>]> = [
  [
    [...CURSOR, "--read-only", "--allow-writes", ...APPLY],
    ["--read-only", "--allow-writes"],
  ],
  [
    ["setup", "--target", "cursor", "--read-only", "--allow-writes", ...APPLY],
    ["--read-only", "--allow-writes"],
  ],
  ...["--read-only", "--allow-writes"].flatMap((flag) => [
    [
      ["install", flag],
      [flag, "--target"],
    ] as const,
    [
      ["install", flag, ...APPLY],
      [flag, "--target"],
    ] as const,
    [
      ["setup", flag],
      [flag, "--target"],
    ] as const,
    [
      [...CURSOR, "--check", flag],
      [flag, "--check"],
    ] as const,
    [
      ["install", "--check", flag],
      [flag, "--check"],
    ] as const,
    [
      ["install", "--friction", flag],
      [flag, "--friction"],
    ] as const,
    ...["aider", "pi"].flatMap((target) =>
      ["install", "setup"].map(
        (verb) =>
          [
            [verb, "--target", target, flag, ...APPLY],
            [flag, target],
          ] as const,
      ),
    ),
    [
      ["setup", "--target", "claude-code", flag, ...APPLY],
      [flag, "claude-code"],
    ] as const,
  ]),
];

describe("a seat that cannot be chosen", () => {
  test.each(REFUSED.map(([words, named]) => [words.join(" "), words, named] as const))(
    "o2b %s is a usage error and writes nothing",
    async (_name, words, named) => {
      const before = paths();
      const { returncode, stdout, stderr } = await run(...words);
      expect(`${returncode} ${stdout}`).toBe("2 ");
      expect(stderr).toStartWith("error: ");
      for (const name of named) expect(stderr).toContain(name);
      expect(paths()).toEqual(before);
    },
  );

  test("the writer does not come back by the shell of an agent", async () => {
    await json(...CURSOR, "--read-only", ...APPLY);
    // The same program with a brain that is no scratch one.
    const text = readFileSync(cursorFile(), "utf8").replaceAll(
      JSON.stringify(vault),
      JSON.stringify(FAR_VAULT),
    );
    writeFileSync(cursorFile(), text);
    configure(FAR_VAULT);
    for (const words of [
      [...CURSOR, "--allow-writes", ...APPLY],
      ["install", ...APPLY, "--allow-writes", "--force", "--target", "cursor"],
      ["setup", "--target", "cursor", "--allow-writes", ...APPLY],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time
      const { returncode, stderr } = await run(...words);
      expect(returncode, words.join(" ")).toBe(1);
      expect(stderr, words.join(" ")).toStartWith("error: owner-only: ");
      expect(readFileSync(cursorFile(), "utf8")).toBe(text);
    }
    expect(existsSync(FAR_VAULT)).toBe(false);
  });
});

describe("an install record that cannot be read", () => {
  const SETUP = ["setup", "--target", "cursor", "--agent-name", "tester", "--timezone", "UTC"];
  const recordsBelow = (): string[] =>
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => basename(file) === "install.lock.json")
      .map((file) => join(root, file));

  test.each([
    ["a plan", CURSOR],
    ["a run that names the seat", [...CURSOR, "--read-only", ...APPLY]],
    ["a run", [...CURSOR, ...APPLY]],
    ["the list of programs", ["install"]],
    ["a check", ["install", "--check"]],
    ["the count of steps", ["install", "--friction"]],
    ["a check in JSON", ["install", "--check", "--json"]],
    ["an update", ["update", "--dry-run"]],
    ["an update in JSON", ["update", "--json"]],
    ["an uninstall", ["uninstall", "--target", "cursor"]],
    ["a setup", SETUP],
    ["a setup that writes", [...SETUP, ...APPLY]],
  ])("stops %s with one line, and no seat is guessed", async (_name, words) => {
    await json(...CURSOR, "--read-only", ...APPLY);
    expect(recordsBelow()).not.toEqual([]);
    for (const record of recordsBelow()) writeFileSync(record, "{");
    const { returncode, stderr } = await run(...words);
    expect(returncode).toBe(1);
    expect(stderr).toMatch(/^error: .*install\.lock\.json.*\n$/);
    expect(Object.keys(servers())).toEqual([FULL]);
  });

  test("leaves an uninstall in JSON the shape it has", async () => {
    await json(...CURSOR, "--read-only", ...APPLY);
    for (const record of recordsBelow()) writeFileSync(record, "{");
    const { returncode, stdout } = await run("uninstall", "--target", "cursor", "--json");
    expect(returncode).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject({ ok: false, code: 1, command: expect.anything() });
  });

  test("is one also where a folder has its name", async () => {
    await json(...CURSOR, "--read-only", ...APPLY);
    for (const record of recordsBelow()) {
      rmSync(record);
      mkdirSync(record);
    }
    const { returncode, stderr } = await run(...CURSOR);
    expect(returncode).not.toBe(0);
    expect(stderr).toMatch(/^error: install manifest cannot be read: .*\n$/);
  });

  test.each(["[]", '{"schema_version":1,"installs":{"cursor":null}}'])(
    "is one also where it holds %s, and a setup reports it in JSON",
    async (text) => {
      await json(...CURSOR, "--read-only", ...APPLY);
      for (const record of recordsBelow()) writeFileSync(record, text);
      const { returncode, stdout, stderr } = await run(...SETUP, ...APPLY, "--json");
      expect(returncode).not.toBe(0);
      expect(stderr).toMatch(/^error: .*install\.lock\.json\n$/);
      expect(JSON.parse(stdout)).toMatchObject({
        target: "cursor",
        steps: [{ outcome: "failed" }],
        writtenPaths: [],
      });
    },
  );
});

describe("o2b setup", () => {
  const CHOICES = ["--agent-name", "tester", "--timezone", "UTC"];
  const setup = (...flags: ReadonlyArray<string>) =>
    json("setup", "--target", "cursor", ...CHOICES, ...flags);
  const outcome = (report: Record<string, unknown>, name: string) =>
    (report["steps"] as ReadonlyArray<{ name: string; outcome: string }>).find(
      (step) => step.name === name,
    )?.outcome;

  testWithSelftest("connects a program that only reads, narrows and widens it", async () => {
    const connected = await setup("--read-only", ...APPLY);
    expect(connected).toMatchObject({
      read_only: true,
      registeredCommand: { args: expect.arrayContaining(["--read-only"]) },
    });
    expect(outcome(connected, `connection ${FULL}`)).toBe("passed");
    expect(outcome(connected, `connection ${WRITER}`)).toBeUndefined();
    expect(Object.keys(servers())).toEqual([FULL]);

    for (const words of [[], ["--read-only"]]) {
      // oxlint-disable-next-line no-await-in-loop -- one run after the other over one machine
      const again = await setup(...words, ...APPLY);
      expect(again).toMatchObject({ read_only: true });
      expect(outcome(again, "host")).toBe("already connected");
    }
    expect(Object.keys(servers())).toEqual([FULL]);

    expect(await setup("--allow-writes", ...APPLY)).toMatchObject({ read_only: false });
    expect(Object.keys(servers())).toEqual([FULL, WRITER]);
    expect(await setup("--read-only", ...APPLY)).toMatchObject({ read_only: true });
    expect(Object.keys(servers())).toEqual([FULL]);
    expect(markedProcesses(root)).toEqual([]);
  });

  test("shows the seat before it writes, and prints its one entry for another program", async () => {
    const before = paths();
    const report = await setup("--read-only");
    expect(outcome(report, "host")).toBe("plan");
    expect(JSON.stringify(report["steps"])).toContain("--read-only");
    expect(report["registeredCommand"]).toMatchObject({
      args: expect.arrayContaining(["--read-only"]),
    });
    const printed = await json("setup", "--target", "generic", "--read-only");
    const { output } = (printed["steps"] as ReadonlyArray<{ name: string; output: string }>).find(
      ({ name }) => name === "host",
    )!;
    const { mcpServers } = JSON.parse(output) as { mcpServers: Record<string, Entry> };
    expect(Object.keys(mcpServers)).toEqual([FULL]);
    expect(await setup()).not.toHaveProperty("read_only");
    expect(paths()).toEqual(before);
  });
});
