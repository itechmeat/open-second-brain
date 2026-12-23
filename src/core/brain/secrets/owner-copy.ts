/**
 * Owner-only copies for device-local folders that hold secrets, signing
 * keys and a snapshot of `Brain/` (design D11 step 3, D14 item 6): a
 * copy there is readable by its owner alone whatever mode its source
 * had (an older install, a restored backup, a filesystem that kept no
 * modes).
 *
 * On POSIX every folder from the copy root down to the file is `0700` and
 * the file `0600`, set explicitly rather than inherited from the source or
 * the umask. Windows ignores those modes; there the copy root gets the
 * owner-only ACL ({@link OwnerProtection}), whose inheritable grant every
 * folder and file created below it then carries.
 */

import { chmodSync, mkdirSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

import { atomicCopyFileSync, type AtomicWriteOptions } from "../../fs-atomic.ts";
import { requireOwnerProtection } from "../../paths/index.ts";
import type { OwnerProtection } from "../../paths/index.ts";

const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

/**
 * Create `root` (and its parents) owner-only: `0700` on POSIX, the
 * owner-only ACL on Windows. Call it before the first copy into `root`, so
 * on Windows everything created below inherits the restriction. A folder
 * that cannot be restricted throws, so no secret is copied into it.
 */
export function ensureOwnerOnlyRoot(root: string, protectToOwner: OwnerProtection): void {
  requireOwnerProtection(protectToOwner);
  const made = mkdirSync(root, { recursive: true, mode: DIR_MODE });
  // A folder made anew at a path this process restricted before is not restricted yet.
  if (!protectToOwner(root, "directory", process.platform, made !== undefined)) {
    throw new Error(
      `${root} could not be restricted to the current user, so nothing was copied into it. ` +
        "Resolve the icacls warning above, or put the folder on a drive that keeps file " +
        "permissions (NTFS), and run the command again",
    );
  }
  if (process.platform !== "win32") chmodSync(root, DIR_MODE);
}

/** Every folder from `root` (included) down to `dir` (included). */
function foldersFrom(root: string, dir: string): string[] {
  const rel = relative(resolve(root), resolve(dir));
  if (rel === "" || rel.startsWith("..")) return [resolve(root)];
  const out = [resolve(root)];
  for (const segment of rel.split(sep)) out.push(`${out.at(-1)!}${sep}${segment}`);
  return out;
}

/**
 * Copy `source` to `target` (inside `root`), owner-only on every platform
 * and through a temporary name: a copy stopped part way leaves no cut file.
 * On Windows the restriction comes from `root`'s inheritable ACL, so `root`
 * must have been prepared with {@link ensureOwnerOnlyRoot}; `protectToOwner`
 * is required here so that no caller reaches a copy without one. With
 * `expectBefore: null` a file that stands at `target`, one made meanwhile
 * included, is never replaced (`FileDriftError`).
 */
export function copyOwnerOnly(
  source: string,
  target: string,
  root: string,
  protectToOwner: OwnerProtection,
  opts: Pick<AtomicWriteOptions, "expectBefore"> = {},
): void {
  requireOwnerProtection(protectToOwner);
  mkdirSync(dirname(target), { recursive: true, mode: DIR_MODE });
  if (process.platform !== "win32") {
    for (const folder of foldersFrom(root, dirname(target))) chmodSync(folder, DIR_MODE);
  }
  atomicCopyFileSync(source, target, { ...opts, mode: FILE_MODE });
}
