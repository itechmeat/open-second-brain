/**
 * Fixed seed, counter threshold and property settings of the store
 * migration rows. The generated rows themselves run in the adjacent
 * `properties-rows-*.test.ts` files.
 */
import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  PROPERTY_RUNS,
  PROPERTY_SEED,
  requireSituations,
  SITUATION_THRESHOLD,
  SITUATIONS,
} from "./properties.ts";
import { SM_ROWS } from "./schedules.ts";
import { STORE_MIGRATION_DIR } from "./trace-files.ts";

describe("the store migration property settings", () => {
  test("the seed, the history counts and the situation threshold are fixed", () => {
    expect(PROPERTY_SEED).toBe(20261218);
    expect(PROPERTY_RUNS).toEqual({
      gateHeld: 24,
      oneRunnerPerVault: 24,
      backupBeforeImport: 24,
      importOnce: 24,
      laterMachineWaitsForCut: 80,
      removalAfterVerifiedCopy: 24,
      removalWaitsForCohort: 96,
      nothingLeavesUnkept: 48,
      lateLinesBeforeRemoval: 60,
      lateLinesOnce: 60,
      rollbackOnce: 24,
      rollbackRestoresWhole: 60,
    });
    expect(SITUATION_THRESHOLD).toBe(10);
  });

  test("every row counts the situations decisions.md lists for it", () => {
    const decisions = readFileSync(join(STORE_MIGRATION_DIR, "decisions.md"), "utf8");
    for (const row of SM_ROWS) {
      const listed = SITUATIONS[row].map((situation) => `\`${situation}\``).join(", ");
      expect(decisions).toMatch(new RegExp(`\\| \`${row}\` +\\| ${listed} +\\|`));
    }
  });

  test("a generator that misses a situation fails its counter although no history failed", () => {
    expect(() => requireSituations("gateHeld", { live: 24, dead: 0 })).toThrow(
      /gateHeld: the generator reached dead in 0 histories, below 10/,
    );
    expect(() => requireSituations("gateHeld", { live: 24, dead: 9 })).toThrow(
      /gateHeld: the generator reached dead in 9 histories, below 10/,
    );
  });

  test("a situation the generator never reached fails its counter", () => {
    expect(() =>
      requireSituations("laterMachineWaitsForCut", { cutPresent: 30, cutShort: 30 }),
    ).toThrow(/laterMachineWaitsForCut: the generator reached cutMissing in 0 histories, below 10/);
  });
});
