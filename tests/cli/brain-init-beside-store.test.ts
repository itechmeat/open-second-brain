/**
 * A vault whose brain is in the store, on a machine that has not recorded
 * its switch: a second machine that received the vault by sync, where
 * `o2b init` never ran. It reads the store only because the vault has no
 * `Brain/` folder (`src/core/store/store-only.ts`), so a command that makes
 * the folder there hides the records. `o2b brain init` refuses and names
 * the command that connects the machine, the diagnostics name the same one,
 * and `o2b brain migrate-store` switches the machine without a folder that
 * sync would carry to the next.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { openInstall } from "../../src/core/install/index.ts";
import { readDeviceId } from "../../src/core/config.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { readPartitionCut } from "../../src/core/store/state-digest.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import {
  MIGRATION_COHORT_KIND,
  MIGRATION_DONE_KIND,
  MIGRATION_STREAM,
} from "../../src/core/store/switch-facts.ts";
import { connectStoreCommand } from "../../src/core/shell-quote.ts";
import { storeOnlyMode } from "../../src/core/store/store-only.ts";
import { MCPServer } from "../../src/mcp/index.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import {
  makeStoreEnv,
  type StoreEnv,
  type StoreEnvOptions,
} from "../core/store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { markerOperation } from "../helpers/store-migration-site.ts";
import { treeSnapshot } from "../helpers/vault-digest.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const { bootstrapBrain } = await openInstall().brain();

let env: StoreEnv;

/** `o2b brain init` for `vault`, with what the command hands it. */
const init = (vault: string) =>
  bootstrapBrain(vault, { configPath: env.configPath, ...markerOperation(env.configPath) });

function start(options: StoreEnvOptions = {}): void {
  env = makeStoreEnv("o2b-init-store-", { legacyTree: false, ...options });
  writeFileSync(join(env.vault, "note.md"), "# Note\n");
}

/** Run a verb on the test's vault and machine config, as a new command would. */
const o2b = (...args: string[]) =>
  runCli([...args, "--vault", env.vault], {
    env: {
      OPEN_SECOND_BRAIN_CONFIG: env.configPath,
      OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION: "true",
    },
  });

const recordRule = (topic: string) =>
  o2b(
    ...["brain", "feedback", "--topic", topic, "--signal", "positive"],
    ...["--principle", `Prefer ${topic}`, "--force-confirmed"],
  );

const findsRule = async (topic: string) =>
  (await o2b("brain", "query", "--topic", topic)).stdout.includes(`pref-${topic}`);

/** The answer of one MCP tool of this machine, as text. */
async function askTool(name: string, reach: "local" | "remote" = "local"): Promise<string> {
  const machine = { vault: env.vault, configPath: env.configPath };
  const server = new MCPServer(machine, { reach });
  const request = { jsonrpc: "2.0", id: 1, method: "tools/call" } as const;
  return JSON.stringify(
    await server.handleRequest({ ...request, params: { name, arguments: {} } }),
  );
}

const mode = () => storeOnlyMode({ vault: env.vault, configPath: env.configPath }).reason;
const hasTree = () => existsSync(join(env.vault, "Brain"));

beforeEach(() => start());
afterEach(() => env.cleanup());

