/**
 * The composers of what the store migration takes from its callers hand it
 * the real operations. A presence check cannot tell a permissive stand-in
 * from the real one, so each member is compared with the binding its owner
 * exports, and the names are taken from their owners only.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import {
  storeMachinePlace,
  readDeviceId,
  resolveAgentName,
  resolveDeviceId,
  resolveVault,
} from "../../src/core/config.ts";
import { DEVICE_ID_ENV } from "../../src/core/paths/index.ts";
import { dreamTransitionImport, ownerCopies, viewSteps } from "../../src/cli/helpers.ts";
import { viewPassSteps } from "../../src/core/maintenance/view-pass-steps.ts";
import { openStoreMigration } from "../../src/core/store-migration/index.ts";
import {
  removalOperations,
  rollbackOperations,
  storeMigrationHost,
  storeMigrationSite,
} from "../../src/cli/store-migration-host.ts";
import { loadTransitionImport } from "../../src/mcp/rule-claims-operations.ts";
import * as custody from "../../src/core/brain/secrets/index.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { openClaims } from "../../src/core/claims/index.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import * as deviceConfig from "../../src/core/runtime/device-config.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processAlive } from "../../src/core/runtime/process-alive.ts";
import { processFacts, processStartIdentity } from "../../src/core/runtime/process-identity.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { machineStateRoot } from "../../src/core/state/machine-state.ts";
import { resolveConfiguredStoreRoot } from "../../src/core/store/store-paths.ts";
import { permissionWarningSinkFor } from "../../src/core/runtime/permission-warnings.ts";
import { readProceduralState } from "../../src/core/surface/procedural-graph.ts";

const schemaPack = await openClaims().schemaPack();
const preferenceBody = await openRules().preferenceText();
const { storedPermissionsText, legacyPermissionsConflict } = await openPolicy({
  vault: null,
  configPath: "",
}).settingsImport();

const AUTO_MIGRATE_ENV = "OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION";
const AUTO_REMOVE_ENV = "OPEN_SECOND_BRAIN_AUTO_LEGACY_REMOVAL";

const REPO = resolve(import.meta.dir, "..", "..");

let dir = "";
let savedRoot: string | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "o2b-composers-"));
  // The preload names an empty store for the suite; the configuration names it here.
  savedRoot = process.env[STORE_ROOT_ENV];
  delete process.env[STORE_ROOT_ENV];
});
afterEach(() => {
  if (savedRoot !== undefined) process.env[STORE_ROOT_ENV] = savedRoot;
  rmSync(dir, { recursive: true, force: true });
});

const COPIES = {
  protectToOwner: restrictToOwner,
  copyOwnerOnly: custody.copyOwnerOnly,
  ensureOwnerOnlyRoot: custody.ensureOwnerOnlyRoot,
};

/** Every member of `real` is that very binding in `composed`. */
function same(composed: object, real: object): void {
  const found = composed as Record<string, unknown>;
  for (const [name, value] of Object.entries(real)) {
    expect(`${name}: ${found[name] === value}`).toBe(`${name}: true`);
  }
}

const bodies = {
  preferencePageBody: preferenceBody.preferencePageBody,
  withPreferenceProse: preferenceBody.withPreferenceProse,
};

