/**
 * A saved clock that is there and does not read as a clock refuses every
 * append of the door (design of `store-append-safety`, Decision 1): the
 * refusal is named, and the store and the device-local state keep their
 * bytes. Only a missing clock file counts as no clock.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  appendRecord,
  appendRecords,
  compareHlc,
  createStoreResources,
  openStore,
  parseHlc,
  readSavedClock,
  StoreClockDamagedError,
} from "../../../src/core/store-engine/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { initDoor, place, snapshot, STORE_A, writeContext, type Place } from "./fixtures.ts";

const mkTemp = tempDirs();
const LAST = Date.UTC(2026, 0, 15, 12, 0, 0);
const INPUT = {
  partition: "shared",
  stream: "events",
  kind: "note-set",
  agent: "tester",
  body: { text: "one" },
} as const;

/** What a clock file may hold that is no clock. */
const DAMAGED: ReadonlyArray<readonly [string, string]> = [
  ["empty", ""],
  ["cut", '{"hlc":"17684'],
  ["no object", "null"],
  ["of another shape", '{"clock":"5.0"}'],
  ["a stamp that is a number", '{"hlc":5}'],
  ["an invalid stamp", '{"hlc":"-5.0"}'],
  ["a stamp without a counter", '{"hlc":"1768478400000"}'],
];

function clockPath(where: Place): string {
  return join(where.storesStateDir, STORE_A, "clock", "dev-a.json");
}

/** Append through a handle and a resource object of its own, as a new process does. */
function appendFresh(where: Place, now: number, inputs: number = 1): string {
  const resources = createStoreResources();
  const handle = openStore(writeContext(where, { resources, now: () => now }));
  try {
    return inputs === 1
      ? appendRecord(handle, INPUT).record.hlc
      : appendRecords(
          handle,
          Array.from({ length: inputs }, () => INPUT),
        ).at(-1)!.record.hlc;
  } finally {
    handle.close();
    resources.close();
  }
}

function seeded(prefix: string): Place {
  const where = place(mkTemp, prefix);
  initDoor(where, { storeId: STORE_A });
  appendFresh(where, LAST);
  return where;
}

function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error("nothing was thrown");
}

describe("a damaged saved clock refuses an append", () => {
  for (const [what, text] of DAMAGED) {
    test(`a file that is ${what}, whatever the wall clock says`, () => {
      const where = seeded("o2b-door-clock-");
      writeFileSync(clockPath(where), text);
      const store = snapshot(where.root);
      const state = snapshot(where.storesStateDir);
      for (const now of [LAST - 60_000, LAST, LAST + 60_000]) {
        const err = thrownBy(() => appendFresh(where, now));
        expect(err).toBeInstanceOf(StoreClockDamagedError);
        expect((err as StoreClockDamagedError).name).toBe("StoreClockDamagedError");
        expect((err as StoreClockDamagedError).path).toBe(clockPath(where));
        expect((err as Error).message).toContain(clockPath(where));
        expect((err as Error).message).toContain("o2b store clock restore");
      }
      expect(snapshot(where.root)).toEqual(store);
      // No lock is left behind either: the state holds what it held.
      expect(snapshot(where.storesStateDir)).toEqual(state);
    });
  }

  test("a batch and a body that would go to a blob write nothing", () => {
    const where = seeded("o2b-door-clock-blob-");
    writeFileSync(clockPath(where), "{");
    const store = snapshot(where.root);
    expect(() => appendFresh(where, LAST, 3)).toThrow(StoreClockDamagedError);
    const resources = createStoreResources();
    const handle = openStore(writeContext(where, { resources, now: () => LAST }));
    try {
      const body = { text: "x".repeat(200_000) };
      expect(() => appendRecord(handle, { ...INPUT, body })).toThrow(StoreClockDamagedError);
    } finally {
      handle.close();
      resources.close();
    }
    expect(snapshot(where.root)).toEqual(store);
  });

  test("the same handle appends again once the file holds a clock", () => {
    const where = seeded("o2b-door-clock-again-");
    const good = readFileSync(clockPath(where), "utf8");
    const resources = createStoreResources();
    const handle = openStore(writeContext(where, { resources, now: () => LAST - 60_000 }));
    try {
      writeFileSync(clockPath(where), "{");
      expect(() => appendRecord(handle, INPUT)).toThrow(StoreClockDamagedError);
      writeFileSync(clockPath(where), good);
      const { record } = appendRecord(handle, INPUT);
      expect(compareHlc(parseHlc(record.hlc)!, { physical: LAST, counter: 0 })).toBeGreaterThan(0);
    } finally {
      handle.close();
      resources.close();
    }
  });
});

describe("what counts as no clock", () => {
  test("a missing file reads as none, and the append is stamped by the wall clock", () => {
    const where = seeded("o2b-door-clock-missing-");
    rmSync(clockPath(where));
    const state = join(where.storesStateDir, STORE_A);
    expect(readSavedClock(state, "dev-a")).toBeNull();
    expect(appendFresh(where, LAST + 5)).toBe(`${LAST + 5}.0`);
  });

  test("a folder in the file's place raises its own error, not the damaged clock's", () => {
    const where = seeded("o2b-door-clock-folder-");
    rmSync(clockPath(where));
    mkdirSync(clockPath(where));
    const err = thrownBy(() => readSavedClock(join(where.storesStateDir, STORE_A), "dev-a"));
    expect(err).not.toBeInstanceOf(StoreClockDamagedError);
    expect(typeof (err as NodeJS.ErrnoException).code).toBe("string");
  });
});

describe("the end of the counter and of the calendar", () => {
  const LARGEST = 9_999_999_999;
  const save = (where: Place, hlc: string): void => {
    writeFileSync(clockPath(where), JSON.stringify({ hlc }));
  };

  test("after the largest counter the clock goes to the next millisecond", () => {
    const where = seeded("o2b-door-counter-end-");
    save(where, `${LAST + 5}.${LARGEST}`);
    expect(appendFresh(where, LAST)).toBe(`${LAST + 6}.0`);
    expect(appendFresh(where, LAST)).toBe(`${LAST + 6}.1`);
  });

  test("a batch that crosses the largest counter is stamped in order, each stamp readable", () => {
    const where = seeded("o2b-door-counter-batch-");
    save(where, `${LAST + 5}.${LARGEST - 1}`);
    expect(appendFresh(where, LAST, 3)).toBe(`${LAST + 6}.1`);
    const saved = readSavedClock(join(where.storesStateDir, STORE_A), "dev-a");
    expect(saved).toEqual({ physical: LAST + 6, counter: 1 });
  });

  test("a stamp past the last year a shard is named by is neither saved nor written", () => {
    const where = seeded("o2b-door-year-end-");
    const before = snapshot(where.root);
    const saved = readFileSync(clockPath(where), "utf8");
    const pastEnd = Date.UTC(10_000, 0, 1);
    expect(() => appendFresh(where, pastEnd)).toThrow(/year 9999/);
    expect(snapshot(where.root)).toEqual(before);
    expect(readFileSync(clockPath(where), "utf8")).toBe(saved);
    save(where, `${pastEnd - 1}.${LARGEST}`);
    expect(() => appendFresh(where, LAST)).toThrow(/year 9999/);
    expect(snapshot(where.root)).toEqual(before);
  });

  test("a saved clock past that year is damaged", () => {
    const where = seeded("o2b-door-year-damaged-");
    save(where, `${Date.UTC(10_000, 0, 1)}.0`);
    expect(thrownBy(() => appendFresh(where, LAST))).toBeInstanceOf(StoreClockDamagedError);
  });
});
