/**
 * What a stored secret may start counts on a machine only where the
 * commands and the variable were set, imported or confirmed there
 * (change commands-of-this-machine, capability confirmed-secrets). A
 * machine here is a state folder: another one is another folder over the
 * same vault.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import {
  confirmSecret,
  exportSecretBundle,
  importSecretBundle,
  keyPath,
  listSecretsHere,
  removeSecret,
  resolveNamedSecret,
  runWithSecret,
  SecretRefusedError,
  setSecret,
} from "../../../../src/core/brain/secrets/index.ts";
import { initStore } from "../../../../src/core/store/store-init.ts";
import { restrictToOwner } from "../../../../src/core/runtime/index.ts";
import {
  forgetMachineStateCache,
  machineStateRoot,
} from "../../../../src/core/state/machine-state.ts";
import { fakeCredential } from "../../../helpers/fake-credentials.ts";
import {
  makeStoreEnv,
  type StoreEnv,
  type StoreEnvOptions,
} from "../../store/fixtures/store-env.ts";
import { switchDevice } from "../store-only/fixtures.ts";

const NOW = new Date("2026-06-05T10:00:00Z");
const CTX = { agent: "tester", now: NOW };
const VALUE = fakeCredential("confirmed", "-value-", "8842");
const PASSPHRASE = fakeCredential("bundle", "-pass-", "77");
const RECORD = "confirmed-secrets.json";
/** Without a brain tree the audit trail goes to a store. */
const PARTITIONS = ["shared", "private"] as const;

let env: StoreEnv;

function open(options: StoreEnvOptions = {}): void {
  env = makeStoreEnv("o2b-secret-here-", { partitions: [], ...options });
  forgetMachineStateCache();
}

/** Go on as another machine, whose state folder is `name`. */
function onMachine(name: string): void {
  const state = join(env.parent, name);
  process.env["XDG_STATE_HOME"] = state;
  process.env["LOCALAPPDATA"] = state;
  forgetMachineStateCache();
}

afterEach(() => {
  env.cleanup();
  forgetMachineStateCache();
});

function set(over: { envVar?: string; allow?: string[]; value?: string } = {}): void {
  setSecret(
    env.vault,
    { name: "api", value: VALUE, allow: ["tool *"], ...over, ...CTX },
    restrictToOwner,
  );
}

/** The arguments and the variables of every command that was started. */
let started: Array<{ argv: ReadonlyArray<string>; name: string }> = [];

beforeEach(() => {
  started = [];
});

const run = (argv: string[] = ["tool", "x"]): ReturnType<typeof runWithSecret> =>
  runWithSecret(env.vault, "api", argv, {
    ...CTX,
    protectToOwner: restrictToOwner,
    invoke: async (request) => {
      started.push({ argv: request.argv, name: request.injection.name });
      return { stdout: "done", stderr: "", exitCode: 0 };
    },
  });

async function refusal(): Promise<SecretRefusedError> {
  const before = started.length;
  const thrown = await run().then(
    () => null,
    (error: unknown) => error,
  );
  expect(thrown).toBeInstanceOf(SecretRefusedError);
  expect(started).toHaveLength(before);
  return thrown as SecretRefusedError;
}

const confirmed = (): boolean | undefined =>
  listSecretsHere(env.vault, restrictToOwner).find((secret) => secret.name === "api")?.confirmed;

/** The folder of the secrets, settled as every reader settles it. */
const custodyDir = (): string => dirname(keyPath(env.vault, restrictToOwner));

const storeFile = (): string => join(custodyDir(), "secrets.json");

/** Change the stored entry as a sync from another machine would. */
function edit(change: Record<string, unknown>): void {
  const file = JSON.parse(readFileSync(storeFile(), "utf8")) as {
    secrets: Record<string, Record<string, unknown>>;
  };
  Object.assign(file.secrets["api"]!, change);
  writeFileSync(storeFile(), JSON.stringify(file));
}

/** Every record file of confirmations below the parent folder. */
function records(dir = env.parent): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((rel) => rel.endsWith(RECORD))
    .map((rel) => join(dir, rel));
}

function forgetConfirmations(): void {
  for (const file of records()) rmSync(file);
}

