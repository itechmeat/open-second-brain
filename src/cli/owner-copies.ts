/**
 * The command line's composer of the owner-only copies a state move, a
 * migration, a rollback and a removal take from their caller.
 */

import { restrictToOwner } from "../core/runtime/owner-acl.ts";
import type { OwnerCopies } from "../core/store-migration/destinations.ts";

/** The owner-only copies of the custody capability, with the restriction of this platform. */
export async function ownerCopies(): Promise<OwnerCopies> {
  const { copyOwnerOnly, ensureOwnerOnlyRoot } = await import("../core/brain/secrets/index.ts");
  return { protectToOwner: restrictToOwner, copyOwnerOnly, ensureOwnerOnlyRoot };
}
