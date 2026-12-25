/**
 * Board records: card ids and the validation of every kind of design D2
 * (change task-board, WP1).
 *
 * {@link validateBoardRecord} is the first line: the writer refuses a
 * malformed record before writing it, naming the field. The fold
 * (`fold.ts`) runs the same check again and lists a malformed record an
 * old or foreign writer wrote as refused, applying nothing of it.
 *
 * No board record carries a privacy field: every board record is private
 * (design L1), so `privacy` and `private` are refused in a body.
 */

import { VAULT_ID_FIELD } from "../store/constants.ts";
import { isAuthority } from "../store/fold.ts";
import type { RecordBody } from "../store-engine/index.ts";
import { isUlid } from "../store-engine/index.ts";
import { newUlid } from "../store/ulid.ts";
import {
  BOARD_FIELD_GROUPS,
  BOARD_LINE_MAX_CHARS,
  BOARD_PROJECTED_IDENTITY_MAX_CHARS,
  BOARD_TEXT_MAX_CHARS,
  BOARD_TITLE_MAX_CHARS,
  BOARD_PLACEMENT_KIND,
  BOARD_RECEIPT_KIND,
  BOARD_RECORD_KINDS,
  BOARD_RULES,
  BOARD_DONE_KIND,
  BOARD_UNDO_KIND,
  CARD_ACK_KIND,
  CARD_CLAIM_KIND,
  CARD_CLOSE_KIND,
  CARD_CREATE_KIND,
  CARD_DEFER_KIND,
  CARD_EDIT_KIND,
  CARD_EVIDENCE_KIND,
  CARD_EXPIRE_KIND,
  CARD_ID_PREFIX,
  CARD_MOVE_KIND,
  CARD_NOTE_KIND,
  CARD_PROPOSAL_KIND,
  CARD_RELEASE_KIND,
  CARD_REOPEN_KIND,
  CLOSE_REASONS,
  CLOSE_REASONS_WITH_TARGET,
  COLUMN_DOING,
  COLUMN_WAITING,
  CREATE_COLUMNS,
  EVIDENCE_ROLES,
  MOVE_COLUMNS,
  ORIGIN_KINDS,
  PROJECT_VIA,
  PROJECTED_KINDS,
  PROPOSAL_KINDS,
  REFUSAL_INVALID_PROJECT,
  RULE_CORROBORATED,
  RULE_EXPIRY,
  RULE_OBSERVED,
  WAITING_ON,
  type BoardActor,
  type BoardRecordKind,
  type CloseReason,
} from "./constants.ts";
import { boardProjectKey } from "./project.ts";

/** Why a record is malformed: the field and the reason. */
export interface BoardRecordProblem {
  readonly field: string;
  readonly reason: string;
}

/** One evidence quote with its provenance (design D7.1). */
export interface BoardEvidenceEntry {
  readonly quote: string;
  readonly session: string | null;
  readonly turn: number | null;
  readonly role: (typeof EVIDENCE_ROLES)[number];
  readonly span: { readonly start: number; readonly end: number } | null;
  /** The session's lineage root, or `unknown` when it could not be resolved. */
  readonly lineage_root: string;
  readonly checked: boolean;
  readonly generated: boolean;
}

/** A new card id: a ULID of `nowMs` (design D2 item 1). */
export function newCardId(nowMs: number): string {
  return newUlid(nowMs);
}

/** The short identity of a card: `c-` and the id's last eight characters, lower case. */
export function shortCardId(id: string): string {
  return `${CARD_ID_PREFIX}${id.slice(-8).toLowerCase()}`;
}

/** Whether `value` is a card identity: a short identity or a card ULID. */
export function isCardIdentity(value: string): boolean {
  return /^c-[0-9a-z]{8}$/.test(value) || isUlid(value);
}

