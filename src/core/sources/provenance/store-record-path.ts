/**
 * The path every brain store record carries in the search index. A
 * constant and a pure predicate; no I/O.
 */

/**
 * First segment of the `documents.path` of every brain record:
 * `.brain-store/<partition>/<record id>`. A dot directory, so no vault
 * note can ever carry the same path: the vault walker skips dot
 * directories.
 */
export const STORE_RECORD_PATH_PREFIX = ".brain-store";

/** Whether an indexed document path names a brain store record. */
export function isStoreRecordPath(path: string): boolean {
  return path.startsWith(`${STORE_RECORD_PATH_PREFIX}/`);
}
