/**
 * The text limits of the pulse board (spec `pulse-board`, "Item
 * texts are bounded", "Answers, reasons, labels and work lines are
 * bounded", "An item has a closed kind and bounded text", "A text that
 * carries a private region is refused"; design D4 "Partition", D8 layer
 * 4).
 *
 * Characters are counted as Unicode code points, and a line break is any
 * character of the board's one rule (`PULSE_LINE_BREAK_RE`: `\n`, `\r`, a
 * vertical tab, a form feed, U+0085, U+2028, U+2029). Details and answer texts are plain text of several lines: line
 * breaks are allowed and there is no Markdown contract and no shape check
 * beyond the length and the private-region rule (design D8); the page
 * writes every record text as literal text, which is their protection. A
 * summary, a meanwhile text and a work line are one line with no Markdown
 * rule: agents mention code in them (`Promise<void>`). A summary also
 * holds a visible character: one of white space only is refused, for
 * every kind of item (change pulse-notices), and the other texts keep
 * their rules.
 *
 * Every caller text is refused when it carries a `<private>` region or
 * the placeholder a stripped one leaves, with the predicate the store's
 * appender uses (`textCarriesPrivateRegion`), so the two cannot drift: a
 * board write is never routed to `private` nor refused for a missing
 * partition, since it is refused here first.
 */

import { textCarriesPrivateRegion } from "../store/private-region.ts";
import { pulseChangePhrases } from "./i18n.ts";
import {
  PULSE_ANSWER_MAX,
  PULSE_CHANGE_TEXT_MAX,
  PULSE_DETAILS_MAX,
  LANGUAGE_TAG_RE,
  PULSE_KEY_RE,
  PULSE_LABEL_MAX,
  PULSE_LINE_BREAK_RE,
  PULSE_LINE_MAX,
  PULSE_LINES_MAX,
  PULSE_MEANWHILE_MAX,
  PULSE_REASON_MAX,
  PULSE_SUMMARY_MAX,
} from "./constants.ts";

/** The kinds of caller text the board checks. */
export type PulseTextKind =
  | "summary"
  | "details"
  | "answer"
  | "meanwhile"
  | "reason"
  | "checkpoint"
  | "label"
  | "line"
  | "key"
  | "date";

/** Why a text was refused, and the field (or the verb's flag) it was in. */
export interface ShapeProblem {
  readonly field: string;
  readonly message: string;
}

/** The shape of a free text: one line, or plain text of several lines. */
type TextShape = "one-line" | "plain";

/** The limit and the shape of each free text. */
const TEXT_RULES: Readonly<
  Record<
    Exclude<PulseTextKind, "key" | "date">,
    { readonly max: number; readonly shape: TextShape }
  >
