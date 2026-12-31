/** The words of a comparison, with the limits of what it can show. */
import {
  namer,
  type CheckVerdict,
  type Comparison,
  type FigureVerdict,
  type OneSided,
} from "./compare.ts";
import { NO_HOST } from "./result.ts";
import { FIRST_ROUNDS, type Count } from "./rule.ts";
import { exactTest, falseAlarmChance, lossChance } from "./statistics.ts";

const count = ({ passed, rounds }: Count): string => `${passed} of ${rounds}`;
const chance = (value: number): string => (value > 0.99 ? "above 0.99" : value.toFixed(2));

/** The chance that a candidate right at `rate` passes the whole first sample. */
const unseen = (rate: number): string => (rate ** FIRST_ROUNDS).toFixed(3);

/** What the verdict of one check can and cannot show. */
function limits({ status, pulse, base, candidate }: CheckVerdict): string {
  if (status === "not measured" || status === "not comparable" || status === "base fails") {
    return "";
  }
  if (status === "loss" || status === "unconfirmed loss" || status === "not reached") {
    const alarm = pulse ? `, false alarm ${chance(falseAlarmChance(0.975, pulse))} at 97.5 %` : "";
    return `p ${exactTest(base, candidate).toFixed(3)}${alarm}`;
  }
  if (status === "passed" && candidate.rounds === FIRST_ROUNDS) {
    return (
      `a collapse is excluded, a loss of a quarter is not: a candidate right 50 % of the time ` +
      `passes so with ${unseen(0.5)}, one right 75 % with ${unseen(0.75)}`
    );
  }
  return `a candidate right 90 % of the time is caught with ${chance(lossChance(0.9, pulse))}, 70 % with ${chance(lossChance(0.7, pulse))}`;
}

const brokenOff = ({ broken }: CheckVerdict): string =>
  broken.base + broken.candidate === 0
    ? ""
    : `rounds that broke off: base ${broken.base}, candidate ${broken.candidate}`;

const checkLine = (one: CheckVerdict, name: string): string =>
  [
    `  ${name}${one.pulse ? " (pulse)" : ""}: ${one.status}`,
    `base ${count(one.base)}, candidate ${count(one.candidate)}`,
    one.why,
    brokenOff(one),
    limits(one),
  ]
    .filter(Boolean)
    .join("; ");

const percent = (change: number | null): string =>
  change === null ? "new" : `${change > 0 ? "+" : ""}${change} %`;

/** Fewer is better for every unit, and ranges that meet show no difference. */
const isWorse = ({ base, candidate, apart }: FigureVerdict): boolean =>
  apart === true && candidate.median > base.median;

/** Three decimals, and three digits of what is smaller than one. */
const rounded = (value: number): number =>
  Number(Math.abs(value) < 1 ? value.toPrecision(3) : value.toFixed(3));

function figureLine(one: FigureVerdict): string {
  const { base, candidate, unit } = one;
  const rounds = `${base.rounds} and ${candidate.rounds} rounds`;
  const said =
    one.apart === null
      ? `not comparable, ${one.why}`
      : `${percent(one.change)}${one.apart || one.change === 0 ? "" : ", the ranges meet"}`;
  return `  ${one.dimension} ${one.id} ${one.part}: ${rounded(base.median)} to ${rounded(candidate.median)} ${unit}, ${said} (${rounds})`;
}

const oneSidedLine = ({ dimension, id, part, spread, unit }: OneSided): string =>
  `  ${dimension} ${id} ${part}: ${rounded(spread.median)} ${unit} (${spread.rounds} rounds)`;

export function renderComparison(report: Comparison): string {
  const nameOf = namer(report.quality.filter(({ host }) => host !== NO_HOST));
  const lines = report.verdict === null ? [] : [`Verdict: ${report.verdict}`];
  const section = (title: string, entries: readonly string[]): void => {
    if (entries.length > 0) lines.push("", title, ...entries);
  };
  section(
    "Quality",
    report.quality.map((one) => checkLine(one, nameOf(one))),
  );
  section(
    "Not measured",
    report.unmeasured.map((name) => `  ${name}`),
  );
  section("Worse in cost or time, by the medians", report.figures.filter(isWorse).map(figureLine));
  section(
    "Cost and time, by the medians",
    report.figures.filter((one) => !isWorse(one)).map(figureLine),
  );
  section(
    "New: the base has no such figure",
    report.oneSided.filter(({ only }) => only === "candidate").map(oneSidedLine),
  );
  section(
    "Gone: the candidate has no such figure",
    report.oneSided.filter(({ only }) => only === "base").map(oneSidedLine),
  );
  section(
    "Guards of the text: they fail without it",
    report.guards.map((name) => `  ${name}`),
  );
  section(
    "Pass without the text, so they prove nothing about it",
    report.passWithoutTheText.map((name) => `  ${name}`),
  );
  return lines.join("\n").trimStart();
}
