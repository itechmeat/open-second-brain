/**
 * Promise 2 of the store engine, as far as Part 1 names it: held
 * partitions and target identity constrain access. The same root is opened
 * by a machine that held a now missing partition and by one that never
 * did; one relocation is followed and a second, an unreadable marker or a
 * replaced destination is refused; a reserved vault folder that is a link
 * is refused. A root the open refuses can still be read by path, without
 * raising a floor, recording anything or changing a byte.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";

import {
  createStoreResources,
  HeldPartitionLostError,
  inspectStore,
  LinkedVaultStoreFolderError,
  listShardFiles,
  listShards,
  observedClockFloor,
  openStoreReadOnly,
  readShard,
  readShardFile,
  RelocatedStoreUnavailableError,
  scanShardFile,
  StoreOpenError,
  verifiedPrefixStats,
} from "../../../src/core/store-engine/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  appendShard,
  line,
  makeStore,
  markHeld,
  place,
  readContext,
  recordId,
  snapshot,
  STORE_A,
  STORE_B,
} from "./fixtures.ts";

const mkTemp = tempDirs();
const JAN = 1_767_225_600_000;
const REL = "events/dev-a/2026-01.jsonl";

function marker(root: string, to: string, storeId = STORE_A): void {
  writeFileSync(
    join(root, "relocated.json"),
    JSON.stringify({
      store_id: storeId,
      to,
      device: "dev-a",
      at: "2026-01-01T00:00:00Z",
      files: {},
    }),
  );
}

describe("a held partition that lost its identity", () => {
  const recording = place(mkTemp, "o2b-door-held-");
  const neverHeld = join(recording.storesStateDir, "..", "..", "other-state", "stores");
  makeStore(recording.root, STORE_A, ["shared"]);
  appendShard(recording.root, "shared", REL, line({ device: "dev-a", physical: JAN, id: 1 }));
  appendShard(recording.root, "private", REL, line({ device: "dev-a", physical: JAN, id: 2 }));
  markHeld(recording.storesStateDir, recording.root, "private");

  test("refuses the machine that recorded it and opens for one that never held it", () => {
    expect(() => inspectStore(recording)).toThrow(HeldPartitionLostError);
    expect(() => openStoreReadOnly(readContext(recording))).toThrow(HeldPartitionLostError);
    const other = { root: recording.root, storesStateDir: neverHeld };
    expect(inspectStore(other)?.partitions).toEqual(new Set(["shared"]));
    const handle = openStoreReadOnly(readContext(other));
    try {
      expect([...handle.partitions]).toEqual(["shared"]);
      expect(readShard(handle, "shared", REL).records).toHaveLength(1);
    } finally {
      handle.close();
    }
  });

  test("its shards are still read by path, raising no floor and changing nothing", () => {
    const before = snapshot(join(recording.root, ".."));
    const resources = createStoreResources();
    const partitionRoot = join(recording.root, "private");
    const entries = listShardFiles(partitionRoot, { stream: "events" });
    expect(entries.map((e) => e.rel)).toEqual([REL]);
    const read = readShardFile(entries[0]!.path, {
      partitionRoot,
      trust: { resources, prefixTrust: "once" },
    });
    let scanned = 0;
    scanShardFile(entries[0]!.path, { partitionRoot }, () => {
      scanned += 1;
    });
    expect(read.records.map((r) => r.record.device)).toEqual(["dev-a"]);
    expect(scanned).toBe(1);
    const store = { ...recording, storeId: STORE_A };
    expect(observedClockFloor(resources, store)).toBeNull();
    expect(snapshot(join(recording.root, ".."))).toEqual(before);
  });
});

describe("a root with mixed identities", () => {
  const where = place(mkTemp, "o2b-door-mixed-");
  makeStore(where.root, STORE_A, ["shared"]);
  makeStore(where.root, STORE_B, ["private"]);
  appendShard(
    where.root,
    "shared",
    REL,
    `${line({ device: "dev-a", physical: JAN, id: 3 })}{"v":1,\n`,
  );

  test("is refused by the open and still read by path with its diagnostics", () => {
    const before = snapshot(join(where.root, ".."));
    expect(() => openStoreReadOnly(readContext(where))).toThrow(StoreOpenError);
    const resources = createStoreResources();
    const [entry] = listShardFiles(join(where.root, "shared"), { stream: "events" });
    const read = readShardFile(entry!.path, { partitionRoot: join(where.root, "shared") });
    expect(read.records).toHaveLength(1);
    expect(read.pendingTailBytes).toBeGreaterThan(0);
    expect(verifiedPrefixStats(resources).verifiedLines).toBe(0);
    expect(snapshot(join(where.root, ".."))).toEqual(before);
  });
});

describe("a relocated store", () => {
  test("is followed one move, read where it went, and read by path where it was", () => {
    const base = mkTemp("o2b-door-moved-");
    const old = join(base, "old");
    const to = join(base, "new");
    const storesStateDir = join(base, "state", "stores");
    makeStore(old, STORE_A);
    makeStore(to, STORE_A);
    appendShard(old, "shared", REL, line({ device: "dev-a", physical: JAN, id: 4 }));
    appendShard(to, "shared", REL, line({ device: "dev-a", physical: JAN, id: 5 }));
    marker(old, to);
    expect(inspectStore({ root: old, storesStateDir })?.root).toBe(to);
    const handle = openStoreReadOnly(readContext({ root: old, storesStateDir }));
    try {
      expect(handle.root).toBe(to);
      expect(readShard(handle, "shared", REL).records[0]!.record.id).toBe(recordId(5));
    } finally {
      handle.close();
    }
    const byPath = readShardFile(join(old, "shared", ...REL.split("/")));
    expect(byPath.records[0]!.record.id).toBe(recordId(4));
  });

  test("an unreadable marker, a replaced destination and a second move are refused", () => {
    const base = mkTemp("o2b-door-refused-move-");
    const storesStateDir = join(base, "state", "stores");
    const unreadable = join(base, "unreadable");
    makeStore(unreadable, STORE_A);
    writeFileSync(join(unreadable, "relocated.json"), "{ not json");
    const replacedFrom = join(base, "replaced-from");
    const replacedTo = join(base, "replaced-to");
    makeStore(replacedFrom, STORE_A);
    makeStore(replacedTo, STORE_B);
    marker(replacedFrom, replacedTo);
    const first = join(base, "first");
    const second = join(base, "second");
    const third = join(base, "third");
    for (const root of [first, second, third]) makeStore(root, STORE_A);
    marker(first, second);
    marker(second, third);
    for (const root of [unreadable, replacedFrom, first]) {
      expect(() => inspectStore({ root, storesStateDir })).toThrow(RelocatedStoreUnavailableError);
      expect(() => openStoreReadOnly(readContext({ root, storesStateDir }))).toThrow(
        RelocatedStoreUnavailableError,
      );
    }
  });
  test("a marker whose destination is relative or not normalised is refused", () => {
    const base = mkTemp("o2b-door-lexical-move-");
    const storesStateDir = join(base, "state", "stores");
    const relative = join(base, "relative");
    const unnormalised = join(base, "unnormalised");
    makeStore(join(base, "new"), STORE_A);
    for (const root of [relative, unnormalised]) makeStore(root, STORE_A);
    marker(relative, "new");
    marker(unnormalised, `${relative}${sep}..${sep}new`);
    const cwd = process.cwd();
    process.chdir(base);
    try {
      for (const root of [relative, unnormalised]) {
        expect(() => inspectStore({ root, storesStateDir })).toThrow(
          RelocatedStoreUnavailableError,
        );
        expect(() => openStoreReadOnly(readContext({ root, storesStateDir }))).toThrow(
          RelocatedStoreUnavailableError,
        );
      }
    } finally {
      process.chdir(cwd);
    }
  });
});

describe.skipIf(process.platform === "win32")(
  "a reserved vault store folder that is a link",
  () => {
    test("is refused by name", () => {
      const base = mkTemp("o2b-door-linked-");
      const real = join(base, "elsewhere");
      makeStore(real, STORE_A);
      const vault = join(base, "vault");
      mkdirSync(vault);
      const reserved = join(vault, ".open-second-brain-store");
      symlinkSync(real, reserved);
      const storesStateDir = join(base, "state", "stores");
      expect(() => inspectStore({ root: reserved, storesStateDir })).toThrow(
        LinkedVaultStoreFolderError,
      );
    });

    test("is refused when named with a trailing separator, through an alias or a relocation", () => {
      const base = mkTemp("o2b-door-linked-trailing-");
      const real = join(base, "elsewhere");
      makeStore(real, STORE_A);
      const vault = join(base, "vault");
      mkdirSync(vault);
      const reserved = join(vault, ".open-second-brain-store");
      symlinkSync(real, reserved);
      const alias = join(base, "alias");
      symlinkSync(reserved, alias);
      const old = join(base, "old");
      makeStore(old, STORE_A);
      marker(old, `${reserved}${sep}`);
      const storesStateDir = join(base, "state", "stores");
      for (const root of [`${reserved}${sep}`, `${alias}${sep}`, old]) {
        expect(() => inspectStore({ root, storesStateDir })).toThrow(LinkedVaultStoreFolderError);
        expect(() => openStoreReadOnly(readContext({ root, storesStateDir }))).toThrow(
          LinkedVaultStoreFolderError,
        );
      }
    });
  },
);

describe("a read-only open of a store with an older format page", () => {
  test("lists peers and compactions in order and changes no byte when it reads and closes", () => {
    const where = place(mkTemp, "o2b-door-quiet-");
    makeStore(where.root, STORE_A);
    writeFileSync(
      join(where.root, "FORMAT.md"),
      "<!-- open-second-brain-store-format: 0 -->\nold\n",
    );
    for (const rel of [
      "events/dev-b/2026-01.jsonl",
      "events/dev-a/2026-01.c1.jsonl",
      "events/dev-a/2026-01.jsonl",
    ]) {
      const device = rel.split("/")[1]!;
      appendShard(where.root, "shared", rel, line({ device, physical: JAN, id: 6 }));
    }
    const before = snapshot(join(where.root, ".."));
    const handle = openStoreReadOnly(readContext(where, createStoreResources(), "persistent"));
    const listed = listShards(handle, "shared", { stream: "events" }).map((e) => e.rel);
    expect(listed).toEqual([
      "events/dev-a/2026-01.c1.jsonl",
      "events/dev-a/2026-01.jsonl",
      "events/dev-b/2026-01.jsonl",
    ]);
    for (const rel of listed) expect(readShard(handle, "shared", rel).records).toHaveLength(1);
    handle.close();
    handle.close();
    expect(snapshot(join(where.root, ".."))).toEqual(before);
  });
});
