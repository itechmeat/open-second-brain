/**
 * The value checks of a change that names an item, before the item is
 * known (change pulse-notices): the shape of the given fields of `edit`,
 * `close`, `withdraw`, `reopen` and `answer`, judged from the change
 * alone. A leaf beside `outcomes.ts` so that file stays near its baseline
 * line count; `planItemChange` and `planRaise` take the checks from here.
 */

import { PULSE_ITEM_KINDS, PULSE_WAITING } from "./constants.ts";
import { replacesProblem } from "./replace-plan.ts";
import { textProblem, type ShapeProblem } from "./text-shape.ts";
import type { PulseChangeInput } from "./change-context.ts";

/** The registers of an item a change may set, in record order (design D15). */
export const ITEM_FIELDS = [
  "kind",
  "summary",
  "details",
  "waiting",
  "meanwhile",
  "deadline",
] as const;

/** The first problem of the given optional text fields, or `null`. */
export function optionalProblem(
  change: PulseChangeInput,
  checks: ReadonlyArray<readonly [string, Parameters<typeof textProblem>[0], boolean]>,
): ShapeProblem | null {
  for (const [field, kind, nullable] of checks) {
    const value = change[field];
    if (value === undefined || (nullable && value === null)) continue;
    const problem = textProblem(kind, value, field);
    if (problem !== null) return problem;
  }
  return null;
}

export function enumProblem(
  change: PulseChangeInput,
  field: string,
  list: ReadonlyArray<string>,
  nullable: boolean,
) {
  const value = change[field];
  if (value === undefined || (nullable && value === null)) return null;
  return typeof value === "string" && list.includes(value)
    ? null
    : { field, message: `${field} must be one of ${list.join(", ")}` };
}

/** The value checks of an action that names an item, before the item is known. */
export function itemValueProblem(change: PulseChangeInput): ShapeProblem | null {
  switch (change.action) {
    case "edit": {
      const given = ITEM_FIELDS.filter((f) => change[f] !== undefined);
      // An edit that replaces notices may set no field (design D9.1).
      if (given.length === 0 && change["replaces"] === undefined)
        return { field: "number", message: "an edit needs at least one field to change" };
      if (change["summary"] === null)
        return { field: "summary", message: "summary cannot be cleared" };
      if (change["kind"] === null) return { field: "kind", message: "kind cannot be cleared" };
      return (
        enumProblem(change, "kind", PULSE_ITEM_KINDS, false) ??
        optionalProblem(change, [
          ["summary", "summary", false],
          ["details", "details", true],
          ["meanwhile", "meanwhile", true],
          ["deadline", "date", true],
        ]) ??
        enumProblem(change, "waiting", PULSE_WAITING, true) ??
        replacesProblem(change["replaces"])
      );
    }
    case "close":
    case "withdraw":
      return optionalProblem(change, [
        ["answer", "answer", true],
        ["keep_until", "date", true],
        ["checkpoint", "checkpoint", true],
      ]);
    case "reopen":
      return (
        textProblem("reason", change["reason"]) ??
        optionalProblem(change, [["meanwhile", "meanwhile", true]]) ??
        enumProblem(change, "waiting", PULSE_WAITING, true)
      );
    case "answer":
      return textProblem("answer", change["text"], "text");
    default:
      return null;
  }
}
