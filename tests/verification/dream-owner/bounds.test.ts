/**
 * The bounds table of `decisions.md` names every invariant of `checks.json`
 * and gives each the bound its checks run with, so a bound changes in both
 * places or in neither.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { SCHEDULES } from "./schedules.ts";

const DIR = join(import.meta.dir, "..", "..", "..", "verification", "dream-owner");

/** The maxSteps column of the bounds table, by invariant definition. */
function boundsTable(): Map<string, number> {
  const bounds = new Map<string, number>();
  for (const line of readFileSync(join(DIR, "decisions.md"), "utf8").split(/\r?\n/)) {
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").map((cell) => cell.trim());
    const value = Number(cells[6]);
    if (Number.isInteger(value)) bounds.set(cells[1]!, value);
  }
  return bounds;
}

describe("the bounds of the dream owner", () => {
  test("the bounds table of decisions.md matches checks.json", () => {
    const list = JSON.parse(readFileSync(join(DIR, "checks.json"), "utf8")) as {
      checks: Array<{
        id: string;
        kind: string;
        file: string;
        name: string;
        maxSteps: number;
        guards?: string;
      }>;
    };
    const bounds = boundsTable();
    const invariants = list.checks.filter((check) => check.kind === "invariant");
    expect([...bounds.keys()]).toEqual(invariants.map((check) => check.name));
    for (const check of list.checks) {
      const definition = invariants.find((entry) => entry.id === (check.guards ?? check.id));
      expect([check.id, definition?.name]).toEqual([check.id, expect.any(String)]);
      expect([check.id, bounds.get(definition!.name)]).toEqual([check.id, check.maxSteps]);
    }
  });

  test("every schedule runs at the bound of its row's checks", () => {
    const list = JSON.parse(readFileSync(join(DIR, "checks.json"), "utf8")) as {
      checks: Array<{ id: string; file: string; maxSteps: number }>;
    };
    for (const schedule of SCHEDULES) {
      const rowChecks = list.checks.filter((check) => check.file === `rows/${schedule.row}.qnt`);
      expect([schedule.name, rowChecks.length > 0]).toEqual([schedule.name, true]);
      for (const check of rowChecks) {
        expect([schedule.name, check.id, schedule.maxSteps]).toEqual([
          schedule.name,
          check.id,
          check.maxSteps,
        ]);
      }
    }
  });
});
