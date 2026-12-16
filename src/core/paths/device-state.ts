/**
 * Names of the store's device-local state folders shared by the view and
 * the pulse board (design D14 item 1).
 */

/**
 * Device-local hook audit directory under a store's device state: where
 * fail-open paths record a failure once the store is the machine's home.
 * Never synced, never inside the vault.
 */
export const DEVICE_HOOK_AUDIT_DIR = "hook-audit";