describe("o2b brain init on a vault without Brain/ whose store holds records", () => {
  test("creates nothing, and the command it names connects the machine", async () => {
    await recordRule("tea");
    const before = treeSnapshot(env.parent);

    for (const extra of [[], ["--json"], ["--force"], ["--starter"]]) {
      // oxlint-disable-next-line no-await-in-loop -- one form at a time
      const init = await o2b("brain", "init", ...extra);
      expect(init.returncode).toBe(1);
      expect(init.stderr).toContain(`lives in the brain store at ${env.storeRoot}`);
      expect(init.stderr).toContain("Run `o2b init --vault` with the path of this vault");
    }
    expect(treeSnapshot(env.parent)).toEqual(before);
    expect(await findsRule("tea")).toBe(true);

    expect((await o2b("init")).returncode).toBe(0);

    expect(mode()).toBe("device-switched");
    expect(hasTree()).toBe(false);
    expect(await findsRule("tea")).toBe(true);
    // The switch is on record, so the verb is back to what it does there.
    expect((await o2b("brain", "init")).returncode).toBe(0);
    expect(hasTree()).toBe(false);
  });

  test("the named command connects a machine that never wrote anything", async () => {
    await recordRule("tea");
    // The second machine: its config names the vault, and it has no device id yet.
    delete process.env["O2B_DEVICE_ID"];
    expect(readDeviceId(env.configPath)).toBeNull();

    expect((await o2b("init")).stdout).toContain("vault bound to the brain store");

    expect(readDeviceId(env.configPath)).not.toBeNull();
    expect(mode()).toBe("device-switched");
    expect(await findsRule("tea")).toBe(true);
  });

  test("a store that cannot be read is said, and nothing is created", async () => {
    await recordRule("tea");
    writeFileSync(join(env.storeRoot, "shared", "store.json"), "{ not json");
    const before = treeSnapshot(env.vault);

    const init = await o2b("brain", "init");

    expect(init.returncode).toBe(1);
    expect(init.stderr).toContain("cannot be read");
    expect(init.stderr).toContain("nothing was created");
    expect(treeSnapshot(env.vault)).toEqual(before);
  });

  test("records that arrived before the store's identity file are not taken for no store", async () => {
    // A store in the vault, as sync delivers it to a machine that never opened it.
    const inVault = join(env.vault, ".open-second-brain-store");
    delete process.env[STORE_ROOT_ENV];
    mkdirSync(join(inVault, "shared", "events", "dev-z"), { recursive: true });
    writeFileSync(join(inVault, "shared", "events", "dev-z", "2026-12.jsonl"), "");

    expect(() => init(env.vault)).toThrow("holds records and no store.json yet");
    expect(hasTree()).toBe(false);
    // Neither do the two that need a brain in the vault.
    const guard = ["brain", "protect", "--target", "claudecode", "--apply", "--yes"];
    const guarded = await o2b(...guard);
    expect(guarded.returncode).not.toBe(0);
    expect(guarded.stderr).toContain("run `o2b init --vault <path>` first");
    const server = new MCPServer(
      { vault: env.vault, configPath: env.configPath },
      { reach: "local" },
    );
    const status = await server.handleRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "resources/read",
      params: { uri: "o2b://status" },
    });
    expect(JSON.stringify(status)).toContain("Run `o2b init --vault <path>` first");
    // The doctor it names says the same, and does not send back to it.
    const doctor = (await o2b("brain", "doctor")).stdout;
    expect(doctor).toContain("store-unreadable");
    expect(doctor).toContain("holds records and no store.json yet; let sync finish");
    expect(doctor).not.toContain("o2b brain init");
    // Below local reach the cause, which names a folder of this machine, stays here.
    const remote = await askTool("brain_doctor", "remote");
    expect(remote).toContain("store-unreadable");
    expect(remote).toContain("on this machine for the cause and the remedy");
    expect(remote).not.toContain("holds records and no store.json yet");
  });

  test.each([
    ["the store's identity file", false],
    ["the identity file of their partition", true],
  ])("settings that arrived before %s may be another device's switch", (_label, otherIsHere) => {
    const inVault = join(env.vault, ".open-second-brain-store");
    delete process.env[STORE_ROOT_ENV];
    if (otherIsHere) {
      cpSync(join(env.storeRoot, "private"), join(inVault, "private"), { recursive: true });
    }
    const settings = join(inVault, "shared", "settings", "dev-z");
    mkdirSync(settings, { recursive: true });
    writeFileSync(join(settings, "2026-12.jsonl"), "");

    expect(() => init(env.vault)).toThrow("holds records and no store.json yet");
    expect(hasTree()).toBe(false);
  });
});

test("another machine's switch is enough: its next rule is found here", async () => {
  switchDevice(env.storeRoot, "dev-b");
  const doctor = (await o2b("brain", "doctor")).stdout;
  expect(doctor).toContain("next: o2b init --vault <path>");
  expect(doctor).not.toContain("o2b brain init");

  const init = await o2b("brain", "init");

  expect(init.returncode).toBe(1);
  expect(init.stderr).toContain(`lives in the brain store at ${env.storeRoot}`);
  expect(hasTree()).toBe(false);
  await recordRule("tea");
  expect(await findsRule("tea")).toBe(true);
});

