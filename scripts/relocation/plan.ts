/**
 * Reading and validating a move plan (design Decision 2).
 *
 * A plan is a JSON object with exactly the keys `until` and `moves`.
 * Every path is a nonempty repository-relative string with forward
 * slashes, and no endpoint appears twice in one plan.
 */

import { readFileSync } from "node:fs";

import { isSourcePath } from "../boundaries/units.ts";

import {
  compareCodeUnits,
  type DirectPlan,
  type LocatedEntry,
  type ManualEntry,
  type Move,
  type Plan,
  type ResourceMove,
} from "./types.ts";

/** The result of reading one plan: the plan, or the reason it is invalid. */
export type PlanResult = { readonly plan: Plan } | { readonly error: string };

const PLAN_KEYS: ReadonlyArray<string> = ["moves", "until"];
const MOVE_KEYS: ReadonlyArray<string> = ["from", "to"];
const DRIVE_PREFIX = /^[A-Za-z]:/;
/**
 * A control character or a quote, which a path written into a string
 * literal cannot hold, or a lone surrogate, which the file system stores
 * as the replacement character and so aliases another name. A surrogate
 * pair is one code point under the `u` flag and never matches.
 */
const UNSAFE_PATH_CHARACTER = /[\p{Cc}\p{Cs}"'`]/u;
/** A character that ends a line comment, which the `until` text of a shim header cannot hold. */
const LINE_TERMINATOR = /[\r\n\u2028\u2029]/;

/** Whether a parsed JSON value is an object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The canonical JSON form of a value, with object keys in code unit order. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .toSorted()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Whether an object holds exactly the given keys. */
export function hasExactKeys(value: Record<string, unknown>, keys: ReadonlyArray<string>): boolean {
  const own = Object.keys(value).toSorted();
  return own.length === keys.length && own.every((key, index) => key === keys[index]);
}

/** Why a plan path is invalid, or `null` when it is a valid repository-relative path. */
export function planPathError(path: unknown): string | null {
  if (typeof path !== "string" || path.length === 0) return "a path is not a nonempty string";
  if (path.includes("\\")) return `${path} holds a backslash`;
  if (UNSAFE_PATH_CHARACTER.test(path)) {
    return `${JSON.stringify(path)} holds a control character, a quote or a lone surrogate`;
  }
  if (DRIVE_PREFIX.test(path)) return `${path} has a drive prefix`;
  for (const part of path.split("/")) {
    if (part === "") return `${path} has an empty component`;
    if (part === "." || part === "..") return `${path} has a ${part} component`;
  }
  return null;
}

/** Validate the parsed JSON of a plan. */
export function validatePlan(value: unknown): PlanResult {
  if (!isRecord(value) || !hasExactKeys(value, PLAN_KEYS)) {
    return { error: "a plan is an object with exactly the keys until and moves" };
  }
  const { until, moves } = value;
  if (typeof until !== "string" || until.trim() === "" || LINE_TERMINATOR.test(until)) {
    return { error: "until is not a nonblank single-line string" };
  }
  if (!Array.isArray(moves) || moves.length === 0)
    return { error: "moves is not a nonempty array" };
  const parsed: Move[] = [];
  const endpoints = new Set<string>();
  for (const move of moves) {
    if (!isRecord(move) || !hasExactKeys(move, MOVE_KEYS)) {
      return { error: "a move is an object with exactly the keys from and to" };
    }
    for (const path of [move["from"], move["to"]]) {
      const error = planPathError(path);
      if (error !== null) return { error };
      if (endpoints.has(path as string)) return { error: `${path as string} appears twice` };
      endpoints.add(path as string);
    }
    parsed.push({ from: move["from"] as string, to: move["to"] as string });
  }
  const conflict = destinationConflict(parsed.map((move) => move.to));
  if (conflict !== null) return { error: conflict };
  return { plan: { until, moves: parsed } };
}

/**
 * Why two destinations cannot both be written, or `null`: they differ
 * only in case (one file on a case-insensitive file system), or one is
 * a directory of the other.
 */
function destinationConflict(destinations: ReadonlyArray<string>): string | null {
  const folded = new Map<string, string>();
  for (const to of destinations) {
    const key = to.toLowerCase();
    const other = folded.get(key);
    if (other !== undefined) return `${other} and ${to} differ only in case`;
    folded.set(key, to);
  }
  for (const to of destinations) {
    for (let slash = to.indexOf("/"); slash >= 0; slash = to.indexOf("/", slash + 1)) {
      const ancestor = folded.get(to.slice(0, slash).toLowerCase());
      if (ancestor !== undefined) return `${to} lies below the destination ${ancestor}`;
    }
  }
  return null;
}

const DIRECT_PLAN_KEYS: ReadonlyArray<string> = ["located", "manual", "moves", "resources"];
const RESOURCE_KEYS: ReadonlyArray<string> = ["from", "to"];
const LOCATED_KEYS: ReadonlyArray<string> = ["adjusts", "file", "reads"];
const MANUAL_KEYS: ReadonlyArray<string> = ["file", "reason"];

/**
 * Why a resource endpoint is refused: a source file moves under `moves`,
 * where its importers and its own reads are checked, never byte for byte.
 */
export function resourceIsSourceError(path: string): string {
  return `${path} is a source file and moves under moves, not resources`;
}

/** Whether the entries stand in strictly increasing code unit order by one field. */
function isSortedBy<T>(entries: ReadonlyArray<T>, field: (entry: T) => string): boolean {
  for (let index = 1; index < entries.length; index += 1) {
    if (compareCodeUnits(field(entries[index]!), field(entries[index - 1]!)) <= 0) return false;
  }
  return true;
}

/** Validate the parsed JSON of a direct plan (Decision 3). */
export function validateDirectPlan(
  value: unknown,
): { readonly plan: DirectPlan } | { readonly error: string } {
  if (!isRecord(value) || !hasExactKeys(value, DIRECT_PLAN_KEYS)) {
    return {
      error:
        "a direct plan is an object with exactly the keys moves, resources, located and manual",
    };
  }
  const { moves, resources, located, manual } = value;
  if (!Array.isArray(moves) || moves.length === 0)
    return { error: "moves is not a nonempty array" };
  if (!Array.isArray(resources)) return { error: "resources is not an array" };
  if (!Array.isArray(located)) return { error: "located is not an array" };
  if (!Array.isArray(manual)) return { error: "manual is not an array" };
  const endpoints = new Set<string>();
  const takeMove = (entry: unknown, keys: ReadonlyArray<string>): Move | string => {
    if (!isRecord(entry) || !hasExactKeys(entry, keys)) return "an entry has wrong keys";
    for (const path of [entry["from"], entry["to"]]) {
      const error = planPathError(path);
      if (error !== null) return error;
      if (endpoints.has(path as string)) return `${path as string} appears twice`;
      endpoints.add(path as string);
    }
    return { from: entry["from"] as string, to: entry["to"] as string };
  };
  const parsedMoves: Move[] = [];
  for (const entry of moves) {
    const move = takeMove(entry, MOVE_KEYS);
    if (typeof move === "string") return { error: move };
    parsedMoves.push(move);
  }
  const parsedResources: ResourceMove[] = [];
  for (const entry of resources) {
    const move = takeMove(entry, RESOURCE_KEYS);
    if (typeof move === "string") return { error: move };
    const source = [move.from, move.to].find(isSourcePath);
    if (source !== undefined) return { error: resourceIsSourceError(source) };
    parsedResources.push(move);
  }
  if (!isSortedBy(parsedMoves, (move) => move.from))
    return { error: "moves is not sorted by from" };
  if (!isSortedBy(parsedResources, (move) => move.from))
    return { error: "resources is not sorted by from" };
  const parsedLocated: LocatedEntry[] = [];
  for (const entry of located) {
    if (!isRecord(entry) || !hasExactKeys(entry, LOCATED_KEYS)) {
      return {
        error: "a located entry is an object with exactly the keys file, reads and adjusts",
      };
    }
    const fileError = planPathError(entry["file"]);
    if (fileError !== null) return { error: fileError };
    if (!Array.isArray(entry["reads"]) || typeof entry["adjusts"] !== "boolean") {
      return { error: "a located entry holds reads as an array and adjusts as a boolean" };
    }
    for (const read of entry["reads"]) {
      const error = planPathError(read);
      if (error !== null) return { error };
    }
    parsedLocated.push({
      file: entry["file"] as string,
      reads: entry["reads"] as string[],
      adjusts: entry["adjusts"],
    });
  }
  if (!isSortedBy(parsedLocated, (entry) => entry.file))
    return { error: "located is not sorted by file" };
  const parsedManual: ManualEntry[] = [];
  for (const entry of manual) {
    if (!isRecord(entry) || !hasExactKeys(entry, MANUAL_KEYS)) {
      return { error: "a manual entry is an object with exactly the keys file and reason" };
    }
    const fileError = planPathError(entry["file"]);
    if (fileError !== null) return { error: fileError };
    if (typeof entry["reason"] !== "string" || entry["reason"].trim() === "") {
      return { error: "a manual entry holds a nonempty reason" };
    }
    parsedManual.push({ file: entry["file"] as string, reason: entry["reason"] });
  }
  if (!isSortedBy(parsedManual, (entry) => entry.file))
    return { error: "manual is not sorted by file" };
  const manualFiles = new Set(parsedManual.map((entry) => entry.file));
  const unlisted = parsedLocated.find((entry) => entry.adjusts && !manualFiles.has(entry.file));
  if (unlisted !== undefined) {
    return { error: `${unlisted.file} adjusts its lookup and is not listed under manual` };
  }
  const conflict = destinationConflict([
    ...parsedMoves.map((move) => move.to),
    ...parsedResources.map((move) => move.to),
  ]);
  if (conflict !== null) return { error: conflict };
  return {
    plan: {
      moves: parsedMoves,
      resources: parsedResources,
      located: parsedLocated,
      manual: parsedManual,
    },
  };
}

/** One plan of either kind, told by its keys (Decision 3). */
export type AnyPlan =
  | { readonly kind: "shim"; readonly plan: Plan }
  | { readonly kind: "direct"; readonly plan: DirectPlan };

/** Read and validate a plan of either kind in `file`. */
export function readAnyPlan(file: string): AnyPlan | { readonly error: string } {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return { error: `cannot read: ${(error as Error).message}` };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { error: `not JSON: ${(error as Error).message}` };
  }
  if (isRecord(value) && "until" in value) {
    const shim = validatePlan(value);
    return "error" in shim ? shim : { kind: "shim", plan: shim.plan };
  }
  const direct = validateDirectPlan(value);
  return "error" in direct ? direct : { kind: "direct", plan: direct.plan };
}

/** Read and validate the plan in `file`. */
export function readPlan(file: string): PlanResult {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return { error: `cannot read: ${(error as Error).message}` };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { error: `not JSON: ${(error as Error).message}` };
  }
  return validatePlan(value);
}

/** The result of reading one direct plan: the plan, or the reason it is invalid. */
export type DirectPlanResult = { readonly plan: DirectPlan } | { readonly error: string };

/** Read and validate a direct plan in `file`; a shim plan is invalid here. */
export function readDirectPlan(file: string): DirectPlanResult {
  const read = readAnyPlan(file);
  if ("error" in read) return read;
  if (read.kind !== "direct") return { error: "a shim plan is no direct plan" };
  return { plan: read.plan };
}
