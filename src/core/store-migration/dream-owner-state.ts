/**
 * Names of the dream owner role's device-local paths that the store
 * migration reads to refuse a move while a live pass runs. The dream
 * owner module re-exports them, so both sides read one spelling.
 */

/** Device-local subdirectory of the role's state (never synced). */
export const DREAM_OWNER_STATE_DIR = "dream-owner";

/** Device-local lock target held for a whole live pass and for a release. */
export const DREAM_PASS_LOCK = "pass";