function audit(): Array<{ action: string; ok: boolean; details: Record<string, unknown> }> {
  const dir = join(env.vault, "Brain", "log", "secret-custody");
  return readdirSync(dir)
    .flatMap((name) => readFileSync(join(dir, name), "utf8").split("\n"))
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line));
}

describe("a secret in a vault", () => {
  beforeEach(() => open());

  test("one that came with the vault starts nothing until it is confirmed", async () => {
    set();
    onMachine("other");
    expect(confirmed()).toBe(false);
    const refused = await refusal();
    expect(refused.reason).toBe("not-confirmed");
    expect(refused.message).toContain("o2b brain secret confirm api");
    expect(refused.message).toContain("o2b brain secret list");
    // Nothing was read and nothing stamped; the refusal is on record.
    const last = audit().at(-1)!;
    expect(last).toMatchObject({
      action: "secret_exec_denied",
      ok: false,
      details: { command: "tool x", reason: "not-confirmed" },
    });
    expect(audit().some((row) => row.action === "secret_resolved_for_exec")).toBe(false);
    expect(readFileSync(storeFile(), "utf8")).toContain('"last_used_at": null');

    const shown = confirmSecret(env.vault, "api", CTX, restrictToOwner);
    expect(shown).toMatchObject({ name: "api", env_var: "API", allow: ["tool *"] });
    expect(audit().at(-1)).toMatchObject({ action: "secret_confirmed", ok: true });
    expect(confirmed()).toBe(true);
    await run();
    expect(started).toEqual([{ argv: ["tool", "x"], name: "API" }]);
  });

  test("one set or imported on this machine runs here and not on another", async () => {
    set();
    expect(confirmed()).toBe(true);
    await run();
    const bundle = exportSecretBundle(env.vault, PASSPHRASE, CTX, restrictToOwner);
    onMachine("other");
    await refusal();
    importSecretBundle(
      env.vault,
      bundle,
      { passphrase: PASSPHRASE, replace: true, ...CTX },
      restrictToOwner,
    );
    await run();
    expect(started).toHaveLength(2);
  });

  test("another variable or another list asks again, another value does not", async () => {
    set();
    const before = JSON.parse(readFileSync(storeFile(), "utf8")).secrets.api;
    for (const change of [
      { env_var: "OTHER" },
      { allow: ["tool *", "other *"] },
      { allow: ["*"] },
    ]) {
      edit(change);
      expect(confirmed()).toBe(false);
      // oxlint-disable-next-line no-await-in-loop -- one store
      await refusal();
      edit({ env_var: before.env_var, allow: before.allow });
      expect(confirmed()).toBe(true);
    }
    onMachine("other");
    set({ value: `${VALUE}-new` });
    onMachine("state");
    await run();
    expect(started).toHaveLength(1);
  });

  test("a secret removed here is not confirmed when it comes back", async () => {
    set();
    const kept = readFileSync(storeFile(), "utf8");
    removeSecret(env.vault, "api", CTX, restrictToOwner);
    writeFileSync(storeFile(), kept);
    expect((await refusal()).reason).toBe("not-confirmed");
  });

  test("the record lies outside the vault and holds no value", () => {
    set();
    expect(records()).toHaveLength(1);
    expect(records(env.vault)).toEqual([]);
    const text = readFileSync(records()[0]!, "utf8");
    expect(text).not.toContain(VALUE);
    expect(JSON.parse(text).version).toBe(1);
  });

  test("a record that cannot be parsed confirms nothing, and one of a newer format is refused by name", async () => {
    set();
    writeFileSync(records()[0]!, "{ not json");
    expect((await refusal()).reason).toBe("not-confirmed");
    confirmSecret(env.vault, "api", CTX, restrictToOwner);
    await run();
    writeFileSync(records()[0]!, JSON.stringify({ version: 2, places: {} }));
    await expect(run()).rejects.toThrow(/newer version.*confirmed-secrets\.json/);
    expect(() => confirmSecret(env.vault, "api", CTX, restrictToOwner)).toThrow(/newer version/);
    expect(JSON.parse(readFileSync(records()[0]!, "utf8")).version).toBe(2);
    expect(started).toHaveLength(1);
  });

  test("a state folder inside the vault confirms nothing", async () => {
    onMachine(join("vault", "state"));
    set();
    expect(records()).toEqual([]);
    expect(confirmed()).toBe(false);
    const refused = await refusal();
    expect(refused.message).toContain("inside the vault");
    expect(() => confirmSecret(env.vault, "api", CTX, restrictToOwner)).toThrow(/inside the vault/);
  });

  test("a stored name that is none is never put into the call the refusal gives", async () => {
    set();
    const file = JSON.parse(readFileSync(storeFile(), "utf8"));
    const name = 'api" && tool "x';
    file.secrets[name] = file.secrets.api;
    writeFileSync(storeFile(), JSON.stringify(file));
    const run = runWithSecret(env.vault, name, ["tool", "x"], {
      ...CTX,
      protectToOwner: restrictToOwner,
      invoke: async () => ({ stdout: "", stderr: "", exitCode: 0 }),
    });
    await expect(run).rejects.toThrow(/not in a form that "secret set" stores/);
    await run.catch((error: Error) => expect(error.message).not.toContain("secret confirm"));
    expect(() => confirmSecret(env.vault, name, CTX, restrictToOwner)).toThrow(/not in a form/);
  });

  test("a name that is not stored cannot be confirmed, and the refusal lists none", () => {
    set();
    expect(() => confirmSecret(env.vault, "ghost", CTX, restrictToOwner)).toThrow(
      'unknown secret "ghost"',
    );
    expect(() => confirmSecret(env.vault, "ghost", CTX, restrictToOwner)).not.toThrow(/api/);
  });

  test("a reference of this machine's configuration needs no confirmation", () => {
    set();
    onMachine("other");
    expect(resolveNamedSecret(env.vault, "$secret:API", restrictToOwner)).toBe(VALUE);
  });

  test("a confirmation stands when the state leaves the vault", async () => {
    initStore({ root: env.storeRoot, partitions: PARTITIONS });
    set();
    rmSync(join(env.vault, "Brain"), { recursive: true, force: true });
    forgetMachineStateCache();
    expect(custodyDir()).not.toStartWith(env.vault);
    expect(confirmed()).toBe(true);
    await run();
    expect(started).toHaveLength(1);
  });
});