> = {
  summary: { max: PULSE_SUMMARY_MAX, shape: "one-line" },
  details: { max: PULSE_DETAILS_MAX, shape: "plain" },
  answer: { max: PULSE_ANSWER_MAX, shape: "plain" },
  meanwhile: { max: PULSE_MEANWHILE_MAX, shape: "one-line" },
  reason: { max: PULSE_REASON_MAX, shape: "one-line" },
  checkpoint: { max: PULSE_LABEL_MAX, shape: "one-line" },
  label: { max: PULSE_LABEL_MAX, shape: "one-line" },
  line: { max: PULSE_LINE_MAX, shape: "one-line" },
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * A character a reader sees: anything but white space, a separator, a
 * control character and a format character (a zero-width space, a
 * direction mark), or a default-ignorable code point. A summary holds at
 * least one, so no item can be edited into a blank row (change pulse-notices, design "Checked edges" 1).
 */
const VISIBLE_RE = /[^\s\p{Z}\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;

/** The number of Unicode code points of `text`. */
export function codePoints(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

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

/** Whether `value` is a language tag (`en`, `ru`, `pt-BR`): the shape `owner_language` takes (design D9). */
export function isLanguageTag(value: unknown): value is string {
  return typeof value === "string" && LANGUAGE_TAG_RE.test(value);
}

/** Whether `value` is an item key. */
export function isPulseKey(value: unknown): value is string {
  return typeof value === "string" && PULSE_KEY_RE.test(value);
}

/**
 * Why the caller text `value` of kind `kind` is refused, naming `field`
 * (the kind itself unless the caller names a property or a flag), or
 * `null` when it is within its limits.
 */
export function textProblem(
  kind: PulseTextKind,
  value: unknown,
  field: string = kind,
): ShapeProblem | null {
  if (typeof value !== "string") return { field, message: `${field} must be a string` };
  if (textCarriesPrivateRegion(value)) {
    return {
      field,
      message:
        `${field} holds a private region (<private> or ***PRIVATE***); the pulse board is ` +
        "shared, so keep private text out of it",
    };
  }
  if (kind === "key") {
    return isPulseKey(value)
      ? null
      : {
          field,
          message: `${field} must be 1 to 64 lower-case letters, digits and hyphens, starting with a letter or digit`,
        };
  }
  if (kind === "date") {
    return isCalendarDate(value)
      ? null
      : { field, message: `${field} must be a calendar date written YYYY-MM-DD` };
  }
  const rule = TEXT_RULES[kind];
  const length = codePoints(value);
  if (length < 1 || length > rule.max) {
    return {
      field,
      message: `${field} must hold 1 to ${rule.max} characters (it holds ${length})`,
    };
  }
  if (kind === "summary" && !VISIBLE_RE.test(value)) {
    return { field, message: `${field} must hold a visible character` };
  }
  if (rule.shape === "one-line" && PULSE_LINE_BREAK_RE.test(value)) {
    return { field, message: `${field} must be one line` };
  }
  return null;
}

/** What, in a change text, refers to an earlier reading: the phrases of the board language's row, as a substring, whatever their case. */
const EARLIER_READING_RE = /\[|\]|`|:\/\//;

/**
 * Why a change text is refused (design D15; spec `pulse-board` "A change
 * text is refused by an exact rule"), naming `field`, or `null` when it
 * is accepted. After both ends are trimmed: empty; more than 200 code
 * points; a line break; a square bracket; a backtick; an address (`://`);
 * a phrase of the board language `language` that refers to an earlier
 * reading, case-insensitively and as a substring (a language with no row
 * uses `en`). The text is stored as trimmed.
 */
export function changeTextProblem(
  value: unknown,
  language: string,
  field: string = "change_text",
): ShapeProblem | null {
  const required = {
    field,
    message: `${field} is required: one short sentence the owner gets as a notification of this change`,
  };
  if (value === undefined) return required;
  if (typeof value !== "string") return { field, message: `${field} must be a string` };
  const text = value.trim();
  if (text === "") return required;
  if (codePoints(text) > PULSE_CHANGE_TEXT_MAX)
    return {
      field,
      message: `${field} must hold at most ${PULSE_CHANGE_TEXT_MAX} characters (it holds ${codePoints(text)})`,
    };
  if (PULSE_LINE_BREAK_RE.test(text)) return { field, message: `${field} must be one line` };
  if (EARLIER_READING_RE.test(text))
    return {
      field,
      message: `${field} holds no square bracket, no backtick and no address: name the thing in words`,
    };
  const lower = text.toLowerCase();
  const phrase = pulseChangePhrases(language).find((p) => lower.includes(p.toLowerCase()));
  if (phrase !== undefined)
    return {
      field,
      message: `${field} refers to an earlier reading (${JSON.stringify(phrase)}): say what changed so it stands by itself`,
    };
  return null;
}

/** The work lines of a write, as the caller gave them. */
export interface LinesInput {
  readonly now?: unknown;
  readonly recent?: unknown;
  readonly next?: unknown;
}

/**
 * Why the work lines are refused, naming the place (`lines.now`,
 * `lines.recent[1]`), or `null`. `now` may be `null` or absent (none);
 * `recent` and `next` hold at most three lines each.
 */
export function linesProblem(lines: LinesInput): ShapeProblem | null {
  if (lines.now !== undefined && lines.now !== null) {
    const problem = textProblem("line", lines.now, "lines.now");
    if (problem !== null) return problem;
  }
  for (const part of ["recent", "next"] as const) {
    const list = lines[part];
    if (list === undefined) continue;
    const field = `lines.${part}`;
    if (!Array.isArray(list)) return { field, message: `${field} must be a list of lines` };
    if (list.length > PULSE_LINES_MAX) {
      return { field, message: `${field} holds at most ${PULSE_LINES_MAX} lines` };
    }
    for (const [index, line] of list.entries()) {
      const problem = textProblem("line", line, `${field}[${index}]`);
      if (problem !== null) return problem;
    }
  }
  return null;
}
