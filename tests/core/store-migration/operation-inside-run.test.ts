/**
 * An operation of the caller that refuses for a missing one of its own
 * leaves a run by name: no catch of the migration turns it into an outcome,
 * a retry or a note. Any other failure is answered as before.
 */

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";

import { defaultConfigPath } from "../../../src/core/config.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import {
  AUTO_MIGRATION_OUTCOME,
  runAutoStoreMigration,
} from "../../../src/core/store-migration/auto-worker.ts";
import { isDeviceSwitched } from "../../../src/core/store-migration/migration-records.ts";
import type { StoreMigrationHost } from "../../../src/core/store-migration/migration-host.ts";
import { MIGRATION_HOST } from "../../helpers/store-migration-operations.ts";
import {
  dropUnparseable,
  makeMigrationBench,
  type MigrationBench,
} from "./fixtures/migration-env.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

setDefaultTimeout(60_000);

const AUTO_ENV = "OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION";
let savedAuto: string | undefined;
let bench: MigrationBench | null = null;
beforeEach(() => {
  savedAuto = process.env[AUTO_ENV];
  process.env[AUTO_ENV] = "true";
});
afterEach(() => {
  bench?.cleanup();
  bench = null;
  if (savedAuto === undefined) delete process.env[AUTO_ENV];
  else process.env[AUTO_ENV] = savedAuto;
});

function runWith(member: keyof StoreMigrationHost, error: Error, withStore: boolean) {
  bench = makeMigrationBench("o2b-inside-run-", { withStore });
  dropUnparseable(bench.vault);
  // A named agent: the first machine claims the dream owner for it.
  mkdirSync(dirname(defaultConfigPath()), { recursive: true });
  appendFileSync(defaultConfigPath(), "\nagent_name: tester\n");
  const fail = (): never => {
    throw error;
  };
  return runAutoStoreMigration(bench.vault, {
    host: { ...MIGRATION_HOST, [member]: fail },
    at: migrationSite(defaultConfigPath()),
    settleMs: 0,
  });
}

const CASES = [
  { member: "createStore", withStore: false, other: AUTO_MIGRATION_OUTCOME.refused },
  { member: "runUpgrade", withStore: true, other: AUTO_MIGRATION_OUTCOME.failed },
  { member: "copyOwnerOnly", withStore: true, other: AUTO_MIGRATION_OUTCOME.failed },
  { member: "ensureOwnerOnlyRoot", withStore: true, other: AUTO_MIGRATION_OUTCOME.failed },
  { member: "claimDreamOwner", withStore: true, other: AUTO_MIGRATION_OUTCOME.applied },
] as const;

describe("an operation that misses one of its own, inside an automatic run", () => {
  for (const { member, withStore, other } of CASES) {
    test(`${member}: the refusal leaves the run`, () => {
      const missing = new MissingOperationError("the caller misses the operation example");
      expect(() => runWith(member, missing, withStore)).toThrow(missing);
    });

    test(`${member}: the refusal leaves this machine unswitched, and the next whole run finishes`, () => {
      const missing = new MissingOperationError("the caller misses the operation example");
      expect(() => runWith(member, missing, withStore)).toThrow(missing);
      if (withStore) expect(isDeviceSwitched(bench!.store(), "dev-a")).toBe(false);
      const next = runAutoStoreMigration(bench!.vault, {
        host: MIGRATION_HOST,
        at: migrationSite(defaultConfigPath()),
        settleMs: 0,
        now: new Date(Date.now() + 48 * 60 * 60_000),
      });
      expect(next.outcome).toBe(AUTO_MIGRATION_OUTCOME.applied);
    });

    test(`${member}: another failure is answered as before`, () => {
      expect(runWith(member, new Error("unreadable"), withStore).outcome).toBe(other);
    });
  }
});
