import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * A freeze marker that waits at a source the settling lookup of the
 * machine state would adopt or restore (the migration backup, the folder
 * of all stores, a fresh-vault folder) on a switched machine or a bare
 * vault. The content writers above the store door settle it, so the marker
 * is brought in and refuses the write; the store door admission moves no
 * file and still refuses, leaving the marker where it waits.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { assertLifecycleWrite } from "../../../../src/core/rules/lifecycle/memory-target.ts";
import { storeCommit } from "../../../../src/core/brain/policy/settings-store-commit.ts";
import { resolveSettingName } from "../../../../src/core/brain/policy/settings-names.ts";
import { applySchemaMutationsToStore } from "../../../../src/core/claims/schema-mutate-store.ts";
import { resolveAgentName } from "../../../../src/core/config.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import {
  resetFreezeMarkerCache,
  VaultFrozenError,
} from "../../../../src/core/brain/freeze-marker.ts";
import { resetVaultIdentityPins } from "../../../../src/core/brain/vault-identity.ts";
import {
  configuredStoreId,
  deviceStateDir,
  freshVaultRel,
  migrationLocalRoot,
} from "../../../../src/core/state/layout.ts";
import { forgetMachineStateCache } from "../../../../src/core/state/machine-state.ts";
import { appendRecord, storeWriteAdmission } from "../../../../src/core/store/appender.ts";
import {
  assertStoreAppendNotFrozen,
  assertStoreContentWrite,
} from "../../../../src/core/store/content-write-gates.ts";
import { SETTING_SET_KIND } from "../../../../src/core/store/constants.ts";
import { assertLaneWrite } from "../../../../src/core/store/lane-pages.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { newUlid } from "../../../../src/core/store/ulid.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";
import { partitionRecords, switchDevice } from "./fixtures.ts";
import { IS_WINDOWS } from "../../../helpers/platform.ts";
import { writeSharedSettingEntries } from "../../../helpers/policy-capabilities.ts";

const MARKER_REL = join("Brain", ".state", "frozen.json");

let env: StoreEnv | undefined;

afterEach(() => {
  env?.cleanup();
  env = undefined;
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
});

function writeMarker(path: string, by: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `${JSON.stringify({
      schema: 1,
      frozen_at: "2026-11-06T10:00:00Z",
      by,
      device_id: "dev-a",
      reason: "waiting in a pending copy",
    })}\n`,
  );
}

/** A switched machine whose live machine state holds no freeze marker. */
function switched(prefix: string): { e: StoreEnv; local: string; storeId: string } {
  const e = makeStoreEnv(prefix, { dualWrite: false });
  env = e;
  switchDevice(e.storeRoot);
  const storeId = configuredStoreId();
  if (storeId === null) throw new Error("the fixture store has no id");
  return { e, local: migrationLocalRoot(storeId), storeId };
}

/** The pending copies of the marker, one per source the settling lookup would move from. */
const SOURCES: ReadonlyArray<{
  readonly name: string;
  readonly at: (e: StoreEnv, local: string, storeId: string) => string;
}> = [
  {
    name: "the migration backup",
    at: (_e, local) => join(dirname(local), "backup", "files", MARKER_REL),
  },
  { name: "the folder of all stores", at: () => join(migrationLocalRoot(null), MARKER_REL) },
  {
    name: "the fresh-vault folder of all stores",
    at: (e) => join(deviceStateDir(null), freshVaultRel(e.vault), MARKER_REL),
  },
  {
    name: "the fresh-vault folder of the store",
    at: (e, _local, storeId) => join(deviceStateDir(storeId), freshVaultRel(e.vault), MARKER_REL),
  },
];

function pending(prefix: string, source: (typeof SOURCES)[number]) {
  const s = switched(prefix);
  const copy = source.at(s.e, s.local, s.storeId);
  writeMarker(copy, "@pending");
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  return { ...s, copy, live: join(s.local, MARKER_REL) };
}

/** The settings records published in the shared partition of the store of `e`. */
function settingsRecords(e: StoreEnv): number {
  return partitionRecords(e.storeRoot, "shared").filter((r) => r.kind === SETTING_SET_KIND).length;
}

/** The refusal names the pending marker, the live copy is in place and no record is published. */
function expectRefusedSettled(caught: unknown, e: StoreEnv, live: string): void {
  expect(caught).toBeInstanceOf(VaultFrozenError);
  expect((caught as VaultFrozenError).by).toBe("@pending");
  expect(existsSync(live)).toBe(true);
  expect(settingsRecords(e)).toBe(0);
}

