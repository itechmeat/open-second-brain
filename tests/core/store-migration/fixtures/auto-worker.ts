/** Test adapter for the automatic migration worker, with the host record supplied. */
import * as real from "../../../../src/core/store-migration/auto-worker.ts";
import type {
  AutoMigrationHooks,
  AutoMigrationOutcome,
  RunAutoStoreMigrationOptions,
  AutoMigrationRun,
} from "../../../../src/core/store-migration/auto-worker.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
import { MIGRATION_HOST } from "../../../helpers/store-migration-operations.ts";

export const { AUTO_MIGRATION_OUTCOME, AUTO_MIGRATION_STEP, AUTO_MIGRATION_SURFACE } = real;
export type { AutoMigrationHooks, AutoMigrationOutcome, RunAutoStoreMigrationOptions };
export function runAutoStoreMigration(
  vault: string,
  options: Partial<Omit<RunAutoStoreMigrationOptions, "host">> & {
    host?: RunAutoStoreMigrationOptions["host"];
  } = {},
): AutoMigrationRun {
  return real.runAutoStoreMigration(vault, {
    ...options,
    configPath: options.configPath ?? defaultConfigPath(),
    host: options.host ?? MIGRATION_HOST,
  } as RunAutoStoreMigrationOptions);
}
