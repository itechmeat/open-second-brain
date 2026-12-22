/**
 * Names of the store's device-local state folders shared by the view and
 * the pulse board (design D14 item 1), and by the dream owner role and the
 * store migration, which refuses a move while a live pass runs.
 */

/**
 * Device-local hook audit directory under a store's device state: where
 * fail-open paths record a failure once the store is the machine's home.
 * Never synced, never inside the vault.
 */
export const DEVICE_HOOK_AUDIT_DIR = "hook-audit";

/** Device-local subdirectory of the role's state (never synced). */
export const DREAM_OWNER_STATE_DIR = "dream-owner";

/** Device-local lock target held for a whole live pass and for a release. */
export const DREAM_PASS_LOCK = "pass";
