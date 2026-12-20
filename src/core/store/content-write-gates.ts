/**
 * The content-write gate of a store-only write (design D14 item 13).
 *
 * On an unswitched machine every content writer passes the vault identity
 * guard (`../brain/vault-identity.ts`), which holds the freeze marker and
 * the migration gate before it checks the vault's identity marker. On a
 * store-only machine the store write checks the store identity in place of
 * the vault marker, and a migration gate left naming the vault is a
 * leftover of the migration that switched it, which refuses nothing. The
 * freeze still holds: its marker lives in the device-local state there
 * and freezes this machine. A writer that skips the vault guard on a
 * store-only machine calls {@link assertStoreContentWrite} instead. With
 * no vault, the freeze is read from the device-local state through the
 * no-vault root, so no vault is needed.
 *
 * A check from inside a store append is {@link assertStoreAppendNotFrozen}
 * for a vault, and {@link assertStoreTargetNotFrozen} for the store the
 * door admission is handed: both move no file while a migration or device
 * switch may be in flight, and still refuse wherever the settling check
 * above the door would.
 */

import {
  assertVaultNotFrozen,
  assertVaultNotFrozenPeeked,
  readStoreFreezeMarkerPeeked,
  vaultFrozenNotice,
  VaultFrozenError,
} from "./freeze-gate.ts";
import { noVaultRoot } from "../runtime/platform-dirs.ts";

/** Refuse a store-only content write while this machine is frozen (`VaultFrozenError`). */
export function assertStoreContentWrite(vault: string | null): void {
  assertVaultNotFrozen(vault ?? noVaultRoot());
}

/**
 * {@link assertStoreContentWrite} for a check that runs inside a store
 * append: the marker is resolved without settling the machine state, and
 * a marker at the resolved root or at any source the settling lookup
 * would adopt, seed or restore into it refuses (`VaultFrozenError`).
 */
export function assertStoreAppendNotFrozen(vault: string | null): void {
  assertVaultNotFrozenPeeked(vault ?? noVaultRoot());
}

/**
 * {@link assertStoreAppendNotFrozen} bound to the store an append writes:
 * the marker in the device-local state of that store (`storeStateDir`,
 * named by its id), or in a source the settling lookup would move there,
 * refuses, and the freeze of another store the configuration names does
 * not. Moves no file. The notice names the no-vault root, as the no-vault
 * lookup does.
 */
export function assertStoreTargetNotFrozen(storeStateDir: string, storeId: string): void {
  const marker = readStoreFreezeMarkerPeeked(storeStateDir, storeId);
  if (marker === null) return;
  throw new VaultFrozenError(vaultFrozenNotice(noVaultRoot(), marker), marker);
}