describe("o2b brain init makes its tree as before", () => {
  test("in a vault with no store", () => {
    env.cleanup();
    start({ partitions: [] });
    init(env.vault);
    expect(mode()).toBe("legacy");
  });

  test("beside a store with nothing but its set-up, which the doctor names", async () => {
    const doctor = (await o2b("brain", "doctor")).stdout;
    expect(doctor).toContain(`not connected to the brain store at ${env.storeRoot}`);
    expect(doctor).toContain("next: o2b init --vault <path>");
    expect(doctor).not.toContain("o2b brain init");

    init(env.vault);
    expect(mode()).toBe("legacy");
  });

  test("in a vault that has the folder, whatever its store holds", async () => {
    await recordRule("tea");
    mkdirSync(join(env.vault, "Brain"));
    init(env.vault);
    expect(existsSync(join(env.vault, "Brain", "_brain.yaml"))).toBe(true);
  });

  test("in another vault than the one whose brain the store holds", async () => {
    await recordRule("tea");
    const other = join(env.parent, "other");
    mkdirSync(other);
    init(other);
    expect(existsSync(join(other, "Brain", "_brain.yaml"))).toBe(true);
  });
});

describe("what the diagnostics advise", () => {
  test("a machine to connect is sent to o2b init, by every surface", async () => {
    await recordRule("tea");
    const verbs = [
      ["brain", "doctor"],
      ["brain", "doctor", "--repair"],
      ["brain", "status"],
    ];
    const said: string[] = [];
    for (const verb of [...verbs, ["brain", "watchdog"], ["brain", "upgrade", "--dry-run"]]) {
      // oxlint-disable-next-line no-await-in-loop -- one command at a time
      const { stdout, stderr } = await o2b(...verb);
      said.push(stdout + stderr);
    }
    expect(said[0]).toContain("store-not-connected");
    expect(said[0]).toContain(connectStoreCommand(env.vault));
    expect(said[0]).toContain("next: o2b init --vault <path>");
    expect(said[1]).toContain("run `o2b init --vault <path>`");

    const tools = ["brain_doctor", "brain_status", "brain_health", "brain_watchdog"];
    for (const name of [...tools, "brain_context", "second_brain_status", "vault_health"]) {
      // oxlint-disable-next-line no-await-in-loop -- one tool at a time
      said.push(await askTool(name));
    }
    expect(said.filter((text) => text.includes("brain init"))).toEqual([]);
    expect(hasTree()).toBe(false);
  });

  test("a tree without its settings file and without a store is promised no migration", async () => {
    env.cleanup();
    start({ partitions: [], dualWrite: false });
    init(env.vault);
    await recordRule("tea");
    const promise = "migrates it on its own: the next start";
    expect((await o2b("brain", "doctor")).stdout).toContain(promise);

    rmSync(join(env.vault, "Brain", "_brain.yaml"));

    const doctor = (await o2b("brain", "doctor")).stdout;
    expect(doctor).toContain("migration-available");
    expect(doctor).toContain("No start migrates it on its own while Brain/_brain.yaml is missing");
    expect(doctor).not.toContain(promise);
    // There is no store whose records could have been left aside.
    expect(doctor).toContain("config-missing");
    expect(doctor).not.toContain("store-set-aside");
    const upgrade = (await o2b("brain", "upgrade", "--dry-run", "--json")).stdout;
    expect(upgrade).toContain("Brain/_brain.yaml is missing");
    expect(upgrade).not.toContain("runs the migration in the background");
  });
});

test("a lost settings file is restored first, and upgrade says a whole sentence", async () => {
  await recordRule("tea");
  mkdirSync(join(env.vault, "Brain"));
  init(env.vault);
  await recordRule("milk");
  rmSync(join(env.vault, "Brain", "_brain.yaml"));

  for (const verb of ["doctor", "watchdog", "status"]) {
    // oxlint-disable-next-line no-await-in-loop -- one command at a time
    const { stdout } = await o2b("brain", verb);
    const restore = stdout.indexOf("restore it from sync or a backup");
    expect(restore).toBeGreaterThan(-1);
    expect(stdout.indexOf("run `o2b brain migrate-store`")).toBeGreaterThan(restore);
  }
  expect((await o2b("brain", "upgrade", "--dry-run")).stdout).toContain(
    "the next start does nothing: Brain/_brain.yaml is missing",
  );
});

/** What tells that a store holds records this machine leaves aside. */
const TOLD = /store-set-aside|holds records|records a migration/u;

