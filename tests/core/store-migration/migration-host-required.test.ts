import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * A portable migration operation called without its host record refuses
 * explicitly before any write.
 */
import { describe, expect, test } from "bun:test";

import { runMigration } from "../../../src/core/store-migration/migrate.ts";
import { runAutoStoreMigration } from "../../../src/core/store-migration/auto-worker.ts";
import { migrateStore } from "../../../src/core/store-migration/outcome.ts";
import { startAutoLegacyRemoval } from "../../../src/core/store-migration/auto-removal.ts";
import { StoreMigrationHostMissingError } from "../../../src/core/store-migration/migration-host.ts";
import { DetachedLauncherMissingError } from "../../../src/core/store-migration/detached-launcher.ts";
import { storeMigrationHost } from "../../../src/cli/store-migration-host.ts";
import { VIEW_WRITER_ROLE } from "../../helpers/view-writer.ts";

describe("the store migration host record", () => {
  test("runMigration refuses before opening a store when the host record is missing", () => {
    expect(() =>
      runMigration("/nonexistent/vault", { settleMs: 0, configPath: defaultConfigPath() }),
    ).toThrow(StoreMigrationHostMissingError);
  });

  test("runMigration refuses before any write when the host record has no owner protection", () => {
    expect(() =>
      runMigration("/nonexistent/vault", {
        settleMs: 0,
        configPath: defaultConfigPath(),
        host: { ...storeMigrationHost(VIEW_WRITER_ROLE), protectToOwner: undefined as never },
      }),
    ).toThrow(/owner protection is required/);
  });

  test("migrateStore refuses before opening a store when the host record is missing", () => {
    expect(() => migrateStore("/nonexistent/vault", { configPath: defaultConfigPath() })).toThrow(
      StoreMigrationHostMissingError,
    );
  });

  test("migrateStore refuses before opening a store when the host record has no owner protection", () => {
    expect(() =>
      migrateStore("/nonexistent/vault", {
        configPath: defaultConfigPath(),
        host: { ...storeMigrationHost(VIEW_WRITER_ROLE), protectToOwner: undefined as never },
      }),
    ).toThrow(/owner protection is required/);
  });

  test("runAutoStoreMigration refuses when the host record is missing", () => {
    expect(() =>
      runAutoStoreMigration("/nonexistent/vault", { configPath: defaultConfigPath() }),
    ).toThrow(StoreMigrationHostMissingError);
  });

  test("runAutoStoreMigration refuses before any write when the host record has no owner protection", () => {
    expect(() =>
      runAutoStoreMigration("/nonexistent/vault", {
        configPath: defaultConfigPath(),
        host: { ...storeMigrationHost(VIEW_WRITER_ROLE), protectToOwner: undefined as never },
      }),
    ).toThrow(/owner protection is required/);
  });

  test("startAutoLegacyRemoval refuses when the detached launcher is missing", () => {
    expect(() => startAutoLegacyRemoval("/nonexistent/vault", undefined, new Date())).toThrow(
      DetachedLauncherMissingError,
    );
  });
});
