/**
 * A capture's items read and checked (change task-board, WP9; design D6,
 * D6.7, D7.1, D9.1): the kinds and the fields an item may carry, the
 * column and the quote's role of each kind, the bounds of the card an item
 * plans (checked by the board's own validator, `validateBoardRecord`, so
 * the bounds of `records.ts` are the only ones: a title one line of at most
 * 200 characters, every other one-line field at most 500, a quote at most
 * 4000; nothing is cut), and its quote checked by the intake's own rules
 * (`checkCaptureQuote`). Nothing here reads a file or writes a record.
 *
 * With the session's turns read (by the caller, before the call), a quote
 * is located in the turns of the role its kind claims (a request the
 * user's, a promise the agent's, any other the agent's or the user's),
 * latest first, and checked there; a quote found in no turn it may claim
 * is refused, never recorded as relayed. Without the turns (a live
 * capture: the server cannot read the running session, design D6.7) it is
 * relayed by the agent or the person, `checked: false`.
 */

import {
  CARD_CREATE_KIND,
  COLUMN_INBOX,
  COLUMN_TODO,
  COLUMN_WAITING,
  REFUSAL_MALFORMED,
  type BoardColumn,
  type EvidenceRole,
  type OriginKind,
  type ProjectVia,
} from "./constants.ts";
import {
  checkCaptureQuote,
  checkCheckpointStepQuote,
  INTAKE_QUOTE_MISSING,
  type SessionIntakeSource,
} from "./intake.ts";
import type { SessionHost } from "../paths/index.ts";
import { locateQuote } from "./provenance.ts";
import { newCardId, validateBoardRecord, type BoardEvidenceEntry } from "./records.ts";
import type { BoardWriteChannel } from "./write.ts";

/** The kinds an agent captures (design D9.1). */
export const CAPTURE_KINDS = Object.freeze([
  "next-step",
  "request",
  "promise",
  COLUMN_WAITING,
  "discovered",
  "finding",
] as const);
export type CaptureKind = (typeof CAPTURE_KINDS)[number];
/** A person's `add` (design D9.2): one To do card, on the `cli` channel only. */
export const CAPTURE_MANUAL = "manual";

/** `board.capture` is `off` (design D6.8). */
export const REFUSAL_CAPTURE_OFF = "capture-off";
export const CAPTURE_OFF_LINE =
  "brain_board: capture is switched off (board.capture is off); every other action still works";
/** An item field a capture does not know. */
export const REFUSAL_UNKNOWN_FIELD = "unknown-field";

/** The fields of a capture item (design D9.1), as the tool names them. */
export const ITEM_FIELDS: ReadonlySet<string> = new Set([
  "kind",
  "title",
  "quote",
  "due",
  "waiting_for",
  "waiting_on",
  "discovered_from",
  "ref",
]);

/** The roles a kind's quote may claim, the one a relayed quote records first. */
export const QUOTE_ROLES: Readonly<Record<string, ReadonlyArray<EvidenceRole>>> = Object.freeze({
  "next-step": ["assistant", "user"],
  request: ["user"],
  promise: ["assistant"],
  waiting: ["user", "assistant"],
  discovered: ["assistant", "user"],
  finding: ["assistant", "user"],
  [CAPTURE_MANUAL]: ["user"],
});

/** The column each kind is created in (design D6). */
export const KIND_COLUMN: Readonly<Record<string, BoardColumn>> = Object.freeze({
  "next-step": COLUMN_TODO,
  request: COLUMN_TODO,
  promise: COLUMN_TODO,
  waiting: COLUMN_WAITING,
  discovered: COLUMN_INBOX,
  finding: COLUMN_INBOX,
  [CAPTURE_MANUAL]: COLUMN_TODO,
});

export type CaptureOutcome =
  | "created"
  | "duplicate"
  | "evidence-added"
  | "accepted"
  | "on-board"
  | "refused";

export interface CaptureRefusal {
  readonly code: string;
  readonly message: string;
  /** The field the refusal names, when one does. */
  readonly field: string | null;
}

