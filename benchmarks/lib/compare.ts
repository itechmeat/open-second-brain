/**
 * Compares the arms of a run under the rule of a cut (`rule.ts`): the
 * verdict of each check, the sizes and the times, in one call.
 */
import {
  CONFIRMATION_ROUNDS,
  FIRST_ROUNDS,
  baseQualifies,
  isLoss,
  isReached,
  type Count,
} from "./rule.ts";
import {
  NO_HOST,
  NO_MODEL,
  type FigureLine,
  type QualityLine,
  type ResultLine,
  type Sample,
} from "./result.ts";
import { median } from "./times.ts";

export type Status =
  | "passed"
  | "unconfirmed loss"
  | "confirmation wanted"
  | "loss"
  | "not reached"
  | "base fails"
  | "not measured"
  | "not comparable";

/** A cut goes on only with these. */
const SOUND: ReadonlySet<Status> = new Set(["passed", "unconfirmed loss"]);

export interface CheckVerdict {
  readonly id: string;
  readonly part: string;
  readonly host: string;
  readonly model: string;
  readonly class: string;
  readonly pulse: boolean;
  readonly status: Status;
  readonly why: string;
  readonly base: Count;
  readonly candidate: Count;
  /** Rounds that broke off, those a repeat stands for included. */
  readonly broken: { readonly base: number; readonly candidate: number };
}

export interface Spread {
  readonly rounds: number;
  readonly low: number;
  readonly median: number;
  readonly high: number;
}

interface FigureName {
  readonly dimension: "cost" | "time";
  readonly id: string;
  readonly part: string;
  readonly host: string;
  readonly model: string;
  readonly unit: string;
}

export interface FigureVerdict extends FigureName {
  readonly base: Spread;
  readonly candidate: Spread;
  /** Percent from the base to the candidate, by the medians; `null` from nothing to something. */
  readonly change: number | null;
  /** Whether the ranges are apart; `null` when the two cannot be compared. */
  readonly apart: boolean | null;
  /** Why they cannot be compared, or an empty text. */
  readonly why: string;
}

/** A figure one arm alone has. */
export interface OneSided extends FigureName {
  readonly only: "base" | "candidate";
  readonly spread: Spread;
}

export interface Comparison {
  /** `null` when no candidate was judged. */
  readonly verdict: string | null;
  /** Whether the command that prints it exits with an error. */
  readonly failed: boolean;
  readonly quality: readonly CheckVerdict[];
  readonly figures: readonly FigureVerdict[];
  /** New or gone, in a metric both arms have. */
  readonly oneSided: readonly OneSided[];
  /** Metrics an arm has no figure of. */
  readonly unmeasured: readonly string[];
  /** Checks the arm without the text failed in every round, and the base passed. */
  readonly guards: readonly string[];
  /** Checks the arm without the text passed in every round. */
  readonly passWithoutTheText: readonly string[];
}

/** A scenario or a metric as it stands now. */
export interface Current {
  readonly seed: string;
  readonly check: string;
  /** Not given for a metric. */
  readonly class?: string;
  readonly pulse?: boolean;
}

/** A figure of the base as a summary keeps it. */
export interface ReleasedFigure extends FigureName, Spread {
  readonly arm: string;
  readonly seed: string;
  readonly check: string;
}

/** A check that was selected, whether it has a result or not. */
export interface Wanted {
  readonly id: string;
  readonly part: string;
  readonly class: string;
  readonly pulse: boolean;
}

/** What must have a result when nothing was selected. */
export interface Expected {
  readonly checks: readonly Wanted[];
  readonly metrics: readonly string[];
}

export interface CompareOptions {
  readonly base?: string;
  /** `null` compares nothing and lists the guards alone. */
  readonly candidate?: string | null;
  readonly control?: string;
  /** The scenarios and metrics as they stand now, by id; results of another state are void. */
  readonly current?: ReadonlyMap<string, Current>;
  /** The figures of the release before, for what the base arm of the run did not measure. */
  readonly released?: readonly ReleasedFigure[];
  /** Judges these checks and no other; one without a result is not measured. */
  readonly wanted?: readonly Wanted[];
  readonly expected?: Expected;
}

const NONE: Count = { passed: 0, rounds: 0 };

function grouped<T>(lines: readonly T[], keyOf: (line: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const line of lines) {
    const key = keyOf(line);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [line]);
    else group.push(line);
  }
  return groups;
}

/** The lines of one check or figure together, whatever their arm, round and sample. */
export const groupLines = <T extends ResultLine>(lines: readonly T[]): T[][] => [
  ...grouped(lines, (line) =>
    [line.dimension, line.id, line.part, line.host, line.model].join("\n"),
  ).values(),
];

