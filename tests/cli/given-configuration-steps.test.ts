/**
 * What a command given a configuration tells the reader to run next, and
 * how it reads its own command line (change `given-config-path`): a printed
 * command acts on the brain the run acted on, and a line on which the
 * router and the command would read two configurations is refused.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { clockFilePath } from "../../src/core/store/clock-store.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { takesConfigFlag } from "../../src/core/paths/index.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { runCli, type RunResult } from "../helpers/run-cli.ts";
import { brainEntries, makeTwoBrains, type Brain, type TwoBrains } from "../helpers/two-brains.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let brains: TwoBrains | null = null;

afterEach(() => {
  brains?.cleanup();
  brains = null;
});

/** Run one command line with the other brain in the environment. */
function run(b: TwoBrains, args: ReadonlyArray<string>): Promise<RunResult> {
  return runCli([...args], { env: { OPEN_SECOND_BRAIN_CONFIG: b.other.configPath } });
}

/** The path of a brain's search index, built by the command that builds it. */
async function indexed(b: TwoBrains, brain: Brain): Promise<string> {
  const made = await run(b, ["search", "index", "--config", brain.configPath, "--json"]);
  expect(made.returncode).toBe(0);
  const status = await run(b, ["search", "status", "--config", brain.configPath, "--json"]);
  return (JSON.parse(status.stdout) as { index_path: string }).index_path;
}

/** The files beside `db` a run of set-aside moves or keeps. */
function parkedBeside(db: string): string[] {
  const aside = join(dirname(db), "set-aside");
  return [
    ...(existsSync(`${db}.bak`) ? ["bak"] : []),
    ...(existsSync(aside) ? readdirSync(aside).map((name) => `set-aside/${name}`) : []),
  ];
}

