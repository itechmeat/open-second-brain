/** Result lines of a test, written short. */
import type { FigureLine, QualityLine } from "../../benchmarks/lib/result.ts";

export const HASHES = {
  build: "00000000000000b0",
  seed: "00000000000000a1",
  check: "00000000000000c1",
};
export const CANDIDATE_BUILD = "00000000000000b1";

const buildOf = (arm: string): string => (arm === "candidate" ? CANDIDATE_BUILD : HASHES.build);

/** `rounds` lines of one arm, of which the first `passed` passed. */
export function rounds(
  arm: string,
  passed: number,
  count: number,
  fields: Partial<QualityLine> = {},
): QualityLine[] {
  return Array.from({ length: count }, (_, index) => ({
    dimension: "quality",
    id: "S1",
    part: "result",
    arm,
    host: "stand-in",
    model: "one",
    round: index + 1,
    sample: "first",
    class: "regression",
    pulse: false,
    verdict: index < passed ? "pass" : "fail",
    missed: index < passed ? [] : ["written"],
    note: "",
    ...HASHES,
    build: buildOf(arm),
    ...fields,
  }));
}

export const confirmation = (
  arm: string,
  passed: number,
  fields: Partial<QualityLine> = {},
): QualityLine[] => rounds(arm, passed, 20, { sample: "confirmation", ...fields });

export function figures(
  arm: string,
  values: readonly number[],
  fields: Partial<FigureLine> = {},
): FigureLine[] {
  return values.map((value, index) => ({
    dimension: "cost",
    id: "start-text",
    part: "main/startup",
    arm,
    host: "none",
    model: "none",
    round: index + 1,
    sample: "first",
    value,
    unit: "characters",
    ...HASHES,
    build: buildOf(arm),
    ...fields,
  }));
}
