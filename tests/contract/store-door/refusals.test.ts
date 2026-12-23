/**
 * The refusal matrix of the door, Part 1 (design Decision 7): every
 * refusal happens before any disk access and before the working directory
 * is consulted. Instrumented `node:fs` calls and `process.cwd` count what a
 * call touches; a positive control shows the instruments see the engine's
 * calls, and the bytes of the store are compared before and after.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { join } from "node:path";

import {
  createStoreResources,
  initStore,
  inspectStore,
  listShardFiles,
  listShards,
  openStoreReadOnly,
  PartitionUnavailableError,
  readShard,
  readShardFile,
  scanShard,
  scanShardFile,
  StoreClosedError,
} from "../../../src/core/store-engine/index.ts";
import { appendShard, line, makeStore, place, readContext, snapshot, STORE_A } from "./fixtures.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();

const WATCHED = [
  "lstatSync",
  "statSync",
  "readFileSync",
  "readdirSync",
  "openSync",
  "existsSync",
  "realpathSync",
  "readlinkSync",
] as const;

let restore: Array<() => void> = [];
afterEach(() => {
  for (const undo of restore.splice(0)) undo();
});

/** Count every watched `node:fs` call and every `process.cwd()` from now on. */
function instrument(): { readonly calls: () => number } {
  let calls = 0;
  for (const name of WATCHED) {
    const real = fs[name] as (...args: unknown[]) => unknown;
    const spy = spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
      calls += 1;
      return real(...args);
    }) as never);
    restore.push(() => spy.mockRestore());
  }
  const realCwd = process.cwd.bind(process);
  const cwd = spyOn(process, "cwd").mockImplementation(() => {
    calls += 1;
    return realCwd();
  });
  restore.push(() => cwd.mockRestore());
  return { calls: () => calls };
}

const windows = process.platform === "win32";
/** Paths every platform refuses: relative, a raw `..`, a `.` component. */
const BAD: ReadonlyArray<string> = [
  "relative/store",
  windows ? "C:\\a\\..\\b" : "/a/../b",
  windows ? "C:\\a\\.\\b" : "/a/./b",
  ...(windows ? ["C:foo", "\\foo", "\\\\server", "\\\\server\\"] : ["//a//b", "//", "/a//"]),
];

describe("a location is checked before any disk access", () => {
  const where = place(mkTemp, "o2b-door-refuse-");
  makeStore(where.root, STORE_A);

  test("the instruments see a valid inspection (positive control)", () => {
    const seen = instrument();
    expect(inspectStore(where)?.storeId).toBe(STORE_A);
    expect(seen.calls()).toBeGreaterThan(0);
  });

  for (const bad of BAD) {
    for (const field of ["root", "storesStateDir"] as const) {
      test(`inspectStore and openStoreReadOnly refuse ${field} ${JSON.stringify(bad)}`, () => {
        const before = snapshot(join(where.root, ".."));
        const seen = instrument();
        expect(() => inspectStore({ ...where, [field]: bad })).toThrow(TypeError);
        expect(() => openStoreReadOnly({ ...readContext(where), [field]: bad })).toThrow(TypeError);
        expect(seen.calls()).toBe(0);
        expect(snapshot(join(where.root, ".."))).toEqual(before);
      });
    }
  }

  for (const [what, options] of [
    ["is missing", {}],
    ["is missing and a store id is given", { storeId: STORE_A }],
    ["is no function", { newStoreId: STORE_A }],
  ] as const) {
    test(`initStore refuses an identifier source that ${what}`, () => {
      const fresh = place(mkTemp, "o2b-door-refuse-init-");
      const before = snapshot(join(fresh.root, ".."));
      const seen = instrument();
      expect(() => initStore(fresh, options as never)).toThrow("newStoreId must be a function");
      expect(seen.calls()).toBe(0);
      expect(snapshot(join(fresh.root, ".."))).toEqual(before);
    });
  }

  test("a given store id draws no identifier", () => {
    const fresh = place(mkTemp, "o2b-door-refuse-init-id-");
    let drawn = 0;
    const newStoreId = (): string => {
      drawn += 1;
      return STORE_A;
    };
    expect(initStore(fresh, { storeId: STORE_A, newStoreId }).storeId).toBe(STORE_A);
    expect(drawn).toBe(0);
  });

  test("a read-only open refuses a device and seen recording before any disk access", () => {
    const seen = instrument();
    expect(() => openStoreReadOnly({ ...readContext(where), device: "dev" } as never)).toThrow(
      TypeError,
    );
    expect(() => openStoreReadOnly({ ...readContext(where), recordSeen: true } as never)).toThrow(
      TypeError,
    );
    expect(seen.calls()).toBe(0);
  });

  test("a read-only open against closed resources is refused before any disk access", () => {
    const resources = createStoreResources();
    resources.close();
    const seen = instrument();
    expect(() => openStoreReadOnly(readContext(where, resources))).toThrow(StoreClosedError);
    expect(seen.calls()).toBe(0);
  });
});