/** One item's result. */
export interface CaptureResult {
  /** The item's position in the request, from 0. */
  readonly item: number;
  readonly title: string;
  readonly result: CaptureOutcome;
  /** The card's short identity, or the projected item's identity; `null` on a refusal. */
  readonly identity: string | null;
  /** The card's state after the capture; `null` for a projected item or a refusal. */
  readonly state: string | null;
  readonly project: string | null;
  readonly projectVia: ProjectVia | null;
  readonly refusal: CaptureRefusal | null;
  /** An `on-board` answer whose receipt could not be written: the step is not recorded (D6.4.3). */
  readonly notRecorded?: true;
  /**
   * A `created` or `accepted` card whose quote is relayed (`checked:
   * false`): the agent's or the person's word, not checked against the
   * session (D6.7; lead ruling 1 on the review of WP9). Absent otherwise.
   */
  readonly relayed?: true;
}

export interface CaptureAnswer {
  readonly results: ReadonlyArray<CaptureResult>;
  /** The refusal of the whole call, nothing written; `null` otherwise. */
  readonly refused: CaptureRefusal | null;
  /**
   * The projected items were not read whole: the sources not read (lead
   * ruling 3 on the review of WP9). Absent when the read was whole.
   */
  readonly partial?: { readonly sources: ReadonlyArray<string> };
}

export const refusal = (
  code: string,
  message: string,
  field: string | null = null,
): CaptureRefusal => ({
  code,
  message,
  field,
});

export const str = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

