/**
 * The contract of the owner's commands (change owner-verbs-at-the-program):
 * the program refuses each one that nothing shows to be the owner's call,
 * by its exact words, whatever entry started it and however a shell put the
 * words together.
 *
 * The machine config of every run names a vault at the root of the file
 * system that does not exist, so it is no scratch brain, and the variable of
 * the store root names a folder of this file: a check that failed could write
 * there and nowhere else, and each test asserts that nothing did.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";

import { VERB_HELP } from "../../src/cli/brain/help-text.ts";
import {
  OWNER_SETTINGS,
  OWNER_STATEMENT_FLAG,
  OWNER_VERBS,
  ownerVerbIn,
} from "../../src/core/store/constants.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const ROOT = join(import.meta.dir, "..", "..");
/** A vault that is no scratch one and does not exist. */
const FAR_VAULT = join(parse(ROOT).root, "no-such-open-second-brain-vault");

/** The words an operand test of the table may ask for; a new one is added here. */
const OPERANDS: ReadonlyArray<string> = [...OWNER_SETTINGS];

/** Every command of the table as its words, with an operand where one decides. */
const COMMANDS: ReadonlyArray<ReadonlyArray<string>> = OWNER_VERBS.flatMap((verb) => {
  const heads = verb.words.reduce<string[][]>(
    (rows, place) => rows.flatMap((row) => place.map((word) => [...row, word])),
    [[]],
  );
  const { operand } = verb;
  const operands = operand === undefined ? ["x"] : OPERANDS.filter(operand);
  if (operands.length === 0) throw new Error(`no operand in OPERANDS for ${verb.words.join(" ")}`);
  return heads.flatMap((head) => operands.map((word) => [...head, word]));
});

let folder: string;
let env: Record<string, string>;
let scratchEnv: Record<string, string>;

/** A machine config whose vault is `vault`, and an environment that names a store of its own. */
function machine(name: string, vault: string): Record<string, string> {
  const home = join(folder, name);
  mkdirSync(home, { recursive: true });
  const config = join(home, "config.yaml");
  writeFileSync(config, `vault: ${vault}\nagent_name: tester\n`);
  return {
    HOME: home,
    OPEN_SECOND_BRAIN_CONFIG: config,
    OPEN_SECOND_BRAIN_STORE_ROOT: join(home, "store"),
    // The mark of an agent's call, so that the terminal of whoever runs the tests counts for nothing.
    CODEX_CI: "1",
  };
}

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "o2b-owner-verbs-"));
  env = machine("real", FAR_VAULT);
  const vault = join(folder, "vault");
  mkdirSync(vault);
  scratchEnv = machine("scratch", vault);
});

afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

const wroteNothing = (): boolean => !existsSync(env["OPEN_SECOND_BRAIN_STORE_ROOT"]!);

describe("a call that nothing shows to be the owner's", () => {
  test.each(COMMANDS.map((words) => [words.join(" "), words] as const))(
    "o2b %s is refused and writes nothing",
    async (_name, words) => {
      const run = await runCli([...words], { env });
      expect(run.returncode).toBe(1);
      expect(run.stdout).toBe("");
      expect(run.stderr).toStartWith("error: owner-only: ");
      expect(run.stderr).toContain("Nothing was written.");
      // What the owner adds is told in the help, not to the agent that was refused.
      expect(run.stderr).not.toContain(OWNER_STATEMENT_FLAG);
      expect(wroteNothing()).toBe(true);
    },
  );

  test("the refusal under --json is one document", async () => {
    const run = await runCli(["brain", "pulse", "done", "o2b1", "--json"], { env });
    expect(run.returncode).toBe(1);
    expect(run.stderr).toBe("");
    expect(JSON.parse(run.stdout)).toEqual({
      ok: false,
      status: "refused",
      reason: "owner-only",
      message: expect.stringContaining("writes the board with brain_pulse"),
    });
  });

  test("flags in front of the last word, a setting's other spelling and the words behind -- change nothing", async () => {
    for (const words of [
      ["brain", "rules", "--json", "classify", "x"],
      ["brain", "repair", "--rule", "x", "undo"],
      ["brain", "settings", "set", "--json", "brain.repairs.off", "all"],
      ["brain", "settings", "unset", "--vault", folder, "repairs.off"],
      ["brain", "pulse", "name", "o2b", "--", "Shop", OWNER_STATEMENT_FLAG],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time
      const run = await runCli(words, { env });
      expect(run.returncode, words.join(" ")).toBe(1);
      expect(run.stdout + run.stderr, words.join(" ")).toContain("owner-only");
    }
    expect(wroteNothing()).toBe(true);
  });

  test("the help the refusal names tells the owner what to add", async () => {
    const helps = new Set<string>();
    for (const words of COMMANDS) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time
      const { stderr } = await runCli([...words], { env });
      helps.add(/script or terminal, o2b (.+ --help) says/.exec(stderr)![1]!);
    }
    for (const help of helps) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time
      const run = await runCli(help.split(" "), { env });
      expect(run.returncode, help).toBe(0);
      expect(run.stdout, help).toContain(`adds ${OWNER_STATEMENT_FLAG}`);
      expect(run.stdout, help).toContain("an agent never writes it");
    }
  });
});

