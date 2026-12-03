/**
 * The append of a write whose close names an answer of the same call
 * (change pulse-notices, design D4 rule 5): one append when no record
 * names an earlier one of the call, else the naming record after the
 * named one, with the id the store gave it.
 */
import { describe, expect, test } from "bun:test";

import { appendInOrder } from "../../../src/core/pulse/append-order.ts";
import type { PlannedRecord } from "../../../src/core/pulse/outcomes.ts";

const planned = (body: Record<string, unknown>): PlannedRecord => ({
  kind: "pulse-transition",
  body,
});

/** An append that gives each record the id `stored-<n>`, and keeps what it was handed. */
function store() {
  const calls: PlannedRecord[][] = [];
  let n = 0;
  return {
    calls,
    append: (records: ReadonlyArray<PlannedRecord>): string[] => {
      calls.push([...records]);
      return records.map(() => `stored-${(n += 1)}`);
    },
  };
}

describe("appendInOrder", () => {
  test("nothing planned appends nothing", () => {
    const s = store();
    appendInOrder([], [], s.append);
    expect(s.calls).toEqual([]);
  });

  test("records that name no record of the call are one append, as they are", () => {
    const records = [
      planned({ item: "i1", op: "edited" }),
      planned({ item: "i1", op: "closed", sees: "an-answer-of-the-store" }),
      planned({ item: "i2", op: "closed", sees: null }),
    ];
    const s = store();
    appendInOrder(records, ["w1", "w2", "w3"], s.append);
    expect(s.calls).toEqual([records]);
    expect(s.calls[0]![1]).toBe(records[1]!);
  });

  test("a close that names an answer of the call follows it in an append of its own, naming the stored id", () => {
    const records = [
      planned({ item: "i0", op: "edited" }),
      planned({ item: "i1", op: "answered", answer: "yes" }),
      planned({ item: "i1", op: "closed", sees: "w2" }),
      planned({ item: "i3", op: "edited" }),
    ];
    const s = store();
    appendInOrder(records, ["w1", "w2", "w3", "w4"], s.append);
    expect(s.calls).toEqual([
      [records[0]!, records[1]!],
      [planned({ item: "i1", op: "closed", sees: "stored-2" }), records[3]!],
    ]);
    // The planned record itself is not changed.
    expect(records[2]!.body["sees"]).toBe("w2");
  });

  test("two answers each followed by its close are appended in three steps", () => {
    const records = [
      planned({ item: "i1", op: "answered", answer: "yes" }),
      planned({ item: "i1", op: "closed", sees: "w1" }),
      planned({ item: "i2", op: "answered", answer: "no" }),
      planned({ item: "i2", op: "closed", sees: "w3" }),
    ];
    const s = store();
    appendInOrder(records, ["w1", "w2", "w3", "w4"], s.append);
    expect(s.calls.map((call) => call.map((r) => [r.body["op"], r.body["sees"] ?? null]))).toEqual([
      [["answered", null]],
      [
        ["closed", "stored-1"],
        ["answered", null],
      ],
      [["closed", "stored-3"]],
    ]);
  });

  test("a record never applied to the working copy has no id and names nothing", () => {
    const records = [
      planned({ item: "i1", op: "answered", answer: "yes" }),
      planned({ item: "i1", op: "closed", sees: "w1" }),
      { kind: "pulse-archive-2", body: { item: "i9", round: 1 } } as PlannedRecord,
    ];
    const s = store();
    appendInOrder(records, ["w1", "w2", null], s.append);
    expect(s.calls).toHaveLength(2);
    expect(s.calls[1]![0]!.body["sees"]).toBe("stored-1");
    expect(s.calls[1]![1]).toBe(records[2]!);
  });
});
