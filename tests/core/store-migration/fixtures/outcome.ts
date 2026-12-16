/** Test adapter for the store migration outcome entry, with the host record supplied. */
import * as real from "../../../../src/core/store-migration/outcome.ts";
import type {
  MigrateStoreOutcome,
  TransitionSettings,
} from "../../../../src/core/store-migration/outcome.ts";
import type { MigrationOptions } from "../../../../src/core/store-migration/migrate.ts";
import { storeMigrationHost } from "../../../../src/cli/store-migration-host.ts";

export const { MigrationSwitchedError, removeLegacy, rollback } = real;
export type { MigrateStoreOutcome, TransitionSettings };
export function migrateStore(
  vault: string,
  options: Omit<MigrationOptions, "host"> & { host?: MigrationOptions["host"] } = {},
): MigrateStoreOutcome {
  return real.migrateStore(vault, { ...options, host: options.host ?? storeMigrationHost() });
}
