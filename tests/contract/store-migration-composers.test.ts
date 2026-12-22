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

import { ownerCopies } from "../../src/cli/owner-copies.ts";
import {
  removalOperations,
  rollbackOperations,
  storeMigrationHost,
} from "../../src/cli/store-migration-host.ts";
import { loadPreferenceText } from "../../src/mcp/rule-claims-operations.ts";
import * as custody from "../../src/core/brain/secrets/index.ts";
import { openPolicy } from "../../src/core/brain/policy/index.ts";
import { openClaims } from "../../src/core/claims/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import * as deviceConfig from "../../src/core/runtime/device-config.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { permissionWarningSinkFor } from "../../src/core/runtime/permission-warnings.ts";
import { readProceduralState } from "../../src/core/surface/procedural-graph.ts";

const schemaPack = await openClaims().schemaPack();
const preferenceBody = await openRules().preferenceText();
const { storedPermissionsText, legacyPermissionsConflict } = await openPolicy({
  vault: null,
  configPath: "",
}).settingsImport();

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
      placeDeviceTokens: deviceConfig.placeDeviceTokens,
      writeDeviceSettings: deviceConfig.writeDeviceSettings,
      permissionWarningSink: permissionWarningSinkFor,
    });
    same(composed.preferenceText, bodies);
    same(composed.settings, {
      STORE_SCHEMA_PACK_SOURCE: schemaPack.STORE_SCHEMA_PACK_SOURCE,
      schemaRecordAttestation: schemaPack.schemaRecordAttestation,
    });
  });

  test("the tools of the server", async () => {
    same(await loadPreferenceText(), bodies);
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
  restrictToOwner: ["runtime/owner-acl.ts"],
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
