/**
 * Writes a fixture tree for the module boundaries tests.
 *
 * Fixture sources are strings in the test files, never checked-in `.ts`
 * files: they hold broken imports and forbidden forms on purpose, which
 * the type check and the lint would refuse. A test obtains `root` from
 * `tempDirs()` of `tests/helpers/temp-dir.ts`, so the tree is removed
 * when the file's tests are done.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Prefix of every temporary directory a boundaries test mints. */
export const BOUNDARIES_TEMP_PREFIX = "o2b-boundaries-";

/** Write each entry of `files` (a path relative to `root`, with forward slashes) below `root`. */
export function writeBoundariesTree(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text, "utf8");
  }
}
