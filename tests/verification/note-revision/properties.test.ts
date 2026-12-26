/**
 * The generated properties of the note revision model on two real writers:
 * every drawn history holds and every counted situation is reached by at
 * least ten histories with the fixed seed. A counter below the threshold
 * fails although no history failed, and an observation that breaks an
 * invariant is told apart.
 */
import { describe, expect, test } from "bun:test";

import { FRESH, type WriterSeen } from "./driver.ts";
import {
  counterProblems,
  holds,
  PROPERTY_SEED,
  runProperty,
  SITUATION_THRESHOLD,
  SITUATIONS,
  type Seen,
} from "./properties.ts";
import { INVARIANTS } from "./schedules.ts";

const APPLIED: WriterSeen = {
  ...FRESH,
  phase: "done",
  known: "base",
  names: true,
  answer: "applied",
  wrote: true,
  atLast: "base",
};
const seenWith = (first: Partial<WriterSeen>, second: WriterSeen = FRESH): Seen => ({
  page: "one",
  holder: 0,
  writers: { 1: { ...APPLIED, ...first }, 2: second },
  changedAside: false,
});

describe("the generated properties of the note revision model", () => {
  test("the seed and the threshold are fixed", () => {
    expect([PROPERTY_SEED, SITUATION_THRESHOLD]).toEqual([20261226, 10]);
  });

  test("each invariant tells a breaking observation apart", () => {
    for (const invariant of INVARIANTS) expect(holds(invariant, seenWith({}))).toBe(true);
    expect(holds("namedRevision", seenWith({ atLast: "own" }))).toBe(false);
    expect(holds("namedRevision", seenWith({ atLast: "own", names: false }))).toBe(true);
    // A writer that changed the page and has not answered counts as applied.
    expect(holds("namedRevision", seenWith({ atLast: "own", answer: null }))).toBe(false);

    const later: WriterSeen = { ...APPLIED, atLast: "one", afterOther: true };
    expect(holds("oneWinner", seenWith({}, later))).toBe(false);
    expect(holds("oneWinner", seenWith({}, { ...later, known: "own" }))).toBe(true);
    expect(holds("oneWinner", seenWith({}, { ...later, names: false }))).toBe(true);
    expect(holds("oneWinner", seenWith({}, { ...later, atLast: "base" }))).toBe(true);
    expect(holds("oneWinner", seenWith({ lost: "holding" }, later))).toBe(true);
    const refused: WriterSeen = { ...later, answer: "checksum_mismatch", wrote: false };
    expect(holds("oneWinner", seenWith({}, refused))).toBe(true);

    expect(holds("refusalKeeps", seenWith({}, refused))).toBe(true);
    expect(holds("refusalKeeps", seenWith({}, { ...refused, wrote: true }))).toBe(false);
    expect(holds("refusalKeeps", { ...seenWith({}), changedAside: true })).toBe(false);
  });

  test("a generator that misses a situation fails its counter although no history failed", () => {
    const counts = Object.fromEntries(
      Object.keys(SITUATIONS.oneWinner).map((name) => [name, SITUATION_THRESHOLD]),
    );
    expect(counterProblems("oneWinner", counts)).toEqual([]);
    expect(counterProblems("oneWinner", { ...counts, cameBack: 9 })).toEqual([
      "oneWinner: cameBack reached in 9 histories, below 10",
    ]);
  });

  for (const invariant of INVARIANTS) {
    test(`${invariant} holds and reaches every situation`, async () => {
      const counts = await runProperty(invariant);
      for (const name of Object.keys(SITUATIONS[invariant])) {
        expect([name, (counts[name] ?? 0) >= SITUATION_THRESHOLD]).toEqual([name, true]);
      }
    }, 300_000);
  }
});
