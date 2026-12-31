/**
 * The one result format: a JSON line of quality, cost or time.
 *
 * A line is read strictly. A field the format does not define and a text
 * that holds an absolute path are refused by name, so a result can be
 * shown and kept without looking for what does not belong there.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export const DIMENSIONS = ["quality", "cost", "time"] as const;
export type Dimension = (typeof DIMENSIONS)[number];

/** Fewer is better for every unit. There is no unit of money. */
export const RESULT_UNITS = ["characters", "tokens", "requests", "tools", "ms", "s"] as const;
export type ResultUnit = (typeof RESULT_UNITS)[number];

/** The model of a result that needed none. */
export const NO_MODEL = "none";
/** The host of a result that no agent host took part in. */
export const NO_HOST = "none";

export const SAMPLES = ["first", "confirmation"] as const;
/** The first rounds of a comparison, or the fresh ones after a failure. */
export type Sample = (typeof SAMPLES)[number];

/** `none`: the round broke off or was not isolated, and says nothing. */
export const VERDICTS = ["pass", "fail", "none"] as const;
export type Verdict = (typeof VERDICTS)[number];

interface ResultBase {
  /** The scenario or the metric. */
  readonly id: string;
  /** The check of the scenario, or the figure of the metric. */
  readonly part: string;
  readonly arm: string;
  readonly host: string;
  readonly model: string;
  readonly round: number;
  readonly sample: Sample;
  readonly build: string;
  readonly seed: string;
  readonly check: string;
}

export interface QualityLine extends ResultBase {
  readonly dimension: "quality";
  readonly class: string;
  readonly pulse: boolean;
  readonly verdict: Verdict;
  /** The outcomes that were missed, or why there is no verdict. */
  readonly missed: readonly string[];
  readonly note: string;
}

export interface FigureLine extends ResultBase {
  readonly dimension: "cost" | "time";
  readonly value: number;
  readonly unit: ResultUnit;
}

export type ResultLine = QualityLine | FigureLine;

export class ResultFault extends Error {
  override readonly name = "ResultFault";
}

/** An absolute path of any platform, or one below a home folder. */
const ABSOLUTE_PATH =
  /file:\/\/\/|(?:^|[\s"'`(<=:,[])(?:\/(?!\/)[^\s/"'`]+\/|~[\\/]|[A-Za-z]:[\\/](?!\/)|\\\\\w)/;
const ID = /^[A-Za-z0-9][A-Za-z0-9.:_-]{0,79}$/;
/** A figure may stand under several names joined by slashes: `16mb/first/median`. */
const PART = /^[A-Za-z0-9][A-Za-z0-9.:_-]*(?:\/[A-Za-z0-9][A-Za-z0-9.:_-]*){0,5}$/;
const HASH = /^[0-9a-f]{16}$/;
const NOTE_LENGTH = 300;

export const isHash = (value: unknown): boolean => typeof value === "string" && HASH.test(value);

export const isId = (name: string): boolean => ID.test(name);

/** Whether a check or a figure of this name can stand in a result. */
export const isPart = (name: string): boolean => PART.test(name);

type Reader = (value: unknown) => boolean;
const matches =
  (pattern: RegExp): Reader =>
  (value) =>
    typeof value === "string" && pattern.test(value);
const oneOf =
  (values: readonly string[]): Reader =>
  (value) =>
    typeof value === "string" && values.includes(value);
const text: Reader = (value) => typeof value === "string" && value.length <= NOTE_LENGTH;

const BASE: Readonly<Record<string, Reader>> = {
  dimension: oneOf(DIMENSIONS),
  id: matches(ID),
  part: matches(PART),
  arm: matches(ID),
  host: matches(ID),
  model: matches(ID),
  round: (value) => Number.isSafeInteger(value) && (value as number) >= 1,
  sample: oneOf(SAMPLES),
  build: matches(HASH),
  seed: matches(HASH),
  check: matches(HASH),
};
const QUALITY: Readonly<Record<string, Reader>> = {
  ...BASE,
  class: matches(ID),
  pulse: (value) => typeof value === "boolean",
  verdict: oneOf(VERDICTS),
  missed: (value) => Array.isArray(value) && value.every(text),
  note: text,
};
const FIGURE: Readonly<Record<string, Reader>> = {
  ...BASE,
  value: (value) => typeof value === "number" && Number.isFinite(value) && value >= 0,
  unit: oneOf(RESULT_UNITS),
};

export function holdsAbsolutePath(value: string): boolean {
  return ABSOLUTE_PATH.test(value);
}

/** `value` as one line a result may carry: short, and without a path of any machine. */
export function plainNote(value: string): string {
  const global = new RegExp(`(?:${ABSOLUTE_PATH.source})\\S*`, "g");
  return value
    .replaceAll(/\s+/g, " ")
    .replaceAll(global, (found) => `${/^[\s"'`(<=:,[]/.exec(found)?.[0] ?? ""}<path>`)
    .trim()
    .slice(0, NOTE_LENGTH);
}

/** Reads a parsed line, or refuses it with the name of the field. */
export function readResult(value: unknown, where: string): ResultLine {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ResultFault(`${where}: not a result`);
  }
  const line = value as Readonly<Record<string, unknown>>;
  if (!oneOf(DIMENSIONS)(line["dimension"])) {
    throw new ResultFault(`${where}: dimension is not one of ${DIMENSIONS.join(", ")}`);
  }
  const fields = line["dimension"] === "quality" ? QUALITY : FIGURE;
  for (const name of Object.keys(line)) {
    if (!Object.hasOwn(fields, name)) throw new ResultFault(`${where}: unknown field ${name}`);
  }
  for (const [name, holds] of Object.entries(fields)) {
    const field = line[name];
    const texts = Array.isArray(field) ? field : [field];
    if (texts.some((entry) => typeof entry === "string" && holdsAbsolutePath(entry))) {
      throw new ResultFault(`${where}: ${name} holds an absolute path`);
    }
    if (!holds(field)) {
      throw new ResultFault(
        `${where}: ${name} is ${field === undefined ? "missing" : "not valid"}`,
      );
    }
  }
  return line as unknown as ResultLine;
}

/** Appends lines to a result file; each is checked before the first is written. */
export function appendResults(file: string, lines: readonly ResultLine[]): void {
  for (const line of lines) readResult(line, line.id);
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
}

/** The results of files a person named: each is there and holds one. */
export function readNamedResults(files: readonly string[]): ResultLine[] {
  return files.flatMap((file) => {
    if (!existsSync(file)) throw new ResultFault(`there is no file ${file}`);
    let lines: ResultLine[];
    try {
      lines = readResults(file);
    } catch (error) {
      throw new ResultFault(`${file}, ${(error as Error).message}`);
    }
    if (lines.length === 0) throw new ResultFault(`${file} holds no result`);
    return lines;
  });
}

export function readResults(file: string): ResultLine[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .flatMap((line, index) => {
      if (line.trim() === "") return [];
      const where = `line ${index + 1}`;
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        throw new ResultFault(`${where}: not JSON`);
      }
      return [readResult(value, where)];
    });
}
