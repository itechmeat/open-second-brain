/**
 * Seeded fault proof for the capture outbox invariant oneLinePerEvent: a clean staged copy
 * passes the invariant's property, and a copy with each of its patches reports
 * the invariant's named wrong result.
 */
import { describe, expect, test } from "bun:test";

import { FAULT_CHILD_TIMEOUT_MS, faultsOf, patchOf, proveFault } from "./fault-runner.ts";
import { WRONG_RESULTS } from "./properties.ts";

describe("the seeded capture outbox faults for oneLinePerEvent", () => {
  test(
    "a clean staged copy passes",
    async () => {
      const { ok, message } = await proveFault("oneLinePerEvent", null);
      expect([ok, message]).toEqual([true, undefined]);
    },
    2 * FAULT_CHILD_TIMEOUT_MS,
  );

  for (const name of faultsOf("oneLinePerEvent")) {
    test(
      `${name} reports its wrong result`,
      async () => {
        const { ok, message, wrongResult } = await proveFault("oneLinePerEvent", patchOf(name));
        expect(message ?? "").toContain(WRONG_RESULTS.oneLinePerEvent);
        expect([ok, wrongResult]).toEqual([false, WRONG_RESULTS.oneLinePerEvent]);
      },
      2 * FAULT_CHILD_TIMEOUT_MS,
    );
  }
});