/** A pledge's or an obligation's slug: a file name of its lane, with no path, reserved or control character. */
const SLUG_RE = /^[^\s/\\:*?"<>|@]+$/u;

const isSlug = (value: string): boolean =>
  SLUG_RE.test(value) && !value.endsWith(".") && [...value].every((c) => c.codePointAt(0)! >= 0x20);

/** A topic item's id, as the topic records accept it (`src/core/topics/records.ts`). */
const ITEM_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** Whether `rest` has the id form of the projected `kind` (design D4, the identity column). */
function projectedRestHolds(kind: string, rest: string): boolean {
  if (kind === "pledge") return isSlug(rest);
  if (kind === "obligation") {
    const at = rest.lastIndexOf("@");
    if (at <= 0) return false;
    const slug = rest.slice(0, at);
    return isSlug(slug) && isDay(rest.slice(at + 1));
  }
  if (kind === "milestone") {
    const slash = rest.indexOf("/");
    return slash > 0 && isUlid(rest.slice(0, slash)) && ITEM_ID_RE.test(rest.slice(slash + 1));
  }
  return false;
}

/**
 * Whether `value` is the identity of a projected item (design D4):
 * `pledge:<slug>`, `obligation:<slug>@<due date>` or
 * `milestone:<topic id>/<item id>`, of at most
 * {@link BOARD_PROJECTED_IDENTITY_MAX_CHARS} characters.
 */
export function isProjectedIdentity(value: unknown): value is string {
  if (typeof value !== "string" || isCardIdentity(value)) return false;
  if (value.length > BOARD_PROJECTED_IDENTITY_MAX_CHARS) return false;
  const colon = value.indexOf(":");
  if (colon <= 0) return false;
  const kind = value.slice(0, colon);
  return (
    (PROJECTED_KINDS as ReadonlyArray<string>).includes(kind) &&
    projectedRestHolds(kind, value.slice(colon + 1))
  );
}

/** Fields no card has (spec board-cards "Fields the card does not have"). */
const ABSENT_FIELDS = Object.freeze(["priority", "estimate", "sprint", "assignee"]);

/** Fields no board record has: every board record is private (design L1). */
const PRIVACY_FIELDS = Object.freeze(["privacy", "private"]);

/** Fields a placement or a receipt never holds: it is not a twin of the item (design D4). */
const PROJECTED_TEXT_FIELDS = Object.freeze([
  "title",
  "due",
  "completed",
  "completion",
  "fulfilled",
]);

/** The kinds that carry the card they concern in `card`. */
const CARD_KINDS: ReadonlySet<string> = new Set([
  CARD_CREATE_KIND,
  CARD_MOVE_KIND,
  CARD_CLOSE_KIND,
  CARD_REOPEN_KIND,
  CARD_DEFER_KIND,
  CARD_EXPIRE_KIND,
  CARD_EDIT_KIND,
  CARD_EVIDENCE_KIND,
  CARD_CLAIM_KIND,
  CARD_RELEASE_KIND,
  CARD_NOTE_KIND,
  CARD_PROPOSAL_KIND,
  CARD_ACK_KIND,
]);

/** The kinds that need `seen`: every transition (design D2 item 3, D3.5). */
const SEEN_KINDS: ReadonlySet<string> = new Set([
  CARD_MOVE_KIND,
  CARD_CLOSE_KIND,
  CARD_REOPEN_KIND,
  CARD_DEFER_KIND,
  CARD_EXPIRE_KIND,
  CARD_EDIT_KIND,
  CARD_EVIDENCE_KIND,
  CARD_CLAIM_KIND,
  CARD_RELEASE_KIND,
  CARD_NOTE_KIND,
  CARD_PROPOSAL_KIND,
  CARD_ACK_KIND,
  BOARD_PLACEMENT_KIND,
  BOARD_DONE_KIND,
  BOARD_UNDO_KIND,
]);

/**
 * The fields every board record may carry (design D2 item 3), and the
 * vault id the store stamps on every record it appends (`VAULT_ID_FIELD`).
 */
const COMMON_FIELDS = Object.freeze(["authority", "seen", "retry", "relay", VAULT_ID_FIELD]);

/**
 * The fields each kind may carry besides {@link COMMON_FIELDS} (design D2):
 * a record carrying any other field is refused, naming it.
 */
const KIND_FIELDS: Readonly<Record<BoardRecordKind, ReadonlyArray<string>>> = Object.freeze({
  [CARD_CREATE_KIND]: [
    "card",
    "title",
    "column",
    "origin",
    "source",
    "evidence",
    "debtor",
    "due",
    "waiting_for",
    "waiting_on",
    "parent",
    "discovered_from",
    "topic",
    "project",
    "project_via",
  ],
  [CARD_MOVE_KIND]: ["card", "to", "waiting_for", "waiting_on", "rule", "references"],
  [CARD_CLOSE_KIND]: ["card", "reason", "into", "evidence"],
  [CARD_REOPEN_KIND]: ["card"],
  [CARD_DEFER_KIND]: ["card", "until", "condition"],
  [CARD_EXPIRE_KIND]: ["card", "rule"],
  [CARD_EDIT_KIND]: [
    "card",
    "title",
    "due",
    "waiting_for",
    "waiting_on",
    "topic",
    "parent",
    "project",
    "project_via",
    "rule",
    "references",
  ],
  [CARD_EVIDENCE_KIND]: ["card", "evidence"],
  [CARD_CLAIM_KIND]: ["card", "session"],
  [CARD_RELEASE_KIND]: ["card"],
  [CARD_NOTE_KIND]: ["card", "progress", "remainder", "session"],
  [CARD_PROPOSAL_KIND]: ["card", "proposal", "into"],
  [CARD_ACK_KIND]: ["card", "proposal"],
  [BOARD_PLACEMENT_KIND]: ["identity", "column", "waiting_for", "waiting_on", "claim"],
  [BOARD_RECEIPT_KIND]: ["identity"],
  [BOARD_DONE_KIND]: ["identity", "actor", "evidence"],
  [BOARD_UNDO_KIND]: ["target", "evidence"],
});

/**
 * The kinds that carry `rule` for {@link RULE_OBSERVED} alone. Evidence is one
 * by its form; the permission table (`permitObserved`) refuses it.
 */
const OBSERVED_KINDS: ReadonlySet<string> = new Set([
  CARD_CREATE_KIND,
  CARD_CLOSE_KIND,
  CARD_EVIDENCE_KIND,
  CARD_NOTE_KIND,
]);

/** The fields a `card-edit` may change. */
const EDIT_FIELDS = Object.freeze([
  "title",
  "due",
  "waiting_for",
  "waiting_on",
  "topic",
  "parent",
  "project",
]);

const problem = (field: string, reason: string): BoardRecordProblem => ({ field, reason });

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** Characters of `value`: code points, as the project name counts them. */
const charsOf = (value: string): number => [...value].length;

/** A non-blank text of at most `max` characters (several lines allowed). */
function isTextWithin(value: unknown, max: number): value is string {
  return isText(value) && charsOf(value) <= max;
}

/** A non-blank text on one line of at most `max` characters. */
function isLineWithin(value: unknown, max: number = BOARD_LINE_MAX_CHARS): value is string {
  return isTextWithin(value, max) && !/[\r\n\u2028\u2029]/u.test(value);
}

function isLine(value: unknown): value is string {
  return isLineWithin(value);
}

/** A title: one line of at most {@link BOARD_TITLE_MAX_CHARS} characters. */
const isTitle = (value: unknown): value is string => isLineWithin(value, BOARD_TITLE_MAX_CHARS);

function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isSourcePointer(value: unknown): boolean {
  if (!isLine(value)) return false;
  const match = /^(session|note|card):(.+)$/.exec(value);
  if (match === null) return false;
  return match[1] === "card" ? isUlid(match[2]) : match[2]!.trim() !== "";
}

function isDebtor(value: unknown): boolean {
  return value === "user" || (isLine(value) && /^agent:\S+$/.test(value));
}

function isActorName(value: unknown): value is string {
  return value === "human" || (isLine(value) && /^agent:\S+$/.test(value));
}

function evidenceEntryProblem(entry: unknown): string | null {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    return "an evidence entry must be an object";
  }
  const e = entry as Record<string, unknown>;
  if (!isText(e["quote"])) return "an evidence entry needs its quote";
  if (!isTextWithin(e["quote"], BOARD_TEXT_MAX_CHARS)) {
    return `an evidence quote holds at most ${BOARD_TEXT_MAX_CHARS} characters`;
  }
  if (!(EVIDENCE_ROLES as ReadonlyArray<unknown>).includes(e["role"])) {
    return `an evidence entry's role must be one of ${EVIDENCE_ROLES.join(", ")}`;
  }
  if (!isText(e["lineage_root"])) return "an evidence entry needs its lineage_root";
  if (typeof e["checked"] !== "boolean") return "an evidence entry needs checked";
  if (typeof e["generated"] !== "boolean") return "an evidence entry needs generated";
  if (e["session"] !== undefined && e["session"] !== null && !isText(e["session"])) {
    return "an evidence entry's session must be a text";
  }
  if (e["turn"] !== undefined && e["turn"] !== null && !isNonNegativeInt(e["turn"])) {
    return "an evidence entry's turn must be a non-negative integer";
  }
  const span = e["span"];
  if (span !== undefined && span !== null) {
    const s = span as Record<string, unknown>;
    if (
      typeof span !== "object" ||
      !isNonNegativeInt(s["start"]) ||
      !isNonNegativeInt(s["end"]) ||
      s["end"] < s["start"]
    ) {
      return "an evidence entry's span must be { start, end } with end not before start";
    }
  }
  return null;
}

