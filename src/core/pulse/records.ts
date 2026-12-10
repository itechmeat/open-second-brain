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
 * The kinds beside 2.2.0 that change an item, `pulse-raise` and
 * `pulse-transition`, `pulse-renumber` and `pulse-archive-2`, carry
 * `text`, the sentence the owner reads for that change (design D15): the
 * agent's `change_text`, or the fixed sentence the product writes where
 * no agent acts. A `pulse-lines-session` carries the sentence of its
 * write since 2.5.0 (change pulse-spoken-text); a record without it reads
 * as `null`. The sentence is
 * stored resolved, so the board shows the same list whatever the board
 * language later becomes.
 * Text limits are the write path's (`text-shape.ts`); here a text is only
 * a string, so a record a later release wrote with a longer text still
 * folds. A close's `sees` (the id of the latest owner answer the writing
 * device held) is a ULID or `null`; a record without it reads as `null`.
 */

import { scopedRuleKey } from "../brain/scoped-rule-key.ts";
import { isUlid } from "../store/ulid.ts";
import {
  PULSE_ADOPT_KIND,
  PULSE_ANSWER_KIND,
  PULSE_ARCHIVE_2_KIND,
  PULSE_ARCHIVE_KIND,
  PULSE_ARCHIVE_REASONS,
  PULSE_AUTHORITIES,
  PULSE_CHECKPOINT_DECLARED_KIND,
  PULSE_CHECKPOINT_KIND,
  PULSE_CLOSE_STATES,
  PULSE_EDIT_KIND,
  PULSE_ITEM_KIND,
  PULSE_ITEM_KINDS,
  PULSE_LETTERS_RE,
  PULSE_LINES_KIND,
  PULSE_LINES_MAX,
  PULSE_LINES_SESSION_KIND,
  PULSE_MOVE_KIND,
  PULSE_NUMBER_KIND,
  PULSE_OUTSIDE_ID,
  PULSE_OUTSIDE_LETTERS,
  PULSE_PROJECT_KIND,
  PULSE_PROJECT_ORIGINS,
  PULSE_RAISE_KIND,
  PULSE_RECORD_KINDS,
  PULSE_RENAME_KIND,
  PULSE_RENUMBER_KIND,
  PULSE_REOPEN_KIND,
  PULSE_SESSION_END_KIND,
  PULSE_SLOT_KIND,
  PULSE_STATE_KIND,
  PULSE_TRANSITION_KIND,
  PULSE_TRANSITION_OPS,
  PULSE_V2_RECORD_KINDS,
  PULSE_WAITING,
  type PulseRecordKind,
  type PulseTransitionOp,
  type PulseV2RecordKind,
} from "./constants.ts";
import { isCalendarDate, isLanguageTag, isPulseKey } from "./text-shape.ts";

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