test("a caller below local reach is not told that a store was set aside", async () => {
  await recordRule("tea");
  const surfaces = ["brain_doctor", "brain_status", "brain_watchdog", "vault_health"];
  const asked = async (reach: "local" | "remote") => {
    const out: string[] = [];
    for (const name of surfaces) {
      // oxlint-disable-next-line no-await-in-loop -- one tool at a time
      if (TOLD.test(await askTool(name, reach))) out.push(name);
    }
    return out;
  };
  mkdirSync(join(env.vault, "Brain"));
  expect(await asked("local")).toEqual(surfaces);
  expect(await asked("remote")).toEqual([]);
  expect(await askTool("brain_status", "remote")).toContain("`_brain.yaml` is missing");
});

/** A settings record of dev-z, as its migration writes it. */
const recordOfDevZ = (kind: string, body: Record<string, unknown>) =>
  appendRecord(openStore({ root: env.storeRoot, device: "dev-z" }), {
    partition: "shared",
    stream: MIGRATION_STREAM,
    kind,
    agent: "tester",
    body: { authority: "human", vault_id: "0".repeat(32), ...body },
  });

test("nor that the store beside a folder without a marker records a migration", async () => {
  recordOfDevZ(MIGRATION_DONE_KIND, { device: "dev-z", cuts: {}, imported: 3 });
  mkdirSync(join(env.vault, "Brain"));
  for (const name of ["brain_doctor", "vault_health"]) {
    // oxlint-disable-next-line no-await-in-loop -- one tool at a time
    expect(await askTool(name)).toContain("records a migration");
    // oxlint-disable-next-line no-await-in-loop -- one tool at a time
    const remote = await askTool(name, "remote");
    expect(remote).not.toMatch(TOLD);
    expect(remote).toContain("marker");
  }
});

test("nor, by what is left out, that the store tells which vault this is", async () => {
  delete process.env[STORE_ROOT_ENV];
  const root = join(env.vault, ".open-second-brain-store");
  cpSync(env.storeRoot, root, { recursive: true });
  env = { ...env, storeRoot: root };
  switchDevice(root, readDeviceId(env.configPath) ?? process.env["O2B_DEVICE_ID"]!);
  mkdirSync(join(env.vault, "Brain"));
  expect(mode()).toBe("device-switched");
  const tools = ["brain_doctor", "vault_health"];
  const told = async (reach: "local" | "remote") => {
    const out: boolean[] = [];
    // oxlint-disable-next-line no-await-in-loop -- one tool at a time
    for (const name of tools) out.push((await askTool(name, reach)).includes("identity marker"));
    return out;
  };
  expect(await told("remote")).toEqual([true, true]);

  recordOfDevZ(MIGRATION_DONE_KIND, { device: "dev-z", cuts: {}, imported: 3 });

  // Nothing is to be done here, and only this machine is told so.
  expect(await told("local")).toEqual([false, false]);
  expect(await told("remote")).toEqual([true, true]);
});

describe("o2b brain init of another vault beside a store with a gap", () => {
  const initOther = () => {
    const other = join(env.parent, "other");
    mkdirSync(other, { recursive: true });
    return runCli(["brain", "init", "--vault", other], {
      env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath },
    });
  };
  const store = (...args: string[]) =>
    runCli(["store", ...args], { env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath } });

  test("an unfinished migration: the refusal names both ways out, and retiring works", async () => {
    recordOfDevZ(MIGRATION_COHORT_KIND, { devices: ["dev-z"] });

    const refused = await initOther();
    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toContain("If it is another vault, finish the migration on dev-z");
    expect(refused.stderr).toContain("o2b store device retire <device-id>");

    expect((await store("device", "retire", "dev-z")).returncode).toBe(0);
    expect((await initOther()).returncode).toBe(0);
  });

  test("a record whose body is lost holds it up until its line is set aside", async () => {
    const old = Date.now() - 12 * 86_400_000;
    appendRecord(
      openStore({ root: env.storeRoot, device: "dev-z" }),
      {
        partition: "shared",
        stream: "events",
        kind: "note",
        agent: "tester",
        body: { text: "x".repeat(400_000) },
      },
      { now: () => old },
    );
    rmSync(join(env.storeRoot, "shared", "blobs"), { recursive: true });
    const [shard] = readdirSync(join(env.storeRoot, "shared", "events", "dev-z"));

    const refused = await initOther();
    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toContain("cannot be read in full");

    const line = [`shared/events/dev-z/${shard}`, "--offset", "0"];
    expect((await store("shard", "quarantine", ...line)).returncode).toBe(0);
    expect((await initOther()).returncode).toBe(0);
  });
});

