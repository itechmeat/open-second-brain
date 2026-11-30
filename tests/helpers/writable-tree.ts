/**
 * Give the owner write bit back to every file and folder of a test tree.
 *
 * The pulse board's page (`vault/o2b-memory/pulse.md`) is written
 * read-only, and a real session start or a real view pass leaves it that
 * way in a fixture vault. Windows refuses to remove a read-only file
 * (`EBUSY`), so a fixture that removes a folder in which the page can lie
 * calls this first; on POSIX the walk changes nothing that blocks a removal.
 * Symbolic links are skipped (the link's target is not the test's to
 * change), and an entry that cannot be read or changed is left alone: the
 * removal that follows reports what still blocks it.
 */
import { chmodSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** The owner write bit, as `chmodSync` takes it. */
const OWNER_WRITE = 0o200;

/** Make every file and folder under `root` (the root included) writable by its owner. */
export function makeTreeWritable(root: string): void {
  let entry;
  try {
    entry = lstatSync(root);
  } catch {
    return;
  }
  if (entry.isSymbolicLink()) return;
  try {
    if ((entry.mode & OWNER_WRITE) === 0) chmodSync(root, entry.mode | OWNER_WRITE);
  } catch {
    // left as it is
  }
  if (!entry.isDirectory()) return;
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  for (const name of names) makeTreeWritable(join(root, name));
}
