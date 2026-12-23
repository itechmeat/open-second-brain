/**
 * The cohort status (`cohort-status.ts`) of this machine's vault, for the
 * doctor and the store status block (change stale-device-retirement,
 * design D7): null unless this device switched to the store and the vault
 * still holds the legacy `Brain/` tree. Read-only: no shard is recorded as
 * seen, and a store or config problem answers null.
 */

import { pathPresent } from "../vault-unexaminable.ts";
import { join } from "node:path";

import { BRAIN_ROOT_REL } from "../brain/path-constants.ts";
import { requireMembers } from "../paths/index.ts";
import { withoutSeenRecording } from "../store/seen-shards.ts";
import { deviceSwitchedHere } from "../store/store-only.ts";
import { inspectStore, type StoreHandle } from "../store/store-open.ts";
import { deviceStateDirFor } from "../store/store-paths.ts";
import { readCohortStatus, type CohortStatus } from "./cohort-status.ts";
import type { RunPlace } from "./place.ts";

function requireRunPlace(at: RunPlace): void {
  requireMembers(
    at,
    ["dirs", "storeLocation", "recordedDevice"],
    "the cohort of this machine's store",
  );
}

/** This machine's store as the migration readers take it, or null. */
export function migrationStoreHere(at: RunPlace): StoreHandle | null {
  requireRunPlace(at);
  try {
    const inspection = inspectStore(at.storeLocation().root, at.dirs);
    const device = at.recordedDevice();
    if (inspection === null || device === null) return null;
    return {
      ...inspection,
      device,
      deviceStateDir: deviceStateDirFor(inspection.storeId, at.dirs),
    };
  } catch {
    return null;
  }
}

export function cohortStatusHere(
  vault: string | null,
  at: RunPlace,
  now: Date,
): CohortStatus | null {
  requireRunPlace(at);
  if (vault === null || !pathPresent(vault, join(vault, BRAIN_ROOT_REL))) return null;
  return withoutSeenRecording(() => {
    const store = migrationStoreHere(at);
    if (store === null) return null;
    try {
      if (!deviceSwitchedHere(store, store.device)) return null;
      return readCohortStatus(store, vault, now);
    } catch {
      return null;
    }
  });
}
