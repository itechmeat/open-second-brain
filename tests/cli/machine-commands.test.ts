/**
 * A command Open Second Brain runs because a setting names it is named by
 * this machine alone: what stands in the settings of a brain is not run, is
 * said once where it would have run, is copied nowhere, and is named by both
 * doctors; the owner sets the command on this machine with one call.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

import { brainConfigPath } from "../../src/core/brain/paths.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { SETTING_SET_KIND } from "../../src/core/store/constants.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { brainTreeDigest, switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import {
  contest,
  markingCommand,
  resolverBlock,
  resolverLine,
} from "../helpers/resolver-command.ts";
import { runCli } from "../helpers/run-cli.ts";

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
  const findingsOf = async (): Promise<Finding[]> => {
    const r = await cli(["brain", "doctor", "--json"]);
    const answer = JSON.parse(r.stdout) as Record<string, Omit<Finding, "stream">[] | undefined>;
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

  test("nothing where neither names one", async () => {
    env = makeStoreEnv("o2b-command-doctor-none-", { dualWrite: false });
    expect(await findingsOf()).toEqual([]);
    const plain = await cli(["doctor", "--json"]);
    expect(plain.stdout).toContain('"machine_commands"');
  });
});
