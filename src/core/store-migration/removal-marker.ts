/**
 * The device-local marker a removal of the legacy tree leaves (task 2.5),
 * in a leaf module so the doctor reads it without the migration's
 * catalogue in its import graph.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { removalMarkerPath, type LegacyRemovalMarker } from "../brain/gates/legacy-archive.ts";
import type { StoreHandle } from "../store/store-open.ts";

export {
  LEGACY_REMOVED_MARKER,
  readRemovalMarker,
  sameVaultPath,
  type LegacyRemovalMarker,
} from "../brain/gates/legacy-archive.ts";

export function writeRemovalMarker(
  store: Pick<StoreHandle, "deviceStateDir">,
  marker: LegacyRemovalMarker,
): void {
  const path = removalMarkerPath(store);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(marker, null, 2)}\n`);
}
