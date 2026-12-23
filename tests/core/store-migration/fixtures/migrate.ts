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
import { storeMigrationHost } from "../../../../src/cli/store-migration-host.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
import { VIEW_WRITER_ROLE } from "../../../helpers/view-writer.ts";

export const {
  MIGRATION_STEP,
  MigrationRefusedError,
  MigrationSwitchedError,
  openMigrationStore,
  safeAgent,
  checkDisk,
  recordOwnSwitchCut,
  MIGRATION_MAX_PASSES,
} = real;
export type { MigrationHooks, MigrationOptions, MigrationResult, MigrationStep };
export function runMigration(
  vault: string,
  options: Partial<Omit<MigrationOptions, "host">> & { host?: MigrationOptions["host"] } = {},
): MigrationResult {
  return real.runMigration(vault, {
    ...options,
    configPath: options.configPath ?? defaultConfigPath(),
    host: options.host ?? storeMigrationHost(VIEW_WRITER_ROLE),
  } as MigrationOptions);
}
export function finishInterruptedSwitch(
  vault: string,
  store: Parameters<typeof real.finishInterruptedSwitch>[1],
  agent: string,
  host = storeMigrationHost(VIEW_WRITER_ROLE),
): boolean {
  return real.finishInterruptedSwitch(vault, store, agent, host);
}