describe("a content write through the door refuses on a pending marker and moves nothing", () => {
  // The door has no vault: its lookup is the no-vault one, whose settling
  // adopts the folder of all stores and restores the backup.
  for (const source of SOURCES.slice(0, 2)) {
    test(`a marker only in ${source.name}`, () => {
      const p = pending("o2b-freeze-pending-door-", source);
      const store = openStore({ root: p.e.storeRoot, device: "dev-a" });
      let caught: unknown;
      try {
        appendRecord(store, {
          partition: "shared",
          stream: "events",
          kind: "note-set",
          agent: "tester",
          body: { text: "held" },
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(VaultFrozenError);
      expect((caught as VaultFrozenError).by).toBe("@pending");
      expect(
        partitionRecords(p.e.storeRoot, "shared").filter((r) => r.kind === "note-set"),
      ).toHaveLength(0);
      expect(existsSync(p.copy)).toBe(true);
      expect(existsSync(p.live)).toBe(false);
    });
  }
});

describe("a marker that appears in a pending source after an append still refuses", () => {
  test("an append before the marker in the folder of all stores leaves no cached pass", () => {
    const s = switched("o2b-freeze-pending-later-");
    const store = openStore({ root: s.e.storeRoot, device: "dev-a" });
    const note = (text: string) =>
      appendRecord(store, {
        partition: "shared",
        stream: "events",
        kind: "note-set",
        agent: "tester",
        body: { text },
      });
    note("before");
    const copy = join(migrationLocalRoot(null), MARKER_REL);
    writeMarker(copy, "@later");
    let caught: unknown;
    try {
      note("after");
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(VaultFrozenError);
    expect((caught as VaultFrozenError).by).toBe("@later");
    const texts = partitionRecords(s.e.storeRoot, "shared")
      .filter((r) => r.kind === "note-set")
      .map((r) => (r.body as { text: string }).text);
    expect(texts).toEqual(["before"]);
    expect(existsSync(copy)).toBe(true);
    expect(existsSync(join(s.local, MARKER_REL))).toBe(false);
  });
});

describe("the door admission judges the freeze of the store it writes", () => {
  test("a marker in the written store's state refuses; one in another store's state does not", () => {
    const s = switched("o2b-freeze-target-");
    const configuredDir = deviceStateDir(s.storeId);
    const otherId = newUlid();
    const otherDir = join(dirname(configuredDir), otherId);
    const admission = storeWriteAdmission();
    const inputs = [
      {
        partition: "shared" as const,
        stream: "events" as const,
        kind: "note-set",
        agent: "tester",
        body: { text: "held" },
      },
    ];
    const admit = (deviceStateDir: string, storeId: string) =>
      admission.assertWriteAllowed(
        {
          root: s.e.storeRoot,
          storeId,
          partitions: new Set(["shared" as const]),
          device: "dev-a",
          deviceStateDir,
        },
        inputs,
      );
    const reset = () => {
      forgetMachineStateCache();
      resetFreezeMarkerCache();
    };

    // Only the configured store is frozen: a write to another store passes.
    const configuredMarker = join(s.local, MARKER_REL);
    writeMarker(configuredMarker, "@configured");
    reset();
    expect(() => admit(configuredDir, s.storeId)).toThrow(VaultFrozenError);
    expect(admit(otherDir, otherId)).toBe(true);

    // Only the other store is frozen: a write to it refuses, one to the configured store passes.
    rmSync(configuredMarker);
    writeMarker(join(otherDir, "migration", "local", MARKER_REL), "@other");
    reset();
    let caught: unknown;
    try {
      admit(otherDir, otherId);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(VaultFrozenError);
    expect((caught as VaultFrozenError).by).toBe("@other");
    expect(admit(configuredDir, s.storeId)).toBe(true);
  });
});

describe("the non-moving check of a vault refuses on every pending source the settling read adopts", () => {
  for (const source of SOURCES) {
    test(`a marker only in ${source.name}: refused, left in place, and settled above the door`, () => {
      const p = pending("o2b-freeze-pending-peek-", source);
      expect(() => assertStoreAppendNotFrozen(p.e.vault)).toThrow(VaultFrozenError);
      expect(existsSync(p.copy)).toBe(true);
      expect(existsSync(p.live)).toBe(false);
      // The settling check brings the same copy in and refuses as well.
      expect(() => assertStoreContentWrite(p.e.vault)).toThrow(VaultFrozenError);
      expect(existsSync(p.live)).toBe(true);
    });
  }

  test.skipIf(IS_WINDOWS)("a link that leads nowhere in a source holds back neither check", () => {
    const p = pending("o2b-freeze-pending-link-", SOURCES[1]!);
    rmSync(p.copy);
    symlinkSync(`${p.copy}.gone`, p.copy);
    // Settling moves no link, so `unfreeze` would never find this one.
    expect(() => assertStoreAppendNotFrozen(p.e.vault)).not.toThrow();
    expect(() => assertStoreContentWrite(p.e.vault)).not.toThrow();
  });

  test("with no pending copy and no live marker, neither check refuses", () => {
    switched("o2b-freeze-pending-none-");
    forgetMachineStateCache();
    resetFreezeMarkerCache();
    expect(() => assertStoreAppendNotFrozen(env!.vault)).not.toThrow();
    expect(() => assertStoreContentWrite(env!.vault)).not.toThrow();
  });
});

describe("the content writers above the door settle a backup-only marker and refuse", () => {
  const backup = SOURCES[0]!;

  test("the store-only content gate itself", () => {
    const p = pending("o2b-freeze-pending-gate-", backup);
    expect(() => assertStoreContentWrite(p.e.vault)).toThrow(VaultFrozenError);
    expect(existsSync(p.live)).toBe(true);
  });

  test("a settings commit to the store", () => {
    const p = pending("o2b-freeze-pending-settings-", backup);
    expect(() =>
      storeCommit(
        {
          configPath: defaultConfigPath(),
          vault: p.e.vault,
          authority: "human",
          agent: "@operator",
          forgetDreamOwnerCheck: () => {},
        },
        [],
      ),
    ).toThrow(VaultFrozenError);
    expect(existsSync(p.live)).toBe(true);
  });

  test("a schema mutation applied to the store", async () => {
    const p = pending("o2b-freeze-pending-schema-", backup);
    let caught: unknown;
    try {
      await applySchemaMutationsToStore(p.e.vault, [], {
        resolveAgentName: () => resolveAgentName(),
        platformDirsEnv: () => processDirsEnv(),
        actor: "@operator",
        now: new Date("2026-11-06T10:05:00Z"),
        next: (current) => current,
        configPath: defaultConfigPath(),
        writeSharedSettingEntries,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(VaultFrozenError);
    expect(existsSync(p.live)).toBe(true);
  });

  test("a lifecycle write", () => {
    const p = pending("o2b-freeze-pending-lifecycle-", backup);
    expect(() => assertLifecycleWrite(p.e.vault)).toThrow(VaultFrozenError);
    expect(existsSync(p.live)).toBe(true);
  });

  test("a lane page write", () => {
    const p = pending("o2b-freeze-pending-lane-", backup);
    expect(() => assertLaneWrite(p.e.vault)).toThrow(VaultFrozenError);
    expect(existsSync(p.live)).toBe(true);
  });
});

describe("a direct write settles a pending marker from every source and refuses before publication", () => {
  const change = { target: resolveSettingName("dream.candidate_threshold"), value: 7 };

  function commit(vault: string): void {
    storeCommit(
      {
        configPath: defaultConfigPath(),
        vault,
        authority: "human",
        agent: "@operator",
        forgetDreamOwnerCheck: () => {},
      },
      [change],
    );
  }

  /** Commit, and report what the commit threw. */
  function refusalOf(vault: string): unknown {
    let caught: unknown;
    try {
      commit(vault);
    } catch (err) {
      caught = err;
    }
    return caught;
  }

  test("a marker only in the migration backup: restored into place, so the backup keeps its copy", () => {
    const p = pending("o2b-freeze-pending-backup-direct-", SOURCES[0]!);
    expectRefusedSettled(refusalOf(p.e.vault), p.e, p.live);
    expect(existsSync(p.copy)).toBe(true);
  });

  // Every other source is adopted: the copy moves into place.
  for (const source of SOURCES.slice(1)) {
    test(`a marker only in ${source.name}`, () => {
      const p = pending("o2b-freeze-pending-direct-", source);
      expectRefusedSettled(refusalOf(p.e.vault), p.e, p.live);
      expect(existsSync(p.copy)).toBe(false);
    });
  }

  test("a marker waiting in the fresh-vault folder of all stores for a bare vault", () => {
    const e = makeStoreEnv("o2b-freeze-pending-bare-direct-", {
      dualWrite: false,
      legacyTree: false,
    });
    env = e;
    const storeId = configuredStoreId();
    if (storeId === null) throw new Error("the fixture store has no id");
    const copy = join(deviceStateDir(null), freshVaultRel(e.vault), MARKER_REL);
    const live = join(deviceStateDir(storeId), freshVaultRel(e.vault), MARKER_REL);
    writeMarker(copy, "@pending");
    forgetMachineStateCache();
    resetFreezeMarkerCache();
    expectRefusedSettled(refusalOf(e.vault), e, live);
    expect(existsSync(copy)).toBe(false);
  });
});
