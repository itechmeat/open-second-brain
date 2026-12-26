/**
 * Doctor with no vault or no legacy tree (design D14, task 2.10): a
 * machine whose brain is the store gets no false failure; a machine with
 * neither a legacy tree nor a store is still told so.
 */
import { doctorRulePolicy as testRulePolicy } from "../../helpers/doctor-policy.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { nextCommandField } from "../../../src/core/answers/next-step.ts";
import { runDoctor } from "../../../src/core/brain/doctor/run.ts";
import { vaultCommand } from "../../../src/core/text/index.ts";
import { brainConfigPath } from "../../../src/core/brain/paths.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { defaultStoreRoot } from "../../../src/core/store/store-paths.ts";
import {
  bindVaultToStore,
  vaultBindingPath,
} from "../../../src/core/vault-adapter/vault-binding.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../helpers/diagnostic-host.ts";
import { searchOperations } from "../../helpers/search-ports.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

const codes = (r: ReturnType<typeof runDoctor>) => [
  ...r.warnings.map((w) => w.code),
  ...r.errors.map((e) => e.code),
];

/** A removed signal: the removal backlog finding the store check reports. */
function seedRemovedSignal(e: StoreEnv): void {
  const store = openStore({ root: e.storeRoot, device: "dev-a" });
  appendRecord(store, {
    partition: "shared",
    stream: "events",
    kind: "signal",
    agent: "t",
    body: { id: "sig-x", path: "Brain/inbox/sig-x.md", staged: false, frontmatter: {}, raw: "x" },
  });
  appendRecord(store, {
    partition: "shared",
    stream: "events",
    kind: "signal-removed",
    agent: "t",
    body: { authority: "human", signal: "sig-x" },
  });
}

describe("a store bound to another vault than the configured one", () => {
  /** A switched machine whose store another vault is bound to. */
  function boundElsewhere(e: StoreEnv): string {
    appendRecord(openStore({ root: e.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: "device-switched",
      agent: "test",
      body: { authority: "human", device: "dev-a" },
    });
    const other = join(e.parent, "bound-elsewhere");
    mkdirSync(other);
    bindVaultToStore(other, { configPath: e.configPath });
    return other;
  }
  const pass = (e: StoreEnv, more: { reach?: "remote" } = {}) =>
    runDoctor(
      e.vault,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
        ...more,
      },
      defaultConfigPath(),
    );

  test("the refused writes are an error that names the command", () => {
    env = makeStoreEnv("o2b-doctor-mismatch-", { legacyTree: false });
    const other = boundElsewhere(env);
    const result = pass(env);
    expect(codes(result)).toEqual(["store-vault-mismatch"]);
    const [found] = result.errors;
    expect(found!.path).toBe(env.vault);
    expect(found!.message).toContain("o2b init --vault");
    expect(found!.message).toContain(other);
    expect(found!.message).toContain("To keep a second vault");
    // Below local reach the finding stays, and the other vault is not named.
    const remote = pass(env, { reach: "remote" });
    expect(codes(remote)).toEqual(["store-vault-mismatch"]);
    expect(JSON.stringify(remote)).not.toContain("bound-elsewhere");
    bindVaultToStore(env.vault, { configPath: env.configPath });
    expect(codes(pass(env))).toEqual([]);
  });

  test("another number of the disk alone is no finding, and nothing is written", () => {
    env = makeStoreEnv("o2b-doctor-restart-", { legacyTree: false });
    boundElsewhere(env);
    bindVaultToStore(env.vault, { configPath: env.configPath });
    const kept = readFileSync(vaultBindingPath(), "utf8");
    const restarted = JSON.stringify(JSON.parse(kept), (key, value: unknown) =>
      key === "dev" ? "1" : value,
    );
    writeFileSync(vaultBindingPath(), restarted);
    expect(codes(pass(env))).toEqual([]);
    expect(readFileSync(vaultBindingPath(), "utf8")).toBe(restarted);
  });

  test("a vault with old brain files: the error stands too, with the command that imports them", () => {
    env = makeStoreEnv("o2b-doctor-mismatch-tree-", { legacyTree: true });
    boundElsewhere(env);
    mkdirSync(join(env.vault, "Brain", "inbox"), { recursive: true });
    writeFileSync(join(env.vault, "Brain", "inbox", "sig-a.md"), "a signal\n");
    const result = pass(env);
    const found = result.errors.find((issue) => issue.code === "store-vault-unimported");
    expect(found?.message).toContain("is refused");
    expect(found?.message).toContain(
      vaultCommand("brain migrate-store", env.vault, process.platform),
    );
    expect(found?.message).not.toContain("o2b init");
    expect(nextCommandField(found!.code)).toEqual({
      next_command: "o2b brain migrate-store --vault <path>",
    });
    expect(codes(result)).not.toContain("store-vault-mismatch");
    expect(result.uncertain!.map((entry) => entry.code)).toContain("migration-available");
  });

  test("below local reach neither finding names the vault in its text", () => {
    for (const old of [false, true]) {
      env = makeStoreEnv("o2b-doctor-mismatch-far-", { legacyTree: old });
      boundElsewhere(env);
      if (old) {
        mkdirSync(join(env.vault, "Brain", "inbox"), { recursive: true });
        writeFileSync(join(env.vault, "Brain", "inbox", "sig-a.md"), "a signal\n");
      }
      const found = pass(env, { reach: "remote" }).errors.filter((issue) =>
        issue.code.startsWith("store-vault-"),
      );
      expect(found).toHaveLength(1);
      expect(found[0]!.message).toContain("<path>");
      expect(found[0]!.message).not.toContain(env.vault);
      env.cleanup();
      env = null;
    }
  });
});

