/**
 * Reading and validating a move plan (design Decision 2).
 *
 * A plan is a JSON object with exactly the keys `until` and `moves`.
 * Every path is a nonempty repository-relative string with forward
 * slashes, and no endpoint appears twice in one plan.
 */

import { readFileSync } from "node:fs";

import type { Move, Plan } from "./types.ts";

/** The result of reading one plan: the plan, or the reason it is invalid. */
export type PlanResult = { readonly plan: Plan } | { readonly error: string };

const PLAN_KEYS: ReadonlyArray<string> = ["moves", "until"];
const MOVE_KEYS: ReadonlyArray<string> = ["from", "to"];
const DRIVE_PREFIX = /^[A-Za-z]:/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: ReadonlyArray<string>): boolean {
  const own = Object.keys(value).toSorted();
  return own.length === keys.length && own.every((key, index) => key === keys[index]);
}

/** Why a plan path is invalid, or `null` when it is a valid repository-relative path. */
export function planPathError(path: unknown): string | null {
  if (typeof path !== "string" || path.length === 0) return "a path is not a nonempty string";
  if (path.includes("\\")) return `${path} holds a backslash`;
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
  if (typeof until !== "string" || until.trim() === "" || /[\r\n]/.test(until)) {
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
  return { plan: { until, moves: parsed } };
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