describe("o2b brain init of another vault beside a finished migration", () => {
  const cli = (...args: string[]) =>
    runCli(args, { env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath } });
  const initOther = (more: Record<string, string> = {}) => {
    mkdirSync(join(env.parent, "other"), { recursive: true });
    return runCli(["brain", "init", "--vault", join(env.parent, "other")], {
      env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath, ...more },
    });
  };
  /** The shard of three records dev-z migrated, as its completion names it; with `later`, one written since. */
  const migratedShard = (later: boolean): { readonly rel: string; readonly path: string } => {
    const store = openStore({ root: env.storeRoot, device: "dev-z" });
    const note = (text: string) =>
      appendRecord(store, {
        ...{ partition: "shared", stream: "events", kind: "note", agent: "t" },
        body: { text },
      });
    for (const text of ["one", "two", "three"]) note(text);
    const cut = readPartitionCut(join(env.storeRoot, "shared"));
    if (later) note("later");
    recordOfDevZ(MIGRATION_DONE_KIND, { device: "dev-z", cuts: { shared: { cut } }, imported: 3 });
    const rel = cut[0]!.shard;
    return { rel, path: join(env.storeRoot, "shared", ...rel.split("/")) };
  };

  test.each([
    ["in the middle", 1, false],
    ["that the completion names as the last", 2, true],
  ])("a damaged line %s holds it up only until it is quarantined", async (_label, at, later) => {
    const { rel, path } = migratedShard(later);
    expect((await initOther()).stderr).toBe("");
    rmSync(join(env.parent, "other", "Brain", "vault-id.json"));

    const lines = readFileSync(path, "utf8").split("\n");
    lines[at] = `x${lines[at]!.slice(1)}`;
    writeFileSync(path, lines.join("\n"));
    expect((await initOther()).returncode).toBe(1);

    const offset = Buffer.byteLength(`${lines.slice(0, at).join("\n")}\n`);
    const line = [`shared/${rel}`, "--offset", String(offset)];
    expect((await cli("store", "shard", "quarantine", ...line)).stderr).toBe("");
    expect((await initOther()).returncode).toBe(0);
    // Nor does its migration wait for that line.
    const other = join(env.parent, "other");
    expect((await cli("brain", "migrate-store", "--vault", other)).returncode).toBe(0);
  });

  test("a shard that will not come: the way out the refusal names works", async () => {
    const { path } = migratedShard(false);
    rmSync(path);
    const refused = await initOther();
    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toContain("missing or short");
    expect(refused.stderr).toContain(`with ${STORE_ROOT_ENV} set to an empty folder`);
    expect(refused.stderr).toContain("Never do that for the same vault");
    expect(refused.stderr).toContain("still waits for those files");

    const empty = join(env.parent, "empty");
    mkdirSync(empty);
    expect((await initOther({ [STORE_ROOT_ENV]: empty })).returncode).toBe(0);
    expect(existsSync(join(env.parent, "other", "Brain", "vault-id.json"))).toBe(true);
    expect(readdirSync(empty)).toEqual([]);
  });

  test("files of a partition this machine left: the refusal names the folder to move", async () => {
    const store = openStore({ root: env.storeRoot, device: "dev-z" });
    const body = { text: "x" };
    appendRecord(store, { partition: "private", stream: "events", kind: "note", agent: "t", body });
    const left = join(env.storeRoot, "private");
    rmSync(join(left, "store.json"));
    const leave = await cli("store", "partition", "leave", "private", "--force");
    expect(leave.returncode).toBe(0);

    const refused = await initOther();
    expect(refused.returncode).toBe(1);
    expect(refused.stderr).toContain(`${left} holds records and no store.json yet`);
    expect(refused.stderr).toContain("move that folder out of the store");
    expect(refused.stderr).toContain("Stop syncing that folder here first");

    renameSync(left, join(env.parent, "private-aside"));
    expect((await initOther()).returncode).toBe(0);
  });
});

