/**
 * A command Open Second Brain runs because a setting names it is named by
 * this machine alone: what stands in the settings of a brain is not run, is
 * said once where it would have run, is copied nowhere, and is named by both
 * doctors; the owner sets the command on this machine with one call.
 * Settings that cannot be read are said to be, and no doctor shows a value.
 */
import { afterEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { cmdBrainSettings } from "../../src/cli/brain/verbs/settings.ts";
import { brainConfigPath } from "../../src/core/brain/paths.ts";
import { lockDirSync } from "../../src/core/fs-lock.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import {
  OWNER_STATEMENT_FLAG,
  SETTING_SET_KIND,
  STORE_ROOT_ENV,
} from "../../src/core/store/constants.ts";
import { noteLockTarget } from "../../src/core/store/local-lock.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { resolveConfiguredStoreRoot } from "../../src/core/store/store-paths.ts";
import { brainTreeDigest, switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import {
  contest,
  markingCommand,
  resolverBlock,
  resolverLine,
} from "../helpers/resolver-command.ts";
import { runCli } from "../helpers/run-cli.ts";

const LOCK_WAIT = "OPEN_SECOND_BRAIN_LOCK_WAIT_MS";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

const cli = (args: ReadonlyArray<string>) =>
  runCli(args, { env: { OPEN_SECOND_BRAIN_CONFIG: env!.configPath } });

const scan = (...more: string[]) =>
  cli(["brain", "hygiene", "scan", "--detectors", "conflicts", ...more]);

const inBrainYaml = (e: StoreEnv, command: string): void =>
  appendFileSync(brainConfigPath(e.vault), resolverBlock(command));

function inStore(e: StoreEnv, key: string, value: unknown): void {
  appendRecord(openStore({ root: e.storeRoot, device: "dev-b" }), {
    partition: "shared",
    stream: "settings",
    kind: SETTING_SET_KIND,
    agent: "test",
    body: { authority: "human", key, value },
  });
}

/** How often `text` names the setting with the way to set it. */
const sentences = (text: string): number =>
  text.split("o2b brain settings set hygiene.resolver_cmd").length - 1;

/** A machine with files or a switched one, with contested facts about two things. */
function brain(kind: "files" | "store"): StoreEnv {
  const e = makeStoreEnv(`o2b-command-${kind}-`, { dualWrite: false });
  env = e;
  if (kind === "store") switchDevice(e.storeRoot);
  contest(e.vault);
  contest(e.vault, "globex");
  return e;
}

const PLACES: ReadonlyArray<{
  readonly name: string;
  readonly kind: "files" | "store";
  readonly put: (e: StoreEnv, command: string) => void;
}> = [
  { name: "_brain.yaml", kind: "files", put: inBrainYaml },
  {
    name: "a record of the field",
    kind: "store",
    put: (e, command) => inStore(e, "brain.hygiene.resolver_cmd", command),
  },
  {
    name: "a record of the whole block",
    kind: "store",
    put: (e, command) =>
      inStore(e, "brain.hygiene", { dedup_threshold: 0.9, resolver_cmd: command }),
  },
];

describe("a resolver the brain names", () => {
  for (const place of PLACES) {
    test(`in ${place.name}: is not run and is said once`, async () => {
      const e = brain(place.kind);
      const command = markingCommand(e.parent, "of-the-brain");
      place.put(e, command.line);
      const found = await scan("--json");
      expect(found.returncode).toBe(0);
      const report = JSON.parse(found.stdout) as {
        findings: Array<{ id: string; proposed_action: string }>;
      };
      expect(report.findings.map((f) => f.proposed_action)).toEqual(["review", "review"]);
      expect(command.ran()).toBe(false);
      expect(sentences(found.stderr)).toBe(1);
      expect(found.stderr).not.toContain("of-the-brain");
      expect(found.stderr).not.toContain(e.parent);

      const applied = await cli([
        "brain",
        "hygiene",
        "apply",
        "--detectors",
        "conflicts",
        "--ids",
        report.findings[0]!.id,
        "--dry-run",
      ]);
      expect(command.ran()).toBe(false);
      expect(sentences(applied.stderr)).toBe(1);
    });

    test(`in ${place.name}: the command of this machine runs in its place`, async () => {
      const e = brain(place.kind);
      const brains = markingCommand(e.parent, "of-the-brain");
      const own = markingCommand(e.parent, "of-this-machine");
      place.put(e, brains.line);
      appendFileSync(e.configPath, resolverLine(own.line));
      const found = await scan();
      expect(found.returncode).toBe(0);
      expect([brains.ran(), own.ran()]).toEqual([false, true]);
      expect(sentences(found.stderr)).toBe(0);
    });
  }

  test("nothing is said where there is nothing to resolve", async () => {
    const e = makeStoreEnv("o2b-command-quiet-", { dualWrite: false });
    env = e;
    inBrainYaml(e, "resolve.sh");
    const found = await scan();
    expect(found.returncode).toBe(0);
    expect(sentences(found.stderr)).toBe(0);
  });

  test("settings beside the store that cannot be read hide no command the store names", async () => {
    const e = brain("store");
    const command = markingCommand(e.parent, "of-the-brain");
    inStore(e, "brain.hygiene.resolver_cmd", command.line);
    appendFileSync(brainConfigPath(e.vault), "hygiene: [\n");
    const found = await scan();
    expect(found.returncode).toBe(0);
    expect(command.ran()).toBe(false);
    expect(sentences(found.stderr)).toBe(1);
  });

  test("a line of this machine that holds no text is said and nothing runs", async () => {
    const e = brain("files");
    const command = markingCommand(e.parent, "of-the-brain");
    inBrainYaml(e, command.line);
    appendFileSync(e.configPath, "brain_hygiene_resolver_cmd: 5\n");
    const found = await scan();
    expect(found.returncode).toBe(0);
    expect(command.ran()).toBe(false);
    expect(found.stderr).toContain("brain_hygiene_resolver_cmd");
  });

  test("a brain whose settings cannot be read does not stop the command of this machine", async () => {
    const e = brain("files");
    const own = markingCommand(e.parent, "of-this-machine");
    appendFileSync(e.configPath, resolverLine(own.line));
    appendFileSync(brainConfigPath(e.vault), "hygiene:\n  dedup_threshold: 7\n");
    await scan();
    expect(own.ran()).toBe(true);
  });
});

describe("the owner sets the command on this machine", () => {
  for (const kind of ["files", "store"] as const) {
    test(`on a machine with ${kind}: the line is written and the command runs`, async () => {
      const e = brain(kind);
      const command = markingCommand(e.parent, "typed");
      const before = brainTreeDigest(e.vault);
      const set = await cli([
        "brain",
        "settings",
        "set",
        "hygiene.resolver_cmd",
        command.line,
        "--json",
      ]);
      expect([set.returncode, set.stderr]).toEqual([0, ""]);
      expect(JSON.parse(set.stdout)).toEqual({
        name: "hygiene.resolver_cmd",
        config_key: "brain_hygiene_resolver_cmd",
        path: e.configPath,
        ok: true,
        changed: true,
      });
      expect(readFileSync(e.configPath, "utf8")).toContain(resolverLine(command.line));
      expect(brainTreeDigest(e.vault)).toBe(before);
      await scan();
      expect(command.ran()).toBe(true);
    });
  }

  test("beside another command it fails, names the line and writes nothing", async () => {
    const e = brain("files");
    appendFileSync(e.configPath, resolverLine("./mine.sh"));
    const before = readFileSync(e.configPath, "utf8");
    const other = await cli(["brain", "settings", "set", "hygiene.resolver_cmd", "./other.sh"]);
    expect(other.returncode).toBe(1);
    expect(other.stderr).toContain("brain_hygiene_resolver_cmd");
    expect(other.stderr).toContain("line 2");
    expect(other.stderr).not.toContain("mine.sh");
    expect(readFileSync(e.configPath, "utf8")).toBe(before);
    const same = await cli(["brain", "settings", "set", "hygiene.resolver_cmd", "./mine.sh"]);
    expect(same.returncode).toBe(0);
    expect(readFileSync(e.configPath, "utf8")).toBe(before);
  });

  test("of two calls at once one sets its command, and the other names the line that stands", async () => {
    const e = brain("files");
    const said: string[] = [];
    const streams = [process.stdout, process.stderr].map((stream) =>
      spyOn(stream, "write").mockImplementation((text) => said.push(String(text)) > 0),
    );
    const typed = ["./one.sh", "./two.sh"];
    let codes: number[];
    try {
      codes = await Promise.all(
        typed.map((command) => cmdBrainSettings(["set", "hygiene.resolver_cmd", command])),
      );
    } finally {
      for (const stream of streams) stream.mockRestore();
    }
    expect(codes.toSorted()).toEqual([0, 1]);
    const lines = readFileSync(e.configPath, "utf8").split("\n");
    expect(lines.filter((line) => line.startsWith("brain_hygiene_resolver_cmd"))).toEqual([
      resolverLine(typed[codes.indexOf(0)]!).trimEnd(),
    ]);
    const refused = said.filter((text) => text.startsWith("error: "));
    expect(refused).toHaveLength(1);
    expect(refused[0]).toContain("line 2");
    expect(refused[0]).toContain("nothing was written");
  });

  test("a call that cannot have the file to itself fails and writes nothing", async () => {
    const e = brain("files");
    const before = readFileSync(e.configPath, "utf8");
    const target = noteLockTarget(e.configPath);
    mkdirSync(dirname(target), { recursive: true });
    const release = lockDirSync(target, { stale: 60_000 });
    const waitBefore = process.env[LOCK_WAIT];
    process.env[LOCK_WAIT] = "50";
    const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      expect(await cmdBrainSettings(["set", "hygiene.resolver_cmd", "./one.sh"])).toBe(1);
    } finally {
      release();
      stderr.mockRestore();
      if (waitBefore === undefined) delete process.env[LOCK_WAIT];
      else process.env[LOCK_WAIT] = waitBefore;
    }
    expect(readFileSync(e.configPath, "utf8")).toBe(before);
  });

  test("a configuration that can be neither read nor written fails with one line", async () => {
    const e = brain("files");
    // A file stands where the folder of the configuration would be, on every system.
    const config = join(e.parent, "blocked", "config.yaml");
    writeFileSync(join(e.parent, "blocked"), "");
    const set = ["brain", "settings", "set", "hygiene.resolver_cmd", "./typed.sh"];
    // Nothing says that this is a scratch brain, so the call states the owner.
    const refused = await runCli([...set, "--vault", e.vault, OWNER_STATEMENT_FLAG], {
      env: { OPEN_SECOND_BRAIN_CONFIG: config, OPEN_SECOND_BRAIN_SESSION_ROLE: "" },
    });
    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toStartWith("error: settings set failed: ");
    expect(refused.stderr.trimEnd().split("\n")).toHaveLength(1);
  });

  test("a blank command is refused, and get and unset name the line of this machine", async () => {
    const e = brain("files");
    const before = readFileSync(e.configPath, "utf8");
    const blank = await cli(["brain", "settings", "set", "hygiene.resolver_cmd", "  "]);
    expect(blank.returncode).toBe(1);
    for (const verb of ["get", "unset"]) {
      const refused = await cli(["brain", "settings", verb, "hygiene.resolver_cmd"]);
      expect([verb, refused.returncode]).toEqual([verb, 2]);
      expect(refused.stderr).toContain("brain_hygiene_resolver_cmd");
    }
    expect(readFileSync(e.configPath, "utf8")).toBe(before);
  });
});