describe("each composer hands over the operation its owner exports", () => {
  test("the state move", async () => {
    same(await ownerCopies(), COPIES);
  });

  test("the rollback", async () => {
    const composed = await rollbackOperations();
    same(composed, {
      ...COPIES,
      handBackDeviceTokens: deviceConfig.handBackDeviceTokens,
      removeDeviceTokens: deviceConfig.removeDeviceTokens,
    });
    same(composed.preferenceText, bodies);
  });

  test("the removal of the legacy tree", async () => {
    const composed = await removalOperations();
    same(composed, { ...COPIES, readProceduralState });
    same(composed.preferenceText, bodies);
  });

  test("the migration", async () => {
    const composed = await storeMigrationHost();
    same(composed, {
      ...COPIES,
      writeDeviceSettings: deviceConfig.writeDeviceSettings,
      permissionWarningSink: permissionWarningSinkFor,
    });
    same(composed.preferenceText, bodies);
    same(composed.settings, {
      STORE_SCHEMA_PACK_SOURCE: schemaPack.STORE_SCHEMA_PACK_SOURCE,
      schemaRecordAttestation: schemaPack.schemaRecordAttestation,
    });
  });

  test("the upgrade of the managed files writes the settings file of a new vault", async () => {
    const vault = join(dir, "vault");
    const configPath = join(dir, "config.yaml");
    writeFileSync(configPath, `vault: ${JSON.stringify(vault)}\n`);
    mkdirSync(join(vault, "Brain"), { recursive: true });
    const settings = join(vault, "Brain", "_brain.yaml");
    writeFileSync(settings, "schema_version: 1\n");
    const { DEFAULT_BRAIN_CONFIG_YAML } = await openInstall().configTemplate();
    const { runUpgrade } = await storeMigrationHost();
    expect(runUpgrade(vault, { now: new Date(), configPath })).toEqual({
      outcome: "applied",
      filesUpdated: ["Brain/_brain.yaml", "Brain/_BRAIN.md"],
      error: null,
    });
    const keys = (text: string): string[] =>
      text.split("\n").flatMap((line) => /^([a-z_]+):/.exec(line)?.[1] ?? []);
    expect(keys(readFileSync(settings, "utf8")).toSorted()).toEqual(
      keys(DEFAULT_BRAIN_CONFIG_YAML).toSorted(),
    );
  });

  test("the import of a view pass, for the command line and for the tools of the server", async () => {
    const root = join(dir, "store");
    initStore({ root });
    const input = {
      store: openStore({ root, device: "dev-a" }),
      vault: join(dir, "vault"),
      agent: "test",
      vaultId: null,
      trigger: "worker",
    } as const;
    // The answer of the operation itself, which no stand-in gives.
    const answer = { status: "not-switched" };
    for (const composed of [
      await viewSteps(),
      await dreamTransitionImport(),
      await loadTransitionImport(),
    ]) {
      expect(composed.importLateWrites(input)).toEqual(answer);
    }
    const { repairLaneEntryIds } = await openStoreMigration().laneRepair();
    for (const composed of [await dreamTransitionImport(), await loadTransitionImport()]) {
      expect(composed.repairLaneEntryIds).toBe(repairLaneEntryIds);
    }
  });

  test("the steps of a view pass hand the import what it was given and the facts of this process", () => {
    const asked: unknown[] = [];
    const input = { trigger: "worker" } as never;
    const steps = viewPassSteps({
      preferenceText: preferenceBody,
      runAutoTransition: ((given: unknown) => asked.push(given)) as never,
    });
    steps.importLateWrites(input);
    const [given] = asked as { at: object; preferenceText: object; trigger: string }[];
    expect(given!.trigger).toBe("worker");
    expect(given!.preferenceText).toBe(preferenceBody);
    same(given!.at, { processAlive, processStartIdentity, pid: process.pid });
  });
});

describe("the machine and the process a caller composes", () => {
  test("the looks at a process and the root of the machine state are their owners'", () => {
    const looks = { processAlive, processStartIdentity };
    same(processFacts(), looks);
    same(storeMigrationSite(), { ...looks, stateRoot: machineStateRoot });
    expect(processFacts().pid).toBe(process.pid);
  });

  test("the release at the end of the process is registered for its end, once", () => {
    const release = (): void => {};
    const count = process.listenerCount("exit");
    processFacts().releaseAtExit(release);
    expect(process.listenerCount("exit")).toBe(count + 1);
    process.removeListener("exit", release);
    expect(process.listenerCount("exit")).toBe(count);
  });

  test("the folders are the process's, and the configuration is the one named", () => {
    const configPath = join(dir, "config.yaml");
    const store = join(dir, "store");
    writeFileSync(
      configPath,
      `vault: ${join(dir, "vault")}\nstore_root: ${store}\ndevice_id: dev-named\n`,
    );
    const at = storeMachinePlace(resolveConfiguredStoreRoot, configPath);
    expect(at.dirs).toEqual(processDirsEnv());
    expect(at.configPath).toBe(configPath);
    expect(at.vault()).toBe(resolveVault(configPath));
    expect(at.agent()).toBe(resolveAgentName(configPath));
    expect(at.storeLocation()).toEqual(resolveConfiguredStoreRoot(configPath));
    expect(at.recordedDevice()).toBe(readDeviceId(configPath));
    // The suite pins the device of the process, which wins over every configuration.
    const pinned = process.env[DEVICE_ID_ENV];
    delete process.env[DEVICE_ID_ENV];
    try {
      expect(at.device()).toBe("dev-named");
      expect(at.recordedDevice()).toBe("dev-named");
    } finally {
      if (pinned !== undefined) process.env[DEVICE_ID_ENV] = pinned;
    }
    expect(at.device()).toBe(resolveDeviceId(configPath));
  });

  // A stand-in that always answers "on" passes every presence check.
  test("a switch turned off in the configuration arrives as off, and is asked again", () => {
    const saved = [AUTO_MIGRATE_ENV, AUTO_REMOVE_ENV].map(
      (key) => [key, process.env[key]] as const,
    );
    for (const [key] of saved) delete process.env[key];
    try {
      const configPath = join(dir, "config.yaml");
      const at = storeMigrationSite(configPath);
      const switches = (value: string): void =>
        writeFileSync(
          configPath,
          `auto_store_migration: ${value}\nauto_legacy_removal: ${value}\n`,
        );
      switches("false");
      expect([at.autoMigration().enabled, at.autoLegacyRemoval()]).toEqual([false, false]);
      switches("true");
      expect([at.autoMigration().enabled, at.autoLegacyRemoval()]).toEqual([true, true]);
    } finally {
      for (const [key, value] of saved) if (value !== undefined) process.env[key] = value;
    }
  });
});

