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
 * owner-only ACL ({@link OwnerProtection}), whose inheritable grant every
 * folder and file created below it then carries.
 *
 * The bodies live in the secrets subject (`core/brain/secrets/owner-copy.ts`).
 * This module keeps the migration callers' import path and passes the
 * owner protection they receive from the host record.
 */

export { copyOwnerOnly, ensureOwnerOnlyRoot } from "../brain/secrets/owner-copy.ts";