function editRejection(fields: unknown, replaces: boolean): string | null {
  if (typeof fields !== "object" || fields === null || Array.isArray(fields)) {
    return "fields must be an object";
  }
  // An edit that replaces notices may set no field (design D9.1).
  if (replaces && Object.keys(fields).length === 0) return null;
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

// ---------------------------------------------------------------------------
// The kinds beside 2.2.0 (design D12)
// ---------------------------------------------------------------------------

export function isPulseV2RecordKind(kind: string): kind is PulseV2RecordKind {
  return (PULSE_V2_RECORD_KINDS as ReadonlyArray<string>).includes(kind);
}

/** A project's letters: two to four lower-case letters and digits, the last a letter, never the `q` of outside projects. */
export const isPulseLetters = (value: unknown): value is string =>
  typeof value === "string" && PULSE_LETTERS_RE.test(value) && value !== PULSE_OUTSIDE_LETTERS;

/** A project id a record names a group by: a project's ULID, or `outside`. */
const projectIdOrOutside = (value: unknown): boolean => value === PULSE_OUTSIDE_ID || isUlid(value);

/** `agent` or `human`: the authority every new kind carries. */
const anyAuthority = (value: unknown): boolean => oneOf(PULSE_AUTHORITIES, value);

/** A number claim: `{ n }` with `n` a positive whole number. */
const claimOf = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  positive((value as Record<string, unknown>)["n"]);

const optionalUlid = (body: Body, field: string): string | null =>
  field in body && body[field] !== null && !isUlid(body[field]) ? `${field} is invalid` : null;

/**
 * The ids of the open notices a raise or an edit replaces (change
 * pulse-notices, design D9.1): absent, or a list of item ids.
 */
const ulidList = (value: unknown): boolean => Array.isArray(value) && value.every((v) => isUlid(v));
const optionalUlidList = (body: Body, field: string): string | null =>
  field in body && !ulidList(body[field]) ? `${field} is invalid` : null;

/** The fields of a `pulse-transition`, by its op. */
function transitionRejection(body: Body, authority: (v: unknown) => boolean): string | null {
  const head = firstBad(body, {
    item: isUlid,
    op: (v) => oneOf(PULSE_TRANSITION_OPS, v),
    text,
    authority,
  });
  if (head !== null) return head;
  switch (body["op"] as PulseTransitionOp) {
    case "edited":
      return (
        firstBad(body, { fields: () => true }) ??
        optionalUlidList(body, "replaces") ??
        editRejection(
          body["fields"],
          Array.isArray(body["replaces"]) && body["replaces"].length > 0,
        )
      );
    case "closed":
    case "withdrawn":
      return (
        firstBad(body, {
          ref: isUlid,
          round: positive,
          answer: textOrNull,
          keep_until: dateOrNull,
          checkpoint: textOrNull,
        }) ?? optionalUlid(body, "sees")
      );
    case "reopened":
      return firstBad(body, {
        closes: isUlid,
        reason: text,
        waiting: waitingOrNull,
        meanwhile: textOrNull,
      });
    case "answered":
      return firstBad(body, { answer: text });
  }
}

/** An adoption names exactly one target: a project, or outside projects. */
function adoptRejection(body: Body): string | null {
  const hasProject = "project_id" in body;
  const hasOutside = "outside" in body;
  if (hasProject === hasOutside) return "names a project_id or outside: true, exactly one";
  if (hasProject) return isUlid(body["project_id"]) ? null : "project_id is invalid";
  return body["outside"] === true ? null : "outside is invalid";
}

/**
 * Why a body of a kind of {@link PULSE_V2_RECORD_KINDS} is refused, or
 * `null` when it is valid. Every kind carries `authority` (`agent` or
 * `human`). A record names a group by its project's id (`outside` for
 * outside projects), never by a name; `pulse-raise` and
 * `pulse-transition` carry the change text of design D15.
 */
export function pulseV2BodyRejection(kind: string, body: Body): string | null {
  if (!isPulseV2RecordKind(kind)) return `unknown pulse record kind ${kind}`;
  const authority = anyAuthority;
  switch (kind) {
    case PULSE_PROJECT_KIND:
      return firstBad(body, {
        key: isGroupKey,
        id: isUlid,
        name: text,
        letters: isPulseLetters,
        origin: (v) => oneOf(PULSE_PROJECT_ORIGINS, v),
        authority,
      });
    case PULSE_ADOPT_KIND:
      return firstBad(body, { old_key: isGroupKey, authority }) ?? adoptRejection(body);
    case PULSE_MOVE_KIND:
      // The owner's verb alone writes a move, so the record carries the
      // human authority the verb stamps (as `pulse-answer` does).
      return firstBad(body, {
        item: isUlid,
        project_id: projectIdOrOutside,
        claim: claimOf,
        authority: (v) => v === "human",
      });
    case PULSE_RENAME_KIND:
      return firstBad(body, {
        project_id: isUlid,
        letters: isPulseLetters,
        was: isPulseLetters,
        quote: textOrNull,
        authority,
      });
    case PULSE_RAISE_KIND:
      return (
        firstBad(body, {
          item: isUlid,
          project_id: projectIdOrOutside,
          claim: claimOf,
          kind: (v) => oneOf(PULSE_ITEM_KINDS, v),
          summary: text,
          details: textOrNull,
          waiting: waitingOrNull,
          meanwhile: textOrNull,
          deadline: dateOrNull,
          key: (v) => v === null || isPulseKey(v),
          session: textOrNull,
          text,
          authority,
        }) ??
        optionalUlidList(body, "replaces") ??
        itemRuleProblem(body["kind"], body["waiting"], body["meanwhile"])?.message ??
        ("owner_language" in body && !isLanguageTag(body["owner_language"])
          ? "owner_language is invalid"
          : null)
      );
    case PULSE_TRANSITION_KIND:
      return transitionRejection(body, authority);
    case PULSE_RENUMBER_KIND:
      // A renumber carries no sentence: its fixed one is rendered in the
      // board language (design D15); a `text` an earlier build wrote is
      // a field the check does not name. A renumber of an item 2.2.0
      // numbered names the project whose tokens it claims from (design D2,
      // D5): its group's project, or outside projects.
      return (
        firstBad(body, { item: isUlid, claim: claimOf, authority }) ??
        ("project_id" in body && !projectIdOrOutside(body["project_id"])
          ? "project_id is invalid"
          : null)
      );
    case PULSE_CHECKPOINT_DECLARED_KIND:
      return firstBad(body, { project_id: projectIdOrOutside, label: text, authority });
    case PULSE_ARCHIVE_2_KIND:
      // The product writes the fixed sentence of an archive (design D15).
      return firstBad(body, {
        item: isUlid,
        text,
        round: positive,
        reason: (v) => oneOf(PULSE_ARCHIVE_REASONS, v),
        closes: (v) => v === null || isUlid(v),
        authority,
      });
    case PULSE_LINES_SESSION_KIND:
      return (
        firstBad(body, {
          project_id: projectIdOrOutside,
          session: text,
          now: textOrNull,
          recent: () => true,
          next: () => true,
          authority,
        }) ??
        linesRejection(body) ??
        // The sentence of the write (change pulse-spoken-text) stands
        // beside the fields above, not among them: a record a release
        // before wrote holds none and reads as `null`, and a release
        // before, whose check names the fields above only, ignores it.
        ("text" in body && !text(body["text"]) ? "text is invalid" : null)
      );
    case PULSE_SESSION_END_KIND:
      return firstBad(body, {
        project_id: projectIdOrOutside,
        session: text,
        agent: text,
        authority,
      });
  }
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
        editRejection(body["fields"], false)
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
