/**
 * The vault-relative name of the folder whose presence decides a vault's
 * layout. The path-safety check reads it to tell the folders that decide
 * the layout from the folders below them; every builder of a Brain path
 * reaches it through `core/brain/path-constants.ts`, which re-exports it.
 */

/** Vault-relative root of the Brain layer. */
export const BRAIN_ROOT_REL = "Brain";
