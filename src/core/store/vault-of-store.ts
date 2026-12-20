/**
 * Whether a store write made for `vault` belongs in the configured store:
 * not when the store is bound to another vault (`vault-binding.ts`), the
 * leak that put a test's sample decisions, made for a throwaway vault,
 * into a live store. No vault, the no-vault root, and a store with no
 * vault bound pass, as does every caller that names the bound vault.
 * Both write paths ask it: the store-only write refuses
 * (`store-write.ts`), the dual write of an unswitched machine leaves the
 * store alone (`dual-write.ts`).
 */

import { noVaultRoot } from "../runtime/platform-dirs.ts";
import { vaultBindingStatus } from "../vault-adapter/vault-binding.ts";

/**
 * Whether `vault` is this machine's stand-in root for no vault. This
 * compatibility file already holds the storage exception for reading the
 * no-vault root from host platform directories, so the storage-owned
 * no-vault helpers read the answer from here instead of importing the
 * machine module themselves.
 */
export function isNoVaultRootPath(vault: string): boolean {
  return vault === noVaultRoot();
}

/** Why a write for `vault` does not belong in the configured store, or `null`. */
export function foreignVaultProblem(
  vault: string | null | undefined,
  configPath?: string,
): string | null {
  if (vault === undefined || vault === null || vault.trim() === "") return null;
  if (isNoVaultRootPath(vault)) return null;
  const status = vaultBindingStatus(vault, configPath !== undefined ? { configPath } : {});
  if (status.state !== "mismatch") return null;
  return (
    `${status.reason}, so nothing was written to the store (the write was made for ${vault}). ` +
    "To keep a second vault, give it its own configuration (--config <file>, or " +
    "OPEN_SECOND_BRAIN_CONFIG) or its own store (OPEN_SECOND_BRAIN_STORE_ROOT)"
  );
}
