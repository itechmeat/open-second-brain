/**
 * The vault-relative name of the folder whose presence decides a vault's
 * layout. The path-safety check reads it to tell the folders that decide
 * the layout from the folders below them; every builder of a Brain path
 * reaches it through `core/brain/path-constants.ts`, which re-exports it.
 */

/** Vault-relative root of the Brain layer. */
export const BRAIN_ROOT_REL = "Brain";

/**
 * The reserved hidden folder in the vault root that is the default store
 * root of an installation with a vault, so the store travels with the
 * sync that already carries the vault. Never inside `Brain/` or the
 * vault's device-local `.open-second-brain/` folder, which the legacy-tree
 * removal and the device-local rules treat as their own. The note tools,
 * the walkers, the search index and the view writer skip it.
 */
export const STORE_VAULT_DIR = ".open-second-brain-store";

/**
 * The folders that hold keys, by name: no vault, nor part of one. The
 * fixed core below takes them from here.
 */
export const KEY_FOLDERS: ReadonlyArray<string> = Object.freeze([
  ".ssh",
  ".aws",
  ".azure",
  ".gnupg",
  ".kube",
  ".docker",
  ".password-store",
]);

/**
 * The fixed core of the vault scope, by name: version control and keys. No
 * page list shows a page of these folders, whatever folders its caller
 * skips, and nothing writes there. The vault scope takes this list too
 * (`VAULT_CORE_IGNORE`).
 */
export const CORE_FOLDERS: ReadonlyArray<string> = Object.freeze([
  STORE_VAULT_DIR,
  ".git",
  ".hg",
  ".svn",
  ".jj",
  ...KEY_FOLDERS,
]);
