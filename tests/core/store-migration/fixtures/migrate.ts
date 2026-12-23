/**
 * Test adapter for the portable migration operations: every call supplies
 * the host record the production routes build.
 */
import * as real from "../../../../src/core/store-migration/migrate.ts";
import type {
  MigrationHooks,
  MigrationOptions,
  MigrationResult,
  MigrationStep,
} from "../../../../src/core/store-migration/migrate.ts";
import { MIGRATION_HOST } from "../../../helpers/store-migration-operations.ts";
import { migrationSite } from "../../../helpers/store-migration-site.ts";

export const {
  MIGRATION_STEP,
  MigrationRefusedError,
  MigrationSwitchedError,
  openMigrationStore,
  checkDisk,
  recordOwnSwitchCut,
  MIGRATION_MAX_PASSES,
} = real;
export type { MigrationHooks, MigrationOptions, MigrationResult, MigrationStep };
export function runMigration(
  vault: string,
  { configPath, ...options }: Partial<MigrationOptions> & { configPath?: string } = {},
): MigrationResult {
  return real.runMigration(vault, {
    at: migrationSite(configPath),
    ...options,
    host: options.host ?? MIGRATION_HOST,
  });
}
export function finishInterruptedSwitch(
  vault: string,
  store: Parameters<typeof real.finishInterruptedSwitch>[2],
  agent: string,
  host = MIGRATION_HOST,
): boolean {
  return real.finishInterruptedSwitch(vault, migrationSite(), store, agent, host);
}
