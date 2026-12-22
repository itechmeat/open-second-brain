/** Test adapter for the store migration outcome entry, with the host record supplied. */
import * as auto from "../../../../src/core/store-migration/auto-removal.ts";
import * as real from "../../../../src/core/store-migration/outcome.ts";
import * as tree from "../../../../src/core/store-migration/removal.ts";
import type {
  MigrateStoreOutcome,
  TransitionSettings,
} from "../../../../src/core/store-migration/outcome.ts";
import type { RemovalOperations } from "../../../../src/core/store-migration/migration-host.ts";
import type { MigrationOptions } from "../../../../src/core/store-migration/migrate.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
import { MIGRATION_HOST, UNDO_OPERATIONS } from "../../../helpers/store-migration-operations.ts";

export const { MigrationSwitchedError } = real;

export function removeLegacy(
  vault: string,
  options: Partial<Parameters<typeof real.removeLegacy>[1]> = {},
): ReturnType<typeof real.removeLegacy> {
  return real.removeLegacy(vault, { ...UNDO_OPERATIONS, ...options });
}

type RemovalOptions = Parameters<typeof tree.removeLegacyTree>[2];
export function removeLegacyTree(
  vault: string,
  store: Parameters<typeof tree.removeLegacyTree>[1],
  options: Omit<RemovalOptions, keyof RemovalOperations> & Partial<RemovalOptions>,
): ReturnType<typeof tree.removeLegacyTree> {
  return tree.removeLegacyTree(vault, store, { ...UNDO_OPERATIONS, ...options });
}

export function runAutoLegacyRemoval(
  vault: string,
  options: Partial<Parameters<typeof auto.runAutoLegacyRemoval>[1]> = {},
): ReturnType<typeof auto.runAutoLegacyRemoval> {
  return auto.runAutoLegacyRemoval(vault, { ...UNDO_OPERATIONS, ...options });
}

export function rollback(
  vault: string,
  options: Partial<Parameters<typeof real.rollback>[1]> = {},
): ReturnType<typeof real.rollback> {
  return real.rollback(vault, { ...UNDO_OPERATIONS, ...options });
}
export type { MigrateStoreOutcome, TransitionSettings };
export function migrateStore(
  vault: string,
  options: Partial<Omit<MigrationOptions, "host">> & { host?: MigrationOptions["host"] } = {},
): MigrateStoreOutcome {
  return real.migrateStore(vault, {
    ...options,
    configPath: options.configPath ?? defaultConfigPath(),
    host: options.host ?? MIGRATION_HOST,
  } as MigrationOptions);
}
