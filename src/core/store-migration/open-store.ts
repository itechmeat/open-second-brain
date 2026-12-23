/**
 * The brain store of one machine as each operation of the migration opens
 * it, and the refusal they share. It stands apart from the migration run,
 * so a rollback and a removal open the store without the import.
 */

import { requireMembers } from "../paths/index.ts";
import { openStore, type StoreHandle } from "../store/store-open.ts";
import { storeRootForbiddenInVault, StoreRootInsideVaultError } from "../store/store-paths.ts";
import type { OpenPlace } from "./place.ts";

/** A migration that cannot start, with the reason and the remedy. */
export class MigrationRefusedError extends Error {
  override readonly name = "MigrationRefusedError";
}

/** The store this machine is configured for, opened for `vault`; refused inside the vault and without a device id. */
export function openMigrationStore(vault: string, at: OpenPlace): StoreHandle {
  requireMembers(at, ["dirs", "storeLocation", "device"], "the store migration");
  const { root, origin } = at.storeLocation();
  if (storeRootForbiddenInVault(root, vault, at.dirs.platform)) {
    throw new StoreRootInsideVaultError(root, vault, origin);
  }
  const device = at.device();
  if (device === "") {
    throw new MigrationRefusedError(
      "this machine has no device id; set device_id in the machine config or O2B_DEVICE_ID",
    );
  }
  return openStore({ root, device, dirs: at.dirs });
}