/** What of `line` is not as it stands now, or `null`. */
function changedField(line: ResultLine, now: Current): string | null {
  if (line.seed !== now.seed) return "seed";
  if (line.check !== now.check) return "check";
  if (line.dimension !== "quality") return null;
  if (now.class !== undefined && line.class !== now.class) return "class";
  if (now.pulse !== undefined && line.pulse !== now.pulse) return "pulse";
  return null;
}

/** Why the lines of one check cannot stand side by side, or `null`. */
export function mismatch(lines: readonly ResultLine[], options: CompareOptions): string | null {
  for (const line of lines) {
    if (options.current === undefined) break;
    const now = options.current.get(line.id);
    if (now === undefined) return "it is no scenario or metric any more";
    const field = changedField(line, now);
    if (field !== null) return `the ${field} changed after a result was taken`;
  }
  const fields = ["seed", "check", "class", "pulse"] as const;
  for (const field of fields) {
    const values = new Set(
      lines.map((line) => (line as unknown as Record<string, unknown>)[field]),
    );
    if (values.size > 1) return `the results were taken with more than one ${field}`;
  }
  for (const [arm, own] of grouped(lines, (line) => line.arm)) {
    if (new Set(own.map((line) => line.build)).size > 1) return `the arm ${arm} holds two builds`;
    const judged = own.filter((line) => line.dimension === "quality" && line.verdict !== "none");
    const rounds = grouped(judged as QualityLine[], (line) => `${line.sample} ${line.round}`);
    for (const [round, [first, ...others]] of rounds) {
      if (others.some((line) => line.verdict !== first!.verdict)) {
        return `the ${round} of ${arm} has two verdicts`;
      }
    }
  }
  return null;
}

export interface Taken extends Count {
  /** Rounds without a verdict, those nobody ran included. */
  readonly missing: number;
}

/**
 * The rounds of one arm and sample; a repeat that ended stands for the one
 * that broke off. Rounds after the `wanted` first ones do not count, or an
 * arm with more of them would win by their number; 0 takes them all.
 */
export function take(
  lines: readonly QualityLine[],
  arm: string,
  sample: Sample,
  wanted: number,
): Taken {
  const own = lines.filter((line) => line.arm === arm && line.sample === sample);
  let passed = 0;
  let ended = 0;
  for (const round of grouped(own, (line) => String(line.round)).values()) {
    const judged = round.find((line) => line.verdict !== "none");
    if (judged === undefined) continue;
    if (wanted > 0 && judged.round > wanted) continue;
    ended += 1;
    if (judged.verdict === "pass") passed += 1;
  }
  return { passed, rounds: ended, missing: Math.max(0, wanted - ended) };
}

/** Whether the base fails more often than not, so that no candidate can lose to it. */
const isLost = ({ passed, rounds }: Count): boolean => passed * 2 < rounds;

const countOf = ({ passed, rounds }: Count): Count => ({ passed, rounds });
const missingIn = (arm: string, { missing }: Taken): string =>
  missing === 0 ? "" : `${missing} of the rounds of ${arm} have no result`;

const brokenIn = (lines: readonly QualityLine[], arm: string): number =>
  lines.filter((line) => line.arm === arm && line.verdict === "none").length;

