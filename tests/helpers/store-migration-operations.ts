/**
 * The operations the store migration takes from its caller, as the command
 * line composes them, built once for the tests that call it directly.
 */

import { openSearch } from "../../src/core/search/index.ts";
import { ownerCopies, dreamTransitionImport } from "../../src/cli/helpers.ts";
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

/** What the dry run of the migration and the plan of a state move read of search. */
export const SEARCH_READS = await openSearch().groups("migrationReads", "writerLock");

/** The import of late legacy writes a view pass runs before it renders. */
export const TRANSITION_IMPORT = await dreamTransitionImport();
