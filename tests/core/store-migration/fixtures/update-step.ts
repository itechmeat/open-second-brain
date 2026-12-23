/** Test adapter for the update's store migration step, with the host record supplied. */
import * as real from "../../../../src/core/store-migration/update-step.ts";
import type {
  UpdateStoreMigration,
  UpdateStoreMigrationOptions,
  UpdateStoreMigrationOutcome,
} from "../../../../src/core/store-migration/update-step.ts";
import { storeMigrationHost } from "../../../../src/cli/store-migration-host.ts";
import { VIEW_WRITER_ROLE } from "../../../helpers/view-writer.ts";

export const { UPDATE_STORE_MIGRATION, dryRunOf, describeUpdateStoreMigration } = real;
export type { UpdateStoreMigration, UpdateStoreMigrationOutcome };
export function updateStoreMigration(
  vault: string,
  options: Omit<UpdateStoreMigrationOptions, "host"> & {
    host?: UpdateStoreMigrationOptions["host"];
  },
): UpdateStoreMigration {
  return real.updateStoreMigration(vault, {
    ...options,
    host: options.host ?? storeMigrationHost(VIEW_WRITER_ROLE),
  });
}
