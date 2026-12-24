/**
 * The generated property of every pulse row holds on the real fold
 * (task 4.1): histories with fresh ids, clock gaps and arrival orders, each
 * envelope built with `buildRecord` and checked by `verifyEnvelope`, the
 * row's relation checked at every prefix. A violation is reproduced from
 * the seed and path fast-check reports, with the row's named wrong result.
 */
import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";

import { openPulse, type PulseFold } from "../../../src/core/pulse/index.ts";
import { isUlid } from "../../../src/core/store-engine/index.ts";
import { checkProperty } from "../../helpers/check-property.ts";
import { DEVICE } from "./dictionary.ts";
import { PULSE_ROWS, WRONG_RESULTS } from "./matrix.ts";
import { PROPERTY_RUNS, PROPERTY_SEED, historyArb, rowProperty } from "./properties.ts";
import type { Fold } from "./replay.ts";

const { foldPulse } = await openPulse().fold();

const RUNS = { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS };

/** The message of what a failed property threw. */
const messageOf = (error: unknown): string | null =>
  error instanceof Error ? error.message : null;
const DEVICES: ReadonlySet<string> = new Set(Object.values(DEVICE));

/** The real fold, keeping the details a later edit clears: the defect of `fieldMerge`. */
const keepsClearedDetails: Fold = (input, options): PulseFold => {
  const records = [...input];
  const fold = foldPulse(records, options);
  const extra = records.some(
    (r) => (r.body["fields"] as Record<string, unknown> | undefined)?.["details"] === "Extra",
  );
  return {
    ...fold,
    items: new Map(
      [...fold.items].map(([id, item]) => [
        id,
        extra && item.stored.details === null
          ? { ...item, stored: { ...item.stored, details: "Extra" } }
          : item,
      ]),
    ),
  };
};

describe("the generated properties of the pulse rows", () => {
  for (const row of PULSE_ROWS) {
    test(`${row} holds on foldPulse`, async () => {
      await fc.assert(rowProperty(row, foldPulse), RUNS);
    });
  }

  test("every generated envelope has a lowercase device and fresh, distinct ids", async () => {
    for (const row of PULSE_ROWS) {
      // oxlint-disable-next-line no-await-in-loop -- samples are drawn one at a time.
      for (const h of await fc.sample(historyArb(row), { seed: PROPERTY_SEED, numRuns: 20 })) {
        const inputs = Object.values(h.inputs);
        expect(inputs.every((i) => DEVICES.has(i.device) && isUlid(i.id))).toBe(true);
        expect(new Set(inputs.map((i) => i.id)).size).toBe(inputs.length);
      }
    }
  });

  test("a violation names the row's wrong result and is reproduced from the reported seed and path", async () => {
    const first = await checkProperty(rowProperty("fieldMerge", keepsClearedDetails), RUNS);
    expect(first.failed).toBe(true);
    expect(messageOf(first.errorInstance)).toStartWith(WRONG_RESULTS.fieldMerge);
    const again = await checkProperty(rowProperty("fieldMerge", keepsClearedDetails), {
      seed: first.seed,
      path: first.counterexamplePath!,
      endOnFailure: true,
    });
    expect(again.failed).toBe(true);
    expect(again.counterexample).toEqual(first.counterexample);
    expect(messageOf(again.errorInstance)).toBe(messageOf(first.errorInstance));
    const [shrunk] = first.counterexample!;
    expect(shrunk.variant).toBe("clear");
    expect(shrunk.deliveries[0]!.toSorted()).toEqual(["U", "V"]);
  });
});