function judgeCheck(
  lines: readonly QualityLine[],
  base: string,
  candidate: string,
  options: CompareOptions,
): CheckVerdict {
  const { id, part, host, model, class: scenarioClass, pulse } = lines[0]!;
  const verdict = (status: Status, why: string, counts: readonly Count[]): CheckVerdict => ({
    id,
    part,
    host,
    model,
    class: scenarioClass,
    pulse,
    status,
    why,
    base: countOf(counts[0] ?? NONE),
    candidate: countOf(counts[1] ?? NONE),
    broken: { base: brokenIn(lines, base), candidate: brokenIn(lines, candidate) },
  });

  const wrong = mismatch(lines, options);
  if (wrong !== null) return verdict("not comparable", wrong, []);

  const first = [base, candidate].map((arm) => take(lines, arm, "first", FIRST_ROUNDS));
  const lacking = (arms: readonly Taken[]): string =>
    [missingIn(base, arms[0]!), missingIn(candidate, arms[1]!)].filter(Boolean).join("; ");
  if (lacking(first) !== "") return verdict("not measured", lacking(first), first);
  if (scenarioClass === "timing") {
    const idle = [base, candidate].filter((_, at) => !baseQualifies(first[at]!, scenarioClass));
    const why = `too few rounds of ${idle.join(" and ")} did the task`;
    return idle.length > 0 ? verdict("not measured", why, first) : verdict("passed", "", first);
  }
  if (first[1]!.passed === first[1]!.rounds) return verdict("passed", "", first);
  if (!lines.some((line) => line.sample === "confirmation")) {
    const why = `${CONFIRMATION_ROUNDS} fresh rounds of both arms decide`;
    return verdict("confirmation wanted", why, first);
  }

  const fresh = [base, candidate].map((arm) =>
    take(lines, arm, "confirmation", CONFIRMATION_ROUNDS),
  );
  if (lacking(fresh) !== "") return verdict("not measured", lacking(fresh), fresh);
  const [ofBase, ofCandidate] = [fresh[0]!, fresh[1]!];
  const fewer = `${ofBase.passed - ofCandidate.passed} fewer passes`;
  if (isLoss(ofBase, ofCandidate, pulse)) return verdict("loss", fewer, fresh);
  if (scenarioClass === "new" && !isReached(ofCandidate, pulse)) {
    return verdict("not reached", "the new behaviour is not dependable", fresh);
  }
  if (scenarioClass !== "new" && (!baseQualifies(first[0]!, scenarioClass) || isLost(ofBase))) {
    const why = `the base passed ${first[0]!.passed} of the first ${FIRST_ROUNDS} rounds, so it shows no loss`;
    return verdict("base fails", why, fresh);
  }
  if (ofCandidate.passed < ofBase.passed) return verdict("unconfirmed loss", fewer, fresh);
  return verdict("passed", "", fresh);
}

export function spreadOf(values: readonly number[]): Spread {
  return {
    rounds: values.length,
    low: Math.min(...values),
    median: median(values),
    high: Math.max(...values),
  };
}

/** Percent from one median to another; `null` from nothing to something. */
function changeOf(before: number, after: number): number | null {
  if (before === 0) return after === 0 ? 0 : null;
  return Math.round(((after - before) / before) * 1000) / 10;
}

const SAME_FIGURE = ["dimension", "id", "part", "host", "model"] as const;

/** The figures, without those of a session that was run for its time and did not do its task. */
export function validFigures(lines: readonly ResultLine[]): FigureLine[] {
  const roundOf = (line: ResultLine): string =>
    [line.id, line.arm, line.host, line.model, line.sample, line.round].join("\n");
  const idle = new Set(
    lines
      .filter((line) => line.dimension === "quality")
      .filter((line) => line.class === "timing" && line.verdict === "fail")
      .map(roundOf),
  );
  return lines
    .filter((line) => line.dimension !== "quality")
    .filter((line) => !idle.has(roundOf(line)));
}

const nameOfFigure = ({ dimension, id, part, host, model, unit }: FigureName): FigureName => ({
  dimension,
  id,
  part,
  host,
  model,
  unit,
});
const spreadIn = ({ rounds, low, median: middle, high }: Spread): Spread => ({
  rounds,
  low,
  median: middle,
  high,
});

function judgeFigure(
  lines: readonly FigureLine[],
  base: string,
  candidate: string,
  options: CompareOptions,
): FigureVerdict | OneSided {
  const of = (arm: string): number[] =>
    lines.filter((line) => line.arm === arm).map((line) => line.value);
  const line = lines[0]!;
  const name = nameOfFigure(line);
  if (of(candidate).length === 0) return { ...name, only: "base", spread: spreadOf(of(base)) };
  const released =
    of(base).length > 0
      ? undefined
      : options.released?.find(
          (one) => one.arm === "base" && SAME_FIGURE.every((field) => one[field] === line[field]),
        );
  const after = spreadOf(of(candidate));
  if (of(base).length === 0 && released === undefined) {
    return { ...name, only: "candidate", spread: after };
  }
  const before = released === undefined ? spreadOf(of(base)) : spreadIn(released);
  const alike =
    released === undefined || (released.seed === line.seed && released.check === line.check);
  const apart = after.high < before.low || after.low > before.high;
  const why =
    mismatch(lines, options) ?? (alike ? "" : "the seed or the check changed since the release");
  return {
    ...name,
    base: before,
    candidate: after,
    change: changeOf(before.median, after.median),
    apart: why === "" ? apart : null,
    why,
  };
}

