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
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";

import { VERB_HELP } from "../../src/cli/brain/help-text.ts";
import {
  MACHINE_COMMAND_SETTINGS,
  OPERATOR_ONLY_SETTINGS,
  OWNER_STATEMENT_FLAG,
  OWNER_VERB_SWITCHES,
  OWNER_VERBS,
  ownerVerbIn,
} from "../../src/core/store/constants.ts";
import { REPAIR_RULES } from "../../src/core/repairs/registry.ts";
import { runRepairs } from "../../src/core/repairs/runner.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { fixture } from "../core/repairs/fixtures/leaked-test-samples.ts";
import { repairsOn } from "../core/repairs/helpers.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const ROOT = join(import.meta.dir, "..", "..");
/** A vault that is no scratch one and does not exist. */
const FAR_VAULT = join(parse(ROOT).root, "no-such-open-second-brain-vault");

/** The words an operand test of the table may ask for; a new one is added here. */
const OPERANDS: ReadonlyArray<string> = [...OPERATOR_ONLY_SETTINGS, ...MACHINE_COMMAND_SETTINGS];

/** Every command of the table as its words, with an operand where one decides. */
const COMMANDS: ReadonlyArray<ReadonlyArray<string>> = OWNER_VERBS.flatMap((verb) => {
  const heads = verb.words.reduce<string[][]>(
    (rows, place) => rows.flatMap((row) => place.map((word) => [...row, word])),
    [[]],
  );
  const { onlyWith, operand, writesWith, writesWithSwitch } = verb;
  if (onlyWith !== undefined || writesWith !== undefined) {
    // A switch every command shares takes no word, and the operand stands before it.
    const shared = !writesWithSwitch && OWNER_VERB_SWITCHES.has(writesWith!);
    const written = writesWithSwitch || shared ? [writesWith!] : ["x", writesWith!, "x"];
    const flags = [
      ...(shared ? ["x"] : []),
      ...(onlyWith === undefined ? [] : [onlyWith]),
      ...(writesWith === undefined ? [] : written),
    ];
    return heads.map((head) => [...head, ...flags]);
  }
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
    // Nor does the role of the session that runs the tests.
    OPEN_SECOND_BRAIN_SESSION_ROLE: "",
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

  test("a form that writes nothing goes on, and only where the command heeds it", async () => {
    for (const words of COMMANDS) {
      const [entry] = OWNER_VERBS.filter(({ words: places }) =>
        places.every((place, at) => place.includes(words[at]!)),
      );
      const forms: ReadonlyArray<readonly [ReadonlyArray<string>, boolean]> = [
        [[...words, "--help"], true],
        [[...words, "--dry-run"], entry!.dryRun === true],
        [[...words, "--json", "--help"], true],
        // The value of a flag, and a word behind `--`, are no flags.
        [[...words, "--agent", "--help"], false],
        [[...words, "--agent", "--dry-run"], false],
        [[...words, "--", "--help"], false],
        [[...words, "--", "--dry-run"], false],
      ];
      for (const [form, passes] of forms) {
        // oxlint-disable-next-line no-await-in-loop -- one run at a time
        const run = await runCli([...form], { env });
        const refused = (run.stdout + run.stderr).includes("owner-only");
        expect(refused, form.join(" ")).toBe(!passes);
        expect(wroteNothing(), form.join(" ")).toBe(true);
      }
    }
  });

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
      ["brain", "rules", "--apply", "--expect-hash", "x", "restore", "x"],
      ["brain", "forget-source", "--confirm", "--folder", "--expect-hash", "x", "x"],
      ["brain", "repair", "--rule", "x", "undo"],
      ["brain", "settings", "set", "--json", "brain.repairs.off", "all"],
      ["brain", "settings", "unset", "--vault", folder, "repairs.off"],
      ["brain", "pulse", "name", "o2b", "--", "Shop", OWNER_STATEMENT_FLAG],
      // The statement as the value of another flag is that value.
      ["brain", "pulse", "reopen", "o2b1", "--reason", OWNER_STATEMENT_FLAG],
      ["mcp", "token", "mint", "--agent", OWNER_STATEMENT_FLAG],
      // A `--` that is the value of a flag ends nothing: the import is a trusted one.
      ["brain", "bank-import", "x", "--agent", "--", "--trusted-restore"],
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
    for (const words of [
      ["brain", "pulse", "name", "web", OWNER_STATEMENT_FLAG, "--", "Shop"],
      ["brain", "repair", OWNER_STATEMENT_FLAG, "undo", "--rule", "x"],
      // Behind a flag that takes no value it is the statement.
      ["brain", "pulse", "name", "web", "--clear", OWNER_STATEMENT_FLAG],
      ["bootstrap", "--token", OWNER_STATEMENT_FLAG],
      ["install", "--allow-writes", "--apply", OWNER_STATEMENT_FLAG, "--yes"],
      ["setup", "--apply", OWNER_STATEMENT_FLAG, "--allow-writes"],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time
      passes(await runCli(words, { env: stated }), words.join(" "));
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
      const answer = JSON.parse(run.stdout);
      // A command without a JSON answer of its own has its text in the envelope of the entry.
      if ("stderr" in answer) {
        expect(answer).toMatchObject({ ok: false, code: 1, stdout: "" });
        expect(answer.stderr).toStartWith("error: child-session: ");
      } else expect(answer).toMatchObject({ reason: "child-session" });
      expect(wroteNothing()).toBe(true);
    },
  );

  test("any other command knows no such flag", async () => {
    for (const words of [
      ["brain", "settings", "set", "dream.auto", "false"],
      ["brain", "pulse", "list"],
      ["brain", "repair", "status"],
      ["brain", "standing-rules", "show"],
      ["brain", "schema", "apply"],
      ["brain", "rules", "list"],
      ["brain", "forget-source", "x", "--confirm"],
      ["dream", "queue"],
      ["dream", "queue", "retry", "x"],
      ["mcp", "token", "list"],
      ["mcp", "token", "revoke", "--name", "mcp_token_x"],
      ["bootstrap", "--target", "codex", "--check"],
      ["install", "--target", "codex", "--read-only", "--apply"],
      ["install", "--target", "codex", "--apply"],
      ["setup", "--target", "codex", "--read-only", "--apply"],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time
      const run = await runCli([...words, OWNER_STATEMENT_FLAG], { env });
      expect(run.returncode, words.join(" ")).not.toBe(0);
      expect(run.stderr, words.join(" ")).toContain(OWNER_STATEMENT_FLAG);
      expect(run.stderr, words.join(" ")).not.toContain("owner-only");
    }
  });
});

describe("a form that writes nothing, against its handler", () => {
  let live: Record<string, string>;
  let restore: () => void;

  /** Every file of the brain with its text. The machine's own state holds caches a read may fill. */
  const tree = (): Record<string, string> => {
    const root = live["OPEN_SECOND_BRAIN_STORE_ROOT"]!;
    const files = readdirSync(root, { recursive: true, encoding: "utf8" })
      .map((name) => join(root, name))
      .filter((path) => statSync(path).isFile());
    return Object.fromEntries(files.map((path) => [path, readFileSync(path, "utf8")]));
  };

  // A brain with repaired targets, so that an undo has something to take back.
  beforeAll(async () => {
    const vault = join(folder, "live-vault");
    mkdirSync(vault);
    live = machine("live", vault);
    const state = join(live["HOME"]!, "state");
    Object.assign(live, {
      XDG_STATE_HOME: state,
      LOCALAPPDATA: state,
      O2B_DEVICE_ID: "dev-a",
      OPEN_SECOND_BRAIN_VIEW_TARGET: join(live["HOME"]!, "view"),
    });
    const init = await runCli(["store", "init", "--json"], { env: live });
    expect(init.returncode, init.stderr).toBe(0);
    restore = repairsOn();
    const store = openStore({
      root: live["OPEN_SECOND_BRAIN_STORE_ROOT"]!,
      device: "dev-a",
      dirs: { platform: process.platform, home: live["HOME"]!, env: live },
    });
    fixture.seed(store);
    const rules = REPAIR_RULES.filter(({ id }) => id === "leaked-test-samples");
    expect(runRepairs({ store, rules }).results[0]?.wrote).toBeGreaterThan(0);
  });

  afterAll(() => restore());

  test("--help leaves the brain as it is, with every command of the table", async () => {
    const before = tree();
    for (const words of COMMANDS) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time
      await runCli([...words, "--help"], { env: live });
      expect(tree(), words.join(" ")).toEqual(before);
    }
  });

  test("a command that has no dry run refuses the flag and leaves the brain as it is", async () => {
    const before = tree();
    for (const words of [
      ["brain", "repair", "withdraw", "leaked-test-samples"],
      ["brain", "rules", "classify", "pref-x", "--about", "environment"],
      ["brain", "rules", "restore", "pref-x", "--apply", "--expect-hash", "x"],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- one run at a time
      const dry = await runCli([...words, "--dry-run"], { env: live });
      expect(dry.returncode, words.join(" ")).toBe(2);
      expect(dry.stderr, words.join(" ")).toContain("has no --dry-run");
      expect(tree(), words.join(" ")).toEqual(before);
    }
  });

  test("a dry run of a schema apply that adopts leaves the brain as it is", async () => {
    const before = tree();
    const dry = await runCli(["brain", "schema", "apply", "--adopt-unattested", "--dry-run"], {
      env: live,
    });
    expect(dry.stdout + dry.stderr).not.toContain("owner-only");
    expect(tree()).toEqual(before);
  });

  test("a dry run of an undo names the targets and takes nothing back; the undo itself does", async () => {
    const undo = ["brain", "repair", "undo", "--rule", "leaked-test-samples"];
    const before = tree();
    const dry = await runCli([...undo, "--dry-run"], { env: live });
    expect(dry.returncode, dry.stderr).toBe(0);
    expect(dry.stdout).toMatch(/would undo [1-9]/);
    expect(tree()).toEqual(before);
    const done = await runCli(undo, { env: live });
    expect(done.stdout).toMatch(/undid [1-9]/);
    expect(tree()).not.toEqual(before);
  });
});

describe("the table", () => {
  test("holds every subcommand of the board but its readers and its service", () => {
    const listed = /^usage: o2b brain pulse \[([^\]]+)\]/.exec(VERB_HELP["pulse"]!)![1]!.split("|");
    const mine = listed.filter((sub) => ownerVerbIn(["brain", "pulse", sub]) === null);
    expect(mine).toEqual(["list", "show", "trigger", "watch", "open"]);
  });

  test("a preview and the forget of one source are nobody's alone", () => {
    for (const [line, writes] of [
      ["rules restore", false],
      ["rules restore pref-x --json", false],
      ["rules restore pref-x --apply", true],
      ["rules --json restore --apply=x pref-x", true],
      ["forget-source Notes --folder", false],
      ["forget-source --folder Notes --include-originals --json", false],
      ["forget-source --folder Notes --confirm --expect x", true],
    ] as const) {
      expect(ownerVerbIn(["brain", ...line.split(" ")]), line).toMatchObject({ writes });
    }
    for (const line of [
      "forget-source Notes/a.md --confirm",
      "forget-source --confirm --strict x",
    ]) {
      expect(ownerVerbIn(["brain", ...line.split(" ")]), line).toBeNull();
    }
  });

  test("a flag that takes a value of one command alone is read by the command", () => {
    const stated = (line: string) => ownerVerbIn(line.split(" "))?.statedAt;
    expect(stated(`brain rules restore pref-x --apply ${OWNER_STATEMENT_FLAG}`)).toEqual([5]);
    expect(stated(`view accept page.md --apply ${OWNER_STATEMENT_FLAG}`)).toEqual([]);
  });

  test("a call that holds the words of two verbs is judged by the one that writes", () => {
    for (const line of [
      "withdraw r --target undo --dry-run",
      "withdraw r --agent undo --dry-run",
      "withdraw r --run undo --dry-run",
      "--agent undo --dry-run withdraw r",
    ]) {
      const found = ownerVerbIn(["brain", "repair", ...line.split(" ")]);
      expect(found, line).toMatchObject({ name: "brain repair withdraw", writes: true });
    }
    const undo = ownerVerbIn(["brain", "repair", "undo", "--rule", "r", "--dry-run"]);
    expect(undo).toMatchObject({ name: "brain repair undo", writes: false });
  });

  test("a word of a verb as the value of another subcommand's flag makes no verb", () => {
    for (const line of [
      "dream queue cancel i --reason reject",
      "dream queue retry i --reason approve",
      "dream queue --json cancel i --reason reject",
      "dream queue --vault=v --json cancel i --reason reject",
      "brain repair run --rule undo",
      // Before the subcommand as well: the value of a flag is not it.
      "brain repair --agent undo status",
      "brain repair --json --agent withdraw --rule undo run",
      "brain rules --topic classify list",
      "dream queue --vault approve cancel i",
      "brain rules list --topic classify",
    ]) {
      expect(ownerVerbIn(line.split(" ")), line).toBeNull();
    }
    const undo = ownerVerbIn("brain repair undo --rule withdraw --dry-run".split(" "));
    expect(undo).toMatchObject({ name: "brain repair undo", writes: false });
    // A word that may be a flag or nothing leaves the place open.
    expect(ownerVerbIn(["dream", "queue", null, "approve", "i"])).not.toBeNull();
    // So does such a word as the value of a flag.
    expect(ownerVerbIn(["brain", "repair", "--agent", null, "undo"])).not.toBeNull();
    expect(ownerVerbIn(["brain", "repair", "--agent", null, "status", "undo"])).not.toBeNull();
  });

  test("a flag that takes no value leaves the word behind it a flag", () => {
    for (const line of ["undo --worker --dry-run", "--worker undo --dry-run --rule x"]) {
      const found = ownerVerbIn(["brain", "repair", ...line.split(" ")]);
      expect(found, line).toMatchObject({ name: "brain repair undo", writes: false });
    }
    expect(ownerVerbIn("brain repair --worker run --rule undo".split(" "))).toBeNull();
  });

  test("a program gets its writer back by the owner alone, in every form that writes", () => {
    const words = ["--target", "codex", "--allow-writes", "--apply"];
    // Every order of the flags, for each reads the two wherever they stand.
    const orders = words.map((_, at) => [...words.slice(at), ...words.slice(0, at)]);
    const asking = [
      ["--allow-writes", "--yes", "--apply"],
      ["--apply", "--json", "--allow-writes"],
      ["--allow-writes", "--apply", "--vault", "--dry-run"],
    ];
    for (const verb of ["install", "setup"]) {
      for (const flags of [...orders, ...asking]) {
        const name = `${verb} --allow-writes`;
        expect(ownerVerbIn([verb, ...flags]), flags.join(" ")).toMatchObject({
          name,
          writes: true,
        });
      }
      const flags = ["--target", "codex", "--allow-writes"];
      expect(ownerVerbIn([verb, ...flags])).toMatchObject({ writes: false });
      expect(ownerVerbIn([verb, ...flags, "--apply", "--help"])).toMatchObject({ writes: false });
      expect(ownerVerbIn([verb, "--target", "codex", "--read-only", "--apply"])).toBeNull();
      expect(ownerVerbIn([verb, "--target", "codex", "--apply"])).toBeNull();
    }
    const dry = ["--allow-writes", "--apply", "--dry-run"];
    expect(ownerVerbIn(["install", ...dry])).toMatchObject({ writes: false });
    // Setup has no dry run, and refuses the flag itself.
    expect(ownerVerbIn(["setup", ...dry])).toMatchObject({ writes: true });
  });

  // The words of a flag's declaration, in the parser's schema of a command.
  const DECLARED_RE = /"?([a-z][a-z-]*)"?: \{ type: "(boolean|string|string-array)"/g;
  test("the list of flags that take no value is the one of the commands", () => {
    const switches = new Set<string>();
    const valued = new Set<string>();
    for (const file of [
      ...[
        "bank-import",
        "forget-source",
        "pulse",
        "pulse-owner",
        "redaction",
        "repair",
        "rules",
        "secret",
        "settings",
        "standing-rules",
      ].map((name) => `brain/verbs/${name}.ts`),
      ...["brain/verbs/schema.ts", "view.ts", "dream/queue.ts"],
      ...["bootstrap/run.ts", "bootstrap/token-cli.ts"],
      ...["install/install.ts", "setup.ts"],
    ]) {
      const source = readFileSync(join(ROOT, "src", "cli", file), "utf8");
      const found = [...source.matchAll(DECLARED_RE)];
      expect(found.length, file).toBeGreaterThan(0);
      for (const [, name, type] of found)
        (type === "boolean" ? switches : valued).add(`--${name!}`);
    }
    // A flag that takes a value in one command and none in another is marked in the entry of the other.
    const marked = OWNER_VERBS.flatMap(({ writesWith, writesWithSwitch }) =>
      writesWithSwitch ? [writesWith!] : [],
    );
    const both = [...switches].filter((name) => valued.has(name));
    expect(both).toEqual([...new Set(marked)]);
    expect(
      [...new Set([...switches, OWNER_STATEMENT_FLAG])]
        .filter((name) => !both.includes(name))
        .toSorted(),
    ).toEqual([...OWNER_VERB_SWITCHES].toSorted());
    expect([...valued].filter((name) => OWNER_VERB_SWITCHES.has(name))).toEqual([]);
  });

  test("a setting is judged by its name, not by its value or that of a flag", () => {
    for (const line of [
      "set dream.auto false --agent integrity",
      "set dream.auto integrity",
      "set --agent integrity dream.auto false",
      "set --agent=integrity dream.auto false",
    ]) {
      expect(ownerVerbIn(["brain", "settings", ...line.split(" ")]), line).toBeNull();
    }
    for (const line of [
      "set --agent x integrity.embedding_abi off",
      "set --json integrity.embedding_abi off",
      "unset -- integrity.embedding_abi",
    ]) {
      expect(ownerVerbIn(["brain", "settings", ...line.split(" ")]), line).not.toBeNull();
    }
    // A computed word may be no word at all, or a flag with its value.
    expect(ownerVerbIn(["brain", "settings", "set", null, "repairs.off", "all"])).not.toBeNull();
  });

  test("reads a word its reader does not know as no word of a verb", () => {
    expect(ownerVerbIn(["view", "accept"])).toMatchObject({ name: "view accept", writes: false });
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
    const { code, err } = run([...program, "view", "accept", "x", "--apply", "y"]);
    expect(err).toContain("error: owner-only: o2b view accept");
    expect(code).toBe(1);
    expect(wroteNothing()).toBe(true);
  });

  test("a call with an environment that holds nothing but the place of the brain", () => {
    const { CODEX_CI: _mark, OPEN_SECOND_BRAIN_SESSION_ROLE: _role, ...place } = env;
    // Windows starts no program without its system folder.
    const system = process.env["SystemRoot"];
    const child = Bun.spawnSync(
      [process.execPath, join(ROOT, "src", "cli", "main.ts"), "view", "accept", "x", "--apply=y"],
      {
        cwd: folder,
        env: system === undefined ? place : { ...place, SystemRoot: system },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    expect(child.stderr.toString()).toContain("error: owner-only: o2b view accept");
    expect(child.exitCode).toBe(1);
    expect(wroteNothing()).toBe(true);
  });

  // The gate passes each of these, since the shell computes a word of the
  // command (`tests/hooks/pulse-gate-evidence.test.ts`).
  test.skipIf(process.platform === "win32")("words a shell puts together", () => {
    const forms = [
      'V=view; A=accept; "$O2B" "$V" $A x --apply y',
      '"$O2B" view $(echo accept) x --apply y',
      '"$O2B" view `printf %s accept` x --apply y',
      '"$O2B" view "${NOT_SET:-accept}" x --apply y',
      "V='view accept'; \"$O2B\" $V x --apply y",
      '"$O2B" view ac{cept,} x --apply y',
      'W=(view accept x --apply y); "$O2B" "${W[@]}"',
      'run() { "$O2B" "$@"; }; run view accept x --apply y',
      'for c in "view accept x --apply y"; do "$O2B" $c; done',
      "printf 'view accept x --apply y\\n' | while read -r line; do \"$O2B\" $line; done",
      "echo 'view accept x --apply y' | xargs \"$O2B\"",
      "printf '\"$O2B\" view accept x --apply y\\n' > made.sh; bash made.sh",
      '"$O2B" view $"accept" x --apply y',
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