/** The evidence entries of a create or an evidence record, or a problem. */
function evidenceListProblem(value: unknown): string | null {
  if (!Array.isArray(value) || value.length === 0) return "at least one evidence quote is required";
  for (const entry of value) {
    const reason = evidenceEntryProblem(entry);
    if (reason !== null) return reason;
  }
  return null;
}

function seenProblem(value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "seen must map field groups to the head record ids read";
  }
  for (const [group, heads] of Object.entries(value)) {
    if (!(BOARD_FIELD_GROUPS as ReadonlyArray<string>).includes(group)) {
      return `seen names "${group}", which is not a field group`;
    }
    if (!Array.isArray(heads) || !heads.every((id) => isUlid(id))) {
      return `seen.${group} must be a list of record ids`;
    }
  }
  return null;
}

function projectProblem(body: RecordBody, nullable: boolean): BoardRecordProblem | null {
  const project = body["project"];
  if (project === undefined || (nullable && project === null)) {
    return body["project_via"] !== undefined
      ? problem("project_via", "project_via needs a project")
      : null;
  }
  if (typeof project !== "string" || boardProjectKey(project) === null) {
    return problem("project", REFUSAL_INVALID_PROJECT);
  }
  if (boardProjectKey(project) !== project) {
    return problem("project", "a stored project is a project key");
  }
  if (!(PROJECT_VIA as ReadonlyArray<unknown>).includes(body["project_via"])) {
    return problem("project_via", `project_via must be one of ${PROJECT_VIA.join(", ")}`);
  }
  return null;
}

