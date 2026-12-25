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
} from "../../src/core/rules/confidence.ts";
import { DEFAULT_BRAIN_CONFIG } from "../../src/core/brain/policy/config-exports.ts";

const cfg = DEFAULT_BRAIN_CONFIG;
const NOW = new Date("2026-05-15T00:00:00Z");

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
  /** What a pass at `now` states about `rows`. */
  const stated = (rows: ReadonlyArray<EvidenceRow>, now = NOW): EvidenceFigures => {
    const count = (result: string): number => rows.filter((row) => row.result === result).length;
    const [applied, violated] = [count("applied"), count("violated")];
    const last = rows.at(-1)?.timestamp ?? null;
    const { value, band } = computeConfidence(applied, violated, last, cfg, now);
    return {
      applied_count: applied,
      violated_count: violated,
      last_evidence_at: last,
      confidence: band,
      confidence_value: Math.round(value * 10_000) / 10_000,
    };
  };

  test("nothing withheld leaves the stored figures as they are", () => {
    const rows = [use("01", "applied"), use("02", "violated")];
    const stored = stated(rows);
    expect(evidenceShown(stored, rows, cfg, false)).toBe(stored);
  });

  test("the figures are those of a pass that never saw the withheld uses", () => {
    const open = [use("01", "applied"), use("03", "applied"), use("05", "violated")];
    const withheld = [use("02", "applied", false), use("10", "applied", false)];
    const rows = [...open, ...withheld].toSorted((a, b) => a.timestamp.localeCompare(b.timestamp));
    const { confidence_value: value, ...rest } = evidenceShown(stated(rows), rows, cfg, false);
    const { confidence_value: expected, ...figures } = stated(open);
    expect(rest).toEqual(figures);
    expect(value).toBeCloseTo(expected!, 3);
  });

  test("a rule whose uses are all withheld was never used", () => {
    const rows = [use("01", "applied", false), use("02", "applied", false)];
    expect(evidenceShown(stated(rows), rows, cfg, false)).toEqual({
      applied_count: 0,
      violated_count: 0,
      last_evidence_at: null,
      confidence: "low",
      confidence_value: null,
    });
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
