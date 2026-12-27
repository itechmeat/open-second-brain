/**
 * The automatic removal of the legacy tree (release 2.0.1,
 * `src/core/store-migration/auto-removal.ts`): the setting beside
 * `auto_store_migration`, the cadence a start asks at, the one line a day
 * while a device of the cohort is still on the legacy layout, and the tree
 * leaving by itself once that device switched. The removal itself, its
 * archive and every refusal are `removal.ts`'s and tested there.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  AUTO_LEGACY_REMOVAL_ENV,
  AUTO_STORE_MIGRATION_ENV,
  autoLegacyRemovalSetting,
} from "../../../src/core/config.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { runMigration } from "./fixtures/migrate.ts";
import { migrateStore, runAutoLegacyRemoval } from "./fixtures/outcome.ts";
import {
  shouldStartAutoLegacyRemoval,
  takeAutoRemovalNotice,
} from "./fixtures/auto-removal-notice.ts";
import {
  AUTO_REMOVAL_REFUSED_RETRY_MS,
  AUTO_REMOVAL_RETRY_MS,
  autoRemovalNoticeFor,
  type AutoRemovalState,
} from "../../../src/core/store-migration/auto-removal-notice.ts";
import { autoMigrationStateDir } from "../../../src/core/store-migration/auto-state.ts";
import { migrationDir } from "../../../src/core/store-migration/journal.ts";
import {
  LEGACY_ARCHIVE_DIR,
  readRemovalInProgress,
  removeEmptyLegacyRoots,
} from "../../../src/core/store-migration/removal.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { makeFleet, type Fleet, type Machine } from "./fixtures/fleet.ts";
import { setSilenceDays } from "./fixtures/silence.ts";
import { migrationSite } from "../../helpers/store-migration-site.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const FAST = { settleMs: 0 } as const;
const HOUR = 60 * 60 * 1000;
const T0 = new Date("2026-11-24T09:00:00Z");
const at = (ms: number): Date => new Date(T0.getTime() + ms);
/** A moment `ms` after this machine's clock, the one store records carry. */
const after = (ms: number): Date => new Date(Date.now() + ms);

let fleet: Fleet | null = null;
let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = {
    [AUTO_STORE_MIGRATION_ENV]: process.env[AUTO_STORE_MIGRATION_ENV],
    [AUTO_LEGACY_REMOVAL_ENV]: process.env[AUTO_LEGACY_REMOVAL_ENV],
  };
  // The test preload turns the automatic migration off; these tests are
  // about what follows it, at its default.
  delete process.env[AUTO_STORE_MIGRATION_ENV];
  delete process.env[AUTO_LEGACY_REMOVAL_ENV];
});

