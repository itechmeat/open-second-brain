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
import {
  keepDeviceNumber,
  VAULT_BINDING_MISMATCH_CODE,
  VaultBindingMismatchError,
  vaultBindingStatus,
} from "../vault-adapter/vault-binding.ts";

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

/** Why a write does not belong in the configured store: the whole text, and the error behind it. */
export interface ForeignVaultProblem {
  readonly message: string;
  readonly cause: VaultBindingMismatchError;
}

/**
 * Why a write for `vault` does not belong in the configured store, or
 * `null`. Asked by a write about to land: for the bound vault it also brings
 * the kept device number up to date ({@link keepDeviceNumber}).
 */
export function foreignVaultProblem(
  vault: string | null | undefined,
  configPath?: string,
): ForeignVaultProblem | null {
  if (vault === undefined || vault === null || vault.trim() === "") return null;
  if (isNoVaultRootPath(vault)) return null;
  const options = configPath !== undefined ? { configPath } : {};
  const status = vaultBindingStatus(vault, options);
  if (status.state === "match") keepDeviceNumber(vault, status.binding, options);
  if (status.state !== "mismatch") return null;
  const cause = new VaultBindingMismatchError(vault, status.detail, status.reason);
  return {
    message:
      `${status.reason}, so nothing was written to the store (the write was made for ${vault}). ` +
      `If this is the vault you mean to use, run ${cause.command} to bind it. ` +
      "To keep a second vault, give it its own configuration (--config <file>, or " +
      "OPEN_SECOND_BRAIN_CONFIG) or its own store (OPEN_SECOND_BRAIN_STORE_ROOT)",
    cause,
  };
}

/**
 * Whether `error` says that a vault could not be shown to be the bound one:
 * another vault, or a list of bindings that cannot be read. `o2b init
 * --vault` puts either right, so the write is worth trying again after it.
 */
export function isVaultBindingRefusal(error: Error): boolean {
  return (error as { readonly code?: unknown }).code === VAULT_BINDING_MISMATCH_CODE;
}
