/**
 * FROZEN COPY of the 2.2.0 release (design D12): the record shapes of the pulse
 * board exactly as a machine still on 2.2.0 runs it, kept for the test of
 * an updated machine beside it (`tests/core/pulse/beside-220.test.ts`).
 * Only the import paths differ from the released file; never change it.
 */

/**
 * Shapes of the pulse board's records (design D2; `FORMAT.md`
 * "Pulse board"): what a valid body of each kind holds, checked the
 * same way by the fold (a record that fails is not applied and is listed
 * as rejected) and by the write path (a record that fails is never
 * written).
 *
 * A validator checks the fields it names and ignores every other field,
 * `vault_id` included, which the appender adds to every body. References
 * inside the board name `ref`s the write path mints, never envelope ids.
 * Text limits are the write path's (`text-shape.ts`); here a text is only
 * a string, so a record a later release wrote with a longer text still
 * folds. A close's `sees` (the id of the latest owner answer the writing
 * device held) is a ULID or `null`; a record without it reads as `null`.
 */

import { scopedRuleKey } from "../../../../../src/core/rules/scoped-rule-key.ts";
import { isUlid } from "../../../../../src/core/store-engine/index.ts";
import {
  PULSE_ANSWER_KIND,
  PULSE_ARCHIVE_KIND,
  PULSE_ARCHIVE_REASONS,
  PULSE_AUTHORITIES,
  PULSE_CHECKPOINT_KIND,
  PULSE_CLOSE_STATES,
  PULSE_EDIT_KIND,
  PULSE_ITEM_KIND,
  PULSE_ITEM_KINDS,
  PULSE_LINES_KIND,
  PULSE_LINES_MAX,
  PULSE_NUMBER_KIND,
  PULSE_RECORD_KINDS,
  PULSE_REOPEN_KIND,
  PULSE_SLOT_KIND,
  PULSE_STATE_KIND,
  PULSE_WAITING,
  type PulseRecordKind,
} from "./constants.ts";
import { isPulseKey, isCalendarDate } from "./text-shape.ts";

type Body = Readonly<Record<string, unknown>>;

/** The fields a `pulse-edit` may set. */
export const PULSE_EDIT_FIELDS = Object.freeze([
  "summary",
  "details",
  "kind",
  "waiting",
  "meanwhile",
  "deadline",
] as const);
export type PulseEditField = (typeof PULSE_EDIT_FIELDS)[number];

/** The edit fields `null` clears. */
const CLEARABLE: ReadonlySet<string> = new Set(["details", "deadline", "meanwhile", "waiting"]);

export function isPulseRecordKind(kind: string): kind is PulseRecordKind {
  return (PULSE_RECORD_KINDS as ReadonlyArray<string>).includes(kind);
}

/** Whether `value` is a group key: a name already folded by the scoped-rule key rule. */
export function isGroupKey(value: unknown): value is string {
  return typeof value === "string" && value !== "" && scopedRuleKey(value) === value;
}

const oneOf = (list: ReadonlyArray<string>, value: unknown): boolean =>
  typeof value === "string" && list.includes(value);
const positive = (value: unknown): boolean =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
const text = (value: unknown): boolean => typeof value === "string" && value !== "";
const textOrNull = (value: unknown): boolean => value === null || text(value);
const dateOrNull = (value: unknown): boolean => value === null || isCalendarDate(value);
const waitingOrNull = (value: unknown): boolean => value === null || oneOf(PULSE_WAITING, value);

/** The first field of `fields` that `valid` refuses in `body`, or `null`. */
function firstBad(
  body: Body,
  fields: Readonly<Record<string, (v: unknown) => boolean>>,
): string | null {
  for (const [field, valid] of Object.entries(fields)) {
    if (!(field in body)) return `${field} is missing`;
    if (!valid(body[field])) return `${field} is invalid`;
  }
  return null;
}

/** The rules on an item's kind, waiting and meanwhile (spec "An item says whether its agent waits"). */
export function itemRuleProblem(
  kind: unknown,
  waiting: unknown,
  meanwhile: unknown,
): { readonly field: "waiting" | "meanwhile"; readonly message: string } | null {
  if (kind === "notice") {
    if (waiting !== null) return { field: "waiting", message: "a notice carries no waiting" };
    if (meanwhile !== null) return { field: "meanwhile", message: "a notice carries no meanwhile" };
    return null;
  }
  if (waiting === null) {
    return { field: "waiting", message: `a ${String(kind)} needs waiting (blocked or continuing)` };
  }
  if (waiting === "continuing" && meanwhile === null) {
    return { field: "meanwhile", message: "continuing needs a meanwhile line" };
  }
  return null;
}

