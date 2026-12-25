/**
 * Numeric `confidence_value` — Wilson 95% lower bound × freshness
 * decay. Tests pin the formula at notable boundaries and confirm
 * the on-disk `_confidence_value` field round-trips through the
 * writer / parser / refresh pipeline.
 */

import { describe, expect, test } from "bun:test";

import {
  computeConfidence,
  type ConfidenceComputeResult,
  type EvidenceFigures,
  type EvidenceRow,
  evidenceShown,
  rebandConfidence,
} from "../../src/core/rules/confidence.ts";
import { DEFAULT_BRAIN_CONFIG } from "../../src/core/brain/policy/config-exports.ts";
import {
  OUTCOME_REGRESSION_MIN_FAILURES,
  OUTCOME_REGRESSION_PENALTY,
} from "../../src/core/brain/types.ts";

const cfg = DEFAULT_BRAIN_CONFIG;
const NOW = new Date("2026-05-15T00:00:00Z");
const LATER = new Date("2026-06-10T00:00:00Z");

function iso(d: string): string {
  return new Date(d).toISOString();
}

describe("computeConfidence — numeric value", () => {
  test("zero evidence → value 0 and band low", () => {
    const r: ConfidenceComputeResult = computeConfidence(0, 0, null, cfg, NOW);
    expect(r.value).toBe(0);
    expect(r.band).toBe("low");
  });

  test("Wilson lower bound shrinks as n grows from 1 → 100", () => {
    const tiny = computeConfidence(1, 0, iso("2026-05-15"), cfg, NOW).value;
    const huge = computeConfidence(100, 0, iso("2026-05-15"), cfg, NOW).value;
    // Wilson lower bound for p̂=1 monotonically increases toward 1
    // as n grows. The freshness=1 boundary makes the comparison
    // honest: identical age, identical pHat, only n changes.
    expect(huge).toBeGreaterThan(tiny);
  });

  test("freshness decays linearly to 0 at retire.stale_evidence_days", () => {
    const half = computeConfidence(10, 0, iso("2026-03-31"), cfg, NOW).value;
    const stale = computeConfidence(10, 0, iso("2026-02-14"), cfg, NOW).value;
    // 45 days vs 90 days at 90-day decay → 0.5x vs 0.0x freshness.
    expect(half).toBeGreaterThan(stale + 0.001);
  });

  test("rounded to 4 decimals for YAML stability", () => {
    const r = computeConfidence(7, 1, iso("2026-05-10"), cfg, NOW);
    // Multiply by 10000 must produce an integer (within JS float
    // tolerance) — the writer's rounding contract.
    expect(Math.round(r.value * 10000) / 10000).toBe(r.value);
  });

  test("applied=2, violated=0, fresh → low (Wilson ≈ 0.34, below medium_min)", () => {
    const r = computeConfidence(2, 0, iso("2026-05-15"), cfg, NOW);
    expect(r.band).toBe("low");
  });

  test("violated >= applied → low (Wilson collapses on noisy signal)", () => {
    const r = computeConfidence(5, 5, iso("2026-05-15"), cfg, NOW);
    expect(r.band).toBe("low");
  });

  test("applied=10, violated=0, fresh → medium (Wilson ≈ 0.72, below high_min)", () => {
    const r = computeConfidence(10, 0, iso("2026-05-15"), cfg, NOW);
    expect(r.band).toBe("medium");
  });

  test("applied=20, violated=0, fresh → high (Wilson ≈ 0.84, crosses high_min)", () => {
    const r = computeConfidence(20, 0, iso("2026-05-15"), cfg, NOW);
    expect(r.band).toBe("high");
  });

  test("applied=10, violated=0, stale → low (freshness collapses the value)", () => {
    // last evidence ~78 days ago — freshness multiplier near zero
    // but not past stale_evidence_days. Wilson ≈ 0.72 * freshness ≈
    // 0.13 yields value ≈ 0.10 — squarely in the low band.
    const r = computeConfidence(10, 0, iso("2026-02-26"), cfg, NOW);
    expect(r.band).toBe("low");
  });

  test("threshold tuning lifts the band on the same evidence", () => {
    // The same 9-applied / 0-violated / fresh pref reads as medium
    // under the default thresholds and high once we lower high_min.
    const r1 = computeConfidence(9, 0, iso("2026-05-15"), cfg, NOW);
    expect(r1.band).toBe("medium");
    const tunedCfg = {
      ...cfg,
      confidence: { ...cfg.confidence, high_min: 0.5, medium_min: 0.3 },
    };
    const r2 = computeConfidence(9, 0, iso("2026-05-15"), tunedCfg, NOW);
    expect(r2.band).toBe("high");
  });

  test("value is in [0, 1]", () => {
    const tries = [
      [1, 0, "2026-05-15"],
      [50, 50, "2026-05-15"],
      [0, 0, "2026-05-15"],
      [100, 0, "2026-05-15"],
      [10, 10, "2026-01-01"],
    ] as const;
    for (const [a, v, d] of tries) {
      const r = computeConfidence(a, v, iso(d), cfg, NOW);
      expect(r.value).toBeGreaterThanOrEqual(0);
      expect(r.value).toBeLessThanOrEqual(1);
    }
  });
});