test("nor where the folder holds only what brain init writes", async () => {
  await recordRule("tea");
  mkdirSync(join(env.vault, "Brain"));
  init(env.vault);
  expect(await askTool("brain_doctor")).toContain("store-set-aside");
  expect(await askTool("brain_doctor", "remote")).not.toMatch(TOLD);
});

test("the watchdog plans no migration before a lost settings file is looked for", async () => {
  await recordRule("tea");
  mkdirSync(join(env.vault, "Brain"));

  const result = JSON.parse((await o2b("brain", "watchdog", "--json")).stdout);

  const check = result.report.checks.find((c: { name: string }) => c.name === "brain-config");
  expect(check.remediation).toBe(
    "restore Brain/_brain.yaml if this machine keeps its memory in files; otherwise run " +
      "o2b brain migrate-store",
  );
  expect(JSON.stringify(result.remediation_plan)).not.toContain("migrate-store");
});

test("the connect command names the shell where the two Windows shells differ", () => {
  expect(connectStoreCommand("C:\\My Vault", "win32")).toBe('`o2b init --vault "C:\\My Vault"`');
  expect(connectStoreCommand("C:\\a$b", "win32")).toBe(
    "`o2b init --vault 'C:\\a$b'` in PowerShell, `o2b init --vault \"C:\\a$b\"` in cmd.exe",
  );
  expect(connectStoreCommand("C:\\50%", "win32")).toBe(
    "`o2b init --vault 'C:\\50%'` in PowerShell",
  );
  expect(connectStoreCommand("/a b", "linux")).toBe("`o2b init --vault '/a b'`");
});

describe("a machine that a Brain/ folder already turned away from its store", () => {
  const shapes: ReadonlyArray<readonly [string, () => void]> = [
    ["an empty folder", () => {}],
    ["what brain init makes", () => init(env.vault)],
  ];
  for (const [label, fill] of shapes) {
    test(`${label}: the diagnostics name the way back, and it works`, async () => {
      await recordRule("tea");
      mkdirSync(join(env.vault, "Brain"));
      fill();
      expect(await findsRule("tea")).toBe(false);

      const doctor = (await o2b("brain", "doctor")).stdout;
      expect(doctor).toContain("store-set-aside");
      expect(doctor.match(/^next: .*/gmu)?.[0]).toBe("next: o2b brain migrate-store");
      const others = [await o2b("brain", "status"), await o2b("brain", "watchdog")];
      for (const { stdout } of [{ stdout: doctor }, ...others]) {
        expect(stdout).not.toContain("o2b brain init");
      }
      // What a session is told at its start.
      expect(await askTool("vault_health")).not.toContain("o2b brain init");

      expect((await o2b("brain", "migrate-store")).returncode).toBe(0);
      expect(mode()).toBe("device-switched");
      expect(await findsRule("tea")).toBe(true);
      expect((await o2b("brain", "doctor")).stdout).not.toContain("store-set-aside");
    });
  }
});

test("migrate-store on a vault without Brain/ leaves the next machine its records", async () => {
  await recordRule("tea");

  const migrated = await o2b("brain", "migrate-store");

  expect(migrated.returncode).toBe(0);
  expect(migrated.stdout).toContain(
    "now uses the brain store; the vault had nothing in Brain/ to migrate",
  );
  expect(mode()).toBe("device-switched");
  expect(hasTree()).toBe(false);
  expect(await findsRule("tea")).toBe(true);
  // The second machine of the vault, with no switch of its own.
  process.env["O2B_DEVICE_ID"] = "dev-b";
  expect(mode()).toBe("no-legacy-tree");
  expect(await findsRule("tea")).toBe(true);
});

test("migrate-store waiting for another machine names the way without a Brain/ folder", async () => {
  await recordRule("tea");
  appendRecord(openStore({ root: env.storeRoot, device: "dev-b" }), {
    partition: "shared",
    stream: "settings",
    kind: "migration-done",
    agent: "o2b",
    body: { authority: "human", vault_id: "v-1", device: "dev-b", cuts: {}, imported: 0 },
  });

  const waiting = await o2b("brain", "migrate-store");

  expect(waiting.returncode).toBe(1);
  expect(waiting.stdout).toContain("connect this machine with `o2b init --vault`");
  expect(waiting.stdout).not.toContain("o2b brain init");
  expect(hasTree()).toBe(false);
});
