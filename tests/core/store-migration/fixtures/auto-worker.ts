/** Test adapter for the automatic migration worker, with the host record supplied. */
import * as real from "../../../../src/core/store-migration/auto-worker.ts";
import type {
  AutoMigrationHooks,
  AutoMigrationOutcome,
  RunAutoStoreMigrationOptions,
  AutoMigrationRun,
} from "../../../../src/core/store-migration/auto-worker.ts";
import { MIGRATION_HOST } from "../../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../../helpers/store-migration-site.ts";

export const { AUTO_MIGRATION_OUTCOME, AUTO_MIGRATION_STEP, AUTO_MIGRATION_SURFACE } = real;
export type { AutoMigrationHooks, AutoMigrationOutcome, RunAutoStoreMigrationOptions };
export function runAutoStoreMigration(
  vault: string,
  { configPath, ...options }: Partial<RunAutoStoreMigrationOptions> & { configPath?: string } = {},
): AutoMigrationRun {
  return real.runAutoStoreMigration(vault, {
    at: migrationSite(configPath),
    ...options,
    host: options.host ?? MIGRATION_HOST,
  });
}