/** The check of each field an edit sets, by name. */
const EDIT_VALIDATORS: Readonly<Record<PulseEditField, (value: unknown) => boolean>> = {
  kind: (value) => oneOf(PULSE_ITEM_KINDS, value),
  summary: (value) => text(value),
  details: (value) => text(value),
  waiting: (value) => oneOf(PULSE_WAITING, value),
  meanwhile: (value) => text(value),
  deadline: (value) => isCalendarDate(value),
};

function editRejection(fields: unknown): string | null {
  if (typeof fields !== "object" || fields === null || Array.isArray(fields)) {
    return "fields must be an object";
  }
  const entries = Object.entries(fields).filter(([name]) =>
    (PULSE_EDIT_FIELDS as ReadonlyArray<string>).includes(name),
  );
  if (entries.length === 0) return "fields names no field an edit sets";
  for (const [name, value] of entries) {
    if (value === null) {
      if (!CLEARABLE.has(name)) return `fields.${name} cannot be cleared`;
      continue;
    }
    if (!EDIT_VALIDATORS[name as PulseEditField](value)) return `fields.${name} is invalid`;
  }
  return null;
}

function linesRejection(body: Body): string | null {
  for (const part of ["recent", "next"] as const) {
    const list = body[part];
    if (!Array.isArray(list) || list.length > PULSE_LINES_MAX || !list.every(text)) {
      return `${part} must be a list of at most ${PULSE_LINES_MAX} lines`;
    }
  }
  return null;
}

/**
 * Why a body of `kind` is refused, or `null` when it is valid. Every kind
 * carries `authority` (`agent` or `human`; an answer `human` only).
 */
export function pulseBodyRejection(kind: string, body: Body): string | null {
  if (!isPulseRecordKind(kind)) return `unknown pulse record kind ${kind}`;
  const authority =
    kind === PULSE_ANSWER_KIND
      ? (v: unknown) => v === "human"
      : (v: unknown) => oneOf(PULSE_AUTHORITIES, v);
  switch (kind) {
    case PULSE_SLOT_KIND:
      return firstBad(body, {
        ref: isUlid,
        slot: positive,
        replaces: (v) => v === null || isUlid(v),
        authority,
      });
    case PULSE_ITEM_KIND:
      return (
        firstBad(body, {
          ref: isUlid,
          claim: isUlid,
          n: positive,
          project: isGroupKey,
          kind: (v) => oneOf(PULSE_ITEM_KINDS, v),
          summary: text,
          details: textOrNull,
          waiting: waitingOrNull,
          meanwhile: textOrNull,
          deadline: dateOrNull,
          key: (v) => v === null || isPulseKey(v),
          session: textOrNull,
          authority,
        }) ??
        itemRuleProblem(body["kind"], body["waiting"], body["meanwhile"])?.message ??
        null
      );
    case PULSE_NUMBER_KIND:
      return firstBad(body, { item: isUlid, claim: isUlid, n: positive, authority });
    case PULSE_EDIT_KIND:
      return (
        firstBad(body, { item: isUlid, fields: () => true, authority }) ??
        editRejection(body["fields"])
      );
    case PULSE_STATE_KIND:
      return (
        firstBad(body, {
          ref: isUlid,
          item: isUlid,
          round: positive,
          state: (v) => oneOf(PULSE_CLOSE_STATES, v),
          answer: textOrNull,
          keep_until: dateOrNull,
          checkpoint: textOrNull,
          authority,
        }) ??
        ("sees" in body && body["sees"] !== null && !isUlid(body["sees"])
          ? "sees is invalid"
          : null)
      );
    case PULSE_ANSWER_KIND:
      return firstBad(body, { item: isUlid, text, authority });
    case PULSE_REOPEN_KIND:
      return firstBad(body, {
        item: isUlid,
        closes: isUlid,
        reason: text,
        waiting: waitingOrNull,
        meanwhile: textOrNull,
        authority,
      });
    case PULSE_LINES_KIND:
      return (
        firstBad(body, {
          project: isGroupKey,
          now: textOrNull,
          recent: () => true,
          next: () => true,
          authority,
        }) ?? linesRejection(body)
      );
    case PULSE_CHECKPOINT_KIND:
      return firstBad(body, { project: isGroupKey, label: text, authority });
    case PULSE_ARCHIVE_KIND:
      return (
        firstBad(body, {
          item: isUlid,
          round: positive,
          reason: (v) => oneOf(PULSE_ARCHIVE_REASONS, v),
          authority,
        }) ??
        ("closes" in body && body["closes"] !== null && !isUlid(body["closes"])
          ? "closes is invalid"
          : null)
      );
  }
}
