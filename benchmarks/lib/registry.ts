/**
 * Finds the parts of the benchmark by reading their folders. No list
 * anywhere names them.
 *
 * Every file is checked before anything starts. A file that lacks a
 * required part stops the run with its path and the missing part, and all
 * faults of a folder are told at once.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import {
  SCENARIO_CLASSES,
  STORE_SIZES,
  type Check,
  type Host,
  type Metric,
  type Model,
  type Named,
  type Parts,
  type Scenario,
} from "./parts.ts";
import { isPart, RESULT_UNITS } from "./result.ts";

export const PARTS_ROOT = resolve(import.meta.dir, "..");

export class PartFault extends Error {
  override readonly name = "PartFault";
}

type Loose = Readonly<Record<string, unknown>>;
/** Tells what a part lacks, one text each. */
type Judge = (part: Loose) => string[];

const PART_NAME = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;

const isObject = (value: unknown): value is Loose =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);
const isFunction = (value: unknown): value is (...args: never[]) => unknown =>
  typeof value === "function";
const objects = (value: unknown): Loose[] => (Array.isArray(value) ? value.filter(isObject) : []);

const need = (holds: boolean, missing: string): string[] => (holds ? [] : [`no ${missing}`]);

/** Values by which a variable of the product or the host turns something off. */
const OFF_VALUES: ReadonlySet<string> = new Set(["0", "off", "false", "no", "deferred"]);

function envFaults(env: unknown): string[] {
  if (env === undefined) return [];
  if (!isObject(env) || !Object.values(env).every((value) => typeof value === "string")) {
    return ["env is no list of texts"];
  }
  return Object.entries(env)
    .filter(([, value]) => OFF_VALUES.has(String(value).trim().toLowerCase()))
    .map(([name]) => `env switches ${name} off; name it under off with a reason`);
}

function offFaults(off: unknown): string[] {
  if (off === undefined) return [];
  if (!Array.isArray(off)) return ["off is no list"];
  return objects(off).flatMap((entry) => {
    const named = [entry["what"], entry["server"] ?? entry["name"]].filter(isText).join(" ");
    const known =
      entry["what"] === "hooks" ||
      (entry["what"] === "server" && isText(entry["server"])) ||
      (entry["what"] === "variable" && isText(entry["name"]) && typeof entry["value"] === "string");
    if (!known) return ["off names nothing that can be switched off"];
    return isText(entry["reason"]) ? [] : [`no reason for what it switches off (${named})`];
  });
}

function resultFaults(part: Loose): string[] {
  const checks = objects(part["checks"]);
  if (checks.length === 0) return ["no check"];
  const faults: string[] = [];
  const bad = objects(part["bad"]);
  const outcomes = new Set<string>();
  for (const check of checks) {
    const { id, judge } = check;
    if (!isText(id)) return ["no id of a check"];
    if (!isPart(id)) faults.push(`the id of check "${id}" does not fit a result`);
    if (!isFunction(judge)) faults.push(`no judge of check "${id}"`);
    if (!isTexts(check["outcomes"]) || check["outcomes"].length === 0) {
      faults.push(`no outcomes of check "${id}"`);
      continue;
    }
    for (const outcome of check["outcomes"]) {
      outcomes.add(`${id} ${outcome}`);
      const covered = bad.some(
        (entry) =>
          entry["check"] === id && entry["misses"] === outcome && isFunction(entry["facts"]),
      );
      if (!covered) faults.push(`no bad result that misses "${outcome}" of check "${id}"`);
    }
  }
  if (new Set(checks.map((check) => check["id"])).size !== checks.length) {
    faults.push("two checks have one id");
  }
  for (const entry of bad) {
    if (!outcomes.has(`${String(entry["check"])} ${String(entry["misses"])}`)) {
      faults.push(`bad result "${String(entry["name"])}" misses an outcome no check requires`);
    }
  }
  if (!objects(part["good"]).some((entry) => isFunction(entry["facts"]))) {
    faults.push("no good result");
  }
  return faults;
}

const isAmount = (value: unknown): boolean =>
  typeof value === "number" && Number.isFinite(value) && value > 0;
const areCommands = (value: unknown): boolean =>
  isObject(value) && Object.values(value).every(isTexts);

/** What a scenario may leave out, with what it is when it is there. */
const OPTIONAL: ReadonlyArray<readonly [string, (value: unknown) => boolean, string]> = [
  ["turnSeconds", isAmount, "number above 0"],
  ["window", isAmount, "number above 0"],
  ["pulse", (value) => typeof value === "boolean", "truth value"],
  ["headless", (value) => typeof value === "boolean", "truth value"],
  ["probes", areCommands, "list of commands"],
  ["trials", areCommands, "list of commands"],
];

const scenarioFaults: Judge = (part) => [
  ...need(isText(part["class"]), "class"),
  ...(isText(part["class"]) && !(SCENARIO_CLASSES as readonly string[]).includes(part["class"])
    ? [`class is not one of ${SCENARIO_CLASSES.join(", ")}`]
    : []),
  ...need(isText(part["title"]), "title"),
  ...need(
    isObject(part["seed"]) && isText(part["seed"]["name"]) && isFunction(part["seed"]["prepare"]),
    "seed",
  ),
  ...need(isTexts(part["turns"]) && part["turns"].length > 0, "turns"),
  ...OPTIONAL.filter(([name, holds]) => part[name] !== undefined && !holds(part[name])).map(
    ([name, , what]) => `${name} is no ${what}`,
  ),
  ...envFaults(part["env"]),
  ...offFaults(part["off"]),
  ...resultFaults(part),
];