describe("a store of this machine", () => {
  test.each([
    ["a vault without a brain tree", false] as const,
    ["a switched machine", true] as const,
  ])("works on without a step: %s", async (_name, switched) => {
    open({ partitions: PARTITIONS, legacyTree: switched });
    if (switched) switchDevice(env.storeRoot);
    forgetMachineStateCache();
    set();
    forgetConfirmations();
    expect(confirmed()).toBe(true);
    await run();
    // The entry of a machine that began here may change, and still only this machine wrote it.
    expect(records()).toEqual([]);

    // A folder of secrets in the vault: whose they are can no longer be told.
    mkdirSync(join(env.vault, ".open-second-brain", "secrets"), { recursive: true });
    expect((await refusal()).reason).toBe("not-confirmed");
  });

  test("secrets the state took over from the vault need the step, also when the vault holds none any more", async () => {
    open({ partitions: PARTITIONS });
    set();
    rmSync(join(env.vault, "Brain"), { recursive: true, force: true });
    onMachine("other");
    expect(custodyDir()).toStartWith(join(env.parent, "other"));
    rmSync(join(env.vault, ".open-second-brain"), { recursive: true, force: true });
    expect((await refusal()).reason).toBe("not-confirmed");
  });

  test("secrets that came into the vault later and were taken over need it too", async () => {
    open({ partitions: PARTITIONS });
    set();
    const kept = join(env.parent, "kept");
    cpSync(join(env.vault, ".open-second-brain", "secrets"), kept, { recursive: true });
    rmSync(join(env.vault, "Brain"), { recursive: true, force: true });
    rmSync(join(env.vault, ".open-second-brain", "secrets"), { recursive: true, force: true });
    writeFileSync(join(env.vault, ".open-second-brain", "other.json"), "{}");
    onMachine("other");
    const root = machineStateRoot(env.vault);
    expect(existsSync(join(root, ".open-second-brain", "secrets"))).toBe(false);
    cpSync(kept, join(env.vault, ".open-second-brain", "secrets"), { recursive: true });
    expect(existsSync(storeFile())).toBe(true);
    rmSync(join(env.vault, ".open-second-brain"), { recursive: true, force: true });
    expect((await refusal()).reason).toBe("not-confirmed");
  });

  test("a machine that was migrated confirms once", async () => {
    open({ partitions: PARTITIONS });
    switchDevice(env.storeRoot);
    forgetMachineStateCache();
    set();
    forgetConfirmations();
    const migration = join(machineStateRoot(env.vault), "..");
    mkdirSync(join(migration, "backup", "files"), { recursive: true });
    expect((await refusal()).reason).toBe("not-confirmed");
    confirmSecret(env.vault, "api", CTX, restrictToOwner);
    await run();
    expect(started).toHaveLength(1);
  });
});

