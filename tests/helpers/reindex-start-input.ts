/**
 * The reindex-start input entry code supplies to a search, for tests that
 * call the search directly: the very input the command line builds, so a
 * test that reaches the background build starts it as a command would.
 */

import { reindexStartInput } from "../../src/cli/helpers.ts";
import type { ReindexStartInput } from "../../src/core/search/types.ts";

/** The reindex-start input, as the command line builds it. */
export function hostReindexStartInput(): ReindexStartInput {
  return reindexStartInput();
}
