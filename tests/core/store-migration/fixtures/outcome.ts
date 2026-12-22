/** Test adapter for the store migration outcome entry, with the host record supplied. */
import * as real from "../../../../src/core/store-migration/outcome.ts";
import type {
  MigrateStoreOutcome,
  TransitionSettings,
} from "../../../../src/core/store-migration/outcome.ts";
import type { MigrationOptions } from "../../../../src/core/store-migration/migrate.ts";
import { storeMigrationHost } from "../../../../src/cli/store-migration-host.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";

export const { MigrationSwitchedError, removeLegacy } = real;

export function rollback(
  vault: string,
  options: Partial<Parameters<typeof real.rollback>[1]> = {},
): ReturnType<typeof real.rollback> {
  return real.rollback(vault, { protectToOwner: restrictToOwner, ...options });
}
export type { MigrateStoreOutcome, TransitionSettings };
export function migrateStore(
  vault: string,
  options: Partial<Omit<MigrationOptions, "host">> & { host?: MigrationOptions["host"] } = {},
): MigrateStoreOutcome {
  return real.migrateStore(vault, {
    ...options,
    configPath: options.configPath ?? defaultConfigPath(),
    host: options.host ?? storeMigrationHost(),
  } as MigrationOptions);
}
