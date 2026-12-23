/**
 * The entry point of `o2b brain migrate-store --remove-legacy`: it checks
 * what the caller handed in, opens the store and moves the legacy tree out
 * of the vault (`removal.ts`, task 2.5).
 */

import {
  removalOperationsOf,
  requireMigrationSite,
  requireRemovalOperations,
  type RemovalOperations,
} from "./migration-host.ts";
import { openMigrationStore } from "./open-store.ts";
import type { MigrationSite } from "./place.ts";
import { removeLegacyTree, type RemovalResult } from "./removal.ts";

/** `--remove-legacy [--force]`: move the legacy tree out of the vault when the cohort allows. */
export function removeLegacy(
  vault: string,
  options: RemovalOperations & {
    readonly at: MigrationSite;
    readonly agent?: string;
    readonly force?: boolean;
    /** This machine's wall clock (the silence rule's cap and the archive's date). */
    readonly now?: Date;
  },
): RemovalResult {
  // Refused before the store is opened: opening it may already write.
  requireRemovalOperations(options);
  requireMigrationSite(options.at, "the removal of the legacy tree");
  const store = openMigrationStore(vault, options.at);
  const agent = options.agent ?? options.at.agent();
  return removeLegacyTree(vault, store, {
    at: options.at,
    agent,
    ...removalOperationsOf(options),
    ...(options.force ? { force: true } : {}),
    ...(options.now !== undefined ? { now: options.now } : {}),
  });
}
