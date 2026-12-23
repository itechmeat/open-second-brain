/**
 * The removal of the compile cache folder of a run (`tests/setup.ts`).
 *
 * A detached process a test started writes its compile cache while it ends,
 * after everything a test can wait for, so the folder can gain a file while
 * it is removed (ENOTEMPTY). The retries of `rmSync` do not help: Bun takes
 * `maxRetries` and does not retry. Nor does its return: Bun 1.4 returns
 * without an error from a removal that left the folder, Bun 1.5 throws. So
 * the folder is looked at, a removal that left it is repeated for a short
 * time, and a cache that still cannot be removed is left to the temporary
 * folder of the operating system. Only a cache is: a folder that holds
 * anything else fails.
 */
import { existsSync, readdirSync, rmSync, type Dirent } from "node:fs";
import { join } from "node:path";

/** Well under the five seconds a hook may take. */
const BUDGET_MS = 2_000;
const RETRY_MS = 50;

/** One folder for each version of a runtime: `v24.22.3-x64-964aae3f-1000`. */
const RUNTIME_FOLDER = /^v\d+\.\d+\.\d+/;
/** A hash, or the temporary name Node or Bun gives an entry until it is whole. */
const CACHE_ENTRY = /^(?:[0-9a-f]{1,16}(?:\.\w{6})?|\.[0-9a-f]{1,16}-[0-9a-f]+\.[0-9a-f]{1,16})$/i;

type Remove = (folder: string, options: { recursive: true; force: true }) => void;

/** Whether the folder was removed; `false` leaves a cache that something still writes or holds. */
export async function removeCompileCache(
  root: string,
  budgetMs = BUDGET_MS,
  remove: Remove = rmSync,
): Promise<boolean> {
  const deadline = Date.now() + budgetMs;
  // Asked first: a removal that fails may have removed the rest already.
  const onlyCache = holdsOnlyCache(root);
  for (;;) {
    const failure = removalFailure(root, remove);
    if (failure === null) return true;
    if (!onlyCache || !holdsOnlyCache(root)) throw failure;
    if (Date.now() >= deadline) return false;
    // oxlint-disable-next-line no-await-in-loop -- the next attempt follows the wait
    await Bun.sleep(RETRY_MS);
  }
}

/** One attempt: `null` once the folder is gone, whatever `rmSync` reported. */
function removalFailure(root: string, remove: Remove): unknown {
  try {
    remove(root, { recursive: true, force: true });
  } catch (error) {
    return error;
  }
  return existsSync(root) ? new Error(`the removal left the folder ${root}`) : null;
}

function holdsOnlyCache(root: string): boolean {
  return entries(root).every(
    (folder) =>
      folder.isDirectory() &&
      RUNTIME_FOLDER.test(folder.name) &&
      entries(join(root, folder.name)).every(
        (entry) => entry.isFile() && CACHE_ENTRY.test(entry.name),
      ),
  );
}

function entries(folder: string): Dirent[] {
  try {
    return readdirSync(folder, { withFileTypes: true });
  } catch (error) {
    // Gone since the failed removal: nothing foreign is in it.
    const code = (error as NodeJS.ErrnoException).code ?? "";
    if (code === "ENOENT") return [];
    // Windows refuses to list a folder that is being removed.
    if (process.platform === "win32" && ["EPERM", "EACCES", "EBUSY"].includes(code)) return [];
    throw error;
  }
}
