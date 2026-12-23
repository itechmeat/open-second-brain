/** Test adapter for the automatic migration worker, with the host record supplied. */
import * as real from "../../../../src/core/store-migration/auto-worker.ts";
import type {
  AutoMigrationHooks,
  AutoMigrationOutcome,
  RunAutoStoreMigrationOptions,
  AutoMigrationRun,
} from "../../../../src/core/store-migration/auto-worker.ts";
import { storeMigrationHost } from "../../../../src/cli/store-migration-host.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
import { VIEW_WRITER_ROLE } from "../../../helpers/view-writer.ts";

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
    host: options.host ?? storeMigrationHost(VIEW_WRITER_ROLE),
  } as RunAutoStoreMigrationOptions);
}
