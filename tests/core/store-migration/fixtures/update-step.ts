/** Test adapter for the update's store migration step, with the host record supplied. */
import * as real from "../../../../src/core/store-migration/update-step.ts";
import type {
  UpdateStoreMigration,
  UpdateStoreMigrationOptions,
  UpdateStoreMigrationOutcome,
} from "../../../../src/core/store-migration/update-step.ts";
import { MIGRATION_HOST } from "../../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../../helpers/store-migration-site.ts";

export const { UPDATE_STORE_MIGRATION, dryRunOf, describeUpdateStoreMigration } = real;
export type { UpdateStoreMigration, UpdateStoreMigrationOutcome };
export function updateStoreMigration(
  vault: string,
  {
    configPath,
    ...options
  }: Omit<UpdateStoreMigrationOptions, "host" | "at"> &
    Partial<UpdateStoreMigrationOptions> & { configPath?: string },
): UpdateStoreMigration {
  return real.updateStoreMigration(vault, {
    at: migrationSite(configPath),
    ...options,
    host: options.host ?? MIGRATION_HOST,
  });
}