afterEach(() => {
  fleet?.cleanup();
  fleet = null;
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function retire(machine: Machine, device: string): void {
  appendRecord(machine.store(), {
    partition: "shared",
    stream: "settings",
    kind: "device-retire",
    agent: "t",
    body: { authority: "human", device },
  });
}

describe("the auto_legacy_removal setting", () => {
  const cases: ReadonlyArray<{
    readonly config: string;
    readonly env?: Record<string, string>;
    readonly enabled: boolean;
  }> = [
    { config: "", enabled: true },
    { config: "auto_legacy_removal: false\n", enabled: false },
    { config: "auto_legacy_removal: maybe\n", enabled: false },
    { config: "auto_store_migration: false\n", enabled: false },
    { config: "auto_legacy_removal: on\n", enabled: true },
    { config: "", env: { [AUTO_LEGACY_REMOVAL_ENV]: "0" }, enabled: false },
    { config: "", env: { [AUTO_STORE_MIGRATION_ENV]: "off" }, enabled: false },
    {
      config: "auto_legacy_removal: false\n",
      env: { [AUTO_LEGACY_REMOVAL_ENV]: "1" },
      enabled: false,
    },
  ];
  for (const c of cases) {
    test(`${JSON.stringify(c.config)} ${JSON.stringify(c.env ?? {})} -> ${c.enabled ? "on" : "off"}`, () => {
      const dir = mkdtempSync(join(tmpdir(), "o2b-auto-removal-setting-"));
      try {
        const path = join(dir, "config.yaml");
        writeFileSync(path, c.config);
        Object.assign(process.env, c.env ?? {});
        expect(autoLegacyRemovalSetting(path).enabled).toBe(c.enabled);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});

describe("the session line", () => {
  const pending: AutoRemovalState = {
    at: T0.toISOString(),
    outcome: "pending",
    pending: [{ device: "dev-b", last_evidence: "2026-11-20T10:00:00.000Z" }],
  };

  test("names the device to update, once a day, while the tree is there", () => {
    const line = autoRemovalNoticeFor(pending, migrationSite(), T0, true);
    expect(line?.code).toBe("legacy_tree_waiting");
    expect(line?.message).toContain(
      "until device dev-b (last seen 2026-11-20) runs Open Second Brain 2.0",
    );
    expect(line?.message).toContain("the tree leaves by itself");
    const day = `${T0.getFullYear()}-${String(T0.getMonth() + 1).padStart(2, "0")}-${String(T0.getDate()).padStart(2, "0")}`;
    expect(
      autoRemovalNoticeFor({ ...pending, shown_day: day }, migrationSite(), T0, true),
    ).toBeNull();
    expect(
      autoRemovalNoticeFor({ ...pending, shown_day: day }, migrationSite(), at(24 * HOUR), true),
    ).not.toBeNull();
    expect(autoRemovalNoticeFor(pending, migrationSite(), T0, false)).toBeNull();
  });

  test("a wait names the folder an unfinished removal keeps replaced versions in", () => {
    const replaced = "/state/archive.replaced";
    for (const state of [pending, { ...pending, in_flight: true }]) {
      expect(autoRemovalNoticeFor(state, migrationSite(), T0, true)?.message).not.toContain(
        "replaced are kept",
      );
      expect(
        autoRemovalNoticeFor({ ...state, replaced }, migrationSite(), T0, true)?.message,
      ).toContain(replaced);
    }
  });

  test("a refusal names its reason and the manual command", () => {
    const line = autoRemovalNoticeFor(
      { at: T0.toISOString(), outcome: "refused", reason: "2 settings shard(s) cannot be read" },
      migrationSite(),
      T0,
      true,
    );
    expect(line?.severity).toBe("warning");
    expect(line?.message).toContain("2 settings shard(s) cannot be read");
    expect(line?.message).toContain("o2b brain migrate-store --remove-legacy");
  });

  test("a wait for records in flight names what holds it", () => {
    const line = autoRemovalNoticeFor(
      {
        at: T0.toISOString(),
        outcome: "pending",
        in_flight: true,
        pending: [{ device: "dev-b", last_evidence: null }],
        reason:
          "device dev-b switched on a release that did not record which records its migration " +
          "wrote; it records them at its first start on Open Second Brain 2.0.1 or later",
      },
      migrationSite(),
      T0,
      true,
    );
    expect(line?.message).toContain("until the records of device dev-b have arrived");
    expect(line?.message).toContain("What holds it: device dev-b switched on a release");
    expect(line?.message).toContain("2.0.1 or later");
  });

  test("a finished removal is said once", () => {
    const removed: AutoRemovalState = { at: T0.toISOString(), outcome: "removed", archive: "/a" };
    expect(autoRemovalNoticeFor(removed, migrationSite(), T0, false)?.code).toBe(
      "legacy_tree_removed",
    );
    expect(
      autoRemovalNoticeFor({ ...removed, shown_removed: true }, migrationSite(), T0, false),
    ).toBeNull();
  });

  test("a finished removal says how much it deleted, and a record without the numbers still reads", () => {
    const removed: AutoRemovalState = { at: T0.toISOString(), outcome: "removed", archive: "/a" };
    const said = (state: AutoRemovalState) =>
      autoRemovalNoticeFor(state, migrationSite(), T0, false)?.message;
    expect(said({ ...removed, deleted: 3, deleted_size: "12.5 MB" })).toContain(
      "(its archive is /a; it deleted 3 files or folders that can be built again, 12.5 MB)",
    );
    expect(said({ ...removed, deleted: 1, deleted_size: "300 B" })).toContain(
      "it deleted 1 file or folder that can be built again, 300 B)",
    );
    for (const state of [removed, { ...removed, deleted: 0, deleted_size: "0 B" }])
      expect(said(state)).toEndWith("(its archive is /a).");
  });

  test("the folder of the versions a move replaced is named, however long the reason is", () => {
    const replaced = "/state/legacy-archive/2026-11-08.replaced";
    for (const outcome of ["removed", "refused"] as const) {
      const state = { at: T0.toISOString(), outcome, reason: "r".repeat(300), replaced };
      expect(autoRemovalNoticeFor(state, migrationSite(), T0, true)?.message).toContain(replaced);
    }
  });
});

describe("a vault whose cohort is two machines", () => {
  test("the tree stays while one is on the legacy layout and leaves by itself once it switched", () => {
    fleet = makeFleet(["dev-a", "dev-b"]);
    const [a, b] = [fleet.machine("dev-a"), fleet.machine("dev-b")];
    a.use();
    expect(runMigration(a.vault, FAST).ok).toBe(true);
    // The silence rule off, so the fixture's fixed dates retire no one;
    // dev-c is a machine that is gone, retired by hand.
    setSilenceDays(a, 0);
    retire(a, "dev-c");

    expect(shouldStartAutoLegacyRemoval(a.vault, T0)).toBe(true);
    const waiting = runAutoLegacyRemoval(a.vault, { now: T0 });
    expect(waiting?.outcome).toBe("pending");
    expect(waiting?.pending?.map((d) => d.device)).toEqual(["dev-b"]);
    expect(existsSync(join(a.vault, "Brain"))).toBe(true);

    const line = takeAutoRemovalNotice(a.vault, T0);
    expect(line?.message).toContain("dev-b");
    expect(takeAutoRemovalNotice(a.vault, at(HOUR))).toBeNull();

    // A start asks again only once the retry interval has passed.
    expect(shouldStartAutoLegacyRemoval(a.vault, at(AUTO_REMOVAL_RETRY_MS - 1))).toBe(false);
    expect(shouldStartAutoLegacyRemoval(a.vault, at(AUTO_REMOVAL_RETRY_MS))).toBe(true);

    // dev-b updates and migrates; its switch reaches dev-a by sync.
    fleet.syncVaultFile("dev-a", "dev-b", "Brain/vault-id.json");
    fleet.syncStore("dev-a", "dev-b");
    b.use();
    expect(migrateStore(b.vault, FAST).ok).toBe(true);
    fleet.syncStore("dev-b", "dev-a");
    a.use();

    // What can be built again is deleted, not archived: the record and the line say how much.
    const cache = join(a.vault, ".open-second-brain", "inject-cache");
    mkdirSync(cache, { recursive: true });
    writeFileSync(join(cache, "digest.json"), Buffer.alloc(300_000, 1));
    const removed = runAutoLegacyRemoval(a.vault, { now: at(2 * HOUR) });
    expect(removed?.outcome).toBe("removed");
    expect(removed?.deleted).toBeGreaterThanOrEqual(1);
    expect(removed?.deleted_size).toMatch(/^[1-9][0-9.]* [KM]B$/);
    expect(existsSync(join(a.vault, "Brain"))).toBe(false);
    expect(existsSync(join(a.vault, ".open-second-brain"))).toBe(false);
    expect(shouldStartAutoLegacyRemoval(a.vault, at(4 * HOUR))).toBe(false);
    const gone = takeAutoRemovalNotice(a.vault, at(3 * HOUR));
    expect(gone?.code).toBe("legacy_tree_removed");
    expect(gone?.message).toMatch(
      new RegExp(`; it deleted ${removed?.deleted} files? .*, ${removed?.deleted_size}\\)`),
    );
    expect(takeAutoRemovalNotice(a.vault, at(3 * HOUR))).toBeNull();
  });

  test("an empty legacy root that sync left is removed while the cohort still waits", () => {
    fleet = makeFleet(["dev-a", "dev-b"]);
    const a = fleet.machine("dev-a");
    a.use();
    expect(runMigration(a.vault, FAST).ok).toBe(true);
    setSilenceDays(a, 0);
    retire(a, "dev-c");
    // Another machine's removal took the files and sync deleted them here,
    // leaving the folders; dev-b still counts as on the legacy layout.
    const emptyOfFiles = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) emptyOfFiles(path);
        else rmSync(path);
      }
    };
    emptyOfFiles(join(a.vault, "Brain"));
    mkdirSync(join(a.vault, "Brain", "log"), { recursive: true });
    rmSync(join(a.vault, ".open-second-brain"), { recursive: true, force: true });
    const state = runAutoLegacyRemoval(a.vault, { now: T0 });
    expect(state?.outcome).toBe("nothing");
    expect(existsSync(join(a.vault, "Brain"))).toBe(false);
    expect(shouldStartAutoLegacyRemoval(a.vault, at(2 * HOUR))).toBe(false);
  });

  test("a legacy root that still holds a file is not removed as empty", () => {
    const vault = mkdtempSync(join(tmpdir(), "o2b-empty-root-"));
    try {
      mkdirSync(join(vault, "Brain", "log"), { recursive: true });
      writeFileSync(join(vault, "Brain", "log", "kept.jsonl"), "{}\n");
      mkdirSync(join(vault, ".open-second-brain", "cache"), { recursive: true });
      expect(removeEmptyLegacyRoots(vault)).toEqual([".open-second-brain"]);
      expect(existsSync(join(vault, "Brain", "log", "kept.jsonl"))).toBe(true);
    } finally {
      rmSync(vault, { recursive: true, force: true });
    }
  });

  test("after another machine's removal, the leftovers go even though sync took a silent device's files", () => {
    fleet = makeFleet(["dev-a", "dev-b"]);
    const [a, b] = [fleet.machine("dev-a"), fleet.machine("dev-b")];
    a.use();
    expect(runMigration(a.vault, FAST).ok).toBe(true);
    fleet.syncVaultFile("dev-a", "dev-b", "Brain/vault-id.json");
    fleet.syncStore("dev-a", "dev-b");
    b.use();
    expect(migrateStore(b.vault, FAST).ok).toBe(true);
    fleet.syncStore("dev-b", "dev-a");
    // dev-c last wrote two months ago: dev-a's removal retires it by silence.
    a.use();
    setSilenceDays(a, 30);
    // The store records carry this machine's clock: the removals run after them.
    expect(runAutoLegacyRemoval(a.vault, { now: after(HOUR) })?.outcome).toBe("removed");
    fleet.syncStore("dev-a", "dev-b");
    // Sync has deleted dev-c's files on dev-b so far, not yet the rest.
    const dropDevice = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) dropDevice(path);
        else if (entry.name.includes(".dev-c.")) rmSync(path);
      }
    };
    dropDevice(join(b.vault, "Brain"));
    b.use();
    const state = runAutoLegacyRemoval(b.vault, { now: after(2 * HOUR) });
    expect(state?.outcome).toBe("removed");
    expect(existsSync(join(b.vault, "Brain"))).toBe(false);
  });

  test("a removal interrupted after it moved the tree is finished by the next attempt", () => {
    fleet = makeFleet(["dev-a"]);
    const a = fleet.machine("dev-a");
    a.use();
    expect(runMigration(a.vault, FAST).ok).toBe(true);
    setSilenceDays(a, 0);
    // The removal moved the roots out of the vault and died before its
    // final import: the journal and the archive are what it left.
    const archive = join(a.store().deviceStateDir, LEGACY_ARCHIVE_DIR, "2026-11-25T10-00-00-000Z");
    mkdirSync(archive, { recursive: true });
    renameSync(join(a.vault, "Brain"), join(archive, "Brain"));
    if (existsSync(join(a.vault, ".open-second-brain"))) {
      renameSync(join(a.vault, ".open-second-brain"), join(archive, ".open-second-brain"));
    }
    writeFileSync(
      join(migrationDir(a.store()), "removal.json"),
      `${JSON.stringify({ vault: a.vault, at: "2026-11-25T10:00:00.000Z", archive })}\n`,
    );
    // The vault holds no legacy root any more: the attempt must not stop
    // at "nothing", it must finish the removal that was interrupted.
    expect(existsSync(join(a.vault, "Brain"))).toBe(false);

    const state = runAutoLegacyRemoval(a.vault, { now: after(HOUR) });
    expect(state?.outcome).toBe("removed");
    expect(readRemovalInProgress(a.store())).toBeNull();
  });

  test("a folder an unfinished removal kept is carried on, a finished one's is not", () => {
    fleet = makeFleet(["dev-a", "dev-b"]);
    const a = fleet.machine("dev-a");
    a.use();
    expect(runMigration(a.vault, FAST).ok).toBe(true);
    setSilenceDays(a, 0);
    const dir = autoMigrationStateDir(a.vault, migrationSite());
    mkdirSync(dir, { recursive: true });
    const replaced = "/state/legacy-archive/2026-11-08.replaced";
    for (const [outcome, carried] of [
      ["refused", replaced],
      ["removed", undefined],
    ] as const) {
      const last = { at: T0.toISOString(), outcome, replaced };
      writeFileSync(join(dir, "legacy-removal.json"), JSON.stringify(last));
      const next = runAutoLegacyRemoval(a.vault, { now: T0 });
      expect(next).toMatchObject({ outcome: "pending" });
      expect(next?.replaced).toBe(carried);
    }
  });

  test("a lock a worker left without its claim is taken over, not waited on forever", () => {
    fleet = makeFleet(["dev-a"]);
    const a = fleet.machine("dev-a");
    a.use();
    // A worker that died between creating the lock and writing its claim.
    const state = autoMigrationStateDir(a.vault, migrationSite());
    mkdirSync(state, { recursive: true });
    writeFileSync(join(state, "legacy-removal.lock"), "");
    const attempt = runAutoLegacyRemoval(a.vault, { now: T0 });
    expect(attempt?.outcome).toBe("refused");
    expect(existsSync(join(state, "legacy-removal.lock"))).toBe(false);
  });

  test("a refusal waits a day, and the setting off never removes", () => {
    fleet = makeFleet(["dev-a"]);
    const a = fleet.machine("dev-a");
    a.use();
    // Not switched: the removal refuses.
    const refused = runAutoLegacyRemoval(a.vault, { now: T0 });
    expect(refused?.outcome).toBe("refused");
    expect(shouldStartAutoLegacyRemoval(a.vault, at(AUTO_REMOVAL_RETRY_MS))).toBe(false);
    expect(shouldStartAutoLegacyRemoval(a.vault, at(AUTO_REMOVAL_REFUSED_RETRY_MS))).toBe(true);
    process.env[AUTO_LEGACY_REMOVAL_ENV] = "false";
    // Off: a start asks only for this device's own migration cut, which the
    // other devices' removals wait for, at most once an hour until it is
    // recorded; the removal itself never runs.
    const off = at(AUTO_REMOVAL_REFUSED_RETRY_MS);
    expect(runAutoLegacyRemoval(a.vault, { now: off })).toBeNull();
    expect(
      shouldStartAutoLegacyRemoval(a.vault, at(AUTO_REMOVAL_REFUSED_RETRY_MS + HOUR / 2)),
    ).toBe(false);
    expect(existsSync(join(a.vault, "Brain"))).toBe(true);
  });
});
