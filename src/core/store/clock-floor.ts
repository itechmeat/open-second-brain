/**
 * The in-process clock floor of each store (design D3, receive rule).
 *
 * Reading is receiving: every shard read raises the floor of its store to
 * the newest stamp it read (`reader.ts`), and the next stamp this process
 * issues for that store takes the receive rule over the floor first
 * (`store-engine/clock.ts` reservation, called by the appender). So a write that
 * replaces, removes or raises a record the operation read orders after
 * that record in every fold, even when the record's device stamped it
 * ahead of this machine's wall clock.
 *
 * The floors live in a resource object of the store engine
 * (`src/core/store-engine/`). This file keeps the old signatures over the
 * legacy default resource object, which the other legacy files
 * (`reader.ts`, `verified-prefixes.ts`) share, and supplies what the root
 * argument implies: the store id its partitions name and this process's
 * stores state directory. Beside that floor each legacy read also raises
 * a floor kept by resolved root alone, as before the engine: the legacy
 * writer reads the identity again at write time, and a root whose
 * partitions name no single valid store id at that moment (an identity a
 * sync tool rewrote or a partial restore left unreadable, or one written
 * in the middle of a scan) must not lose what this process read from it.
 * A legacy floor is the newer of the two. The module loads no file or
 * lock module beyond the engine's door, so the readers that load it stay
 * light.
 */

import {
  createStoreResources,
  isUlid,
  maxHlc,
  noteObservedClock as noteEngineFloor,
  observedClockFloor as engineFloor,
  type Hlc,
  type StoreResources,
} from "../store-engine/index.ts";
import { storeIdsAt } from "./relocation-target.ts";
import { nativeStorePath, storesStateDir, type StateDirs } from "./store-paths.ts";

/** The legacy default resource object: floors and the verified-prefix memory of this process. */
let legacyResources: StoreResources = createStoreResources();

/** The newest stamp each legacy read took from a root, by resolved root, whatever its identity. */
let rootFloors = new Map<string, Hlc>();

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
  rootFloors = new Map();
}

/**
 * The store a floor of the store at `storeRoot` belongs to, or `null` when it
 * names no one id. `dirs` names the state folders (default: this process's),
 * here and below.
 */
export function legacyFloorStore(
  storeRoot: string,
  dirs?: StateDirs,
): { readonly root: string; readonly storesStateDir: string; readonly storeId: string } | null {
  const root = nativeStorePath(storeRoot);
  const ids = [...storeIdsAt(root)];
  if (ids.length !== 1 || !isUlid(ids[0])) return null;
  return {
    root,
    storesStateDir: nativeStorePath(storesStateDir(dirs)),
    storeId: ids[0],
  };
}

/**
 * Raise the floor kept by the resolved root alone; `root` is already
 * native. The stamp is copied, so a caller that changes its object later
 * lowers nothing.
 */
export function noteRootClock(root: string, clock: Hlc): void {
  const known = rootFloors.get(root);
  const copy = Object.freeze({ physical: clock.physical, counter: clock.counter });
  rootFloors.set(root, known === undefined ? copy : maxHlc(known, copy));
}

/** Record that a record stamped `clock` was read from the store at `storeRoot`. */
export function noteObservedClock(storeRoot: string, clock: Hlc, dirs?: StateDirs): void {
  noteRootClock(nativeStorePath(storeRoot), clock);
  const store = legacyFloorStore(storeRoot, dirs);
  if (store !== null) noteEngineFloor(legacyResources, store, clock);
}

/**
 * The newest stamp this process read from the store at `storeRoot`, or
 * null: the newer of the floor kept by root and the floor the legacy
 * default resource object holds for the store the root names now.
 */
export function observedClockFloor(storeRoot: string, dirs?: StateDirs): Hlc | null {
  const byRoot = rootFloors.get(nativeStorePath(storeRoot)) ?? null;
  const store = legacyFloorStore(storeRoot, dirs);
  const byStore = store === null ? null : engineFloor(legacyResources, store);
  if (byRoot === null) return byStore;
  return byStore === null ? byRoot : maxHlc(byRoot, byStore);
}
