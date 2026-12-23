/**
 * The removal marker path and the legacy archive path are the same
 * strings for the writer in storage and the reader in the rules after the migration tails compute them in storage.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { MIGRATION_STATE_DIR } from "../../../src/core/state/layout.ts";
import { inspectStore } from "../../../src/core/store/store-inspect.ts";
import { deviceStateDirFor } from "../../../src/core/store/store-paths.ts";
import {
  legacyArchivePath,
  readRemovalMarker,
  removalMarkerPaths,
  sameVaultPath,
  unreadableRemovalMarker,
  type LegacyRemovalMarker,
} from "../../../src/core/rules/gates/legacy-archive.ts";
import {
  readRemovalMarker as storageRead,
  unreadableRemovalMarker as storageUnreadable,
  writeRemovalMarker,
} from "../../../src/core/store/removal-marker.ts";
import { legacyArchivePath as keptLegacyArchivePath } from "../../../src/core/store/removal-marker.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { sameVaultPath as storageSame } from "../../../src/core/state/layout.ts";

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
    const folder = join(store.deviceStateDir, MIGRATION_STATE_DIR);
    writeRemovalMarker(store, marker);
    const [path, old] = removalMarkerPaths(store, fixture.vault);
    expect(dirname(path)).toBe(folder);
    expect(old).toBe(join(folder, "legacy-removed.json"));
    expect(existsSync(old)).toBe(false);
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

  test("two vaults of one store each keep their own marker", () => {
    const { env: fixture, store, marker } = markerFixture();
    const other = { ...marker, vault: join(dirname(fixture.vault), "other"), archive: "/two" };
    writeRemovalMarker(store, marker);
    writeRemovalMarker(store, other);
    for (const wanted of [marker, other]) {
      expect(readRemovalMarker(store, wanted.vault)).toEqual(wanted);
      for (const read of [legacyArchivePath, keptLegacyArchivePath]) {
        expect(read(wanted.vault, "x.md", processDirsEnv(), fixture.configPath)).toBe(
          join(wanted.archive, "x.md"),
        );
      }
    }
  });

  test("the one file of an earlier release counts for the vault it names, and stays", () => {
    const { env: fixture, store, marker } = markerFixture();
    const other = { ...marker, vault: join(dirname(fixture.vault), "other"), archive: "/two" };
    const [, old] = removalMarkerPaths(store, fixture.vault);
    mkdirSync(dirname(old), { recursive: true });
    writeFileSync(old, JSON.stringify(marker));
    expect(readRemovalMarker(store, other.vault)).toBeNull();
    writeRemovalMarker(store, other);
    expect(readRemovalMarker(store, fixture.vault)).toEqual(marker);
    expect(keptLegacyArchivePath(fixture.vault, "x.md", processDirsEnv(), fixture.configPath)).toBe(
      join(marker.archive, "x.md"),
    );
    expect(unreadableRemovalMarker(store, fixture.vault)).toBeNull();
  });

  test("both forms read an absent, a torn, a foreign and a standing marker alike", () => {
    const { env: fixture, store, marker } = markerFixture();
    const [path, old] = removalMarkerPaths(store, fixture.vault);
    mkdirSync(dirname(path), { recursive: true });
    const foreign = JSON.stringify({ ...marker, vault: join(dirname(fixture.vault), "other") });
    const forms: ReadonlyArray<readonly [string | null, string | null, unknown, string | null]> = [
      [null, null, null, null],
      ['{"vault": "/', null, null, path],
      ["[]", null, null, path],
      [null, "{", null, old],
      [null, foreign, null, null],
      [foreign, JSON.stringify(marker), marker, null],
      ["{", JSON.stringify(marker), marker, null],
      [JSON.stringify(marker), "{", marker, null],
    ];
    for (const [one, all, read, torn] of forms) {
      for (const [file, text] of [
        [path, one],
        [old, all],
      ] as const) {
        rmSync(file, { force: true });
        if (text !== null) writeFileSync(file, text);
      }
      for (const form of [readRemovalMarker, storageRead]) {
        expect([one, all, form(store, fixture.vault)]).toEqual([one, all, read as never]);
      }
      for (const form of [unreadableRemovalMarker, storageUnreadable]) {
        expect([one, all, form(store, fixture.vault)]).toEqual([one, all, torn]);
      }
    }
  });

  test("both forms compare two vault paths alike", () => {
    const pairs = [
      ["/a/vault", "/a/vault/", "linux", true],
      ["/a/vault", "/a/Vault", "linux", false],
      ["/a/vault", "/a/vault/inner", "linux", false],
      ["C:\\Vault", "c:\\vault", "win32", true],
      ["C:\\Vault", "D:\\Vault", "win32", false],
    ] as const;
    for (const [a, b, platform, same] of pairs) {
      expect([a, b, sameVaultPath(a, b, platform)]).toEqual([a, b, same]);
      expect([a, b, storageSame(a, b, platform)]).toEqual([a, b, same]);
    }
  });
});