const metricFaults: Judge = (part) => [
  ...need(part["dimension"] === "cost" || part["dimension"] === "time", "dimension"),
  ...need(isText(part["title"]), "title"),
  ...need((RESULT_UNITS as readonly unknown[]).includes(part["unit"]), "unit"),
  ...need(
    Array.isArray(part["stores"]) &&
      part["stores"].every((size) => (STORE_SIZES as readonly unknown[]).includes(size)),
    "stores",
  ),
  ...need(isFunction(part["measure"]), "measure"),
];

function handsACeilingOver(ceiling: unknown): boolean {
  if (!isFunction(ceiling)) return false;
  const args = (ceiling as (usd: number) => unknown)(1);
  return isTexts(args) && args.length > 0;
}

const hostFaults: Judge = (part) => {
  const isolation = part["isolation"];
  return [
    ...need(isText(part["title"]), "title"),
    ...need(
      isObject(isolation) && isFunction(isolation["unavailable"]) && isFunction(isolation["enter"]),
      "isolation",
    ),
    ...need(handsACeilingOver(part["ceiling"]), "ceiling per session"),
    ...need(isFunction(part["unavailable"]), "unavailable"),
    ...need(isFunction(part["session"]), "session"),
  ];
};

const modelFaults: Judge = (part) => [
  ...need(isText(part["title"]), "title"),
  ...need(isText(part["host"]), "host"),
  ...need(isText(part["name"]), "name"),
];

async function readModule(file: string): Promise<unknown> {
  const loaded = (await import(pathToFileURL(file).href)) as { readonly default?: unknown };
  return loaded.default;
}

const readJson = async (file: string): Promise<unknown> => JSON.parse(readFileSync(file, "utf8"));

async function readKind<T>(
  root: string,
  kind: string,
  suffix: string,
  read: (file: string) => Promise<unknown>,
  judge: Judge,
  faults: string[],
): Promise<Map<string, Named<T>>> {
  const found = new Map<string, Named<T>>();
  const folder = join(root, kind);
  const files = existsSync(folder) ? readdirSync(folder) : [];
  for (const file of files.filter((name) => name.endsWith(suffix)).toSorted()) {
    const path = `${kind}/${file}`;
    const id = file.slice(0, -suffix.length);
    let part: unknown;
    try {
      part = await read(join(folder, file));
    } catch (error) {
      faults.push(`${path}: cannot be read (${(error as Error).message.split("\n")[0]})`);
      continue;
    }
    if (!isObject(part)) {
      faults.push(`${path}: no part`);
      continue;
    }
    const lacks = PART_NAME.test(id) ? judge(part) : ["the file name is no id"];
    faults.push(...lacks.map((lack) => `${path}: ${lack}`));
    if (lacks.length === 0) found.set(id, { id, path, part: part as unknown as T });
  }
  return found;
}

/** Reads every part below `root`, or throws a `PartFault` with every fault. */
export async function loadParts(root: string = PARTS_ROOT): Promise<Parts> {
  const faults: string[] = [];
  const scenarios = await readKind<Scenario>(
    root,
    "scenarios",
    ".ts",
    readModule,
    scenarioFaults,
    faults,
  );
  const metrics = await readKind<Metric>(root, "metrics", ".ts", readModule, metricFaults, faults);
  const hostFaultsBefore = faults.length;
  const hosts = await readKind<Host>(root, "hosts", ".ts", readModule, hostFaults, faults);
  const everyHostRead = faults.length === hostFaultsBefore;
  const models = await readKind<Model>(root, "models", ".json", readJson, modelFaults, faults);
  for (const { path, part } of models.values()) {
    if (everyHostRead && !hosts.has(part.host)) {
      faults.push(`${path}: no host file hosts/${part.host}.ts`);
    }
  }
  if (faults.length > 0) throw new PartFault(faults.join("\n"));
  return { root, scenarios, metrics, hosts, models };
}

/** The part `id` of a kind, or a `PartFault` that names what there is. */
export function select<T>(
  parts: ReadonlyMap<string, Named<T>>,
  kind: string,
  id: string,
): Named<T> {
  const found = parts.get(id);
  if (found === undefined) {
    throw new PartFault(`no ${kind} "${id}"; there is ${[...parts.keys()].join(", ") || "none"}`);
  }
  return found;
}

export interface Selection {
  readonly scenario: Named<Scenario>;
  readonly checks: readonly Check[];
}

/** The scenarios `names` stand for; `<scenario>/<check>` names a single check of one. */
export function selectChecks(parts: Parts, names: readonly string[]): Selection[] {
  const chosen = new Map<string, Set<string>>();
  for (const name of names) {
    const [id = "", ...rest] = name.split("/");
    const { part } = select(parts.scenarios, "scenario", id);
    const all = part.checks.map((check) => check.id);
    const check = rest.join("/");
    if (rest.length > 0 && !all.includes(check)) {
      throw new PartFault(`no check "${check}" of ${id}; there is ${all.join(", ")}`);
    }
    const own = chosen.get(id) ?? new Set();
    for (const one of rest.length > 0 ? [check] : all) own.add(one);
    chosen.set(id, own);
  }
  return [...chosen].map(([id, own]) => {
    const scenario = parts.scenarios.get(id)!;
    return { scenario, checks: scenario.part.checks.filter((check) => own.has(check.id)) };
  });
}
