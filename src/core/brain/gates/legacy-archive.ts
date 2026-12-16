/**
 * Device-local facts of the legacy-tree removal: the removal marker a
 * machine writes (task 2.5), its identity comparison, and the path of a
 * file in the archive that removal kept. Every read of the device-local
 * state takes the platform directories or the store handle it reads from
 * explicitly, so the rules module that owns the fact reads no process
 * state directly; the configured store itself is resolved by the store
 * reader `configuredStore`.
 */

import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { pathIsInsideOn } from "../../path-safety.ts";
import { MIGRATION_STATE_DIR } from "../../state/layout.ts";
import { configuredStore } from "../../store/read/store-entities.ts";
import type { StoreHandle } from "../../store/store-open.ts";
import { deviceStateDirFor } from "../../store/store-paths.ts";
import type { PlatformDirsEnv } from "../../paths/index.ts";

/** The device-local marker of a removal, read by the doctor. */
export const LEGACY_REMOVED_MARKER = "legacy-removed.json";

export interface LegacyRemovalMarker {
  readonly vault: string;
  readonly at: string;
  readonly archive: string;
  readonly forced: boolean;
  readonly stopped: ReadonlyArray<string>;
  /** Cohort devices retired by silence when the tree left (absent in older markers). */
  readonly retired_by_silence?: ReadonlyArray<{
    readonly device: string;
    readonly last_evidence: string | null;
  }>;
}

/** The real path of `path` (links and junctions resolved), or `path` when it cannot be resolved. */
function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Whether two vault paths name the same folder, by the platform's own
 * rules: case-insensitive on Windows (`C:\\Vault` and `c:\\vault`), exact
 * elsewhere, and on the host with links and junctions resolved, as the
 * migration gate compares them. `platform` is the host's unless a test
 * names one.
 */
export function sameVaultPath(
  a: string,
  b: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const rules = platform === "win32" ? "win32" : "posix";
  const host = platform === process.platform;
  const left = host ? realOrSelf(a) : a;
  const right = host ? realOrSelf(b) : b;
  return pathIsInsideOn(rules, left, right) && pathIsInsideOn(rules, right, left);
}

/** The device-local path of this machine's removal marker, for its writer and its reader. */
export function removalMarkerPath(store: Pick<StoreHandle, "deviceStateDir">): string {
  return join(store.deviceStateDir, MIGRATION_STATE_DIR, LEGACY_REMOVED_MARKER);
}

/** This machine's removal marker for `vault`, or null. */
export function readRemovalMarker(
  store: Pick<StoreHandle, "deviceStateDir">,
  vault: string,
): LegacyRemovalMarker | null {
  try {
    const marker = JSON.parse(
      readFileSync(removalMarkerPath(store), "utf8"),
    ) as LegacyRemovalMarker;
    return typeof marker.vault === "string" && sameVaultPath(marker.vault, vault) ? marker : null;
  } catch {
    return null;
  }
}

/**
 * The path in this machine's legacy archive of `vault` of the file at
 * vault-relative `rel` (`/` or native separators), or `null` when this
 * machine holds no archive of the vault. The file itself may be absent.
 */
export function legacyArchivePath(
  vault: string,
  rel: string,
  platformDirsEnv: PlatformDirsEnv,
  configPath?: string,
): string | null {
  const store = configuredStore(configPath);
  if (store === null) return null;
  const marker = readRemovalMarker(
    { deviceStateDir: deviceStateDirFor(store.storeId, platformDirsEnv) },
    vault,
  );
  return marker === null ? null : join(marker.archive, ...rel.split(/[\\/]/));
}
