/** Test adapter for the store migration outcome entry, with the host record supplied. */
import * as auto from "../../../../src/core/store-migration/auto-removal.ts";
import * as real from "../../../../src/core/store-migration/outcome.ts";
import * as removal from "../../../../src/core/store-migration/removal-outcome.ts";
import * as undo from "../../../../src/core/store-migration/rollback-outcome.ts";
import * as tree from "../../../../src/core/store-migration/removal.ts";
import type {
  MigrateStoreOutcome,
  TransitionSettings,
} from "../../../../src/core/store-migration/outcome.ts";
import type { RemovalOperations } from "../../../../src/core/store-migration/migration-host.ts";
import type { MigrationOptions } from "../../../../src/core/store-migration/migrate.ts";
import { MIGRATION_HOST, UNDO_OPERATIONS } from "../../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../../helpers/store-migration-site.ts";

export const { MigrationSwitchedError } = real;
export const { LEGACY_ARCHIVE_DIR } = tree;

export function removeLegacy(
  vault: string,
  {
    configPath,
    ...options
  }: Partial<Parameters<typeof removal.removeLegacy>[1]> & { configPath?: string } = {},
): ReturnType<typeof removal.removeLegacy> {
  return removal.removeLegacy(vault, {
    at: migrationSite(configPath),
    ...UNDO_OPERATIONS,
    ...options,
  });
}

type RemovalOptions = Parameters<typeof tree.removeLegacyTree>[2];
export function removeLegacyTree(
  vault: string,
  store: Parameters<typeof tree.removeLegacyTree>[1],
  {
    configPath,
    ...options
  }: Omit<RemovalOptions, keyof RemovalOperations | "at"> &
    Partial<RemovalOptions> & { configPath?: string },
): ReturnType<typeof tree.removeLegacyTree> {
  return tree.removeLegacyTree(vault, store, {
    at: migrationSite(configPath),
    ...UNDO_OPERATIONS,
    ...options,
  });
}

export function runAutoLegacyRemoval(
  vault: string,
  {
    configPath,
    ...options
  }: Partial<Parameters<typeof auto.runAutoLegacyRemoval>[1]> & { configPath?: string } = {},
): ReturnType<typeof auto.runAutoLegacyRemoval> {
  return auto.runAutoLegacyRemoval(vault, {
    at: migrationSite(configPath),
    ...UNDO_OPERATIONS,
    ...options,
  });
}

export function rollback(
  vault: string,
  {
    configPath,
    ...options
  }: Partial<Parameters<typeof undo.rollback>[1]> & { configPath?: string } = {},
): ReturnType<typeof undo.rollback> {
  return undo.rollback(vault, { at: migrationSite(configPath), ...UNDO_OPERATIONS, ...options });
}
export type { MigrateStoreOutcome, TransitionSettings };
export function migrateStore(
  vault: string,
  { configPath, ...options }: Partial<MigrationOptions> & { configPath?: string } = {},
): MigrateStoreOutcome {
  return real.migrateStore(vault, {
    at: migrationSite(configPath),
    ...options,
    host: options.host ?? MIGRATION_HOST,
  });
}
