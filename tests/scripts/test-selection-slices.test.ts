/**
 * Task 2.1 of the affected-tests change: slice counts and assignments
 * follow design section 3 exactly, are stable, cover each selected file
 * once per platform with no empty slice, and never decide the mode.
 */

import { describe, expect, test } from "bun:test";

import { planErrors, PLATFORM_SLICES } from "../../scripts/test-selection/plan.ts";
import { assignSlices, median, sliceCount, weights } from "../../scripts/test-selection/slices.ts";
import { fullPlan, planOf } from "../../scripts/test-selection/build.ts";

const inventory = Array.from(
  { length: 40 },
  (_, i) => `tests/area/f${String(i).padStart(2, "0")}.test.ts`,
);
const timings = (files: Record<string, unknown>): string => JSON.stringify({ version: 1, files });

function covered(slices: string[][]): string[] {
  return slices.flat().toSorted();
}

describe("weights", () => {
  test("measured entries round up, separators are normalized, the median fills the rest", () => {
    const w = weights(
      ["tests/a.test.ts", "tests/b.test.ts", "tests/c.test.ts", "tests/d.test.ts"],
      timings({ "tests\\a.test.ts": 10.2, "tests/b.test.ts": 3, "tests/c.test.ts": -1 }),
    );
    expect(w.get("tests/a.test.ts")).toBe(11);
    expect(w.get("tests/b.test.ts")).toBe(3);
    // Valid inventory weights 11 and 3: the middle pair averages 7.
    expect(w.get("tests/c.test.ts")).toBe(7);
    expect(w.get("tests/d.test.ts")).toBe(7);
  });

  test.each([
    ["absent", null],
    ["malformed", "{not json"],
    ["empty", timings({})],
    ["of the wrong shape", JSON.stringify([1, 2])],
  ])("%s timing data weighs every file 1 ms", (_name, text) => {
    expect([...weights(inventory, text).values()].every((w) => w === 1)).toBe(true);
  });

  test("the median rounds the average of the middle pair up", () => {
    expect(median([1, 2])).toBe(2);
    expect(median([1, 2, 9])).toBe(2);
    expect(median([4, 5, 6, 8])).toBe(6);
  });
});

describe("slice counts", () => {
  test.each([
    ["one file", 1, 5, 1000, 4, 1],
    ["a tiny share", 3, 30, 1000, 10, 1],
    ["half the weight", 20, 500, 1000, 4, 2],
    ["79 percent", 30, 790, 1000, 10, 8],
    ["80 percent", 30, 800, 1000, 10, 8],
    ["99 percent", 30, 990, 1000, 10, 10],
    ["fewer files than slices", 3, 990, 1000, 10, 3],
  ])("%s", (_name, files, subset, total, maximum, expected) => {
    expect(sliceCount(files, subset, total, maximum)).toBe(expected);
  });
});

describe("assignments", () => {
  const w = weights(
    inventory,
    timings(Object.fromEntries(inventory.map((path, i) => [path, (i % 7) + 1]))),
  );

  test("a single file gets one slice on each platform", () => {
    for (const platform of ["linux", "windows"] as const) {
      expect(assignSlices(platform, [inventory[3]!], w)).toEqual([[inventory[3]!]]);
    }
  });

  test("heaviest first to the least loaded slice, equal weights by path, ties to the lowest slice", () => {
    const equal = weights(inventory, null);
    // 32 of 40 equal files: ceil(32 * 4 / 40) = 4 slices, filled in path order, one at a time.
    const selected = inventory.slice(0, 32);
    const slices = assignSlices("linux", selected, equal);
    expect(slices).toHaveLength(4);
    expect(slices).toEqual([0, 1, 2, 3].map((k) => selected.filter((_, i) => i % 4 === k)));
    // Eight of them fit one slice: ceil(8 * 4 / 40) = 1.
    expect(assignSlices("linux", inventory.slice(0, 8), equal)).toHaveLength(1);
  });

  test("skewed weights balance by load and every file lands exactly once", () => {
    const skewed = new Map(inventory.map((path, i) => [path, i === 0 ? 1000 : 1]));
    const slices = assignSlices("windows", inventory, skewed);
    expect(slices.length).toBe(PLATFORM_SLICES.windows);
    expect(slices.every((slice) => slice.length > 0)).toBe(true);
    expect(covered(slices)).toEqual(inventory);
    expect(slices.find((slice) => slice.includes(inventory[0]!))).toEqual([inventory[0]!]);
  });

  test("the result does not depend on the order of the selection or the timings", () => {
    const selected = inventory.filter((_, i) => i % 3 === 0);
    const reversed = weights(
      inventory,
      timings(Object.fromEntries(inventory.map((path, i) => [path, (i % 7) + 1]).toReversed())),
    );
    for (const platform of ["linux", "windows"] as const) {
      expect(assignSlices(platform, selected.toReversed(), reversed)).toEqual(
        assignSlices(platform, selected, w),
      );
    }
  });
});

describe("weights never decide the mode", () => {
  const range = { base: "a".repeat(40), head: "b".repeat(40) };
  const selection = (selected: string[]) => ({
    mode: "affected" as const,
    reasons: [{ code: "tests" }],
    selected,
    mcpShared: { run: false, files: [], reasons: [] },
    macos: false,
    python: { run: false, reasons: [{ code: "test-sources-only" }] },
  });

  test.each([79, 80, 99])(
    "a proper subset carrying %i percent of the weight stays affected on both platforms",
    (percent) => {
      const heavy = inventory.slice(0, 4);
      const root = "/nonexistent-root";
      const plan = planOf(selection(heavy), range, inventory, root);
      expect(plan.mode).toBe("affected");
      expect(planErrors(plan)).toEqual([]);
      const weight = new Map(
        inventory.map((path) => [path, heavy.includes(path) ? percent * 9 : 100 - percent]),
      );
      for (const platform of ["linux", "windows"] as const) {
        expect(covered(assignSlices(platform, heavy, weight))).toEqual(heavy);
      }
    },
  );

  test("the whole inventory is a full plan without slices", () => {
    const plan = fullPlan(range, inventory, [], [{ code: "whole-inventory" }]);
    expect(plan.slices).toBeNull();
    expect(planErrors(plan)).toEqual([]);
  });

  test.each([
    ["a duplicate", (s: string[][]) => [[...s[0]!, s[0]![0]!], ...s.slice(1)]],
    ["a missing file", (s: string[][]) => [s[0]!.slice(1), ...s.slice(1)]],
    ["an empty slice", (s: string[][]) => [...s, []]],
  ])("plan validation rejects %s", (_name, mutate) => {
    const plan = planOf(selection(inventory.slice(0, 12)), range, inventory, "/nonexistent-root");
    const broken = {
      ...plan,
      slices: { linux: mutate(plan.slices!.linux), windows: plan.slices!.windows },
    };
    expect(planErrors(broken).length).toBeGreaterThan(0);
  });
});