function waitingProblem(body: RecordBody, waiting: boolean): BoardRecordProblem | null {
  const waitingOn = body["waiting_on"];
  if (waitingOn !== undefined && !(WAITING_ON as ReadonlyArray<unknown>).includes(waitingOn)) {
    return problem("waiting_on", `waiting_on must be one of ${WAITING_ON.join(", ")}`);
  }
  if (waiting && !isText(body["waiting_for"])) {
    return problem("waiting_for", "a card waits for something: waiting_for is required");
  }
  if (waiting && !isLine(body["waiting_for"])) {
    return problem(
      "waiting_for",
      `waiting_for is one line of at most ${BOARD_LINE_MAX_CHARS} characters`,
    );
  }
  if (!waiting && (body["waiting_for"] !== undefined || waitingOn !== undefined)) {
    return problem("waiting_for", "waiting_for and waiting_on belong to a Waiting card");
  }
  return null;
}

function cardRefProblem(body: RecordBody, field: string, card: unknown): BoardRecordProblem | null {
  const value = body[field];
  if (value === undefined || value === null) return null;
  if (!isUlid(value)) return problem(field, `${field} must be a card id`);
  if (value === card) return problem(field, `${field} cannot be the card itself`);
  return null;
}

const TITLE_REASON = `a card needs a one-line title of at most ${BOARD_TITLE_MAX_CHARS} characters`;

