/**
 * The bounds table of `decisions.md` names every invariant of `checks.json`
 * and gives each the bound its checks run with, so a bound changes in both
 * places or in neither.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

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
      checks: Array<{ id: string; kind: string; name: string; maxSteps: number }>;
    };
    const bounds = boundsTable();
    const invariants = list.checks.filter((check) => check.kind === "invariant");
    expect([...bounds.keys()]).toEqual(invariants.map((check) => check.name));
    for (const check of list.checks) {
      const definition = invariants.find((entry) => entry.id === check.id.replace(/-\w+$/, ""));
      expect([check.id, check.maxSteps, bounds.get(definition!.name)]).toEqual([
        check.id,
        bounds.get(definition!.name),
        bounds.get(definition!.name),
      ]);
    }
  });
});