describe("a variable that steers a program", () => {
  beforeEach(() => open());

  const STEERING = [
    "BASH_ENV",
    "ENV",
    "LD_PRELOAD",
    "LD_LIBRARY_PATH",
    "DYLD_INSERT_LIBRARIES",
    "NODE_OPTIONS",
    "BUN_OPTIONS",
    "BUN_INSPECT_PRELOAD",
    "PATH",
    "PYTHONPATH",
    "PYTHONSTARTUP",
    "GIT_SSH_COMMAND",
    "GIT_CONFIG_GLOBAL",
    "PERL5LIB",
    "PERL5OPT",
    "RUBYOPT",
    "HOME",
    "SHELL",
    "XDG_CONFIG_HOME",
    "JAVA_TOOL_OPTIONS",
    "SSH_ASKPASS",
    "PAGER",
    "OPEN_SECOND_BRAIN_CONFIG",
    "OPEN_SECOND_BRAIN_BENCH_JUDGE_CMD",
  ];

  test.each(STEERING)("%s is refused where a secret is set, and nothing is stored", (envVar) => {
    expect(() => set({ envVar })).toThrow(envVar);
    expect(existsSync(storeFile())).toBe(false);
  });

  test("the name of the secret alone can make one", () => {
    expect(() =>
      setSecret(env.vault, { name: "node-options", value: VALUE, ...CTX }, restrictToOwner),
    ).toThrow("NODE_OPTIONS");
  });

  test("the names tokens usually have are taken", () => {
    for (const envVar of [
      "GITHUB_TOKEN",
      "GITLAB_TOKEN",
      "NODE_AUTH_TOKEN",
      "NPM_TOKEN",
      "CARGO_REGISTRY_TOKEN",
      "OPENAI_API_KEY",
      "AWS_SECRET_ACCESS_KEY",
      "OPEN_SECOND_BRAIN_EMBEDDING_API_KEY",
      "PASSWORD",
      "ENVIRONMENT_KEY",
      "PATHFINDER_KEY",
    ]) {
      expect(() => set({ envVar })).not.toThrow();
    }
  });

  test("a bundle with one is refused as a whole", () => {
    set({ envVar: "SAFE" });
    setSecret(env.vault, { name: "second", value: VALUE, ...CTX }, restrictToOwner);
    // An earlier version could store it, and could export it.
    edit({ env_var: "LD_PRELOAD" });
    const bundle = exportSecretBundle(env.vault, PASSPHRASE, CTX, restrictToOwner);
    rmSync(storeFile());
    expect(() =>
      importSecretBundle(
        env.vault,
        bundle,
        { passphrase: PASSPHRASE, replace: false, ...CTX },
        restrictToOwner,
      ),
    ).toThrow("LD_PRELOAD");
    expect(listSecretsHere(env.vault, restrictToOwner)).toEqual([]);
  });

  test("one stored already starts nothing, in any case, and cannot be confirmed", async () => {
    set();
    for (const envVar of ["LD_PRELOAD", "Path", "node_options"]) {
      edit({ env_var: envVar });
      // oxlint-disable-next-line no-await-in-loop -- one store
      const refused = await refusal();
      expect(refused.reason).toBe("steering-variable");
      expect(refused.message).toContain(envVar);
      expect(() => confirmSecret(env.vault, "api", CTX, restrictToOwner)).toThrow(envVar);
      expect(confirmed()).toBe(false);
    }
    // It is still listed, and it can be removed.
    expect(removeSecret(env.vault, "api", CTX, restrictToOwner)).toBe(true);
  });
});
