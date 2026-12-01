/**
 * The two shape checks the frozen 2.2.0 record validators read, copied
 * from the `text-shape.ts` of release 2.2.0 as they were (see `fold.ts`
 * beside this file).
 */

import { PULSE_KEY_RE } from "./constants.ts";

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether `value` is a calendar date written `YYYY-MM-DD` that exists. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = DATE_RE.exec(value);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** Whether `value` is an item key. */
export function isPulseKey(value: unknown): value is string {
  return typeof value === "string" && PULSE_KEY_RE.test(value);
}
