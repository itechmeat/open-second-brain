/**
 * The in-process clock floor of each store (design D3, receive rule).
 *
 * Reading is receiving: every shard read raises the floor of its store to
 * the newest stamp it read (`reader.ts`), and the next stamp this process
 * issues for that store takes the receive rule over the floor first
 * (`clock-store.ts` `tickClock`, called by the appender). So a write that
 * replaces, removes or raises a record the operation read orders after
 * that record in every fold, even when the record's device stamped it
 * ahead of this machine's wall clock.
 *
 * The floors live in a resource object of the store engine
 * (`src/core/store-engine/`). This file keeps the old signatures over the
 * legacy default resource object, which the other legacy files
 * (`reader.ts`, `verified-prefixes.ts`) share, and supplies what the root
 * argument implies: the store id its partitions name and this process's
 * stores state directory. A root whose partitions name no single valid
 * store id has no floor. The module loads no file or lock module beyond
 * the engine's door, so the readers that load it stay light.
 */

import {
  createStoreResources,
  isUlid,
  noteObservedClock as noteEngineFloor,
  observedClockFloor as engineFloor,
  type Hlc,
  type StoreResources,
} from "../store-engine/index.ts";
import { processDirsEnv } from "../platform-dirs.ts";
import { storeIdsAt } from "./relocation-target.ts";
import { nativeStorePath, storesStateDir } from "./store-paths.ts";

/** The legacy default resource object: floors and the verified-prefix memory of this process. */
let legacyResources: StoreResources = createStoreResources();

/** The resource object the legacy files share. */
export function legacyStoreResources(): StoreResources {
  return legacyResources;
}

/**
 * Close the legacy default resource object and start a new one: what a
 * test that stands for a new process asks (`resetVerifiedPrefixesForTests`).
 */
export function renewLegacyStoreResources(): void {
  legacyResources.close();
  legacyResources = createStoreResources();
}

/** The store a floor of the store at `storeRoot` belongs to, or `null` when it names no one id. */
export function legacyFloorStore(
  storeRoot: string,
): { readonly root: string; readonly storesStateDir: string; readonly storeId: string } | null {
  const root = nativeStorePath(storeRoot);
  const ids = [...storeIdsAt(root)];
  if (ids.length !== 1 || !isUlid(ids[0])) return null;
  return {
    root,
    storesStateDir: nativeStorePath(storesStateDir(processDirsEnv())),
    storeId: ids[0],
  };
}

/** Record that a record stamped `clock` was read from the store at `storeRoot`. */
export function noteObservedClock(storeRoot: string, clock: Hlc): void {
  const store = legacyFloorStore(storeRoot);
  if (store !== null) noteEngineFloor(legacyResources, store, clock);
}

/** The newest stamp this process read from the store at `storeRoot`, or null. */
export function observedClockFloor(storeRoot: string): Hlc | null {
  const store = legacyFloorStore(storeRoot);
  return store === null ? null : engineFloor(legacyResources, store);
}
