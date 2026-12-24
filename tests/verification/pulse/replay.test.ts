/**
 * Replay of the kept pulse traces against the real fold (task 3.3): every
 * reader at every state of every trace agrees with `foldPulse`, the fold
 * receives exactly the planned inputs, a fold that is wrong in one mapped
 * value at one prefix is named at that prefix, and an envelope that fails
 * `verifyEnvelope` never reaches the fold.
 */
import { describe, expect, test } from "bun:test";

import { openPulse, type FoldedItem, type PulseFold } from "../../../src/core/pulse/index.ts";
import { EnvelopeError } from "../../../src/core/store-engine/index.ts";
import {
  InvalidEnvelopeError,
  envelopeOf,
  ITEM_IDS,
  verified,
  type InputSpec,
} from "./dictionary.ts";
import { callProblems, plannedCalls, replayTrace, type Fold, type FoldCall } from "./replay.ts";
import { KEPT_DIR, readTraces, type Trace } from "./traces.ts";

const { foldPulse } = await openPulse().fold();

const KEPT = readTraces(KEPT_DIR);
const trace = (name: string): Trace => {
  const found = KEPT.get(name);
  if (found === undefined) throw new Error(`no kept trace ${name}`);
  return found;
};
const X = ITEM_IDS["X"]!;
/** An item id no record of the model names. */
const EXTRA_ITEM = "01KE0000000000000000000009";

/** A fold that must not be reached. */
const never: Fold = () => {
  throw new Error("the fold was called");
};

/** The real fold, with `change` applied to its result at fold call `at` only. */
function faultyAt(at: number, change: (fold: PulseFold) => PulseFold): Fold {
  let call = -1;
  return (input, options) => {
    call += 1;
    const fold = foldPulse(input, options);
    return call === at ? change(fold) : fold;
  };
}

/** `fold` with item X replaced by `change(X)`. */
const withX = (fold: PulseFold, change: (item: FoldedItem) => FoldedItem): PulseFold => ({
  ...fold,
  items: new Map([...fold.items].map(([id, item]) => [id, id === X ? change(item) : item])),
});

describe("replay of the kept traces", () => {
  test("every reader at every state of every trace agrees with foldPulse, on exactly the planned calls", () => {
    expect(KEPT.size).toBeGreaterThan(0);
    for (const [name, kept] of KEPT) {
      const recorded: FoldCall[] = [];
      expect([name, replayTrace(kept, foldPulse, (call) => recorded.push(call))]).toEqual([
        name,
        [],
      ]);
      expect([name, callProblems(plannedCalls(kept), recorded)]).toEqual([name, []]);
    }
  });

  test("a delivery repeated is folded twice and the answer still appears once", () => {
    const repeated = trace("oncePerId-right");
    const last = plannedCalls(repeated).at(-1)!;
    expect(last.ids.filter((id) => id === repeated.inputs["P"]!.id)).toHaveLength(2);
    expect(replayTrace(repeated)).toEqual([]);
  });

  const faults: ReadonlyArray<
    readonly [string, string, number, (fold: PulseFold) => PulseFold, string]
  > = [
    [
      "one wrong mapped value",
      "fieldMerge-right",
      2,
      (f) => withX(f, (i) => ({ ...i, stored: { ...i.stored, summary: "Red" } })),
      `.items.${X}.stored.summary expected "Blue", got "Red"`,
    ],
    [
      "an extra item",
      "closeRank-left",
      1,
      (f) => ({
        ...f,
        items: new Map([...f.items, [EXTRA_ITEM, { ...f.items.get(X)!, id: EXTRA_ITEM }]]),
      }),
      `.items.${EXTRA_ITEM} expected absent`,
    ],
    [
      "reversed answers",
      "afterAnswer-right",
      3,
      (f) => withX(f, (i) => ({ ...i, answers: i.answers.toReversed() })),
      `.items.${X}.answers[0].`,
    ],
    [
      "a repeated rejection",
      "latestSeen-left",
      3,
      (f) => ({ ...f, rejected: [...f.rejected, ...f.rejected] }),
      ".rejected[1] expected absent",
    ],
    [
      "an absent null",
      "fieldMerge-right",
      2,
      (f) =>
        withX(f, (i) => {
          const { details: _d, ...rest } = i.stored;
          return { ...i, stored: rest as FoldedItem["stored"] };
        }),
      `.items.${X}.stored.details expected null, got absent`,
    ],
    [
      "a wrong initial state",
      "closeRank-left",
      0,
      (f) => withX(f, (i) => ({ ...i, state: "answered" })),
      `.items.${X}.state expected "open", got "answered"`,
    ],
    [
      "an invalid waiting value",
      "shownShape-left",
      1,
      (f) => withX(f, (i) => ({ ...i, fields: { ...i.fields, waiting: "blocked" } })),
      `.items.${X}.fields.waiting expected "continuing", got "blocked"`,
    ],
  ];
  for (const [what, name, at, change, message] of faults) {
    test(`names ${what} at its first prefix, though the next one agrees`, () => {
      const problems = replayTrace(trace(name), faultyAt(at, change));
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(`trace ${name}, state ${at} (`);
      expect(problems[0]).toContain(message);
    });
  }

  test("a missing prefix, a reordered input, a lost repeat and a changed time are told apart", () => {
    const planned = plannedCalls(trace("oncePerId-right"));
    const last = planned.at(-1)!;
    const swap = [...last.ids];
    [swap[3], swap[4]] = [swap[4]!, swap[3]!];
    const cases: ReadonlyArray<readonly [FoldCall[], string]> = [
      [planned.filter((_c, i) => i !== 1), "state 1, reader 1: the fold call 1 is for trace"],
      [[...planned.slice(0, -1), { ...last, ids: swap }], "in another order"],
      [
        [...planned.slice(0, -1), { ...last, ids: [...new Set(last.ids)] }],
        `received ${last.ids.length - 1} envelopes, expected ${last.ids.length}`,
      ],
      [
        [...planned.slice(0, -1), { ...last, now: last.now + 1 }],
        `ran at ${last.now + 1}, expected ${last.now}`,
      ],
      [planned.slice(0, -1), "the fold was not called for this prefix"],
    ];
    for (const [recorded, message] of cases) {
      expect(callProblems(planned, recorded).join("\n")).toContain(message);
    }
  });
});

describe("envelopes that fail verification", () => {
  const kept = trace("closeRank-left");
  const withInput = (symbol: string, change: (input: InputSpec) => InputSpec): Trace => ({
    ...kept,
    inputs: { ...kept.inputs, [symbol]: change(kept.inputs[symbol]!) },
  });

  test("an uppercase device id is refused before the fold", () => {
    const upper = withInput("D", (i) => ({ ...i, device: i.device.toUpperCase() }));
    expect(() => envelopeOf(upper.inputs["D"]!)).toThrow(EnvelopeError);
    expect(() => replayTrace(upper, never)).toThrow(EnvelopeError);
  });

  test("a body that does not match its checksum is refused before the fold", () => {
    const record = envelopeOf(kept.inputs["D"]!);
    const tampered = { ...record, body: { ...record.body, answer: "Changed" } };
    expect(() => verified(tampered)).toThrow(InvalidEnvelopeError);
    expect(() => verified(tampered)).toThrow("checksum mismatch");
    expect(verified(record)).toBe(record);
  });

  test("an invalid record id is refused before the fold", () => {
    const bad = withInput("F", (i) => ({ ...i, id: "not-a-ulid" }));
    expect(() => replayTrace(bad, never)).toThrow(EnvelopeError);
  });
});