function createProblem(body: RecordBody): BoardRecordProblem | null {
  if (!isTitle(body["title"])) return problem("title", TITLE_REASON);
  const columns =
    body["rule"] === RULE_OBSERVED ? [...CREATE_COLUMNS, COLUMN_DOING] : CREATE_COLUMNS;
  if (!(columns as ReadonlyArray<unknown>).includes(body["column"])) {
    return problem("column", `a card is created in one of ${columns.join(", ")}`);
  }
  if (!(ORIGIN_KINDS as ReadonlyArray<unknown>).includes(body["origin"])) {
    return problem("origin", `origin must be one of ${ORIGIN_KINDS.join(", ")}`);
  }
  if (!isSourcePointer(body["source"])) {
    return problem("source", "a card needs its source: session:<id>, note:<path> or card:<id>");
  }
  const evidence = evidenceListProblem(body["evidence"]);
  if (evidence !== null) return problem("evidence", evidence);
  if (!isDebtor(body["debtor"])) return problem("debtor", "debtor must be user or agent:<name>");
  if (body["due"] !== undefined && !isDay(body["due"])) {
    return problem("due", "due must be a date YYYY-MM-DD");
  }
  const waiting = waitingProblem(body, body["column"] === COLUMN_WAITING);
  if (waiting !== null) return waiting;
  for (const field of ["parent", "discovered_from"]) {
    const ref = cardRefProblem(body, field, body["card"]);
    if (ref !== null) return ref;
  }
  if (body["topic"] !== undefined && !isUlid(body["topic"])) {
    return problem("topic", "topic must be a topic id");
  }
  return projectProblem(body, false);
}

function closeProblem(body: RecordBody): BoardRecordProblem | null {
  const reason = body["reason"];
  if (!(CLOSE_REASONS as ReadonlyArray<unknown>).includes(reason)) {
    return problem("reason", `a close needs a reason: ${CLOSE_REASONS.join(", ")}`);
  }
  if (CLOSE_REASONS_WITH_TARGET.includes(reason as CloseReason)) {
    if (!isUlid(body["into"]))
      return problem("into", `${String(reason)} names the card it goes into`);
    if (body["into"] === body["card"]) return problem("into", "a card cannot go into itself");
  } else if (body["into"] !== undefined) {
    return problem("into", "only a merge or a supersede names a card in into");
  }
  if (body["evidence"] !== undefined && !isTextWithin(body["evidence"], BOARD_TEXT_MAX_CHARS)) {
    return problem(
      "evidence",
      `a close's evidence is a text of at most ${BOARD_TEXT_MAX_CHARS} characters`,
    );
  }
  return null;
}

function editProblem(body: RecordBody): BoardRecordProblem | null {
  if (!EDIT_FIELDS.some((field) => body[field] !== undefined)) {
    return problem("card", `an edit changes one of ${EDIT_FIELDS.join(", ")}`);
  }
  if (body["title"] !== undefined && !isTitle(body["title"])) {
    return problem("title", TITLE_REASON);
  }
  if (body["due"] !== undefined && body["due"] !== null && !isDay(body["due"])) {
    return problem("due", "due must be a date YYYY-MM-DD or null");
  }
  const waitingOn = body["waiting_on"];
  if (waitingOn !== undefined && !(WAITING_ON as ReadonlyArray<unknown>).includes(waitingOn)) {
    return problem("waiting_on", `waiting_on must be one of ${WAITING_ON.join(", ")}`);
  }
  const waitingFor = body["waiting_for"];
  if (waitingFor !== undefined && waitingFor !== null && !isLine(waitingFor)) {
    return problem(
      "waiting_for",
      `waiting_for must be one line of at most ${BOARD_LINE_MAX_CHARS} characters, or null`,
    );
  }
  if (body["topic"] !== undefined && body["topic"] !== null && !isUlid(body["topic"])) {
    return problem("topic", "topic must be a topic id or null");
  }
  const parent = cardRefProblem(body, "parent", body["card"]);
  if (parent !== null) return parent;
  return projectProblem(body, true);
}

