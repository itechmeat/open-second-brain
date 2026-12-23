/** Test adapter for `ensureVaultCurrent`: the host record is supplied for the migration step. */
import * as real from "../../src/core/maintenance/ensure-current.ts";
import { storeMigrationHost } from "../../src/cli/store-migration-host.ts";
import { openStoreMigration } from "../../src/core/store-migration/index.ts";
import type { EnsureCurrentOptions } from "../../src/core/maintenance/ensure-current.ts";

export const {
  AUTO_MIGRATION_SPAWN,
  AUTO_MIGRATION_START,
  SELF_HEAL_UPGRADE_SPAWN,
  migrationOwnsUpgrade,
  rebuildsIntoLegacyFolder,
  startDecisionOf,
  startOnClaim,
} = real;
export type {
  EnsureCurrentOptions,
  EnsureCurrentResult,
} from "../../src/core/maintenance/ensure-current.ts";

const migrationStart = await openStoreMigration().start();

/** The decision of a start with the gate reader of the store migration door. */
export const planAutoMigrationStart = (
  vault: string,
  configPath: string | undefined,
  now: Date,
  switched: boolean,
): ReturnType<typeof real.planAutoMigrationStart> =>
  real.planAutoMigrationStart(vault, configPath, now, switched, migrationStart);

export function ensureVaultCurrent(
  vault: string,
  options: Omit<EnsureCurrentOptions, "storeMigrationHost"> & {
    storeMigrationHost?: EnsureCurrentOptions["storeMigrationHost"];
  },
): ReturnType<typeof real.ensureVaultCurrent> {
  return real.ensureVaultCurrent(vault, {
    ...options,
    storeMigrationHost: options.storeMigrationHost ?? storeMigrationHost,
  });
}
