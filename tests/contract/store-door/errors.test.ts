/**
 * Every error class the door exports is the one constructor both
 * interfaces throw and catch (design Decision 5, item 2): the legacy files
 * re-export it by name, so `instanceof`, the name discriminant and the
 * fields agree across the door and the old paths, and existing recovery
 * (`isLockBusy`, `refusedByBusyLock`) still recognises it.
 */
import { describe, expect, test } from "bun:test";

import * as door from "../../../src/core/store-engine/index.ts";
import * as appender from "../../../src/core/store/appender.ts";
import * as envelope from "../../../src/core/store/envelope.ts";
import * as localLock from "../../../src/core/store/local-lock.ts";
import * as safeFs from "../../../src/core/store/safe-fs.ts";
import * as storeInit from "../../../src/core/store/store-init.ts";
import * as storeOpen from "../../../src/core/store/store-open.ts";

/** Each door error class, the legacy file that re-exports it, and a way to make one. */
const CLASSES: ReadonlyArray<{
  readonly name: string;
  readonly legacy: Record<string, unknown>;
  readonly make: () => Error;
  readonly fields?: Readonly<Record<string, unknown>>;
}> = [
  { name: "StoreOpenError", legacy: storeOpen, make: () => new door.StoreOpenError("x") },
  {
    name: "NoStoreError",
    legacy: storeOpen,
    make: () => new door.NoStoreError("/r"),
    fields: { root: "/r" },
  },
  {
    name: "StoreIdentityError",
    legacy: storeOpen,
    make: () => new door.StoreIdentityError("bad"),
  },
  {
    name: "HeldPartitionLostError",
    legacy: storeOpen,
    make: () => new door.HeldPartitionLostError("/r", ["private"]),
    fields: { root: "/r", partitions: ["private"] },
  },
  {
    name: "LinkedVaultStoreFolderError",
    legacy: storeOpen,
    make: () => new door.LinkedVaultStoreFolderError("/v"),
    fields: { path: "/v" },
  },
  {
    name: "RelocatedStoreUnavailableError",
    legacy: storeOpen,
    make: () =>
      new door.RelocatedStoreUnavailableError("/old", {
        kind: "unavailable",
        to: "/new",
        found: "no brain store",
      }),
    fields: { root: "/old" },
  },
  {
    name: "StoreFormatError",
    legacy: storeOpen,
    make: () => new door.StoreFormatError("/r/shared/store.json", 2, null),
    fields: { path: "/r/shared/store.json", storeId: null },
  },
  {
    name: "StoreInitRefusal",
    legacy: storeInit,
    make: () => new door.StoreInitRefusal("exists", "there"),
    fields: { reason: "exists" },
  },
  {
    name: "PartitionUnavailableError",
    legacy: appender,
    make: () => new door.PartitionUnavailableError("private", "/r"),
    fields: { partition: "private" },
  },
  {
    name: "RecordTooLargeError",
    legacy: appender,
    make: () => new door.RecordTooLargeError(20_000),
  },
  {
    name: "LockBusyError",
    legacy: localLock,
    make: () => new door.LockBusyError("busy", "/l", "holder", null),
    fields: { code: "ELOCKED", path: "/l", holder: "holder" },
  },
  { name: "EnvelopeError", legacy: envelope, make: () => new door.EnvelopeError("bad") },
  {
    name: "StoreUnsafePathError",
    legacy: safeFs,
    make: () => new door.StoreUnsafePathError("/p", "is a link"),
    fields: { path: "/p" },
  },
];

describe("the door's error classes", () => {
  test("the list covers every error export of the door, the engine's own three aside", () => {
    const errors = Object.entries(door)
      .filter(([, value]) => typeof value === "function" && value.prototype instanceof Error)
      .map(([name]) => name)
      .toSorted();
    expect(errors).toEqual(
      [
        ...CLASSES.map((c) => c.name),
        "ReconciliationReportError",
        "StoreClockDamagedError",
        "StoreClosedError",
      ].toSorted(),
    );
  });

  for (const entry of CLASSES) {
    test(`${entry.name} is one constructor across the door and the legacy file`, () => {
      const doorClass = (door as Record<string, unknown>)[entry.name];
      expect(entry.legacy[entry.name]).toBe(doorClass);
      const error = entry.make();
      expect(error).toBeInstanceOf(entry.legacy[entry.name] as new (...args: never[]) => Error);
      expect(error.name).toBe(entry.name);
      for (const [field, value] of Object.entries(entry.fields ?? {})) {
        expect((error as unknown as Record<string, unknown>)[field]).toEqual(value);
      }
    });
  }

  test("a class of the same name and shape is told apart (the check discriminates)", () => {
    class NoStoreError extends Error {
      constructor(readonly root: string) {
        super(`no brain store at ${root}`);
        this.name = "NoStoreError";
      }
    }
    expect(NoStoreError).not.toBe(door.NoStoreError);
    expect(new NoStoreError("/r")).not.toBeInstanceOf(storeOpen.NoStoreError);
    expect(new door.NoStoreError("/r")).not.toBeInstanceOf(NoStoreError);
  });

  test("the open errors keep their hierarchy", () => {
    for (const name of [
      "NoStoreError",
      "StoreFormatError",
      "StoreIdentityError",
      "HeldPartitionLostError",
      "LinkedVaultStoreFolderError",
      "RelocatedStoreUnavailableError",
    ]) {
      const made = CLASSES.find((c) => c.name === name)!.make();
      expect(made).toBeInstanceOf(storeOpen.StoreOpenError);
    }
  });

  test("lock recovery still recognises a door LockBusyError, wrapped or not", () => {
    const busy = new door.LockBusyError("busy", "/l", null, null);
    expect(localLock.isLockBusy(busy)).toBe(true);
    expect(localLock.refusedByBusyLock(new Error("write failed", { cause: busy }))).toBe(true);
  });

  test("StoreClosedError is the engine's own and names what was closed", () => {
    const closed = new door.StoreClosedError("store handle");
    expect(closed.name).toBe("StoreClosedError");
    expect(closed.message).toContain("store handle");
    expect("StoreClosedError" in storeOpen).toBe(false);
  });

  test("StoreClockDamagedError names the file and the command that repairs it", () => {
    const damaged = new door.StoreClockDamagedError("/t/clock/dev-a.json");
    expect(damaged.name).toBe("StoreClockDamagedError");
    expect(damaged.path).toBe("/t/clock/dev-a.json");
    expect(damaged.message).toContain("/t/clock/dev-a.json");
    expect(damaged.message).toContain("o2b store clock restore");
  });
});