function projectedProblem(body: RecordBody): BoardRecordProblem | null {
  const identity = body["identity"];
  if (typeof identity === "string" && isCardIdentity(identity)) {
    return problem("identity", "names a card; a projected item's identity is required");
  }
  if (!isProjectedIdentity(identity)) {
    return problem("identity", "a projected item's identity (pledge:, obligation:, milestone:)");
  }
  for (const field of PROJECTED_TEXT_FIELDS) {
    if (body[field] !== undefined)
      return problem(field, `a ${field} belongs to the item's own record`);
  }
  return null;
}

function kindProblem(kind: BoardRecordKind, body: RecordBody, actor: BoardActor) {
  switch (kind) {
    case CARD_CREATE_KIND:
      return createProblem(body);
    case CARD_MOVE_KIND:
      if (!(MOVE_COLUMNS as ReadonlyArray<unknown>).includes(body["to"])) {
        return problem("to", `a move goes to one of ${MOVE_COLUMNS.join(", ")}`);
      }
      if (body["rule"] === RULE_CORROBORATED && body["references"] === undefined) {
        return problem("references", "a corroborated move names its evidence records");
      }
      return waitingProblem(body, body["to"] === COLUMN_WAITING);
    case CARD_CLOSE_KIND:
      return closeProblem(body);
    case CARD_DEFER_KIND:
      if ((body["until"] === undefined) === (body["condition"] === undefined)) {
        return problem("until", "a deferral names a date in until or a text in condition");
      }
      if (body["until"] !== undefined && !isDay(body["until"])) {
        return problem("until", "until must be a date YYYY-MM-DD");
      }
      if (body["condition"] !== undefined && !isLine(body["condition"])) {
        return problem(
          "condition",
          `condition is one line of at most ${BOARD_LINE_MAX_CHARS} characters`,
        );
      }
      return null;
    case CARD_EXPIRE_KIND:
      return body["rule"] === RULE_EXPIRY ? null : problem("rule", "an expiry names rule: expiry");
    case CARD_EDIT_KIND:
      return editProblem(body);
    case CARD_EVIDENCE_KIND: {
      const evidence = evidenceListProblem(body["evidence"]);
      return evidence === null ? null : problem("evidence", evidence);
    }
    case CARD_NOTE_KIND: {
      if (!isText(body["progress"]) && !isText(body["remainder"])) {
        return problem("progress", "a note holds progress or a remainder");
      }
      for (const field of ["progress", "remainder"]) {
        if (body[field] !== undefined && !isLine(body[field])) {
          return problem(
            field,
            `${field} is one line of at most ${BOARD_LINE_MAX_CHARS} characters`,
          );
        }
      }
      return null;
    }
    case CARD_PROPOSAL_KIND:
      if (!(PROPOSAL_KINDS as ReadonlyArray<unknown>).includes(body["proposal"])) {
        return problem("proposal", `proposal must be one of ${PROPOSAL_KINDS.join(", ")}`);
      }
      return cardRefProblem(body, "into", body["card"]);
    case CARD_ACK_KIND:
      return isUlid(body["proposal"])
        ? null
        : problem("proposal", "an ack names the proposal record");
    case BOARD_PLACEMENT_KIND: {
      const projected = projectedProblem(body);
      if (projected !== null) return projected;
      if (!(MOVE_COLUMNS as ReadonlyArray<unknown>).includes(body["column"])) {
        return problem("column", `a placement holds one of ${MOVE_COLUMNS.join(", ")}`);
      }
      if (body["claim"] !== undefined && typeof body["claim"] !== "boolean") {
        return problem("claim", "claim must be true (claim) or false (release)");
      }
      return waitingProblem(body, body["column"] === COLUMN_WAITING);
    }
    case BOARD_RECEIPT_KIND:
      if (!isText(body["retry"])) return problem("retry", "a receipt names its retry key");
      return projectedProblem(body);
    case BOARD_DONE_KIND: {
      const projected = projectedProblem(body);
      if (projected !== null) return projected;
      if (!isActorName(body["actor"]))
        return problem("actor", "actor must be human or agent:<name>");
      const byAgent = actor === "agent" || String(body["actor"]).startsWith("agent:");
      if (byAgent && !isText(body["evidence"]) && !isText(body["relay"])) {
        return problem("evidence", "an agent's completion carries evidence or relay");
      }
      if (body["evidence"] !== undefined && !isTextWithin(body["evidence"], BOARD_TEXT_MAX_CHARS)) {
        return problem(
          "evidence",
          `evidence is a text of at most ${BOARD_TEXT_MAX_CHARS} characters`,
        );
      }
      return null;
    }
    case BOARD_UNDO_KIND:
      return isUlid(body["target"])
        ? null
        : problem("target", "an undo names the record it undoes");
    default:
      return null;
  }
}

