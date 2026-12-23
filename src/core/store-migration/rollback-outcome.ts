/**
 * The entry point of `o2b brain migrate-store --rollback`: it checks what
 * the caller handed in, opens the store and takes this machine back to the
 * legacy layout (`rollback.ts`, task 2.6).
 */

import {
  requireMigrationSite,
  requireRollbackOperations,
  rollbackOperationsOf,
  type RollbackOperations,
} from "./migration-host.ts";
import { openMigrationStore } from "./open-store.ts";
import type { MigrationSite } from "./place.ts";
import { rollbackMigration, type RollbackHooks, type RollbackResult } from "./rollback.ts";

/** `--rollback`: take this machine back to the legacy layout. */
export function rollback(
  vault: string,
  options: RollbackOperations & {
    readonly at: MigrationSite;
    readonly agent?: string;
    readonly hooks?: RollbackHooks;
    /** Entries a per-item map holds in memory before it moves to disk (`MigrationOptions.spillAt`). */
    readonly spillAt?: number;
  },
): RollbackResult {
  // Refused before the store is opened: opening it may already write.
  requireRollbackOperations(options);
  requireMigrationSite(options.at, "the rollback");
  const store = openMigrationStore(vault, options.at);
  const agent = options.agent ?? options.at.agent();
  return rollbackMigration(vault, store, {
    at: options.at,
    agent,
    ...rollbackOperationsOf(options),
    ...(options.hooks ? { hooks: options.hooks } : {}),
    ...(options.spillAt !== undefined ? { spillAt: options.spillAt } : {}),
  });
}
