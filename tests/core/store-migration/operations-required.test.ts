/**
 * Every operation of another module comes from the caller, and one left out
 * is refused by its name before the vault is read or written.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runAutoStoreMigration } from "../../../src/core/store-migration/auto-worker.ts";
import { runAutoLegacyRemoval } from "../../../src/core/store-migration/auto-removal.ts";
import { migrateStore } from "../../../src/core/store-migration/outcome.ts";
import { removeLegacy } from "../../../src/core/store-migration/removal-outcome.ts";
import { rollback } from "../../../src/core/store-migration/rollback-outcome.ts";
import { importBrainSettings } from "../../../src/core/store-migration/brain-settings.ts";
import {
  applyStateMigration,
  applyStateRollback,
  planStateMigration,
} from "../../../src/core/store-migration/state-migrate.ts";
import {
  checkMigrationPlan,
  planMigrationDryRun,
} from "../../../src/core/store-migration/dry-run.ts";
import { updateStoreMigration } from "../../../src/core/store-migration/update-step.ts";
import { importLateLegacyWrites } from "../../../src/core/store-migration/transition.ts";
import { takeMigrationBackups } from "../../../src/core/store-migration/backup.ts";
import { moveDeviceLocalState } from "../../../src/core/store-migration/local-state.ts";
import { runAutoTransition } from "../../../src/core/store-migration/auto-transition.ts";
import { runAutoViewPass } from "../../../src/core/view/auto-render.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";
import { runMigration } from "../../../src/core/store-migration/migrate.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import {
  MIGRATION_HOST,
  OWNER_COPIES,
  SEARCH_READS,
  TRANSITION_IMPORT,
  UNDO_OPERATIONS,
} from "../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

let root: string;
let vault: string;
let configPath: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-operations-required-"));
  vault = join(root, "vault");
  configPath = join(root, "config", "config.yaml");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const COPIES = ["protectToOwner", "copyOwnerOnly", "ensureOwnerOnlyRoot"];
const HOST_MEMBERS = [
  ...COPIES,
  "settings",
  "preferenceText",
  "placeDeviceTokens",
  "writeDeviceSettings",
  "permissionWarningSink",
  "createStore",
  "runUpgrade",
  "claimViewWriter",
  "readViewWriter",
  "claimDreamOwner",
];

interface Entry {
  readonly name: string;
  readonly members: ReadonlyArray<string>;
  readonly operations: object;
  readonly call: (operations: never) => unknown;
}

const ENTRIES: ReadonlyArray<Entry> = [
  {
    name: "migrateStore",
    members: HOST_MEMBERS,
    operations: MIGRATION_HOST,
    call: (host) => migrateStore(vault, { host, at: migrationSite(configPath) }),
  },
  {
    name: "runMigration",
    members: HOST_MEMBERS,
    operations: MIGRATION_HOST,
    call: (host) => runMigration(vault, { host, at: migrationSite(configPath), settleMs: 0 }),
  },
  {
    name: "runAutoStoreMigration",
    members: HOST_MEMBERS,
    operations: MIGRATION_HOST,
    call: (host) => runAutoStoreMigration(vault, { host, at: migrationSite(configPath) }),
  },
  ...[true, false].map((skip) => ({
    name: `updateStoreMigration, ${skip ? "told to skip" : "with nothing to skip"}`,
    members: HOST_MEMBERS,
    operations: MIGRATION_HOST,
    call: (host: never) =>
      updateStoreMigration(vault, { host, at: migrationSite(configPath), skip, dryRun: false }),
  })),
  {
    name: "importBrainSettings",
    members: Object.keys(MIGRATION_HOST.settings).filter((name) => name !== "BRAIN_YAML_KEYS"),
    operations: MIGRATION_HOST.settings,
    call: (settings) => importBrainSettings(vault, null as never, "test", settings),
  },
  {
    name: "rollback",
    members: [...COPIES, "preferenceText", "handBackDeviceTokens", "removeDeviceTokens"],
    operations: UNDO_OPERATIONS,
    call: (operations: object) =>
      rollback(vault, {
        ...(operations as typeof MIGRATION_HOST & typeof UNDO_OPERATIONS),
        at: migrationSite(configPath),
      }),
  },
  {
    name: "removeLegacy",
    members: [...COPIES, "preferenceText", "readProceduralState"],
    operations: UNDO_OPERATIONS,
    call: (operations: object) =>
      removeLegacy(vault, {
        ...(operations as typeof MIGRATION_HOST & typeof UNDO_OPERATIONS),
        at: migrationSite(configPath),
      }),
  },
  {
    name: "runAutoLegacyRemoval",
    members: [...COPIES, "preferenceText", "readProceduralState"],
    operations: UNDO_OPERATIONS,
    call: (operations: object) =>
      runAutoLegacyRemoval(vault, {
        ...(operations as typeof MIGRATION_HOST & typeof UNDO_OPERATIONS),
        at: migrationSite(configPath),
      }),
  },
  {
    name: "planMigrationDryRun",
    members: ["preferenceText", "search"],
    operations: { ...MIGRATION_HOST, search: SEARCH_READS },
    call: (operations) => planMigrationDryRun(vault, operations as never),
  },
  {
    name: "checkMigrationPlan",
    members: ["preferenceText"],
    operations: MIGRATION_HOST,
    call: (operations) => checkMigrationPlan(vault, operations),
  },
  {
    name: "importLateLegacyWrites",
    members: ["preferenceText"],
    operations: MIGRATION_HOST,
    call: (operations) =>
      importLateLegacyWrites(vault, migrationSite(), null as never, "test", null, operations),
  },
  {
    name: "runAutoTransition",
    members: ["preferenceText"],
    operations: MIGRATION_HOST,
    call: (operations: object) =>
      runAutoTransition({
        at: migrationSite(),
        ...(operations as typeof MIGRATION_HOST & typeof UNDO_OPERATIONS),
        store: null as never,
        vault,
        agent: "test",
        vaultId: null,
        trigger: "dream",
      }),
  },
  {
    name: "runAutoViewPass",
    members: ["preferenceText", "runAutoTransition"],
    operations: TRANSITION_IMPORT,
    call: (operations: object) =>
      runAutoViewPass({
        ...(operations as typeof TRANSITION_IMPORT),
        pulse: PULSE_VIEW_OPERATIONS,
        configPath,
        trigger: "session-start",
      }),
  },
  {
    name: "takeMigrationBackups",
    members: COPIES,
    operations: OWNER_COPIES,
    call: (copies) => takeMigrationBackups(vault, [], join(root, "run"), null, copies),
  },
  {
    name: "moveDeviceLocalState",
    members: COPIES,
    operations: OWNER_COPIES,
    call: (copies) => moveDeviceLocalState(vault, [], join(root, "run"), copies),
  },
  {
    name: "planStateMigration",
    members: ["writerLockHeldAt"],
    operations: { writerLockHeldAt: SEARCH_READS.isWriterLockHeld },
    call: (operations) =>
      planStateMigration({
        ...(operations as unknown as { writerLockHeldAt: () => boolean }),
        dirs: migrationSite().dirs,
        vault,
        destination: join(root, "moved"),
        env: {},
        config: {},
      }),
  },
  {
    name: "applyStateMigration",
    members: COPIES,
    operations: OWNER_COPIES,
    call: (copies) => applyStateMigration(null as never, copies, migrationSite()),
  },
  {
    name: "applyStateRollback",
    members: COPIES,
    operations: OWNER_COPIES,
    call: (copies) => applyStateRollback(null as never, copies, migrationSite()),
  },
];

/** What the refusal calls a member. */
const spoken = (member: string): RegExp =>
  member === "protectToOwner"
    ? /owner protection is required/
    : member === "preferenceText"
      ? /requires preferencePageBody, withPreferenceProse from its caller/
      : member === "search"
        ? /requires SEARCHABLE_STORE_STREAMS, estimateIndexBuild from its caller/
        : member === "settings"
          ? /the settings import requires/
          : new RegExp(`requires .*\\b${member}\\b.* from its caller`);

describe("an operation the caller left out", () => {
  for (const { name, members, operations, call } of ENTRIES) {
    for (const member of members) {
      test(`${name} refuses a record without ${member} and touches nothing`, () => {
        const partial = { ...operations, [member]: undefined } as never;
        expect(() => call(partial)).toThrow(MissingOperationError);
        expect(() => call(partial)).toThrow(spoken(member));
        expect(existsSync(vault)).toBe(false);
        expect(readdirSync(root)).toEqual([]);
      });
    }
  }
});
