/**
 * The summary a release keeps in version control. Every text in it is a
 * name the benchmark itself knows, so nothing of a machine, a person or
 * an account can stand there, and no field holds an amount of money.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { join } from "node:path";

import {
  eligibility,
  groupLines,
  mismatch,
  namer,
  shownBy,
  spreadOf,
  take,
  validFigures,
  type CompareOptions,
  type ReleasedFigure,
} from "./compare.ts";
import { SCENARIO_CLASSES, type Parts } from "./parts.ts";
import {
  holdsAbsolutePath,
  NO_HOST,
  isHash,
  NO_MODEL,
  RESULT_UNITS,
  ResultFault,
  type QualityLine,
  type ResultLine,
} from "./result.ts";
import { FIRST_ROUNDS, type Count } from "./rule.ts";

const FORMAT = 1;

const ARMS = ["base", "control"] as const;

export interface SummaryCheck {
  readonly id: string;
  readonly part: string;
  readonly class: string;
  readonly pulse: boolean;
  readonly host: string;
  readonly model: string;
  readonly build: string;
  readonly seed: string;
  readonly check: string;
  readonly base: Count;
  readonly control: Count | null;
  /**
   * Only beside `control: null`: the release whose summary shows this check
   * without the text, or `null` when none does.
   */
  readonly control_in?: string | null;
  /** Whether it fails without the text and passes with it. */
  readonly guard: boolean;
}

export interface SummaryFigure extends ReleasedFigure {
  readonly unit: string;
  readonly build: string;
}

export interface Summary {
  readonly format: typeof FORMAT;
  readonly release: string;
  readonly quality: readonly SummaryCheck[];
  readonly figures: readonly SummaryFigure[];
}

/** Every name a summary may hold, and the names of this machine, which it may not. */
export interface Known {
  /** The checks of each scenario. */
  readonly scenarios: ReadonlyMap<string, readonly string[]>;
  readonly metrics: readonly string[];
  readonly hosts: readonly string[];
  readonly models: readonly string[];
  readonly machine: readonly string[];
}

export function knownOf(parts: Parts): Known {
  return {
    scenarios: new Map(
      [...parts.scenarios].map(([id, { part }]) => [id, part.checks.map((check) => check.id)]),
    ),
    metrics: [...parts.metrics.keys()],
    hosts: [...parts.hosts.keys()],
    models: [...parts.models.keys()],
    machine: [hostname(), userInfo().username].filter((name) => name.length > 2),
  };
}

const RELEASE = /^\d+\.\d+\.\d+$/;
const FIGURE_PART = /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*){0,5}$/;

type Holds = (value: unknown) => boolean;
const release: Holds = (value) => typeof value === "string" && RELEASE.test(value);
const oneOf =
  (values: Iterable<string>): Holds =>
  (value) =>
    typeof value === "string" && new Set(values).has(value);
const amount: Holds = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0;
const counts: Holds = (value) => typeof value === "object" && value !== null;
const HASHES: Readonly<Record<string, Holds>> = { build: isHash, seed: isHash, check: isHash };
const truth: Holds = (value) => typeof value === "boolean";

class Reader {
  constructor(readonly machine: readonly string[]) {}

  /** The fields of an object: each known one holds, and there is no other. */
  fields(value: unknown, where: string, known: Readonly<Record<string, Holds>>): void {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new ResultFault(`${where || "the summary"}: not an object`);
    }
    const at = (name: string): string => (where === "" ? name : `${where}.${name}`);
    for (const [name, field] of Object.entries(value)) {
      if (!Object.hasOwn(known, name)) throw new ResultFault(`${at(name)}: unknown field`);
      if (typeof field !== "string") continue;
      if (holdsAbsolutePath(field)) throw new ResultFault(`${at(name)}: holds an absolute path`);
      if (this.#namesTheMachine(field)) throw new ResultFault(`${at(name)}: names this machine`);
    }
    for (const [name, holds] of Object.entries(known)) {
      const field = (value as Readonly<Record<string, unknown>>)[name];
      if (field === undefined) throw new ResultFault(`${at(name)}: missing`);
      if (!holds(field)) throw new ResultFault(`${at(name)}: not a known value`);
    }
  }

  #namesTheMachine(text: string): boolean {
    const words = text.toLowerCase().split(/[/.\s]/);
    return this.machine.some((name) => words.includes(name.toLowerCase().split(".")[0]!));
  }
}

/** Reads a summary, or refuses it with the name of the field that does not belong there. */
export function readSummary(value: unknown, known: Known): Summary {
  const reader = new Reader(known.machine);
  reader.fields(value, "", {
    format: (field) => field === FORMAT,
    release,
    quality: Array.isArray,
    figures: Array.isArray,
  });
  const summary = value as Summary;
  summary.quality.forEach((check, index) => {
    const where = `quality[${index}]`;
    reader.fields(check, where, {
      id: oneOf(known.scenarios.keys()),
      part: (part) => oneOf(known.scenarios.get(check.id) ?? [])(part),
      class: oneOf(SCENARIO_CLASSES),
      pulse: truth,
      host: oneOf(known.hosts),
      model: oneOf(known.models),
      ...HASHES,
      base: counts,
      control: (field) => field === null || counts(field),
      ...(check.control === null
        ? { control_in: (field: unknown) => field === null || release(field) }
        : {}),
      guard: truth,
    });
    for (const arm of ARMS) {
      if (check[arm] === null) continue;
      reader.fields(check[arm], `${where}.${arm}`, { passed: amount, rounds: amount });
    }
  });
  summary.figures.forEach((figure, index) => {
    reader.fields(figure, `figures[${index}]`, {
      dimension: oneOf(["cost", "time"]),
      id: oneOf([...known.metrics, ...known.scenarios.keys()]),
      part: (part) => typeof part === "string" && FIGURE_PART.test(part),
      host: oneOf([...known.hosts, NO_HOST]),
      model: oneOf([...known.models, NO_MODEL]),
      arm: oneOf(ARMS),
      unit: oneOf(RESULT_UNITS),
      ...HASHES,
      rounds: amount,
      low: amount,
      median: amount,
      high: amount,
    });
  });
  return summary;
}