describe("a handle refuses a partition it does not hold before any disk access", () => {
  const where = place(mkTemp, "o2b-door-unheld-");
  makeStore(where.root, STORE_A, ["shared"]);
  const rel = "events/dev-a/2026-01.jsonl";
  appendShard(
    where.root,
    "shared",
    rel,
    line({ device: "dev-a", physical: 1_767_225_600_000, id: 1 }),
  );
  appendShard(
    where.root,
    "private",
    rel,
    line({ device: "dev-a", physical: 1_767_225_600_000, id: 2 }),
  );

  test("all four reads of an unheld partition, contrasted with an empty held stream", () => {
    const handle = openStoreReadOnly(readContext(where));
    try {
      expect(handle.partitions.has("private")).toBe(false);
      expect(listShards(handle, "shared", { stream: "settings" })).toEqual([]);
      const seen = instrument();
      let handed = 0;
      expect(() => listShards(handle, "private", { stream: "events" })).toThrow(
        PartitionUnavailableError,
      );
      expect(() => readShard(handle, "private", rel)).toThrow(PartitionUnavailableError);
      expect(() =>
        scanShard(handle, "private", rel, {}, () => {
          handed += 1;
        }),
      ).toThrow(PartitionUnavailableError);
      expect(seen.calls()).toBe(0);
      expect(handed).toBe(0);
    } finally {
      handle.close();
    }
  });

  test("a mutated partition set confers no authority, and a listed key reads back", () => {
    const handle = openStoreReadOnly(readContext(where));
    try {
      (handle.partitions as Set<string>).add("private");
      expect(() => readShard(handle, "private", rel)).toThrow(PartitionUnavailableError);
      const [entry] = listShards(handle, "shared", { stream: "events" });
      expect(readShard(handle, "shared", entry!.rel).records.map((r) => r.record.id)).toHaveLength(
        1,
      );
    } finally {
      handle.close();
    }
  });

  test("a stream reference outside the store's streams is refused before any disk access", () => {
    const handle = openStoreReadOnly(readContext(where));
    try {
      const seen = instrument();
      for (const bad of [
        { stream: "../private/events" },
        { stream: "events", ledger: "pending" },
        { stream: "ledgers" },
      ]) {
        expect(() => listShards(handle, "shared", bad as never)).toThrow(TypeError);
        expect(() => listShardFiles(join(where.root, "shared"), bad as never)).toThrow(TypeError);
      }
      expect(seen.calls()).toBe(0);
      expect(listShards(handle, "shared", { stream: "ledgers", ledger: "Not A Ledger" })).toEqual(
        [],
      );
    } finally {
      handle.close();
    }
  });

  test("an absolute or parent-relative selector is refused", () => {
    const handle = openStoreReadOnly(readContext(where));
    try {
      for (const bad of [
        join(where.root, "shared", rel),
        `../private/${rel}`,
        "events/../x.jsonl",
      ]) {
        expect(() => readShard(handle, "shared", bad)).toThrow(TypeError);
      }
    } finally {
      handle.close();
    }
  });
});

describe("a path read is checked before any disk access", () => {
  const where = place(mkTemp, "o2b-door-path-");
  makeStore(where.root, STORE_A);
  const shard = appendShard(
    where.root,
    "shared",
    "events/dev-a/2026-01.jsonl",
    line({ device: "dev-a", physical: 1_767_225_600_000, id: 3 }),
  );
  const partitionRoot = join(where.root, "shared");

  for (const bad of BAD) {
    test(`path, partitionRoot and storesStateDir ${JSON.stringify(bad)} are refused`, () => {
      const seen = instrument();
      expect(() => readShardFile(bad)).toThrow(TypeError);
      expect(() => readShardFile(shard, { partitionRoot: bad })).toThrow(TypeError);
      expect(() => scanShardFile(shard, { storesStateDir: bad }, () => {})).toThrow(TypeError);
      expect(() => listShardFiles(bad, { stream: "events" })).toThrow(TypeError);
      expect(seen.calls()).toBe(0);
    });
  }

  test("persistent trust without a stores state directory, and closed resources, are refused", () => {
    const closed = createStoreResources();
    closed.close();
    const seen = instrument();
    expect(() =>
      readShardFile(shard, {
        partitionRoot,
        trust: { resources: createStoreResources(), prefixTrust: "persistent" },
      }),
    ).toThrow(TypeError);
    expect(() =>
      readShardFile(shard, { partitionRoot, trust: { resources: closed, prefixTrust: "once" } }),
    ).toThrow(StoreClosedError);
    expect(seen.calls()).toBe(0);
  });

  test("a read with and without trust returns the same records and diagnostics", () => {
    const resources = createStoreResources();
    const plain = readShardFile(shard, { partitionRoot });
    const trusted = readShardFile(shard, {
      partitionRoot,
      storesStateDir: where.storesStateDir,
      trust: { resources, prefixTrust: "once" },
    });
    expect(trusted).toEqual(plain);
    expect(plain.records).toHaveLength(1);
  });
});
