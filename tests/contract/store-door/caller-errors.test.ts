/**
 * What a function of the caller throws leaves a stream read of the door
 * as the same value, in both handle modes, and never turns into an
 * unreadable shard. A shard that is damaged stays a named gap.
 */
import { describe, expect, test } from "bun:test";

import {
  createStoreResources,
  openStore,
  openStoreReadOnly,
  readStreamRecords,
  type StreamReadOptions,
} from "../../../src/core/store-engine/index.ts";
import { GC_HINT_EVERY } from "../../../src/core/store-engine/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import {
  appendShard,
  blobLine,
  initDoor,
  line,
  place,
  readContext,
  snapshot,
  STORE_A,
  writeContext,
} from "./fixtures.ts";

const mkTemp = tempDirs();
const JAN = Date.UTC(2026, 0, 15, 12, 0, 0);
const REL = "events/dev-peer/2026-01.jsonl";
const EVENTS = { stream: "events" } as const;

type Mode = "read-only" | "read-write";
const MODES: ReadonlyArray<Mode> = ["read-only", "read-write"];

function store(prefix: string, lines: string) {
  const where = place(mkTemp, prefix);
  initDoor(where, { storeId: STORE_A });
  appendShard(where.root, "shared", REL, lines);
  return where;
}

function readWith(
  where: ReturnType<typeof store>,
  mode: Mode,
  options: StreamReadOptions,
  onGcHint?: () => void,
) {
  const resources = createStoreResources();
  const hint = onGcHint !== undefined ? { onGcHint } : {};
  const handle =
    mode === "read-only"
      ? openStoreReadOnly({ ...readContext(where, resources), ...hint })
      : openStore(writeContext(where, { resources, ...hint }));
  try {
    return readStreamRecords(handle, "shared", EVENTS, options);
  } finally {
    handle.close();
    resources.close();
  }
}

/** The value `fn` throws; fails when it returns. */
function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error("nothing was thrown");
}

const TWO = [1, 2].map((id) => line({ device: "dev-peer", physical: JAN + id, id })).join("");

for (const mode of MODES) {
  describe(`errors of the caller leave a ${mode} read unchanged`, () => {
    test("the filter", () => {
      const where = store("o2b-door-caller-keep-", TWO);
      const before = snapshot(where.root);
      const own = new Error("the filter's own");
      const keep = (): boolean => {
        throw own;
      };
      expect(thrownBy(() => readWith(where, mode, { keep }))).toBe(own);
      expect(snapshot(where.root)).toEqual(before);
    });

    test("the filter, for a record whose body has not arrived", () => {
      const pending = blobLine({ device: "dev-peer", physical: JAN, id: 3 });
      const where = store("o2b-door-caller-pending-", pending.line);
      const own = { reason: "no Error object" };
      const keep = (): boolean => {
        throw own;
      };
      expect(thrownBy(() => readWith(where, mode, { keep }))).toBe(own);
    });

    test("the checkpoint before a record", () => {
      const where = store("o2b-door-caller-checkpoint-", TWO);
      const own = new Error("out of time");
      let calls = 0;
      const checkpoint = (): void => {
        calls += 1;
        if (calls === 3) throw own;
      };
      expect(thrownBy(() => readWith(where, mode, { checkpoint }))).toBe(own);
      expect(calls).toBe(3);
    });

    test("the listing observer and the month test", () => {
      const where = store("o2b-door-caller-listing-", TWO);
      const own = new Error("the observer's own");
      const fail = (): never => {
        throw own;
      };
      expect(thrownBy(() => readWith(where, mode, { onListing: fail }))).toBe(own);
      expect(thrownBy(() => readWith(where, mode, { month: fail }))).toBe(own);
    });

    test("a damaged shard is still a named gap beside the records that read", () => {
      const where = store("o2b-door-caller-gap-", `${TWO}not a record\n${TWO}`);
      const read = readWith(where, mode, { keep: (record) => record.kind === "note-set" });
      expect(read.unreadable).toEqual([REL]);
      expect(read.records).toHaveLength(4);
    });
  });
}

test("the collection hint's error leaves the read at the row that raised it", () => {
  const lines = Array.from({ length: GC_HINT_EVERY + 1 }, (_, i) =>
    line({ device: "dev-peer", physical: JAN + i, id: 1000 + i }),
  ).join("");
  const where = store("o2b-door-caller-hint-", lines);
  const own = new Error("the hint's own");
  let kept = 0;
  const keep = (): boolean => {
    kept += 1;
    return true;
  };
  const read = () =>
    readWith(where, "read-only", { keep }, () => {
      throw own;
    });
  expect(thrownBy(read)).toBe(own);
  expect(kept).toBe(GC_HINT_EVERY - 1);
});