/**
 * Validate one board record of `kind` with `body`, written by `actor`:
 * `null` when it may be written, otherwise the field and the reason.
 */
export function validateBoardRecord(
  kind: string,
  body: RecordBody,
  actor: BoardActor,
): BoardRecordProblem | null {
  if (!(BOARD_RECORD_KINDS as ReadonlyArray<string>).includes(kind)) {
    return problem("kind", `"${kind}" is not a board record kind`);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return problem("body", "a record body is an object");
  }
  for (const field of PRIVACY_FIELDS) {
    if (body[field] !== undefined) return problem(field, "every board record is private");
  }
  for (const field of ABSENT_FIELDS) {
    if (body[field] !== undefined) return problem(field, `a card has no ${field}`);
  }
  if (!isAuthority(body["authority"])) {
    return problem("authority", "authority must be human, agent or model");
  }
  if (
    body["rule"] !== undefined &&
    !(BOARD_RULES as ReadonlyArray<unknown>).includes(body["rule"])
  ) {
    return problem("rule", `rule must be one of ${BOARD_RULES.join(", ")}`);
  }
  for (const field of ["relay", "retry"]) {
    if (body[field] !== undefined && !isLine(body[field])) {
      return problem(
        field,
        `${field} must be one line of at most ${BOARD_LINE_MAX_CHARS} characters`,
      );
    }
  }
  const allowed = KIND_FIELDS[kind as BoardRecordKind];
  for (const field of Object.keys(body)) {
    if (body[field] === undefined) continue;
    if (field === "rule" && body[field] === RULE_OBSERVED && OBSERVED_KINDS.has(kind)) continue;
    if (!COMMON_FIELDS.includes(field) && !allowed.includes(field)) {
      return problem(field, `a ${kind} record does not carry ${field}`);
    }
  }
  // The session a claim or a note was made in (D2, D9.8): one line, like the other line fields.
  if (body["session"] !== undefined && !isLine(body["session"])) {
    return problem(
      "session",
      `session must be one line of at most ${BOARD_LINE_MAX_CHARS} characters`,
    );
  }
  const references = body["references"];
  if (
    references !== undefined &&
    (!Array.isArray(references) || !references.every((id) => isUlid(id)))
  ) {
    return problem("references", "references must be a list of record ids");
  }
  if (CARD_KINDS.has(kind) && !isUlid(body["card"])) {
    return problem("card", "a card record names its card id");
  }
  if (SEEN_KINDS.has(kind) && body["seen"] === undefined) {
    return problem("seen", "a transition carries the heads its writer read");
  }
  if (body["seen"] !== undefined) {
    const seen = seenProblem(body["seen"]);
    if (seen !== null) return problem("seen", seen);
  }
  return kindProblem(kind as BoardRecordKind, body, actor);
}
