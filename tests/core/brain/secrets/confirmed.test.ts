/**
 * What a stored secret may start counts on a machine only where its
 * commands, its variable and its value were set or confirmed there
 * (change commands-of-this-machine, capability confirmed-secrets). A
 * machine here is a state folder: another one is another folder over the
 * same vault.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";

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
import { lockDirSync } from "../../../../src/core/fs-lock.ts";
import { initStore } from "../../../../src/core/store/store-init.ts";
import {
  resolveConfiguredStoreRoot,
  storesStateDir,
} from "../../../../src/core/store/store-paths.ts";
import { restrictToOwner } from "../../../../src/core/runtime/index.ts";
import {
  forgetMachineStateCache,
  machineStateRoot,
} from "../../../../src/core/state/machine-state.ts";
import { fakeCredential } from "../../../helpers/fake-credentials.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../../helpers/platform.ts";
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

/** Store the bundle as an import does, without the owner unless `confirm` says so. */
const importIt = (bundle: unknown, over: { confirm?: boolean; replace?: boolean } = {}) =>
  importSecretBundle(
    env.vault,
    bundle,
    { passphrase: PASSPHRASE, replace: true, ...over, ...CTX },
    restrictToOwner,
  );
const exportIt = (): unknown => exportSecretBundle(env.vault, PASSPHRASE, CTX, restrictToOwner);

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

  test("one set on this machine runs here and not on another", async () => {
    set();
    expect(confirmed()).toBe(true);
    await run();
    onMachine("other");
    await refusal();
    expect(started).toHaveLength(1);
  });

  test("an export and an import confirm nothing without the owner, and all with them", async () => {
    set();
    onMachine("other");
    const bundle = exportIt();
    expect(importIt(bundle)).toMatchObject({ imported: ["api"], replaced: ["api"] });
    expect(confirmed()).toBe(false);
    expect((await refusal()).reason).toBe("not-confirmed");
    expect(audit().some((row) => row.details["confirmed"] === false)).toBe(true);
    importIt(bundle, { confirm: true });
    expect(confirmed()).toBe(true);
    await run();
    // One that was confirmed does not stay so when such an import writes over it.
    importIt(bundle);
    await refusal();
    expect(started).toHaveLength(1);
  });

  test("another variable, another list or another value asks again, a use does not", async () => {
    set();
    const before = JSON.parse(readFileSync(storeFile(), "utf8")).secrets.api;
    const part = (field: string): Record<string, string> => ({
      [field]: Buffer.from(`other ${field}`).toString("base64"),
    });
    for (const change of [
      { env_var: "OTHER" },
      { allow: ["tool *", "other *"] },
      { allow: ["*"] },
      part("ciphertext"),
      part("iv"),
      part("tag"),
    ]) {
      edit(change);
      expect(confirmed()).toBe(false);
      // oxlint-disable-next-line no-await-in-loop -- one store
      await refusal();
      edit(before);
      expect(confirmed()).toBe(true);
    }
    await run();
    await run();
    expect(started).toHaveLength(2);
  });

  test("a value set elsewhere asks once on the other machine, and here set confirms it", async () => {
    set();
    onMachine("other");
    confirmSecret(env.vault, "api", CTX, restrictToOwner);
    await run();
    set({ value: `${VALUE}-new` });
    await run();
    onMachine("state");
    expect((await refusal()).reason).toBe("not-confirmed");
    confirmSecret(env.vault, "api", CTX, restrictToOwner);
    await run();
    expect(started).toHaveLength(3);
  });

  test("the calls of a refusal name the vault they are given", async () => {
    set();
    onMachine("other");
    const refused = await refusal();
    expect(refused.messageFor(" --vault /elsewhere")).toContain(
      "`o2b brain secret list --vault /elsewhere`",
    );
    expect(refused.messageFor(" --vault /elsewhere")).toContain(
      "`o2b brain secret confirm api --vault /elsewhere`",
    );
    expect(refused.message).toBe(refused.messageFor(""));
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

  test("a state folder inside a brain store confirms nothing", async () => {
    initStore({ root: env.storeRoot, partitions: PARTITIONS });
    onMachine(join(relative(env.parent, env.storeRoot), "state"));
    set();
    expect(records()).toEqual([]);
    expect((await refusal()).message).toContain("the brain store");
    expect(() => confirmSecret(env.vault, "api", CTX, restrictToOwner)).toThrow(/the brain store/);
  });

  test("a secret removed after its folder moved is not confirmed when the folder is back", () => {
    initStore({ root: env.storeRoot, partitions: PARTITIONS });
    set();
    const before = custodyDir();
    const [tree, aside] = [join(env.vault, "Brain"), join(env.parent, "aside")];
    // Without its tree the state of a vault lies outside it, with a copy of the secrets.
    renameSync(tree, aside);
    forgetMachineStateCache();
    expect(custodyDir()).not.toBe(before);
    expect(confirmed()).toBe(true);
    removeSecret(env.vault, "api", CTX, restrictToOwner);
    expect(confirmed()).toBeUndefined();

    rmSync(tree, { recursive: true, force: true });
    renameSync(aside, tree);
    forgetMachineStateCache();
    expect(custodyDir()).toBe(before);
    expect(confirmed()).toBe(false);
  });

  test("one removed in the vault is not confirmed in the folder the state lay in before", () => {
    initStore({ root: env.storeRoot, partitions: PARTITIONS });
    set();
    const [tree, aside] = [join(env.vault, "Brain"), join(env.parent, "aside")];
    const inVault = custodyDir();
    renameSync(tree, aside);
    forgetMachineStateCache();
    const outside = custodyDir();
    confirmSecret(env.vault, "api", CTX, restrictToOwner);
    rmSync(tree, { recursive: true, force: true });
    renameSync(aside, tree);
    forgetMachineStateCache();
    expect(custodyDir()).toBe(inVault);
    removeSecret(env.vault, "api", CTX, restrictToOwner);

    rmSync(tree, { recursive: true });
    forgetMachineStateCache();
    expect(custodyDir()).toBe(outside);
    expect(confirmed()).toBe(false);
  });

  describe("where the store cannot be written", () => {
    /** Run `write` while a folder stands where the next form of the store is written. */
    function failing(write: () => unknown): void {
      const inTheWay = `${storeFile()}.tmp`;
      mkdirSync(inTheWay);
      expect(write).toThrow(/EISDIR|EACCES|EPERM/);
      rmdirSync(inTheWay);
    }
    const again = () => set({ allow: ["other *"] });

    test("the secret that was confirmed keeps its confirmation and runs", async () => {
      set();
      const bundle = exportIt();
      for (const write of [again, () => importIt(bundle, { confirm: true })]) {
        failing(write);
        expect(confirmed()).toBe(true);
        // oxlint-disable-next-line no-await-in-loop -- one store
        await run();
      }
      expect(started).toHaveLength(2);
    });

    test("one that nobody confirmed stays so, whatever is recorded for its name", async () => {
      set();
      const bundle = exportIt();
      edit({ allow: ["*"] });
      for (const write of [again, () => importIt(bundle, { confirm: true })]) {
        failing(write);
        expect(confirmed()).toBe(false);
        // oxlint-disable-next-line no-await-in-loop -- one store
        await refusal();
      }
    });

    test.skipIf(CHMOD_CANNOT_DENY)(
      "one whose confirmation cannot be written back either asks for it, and names the call",
      async () => {
        set();
        const [record] = records();
        const [kept, stored] = [readFileSync(record!, "utf8"), readFileSync(storeFile(), "utf8")];
        // The record takes the new confirmation and nothing after it.
        const closing = Object.assign((...given: Parameters<typeof restrictToOwner>) => {
          if (readFileSync(record!, "utf8") !== kept) chmodSync(dirname(record!), 0o500);
          return restrictToOwner(...given);
        }, restrictToOwner);
        try {
          const input = { name: "api", value: VALUE, allow: ["other *"], ...CTX };
          failing(() => setSecret(env.vault, input, closing));
          expect(lstatSync(dirname(record!)).mode & 0o777).toBe(0o500);
        } finally {
          chmodSync(dirname(record!), 0o700);
        }
        expect(readFileSync(storeFile(), "utf8")).toBe(stored);
        expect(confirmed()).toBe(false);
        expect((await refusal()).message).toContain("o2b brain secret confirm api");
      },
    );

    test("nothing is left on record for a new name, and the other names stay", () => {
      set();
      const kept = readFileSync(records()[0]!, "utf8");
      failing(() => setSecret(env.vault, { name: "new", value: VALUE, ...CTX }, restrictToOwner));
      expect(JSON.parse(readFileSync(records()[0]!, "utf8"))).toEqual(JSON.parse(kept));
    });
  });

  test("a confirmation that cannot be recorded leaves nothing stored", () => {
    set();
    const bundle = exportIt();
    const before = readFileSync(storeFile(), "utf8");
    writeFileSync(records()[0]!, JSON.stringify({ version: 99 }));
    for (const write of [
      () => set({ allow: ["other *"] }),
      () => importIt(bundle, { confirm: true }),
    ]) {
      expect(write).toThrow(/newer version/);
      expect(readFileSync(storeFile(), "utf8")).toBe(before);
    }
  });

  test("a stop between the confirmation and the store asks again, and names the call", async () => {
    set();
    const before = readFileSync(storeFile());
    set({ allow: ["other *"] });
    // The store as the first write alone leaves it.
    writeFileSync(storeFile(), before);
    expect(confirmed()).toBe(false);
    expect((await refusal()).message).toContain("o2b brain secret confirm api");
  });

  test("a removal that cannot take the confirmation back fails, and the secret stays", () => {
    set();
    const [record] = records();
    const kept = readFileSync(record!, "utf8");
    process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = join(env.vault, "notes");
    writeFileSync(record!, JSON.stringify({ version: 99 }));
    expect(() => removeSecret(env.vault, "api", CTX, restrictToOwner)).toThrow(/newer version/);
    writeFileSync(record!, kept);
    expect(confirmed()).toBe(false);
    expect(removeSecret(env.vault, "api", CTX, restrictToOwner)).toBe(true);
    expect(confirmed()).toBeUndefined();
  });

  test("a damaged place in the record confirms nothing and stops no removal", () => {
    for (const damaged of [null, "api", 5, ["api"], { api: null }]) {
      set();
      setSecret(env.vault, { name: "second", value: VALUE, ...CTX }, restrictToOwner);
      const [record] = records();
      const file = JSON.parse(readFileSync(record!, "utf8")) as { places: Record<string, unknown> };
      const own = Object.keys(file.places);
      expect(own.length).toBeGreaterThan(0);
      writeFileSync(
        record!,
        JSON.stringify({ ...file, places: { other: damaged, ...file.places } }),
      );
      expect(confirmed()).toBe(true);
      const stored = readFileSync(storeFile(), "utf8");
      expect(removeSecret(env.vault, "api", CTX, restrictToOwner)).toBe(true);
      writeFileSync(storeFile(), stored);
      const here = listSecretsHere(env.vault, restrictToOwner);
      expect(here.map((secret) => [secret.name, secret.confirmed])).toEqual([
        ["api", false],
        ["second", true],
      ]);

      const damagedOwn = Object.fromEntries(own.map((place) => [place, damaged]));
      writeFileSync(record!, JSON.stringify({ ...file, places: damagedOwn }));
      expect(confirmed()).toBe(false);
      expect(removeSecret(env.vault, "api", CTX, restrictToOwner)).toBe(true);
    }
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a record that cannot be looked at stops the removal, and the secret stays",
    () => {
      set();
      const [record] = records();
      chmodSync(dirname(record!), 0o000);
      try {
        expect(() => removeSecret(env.vault, "api", CTX, restrictToOwner)).toThrow();
        expect(readFileSync(storeFile(), "utf8")).toContain('"api"');
      } finally {
        chmodSync(dirname(record!), 0o700);
      }
      expect(confirmed()).toBe(true);
    },
  );

  test("a secret removed from one copy of a vault stays confirmed in the other", () => {
    set();
    const copy = join(env.parent, "copy");
    cpSync(env.vault, copy, { recursive: true });
    cpSync(custodyDir(), join(copy, ".open-second-brain", "secrets"), { recursive: true });
    confirmSecret(copy, "api", CTX, restrictToOwner);
    removeSecret(env.vault, "api", CTX, restrictToOwner);
    expect(listSecretsHere(env.vault, restrictToOwner)).toEqual([]);
    expect(listSecretsHere(copy, restrictToOwner).map((secret) => secret.confirmed)).toEqual([
      true,
    ]);
  });

  test("a record that travels with the vault stops no removal and is not changed", () => {
    set();
    const [counted] = records();
    const valid = readFileSync(counted!, "utf8");
    onMachine(join("vault", "state"));
    const path = join(storesStateDir(), RECORD);
    expect(relative(env.vault, path)).not.toStartWith("..");
    mkdirSync(dirname(path), { recursive: true });
    for (const text of [valid, JSON.stringify({ version: 99 })]) {
      set();
      writeFileSync(path, text);
      expect(removeSecret(env.vault, "api", CTX, restrictToOwner)).toBe(true);
      expect(readFileSync(path, "utf8")).toBe(text);
    }
  });

  test("an entry that is not in the form set stores hides no other one", async () => {
    set();
    setSecret(env.vault, { name: "second", value: VALUE, ...CTX }, restrictToOwner);
    for (const change of [
      { env_var: undefined },
      { env_var: 5 },
      { allow: "*" },
      { allow: [5] },
      { iv: undefined },
    ]) {
      set();
      edit(change);
      const here = listSecretsHere(env.vault, restrictToOwner);
      expect(here.map((secret) => [secret.name, secret.confirmed])).toEqual([
        ["api", false],
        ["second", true],
      ]);
      // oxlint-disable-next-line no-await-in-loop -- one store
      expect((await refusal()).message).toContain("not in a form");
      expect(() => confirmSecret(env.vault, "api", CTX, restrictToOwner)).toThrow(/not in a form/);
      expect(exportIt).toThrow(/"api" is not in a form/);
    }
    const named = () => resolveNamedSecret(env.vault, "$secret:api", restrictToOwner);
    expect(named).toThrow(/"api" is not in a form/);
  });

  test.skipIf(IS_WINDOWS)("a link in the place of the mark is replaced, not followed", () => {
    set();
    const bundle = exportIt();
    const other = join(env.parent, "other.txt");
    writeFileSync(other, "kept");
    const mark = join(custodyDir(), "not-all-written-here");
    symlinkSync(other, mark);
    importIt(bundle);
    expect(readFileSync(other, "utf8")).toBe("kept");
    expect(lstatSync(mark).isFile()).toBe(true);
  });

  test("an entry that is no object hides no other one, and stays in the store", async () => {
    set();
    const stored = JSON.parse(readFileSync(storeFile(), "utf8")) as { secrets: object };
    writeFileSync(
      storeFile(),
      JSON.stringify({ ...stored, secrets: { none: null, ...stored.secrets } }),
    );
    const here = listSecretsHere(env.vault, restrictToOwner);
    expect(here.map((secret) => [secret.name, secret.confirmed])).toEqual([
      ["api", true],
      ["none", false],
    ]);
    expect(() => confirmSecret(env.vault, "none", CTX, restrictToOwner)).toThrow(/not in a form/);
    // A run stamps the use of one entry and writes the others back as they were.
    await run();
    const after = JSON.parse(readFileSync(storeFile(), "utf8")) as { secrets: object };
    expect(after.secrets).toHaveProperty("none", null);
    const named = () => resolveNamedSecret(env.vault, "$secret:none", restrictToOwner);
    expect(named).toThrow(/"none" is not in a form/);
    expect(exportIt).toThrow(/"none" is not in a form/);
    removeSecret(env.vault, "none", CTX, restrictToOwner);
    expect(exportIt).not.toThrow();
  });

  test("where the store cannot be resolved secrets are listed, and none starts a command", async () => {
    set();
    expect(confirmed()).toBe(true);
    process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = join(env.vault, "notes");
    expect(() => resolveConfiguredStoreRoot()).toThrow();
    expect(confirmed()).toBe(false);
    expect((await refusal()).message).toContain("is refused");
    expect(() => confirmSecret(env.vault, "api", CTX, restrictToOwner)).toThrow(/is refused/);
  });

  test("a secret removed while nothing can be confirmed is not confirmed when it is back", () => {
    const root = process.env["OPEN_SECOND_BRAIN_STORE_ROOT"];
    // A place that is refused, and one that holds the state folder.
    for (const elsewhere of [join(env.vault, "notes"), join(env.parent, "state")]) {
      set();
      expect(confirmed()).toBe(true);
      const stored = readFileSync(storeFile(), "utf8");
      process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = elsewhere;
      expect(confirmed()).toBe(false);
      removeSecret(env.vault, "api", CTX, restrictToOwner);
      process.env["OPEN_SECOND_BRAIN_STORE_ROOT"] = root;
      writeFileSync(storeFile(), stored);
      expect(confirmed()).toBe(false);
    }
  });

  test("a confirmation waits for a writer of the secrets, and records what stands then", () => {
    set();
    onMachine("other");
    const release = lockDirSync(custodyDir(), { stale: 10_000 });
    try {
      expect(() => confirmSecret(env.vault, "api", CTX, restrictToOwner)).toThrow(/another writer/);
      expect(confirmed()).toBe(false);
    } finally {
      void release();
    }
    confirmSecret(env.vault, "api", CTX, restrictToOwner);
    expect(confirmed()).toBe(true);
  });

  test("a state folder inside the vault confirms nothing", async () => {
    onMachine(join("vault", "state"));
    set();
    expect(records()).toEqual([]);
    expect(confirmed()).toBe(false);
    const refused = await refusal();
    expect(refused.message).toContain("inside the vault");
    expect(() => confirmSecret(env.vault, "api", CTX, restrictToOwner)).toThrow(/inside the vault/);
    // The owner's import confirms nothing there either, and its record says so.
    importIt(exportIt(), { confirm: true });
    expect(audit().at(-1)).toMatchObject({
      action: "secret_bundle_imported",
      details: { confirmed: false },
    });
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

  test("secrets of a copy from the vault that broke off are not of this machine", async () => {
    open({ partitions: PARTITIONS, legacyTree: false });
    set();
    const inVault = join(env.vault, ".open-second-brain");
    const own = dirname(custodyDir());
    cpSync(custodyDir(), join(inVault, "secrets"), { recursive: true });
    mkdirSync(join(inVault, "zz"));
    writeFileSync(join(inVault, "zz", "last"), "");
    // On the next machine a file stands where the last folder would go.
    onMachine("next");
    const there = join(env.parent, "next", relative(join(env.parent, "state"), own));
    mkdirSync(there, { recursive: true });
    writeFileSync(join(there, "zz"), "");
    expect(confirmed()).toBe(false);
    expect(existsSync(join(there, "secrets", "secrets.json"))).toBe(true);
    rmSync(inVault, { recursive: true });
    forgetMachineStateCache();
    expect(confirmed()).toBe(false);
    expect((await refusal()).reason).toBe("not-confirmed");
  });

  test("an import without the owner passes an entry that is no object", () => {
    open({ partitions: PARTITIONS, legacyTree: false });
    set();
    const bundle = exportIt();
    setSecret(env.vault, { name: "older", value: VALUE, ...CTX }, restrictToOwner);
    const stored = JSON.parse(readFileSync(storeFile(), "utf8")) as { secrets: object };
    writeFileSync(
      storeFile(),
      JSON.stringify({ ...stored, secrets: { ...stored.secrets, none: null } }),
    );
    importIt(bundle);
    const here = listSecretsHere(env.vault, restrictToOwner);
    expect(here.map((secret) => [secret.name, secret.confirmed])).toEqual([
      ["api", false],
      ["none", false],
      ["older", true],
    ]);
  });

  test("an import without the owner is not confirmed there, and the others keep working", async () => {
    open({ partitions: PARTITIONS, legacyTree: false });
    set();
    const bundle = exportIt();
    removeSecret(env.vault, "api", CTX, restrictToOwner);
    setSecret(
      env.vault,
      { name: "older", value: VALUE, allow: ["tool *"], ...CTX },
      restrictToOwner,
    );
    forgetConfirmations();
    importIt(bundle, { replace: false });
    expect(confirmed()).toBe(false);
    expect((await refusal()).reason).toBe("not-confirmed");
    const here = listSecretsHere(env.vault, restrictToOwner);
    expect(here.map((secret) => [secret.name, secret.confirmed])).toEqual([
      ["api", false],
      ["older", true],
    ]);
    confirmSecret(env.vault, "api", CTX, restrictToOwner);
    await run();
    expect(started).toHaveLength(1);
  });

  test("one that is imported while the list is read is not listed as confirmed", () => {
    open({ partitions: PARTITIONS, legacyTree: false });
    set();
    const bundle = exportIt();
    removeSecret(env.vault, "api", CTX, restrictToOwner);
    let waits = true;
    // The list asks for the protection of the store right before it reads it.
    const importing = Object.assign((...[path, kind]: Parameters<typeof restrictToOwner>) => {
      if (waits && path === storeFile()) {
        waits = false;
        importIt(bundle);
      }
      return restrictToOwner(path, kind);
    }, restrictToOwner);
    const here = listSecretsHere(env.vault, importing);
    expect(waits).toBe(false);
    expect(here.map((secret) => [secret.name, secret.confirmed])).toEqual([["api", false]]);
  });

  test.each([
    ["a folder of secrets in the vault", false] as const,
    ["a state folder inside the vault", true] as const,
  ])("an import without the owner stays unconfirmed when %s is gone", async (_name, inside) => {
    open({ partitions: PARTITIONS, legacyTree: false });
    set();
    const bundle = exportIt();
    const away = join(env.vault, ".open-second-brain", "secrets");
    if (inside) onMachine(join("vault", "state"));
    else mkdirSync(away, { recursive: true });
    importIt(bundle);
    expect(confirmed()).toBe(false);
    if (inside) {
      renameSync(join(env.vault, "state"), join(env.parent, "moved"));
      onMachine("moved");
    }
    rmSync(join(env.vault, ".open-second-brain"), { recursive: true, force: true });
    forgetMachineStateCache();
    expect(existsSync(storeFile())).toBe(true);
    expect((await refusal()).reason).toBe("not-confirmed");
  });

  test("a state that was ever seeded from the vault needs the step, whatever came with it", async () => {
    open({ partitions: PARTITIONS, legacyTree: false });
    const bare = join(env.vault, ".open-second-brain");
    mkdirSync(bare, { recursive: true });
    writeFileSync(join(bare, "other.json"), "{}");
    machineStateRoot(env.vault);
    // An earlier version took the folder over after the seed and left no mark of it.
    set();
    forgetConfirmations();
    rmSync(bare, { recursive: true, force: true });
    expect((await refusal()).reason).toBe("not-confirmed");
    confirmSecret(env.vault, "api", CTX, restrictToOwner);
    await run();
    expect(started).toHaveLength(1);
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
    "GH_PAGER",
    "SUDO_EDITOR",
    "GH_BROWSER",
    "TAR_OPTIONS",
    "NPM_CONFIG_SCRIPT_SHELL",
    "GIT_ASKPASS",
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
      // Of a family by their beginning, and a credential by their end.
      "GIT_TOKEN",
      "GIT_PASSWORD",
      "BUN_AUTH_TOKEN",
      "NPM_CONFIG_TOKEN",
      "LD_SDK_KEY",
      "XDG_CLIENT_SECRET",
    ]) {
      expect(() => set({ envVar })).not.toThrow();
    }
  });

  /** A bundle an earlier version could export: `api` steers a program, `second` does not. */
  function olderBundle(): unknown {
    set({ envVar: "SAFE" });
    setSecret(env.vault, { name: "second", value: VALUE, ...CTX }, restrictToOwner);
    edit({ env_var: "LD_PRELOAD" });
    return exportIt();
  }

  test("a bundle with one stores the others and names it with the call that stores it", () => {
    const bundle = olderBundle();
    rmSync(storeFile());
    const { imported, refused } = importIt(bundle, { confirm: true });
    expect(imported).toEqual(["second"]);
    expect(refused.map(({ secret, reason }) => [secret, reason])).toEqual([
      ["api", "steering-variable"],
    ]);
    expect(refused[0]!.message).toContain("LD_PRELOAD");
    expect(refused[0]!.message).toContain("`o2b brain secret set api --env-var <OTHER>`");
    expect(refused[0]!.message).toContain("given again");
    const here = listSecretsHere(env.vault, restrictToOwner);
    expect(here.map((secret) => [secret.name, secret.confirmed])).toEqual([["second", true]]);
    expect(resolveNamedSecret(env.vault, "$secret:SECOND", restrictToOwner)).toBe(VALUE);
    expect(audit().at(-1)!.details).toMatchObject({ imported: ["second"], refused: ["api"] });
  });

  test("a bundle that was edited stays refused as a whole, its refused entry included", () => {
    const bundle = olderBundle() as { entries: Record<string, { allow: string[] }> };
    rmSync(storeFile());
    bundle.entries["api"]!.allow = ["*"];
    expect(() => importIt(bundle)).toThrow(/edited/);
    expect(listSecretsHere(env.vault, restrictToOwner)).toEqual([]);
  });

  test("an import leaves the stored secret of a refused entry as it is", () => {
    const bundle = olderBundle();
    set({ envVar: "SAFE" });
    const before = JSON.parse(readFileSync(storeFile(), "utf8")).secrets.api;
    importIt(bundle);
    expect(JSON.parse(readFileSync(storeFile(), "utf8")).secrets.api).toEqual(before);
    expect(confirmed()).toBe(true);
  });

  test("one stored already starts nothing, in any case, and cannot be confirmed", async () => {
    set();
    for (const envVar of ["LD_PRELOAD", "Path", "node_options"]) {
      edit({ env_var: envVar });
      // oxlint-disable-next-line no-await-in-loop -- one store
      const refused = await refusal();
      expect(refused.reason).toBe("steering-variable");
      expect(refused.message).toContain(envVar);
      expect(refused.messageFor(" --vault /elsewhere")).toContain(
        "`o2b brain secret set api --env-var <OTHER> --vault /elsewhere`",
      );
      expect(() => confirmSecret(env.vault, "api", CTX, restrictToOwner)).toThrow(envVar);
      expect(confirmed()).toBe(false);
    }
    // It is still listed, and it can be removed.
    expect(removeSecret(env.vault, "api", CTX, restrictToOwner)).toBe(true);
  });
});