describe("evidenceShown", () => {
  const use = (day: string, result: string, shown = true, outcome?: string): EvidenceRow => ({
    timestamp: `2026-05-${day}T00:00:00Z`,
    result,
    outcome,
    shown,
  });
  /** What a pass at `now` states about `rows`, by the penalty a rule whose uses failed pays. */
  const stated = (rows: ReadonlyArray<EvidenceRow>, now = NOW): EvidenceFigures => {
    const count = (result: string): number => rows.filter((row) => row.result === result).length;
    const ended = (outcome: string): number => rows.filter((row) => row.outcome === outcome).length;
    const [applied, violated] = [count("applied"), count("violated")];
    const last = rows.at(-1)?.timestamp ?? null;
    const { value: whole } = computeConfidence(applied, violated, last, cfg, now);
    const isFailing =
      ended("failure") >= OUTCOME_REGRESSION_MIN_FAILURES && ended("failure") > ended("success");
    const { value, band } = rebandConfidence(
      Math.round(whole * (isFailing ? OUTCOME_REGRESSION_PENALTY : 1) * 10_000) / 10_000,
      cfg,
    );
    return {
      applied_count: applied,
      violated_count: violated,
      last_evidence_at: last,
      confidence: band,
      confidence_value: value,
    };
  };
  const inOrder = (...rows: ReadonlyArray<EvidenceRow>): ReadonlyArray<EvidenceRow> =>
    rows.toSorted((a, b) => a.timestamp.localeCompare(b.timestamp));

  test("nothing withheld leaves the stored figures as they are", () => {
    const rows = [use("01", "applied"), use("02", "violated")];
    const stored = stated(rows);
    expect(evidenceShown(stored, rows, cfg, false)).toBe(stored);
  });

  const open = [use("01", "applied"), use("03", "applied"), use("05", "violated")];
  const failed = (day: string) => use(day, "applied", false, "failure");
  test.each([
    ["at once", [use("02", "applied", false), use("10", "applied", false)], NOW],
    ["weeks later", [use("02", "applied", false), use("10", "applied", false)], LATER],
    ["with the failures that lowered it", ["02", "04", "06"].map(failed), NOW],
  ])("the figures are those of a pass that never saw the withheld uses: %s", (_, withheld, now) => {
    const rows = inOrder(...open, ...withheld);
    const { confidence_value: value, ...rest } = evidenceShown(stated(rows, now), rows, cfg, false);
    const { confidence_value: expected, ...figures } = stated(open, now);
    expect(rest).toEqual(figures);
    expect(value).toBeCloseTo(expected!, 3);
  });

  // A pass gives a rule nobody used the value 0; a page older than the value has none.
  test.each([0, null])("a rule whose uses are all withheld was never used: %p", (value) => {
    const rows = [use("01", "applied", false), use("02", "applied", false)];
    const stored = stated(rows);
    const page =
      value === null ? { ...stored, confidence: "high", confidence_value: null } : stored;
    const unused = { applied_count: 0, violated_count: 0, last_evidence_at: null };
    // Also when the page counts a use more than the log still holds.
    for (const applied_count of [2, 3]) {
      const counted = { ...page, applied_count } as EvidenceFigures;
      expect(evidenceShown(counted, rows, cfg, false)).toEqual({
        ...unused,
        confidence: "low",
        confidence_value: value,
      });
    }
    // The store counts a use at once, the time and the confidence wait for the next pass.
    const since = [...rows, use("12", "applied")];
    const live = { ...page, applied_count: 3 } as EvidenceFigures;
    expect(evidenceShown(live, since, cfg, true)).toEqual({
      ...unused,
      applied_count: 1,
      confidence: "low",
      confidence_value: value,
    });
  });

  test("a page without a value shows no band its readable uses do not reach", () => {
    const withheld = Array.from({ length: 28 }, (_, n) =>
      use(String(n + 1).padStart(2, "0"), "applied", false),
    );
    const mixed = inOrder(use("01", "applied"), ...withheld);
    const high = { ...stated(mixed), confidence: "high", confidence_value: null } as const;
    expect(evidenceShown(high, mixed, cfg, false)).toMatchObject({
      confidence: "low",
      confidence_value: null,
    });
    // Nor a higher one than the page states, whatever those uses reach.
    const many = Array.from({ length: 9 }, () => use("14", "applied"));
    const rows = inOrder(use("13", "applied", false), ...many);
    const page = { ...stated(rows), confidence: "low", confidence_value: null } as const;
    expect(stated(many).confidence).toBe("medium");
    expect(evidenceShown(page, rows, cfg, false).confidence).toBe("low");
  });

  test("a withheld use after the last pass is taken off live counts alone", () => {
    const counted = [use("01", "applied"), use("02", "applied")];
    const rows = [...counted, use("12", "applied", false)];
    const stored = stated(counted);
    expect(evidenceShown(stored, rows, cfg, false)).toBe(stored);
    const live = { ...stored, applied_count: 3 };
    expect(evidenceShown(live, rows, cfg, true)).toEqual(stored);
  });
});