/** Figures of the release before that a measured metric of the candidate has no more. */
function goneSince(
  lines: readonly FigureLine[],
  base: string,
  { released = [] }: CompareOptions,
): OneSided[] {
  const measured = new Set(lines.map(({ id }) => id));
  const own = new Set(lines.filter((line) => line.arm === base).map(({ id }) => id));
  return released
    .filter((one) => one.arm === "base" && measured.has(one.id) && !own.has(one.id))
    .filter(
      (one) => !lines.some((line) => SAME_FIGURE.every((field) => one[field] === line[field])),
    )
    .map((one) => ({ ...nameOfFigure(one), only: "base", spread: spreadIn(one) }));
}

/** The metrics an arm has no figure of; a scenario without a result is told by its checks. */
function unmeasuredIn(
  lines: readonly ResultLine[],
  base: string,
  candidate: string,
  { wanted, expected, released = [] }: CompareOptions,
): string[] {
  const taken = lines.filter(isFigure);
  const scenarios = new Set(lines.filter((line) => !isFigure(line)).map(({ id }) => id));
  const ids = new Set([
    ...(wanted === undefined ? (expected?.metrics ?? []) : []),
    ...taken.map(({ id }) => id).filter((id) => !scenarios.has(id)),
  ]);
  const has = (id: string, arm: string): boolean =>
    taken.some((line) => line.id === id && line.arm === arm) ||
    (arm === base && released.some((one) => one.id === id && one.arm === "base"));
  return [...ids].flatMap((id) =>
    [base, candidate].filter((arm) => !has(id, arm)).map((arm) => `${id} of ${arm}`),
  );
}

type Named = Pick<CheckVerdict, "id" | "part" | "host" | "model">;

/** How a check is called: by its host and model as well where `all` hold more than one. */
export function namer(all: readonly Named[]): (one: Named) => string {
  const several = new Set(all.map(({ host, model }) => `${host} ${model}`)).size > 1;
  return ({ id, part, host, model }) =>
    `${id} ${part}${several && host !== NO_HOST ? ` (${model} on ${host})` : ""}`;
}

/** What the arm without the text shows of one check, or `null` when it shows neither. */
export function shownBy(
  lines: readonly QualityLine[],
  base: string,
  control: string,
  options: CompareOptions,
): "guard" | "passes without the text" | null {
  const without = take(lines, control, "first", 0);
  if (without.rounds === 0 || mismatch(lines, options) !== null) return null;
  if (without.passed === without.rounds) return "passes without the text";
  const withText = take(lines, base, "first", 0);
  const passes = withText.passed > 0 && baseQualifies(withText, "regression");
  return without.passed === 0 && passes ? "guard" : null;
}

function overall(
  { quality, figures, oneSided, unmeasured }: Omit<Comparison, "verdict" | "failed">,
  nameOf: (one: Named) => string,
): string {
  const named = (status: Status, pulse?: boolean): string =>
    quality
      .filter((one) => one.status === status && (pulse === undefined || one.pulse === pulse))
      .map(nameOf)
      .join(", ");
  const incomparable = [
    named("not comparable"),
    ...new Set(figures.filter(({ apart }) => apart === null).map(({ id }) => id)),
  ].filter(Boolean);
  const absent = [named("not measured"), ...unmeasured].filter(Boolean);
  const ranked: ReadonlyArray<readonly [string, string]> = [
    ["a loss in the pulse", named("loss", true)],
    ["a loss", named("loss", false)],
    ["a new behaviour is not reached", named("not reached")],
    ["not comparable", incomparable.join(", ")],
    ["not measured", absent.join(", ")],
    ["the base fails too, so nothing is shown", named("base fails")],
    ["a confirmation is wanted", named("confirmation wanted")],
  ];
  for (const [words, names] of ranked) if (names !== "") return `${words}: ${names}`;
  if (quality.length + figures.length + oneSided.length === 0) return "nothing was compared";
  const fewer = named("unconfirmed loss");
  return fewer === "" ? "no loss" : `no loss, an unconfirmed one: ${fewer}`;
}

const isQuality = (line: ResultLine): line is QualityLine => line.dimension === "quality";
const isFigure = (line: ResultLine): line is FigureLine => line.dimension !== "quality";

const isTheSame = (a: Pick<Wanted, "id" | "part">, b: Pick<Wanted, "id" | "part">): boolean =>
  a.id === b.id && a.part === b.part;

/** The lines a verdict is asked of. */
const selected = (lines: readonly ResultLine[], { wanted }: CompareOptions): QualityLine[] =>
  lines
    .filter(isQuality)
    .filter((line) => wanted === undefined || wanted.some((one) => isTheSame(one, line)));

type Missing = Wanted & Pick<Named, "host" | "model">;

