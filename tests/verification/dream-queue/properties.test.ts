/**
 * The generated properties of the late answer on a device: every drawn
 * history holds and every counted situation is reached by at least ten
 * histories with the fixed seed. A counter below the threshold fails although
 * no history failed, and an observation that breaks an invariant is told
 * apart.
 */
import { describe, expect, test } from "bun:test";

import {
  counterProblems,
  holds,
  INVARIANTS,
  PROPERTY_SEED,
  runProperty,
  SITUATION_THRESHOLD,
  SITUATIONS,
  type Seen,
} from "./properties.ts";

const APPLIED: Seen = {
  source: "there",
  work: "finished",
  itemPrivate: false,
  records: 1,
  notes: 1,
  notePrivate: false,
  noteFrom: "there",
  noteAt: "there",
  began: "there",
  pass: "done",
  up: true,
  stoppedAfterNote: false,
  onceShared: true,
  replaced: false,
  answeredSince: false,
};

describe("the generated properties of the late answer", () => {
  test("the seed and the threshold are fixed", () => {
    expect([PROPERTY_SEED, SITUATION_THRESHOLD]).toEqual([20261225, 10]);
  });

  test("each invariant tells a breaking observation apart", () => {
    for (const invariant of INVARIANTS) expect(holds(invariant, APPLIED)).toBe(true);
    expect(holds("applyFresh", { ...APPLIED, noteFrom: "gone" })).toBe(false);
    expect(holds("applyFresh", { ...APPLIED, noteAt: "gone" })).toBe(true);
    expect(holds("applyOnce", { ...APPLIED, records: 2 })).toBe(false);
    expect(holds("applyOnce", { ...APPLIED, notes: 0 })).toBe(false);
    expect(holds("applyOnce", { ...APPLIED, work: "accepted", records: 0 })).toBe(false);
    const unmet = { ...APPLIED, work: "accepted" as const, records: 0, answeredSince: true };
    expect(holds("applyOnce", unmet)).toBe(true);
    expect(holds("applyOnce", { ...APPLIED, work: "closed", records: 0 })).toBe(false);
    const asked = { ...APPLIED, work: "waiting" as const, records: 0, notes: 0 };
    expect(holds("applyOnce", asked)).toBe(false);
    expect(holds("applyOnce", { ...asked, replaced: true })).toBe(true);
    expect(holds("privateNote", { ...APPLIED, began: "private" })).toBe(false);
    expect(holds("privateNote", { ...APPLIED, began: "private", notePrivate: true })).toBe(true);
  });

  test("a generator that misses a situation fails its counter although no history failed", () => {
    const counts = Object.fromEntries(
      Object.keys(SITUATIONS.applyFresh).map((name) => [name, SITUATION_THRESHOLD]),
    );
    expect(counterProblems("applyFresh", counts)).toEqual([]);
    expect(counterProblems("applyFresh", { ...counts, removedBehindTheRead: 9 })).toEqual([
      "applyFresh: removedBehindTheRead reached in 9 histories, below 10",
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
