/**
 * Brain time helpers.
 */

import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { compactRunStamp, isoDate, isoSecond, relativeAge } from "../../src/core/paths/index.ts";
import * as pathsDoor from "../../src/core/paths/index.ts";
import { compactRunStampAt, isoDateAt, isoSecondAt } from "../../src/core/paths/index.ts";
import { lexCode } from "../helpers/source-lexer.ts";
import { SOURCE_SCAN_BUDGET_MS } from "../helpers/source-scan-timeout.ts";

// A test here reads the whole source tree; see tests/helpers/source-scan-timeout.ts.
setDefaultTimeout(SOURCE_SCAN_BUDGET_MS);

const now = new Date("2026-05-29T12:00:00Z");

const SRC = resolve(import.meta.dir, "..", "..", "src");

/** Every `.ts` module under `src/`, recursively. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (entry.name.endsWith(".ts")) out.push(path);
  }
  return out;
}

/** A `function <name>(` declaration, read off the code view only. */
function declarationSites(name: string): string[] {
  const probe = new RegExp(String.raw`\bfunction\s+${name}\s*\(`);
  return sourceFiles(SRC)
    .filter((path) => probe.test(lexCode(readFileSync(path, "utf8"))))
    .map((path) => relative(SRC, path))
    .toSorted();
}

describe("relativeAge", () => {
  test("formats recent gaps with compact labels", () => {
    expect(relativeAge("2026-05-29T11:59:30Z", now)).toBe("just now");
    expect(relativeAge("2026-05-29T11:57:00Z", now)).toBe("3m ago");
    expect(relativeAge("2026-05-29T09:00:00Z", now)).toBe("3h ago");
    expect(relativeAge("2026-05-24T12:00:00Z", now)).toBe("5d ago");
    expect(relativeAge("2026-05-08T12:00:00Z", now)).toBe("3w ago");
    expect(relativeAge("2026-02-28T12:00:00Z", now)).toBe("3mo ago");
  });

  test("does not report 0 years before the first full year", () => {
    expect(relativeAge("2025-06-03T12:00:00Z", now)).toBe("12mo ago");
    expect(relativeAge("2025-05-29T12:00:00Z", now)).toBe("1y ago");
  });

  test("omits invalid timestamps and clamps future timestamps", () => {
    expect(relativeAge("not-a-date", now)).toBe("");
    expect(relativeAge("2026-05-29T12:01:00Z", now)).toBe("just now");
  });
});

describe("isoSecond", () => {
  test("renders whole-second UTC and defaults to the current instant", () => {
    expect(isoSecond(new Date("2026-05-29T12:00:00.789Z"))).toBe("2026-05-29T12:00:00Z");
    expect(isoSecond()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  });

  test("agrees with the form that takes the observation time, for every instant a run may start at", () => {
    for (const text of [
      "2026-05-29T12:00:00Z",
      "2026-12-31T23:59:59.999Z",
      "1970-01-01T00:00:00.001Z",
    ]) {
      const at = new Date(text);
      expect(isoSecondAt({ nowMs: at.getTime() })).toBe(isoSecond(at));
    }
  });

  /**
   * a-label-is-not-a-boundary, U12: the secret-custody store carried its
   * own character-identical copy of this function. Two copies of a
   * timestamp format is how two timestamp formats begin - the copy took
   * no default argument, so it was already the narrower of the two - and
   * a duplicate is invisible in review at the site that has it. This
   * module owns the format, so this is where "and nowhere else" is
   * asserted; the population is read off `src/`, not remembered.
   */
  test("is the tree's only definition", () => {
    expect(declarationSites("isoSecond")).toEqual([join("core", "paths", "time.ts")]);
  });
});

test("the forms of a supplied instant equal the forms that take a date", () => {
  for (const nowMs of [0, 1, 999, Date.UTC(2024, 1, 29, 23, 59, 59, 999), Date.UTC(2026, 11, 31)]) {
    const date = new Date(nowMs);
    expect(isoSecondAt({ nowMs })).toBe(isoSecond(date));
    expect(isoDateAt({ nowMs })).toBe(isoDate(date));
    expect(compactRunStampAt({ nowMs })).toBe(compactRunStamp(date));
  }
});

describe("the default clock through the paths door", () => {
  test("the door hands out the bindings of the old path", () => {
    const door: Record<string, unknown> = { ...pathsDoor };
    expect(door["compactRunStamp"]).toBe(compactRunStamp);
    expect(door["isoDate"]).toBe(isoDate);
    expect(door["isoSecond"]).toBe(isoSecond);
    expect(door["relativeAge"]).toBe(relativeAge);
  });

  test("without an argument the current instant is used, and an invalid date gives what it gave", () => {
    const before = Date.now();
    const read = Date.parse(isoSecond());
    expect(read).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000);
    expect(read).toBeLessThanOrEqual(Date.now());
    const invalid = new Date(Number.NaN);
    expect(() => isoSecond(invalid)).toThrow(RangeError);
    expect(() => isoDate(invalid)).toThrow(RangeError);
    expect(compactRunStamp(invalid)).toBe("0NaN-NaN-NaN-NaNNaNNaN");
  });
});
