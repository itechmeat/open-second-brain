/** Test adapter for `ensureVaultCurrent`: the host record is supplied for the migration step. */
import * as real from "../../src/core/maintenance/ensure-current.ts";
import { storeMigrationHost } from "../../src/cli/store-migration-host.ts";
import type { EnsureCurrentOptions } from "../../src/core/maintenance/ensure-current.ts";
import { VIEW_WRITER_ROLE } from "./view-writer.ts";

export const {
  AUTO_MIGRATION_SPAWN,
  AUTO_MIGRATION_START,
  SELF_HEAL_UPGRADE_SPAWN,
  migrationOwnsUpgrade,
  planAutoMigrationStart,
  rebuildsIntoLegacyFolder,
  startDecisionOf,
  startOnClaim,
} = real;
export type {
  EnsureCurrentOptions,
  EnsureCurrentResult,
} from "../../src/core/maintenance/ensure-current.ts";

export function ensureVaultCurrent(
  vault: string,
  options: Omit<EnsureCurrentOptions, "storeMigrationHost"> & {
    storeMigrationHost?: EnsureCurrentOptions["storeMigrationHost"];
  },
): ReturnType<typeof real.ensureVaultCurrent> {
  return real.ensureVaultCurrent(vault, {
    ...options,
    storeMigrationHost: options.storeMigrationHost ?? storeMigrationHost(VIEW_WRITER_ROLE),
  });
}
