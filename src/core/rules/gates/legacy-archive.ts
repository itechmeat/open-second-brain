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
import { MIGRATION_STATE_DIR, vaultKey } from "../../state/layout.ts";
import { configuredStore } from "../../store/read/store-entities.ts";
import type { StoreDescriptor } from "../../store-engine/index.ts";
import { deviceStateDirFor } from "../../store/store-paths.ts";
import type { PlatformDirsEnv } from "../../paths/index.ts";

/** The name of the device-local marker of a removal, before the vault's key. */
const LEGACY_REMOVED_MARKER = "legacy-removed";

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

/**
 * The device-local removal marker of `vault`, then the one file for all
 * vaults that 2.6.4 and earlier wrote: it still counts for the vault it names.
 */
export function removalMarkerPaths(
  store: Pick<StoreDescriptor, "deviceStateDir">,
  vault: string,
): readonly [string, string] {
  const real = realOrSelf(vault);
  const key = vaultKey(process.platform === "win32" ? real.toLowerCase() : real);
  const dir = join(store.deviceStateDir, MIGRATION_STATE_DIR);
  return [
    join(dir, `${LEGACY_REMOVED_MARKER}-${key}.json`),
    join(dir, `${LEGACY_REMOVED_MARKER}.json`),
  ];
}

/** One marker file as a read found it: null when there is none. */
function readMarkerFile(path: string): LegacyRemovalMarker | "unreadable" | null {
  try {
    const marker = JSON.parse(readFileSync(path, "utf8")) as LegacyRemovalMarker | null;
    return typeof marker?.vault === "string" ? marker : "unreadable";
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "unreadable";
  }
}

/** This machine's removal marker for `vault`, or null (also when it cannot be read). */
export function readRemovalMarker(
  store: Pick<StoreDescriptor, "deviceStateDir">,
  vault: string,
): LegacyRemovalMarker | null {
  for (const path of removalMarkerPaths(store, vault)) {
    const marker = readMarkerFile(path);
    if (marker === null || marker === "unreadable") continue;
    if (sameVaultPath(marker.vault, vault)) return marker;
  }
  return null;
}

/**
 * The marker file that may be `vault`'s and cannot be read, or null: for
 * the rollback, which must not take it for "the tree never left".
 */
export function unreadableRemovalMarker(
  store: Pick<StoreDescriptor, "deviceStateDir">,
  vault: string,
): string | null {
  if (readRemovalMarker(store, vault) !== null) return null;
  return (
    removalMarkerPaths(store, vault).find((path) => readMarkerFile(path) === "unreadable") ?? null
  );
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
