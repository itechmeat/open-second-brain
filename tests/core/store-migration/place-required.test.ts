/**
 * This machine and this process come from the caller: a call that lacks a
 * part of them is refused by its name before anything is read or written,
 * also where every other failure of the call is a plain "nothing".
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MissingOperationError } from "../../../src/core/paths/index.ts";
import * as claimed from "../../../src/core/store-migration/auto-claimed-writes.ts";
import * as probe from "../../../src/core/store-migration/auto-probe.ts";
import * as notice from "../../../src/core/store-migration/auto-removal-notice.ts";
import { runAutoLegacyRemoval } from "../../../src/core/store-migration/auto-removal.ts";
import * as report from "../../../src/core/store-migration/auto-report.ts";
import * as state from "../../../src/core/store-migration/auto-state.ts";
import { runAutoTransition } from "../../../src/core/store-migration/auto-transition.ts";
import { runAutoStoreMigration } from "../../../src/core/store-migration/auto-worker.ts";
import * as cohort from "../../../src/core/store-migration/cohort-here.ts";
import * as gathered from "../../../src/core/store-migration/gate-state.ts";
import * as lanes from "../../../src/core/store-migration/lane-id-repair.ts";
import * as migrate from "../../../src/core/store-migration/migrate.ts";
import * as intoVault from "../../../src/core/store-migration/move-into-vault.ts";
import { migrateStore } from "../../../src/core/store-migration/outcome.ts";
import { removeLegacy } from "../../../src/core/store-migration/removal-outcome.ts";
import { rollback } from "../../../src/core/store-migration/rollback-outcome.ts";
import type { MigrationSite } from "../../../src/core/store-migration/place.ts";
import * as quiesce from "../../../src/core/store-migration/quiesce.ts";
import * as surface from "../../../src/core/store-migration/relocation-surface.ts";
import * as move from "../../../src/core/store-migration/state-migrate.ts";
import * as transition from "../../../src/core/store-migration/transition.ts";
import { updateStoreMigration } from "../../../src/core/store-migration/update-step.ts";
import * as upgrade from "../../../src/core/store-migration/upgrade-state.ts";
import * as relocation from "../../../src/core/store/store-relocation.ts";
import {
  MIGRATION_HOST,
  OWNER_COPIES,
  UNDO_OPERATIONS,
} from "../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

let root = "";
let vault = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-place-required-"));
  vault = join(root, "vault");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const NOW = new Date("2026-11-19T12:00:00.000Z");
const EVERY = Object.keys(migrationSite()) as ReadonlyArray<keyof MigrationSite>;
const DIRS = ["dirs"] as const;
const LOOKS = ["processAlive", "processStartIdentity"] as const;
const CLAIM = [...DIRS, ...LOOKS] as const;
const GATE = [...CLAIM, "pid"] as const;
const RUN = [...DIRS, "storeLocation", "recordedDevice"] as const;
const RELOCATION = [...RUN, "vault"] as const;
const IMPORT = [...DIRS, "pid", "processAlive"] as const;
const none = null as never;

type Row = readonly [
  name: string,
  members: ReadonlyArray<keyof MigrationSite>,
  call: (at: MigrationSite) => unknown,
];

const RUNS: ReadonlyArray<Row> = [
  ["migrateStore", EVERY, (at) => migrateStore(vault, { at, host: MIGRATION_HOST })],
  ["runMigration", EVERY, (at) => migrate.runMigration(vault, { at, host: MIGRATION_HOST })],
  [
    "runAutoStoreMigration",
    EVERY,
    (at) => runAutoStoreMigration(vault, { at, host: MIGRATION_HOST }),
  ],
  [
    "updateStoreMigration",
    EVERY,
    (at) => updateStoreMigration(vault, { at, host: MIGRATION_HOST, skip: false, dryRun: false }),
  ],
  ["rollback", EVERY, (at) => rollback(vault, { ...UNDO_OPERATIONS, at })],
  ["removeLegacy", EVERY, (at) => removeLegacy(vault, { ...UNDO_OPERATIONS, at })],
  ["runAutoLegacyRemoval", EVERY, (at) => runAutoLegacyRemoval(vault, { ...UNDO_OPERATIONS, at })],
  [
    "runAutoTransition",
    IMPORT,
    (at) =>
      runAutoTransition({
        at,
        preferenceText: MIGRATION_HOST.preferenceText,
        store: none,
        vault,
        agent: "test",
        vaultId: null,
        trigger: "dream",
      }),
  ],
  [
    "importLateLegacyWrites",
    IMPORT,
    (at) => transition.importLateLegacyWrites(vault, at, none, "test", null, MIGRATION_HOST),
  ],
  [
    "openMigrationStore",
    ["dirs", "storeLocation", "device"],
    (at) => migrate.openMigrationStore(vault, at),
  ],
  [
    "finishInterruptedSwitch",
    GATE,
    (at) => migrate.finishInterruptedSwitch(vault, at, none, "test", MIGRATION_HOST),
  ],
  ["planStateMigration", DIRS, ({ dirs }) => move.planStateMigration({ vault, dirs } as never)],
  ["applyStateMigration", DIRS, (at) => move.applyStateMigration(none, OWNER_COPIES, at)],
  ["applyStateRollback", DIRS, (at) => move.applyStateRollback(none, OWNER_COPIES, at)],
  ["planMoveIntoVault", [...RELOCATION, ...LOOKS], (at) => intoVault.planMoveIntoVault({ at })],
  ["moveStoreIntoVault", [...RELOCATION, ...LOOKS], (at) => intoVault.moveStoreIntoVault({ at })],
  ["repairLaneEntryIds", ["dirs", "storeLocation"], (at) => lanes.repairLaneEntryIds(vault, at)],
  ["misfiledLaneIds", ["dirs", "storeLocation"], (at) => lanes.misfiledLaneIds(at)],
];

const READS: ReadonlyArray<Row> = [
  ["ownMigrationRunRead", RUN, (at) => probe.ownMigrationRunRead(at)],
  ["migrationStoreHere", RUN, (at) => cohort.migrationStoreHere(at)],
  ["cohortStatusHere", RUN, (at) => cohort.cohortStatusHere(vault, at, NOW)],
  [
    "gatherGate",
    [...RUN, ...LOOKS, "configPath", "autoMigration"],
    (at) => gathered.gatherGate({ vault, at, asker: "start", now: NOW }),
  ],
  [
    "autoMigrationReport",
    EVERY.filter((m) => !["pid", "device", "agent", "vault", "releaseAtExit"].includes(m)).filter(
      (m) => m !== "autoLegacyRemoval",
    ),
    (at) => report.autoMigrationReport({ vault, at }),
  ],
  ["relocationSurface", RELOCATION, (at) => surface.relocationSurface(at)],
  ["readRelocationState", DIRS, (at) => surface.readRelocationState(at)],
  ["pendingRelocation", RELOCATION, (at) => relocation.pendingRelocation(at)],
  ["relocateStore", RELOCATION, (place) => relocation.relocateStore({ place })],
  ["lateWritesPending", RELOCATION, (at) => relocation.lateWritesPending(at)],
  ["carryLateWrites", RELOCATION, (at) => relocation.carryLateWrites(at)],
  [
    "readSelfHealUpgradeFailure",
    ["stateRoot"],
    (at) => upgrade.readSelfHealUpgradeFailure(vault, at),
  ],
  [
    "readSelfHealUpgradeLock",
    ["stateRoot", "hostName", "processAlive"],
    (at) => upgrade.readSelfHealUpgradeLock(vault, at, NOW),
  ],
];

const GATES: ReadonlyArray<Row> = [
  ["migrationGateOn", DIRS, (at) => quiesce.migrationGateOn(vault, at)],
  ["holdGateFor", GATE, (at) => quiesce.holdGateFor(vault, at, "run")],
  ["forceReleaseGate", GATE, (at) => quiesce.forceReleaseGate(at)],
  ["releaseStoppedRunGate", GATE, (at) => quiesce.releaseStoppedRunGate(vault, at, "run")],
  ["stoppedRunGateRemains", CLAIM, (at) => quiesce.stoppedRunGateRemains(vault, at, "run")],
  ["releaseGateFor", GATE, (at) => quiesce.releaseGateFor(vault, at, "run")],
  ["quiesceLegacyWriters", GATE, (at) => quiesce.quiesceLegacyWriters(vault, at, "run", 0)],
  ["liftQuiesce", GATE, (at) => quiesce.liftQuiesce(vault, at, "run")],
];

const RECORDS: ReadonlyArray<Row> = [
  ["claimAutoMigrationLock", GATE, (at) => state.claimAutoMigrationLock(vault, at, NOW)],
  [
    "autoMigrationClaimUndecided",
    ["dirs", "processAlive"],
    (at) => state.autoMigrationClaimUndecided(vault, at, NOW),
  ],
  ["readAutoMigrationRunning", CLAIM, (at) => state.readAutoMigrationRunning(vault, at, NOW)],
  ["readLostAutoMigrationWorker", CLAIM, (at) => state.readLostAutoMigrationWorker(vault, at)],
  ["readAutoMigrationWorkerLogTail", DIRS, (at) => state.readAutoMigrationWorkerLogTail(vault, at)],
  ["autoMigrationClaimOwnership", DIRS, (at) => state.autoMigrationClaimOwnership(vault, at, "t")],
  ["releaseAutoMigrationLock", DIRS, (at) => state.releaseAutoMigrationLock(vault, at, "t")],
  ["readAutoMigrationFailure", DIRS, (at) => state.readAutoMigrationFailure(vault, at)],
  ["readAutoMigrationWaiting", DIRS, (at) => state.readAutoMigrationWaiting(vault, at)],
  ["clearAutoMigrationState", DIRS, (at) => state.clearAutoMigrationState(vault, at)],
  ["readAutoMigrationNotice", DIRS, (at) => state.readAutoMigrationNotice(vault, at)],
  ["clearAutoMigrationNotice", DIRS, (at) => state.clearAutoMigrationNotice(vault, at)],
  ["dropShownAutoMigrationNotice", DIRS, (at) => state.dropShownAutoMigrationNotice(vault, at)],
  [
    "consumeAutoMigrationNotice",
    ["dirs", "pid"],
    (at) => state.consumeAutoMigrationNotice(vault, at, "then"),
  ],
  [
    "recoverClaimedAutoMigrationNotices",
    IMPORT,
    (at) => state.recoverClaimedAutoMigrationNotices(vault, at),
  ],
  ["reportableText", DIRS, (at) => state.reportableText("text", at)],
  ["claimedWrites", DIRS, (at) => claimed.claimedWrites(vault, at, none, MIGRATION_HOST)],
  ["readAutoRemovalState", DIRS, (at) => notice.readAutoRemovalState(vault, at)],
  [
    "autoLegacyRemovalRunning",
    ["dirs", "processAlive"],
    (at) => notice.autoLegacyRemovalRunning(vault, at),
  ],
  [
    "shouldStartAutoLegacyRemoval",
    ["dirs", "processAlive"],
    (at) => notice.shouldStartAutoLegacyRemoval(vault, at, true, NOW),
  ],
  ["peekAutoRemovalNotice", DIRS, (at) => notice.peekAutoRemovalNotice(vault, at, true)],
  [
    "peekAutoRemovalNotice, switched off",
    DIRS,
    (at) => notice.peekAutoRemovalNotice(vault, at, false),
  ],
];

const GROUPS = { runs: RUNS, reads: READS, gates: GATES, records: RECORDS };
for (const [group, rows] of Object.entries(GROUPS)) {
  describe(`a part of the machine or the process the caller left out: ${group}`, () => {
    test.each(
      rows.flatMap(([name, members, call]) => members.map((m) => [name, m, call] as const)),
    )("%s refuses a place without %s and touches nothing", (_name, member, call) => {
      const partial = { ...migrationSite(join(root, "config.yaml")), [member]: undefined };
      expect(() => call(partial as never)).toThrow(MissingOperationError);
      expect(() => call(partial as never)).toThrow(new RegExp(`\\b${member}\\b`));
      expect(existsSync(vault)).toBe(false);
      expect(readdirSync(root)).toEqual([]);
    });
  });
}
