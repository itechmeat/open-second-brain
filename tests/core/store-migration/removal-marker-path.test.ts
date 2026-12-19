/**
 * The removal marker path and the legacy archive path stay the strings of
 * the base after the migration tails compute them in storage.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { processDirsEnv } from "../../../src/core/platform-dirs.ts";
import { MIGRATION_STATE_DIR } from "../../../src/core/state/layout.ts";
import { inspectStore } from "../../../src/core/store/store-inspect.ts";
import { deviceStateDirFor } from "../../../src/core/store/store-paths.ts";
import {
  legacyArchivePath,
  readRemovalMarker,
  removalMarkerPath,
  type LegacyRemovalMarker,
} from "../../../src/core/brain/gates/legacy-archive.ts";
import { writeRemovalMarker } from "../../../src/core/store-migration/removal-marker.ts";
import { legacyArchivePath as keptLegacyArchivePath } from "../../../src/core/store-migration/legacy-kept.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

let env: StoreEnv | null = null;
afterEach(() => {
  env?.cleanup();
  env = null;
});

function markerFixture(): {
  readonly env: StoreEnv;
  readonly store: { readonly deviceStateDir: string };
  readonly marker: LegacyRemovalMarker;
} {
  env = makeStoreEnv("o2b-removal-marker-path-", { legacyTree: false, dualWrite: false });
  const inspected = inspectStore(env.storeRoot);
  if (inspected === null || inspected.storeId === null) {
    throw new Error("the fixture store has no id");
  }
  const deviceStateDir = deviceStateDirFor(inspected.storeId, processDirsEnv());
  const marker: LegacyRemovalMarker = {
    vault: env.vault,
    at: "2026-11-08T10:00:00.000Z",
    archive: join(deviceStateDir, "legacy-archive", "2026-11-08T10-00-00-000Z"),
    forced: false,
    stopped: [],
  };
  return { env, store: { deviceStateDir }, marker };
}

describe("the paths of the migration tails", () => {
  test("the removal marker path is the migration folder of the device state", () => {
    const { env: fixture, store, marker } = markerFixture();
    const path = join(store.deviceStateDir, MIGRATION_STATE_DIR, "legacy-removed.json");
    writeRemovalMarker(store, marker);
    expect(removalMarkerPath(store)).toBe(path);
    expect(existsSync(path)).toBe(true);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(marker);
    expect(readRemovalMarker(store, fixture.vault)).toEqual(marker);
  });

  test("the legacy archive path joins the archive of the vault marker", () => {
    const { env: fixture, store, marker } = markerFixture();
    writeRemovalMarker(store, marker);
    const rel = "Brain/notes/example.md";
    const expected = join(marker.archive, "Brain", "notes", "example.md");
    expect(legacyArchivePath(fixture.vault, rel, processDirsEnv(), fixture.configPath)).toBe(
      expected,
    );
    expect(keptLegacyArchivePath(fixture.vault, rel, processDirsEnv(), fixture.configPath)).toBe(
      expected,
    );
    // Another vault gets no archive from either computation: a marker
    // names one vault only.
    const other = join(dirname(fixture.vault), "another-vault");
    expect(legacyArchivePath(other, rel, processDirsEnv(), fixture.configPath)).toBeNull();
    expect(keptLegacyArchivePath(other, rel, processDirsEnv(), fixture.configPath)).toBeNull();
  });
});
