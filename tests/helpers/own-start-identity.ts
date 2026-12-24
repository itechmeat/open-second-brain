/**
 * For a test that watches a folder the environment of the process names as
 * the user's application data.
 *
 * On Windows a process reads its own start from PowerShell
 * (`src/core/runtime/process-identity.ts`), once, at the first operation
 * that needs it: a migration gate, a lock. PowerShell keeps caches of its
 * own in `Microsoft\Windows\PowerShell` below the application data of the
 * user, which it finds from `LOCALAPPDATA` or `USERPROFILE`, and writes them
 * when it likes. A test that names a watched folder there before that first
 * operation can therefore find files in it which the product never wrote.
 *
 * {@link readOwnStartIdentity} asks before the folder is named; the answer
 * is kept for the life of the test file, so the operation under test asks
 * no more. It does nothing for the identity of another process, which is
 * read anew each time.
 */
import { processStartIdentity } from "../../src/core/runtime/index.ts";

/** Read this process's start now, so that no later operation asks PowerShell for it. */
export function readOwnStartIdentity(): void {
  processStartIdentity(process.pid);
}
