/**
 * The names of the sync conflict copies the migration keeps under its
 * backup folder (`<device state>/migration/backup/`, `backup.ts`
 * `archiveSyncCopies`), in one leaf so a reader of that layout imports
 * names, not the writers:
 *
 *  - `backup/sync-conflict-copies/<vault-relative path>`: the verified
 *    copy of every sync conflict copy the migration kept and did not
 *    import, with `backup/sync-conflict-copies.json` listing them.
 *
 * The migration folder itself and its `local/`, `backup/` and
 * `backup/files/` folders are named by the machine-state layout
 * (`state/layout.ts`), which both the ordinary state lookup and the
 * migration read.
 */

/** The kept sync conflict copies, under the migration's backup folder. */
export const MIGRATION_SYNC_COPIES_DIR = "sync-conflict-copies";

/** The list of the kept sync conflict copies, under the migration's backup folder. */
export const MIGRATION_SYNC_COPIES_LIST = "sync-conflict-copies.json";
