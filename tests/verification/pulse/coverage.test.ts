/**
 * The generators of the pulse properties reach every counted situation
 * (task 4.1): both sides of each row's pair, its witness situation and its
 * additional cases, each by at least the threshold of histories, counted
 * once per history. The same assertion fails for a generator that cannot
 * reach the situation.
 */
import { describe, expect, test } from "bun:test";

import { PULSE_ROWS } from "./matrix.ts";
import {
  SITUATIONS,
  WITNESS_SIDE,
  coverageProblems,
  historyArb,
  situationCounts,
} from "./properties.ts";

describe("the situations the pulse generators reach", () => {
  for (const row of PULSE_ROWS) {
    test(`${row} reaches both sides of its pair, its witness situation and its additional cases`, async () => {
      const counts = await situationCounts(row);
      expect(Object.keys(counts)).toEqual(
        expect.arrayContaining(["left", "right", WITNESS_SIDE[row]]),
      );
      expect(coverageProblems(row, counts)).toEqual([]);
    });

    test(`${row}: a generator unable to reach a situation fails the same assertion`, async () => {
      for (const [name, reached] of Object.entries(SITUATIONS[row])) {
        const restricted = historyArb(row).filter((h) => !reached(h));
        // oxlint-disable-next-line no-await-in-loop -- samples are drawn one at a time.
        const problems = coverageProblems(row, await situationCounts(row, restricted));
        expect(problems).toContain(`${row}: ${name} reached by 0 histories, fewer than 10`);
      }
    });
  }
});