export const RELEASES = join(import.meta.dir, "../releases");

/** The summary the repository keeps of `release`. */
export function summaryOf(release: string, known: Known, folder: string = RELEASES): Summary {
  const file = join(folder, `${release}.json`);
  if (!RELEASE.test(release) || !existsSync(file)) {
    throw new ResultFault(`there is no summary of a release ${release}`);
  }
  return readSummary(JSON.parse(readFileSync(file, "utf8")), known);
}

/** Every summary in `folder`, the oldest release first. */
export function keptSummaries(known: Known, folder: string = RELEASES): Summary[] {
  return readdirSync(folder)
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -".json".length))
    .toSorted((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .map((name) => summaryOf(name, known, folder));
}

/** The last of `summaries` that shows the control of this very check, by its seed and its hash. */
function controlShownIn(line: QualityLine, summaries: readonly Summary[]): string | null {
  const same = ["id", "part", "host", "model", "seed", "check"] as const;
  const shows = ({ quality }: Summary): boolean =>
    quality.some(
      (entry) => entry.control !== null && same.every((key) => entry[key] === line[key]),
    );
  return summaries.findLast(shows)?.release ?? null;
}

/** The passes and rounds of one arm in the first sample, or `null` without any. */
function firstSample(lines: readonly QualityLine[], arm: string): Count | null {
  const { passed, rounds } = take(lines, arm, "first", FIRST_ROUNDS);
  return rounds === 0 ? null : { passed, rounds };
}

/** The arms that run a build with all its texts, so that a summary can be made of them. */
export const SUMMARISED = ["base", "candidate"] as const;

/**
 * The lines of `arm` as those of the base, and of `control` what belongs to
 * them. The control arm is the base build without its text; of another build
 * it says nothing, so beside a candidate the control of the release before
 * it is left out.
 */
function linesOf(results: readonly ResultLine[], arm: string): ResultLine[] {
  const own = results.filter((line) => line.arm === arm);
  if (own.length === 0) {
    throw new ResultFault(`no summary: the results hold nothing of the arm ${arm}`);
  }
  const { build } = own[0]!;
  const control = results.filter(
    (line) => line.arm === "control" && (arm === "base" || line.build === build),
  );
  const other = [...own, ...control].find((line) => line.build !== build);
  if (other !== undefined) {
    throw new ResultFault(`no summary: ${other.id} of the arm ${other.arm} ran another build`);
  }
  return [...own.map((line): ResultLine => ({ ...line, arm: "base" })), ...control];
}

/**
 * The summary of a release from the results of `arm` and its control; it
 * stands there as `base`. The control shows a property of a scenario and
 * not of a release: a check without one names the release among `earlier`,
 * the oldest first, that shows it.
 */
export function summarise(
  results: readonly ResultLine[],
  release: string,
  known: Known,
  options: Pick<CompareOptions, "current" | "expected"> = {},
  arm = "base",
  earlier: readonly Summary[] = [],
): Summary {
  const lines = linesOf(results, arm);
  const figures = groupLines(validFigures(lines));
  const measured = new Set(
    figures.flat().flatMap(({ id, arm: of }) => (of === "base" ? [id] : [])),
  );
  const checks = eligibility(lines, options);
  const nameOf = namer(checks);
  const unusable = new Set([
    ...groupLines(lines).flatMap((group) => {
      const why = mismatch(group, options);
      return why === null ? [] : [`${group[0]!.id}: ${why}`];
    }),
    ...checks
      // The time of a session that did not do its task is not kept.
      .filter(
        (one) =>
          one.status === "not measured" || (one.class === "timing" && one.status === "repair it"),
      )
      .map((one) => `${nameOf(one)}: not measured`),
    ...(options.expected?.metrics ?? [])
      .filter((id) => !measured.has(id))
      .map((id) => `${id}: not measured`),
  ]);
  if (unusable.size > 0) throw new ResultFault(`no summary: ${[...unusable].join(", ")}`);
  const quality = groupLines(
    lines.filter((line): line is QualityLine => line.dimension === "quality"),
  );
  const summary: Summary = {
    format: FORMAT,
    release,
    quality: quality.flatMap((group) => {
      const { id, part, class: scenarioClass, pulse, host, model } = group[0]!;
      const { build, seed, check } = group[0]!;
      const base = firstSample(group, "base");
      if (base === null) return [];
      const control = firstSample(group, "control");
      const guard = shownBy(group, "base", "control", options) === "guard";
      const names = { id, part, class: scenarioClass, pulse, host, model };
      const shown = control === null ? { control_in: controlShownIn(group[0]!, earlier) } : {};
      return [{ ...names, build, seed, check, base, control, ...shown, guard }];
    }),
    figures: figures.flatMap((group) =>
      ARMS.flatMap((kept) => {
        const own = group.filter((line) => line.arm === kept);
        if (own.length === 0) return [];
        const { dimension, id, part, host, model, unit, build, seed, check } = own[0]!;
        const names = { dimension, id, part, arm: kept, host, model, unit };
        return [{ ...names, build, seed, check, ...spreadOf(own.map((line) => line.value)) }];
      }),
    ),
  };
  return readSummary(summary, known);
}
