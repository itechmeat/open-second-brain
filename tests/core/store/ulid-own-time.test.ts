/**
 * The time in a record's id: that of the machine that wrote it, also where
 * records of another machine took the clock of the store ahead of it.
 */
import { afterEach, expect, test } from "bun:test";

import { appendRecord } from "../../../src/core/store/appender.ts";
import { parseHlc } from "../../../src/core/store-engine/index.ts";
import { ulidTime } from "../../../src/core/store/ulid.ts";
import { ahead, endFleet, HOUR, switched } from "../store-migration/fixtures/left-files.ts";

afterEach(endFleet);

test("a record's id keeps the machine's own time where the clock of the store is ahead", () => {
  const a = switched();
  const write = () =>
    appendRecord(a.store(), {
      partition: "shared",
      stream: "events",
      kind: "lane-entry",
      agent: "tester",
      body: { authority: "agent", lane: "notes", entry: "terns", text: "They nest." },
    }).record;
  const stamp = (record: ReturnType<typeof write>): number => parseHlc(record.hlc)!.physical;

  const level = write();
  expect(ulidTime(level.id)).toBe(stamp(level));

  const early = ahead(5 * HOUR, write);
  expect(ulidTime(early.id)).toBe(stamp(early));

  const from = Date.now();
  const own = write();
  expect(stamp(own)).toBe(stamp(early));
  expect(ulidTime(own.id)).toBeGreaterThanOrEqual(from);
  expect(ulidTime(own.id)).toBeLessThanOrEqual(Date.now());
});