/** One item, its fields read. */
export interface Planned {
  readonly index: number;
  readonly kind: string;
  readonly title: string;
  readonly quote: string;
  readonly debtor: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

/** The planned card of an item checked by the board's validator: the field it breaks, or `null`. */
export function boundsProblem(
  item: Planned,
  entry: BoardEvidenceEntry,
  pointer: string,
  actor: "human" | "agent",
): CaptureRefusal | null {
  const f = item.fields;
  const body: Record<string, unknown> = {
    card: newCardId(Date.now()),
    title: item.title,
    column: KIND_COLUMN[item.kind],
    origin: item.kind as OriginKind,
    source: pointer,
    evidence: [entry],
    debtor: item.debtor,
    authority: actor,
    ...(f["due"] !== undefined ? { due: f["due"] } : {}),
    ...(f["waiting_for"] !== undefined ? { waiting_for: f["waiting_for"] } : {}),
    ...(f["waiting_on"] !== undefined ? { waiting_on: f["waiting_on"] } : {}),
    ...(item.kind === "request" ? { relay: item.quote } : {}),
  };
  const problem = validateBoardRecord(CARD_CREATE_KIND, body, actor);
  if (problem === null) return null;
  const field =
    problem.field === "evidence" || problem.field === "relay"
      ? "quote"
      : problem.field === "source"
        ? "session"
        : problem.field;
  return refusal(REFUSAL_MALFORMED, `${field}: ${problem.reason}`, field);
}

/** An intake refusal as the capture's refusal of the quote. */
const asRefusal = (r: { reason: string; message: string }): CaptureRefusal =>
  refusal(r.reason, `brain_board: ${r.message}`, "quote");

/**
 * The quote of the checkpoint's board step (lead ruling 8 on the review of
 * WP10: no waiver is a parameter of an exported function). The
 * checkpoint's own next step, whose quote is its title, on the
 * `checkpoint` channel, is relayed with the agent's role, the least size
 * and the board-identity rule waived, every other check kept (lead ruling
 * on WP9 deviation 10, ruling 6 on the review of WP9); any other item is
 * checked as {@link checkedQuote} checks it.
 */
export function checkCheckpointStep(
  item: Planned,
  source: SessionIntakeSource,
  channel: BoardWriteChannel,
  sessions?: SessionHost,
): BoardEvidenceEntry | CaptureRefusal {
  if (channel !== "checkpoint" || item.kind !== "next-step" || item.quote !== item.title) {
    return checkedQuote(item, source, channel, sessions);
  }
  const own = checkCheckpointStepQuote(item.quote, source, channel, sessions);
  return "quote" in own ? own : asRefusal(own);
}

/**
 * The quote of `item` checked by the intake's own rules (see the module
 * docblock): the evidence entry, or the refusal.
 */
export function checkedQuote(
  item: Planned,
  source: SessionIntakeSource,
  channel: BoardWriteChannel,
  sessions?: SessionHost,
): BoardEvidenceEntry | CaptureRefusal {
  const roles = QUOTE_ROLES[item.kind] ?? ["user"];
  if (source.turns === null) {
    const relayed = checkCaptureQuote(
      { quote: item.quote, turn: null, role: roles[0]! },
      source,
      channel,
      sessions,
    );
    return "quote" in relayed ? relayed : asRefusal(relayed);
  }
  let preferred: { reason: string; message: string } | null = null;
  let fallback: { reason: string; message: string } | null = null;
  for (const turn of source.turns.toReversed()) {
    if (locateQuote(item.quote, turn.text) === null) continue;
    const allowed = roles.includes(turn.role as EvidenceRole);
    const role = allowed ? (turn.role as EvidenceRole) : roles[0]!;
    const checked = checkCaptureQuote(
      { quote: item.quote, turn: turn.index, role },
      source,
      channel,
      sessions,
    );
    if ("quote" in checked) return checked;
    if (allowed) preferred ??= checked;
    fallback ??= checked;
  }
  const refused =
    preferred ??
    fallback ??
    checkCaptureQuote(
      { quote: item.quote, turn: null, role: roles[0]! },
      source,
      channel,
      sessions,
    );
  return "quote" in refused
    ? refusal(INTAKE_QUOTE_MISSING, `brain_board: "${item.quote}" occurs in no turn`, "quote")
    : asRefusal(refused);
}

/** An item read from the request, or its refusal. */
export function planItem(
  raw: Readonly<Record<string, unknown>>,
  index: number,
  context: { readonly channel: BoardWriteChannel; readonly agent: string },
): Planned | CaptureRefusal {
  const kind = str(raw["kind"]) ?? "";
  const human = context.channel === "cli";
  if (
    !(CAPTURE_KINDS as ReadonlyArray<string>).includes(kind) &&
    !(human && kind === CAPTURE_MANUAL)
  ) {
    return refusal(
      REFUSAL_MALFORMED,
      `brain_board: kind must be one of ${CAPTURE_KINDS.join(", ")}`,
      "kind",
    );
  }
  const title = str(raw["title"]);
  if (title === undefined || title.trim() === "") {
    return refusal(REFUSAL_MALFORMED, "brain_board: an item needs its title", "title");
  }
  const quote = str(raw["quote"]);
  if (quote === undefined || quote.trim() === "") {
    return refusal(
      INTAKE_QUOTE_MISSING,
      `brain_board: ${kind} needs the words that ground it as its quote`,
      "quote",
    );
  }
  for (const field of ["due", "waiting_for", "waiting_on", "discovered_from", "ref"]) {
    if (raw[field] !== undefined && typeof raw[field] !== "string") {
      return refusal(REFUSAL_MALFORMED, `brain_board: ${field} must be a string`, field);
    }
  }
  // The waiting fields belong to a waiting item (lead ruling 7 on the review of WP9).
  for (const field of ["waiting_for", "waiting_on"]) {
    if (raw[field] !== undefined && kind !== COLUMN_WAITING) {
      return refusal(REFUSAL_MALFORMED, `brain_board: ${field} applies to waiting`, field);
    }
  }
  if (raw["discovered_from"] !== undefined && kind !== "discovered") {
    return refusal(
      REFUSAL_MALFORMED,
      "brain_board: discovered_from applies to discovered",
      "discovered_from",
    );
  }
  const debtor = kind === "promise" ? `agent:${context.agent}` : "user";
  return { index, kind, title, quote, debtor, fields: raw };
}