describe("the policy operations of the migration answer as their owner does", () => {
  const LEGACY = {
    "no document": null,
    "a document of its own": "schema_version: 1\npermissions:\n  notes: read\n",
    "an unreadable document": "schema_version: [1\n  : {\n",
  };
  const quiet = (): void => {};

  const answer = (call: () => unknown): unknown => {
    try {
      return { value: call() };
    } catch (error) {
      return { refused: (error as Error).message };
    }
  };

  for (const [name, text] of Object.entries(LEGACY)) {
    test(`legacyPermissionsConflict with ${name}`, async () => {
      const { settings } = await storeMigrationHost();
      mkdirSync(join(dir, "Brain"), { recursive: true });
      const path = join(dir, ...settings.PERMISSIONS_DOCUMENT_REL.split("/"));
      if (text !== null) writeFileSync(path, text);
      for (const stored of [null, "schema_version: 1\n", text]) {
        const real = answer(() => legacyPermissionsConflict(dir, stored, quiet));
        expect(answer(() => settings.legacyPermissionsConflict(dir, stored, quiet))).toEqual(real);
      }
      // A stand-in that never finds a conflict is told apart here.
      if (text !== null) {
        expect(settings.legacyPermissionsConflict(dir, "schema_version: 1\n", quiet)).toBe(true);
      }
    });
  }

  test("storedPermissionsText reads the store of the configuration it is given", async () => {
    const { settings } = await storeMigrationHost();
    const root = join(dir, "store");
    const configPath = join(dir, "config.yaml");
    writeFileSync(configPath, `store_root: ${root}\ndevice_id: device-a\n`);
    initStore({ root });
    const store = openStore({ root, device: "device-a" });
    expect(settings.storedPermissionsText(configPath)).toBeNull();
    appendRecord(store, {
      partition: "shared",
      stream: "settings",
      kind: "setting-set",
      agent: "tester",
      body: { authority: "human", key: settings.PERMISSIONS_DOCUMENT_SETTING, value: "a: b\n" },
    });
    expect(settings.storedPermissionsText(configPath)).toBe(storedPermissionsText(configPath));
    expect(settings.storedPermissionsText(configPath)).toBe("a: b\n");
  });
});

/** Each operation, and the files it may be imported from. */
const OWNERS: Readonly<Record<string, ReadonlyArray<string>>> = {
  copyOwnerOnly: ["brain/secrets/owner-copy.ts", "brain/secrets/index.ts"],
  ensureOwnerOnlyRoot: ["brain/secrets/owner-copy.ts", "brain/secrets/index.ts"],
  restrictToOwner: ["runtime/owner-acl.ts", "runtime/index.ts"],
  placeDeviceTokens: ["runtime/device-config.ts"],
  handBackDeviceTokens: ["runtime/device-config.ts"],
  removeDeviceTokens: ["runtime/device-config.ts"],
  writeDeviceSettings: ["runtime/device-config.ts"],
  schemaRecordAttestation: ["claims/schema-pack-store.ts"],
  readProceduralState: ["surface/procedural-graph.ts"],
  preferencePageBody: ["rules/preference-body.ts", "rules/preference.ts"],
  withPreferenceProse: ["rules/preference-body.ts", "rules/preference.ts"],
};

describe("the names of the operations", () => {
  test("are imported from their owners only, and defined there alone", () => {
    const bad: string[] = [];
    const seen = new Set<string>();
    for (const tree of ["src", "hooks"]) {
      for (const rel of new Bun.Glob("**/*.ts").scanSync(join(REPO, tree))) {
        const file = join(REPO, tree, rel);
        const text = readFileSync(file, "utf8");
        for (const [, names, from] of text.matchAll(
          /(?:import|export)\s*(?:type\s*)?\{([^}]*)\}\s*from\s*"([^"]+)"/g,
        )) {
          for (const part of names!.split(",")) {
            const name = part.trim().split(/\s+as\s+/)[0]!;
            const owners = OWNERS[name];
            if (owners === undefined) continue;
            seen.add(name);
            const target = resolve(dirname(file), from!);
            if (!owners.some((o) => target === join(REPO, "src/core", o))) {
              bad.push(`${tree}/${rel}: ${name} from ${from}`);
            }
          }
        }
        // A loader of the runtime door answers the names of its one file.
        for (const [, names, loader] of text.matchAll(
          /\{([^{}]*)\}\s*=\s*await\s+(load[A-Z]\w*)\(\)/g,
        )) {
          for (const part of names!.split(",")) {
            const name = part.trim().split(/\s*:\s*/)[0]!;
            const owners = OWNERS[name];
            if (owners === undefined) continue;
            seen.add(name);
            if (loader !== "loadDeviceConfig" || !owners.includes("runtime/device-config.ts")) {
              bad.push(`${tree}/${rel}: ${name} from ${loader}`);
            }
          }
        }
        for (const [name, owners] of Object.entries(OWNERS)) {
          if (!new RegExp(`function ${name}\\b`).test(text)) continue;
          if (file !== join(REPO, "src/core", owners[0]!))
            bad.push(`${tree}/${rel} defines ${name}`);
        }
      }
    }
    expect(bad).toEqual([]);
    expect(seen.size).toBeGreaterThan(6);
  });
});