describe("doctor without a legacy tree", () => {
  test("no vault and a store: clean", () => {
    env = makeStoreEnv("o2b-doctor-novault-store-", { legacyTree: false, configureVault: false });
    const result = runDoctor(
      null,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(codes(result)).toEqual([]);
    expect(result.trust_verdict).toBe("clean");
  });

  test("no vault and a store: the store-side checks run and report what they find", () => {
    env = makeStoreEnv("o2b-doctor-novault-finding-", { legacyTree: false, configureVault: false });
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    appendRecord(store, {
      partition: "shared",
      stream: "events",
      kind: "signal",
      agent: "t",
      body: { id: "sig-x", path: "Brain/inbox/sig-x.md", staged: false, frontmatter: {}, raw: "x" },
    });
    appendRecord(store, {
      partition: "shared",
      stream: "events",
      kind: "signal-removed",
      agent: "t",
      body: { authority: "human", signal: "sig-x" },
    });
    // The store check (store-check.ts) ran: its removal backlog finding is here.
    expect(
      codes(
        runDoctor(
          null,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            configPath: defaultConfigPath(),
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          },
          defaultConfigPath(),
        ),
      ),
    ).toEqual(["store-removed-awaiting-compaction"]);
  });

  test("no vault and no store: the absence is named with the remedy", () => {
    env = makeStoreEnv("o2b-doctor-novault-none-", {
      legacyTree: false,
      configureVault: false,
      partitions: [],
    });
    const result = runDoctor(
      null,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(codes(result)).toEqual(["brain-root-absent"]);
    expect(result.warnings[0]!.message).toContain("o2b init");
    expect(result.warnings[0]!.path).toBe(env.storeRoot);
  });

  test("a bound vault with no Brain/ and a store: clean", () => {
    env = makeStoreEnv("o2b-doctor-fresh-store-", { legacyTree: false });
    bindVaultToStore(env.vault, { configPath: env.configPath });
    expect(
      codes(
        runDoctor(
          env.vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            configPath: defaultConfigPath(),
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          },
          defaultConfigPath(),
        ),
      ),
    ).toEqual([]);
  });

  test("a bound vault whose folder is gone is to be watched, not clean", () => {
    env = makeStoreEnv("o2b-doctor-gone-store-", { legacyTree: false });
    bindVaultToStore(env.vault, { configPath: env.configPath });
    // The binding holds the real path, and nothing resolves it once the folder is gone.
    const vault = realpathSync(env.vault);
    rmSync(vault, { recursive: true });
    const result = runDoctor(
      vault,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(codes(result)).toEqual(["vault-folder-missing"]);
    expect(result.trust_verdict).toBe("watch");
  });

  test("an unbound vault with no Brain/ is warned about beside a store, and not sent to brain init", () => {
    // The Unit J case: a legacy machine whose vault root resolved wrong,
    // with a store that phase 1 dual write created.
    env = makeStoreEnv("o2b-doctor-misresolved-", { legacyTree: false });
    const result = runDoctor(
      env.vault,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(codes(result)).toEqual(["store-not-connected"]);
    expect(result.warnings[0]!.message).toContain("o2b init --vault");
    expect(result.warnings[0]!.message).toContain("the resolved vault root is wrong");
  });

  test("a vault with no Brain/ on a switched machine and an empty store: clean", () => {
    env = makeStoreEnv("o2b-doctor-switched-fresh-", { legacyTree: false });
    appendRecord(openStore({ root: env.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: "device-switched",
      agent: "test",
      body: { authority: "human", device: "dev-a" },
    });
    expect(
      codes(
        runDoctor(
          env.vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            configPath: defaultConfigPath(),
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          },
          defaultConfigPath(),
        ),
      ),
    ).toEqual([]);
  });

  test("a vault with no Brain/ on a switched machine: the store-side checks still run", () => {
    env = makeStoreEnv("o2b-doctor-switched-finding-", { legacyTree: false });
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    appendRecord(store, {
      partition: "shared",
      stream: "settings",
      kind: "device-switched",
      agent: "test",
      body: { authority: "human", device: "dev-a" },
    });
    seedRemovedSignal(env);
    expect(
      codes(
        runDoctor(
          env.vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            configPath: defaultConfigPath(),
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          },
          defaultConfigPath(),
        ),
      ),
    ).toEqual(["store-removed-awaiting-compaction"]);
  });

  test("no vault, the default store root and no dual write: the store is still checked", () => {
    env = makeStoreEnv("o2b-doctor-default-root-", {
      legacyTree: false,
      configureVault: false,
      dualWrite: false,
      partitions: [],
    });
    // The store at the default root, as `o2b init` makes it.
    delete process.env[STORE_ROOT_ENV];
    const root = defaultStoreRoot();
    initStore({ root });
    try {
      seedRemovedSignal({ ...env, storeRoot: root });
      expect(
        codes(
          runDoctor(
            null,
            {
              searchOperations,
              policy: testRulePolicy,
              protectToOwner: restrictToOwner,
              platformDirsEnv: processDirsEnv(),
              readIndexStamp: attestationIndexStamp,
              host: diagnosticHost,
              configPath: defaultConfigPath(),
              env: process.env,
              readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            },
            defaultConfigPath(),
          ),
        ),
      ).toEqual(["store-removed-awaiting-compaction"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a vault with no Brain/ and no store keeps the root-absent warning", () => {
    env = makeStoreEnv("o2b-doctor-fresh-none-", { legacyTree: false, partitions: [] });
    expect(
      codes(
        runDoctor(
          env.vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            configPath: defaultConfigPath(),
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          },
          defaultConfigPath(),
        ),
      ),
    ).toEqual(["brain-root-absent"]);
  });

  test("a switched machine without _brain.yaml reports no missing config", () => {
    env = makeStoreEnv("o2b-doctor-switched-");
    appendRecord(openStore({ root: env.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: "device-switched",
      agent: "test",
      body: { authority: "human", device: "dev-a" },
    });
    rmSync(brainConfigPath(env.vault));
    const result = runDoctor(
      env.vault,
      {
        searchOperations,
        policy: testRulePolicy,
        protectToOwner: restrictToOwner,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        configPath: defaultConfigPath(),
        env: process.env,
        readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      },
      defaultConfigPath(),
    );
    expect(codes(result)).not.toContain("config-missing");
    expect(codes(result)).not.toContain("config-invalid");
  });

  test("an explicit machine config decides the mode, not the default one", () => {
    env = makeStoreEnv("o2b-doctor-explicit-config-");
    appendRecord(openStore({ root: env.storeRoot, device: "dev-a" }), {
      partition: "shared",
      stream: "settings",
      kind: "device-switched",
      agent: "test",
      body: { authority: "human", device: "dev-a" },
    });
    rmSync(brainConfigPath(env.vault));
    // Only the explicit config names this machine's device.
    delete process.env["O2B_DEVICE_ID"];
    const explicit = join(env.parent, "explicit.yaml");
    writeFileSync(explicit, `vault: ${env.vault}\ndevice_id: dev-a\n`);
    expect(
      codes(
        runDoctor(
          env.vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            configPath: defaultConfigPath(),
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          },
          defaultConfigPath(),
        ),
      ),
    ).toContain("config-missing");
    expect(
      codes(
        runDoctor(
          env.vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
            configPath: explicit,
          },
          defaultConfigPath(),
        ),
      ),
    ).not.toContain("config-missing");
  });

  test("an unswitched machine without _brain.yaml still reports it missing", () => {
    env = makeStoreEnv("o2b-doctor-legacy-noconfig-");
    rmSync(join(env.vault, "Brain", "_brain.yaml"));
    expect(
      codes(
        runDoctor(
          env.vault,
          {
            searchOperations,
            policy: testRulePolicy,
            protectToOwner: restrictToOwner,
            platformDirsEnv: processDirsEnv(),
            readIndexStamp: attestationIndexStamp,
            host: diagnosticHost,
            configPath: defaultConfigPath(),
            env: process.env,
            readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
          },
          defaultConfigPath(),
        ),
      ),
    ).toContain("config-missing");
  });
});
