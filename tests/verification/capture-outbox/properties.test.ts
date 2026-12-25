/**
 * The generated properties of the capture outbox model: every invariant holds
 * on the real outbox over the drawn histories, each situation it needs is
 * reached often enough, and facts that break an invariant are told apart.
 */
import { describe, expect, test } from "bun:test";

import {
  breaking,
  counterProblems,
  HISTORIES_PER_TEMPLATE,
  INVARIANTS,
  PROPERTY_SEED,
  runHistory,
  runProperty,
  SITUATION_THRESHOLD,
  SITUATIONS,
  type Facts,
} from "./properties.ts";
import type { EventName } from "./schedules.ts";

const NOWHERE = { place: "none", attempts: 0, lines: 0, pulse: false, gaps: false } as const;
const STORED = { place: "left", attempts: null, lines: 1, pulse: true, gaps: true } as const;

/** Nothing has happened but what `entries` and `rest` say. */
const factsOf = (
  entries: Partial<Record<EventName, Partial<Facts["entries"]["end"]>>>,
  rest: Partial<Facts> = {},
): Facts => ({
  entries: {
    end: { ...NOWHERE, ...entries.end },
    echo: { ...NOWHERE, ...entries.echo },
    resume: { ...NOWHERE, ...entries.resume },
    end2: { ...NOWHERE, ...entries.end2 },
  },
  facts: { end: true, echo: false, resume: true, end2: true },
  crashes: { end: 0, echo: 0, resume: 0, end2: 0 },
  resumed: false,
  endedRunning: false,
  ...rest,
});

describe("the capture outbox properties", () => {
  test("the seed, the number of histories and the threshold are fixed", () => {
    expect([PROPERTY_SEED, HISTORIES_PER_TEMPLATE, SITUATION_THRESHOLD]).toEqual([
      20261225, 20, 10,
    ]);
  });

  test("noEventLost: an event that left has its fact and a line, which may be the other firing's", () => {
    const left = { end: STORED, echo: { ...STORED, lines: 0 } };
    expect(breaking("noEventLost", factsOf(left))).toEqual([]);
    const noFact = { end: false, echo: false, resume: true, end2: true };
    expect(breaking("noEventLost", factsOf(left, { facts: noFact }))).toEqual(["end", "echo"]);
    expect(breaking("noEventLost", factsOf({ end2: { ...STORED, lines: 0 } }))).toEqual(["end2"]);
    expect(breaking("noEventLost", factsOf({ end2: { place: "waiting" } }))).toEqual([]);
  });

  test("oneLinePerEvent: two lines of one event or of the two firings", () => {
    expect(breaking("oneLinePerEvent", factsOf({ end: STORED, end2: STORED }))).toEqual([]);
    expect(breaking("oneLinePerEvent", factsOf({ resume: { lines: 2 } }))).toEqual(["resume"]);
    expect(breaking("oneLinePerEvent", factsOf({ end: STORED, echo: STORED }))).toEqual([
      "end",
      "echo",
    ]);
  });

  test("refusalParksNothing: an event parked before its third crash", () => {
    const parked = { resume: { place: "parked" } };
    const after = (resume: number) => ({ crashes: { end: 0, echo: 0, resume, end2: 0 } });
    expect(breaking("refusalParksNothing", factsOf(parked, after(3)))).toEqual([]);
    expect(breaking("refusalParksNothing", factsOf(parked, after(2)))).toEqual(["resume"]);
  });

  test("endPartsRun: an end without its gaps, or without its pulse part while nothing was resumed", () => {
    const noPulse = { ...STORED, pulse: false };
    expect(breaking("endPartsRun", factsOf({ end: STORED, resume: noPulse }))).toEqual([]);
    expect(breaking("endPartsRun", factsOf({ end: { ...STORED, gaps: false } }))).toEqual(["end"]);
    expect(breaking("endPartsRun", factsOf({ end: noPulse }))).toEqual(["end"]);
    expect(breaking("endPartsRun", factsOf({ end: noPulse }, { resumed: true }))).toEqual([]);
    expect(breaking("endPartsRun", factsOf({ end2: noPulse }, { resumed: true }))).toEqual([
      "end2",
    ]);
  });

  test("runningSessionKept: a pulse part that ran behind the start of the resumed session", () => {
    expect(breaking("runningSessionKept", factsOf({ end: STORED }, { resumed: true }))).toEqual([]);
    expect(breaking("runningSessionKept", factsOf({}, { endedRunning: true }))).toEqual(["resume"]);
  });

  for (const invariant of INVARIANTS) {
    test(`${invariant} holds, and its histories reach every situation`, async () => {
      const counts = await runProperty(invariant);
      expect(counterProblems(invariant, counts)).toEqual([]);
    }, 240_000);

    test(`${invariant}: a situation one history below the threshold is reported`, () => {
      const enough = Object.fromEntries(
        SITUATIONS[invariant].map((name) => [name, SITUATION_THRESHOLD]),
      );
      expect(counterProblems(invariant, enough)).toEqual([]);
      const [first] = SITUATIONS[invariant];
      const short = { ...enough, [first!]: SITUATION_THRESHOLD - 1 };
      expect(counterProblems(invariant, short)).toHaveLength(1);
      expect(counterProblems(invariant, {})).toHaveLength(SITUATIONS[invariant].length);
    });
  }

  test("a history without a refusal, a crash or a second end reaches no situation", async () => {
    const calm = { initial: "fresh", before: [], after: [], drawn: [0] };
    const reached = await runHistory("noEventLost", calm, async (world) => {
      await world.write("end");
      await world.drain();
    });
    expect([...reached]).toEqual([]);
  }, 60_000);
});
