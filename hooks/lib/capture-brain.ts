/**
 * The brain a checked turn belongs to, as its entry in the capture outbox
 * names it (`src/core/delivery/capture-entry.ts`): the vault, and the id of
 * the store where that is the brain. The worker writes the record into this
 * brain alone, whatever the machine is set to by then.
 */

import type { CapturableEntry } from "../../src/core/delivery/anticipatory-queue.ts";
import { heldPartitions } from "../../src/core/store/store-inspect.ts";
import { isStoreOnly } from "../../src/core/store/store-only.ts";
import { resolveConfiguredStoreRoot } from "../../src/core/store/store-paths.ts";

type Brain = Pick<CapturableEntry, "vault" | "store">;

/** The id of the store this machine writes to instead of the tree of `vault`; `null` when it writes the tree. */
function storeOf(vault: string): string | null {
  return isStoreOnly({ vault }) ? heldPartitions(resolveConfiguredStoreRoot().root).storeId : null;
}

/** The brain served at `vault`, which is a stand-in path without `hasVault`. Throws when it cannot be told. */
export function brainOf(vault: string, hasVault: boolean): Brain {
  const store = storeOf(vault);
  return { ...(hasVault ? { vault } : {}), ...(store === null ? {} : { store }) };
}

/**
 * Whether the store in use at `vault` is the one of `brain`, whose vault was
 * compared before. A vault that was migrated since, or put back, is the same
 * brain; so is one an earlier version named no store for.
 */
export function isStoreOf(brain: Brain, vault: string): boolean {
  if (brain.store === undefined) return true;
  const store = storeOf(vault);
  return store === null ? brain.vault !== undefined : store === brain.store;
}
