/**
 * The device-local marker a removal of the legacy tree leaves (task 2.5),
 * in a leaf module that imports no file of the migration. The marker path
 * and the archive path of a kept legacy file are computed in storage from
 * the device state directory. The doctor and the gates read the marker
 * through the rules file `rules/gates/legacy-archive.ts`.
 */

import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { atomicWriteFileSync } from "../fs-atomic.ts";
import { pathIsInsideOn } from "../path-safety.ts";
import { MIGRATION_STATE_DIR, vaultKey } from "../state/layout.ts";
import type { PlatformDirsEnv } from "../paths/index.ts";
import { configuredStore } from "./read/store-entities.ts";
import type { StoreHandle } from "./store-open.ts";
import { deviceStateDirFor } from "./store-paths.ts";

/*
 * The rules file `rules/gates/legacy-archive.ts` holds the same
 * computations for its own readers (the doctor, the gates); storage may not
 * import it. `tests/core/store-migration/removal-marker-path.test.ts` holds
 * both forms equal. The migration takes them from here.
 */

/** The name of the device-local marker of a removal, before the vault's key. */
const REMOVED_MARKER = "legacy-removed";

/** The device-local marker of a removal, read by the doctor. */
interface RemovalMarker {
  readonly vault: string;
  readonly at: string;
  readonly archive: string;
  readonly forced: boolean;
  readonly stopped: ReadonlyArray<string>;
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
 * rules: case-insensitive on Windows, exact elsewhere, and on the host with
 * links and junctions resolved.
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

/** The marker of `vault`, then the one file for all vaults that 2.6.4 and earlier wrote. */
function removalMarkerPaths(
  store: Pick<StoreHandle, "deviceStateDir">,
  vault: string,
): readonly [string, string] {
  const real = realOrSelf(vault);
  const key = vaultKey(process.platform === "win32" ? real.toLowerCase() : real);
  const dir = join(store.deviceStateDir, MIGRATION_STATE_DIR);
  return [join(dir, `${REMOVED_MARKER}-${key}.json`), join(dir, `${REMOVED_MARKER}.json`)];
}

/** One marker file as a read found it: null when there is none. */
function readMarkerFile(path: string): RemovalMarker | "unreadable" | null {
  try {
    const marker = JSON.parse(readFileSync(path, "utf8")) as RemovalMarker | null;
    return typeof marker?.vault === "string" ? marker : "unreadable";
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "unreadable";
  }
}

/** This machine's removal marker for `vault`, or null (also when it cannot be read). */
export function readRemovalMarker(
  store: Pick<StoreHandle, "deviceStateDir">,
  vault: string,
): RemovalMarker | null {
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
  store: Pick<StoreHandle, "deviceStateDir">,
  vault: string,
): string | null {
  if (readRemovalMarker(store, vault) !== null) return null;
  return (
    removalMarkerPaths(store, vault).find((path) => readMarkerFile(path) === "unreadable") ?? null
  );
}

export function writeRemovalMarker(
  store: Pick<StoreHandle, "deviceStateDir">,
  marker: RemovalMarker,
): void {
  const [path] = removalMarkerPaths(store, marker.vault);
  atomicWriteFileSync(path, `${JSON.stringify(marker, null, 2)}\n`);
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
