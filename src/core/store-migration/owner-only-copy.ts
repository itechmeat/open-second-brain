/**
 * Owner-only copies for the migration's device-local folders (design D11
 * step 3, D14 item 6): the backup and the moved device-local state hold
 * secrets, signing keys and a snapshot of `Brain/`, so a copy there is
 * readable by its owner alone whatever mode its source had (an older
 * install, a restored backup, a filesystem that kept no modes).
 *
 * On POSIX every folder from the copy root down to the file is `0700` and
 * the file `0600`, set explicitly rather than inherited from the source or
 * the umask. Windows ignores those modes; there the copy root gets the
 * owner-only ACL of the secrets module (`restrictToOwner`), whose
 * inheritable grant every folder and file created below it then carries.
 *
 * The bodies live in the secrets subject (`core/brain/secrets/owner-copy.ts`),
 * which this module imports downward; this file keeps the migration
 * callers' existing import path and supplies the host protection.
 */

import { restrictToOwner } from "../runtime/owner-acl.ts";
import { ensureOwnerOnlyRoot as ensureWithProtection } from "../brain/secrets/owner-copy.ts";

export { copyOwnerOnly } from "../brain/secrets/owner-copy.ts";

/**
 * Create `root` (and its parents) owner-only: `0700` on POSIX, the
 * owner-only ACL on Windows. Call it before the first copy into `root`, so
 * on Windows everything created below inherits the restriction.
 */
export function ensureOwnerOnlyRoot(root: string): void {
  ensureWithProtection(root, restrictToOwner);
}