/** The checks that must have a result and have none, for each host and model of `found`. */
function withoutResult(found: readonly Named[], { wanted, expected }: CompareOptions): Missing[] {
  const pairs = [...grouped(found, ({ host, model }) => `${host} ${model}`).values()].map(
    ([one]) => one!,
  );
  const asked = pairs.length > 0 ? pairs : [{ host: NO_HOST, model: NO_MODEL }];
  return asked.flatMap(({ host, model }) =>
    (wanted ?? expected?.checks ?? [])
      .filter(
        (one) =>
          !found.some(
            (result) => isTheSame(one, result) && result.host === host && result.model === model,
          ),
      )
      .map((one) => ({ ...one, host, model })),
  );
}

const notMeasured = ({
  id,
  part,
  class: scenarioClass,
  pulse,
  host,
  model,
}: Missing): CheckVerdict => ({
  id,
  part,
  class: scenarioClass,
  pulse,
  host,
  model,
  status: "not measured",
  why: "no session of it has a result",
  base: NONE,
  candidate: NONE,
  broken: { base: 0, candidate: 0 },
});

export function compare(lines: readonly ResultLine[], options: CompareOptions = {}): Comparison {
  const { base = "base", candidate = "candidate", control = "control" } = options;
  const arms = new Set([base, candidate]);

  const { wanted } = options;
  const own = lines.filter((line) => arms.has(line.arm));

  const checks = groupLines(selected(lines, options));
  const quality =
    candidate === null
      ? []
      : checks
          .map((group) => group.filter((line) => arms.has(line.arm)))
          .filter((group) => group.length > 0)
          .map((group) => judgeCheck(group, base, candidate, options));
  if (candidate !== null) quality.push(...withoutResult(quality, options).map(notMeasured));
  const taken = validFigures(own).filter(
    (line) => wanted === undefined || wanted.some(({ id }) => id === line.id),
  );
  const pairs =
    candidate === null
      ? []
      : groupLines(taken).map((group) => judgeFigure(group, base, candidate, options));
  const figures = pairs.filter((one) => "change" in one);
  const nameOf = namer(checks.map(([line]) => line!));
  const shown = (what: ReturnType<typeof shownBy>): string[] =>
    checks
      .filter((group) => shownBy(group, base, control, options) === what)
      .map(([line]) => nameOf(line!));
  const found = {
    // A scenario that was run for its time has no verdict beside the fault that it was not measured.
    quality: quality.filter((one) => one.class !== "timing" || !SOUND.has(one.status)),
    figures,
    oneSided: [
      ...pairs.filter((one) => "only" in one),
      ...(candidate === null ? [] : goneSince(taken, base, options)),
    ],
    unmeasured:
      candidate === null
        ? []
        : unmeasuredIn([...taken, ...own.filter(isQuality)], base, candidate, options),
    guards: shown("guard"),
    passWithoutTheText: shown("passes without the text"),
  };
  const verdict = candidate === null ? null : overall(found, nameOf);
  return {
    verdict,
    failed:
      verdict === "nothing was compared" ||
      found.unmeasured.length > 0 ||
      found.quality.some(({ status }) => !SOUND.has(status)) ||
      figures.some(({ apart }) => apart === null),
    ...found,
  };
}

export interface Eligibility {
  readonly id: string;
  readonly part: string;
  readonly class: string;
  readonly host: string;
  readonly model: string;
  readonly base: Count;
  readonly status: "eligible" | "repair it" | "exists already" | "not measured" | "not comparable";
}

/** Whether each check may judge a cut, by the first sample of the base release. */
export function eligibility(
  lines: readonly ResultLine[],
  options: CompareOptions = {},
): Eligibility[] {
  const { base = "base" } = options;
  const own = selected(lines, options).filter((line) => line.arm === base);
  const measured = groupLines(own).map((group): Eligibility => {
    const { id, part, host, model, class: scenarioClass } = group[0]!;
    const taken = take(group, base, "first", FIRST_ROUNDS);
    const status = (): Eligibility["status"] => {
      if (mismatch(group, options) !== null) return "not comparable";
      if (taken.missing > 0) return "not measured";
      if (baseQualifies(taken, scenarioClass)) return "eligible";
      return scenarioClass === "new" ? "exists already" : "repair it";
    };
    return { id, part, host, model, class: scenarioClass, base: countOf(taken), status: status() };
  });
  const missing = withoutResult(measured, options).map(({ pulse: _, ...one }) => ({
    ...one,
    base: NONE,
    status: "not measured" as const,
  }));
  return [...measured, ...missing];
}