describe("a call that is the owner's by its statement, or meets a scratch brain", () => {
  const passes = (run: { stdout: string; stderr: string }, words: string): void => {
    expect(run.stdout + run.stderr, words).not.toContain("owner-only");
    expect(run.stdout + run.stderr, words).not.toContain(OWNER_STATEMENT_FLAG);
  };

  test("the statement lets every command go on, and its handler does not see the flag", async () => {
    const stated = machine("stated", FAR_VAULT);
    for (const words of COMMANDS) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time
      passes(await runCli([...words, OWNER_STATEMENT_FLAG], { env: stated }), words.join(" "));
    }
  });

  test("a scratch brain takes every command as it stands", async () => {
    for (const words of COMMANDS) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time
      passes(await runCli([...words], { env: scratchEnv }), words.join(" "));
    }
  });

  test("a vault given on the line makes a scratch config no scratch brain", async () => {
    for (const flag of [["--vault", FAR_VAULT], [`--vault=${FAR_VAULT}`]]) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time
      const run = await runCli(["brain", "repair", "undo", "--rule", "x", ...flag], {
        env: scratchEnv,
      });
      expect(run.stderr).toStartWith("error: owner-only: ");
    }
  });

  test.each(COMMANDS.map((words) => [words.join(" "), words] as const))(
    "a child session is refused, statement or not: o2b %s",
    async (_name, words) => {
      const run = await runCli([...words, "--json", OWNER_STATEMENT_FLAG], {
        env: { ...env, OPEN_SECOND_BRAIN_SESSION_ROLE: "child" },
      });
      expect(run.returncode).toBe(1);
      expect(JSON.parse(run.stdout)).toMatchObject({ reason: "child-session" });
      expect(wroteNothing()).toBe(true);
    },
  );

  test("any other command knows no such flag", async () => {
    for (const words of [
      ["brain", "settings", "set", "dream.auto", "false"],
      ["brain", "pulse", "list"],
      ["brain", "repair", "status"],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time
      const run = await runCli([...words, OWNER_STATEMENT_FLAG], { env });
      expect(run.returncode, words.join(" ")).not.toBe(0);
      expect(run.stderr, words.join(" ")).toContain(OWNER_STATEMENT_FLAG);
      expect(run.stderr, words.join(" ")).not.toContain("owner-only");
    }
  });
});

describe("the table", () => {
  test("holds every subcommand of the board but its readers and its service", () => {
    const listed = /^usage: o2b brain pulse \[([^\]]+)\]/.exec(VERB_HELP["pulse"]!)![1]!.split("|");
    const mine = listed.filter((sub) => ownerVerbIn(["brain", "pulse", sub]) === null);
    expect(mine).toEqual(["list", "show", "trigger", "watch", "open"]);
  });

  test("reads a word its reader does not know as no word of a verb", () => {
    expect(ownerVerbIn(["view", "accept"])?.name).toBe("view accept");
    expect(ownerVerbIn(["view", null])).toBeNull();
    expect(ownerVerbIn([null, "view", "accept"])).toBeNull();
    expect(ownerVerbIn(["brain", "settings", "set", null, "all"])).toBeNull();
    expect(ownerVerbIn(["brain", "settings", "set", "dream.auto", "true"])).toBeNull();
    expect(ownerVerbIn(["brain", "pulse", "--json", "done"])).toBeNull();
    expect(ownerVerbIn([])).toBeNull();
  });
});

describe("every way in", () => {
  /** Run a program with no terminal and the environment of the real-looking brain, unmarked. */
  function run(argv: ReadonlyArray<string>) {
    const child = Bun.spawnSync([...argv], {
      cwd: folder,
      env: { ...process.env, ...env, CODEX_CI: "", CLAUDE_CODE_CHILD_SESSION: "" },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    return { code: child.exitCode, err: child.stderr.toString(), out: child.stdout.toString() };
  }

  test.each([
    ["the entry file", [process.execPath, join(ROOT, "src", "cli", "main.ts")]],
    [
      "the entry file that installs the dependencies",
      [process.execPath, join(ROOT, "src", "cli", "deps-bootstrap.ts")],
    ],
    ["the launcher of the package", [process.execPath, join(ROOT, "bin", "o2b.js")]],
  ])("%s", (_name, program) => {
    const { code, err } = run([...program, "view", "accept", "x"]);
    expect(err).toContain("error: owner-only: o2b view accept");
    expect(code).toBe(1);
    expect(wroteNothing()).toBe(true);
  });

  // The gate passes each of these, since the shell computes a word of the
  // command (`tests/hooks/pulse-gate-evidence.test.ts`).
  test.skipIf(process.platform === "win32")("words a shell puts together", () => {
    const forms = [
      'V=view; A=accept; "$O2B" "$V" $A x',
      '"$O2B" view $(echo accept) x',
      '"$O2B" view `printf %s accept` x',
      '"$O2B" view "${NOT_SET:-accept}" x',
      "V='view accept'; \"$O2B\" $V x",
      '"$O2B" view ac{cept,} x',
      'W=(view accept x); "$O2B" "${W[@]}"',
      'run() { "$O2B" "$@"; }; run view accept x',
      'for c in "view accept x"; do "$O2B" $c; done',
      "printf 'view accept x\\n' | while read -r line; do \"$O2B\" $line; done",
      "echo 'view accept x' | xargs \"$O2B\"",
      "printf '\"$O2B\" view accept x\\n' > made.sh; bash made.sh",
      '"$O2B" view $"accept" x',
    ];
    const { err } = run([
      "bash",
      "-c",
      `O2B="${join(ROOT, "scripts", "o2b")}"; export O2B\n${forms.join("\n")}`,
    ]);
    const refused = err.split("\n").filter((line) => line.startsWith("error: owner-only: "));
    expect(refused.length, err).toBe(forms.length);
    expect(wroteNothing()).toBe(true);
  });
});