describe("a printed command", () => {
  test("the release step of a parked index, run as printed, acts on the given brain", async () => {
    const b = (brains = makeTwoBrains());
    const given = await indexed(b, b.given);
    const other = await indexed(b, b.other);
    // An index whose stored embeddings cannot be counted: only a person releases it.
    for (const db of [given, other]) writeFileSync(`${db}.bak`, "only bytes. ".repeat(800));

    const status = await run(b, ["search", "status", "--config", b.given.configPath]);
    const printed = /o2b (search set-aside [^\n(;]*--apply)/u.exec(status.stdout)?.[1];
    expect(printed).toContain(`--config ${b.given.configPath}`);
    expect(printed).toContain(`--db ${given}`);

    // The paths here hold no space, so the printed line splits into its argv.
    expect((await run(b, printed!.split(" "))).returncode).toBe(0);
    expect(parkedBeside(given)).toEqual([expect.stringMatching(/^set-aside\//u)]);
    expect(parkedBeside(other)).toEqual(["bak"]);
  });

  test("a next step names the given configuration, for a reader and for a program", async () => {
    const b = (brains = makeTwoBrains());
    const args = ["search", "status", "--config", b.given.configPath];
    const step = `o2b search index --config ${b.given.configPath}`;
    const human = await run(b, args);
    expect(human.stdout).toContain(`next: ${step}\n`);
    expect(human.stderr).not.toContain("note:");
    const machine = await run(b, [...args, "--json"]);
    expect(JSON.parse(machine.stdout)).toMatchObject({ next_command: step });

    const before = brainEntries(b.other);
    expect((await run(b, step.split(" ").slice(1))).returncode).toBe(0);
    expect(brainEntries(b.other)).toEqual(before);
    expect((await run(b, args)).stdout).not.toContain("next:");
  });

  test("one configuration spelled from the folder and in full is one configuration", async () => {
    const b = (brains = makeTwoBrains());
    const db = await indexed(b, b.other);
    writeFileSync(`${db}.bak`, "only bytes. ".repeat(800));
    const spelled = relative(process.cwd(), b.other.configPath);
    for (const [named, given] of [
      [spelled, spelled],
      [spelled, b.other.configPath],
      [b.other.configPath, spelled],
    ] as const) {
      const env = { OPEN_SECOND_BRAIN_CONFIG: named };
      const status = await runCli(["search", "status", "--config", given], { env });
      expect(status.stdout).toContain("o2b search set-aside bak --apply");
      expect(status.stdout).not.toContain("--config");
      const doctor = await runCli(["doctor", "--config", given], { env });
      expect(doctor.stderr).not.toContain("note: a command named above");
    }
  });

  test("the steps of the checklist name the given configuration", async () => {
    const b = (brains = makeTwoBrains());
    const out = await run(b, ["onboarding", "--config", b.given.configPath, "--json"]);
    const { steps } = JSON.parse(out.stdout) as { steps: { command: string | null }[] };
    const commands = steps.flatMap(({ command }) => (command === null ? [] : [command]));
    expect(commands).toContain(`o2b search index --config ${b.given.configPath}`);
    const plain = commands.filter((command) => !command.includes(b.given.configPath));
    if (IS_WINDOWS) {
      // Windows has no one variable form both shells read alike.
      expect(plain.length).toBeGreaterThan(0);
      expect(plain.filter((command) => takesConfigFlag(command))).toEqual([]);
    } else {
      expect(plain).toEqual([]);
    }
  });

  test("a sentence that names a command is followed by the configuration it needs", async () => {
    const b = (brains = makeTwoBrains());
    const args = ["brain", "decision", "show", "none", "--config", b.given.configPath];
    const plain = await run(b, ["search", "check", "--config", b.other.configPath]);
    expect(plain.stderr).not.toContain("note:");
    const doctor = await run(b, ["doctor", "--config", b.given.configPath]);
    const named = /\bo2b [a-z]/u.test(
      `${doctor.stdout}${doctor.stderr}`
        .split("\n")
        .filter((line) => !line.includes(b.given.configPath))
        .join("\n"),
    );
    expect(named).toBe(true);
    expect(doctor.stderr).toContain(
      IS_WINDOWS
        ? `OPEN_SECOND_BRAIN_CONFIG to this path, without quotes: ${b.given.configPath}`
        : `OPEN_SECOND_BRAIN_CONFIG=${b.given.configPath}`,
    );
    // Nothing named, nothing said.
    expect((await run(b, args)).stderr).not.toContain("OPEN_SECOND_BRAIN_CONFIG");
  });
});

describe("a command that hands its configuration on by itself", () => {
  test("says which configuration the command it names needs", async () => {
    const b = (brains = makeTwoBrains());
    const { deviceStateDir, device } = openStore({ root: b.given.store, device: "dev-a" });
    writeFileSync(clockFilePath(deviceStateDir, device), "half a clo");
    const args = ["topic", "create", "Desk", "--config", b.given.configPath, "--json"];
    const out = await run(b, args);
    expect(out.returncode).toBe(1);
    expect(`${out.stdout}${out.stderr}`).toContain("o2b store clock restore");
    expect(out.stderr).toContain(
      IS_WINDOWS
        ? `set OPEN_SECOND_BRAIN_CONFIG to this path, without quotes: ${b.given.configPath}`
        : `set OPEN_SECOND_BRAIN_CONFIG=${b.given.configPath}`,
    );
  });

  test("is refused when a flag takes `--` as its value and the router stops there", async () => {
    const b = (brains = makeTwoBrains());
    const before = [brainEntries(b.given), brainEntries(b.other)];
    const args = ["topic", "create", "Desk", "--goal", "--", "--config", b.given.configPath];
    const out = await run(b, args);
    expect(out.returncode).toBe(2);
    expect(out.stderr).toContain("--config cannot be read here");
    expect([brainEntries(b.given), brainEntries(b.other)]).toEqual(before);
  });
});

describe("the closing line", () => {
  test("does not follow a step that carries a path JSON writes in another spelling", async () => {
    const b = (brains = makeTwoBrains());
    const quoted = join(dirname(b.given.configPath), "it's.yaml");
    copyFileSync(b.given.configPath, quoted);
    const out = await run(b, ["search", "status", "--config", quoted, "--json"]);
    expect((JSON.parse(out.stdout) as { next_command: string }).next_command).toContain("it");
    expect(out.stderr).not.toContain("note:");
  });
});

describe("a command line that names a configuration", () => {
  test("is refused when a flag takes `--` as its value and the router stops there", async () => {
    const b = (brains = makeTwoBrains());
    const before = [brainEntries(b.given), brainEntries(b.other)];
    const out = await run(b, [
      ...["brain", "decision", "record", "--title", "--", "--chosen", "x"],
      ...["--config", b.given.configPath],
    ]);
    expect(out.returncode).not.toBe(0);
    expect(out.stderr).toContain("--config");
    expect([brainEntries(b.given), brainEntries(b.other)]).toEqual(before);
  });

  test("is refused when a flag takes `--config` as its value", async () => {
    const b = (brains = makeTwoBrains());
    const before = [brainEntries(b.given), brainEntries(b.other)];
    const out = await run(b, [
      ...["brain", "decision", "record", "--title", "--config", "--chosen", "x"],
    ]);
    expect(out.returncode).not.toBe(0);
    expect(out.stderr).toContain("--config");
    expect([brainEntries(b.given), brainEntries(b.other)]).toEqual(before);
  });
});

describe("a setup, report or token command", () => {
  test("init answers its checklist from the brain it was given", async () => {
    const b = (brains = makeTwoBrains());
    await indexed(b, b.other);
    const before = brainEntries(b.other);
    const out = await run(b, [
      ...["init", "--vault", b.given.vault, "--config", b.given.configPath],
    ]);
    expect({ code: out.returncode, stderr: out.stderr }).toMatchObject({ code: 0 });
    expect(out.stdout).toContain("[ ] Build the search index");
    expect(out.stdout).toContain(`o2b search index --config ${b.given.configPath}`);
    expect(out.stdout).toContain("[x] Record a first feedback signal");
    expect(brainEntries(b.other)).toEqual(before);
  });

  test("discipline report reads the settings of the brain it was given", async () => {
    const b = (brains = makeTwoBrains());
    const enabled = await runCli(
      ["brain", "settings", "set", "discipline_report.enabled", "true"],
      { env: { OPEN_SECOND_BRAIN_CONFIG: b.given.configPath } },
    );
    expect({ code: enabled.returncode, err: enabled.stderr }).toMatchObject({ code: 0 });
    // The report reads the transcript folders of the hosts: none of this machine's.
    const root = join(dirname(b.given.configPath), "..");
    const hosts = Object.fromEntries(
      ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "CURSOR_HOME", "GROK_HOME", "PI_HOME", "HERMES_HOME"].map(
        (name) => [name, join(root, name)],
      ),
    );
    const report = (...given: string[]) =>
      runCli(["discipline", "report", ...given], {
        subprocess: true,
        env: { OPEN_SECOND_BRAIN_CONFIG: b.other.configPath, HOME: join(root, "home"), ...hosts },
      });
    expect((await report()).stderr).toContain("discipline_report disabled");
    // "o2b discipline report: ..." begins a message and names no command to run.
    const bare = await runCli(["discipline", "report", "--config", b.other.configPath], {
      env: { OPEN_SECOND_BRAIN_CONFIG: b.given.configPath },
    });
    expect(bare.stderr).toContain("discipline_report disabled");
    expect(bare.stderr).not.toContain("note:");
    const out = await report("--config", b.given.configPath);
    expect(out.stderr).not.toContain("disabled");
    expect(out.stdout).toContain("discipline - ");
  });

  test("an agent token is minted and listed in the brain it was given", async () => {
    const b = (brains = makeTwoBrains());
    const before = brainEntries(b.other);
    const given = ["--config", b.given.configPath];
    const minted = await run(b, ["mcp", "token", "mint", "--agent", "desk", ...given]);
    expect({ code: minted.returncode, err: minted.stderr }).toMatchObject({ code: 0 });
    expect((await run(b, ["mcp", "token", "list", ...given])).stdout).toContain("desk");
    expect((await run(b, ["mcp", "token", "list"])).stdout).not.toContain("desk");
    expect(brainEntries(b.other)).toEqual(before);
  });

  test("bootstrap registers a host for the brain it was given", async () => {
    const b = (brains = makeTwoBrains());
    const before = brainEntries(b.other);
    const args = ["bootstrap", "--target", "codex", "--agent", "desk", "--token"];
    // The host's own folder, inside the scratch tree: a bootstrap writes there.
    const host = join(dirname(b.given.configPath), "..", "codex-home");
    mkdirSync(host);
    const out = await runCli([...args, "--config", b.given.configPath], {
      env: { OPEN_SECOND_BRAIN_CONFIG: b.other.configPath, CODEX_HOME: host },
    });
    expect({ code: out.returncode, err: out.stderr }).toMatchObject({ code: 0 });
    expect(brainEntries(b.other)).toEqual(before);
    const list = await run(b, ["mcp", "token", "list", "--config", b.given.configPath]);
    expect(list.stdout).toContain("codex");
  });
});
