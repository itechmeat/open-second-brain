/**
 * Property tests of the dream owner over generated histories with fixed
 * seeds: every step agrees with the model's fold, every history ends in
 * agreement once all is delivered, and each situation the invariants speak
 * of is reached often enough to mean something.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";

import { handoverHistory, ownerHistory, type Counters, type Situation } from "./histories.ts";

setDefaultTimeout(180_000);

const OWNER_HISTORIES = 48;
const OWNER_STEPS = 26;
const HANDOVER_HISTORIES = 40;
/** How many generated histories have to reach a situation. */
const REACHED = 10;

const seeds = (count: number): number[] => Array.from({ length: count }, (_, index) => index + 1);

/** Run each history on counters of its own, and count the histories that reached a situation. */
function reached(
  count: number,
  history: (seed: number, counters: Counters) => ReadonlyArray<unknown>,
): Counters {
  const total: Counters = new Map();
  for (const seed of seeds(count)) {
    const own: Counters = new Map();
    expect(history(seed, own)).toEqual([]);
    for (const situation of own.keys()) total.set(situation, (total.get(situation) ?? 0) + 1);
  }
  return total;
}

function missed(total: Counters, wanted: ReadonlyArray<Situation>): string[] {
  return wanted
    .map((situation) => [situation, total.get(situation) ?? 0] as const)
    .filter(([, times]) => times < REACHED)
    .map(([situation, times]) => `${situation}: ${times}`);
}

describe("dream owner properties", () => {
  test("generated owner histories agree with the model at every step and settle on one owner", () => {
    const total = reached(OWNER_HISTORIES, (seed, own) => ownerHistory(seed, OWNER_STEPS, own));
    expect(
      missed(total, [
        "one set received in two orders",
        "a repeated record",
        "first look after an own claim",
        "second look after an own claim",
        "gate after a forced claim",
        "gate after a request without an owner",
        "gate after a named release",
        "gate of an unbound brain",
        "gate over unreadable records",
        "fold changed before the recheck",
        "a superseded request",
        "a relinquishment with a request pending",
        "a forced take with a request pending",
        "a request ordered after the release",
        "a look that finds the lock held",
      ]),
    ).toEqual([]);
  });

  test("generated hand-overs run no window before what the release names has arrived", () => {
    const total = reached(HANDOVER_HISTORIES, handoverHistory);
    expect(
      missed(total, [
        "coverage missing",
        "admission missing",
        "offset short",
        "a forced take behind the newest coverage",
      ]),
    ).toEqual([]);
  });
});
