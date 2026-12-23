import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * A portable migration operation called without its host record refuses
 * explicitly before any write.
 */
import { describe, expect, test } from "bun:test";

import { runMigration } from "../../../src/core/store-migration/migrate.ts";
import { runAutoStoreMigration } from "../../../src/core/store-migration/auto-worker.ts";
import { migrateStore } from "../../../src/core/store-migration/outcome.ts";
import { startAutoLegacyRemoval } from "../../../src/core/store-migration/auto-removal-notice.ts";
import {
  MissingOperationError,
  requireOwnerProtection,
  requirePlatformDirsEnv,
} from "../../../src/core/paths/index.ts";
import {
  requireMigrationHost,
  StoreMigrationHostMissingError,
} from "../../../src/core/store-migration/migration-host.ts";
import {
  DetachedLauncherMissingError,
  requireDetachedLauncher,
} from "../../../src/core/store-migration/detached-launcher.ts";
import { MIGRATION_HOST } from "../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

describe("the store migration host record", () => {
  test("runMigration refuses before opening a store when the host record is missing", () => {
    expect(() =>
      runMigration("/nonexistent/vault", { settleMs: 0, at: migrationSite(defaultConfigPath()) }),
    ).toThrow(StoreMigrationHostMissingError);
  });

  test("runMigration refuses before any write when the host record has no owner protection", () => {
    expect(() =>
      runMigration("/nonexistent/vault", {
        settleMs: 0,
        at: migrationSite(defaultConfigPath()),
        host: { ...MIGRATION_HOST, protectToOwner: undefined as never },
      }),
    ).toThrow(/owner protection is required/);
  });

  test("migrateStore refuses before opening a store when the host record is missing", () => {
    expect(() =>
      migrateStore("/nonexistent/vault", { at: migrationSite(defaultConfigPath()) }),
    ).toThrow(StoreMigrationHostMissingError);
  });

  test("migrateStore refuses before opening a store when the host record has no owner protection", () => {
    expect(() =>
      migrateStore("/nonexistent/vault", {
        at: migrationSite(defaultConfigPath()),
        host: { ...MIGRATION_HOST, protectToOwner: undefined as never },
      }),
    ).toThrow(/owner protection is required/);
  });

  test("runAutoStoreMigration refuses when the host record is missing", () => {
    expect(() =>
      runAutoStoreMigration("/nonexistent/vault", { at: migrationSite(defaultConfigPath()) }),
    ).toThrow(StoreMigrationHostMissingError);
  });

  test("runAutoStoreMigration refuses before any write when the host record has no owner protection", () => {
    expect(() =>
      runAutoStoreMigration("/nonexistent/vault", {
        at: migrationSite(defaultConfigPath()),
        host: { ...MIGRATION_HOST, protectToOwner: undefined as never },
      }),
    ).toThrow(/owner protection is required/);
  });

  test("startAutoLegacyRemoval refuses when the detached launcher is missing", () => {
    expect(() =>
      startAutoLegacyRemoval("/nonexistent/vault", migrationSite(), {} as never),
    ).toThrow(DetachedLauncherMissingError);
  });
});

/** A catch that rethrows the refusal of a missing operation knows it by one class. */
test("the four refusals of a missing host operation are one kind of error", () => {
  const refusals: ReadonlyArray<[() => unknown, RegExp]> = [
    [() => requireMigrationHost(undefined), /requires its host operations/],
    [() => requireDetachedLauncher(undefined, "worker"), /worker requires its detached launch/],
    [() => requireOwnerProtection(undefined), /owner protection is required/],
    [() => requirePlatformDirsEnv(undefined, "worker"), /worker requires the platform directories/],
  ];
  for (const [refuse, message] of refusals) {
    expect(refuse).toThrow(MissingOperationError);
    expect(refuse).toThrow(message);
  }
});