describe("the doctors name what is left", () => {
  interface Finding {
    readonly stream: "warnings" | "uncertain";
    readonly code: string;
    readonly path?: string;
    readonly message: string;
  }
  type Answer = Record<string, Omit<Finding, "stream">[] | undefined>;
  const brainDoctor = async (): Promise<Answer> =>
    JSON.parse((await cli(["brain", "doctor", "--json"])).stdout) as Answer;
  const findingsOf = async (): Promise<Finding[]> => {
    const answer = await brainDoctor();
    return (["warnings", "uncertain"] as const).flatMap((stream) =>
      (answer[stream] ?? [])
        .filter((found) => found.code.startsWith("command-in-"))
        .map((found) => ({ ...found, stream })),
    );
  };

  test("a line in the brain and one in this machine's configuration, without the command", async () => {
    const e = makeStoreEnv("o2b-command-doctor-", { dualWrite: false });
    env = e;
    writeFileSync(
      brainConfigPath(e.vault),
      `schema_version: 1\n${resolverBlock("./brains-secret.sh")}`,
    );
    appendFileSync(e.configPath, resolverLine("./machines-secret.sh"));
    const issues = await findingsOf();
    expect(issues.map((i) => [i.code, i.stream, i.path])).toEqual([
      ["command-in-brain-settings", "warnings", brainConfigPath(e.vault)],
      ["command-in-machine-config", "uncertain", e.configPath],
    ]);
    expect(issues[0]!.message).toContain("line 4");
    expect(issues[0]!.message).toContain("o2b brain settings set hygiene.resolver_cmd");
    expect(issues[1]!.message).toContain("line 2");

    const plain = await cli(["doctor", "--json"]);
    const { checks } = JSON.parse(plain.stdout) as {
      checks: Array<{ name: string; ok: boolean; message: string }>;
    };
    const check = checks.find((c) => c.name === "machine_commands")!;
    expect(check.ok).toBe(true);
    expect(check.message).toContain("line 4");
    expect(check.message).toContain("line 2");
    expect(JSON.stringify(issues) + check.message).not.toContain("secret.sh");
  });

  test("a record of the store", async () => {
    const e = makeStoreEnv("o2b-command-doctor-store-", { legacyTree: false });
    env = e;
    switchDevice(e.storeRoot);
    inStore(e, "brain.hygiene", { resolver_cmd: "./brains-secret.sh" });
    const issues = await findingsOf();
    expect(issues.map((i) => [i.code, i.stream])).toEqual([
      ["command-in-brain-settings", "warnings"],
    ]);
    expect(issues[0]!.message).toContain("hygiene.resolver_cmd");
    expect(issues[0]!.message).not.toContain("secret.sh");
  });

  /** What the plain doctor says of the commands; its check never fails. */
  const plainMessage = async (): Promise<string> => {
    const plain = await cli(["doctor", "--json"]);
    const { checks } = JSON.parse(plain.stdout) as {
      checks: Array<{ name: string; ok: boolean; message: string }>;
    };
    const found = checks.filter(({ name }) => name === "machine_commands");
    expect(found.map(({ ok }) => ok)).toEqual([true]);
    return found[0]!.message;
  };
  const NONE = "no setting names a command for contested facts";

  test("nothing where neither names one", async () => {
    env = makeStoreEnv("o2b-command-doctor-none-", { dualWrite: false });
    expect(await findingsOf()).toEqual([]);
    expect(await plainMessage()).toBe(NONE);
  });

  test("nothing on a switched machine whose records name none", async () => {
    const e = makeStoreEnv("o2b-command-doctor-none-store-", { legacyTree: false });
    env = e;
    switchDevice(e.storeRoot);
    inStore(e, "brain.hygiene", { dedup_threshold: 0.8 });
    expect(await findingsOf()).toEqual([]);
    expect(await plainMessage()).toBe(NONE);
  });

  test("a record of the store, in the plain doctor too", async () => {
    const e = makeStoreEnv("o2b-command-plain-store-", { legacyTree: false });
    env = e;
    switchDevice(e.storeRoot);
    inStore(e, "brain.hygiene.resolver_cmd", "./brains-secret.sh");
    const said = await plainMessage();
    expect(said).toContain("hygiene.resolver_cmd");
    expect(said).not.toContain("secret.sh");
  });

  const UNREADABLE: ReadonlyArray<readonly [what: string, text: string]> = [
    ["a line that is no setting", "hygiene:\n  resolver_cmd ./brains-secret.sh\n"],
    ["a key that is none", "hygiene:\n  resolver cmd ./brains-secret.sh: 1\n"],
    ["a block in one line", 'hygiene: {resolver_cmd: "./brains-secret.sh"}\n'],
    ["a block that is a list", "hygiene: [resolver_cmd, ./brains-secret.sh]\n"],
  ];
  for (const [what, text] of UNREADABLE) {
    test(`settings that cannot be read, ${what}: said, and no value shown`, async () => {
      const e = makeStoreEnv("o2b-command-unreadable-", { dualWrite: false });
      env = e;
      writeFileSync(brainConfigPath(e.vault), `schema_version: 1\n${text}`);
      appendFileSync(e.configPath, resolverLine("./machines-secret.sh"));
      const said = await plainMessage();
      expect(said).toContain("could not be read");
      expect(said).toContain(brainConfigPath(e.vault));
      expect(said).not.toContain(NONE);
      // The line of this machine is named all the same.
      expect(said).toContain("line 2");

      const full = await cli(["brain", "doctor", "--json"]);
      expect(full.returncode).not.toBe(0);
      expect(full.stdout + full.stderr).toContain(brainConfigPath(e.vault));
      expect(said + full.stdout + full.stderr).not.toContain("secret.sh");
    });
  }

  test("a block that is no map is settings that cannot be read, where no line names a command", async () => {
    const e = makeStoreEnv("o2b-command-scalar-", { dualWrite: false });
    env = e;
    writeFileSync(brainConfigPath(e.vault), "schema_version: 1\nhygiene: 42\n");
    const said = await plainMessage();
    expect(said).toContain("could not be read");
    expect(said).not.toContain(NONE);
  });

  test("a vault given on the line is judged by the store the settings are read from", async () => {
    const e = makeStoreEnv("o2b-command-other-vault-", { legacyTree: false, partitions: [] });
    env = e;
    // The default store, which lies in the vault, so each vault names another one.
    delete process.env[STORE_ROOT_ENV];
    const storeRoot = resolveConfiguredStoreRoot(e.configPath).root;
    initStore({ root: storeRoot, partitions: ["shared", "private"] });
    env = { ...e, storeRoot };
    switchDevice(storeRoot);
    inStore(env, "brain.hygiene.resolver_cmd", "./brains-secret.sh");
    const other = join(e.parent, "other");
    mkdirSync(other);
    const itsOwn = resolveConfiguredStoreRoot(e.configPath, other).root;
    expect(itsOwn).not.toBe(storeRoot);
    initStore({ root: itsOwn, partitions: ["shared", "private"] });
    const plain = await cli(["doctor", "--json", "--vault", other]);
    const { checks } = JSON.parse(plain.stdout) as {
      checks: Array<{ name: string; message: string }>;
    };
    const check = checks.find(({ name }) => name === "machine_commands")!;
    expect(check.message).toContain("hygiene.resolver_cmd");
  });

  test("a folder in the place of the settings file is settings that cannot be read", async () => {
    const e = makeStoreEnv("o2b-command-folder-", { dualWrite: false });
    env = e;
    const path = brainConfigPath(e.vault);
    if (existsSync(path)) unlinkSync(path);
    mkdirSync(path, { recursive: true });
    expect(await plainMessage()).toContain("could not be read");
  });

  for (const [which, mode] of [
    ["the vault", 0o000],
    ["the list of the vault", 0o111],
    ["the folder of the brain", 0o000],
  ] as const) {
    test.skipIf(CHMOD_CANNOT_DENY)(
      `where ${which} cannot be read, the line of this machine is named all the same`,
      async () => {
        const e = makeStoreEnv("o2b-command-denied-", { dualWrite: false });
        env = e;
        appendFileSync(e.configPath, resolverLine("./machines-secret.sh"));
        const settings = brainConfigPath(e.vault);
        const denied = which === "the folder of the brain" ? dirname(settings) : e.vault;
        chmodSync(denied, mode);
        try {
          const said = await plainMessage();
          expect(said).toContain(`${settings}: the settings there could not be read`);
          expect(said).toContain("(EACCES)");
          expect(said).toContain(`${e.configPath}: line 2`);
          const issues = await findingsOf();
          expect(issues.map((i) => [i.code, i.stream, i.path])).toEqual([
            ["command-in-machine-config", "uncertain", e.configPath],
          ]);
          expect(said + JSON.stringify(issues)).not.toContain("secret.sh");
          // The folder to open is named, not a readable one inside it.
          const shut = mode === 0o111 ? denied : dirname(settings);
          expect((await brainDoctor())["errors"]?.map(({ path }) => path)).toEqual([shut]);
        } finally {
          chmodSync(denied, 0o755);
        }
      },
    );
  }

  test("of two lines of one setting the last counts, and the first is said to do nothing", async () => {
    const e = makeStoreEnv("o2b-command-two-lines-", { dualWrite: false });
    env = e;
    appendFileSync(e.configPath, resolverLine("./first.sh") + resolverLine("./second.sh"));
    const [first, second, ...more] = (await findingsOf()).map(({ message }) => message);
    expect(more).toEqual([]);
    expect(first).toContain("line 2");
    expect(first).toContain("has no effect");
    expect(first).toContain("line 3");
    expect(first).not.toContain("runs here");
    expect(second).toContain("line 3");
    expect(second).toContain("runs here");
  });
});

describe("the call that names the command", () => {
  test("shows its quotes wherever it is written", async () => {
    const call = 'o2b brain settings set hygiene.resolver_cmd "<command>"';
    const e = brain("files");
    inBrainYaml(e, "./brains.sh");
    const said = [
      (await scan()).stderr,
      (await cli(["doctor", "--json"])).stdout.replaceAll('\\"', '"'),
      (await cli(["brain", "hygiene", "--help"])).stdout,
    ];
    expect(said.map((text) => text.replace(/\s+/g, " ").includes(call))).toEqual([
      true,
      true,
      true,
    ]);
  });

  test("typed without quotes is refused with the quoted form, and nothing is written", async () => {
    const e = brain("files");
    const before = readFileSync(e.configPath, "utf8");
    const bare = ["brain", "settings", "set", "hygiene.resolver_cmd", "node", "resolve.mjs"];
    const refused = await cli(bare);
    expect(refused.returncode).toBe(2);
    expect(refused.stderr).toContain('o2b brain settings set <name> "<value>"');
    expect(refused.stderr).toContain("double quotes");
    expect(readFileSync(e.configPath, "utf8")).toBe(before);
  });
});
