/**
 * Promise 1 of the store engine (design Decision 6): only initialisation
 * creates identities. Inspection and the read-only open create nothing;
 * initialisation mints or completes with the held id and never a
 * replacement; the writable open refreshes an older format document only
 * and refuses an unusable device before refreshing anything; every
 * location input is refused lexically before disk access or id generation.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { shippedFormatDoc } from "../../../src/core/store/format-doc-text.ts";
import {
  HeldPartitionLostError,
  initStore,
  inspectStore,
  NoStoreError,
  openStore,
  openStoreReadOnly,
  StoreInitRefusal,
  StoreOpenError,
} from "../../../src/core/store-engine/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  initDoor,
  makeStore,
  markHeld,
  place,
  readContext,
  snapshot,
  STORE_A,
  STORE_B,
  writeContext,
} from "./fixtures.ts";

const mkTemp = tempDirs();
const BAD_ROOTS = [
  "relative/store",
  process.platform === "win32" ? "C:\\a\\..\\b" : "/a/../b",
  process.platform === "win32" ? "C:foo" : "C:foo",
  process.platform === "win32" ? "\\foo" : "\\foo",
];

function newerDoc(): string {
  return "<!-- open-second-brain-store-format: 999 -->\nnewer\n";
}
function olderDoc(): string {
  return "<!-- open-second-brain-store-format: 0 -->\nolder\n";
}

describe("inspection creates nothing", () => {
  test("a missing store inspects as null and writes nothing; the writable open refuses", () => {
    const where = place(mkTemp, "o2b-door-init-missing-");
    const before = snapshot(join(where.root, ".."));
    expect(inspectStore(where)).toBeNull();
    expect(() => openStore(writeContext(where))).toThrow(NoStoreError);
    expect(() => openStoreReadOnly(readContext(where))).toThrow(NoStoreError);
    expect(existsSync(where.root)).toBe(false);
    expect(snapshot(join(where.root, ".."))).toEqual(before);
  });
});

describe("initialisation", () => {
  test("creates both partitions by default, with format documents and held markers", () => {
    const where = place(mkTemp, "o2b-door-init-both-");
    const result = initDoor(where);
    expect(result.status).toBe("created");
    expect(result.created).toEqual(["shared", "private"]);
    expect(result.partitions).toEqual(["shared", "private"]);
    expect(result.storeId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    for (const dir of [where.root, join(where.root, "shared"), join(where.root, "private")]) {
      expect(readFileSync(join(dir, "FORMAT.md"), "utf8")).toBe(shippedFormatDoc());
    }
    const after = snapshot(where.storesStateDir);
    expect([...after.keys()].some((k) => k.startsWith("held-partitions/"))).toBe(true);
    expect(inspectStore(where)?.storeId).toBe(result.storeId);
  });

  test("completes a held store with its own id, never a replacement", () => {
    const where = place(mkTemp, "o2b-door-init-complete-");
    initDoor(where, { partitions: ["shared"], storeId: STORE_A });
    const ids = { calls: 0 };
    const done = initDoor(where, { partitions: ["shared", "private"] }, ids);
    expect(done.status).toBe("completed");
    expect(done.storeId).toBe(STORE_A);
    expect(done.created).toEqual(["private"]);
    // The candidate is drawn once and discarded: the held id prevails.
    expect(ids.calls).toBe(1);
  });

  test("a repeat init refuses as exists and writes nothing", () => {
    const where = place(mkTemp, "o2b-door-init-exists-");
    initDoor(where, { storeId: STORE_A });
    const before = snapshot(join(where.root, ".."));
    let caught: unknown;
    try {
      initDoor(where, { storeId: STORE_B });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(StoreInitRefusal);
    expect((caught as StoreInitRefusal).reason).toBe("exists");
    expect(snapshot(join(where.root, ".."))).toEqual(before);
  });

  test("mixed partition ids refuse as mixed; a corrupt identity refuses as corrupt", () => {
    const mixed = place(mkTemp, "o2b-door-init-mixed-");
    makeStore(mixed.root, STORE_A, ["shared"]);
    makeStore(mixed.root, STORE_B, ["private"]);
    expect(() => initDoor(mixed)).toThrow(StoreInitRefusal);
    try {
      initDoor(mixed);
    } catch (err) {
      expect((err as StoreInitRefusal).reason).toBe("mixed");
    }

    const corrupt = place(mkTemp, "o2b-door-init-corrupt-");
    mkdirSync(join(corrupt.root, "shared"), { recursive: true });
    writeFileSync(join(corrupt.root, "shared", "store.json"), "{ nope\n");
    try {
      initDoor(corrupt);
    } catch (err) {
      expect(err).toBeInstanceOf(StoreInitRefusal);
      expect((err as StoreInitRefusal).reason).toBe("corrupt");
      return;
    }
    throw new Error("init of a corrupt store did not refuse");
  });

  test("store files awaiting an identity refuse as partial, and no identity is created", () => {
    const where = place(mkTemp, "o2b-door-init-partial-");
    const shardDir = join(where.root, "shared", "events", "dev-a");
    mkdirSync(shardDir, { recursive: true });
    writeFileSync(join(shardDir, "2026-01.jsonl"), "{}\n");
    let caught: unknown;
    try {
      initDoor(where);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(StoreInitRefusal);
    expect((caught as StoreInitRefusal).reason).toBe("partial");
    expect(existsSync(join(where.root, "shared", "store.json"))).toBe(false);
    expect(existsSync(join(where.root, "private", "store.json"))).toBe(false);
  });

  test("an empty partition selection and a bad candidate refuse before disk access or id generation", () => {
    const where = place(mkTemp, "o2b-door-init-empty-");
    const before = snapshot(join(where.root, ".."));
    const ids = { calls: 0 };
    expect(() => initDoor(where, { partitions: [] }, ids)).toThrow(TypeError);
    expect(ids.calls).toBe(0);
    expect(() => initStore(where, { storeId: "nope", newStoreId: () => STORE_A })).toThrow(
      TypeError,
    );
    expect(() =>
      initStore(where, {
        newStoreId: () => {
          ids.calls += 1;
          return "nope";
        },
      }),
    ).toThrow(TypeError);
    expect(ids.calls).toBe(1);
    expect(snapshot(join(where.root, ".."))).toEqual(before);
  });
});

describe("the writable open", () => {
  test("refreshes an older format document only, in the root and each held partition", () => {
    const where = place(mkTemp, "o2b-door-open-format-");
    initDoor(where, { storeId: STORE_A });
    writeFileSync(join(where.root, "FORMAT.md"), olderDoc());
    writeFileSync(join(where.root, "shared", "FORMAT.md"), olderDoc());
    writeFileSync(join(where.root, "private", "FORMAT.md"), newerDoc());
    const handle = openStore(writeContext(where));
    try {
      expect(readFileSync(join(where.root, "FORMAT.md"), "utf8")).toBe(shippedFormatDoc());
      expect(readFileSync(join(where.root, "shared", "FORMAT.md"), "utf8")).toBe(
        shippedFormatDoc(),
      );
      expect(readFileSync(join(where.root, "private", "FORMAT.md"), "utf8")).toBe(newerDoc());
    } finally {
      handle.close();
    }
  });

  test("an unusable device refuses before any refresh", () => {
    const where = place(mkTemp, "o2b-door-open-device-");
    initDoor(where, { storeId: STORE_A });
    writeFileSync(join(where.root, "FORMAT.md"), olderDoc());
    const before = snapshot(join(where.root, ".."));
    expect(() => openStore(writeContext(where, { device: "dev_x" }))).toThrow(StoreOpenError);
    expect(snapshot(join(where.root, ".."))).toEqual(before);
  });

  test("a lost held partition refuses the writable open; a machine that never held it opens", () => {
    const where = place(mkTemp, "o2b-door-open-lost-");
    makeStore(where.root, STORE_A, ["shared"]);
    markHeld(where.storesStateDir, where.root, "private");
    expect(() => openStore(writeContext(where))).toThrow(HeldPartitionLostError);

    const fresh = place(mkTemp, "o2b-door-open-never-");
    makeStore(fresh.root, STORE_A, ["shared"]);
    const handle = openStore(writeContext(fresh));
    try {
      expect(handle.partitions.has("shared")).toBe(true);
    } finally {
      handle.close();
    }
  });
});

describe("a location is checked before callbacks, disk and id generation", () => {
  test("initStore, inspectStore and both opens refuse bad roots and state dirs", () => {
    const where = place(mkTemp, "o2b-door-init-loc-");
    initDoor(where, { storeId: STORE_A });
    const before = snapshot(join(where.root, ".."));
    let idCalls = 0;
    const newStoreId = () => {
      idCalls += 1;
      return STORE_B;
    };
    for (const bad of BAD_ROOTS) {
      expect(() =>
        initStore({ root: bad, storesStateDir: where.storesStateDir }, { newStoreId }),
      ).toThrow(TypeError);
      expect(() => initStore({ root: where.root, storesStateDir: bad }, { newStoreId })).toThrow(
        TypeError,
      );
      expect(() => inspectStore({ root: bad, storesStateDir: where.storesStateDir })).toThrow(
        TypeError,
      );
      expect(() => openStore({ ...writeContext(where), root: bad })).toThrow(TypeError);
      expect(() => openStore({ ...writeContext(where), storesStateDir: bad })).toThrow(TypeError);
      expect(() => openStoreReadOnly({ ...readContext(where), root: bad })).toThrow(TypeError);
    }
    // Windows drive-relative and current-drive forms are refused where the
    // platform judges them; on POSIX they are relative names, refused above.
    expect(idCalls).toBe(0);
    expect(snapshot(join(where.root, ".."))).toEqual(before);
  });
});
