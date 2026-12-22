/**
 * The operations the store migration takes from its caller, as the command
 * line composes them, built once for the tests that call it directly.
 */

import { ownerCopies } from "../../src/cli/owner-copies.ts";
import {
  removalOperations,
  rollbackOperations,
  storeMigrationHost,
} from "../../src/cli/store-migration-host.ts";

/** The host record of a migration. */
export const MIGRATION_HOST = await storeMigrationHost();

/** The owner-only copies of a state move. */
export const OWNER_COPIES = await ownerCopies();

/** What a rollback and a removal take together. */
export const UNDO_OPERATIONS = { ...(await rollbackOperations()), ...(await removalOperations()) };
