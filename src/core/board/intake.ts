/**
 * The Inbox intake (change task-board, WP8; design D7.1, D7.2, D26
 * `intakeCandidates`): the one path from a model to Inbox, and the path a
 * capture's candidates take.
 *
 * In this order, before anything is written:
 *
 *  1. **Local reach** (L3). Inside a caller's scope below local reach the
 *     intake is refused `local-only` before anything is read.
 *  2. **The private partition** (L2). Without it the intake is refused
 *     `needs-private` after the held check alone: no view setting, device
 *     state, session source or note is touched (review of WP8, finding 5).
 *  3. **A generated source** is refused `generated-source`: a note of the
 *     board family in the view folder, by its name (the Windows spellings
 *     of a name included) or by its real path (a link to such a page), a
 *     note whose real path cannot be read (fail closed), or a file in this
 *     device's board folder, where the HTML page is written (`provenance.ts`).
 *  4. **Every quote of every item is checked** against the source, in the
 *     turn and the role it claims, with the pledge intake's normalised
 *     match, as one contiguous span (an ellipsis is matched as written): a
 *     session's turns as the session adapters read them, or a vault note
 *     the caller's reach admits. A quote of fewer than two word segments,
 *     one not found there, in a turn the source does not have, of a role
 *     the turn does not have, or from a source that could not be read is
 *     `quote-missing`; a quote claimed for a tool turn, found in one,
 *     claiming a turn the adapter marks `inserted` (a user line the host or
 *     a model wrote) whatever role it claims, claimed as the user's for a
 *     sub-agent's turn (`sidechain` or an `agentId`: its user line is the
 *     prompt another agent wrote), or holding a board identity is
 *     `generated-source`. A quote copied from tool output and read through
 *     a shipped adapter is found in no turn (the adapters give no tool
 *     turn): `quote-missing`. The first such quote refuses the whole
 *     intake, naming it, and nothing is written. A session whose turns
 *     could not be read gives quotes relayed by an agent or a person
 *     (`checked: false`); a model's intake from it is refused, since a
 *     model only proposes what its source says.
 *
 * A quote whose stance (a dream candidate's, design D8) is `discussion`,
 * `negation` or `withdrawn` is checked like every quote and recorded
 * nowhere: it backs no card and never counts. Then, on this device's
 * board fold (`intake-join.ts`): a candidate with no quote of the user's
 * own turn (a checked one under a model's authority) whose normalised title
 * equals a closed card's is skipped as `echo-of-closed` and named in the
 * answer, and the others are placed as if it were absent (review of WP8,
 * finding 4); each other candidate is recorded on the card the join rule of
 * D7.1 names (its retry key already held, or every quote already on a card
 * of its title, project and debtor: no write; a card holding an
 * overlapping quote of the same turn, or the one Inbox card of its title,
 * project and debtor from other known roots: a `card-evidence` record of
 * the quotes the card does not hold yet) or is a new card.
 *
 * Then each new card is one `card-create` in Inbox, the whole intake one call
 * of `writeBoardRecords`, which derives the authority from the channel
 * (`queue` model, `mcp` and `checkpoint` agent, `cli` human), puts every
 * record in this device's `board` shards of the private partition (L1)
 * and refuses with its own reason (`malformed` for a text past its bound,
 * ...): a text is never shortened here. Each evidence entry keeps the
 * session, the turn, the role, the span in the normalised turn, the
 * session's lineage root (`unknown` when not known), `checked` and
 * `generated`. Last, the corroboration rule (D7.3) is computed again for
 * every card the intake landed on: an Inbox card holding checked user
 * quotes of two known, different lineage roots is moved to To do by the
 * rule (channel `rule`), naming the two evidence records; so a run stopped
 * between its evidence and the move completes the move when run again, and
 * a refusal of that move is answered with what was written. The record
 * shape holds no stance, so a recorded `request` and a recorded `promise`
 * of the user's own turn count alike (lead ruling on the report of WP8).
 * The answer names each item's card (`written`), how it landed (`placed`:
 * `created`, `joined` or `recorded`) and the candidates skipped.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { requireBoardHost, type BoardHost, type SessionHost } from "../paths/index.ts";
import { privateWithheld } from "../store/caller-reach.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { readLocal, seenFor, type LocalRead } from "./action-writes.ts";
import {
  BOARD_NEEDS_PRIVATE,
  CARD_MOVE_KIND,
  COLUMN_INBOX,
  COLUMN_TODO,
  GROUP_LIFECYCLE,
  LINEAGE_UNKNOWN,
  REFUSAL_LOCAL_ONLY,
  REFUSAL_NEEDS_PRIVATE,
  RULE_CORROBORATED,
  type EvidenceRole,
  type OriginKind,
  type ProjectVia,
} from "./constants.ts";
import {
  corroboratingRecords,
  echoedClosedCard,
  placeCandidates,
  placementWrites,
  settlePlacements,
  type JoinCandidate,
} from "./intake-join.ts";
import {
  detectedSessionAdapter,
  generatedSourceReason,
  isDelegatedTurn,
  locateQuote,
  marksDelegation,
  QUOTE_LEAST_WORDS,
  quoteHoldsBoardIdentity,
  quoteWordCount,
  vaultRelativePath,
  type SourceTurn,
} from "./provenance.ts";
import {
  boardConfigPath,
  boardHeld,
  boardStoreOf,
  boardTopicFoldOf,
  boardTargetOf,
  configPathOption,
  requireBoardStoreTarget,
  type BoardStoreTarget,
} from "./read.ts";
import type { BoardEvidenceEntry } from "./records.ts";
import {
  writeBoardRecords,
  type BoardWrite,
  type BoardWriteChannel,
  type BoardWriteRefused,
  type BoardWriterName,
} from "./write.ts";

/** A quote not found in the turn and role it claims, or in a source that could not be read. */
export const INTAKE_QUOTE_MISSING = "quote-missing";
/** A source or a quote Open Second Brain generated (design D7.2). */
export const INTAKE_GENERATED_SOURCE = "generated-source";
/** An assistant turn repeating a closed card's title (design D7.2). */
export const INTAKE_ECHO_OF_CLOSED = "echo-of-closed";

/** Where the items' quotes come from. */
export type IntakeSource =
  | {
      readonly kind: "session";
      readonly session: string;
      /** The transcript file on this machine, when there is one. */
      readonly path?: string;
      /** The transcript's turns, read through the session adapters; `null` when it could not be read. */
      readonly turns: ReadonlyArray<SourceTurn> | null;
      /**
       * The id of the session adapter that read `turns`, as `readSessionTurns`
       * answered it; it counts for nothing. The adapter of the corroboration
       * is the one detected from the file at `path` (review of WP11, ruling
       * 3): with no path, a file no shipped adapter reads, or an adapter
       * whose format does not mark a sub-agent's turns (`marksDelegation`),
       * the lineage root is unknown, whatever `lineageRoot` says.
       */
      readonly adapter?: string | null;
      /** The session's lineage root; `null` when it could not be resolved. */
      readonly lineageRoot: string | null;
    }
  | {
      readonly kind: "note";
      /** The note's path relative to the vault. */
      readonly note: string;
    };

/** What the answering agent says a quote does (design D8 `board-candidates`). */
export const QUOTE_STANCES = Object.freeze([
  "request",
  "promise",
  "discussion",
  "negation",
  "withdrawn",
] as const);
export type QuoteStance = (typeof QUOTE_STANCES)[number];

/** The stances that make a candidate (design D8): only they are recorded as evidence. */
const CANDIDATE_STANCES: ReadonlySet<string> = new Set(["request", "promise"]);

/** One quote of an item, with the turn and the role it claims. */
export interface IntakeQuote {
  readonly quote: string;
  /** The turn's index in the session; `null` for a note. */
  readonly turn: number | null;
  readonly role: EvidenceRole;
  /**
   * The answering agent's stance (a dream candidate). A quote that discusses,
   * denies or withdraws the work is verified like every quote and recorded
   * nowhere, so it backs no card and never counts; absent for a capture.
   */
  readonly stance?: QuoteStance;
}

/** One candidate. */
export interface IntakeItem {
  readonly title: string;
  /** `user` or `agent:<name>`. */
  readonly debtor: string;
  readonly quotes: ReadonlyArray<IntakeQuote>;
  /** The card's origin; `candidate` when absent. */
  readonly origin?: OriginKind;
  /** The card's project key, decided by the caller, and how it was found. */
  readonly project?: string;
  readonly projectVia?: ProjectVia;
  readonly due?: string;
  /** The capture's retry key; the create carries it at its `create` step. */
  readonly retry?: string;
  /** What a model said of its own certainty: never read (a model only proposes). */
  readonly confidence?: number;
}

export type IntakeContext = BoardStoreTarget & {
  readonly channel: BoardWriteChannel;
  readonly agent?: string;
  /** Whether the caller's reach admits a vault path (a note source). */
  readonly readable: (rel: string) => boolean;
  readonly boardHost: BoardHost;
};

export interface IntakeRefusal {
  /** The item refused; `null` when the source or the whole batch was refused. */
  readonly item: IntakeItem | null;
  /** `quote-missing`, `generated-source`, `echo-of-closed` or the writer's own reason. */
  readonly reason: string;
  readonly message: string;
  /** The quote that refused the intake, when one did. */
  readonly quote: string | null;
}

/** How an item landed (review of WP8, finding 8). */
export type IntakePlacement = "created" | "joined" | "recorded";

/** One item placed on the board: the card it landed on, and how. */
export interface IntakePlaced {
  readonly item: IntakeItem;
  /** The card's short identity. */
  readonly identity: string;
  /** `created` a new card, `joined` evidence written to a card, `recorded` on a card already. */
  readonly how: IntakePlacement;
  /** The card's state in the fold after the write (a column or a history state); `null` when the fold lacks it. */
  readonly state: string | null;
  /** Placed on a card whose title is not its own (lead ruling 2 on the review of WP10); absent otherwise. */
  readonly titleDiffers?: true;
}

/** One candidate not written while the others were (review of WP8, finding 4). */
export interface IntakeSkipped {
  readonly item: IntakeItem;
  /** `echo-of-closed`. */
  readonly reason: string;
  readonly message: string;
}

export interface IntakeAnswer {
  /**
   * The short identity of the card each item landed on (a new card, or the
   * card it joined or an earlier run recorded it on), in the order of the
   * items; an item whose every quote has a stance that makes no candidate
   * lands nowhere and is not listed, nor is a skipped one.
   */
  readonly written: ReadonlyArray<string>;
  /** Each item of `written`, with how it landed. */
  readonly placed: ReadonlyArray<IntakePlaced>;
  /** The candidates refused one by one (an echo of a closed card), not written. */
  readonly skipped: ReadonlyArray<IntakeSkipped>;
  /**
   * The refusal of the whole intake (reach, the partition, a generated
   * source, an unverified quote, the writer), nothing written; or the
   * writer's refusal of the promotion, after `written` was written.
   */
  readonly refused: IntakeRefusal | null;
}

const LOCAL_ONLY_MESSAGE = "brain_board: the board is written at local reach only";

/** The answer of an intake that writes nothing and refuses nothing. */
const nothing = (): IntakeAnswer => ({ written: [], placed: [], skipped: [], refused: null });

function refusedWith(
  reason: string,
  message: string,
  item: IntakeItem | null = null,
  quote: string | null = null,
): IntakeAnswer {
  return { written: [], placed: [], skipped: [], refused: { item, reason, message, quote } };
}

/** The text a note source holds, or why it cannot be read. */
function readNote(
  vault: string | null,
  note: string,
  readable: (rel: string) => boolean,
): { text: string } | { missing: string } {
  const rel = vaultRelativePath(note);
  if (rel === null || vault === null) return { missing: `${note} is not a note of the vault` };
  if (!readable(rel)) return { missing: `${note} is not readable at this reach` };
  try {
    return { text: readFileSync(join(vault, ...rel.split("/")), "utf8") };
  } catch {
    return { missing: `${note} cannot be read` };
  }
}

/** What a source gives the check: its turns, a note's text, or nothing it could read. */
type SourceText =
  | { readonly kind: "turns"; readonly turns: ReadonlyMap<number, SourceTurn> }
  | { readonly kind: "note"; readonly text: string }
  /** Nothing read: a session's quotes may still be relayed by an agent or a person, a note's never. */
  | { readonly kind: "unread"; readonly why: string; readonly relayable: boolean };

/** One quote checked: its evidence entry, or the refusal. */
function checkQuote(
  q: IntakeQuote,
  source: IntakeSource,
  text: SourceText,
  channel: BoardWriteChannel,
  selfGrounded = false,
): BoardEvidenceEntry | { reason: string; message: string } {
  const named = `"${q.quote}"`;
  if (typeof q.quote !== "string" || q.quote.trim() === "") {
    return { reason: INTAKE_QUOTE_MISSING, message: "an empty quote backs nothing" };
  }
  if (!selfGrounded && quoteWordCount(q.quote) < QUOTE_LEAST_WORDS) {
    return {
      reason: INTAKE_QUOTE_MISSING,
      message: `${named} holds fewer than two words: a quote that short backs nothing`,
    };
  }
  if (q.role === "tool") {
    return {
      reason: INTAKE_GENERATED_SOURCE,
      message: `${named} is claimed for a tool turn: tool output is never a source`,
    };
  }
  if (!selfGrounded && quoteHoldsBoardIdentity(q.quote)) {
    return {
      reason: INTAKE_GENERATED_SOURCE,
      message: `${named} holds a board identity: a board copied into a turn is never a source`,
    };
  }
  // A capture with no session id records none (an empty id is no session).
  const session = source.kind === "session" && source.session !== "" ? source.session : null;
  // A root is trimmed, and an empty one is unknown (lead ruling 1 on the review of the WP8 fixes).
  // The corroboration counts only a session whose format marks a sub-agent's turns: for one
  // read by any other adapter, or with no adapter named, the root is written unknown, so the
  // fold, which re-judges a promotion from the evidence entries alone, never counts it (lead
  // ruling on the report of WP10, part A point 2).
  const root =
    source.kind === "session" && marksDelegation(source.adapter)
      ? (source.lineageRoot?.trim() ?? "")
      : "";
  const lineage = root === "" ? LINEAGE_UNKNOWN : root;
  if (text.kind === "unread") {
    if (!text.relayable || channel === "queue") {
      return { reason: INTAKE_QUOTE_MISSING, message: `${named} cannot be checked: ${text.why}` };
    }
    // An agent or a person relays the words of a source this process cannot read.
    return {
      quote: q.quote,
      session,
      turn: q.turn,
      role: q.role,
      span: null,
      lineage_root: lineage,
      checked: false,
      generated: false,
    };
  }
  if (text.kind === "note") {
    if (q.turn !== null || q.role !== "user") {
      return {
        reason: INTAKE_QUOTE_MISSING,
        message: `${named} claims a turn or a role a note does not have`,
      };
    }
    const span = locateQuote(q.quote, text.text);
    if (span === null) {
      return { reason: INTAKE_QUOTE_MISSING, message: `${named} does not occur in the note` };
    }
    return {
      quote: q.quote,
      session: null,
      turn: null,
      role: "user",
      span,
      lineage_root: LINEAGE_UNKNOWN,
      checked: true,
      generated: false,
    };
  }
  const turn = q.turn === null ? undefined : text.turns.get(q.turn);
  if (turn === undefined) {
    return {
      reason: INTAKE_QUOTE_MISSING,
      message:
        q.turn === null
          ? `${named} occurs in no turn of the session it may be claimed for`
          : `${named} claims turn ${String(q.turn)}, which the session does not have`,
    };
  }
  if (turn.role === "tool") {
    return {
      reason: INTAKE_GENERATED_SOURCE,
      message: `${named} lies in tool output (turn ${turn.index}): tool output is never a source`,
    };
  }
  if (turn.inserted === true) {
    return {
      reason: INTAKE_GENERATED_SOURCE,
      message: `${named} claims turn ${turn.index}, which the host or a model wrote into the user's role`,
    };
  }
  if (q.role === "user" && isDelegatedTurn(turn)) {
    return {
      reason: INTAKE_GENERATED_SOURCE,
      message:
        `${named} claims turn ${turn.index} as the user's own, and it is a sub-agent's turn: ` +
        "its user line is the prompt another agent wrote",
    };
  }
  if (turn.role !== q.role) {
    return {
      reason: INTAKE_QUOTE_MISSING,
      message: `${named} claims a ${q.role} turn; turn ${turn.index} is a ${turn.role} turn`,
    };
  }
  const span = locateQuote(q.quote, turn.text);
  if (span === null) {
    return {
      reason: INTAKE_QUOTE_MISSING,
      message: `${named} does not occur in turn ${turn.index}`,
    };
  }
  return {
    quote: q.quote,
    session,
    turn: turn.index,
    role: q.role,
    span,
    lineage_root: lineage,
    checked: true,
    generated: false,
  };
}

const isEntry = (
  value: BoardEvidenceEntry | { reason: string; message: string },
): value is BoardEvidenceEntry => "quote" in value;

/** A session source of the intake or of a capture. */
export type SessionIntakeSource = Extract<IntakeSource, { readonly kind: "session" }>;

/** `source` with the adapter detected from its file in place of the caller's word (ruling 3). */
const fileAdapter = (source: SessionIntakeSource, sessions: SessionHost): SessionIntakeSource => ({
  ...source,
  adapter: detectedSessionAdapter(source.path, sessions),
});

/** What a session source gives the check: its turns, or nothing it could read (relayable). */
function sessionText(source: SessionIntakeSource): SourceText {
  return source.turns === null
    ? {
        kind: "unread",
        why: `the transcript of session ${source.session || "(none)"} is not readable`,
        relayable: true,
      }
    : { kind: "turns", turns: new Map(source.turns.map((turn) => [turn.index, turn])) };
}

/**
 * One quote of a capture (WP9) checked by the intake's own rules, the
 * check every quote of the intake passes: the least size, the board
 * identity, a tool turn, an inserted turn, a sub-agent's turn claimed as
 * the user's, the role, and one contiguous span of the turn it claims.
 * With the session's turns not read (`turns: null`) the quote is relayed
 * by the agent or the person (`checked: false`); on the `queue` channel it
 * is refused. It takes no waiver (lead ruling 8 on the review of WP10):
 * the checkpoint's own step has its own path, {@link checkCheckpointStepQuote}.
 * The evidence entry, or the refusal.
 */
export function checkCaptureQuote(
  q: IntakeQuote,
  source: SessionIntakeSource,
  channel: BoardWriteChannel,
  sessions: SessionHost,
): BoardEvidenceEntry | { readonly reason: string; readonly message: string } {
  return checkQuote(q, fileAdapter(source, sessions), sessionText(source), channel);
}

/**
 * {@link checkCaptureQuote} for turns the caller read itself and names no
 * file of: no adapter is detected, so the lineage root stays unknown, and
 * no session host is asked. The relayed quotes of a pass and the owner's
 * words on the pulse board are checked so.
 */
export function checkTurnsQuote(
  q: IntakeQuote,
  source: Omit<SessionIntakeSource, "path">,
  channel: BoardWriteChannel,
): BoardEvidenceEntry | { readonly reason: string; readonly message: string } {
  const read: SessionIntakeSource = { ...source, path: undefined, adapter: null };
  return checkQuote(q, read, sessionText(read), channel);
}

/**
 * The checkpoint's own next step, its title as its quote, on the
 * `checkpoint` channel only: a step quotes nobody's turn, it grounds
 * itself, so neither the least size nor the board-identity rule applies
 * (lead ruling on WP9 deviation 10, ruling 6 on the review of WP9: "Finish
 * c-0123abcd" is a next step); every other check stands. On any other
 * channel the waiver is not given: the check is {@link checkCaptureQuote}'s.
 */
export function checkCheckpointStepQuote(
  quote: string,
  source: SessionIntakeSource,
  channel: BoardWriteChannel,
  sessions: SessionHost,
): BoardEvidenceEntry | { readonly reason: string; readonly message: string } {
  const q: IntakeQuote = { quote, turn: null, role: "assistant" };
  const unread = { ...fileAdapter(source, sessions), turns: null };
  return checkQuote(q, unread, sessionText(unread), channel, channel === "checkpoint");
}

/**
 * Check every quote of `items` against `source` and write them to Inbox as
 * one batch (see the module docblock). `vault` may be `null` for a session
 * source; it names the vault a note is read from and the records are
 * stamped with.
 */
export function intakeCandidates(
  vault: string | null,
  given: IntakeSource,
  items: ReadonlyArray<IntakeItem>,
  context: IntakeContext,
): IntakeAnswer {
  const boardHost = requireBoardHost(context.boardHost, "intakeCandidates", [
    "agentName",
    "sessions.detectAdapterFromHead",
    "view.configuredViewTargetDir",
  ]);
  requireBoardStoreTarget(context, "intakeCandidates", ["look", "openWriter"]);
  if (privateWithheld()) return refusedWith(REFUSAL_LOCAL_ONLY, LOCAL_ONLY_MESSAGE);
  // The held check before anything else is read (L2; review of WP8, finding
  // 5): no view setting, device state, session source or note is touched
  // on a machine without the private partition. A store that exists and
  // cannot be inspected throws its own error.
  const store = boardStoreOf(context);
  const foldTopics = boardTopicFoldOf(context);
  if (store === null || !boardHeld(store)) {
    return refusedWith(REFUSAL_NEEDS_PRIVATE, BOARD_NEEDS_PRIVATE);
  }
  if (items.length === 0) return nothing();
  const source = given.kind === "session" ? fileAdapter(given, boardHost.sessions) : given;
  // A note the caller's reach withholds is asked about before its real path
  // is resolved, so it answers the same whether it exists or not (lead
  // ruling 8 on the review of the WP8 fixes); its quotes cannot be checked.
  const noteRel = source.kind === "note" ? vaultRelativePath(source.note) : null;
  const withheld = noteRel !== null && !context.readable(noteRel);
  const generated = withheld
    ? null
    : generatedSourceReason(
        source.kind === "note"
          ? { note: vaultRelativePath(source.note) ?? source.note }
          : source.path === undefined
            ? {}
            : { path: source.path },
        {
          vault,
          ...configPathOption(boardConfigPath(context)),
          deviceStateDir: store.deviceStateDir,
        },
        boardHost.view,
      );
  if (generated !== null) return refusedWith(INTAKE_GENERATED_SOURCE, generated);

  let text: SourceText;
  if (source.kind === "note") {
    const note = readNote(vault, source.note, context.readable);
    text =
      "text" in note
        ? { kind: "note", text: note.text }
        : { kind: "unread", why: note.missing, relayable: false };
  } else {
    text = sessionText(source);
  }
  const pointer =
    source.kind === "note"
      ? `note:${vaultRelativePath(source.note) ?? source.note}`
      : `session:${source.session}`;
  // Every quote of every item is checked before anything else (design D7.1).
  const verified: Array<{ item: IntakeItem; candidate: JoinCandidate }> = [];
  for (const item of items) {
    if (!Array.isArray(item.quotes) || item.quotes.length === 0) {
      return refusedWith(INTAKE_QUOTE_MISSING, "an item needs at least one quote", item);
    }
    const evidence: BoardEvidenceEntry[] = [];
    for (const q of item.quotes) {
      const checked = checkQuote(q, source, text, context.channel);
      if (!isEntry(checked)) return refusedWith(checked.reason, checked.message, item, q.quote);
      // A stance that makes no candidate backs nothing (design D8, D7.3).
      if (q.stance === undefined || CANDIDATE_STANCES.has(q.stance)) evidence.push(checked);
    }
    if (evidence.length === 0) continue;
    verified.push({
      item,
      candidate: {
        title: item.title,
        debtor: item.debtor,
        project: item.project ?? null,
        retry: item.retry,
        evidence,
      },
    });
  }
  if (verified.length === 0) return nothing();

  const before = readLocal(store, foldTopics);
  // An echo is refused per candidate (review of WP8, finding 4): named in
  // `skipped`, and the others are placed as if it were absent. Under a
  // model's authority only a checked quote of the user's turn exempts one.
  const echo = { checkedUserOnly: context.channel === "queue" };
  const skipped: IntakeSkipped[] = [];
  const kept: typeof verified = [];
  for (const entry of verified) {
    const closed = echoedClosedCard(before.fold, entry.candidate, echo);
    if (closed === null) kept.push(entry);
    else {
      skipped.push({
        item: entry.item,
        reason: INTAKE_ECHO_OF_CLOSED,
        message: `"${entry.item.title}" repeats the closed card ${closed.identity} with no quote of the user's own turn`,
      });
    }
  }
  const placements = placeCandidates(
    before.fold,
    {
      session: source.kind === "session" ? source.session : null,
      turns: text.kind === "turns" ? text.turns : null,
    },
    kept.map((entry) => entry.candidate),
  );
  const { writes, writeItems, landed, pending } = placementWrites(
    kept.map(({ item, candidate }) => ({ item, evidence: candidate.evidence })),
    placements,
    pointer,
  );

  const options = {
    ...boardTargetOf(context),
    boardHost,
    ...(context.agent !== undefined ? { agent: context.agent } : {}),
  };
  let records: ReadonlyArray<string> = [];
  if (writes.length > 0) {
    const answer = writeBoardRecords(vault, writes, { channel: context.channel, ...options });
    if ("refused" in answer) {
      const item = answer.index === null ? null : (writeItems[answer.index] ?? null);
      return { ...refusedWith(answer.refused, answer.message, item), skipped };
    }
    records = answer.written.map((w) => w.record.id);
  }
  // The promotion's refusal still names what the first call wrote (review of WP8, finding 6).
  const promoted = promote(vault, store, landed, options);
  // What was done is read from the fold after the writes, never from the
  // records this call meant to write; each placed entry names the card's
  // state (lead rulings 2 and 4 on the review of the WP8 fixes).
  const settled = settlePlacements(readLocal(store, foldTopics).fold, pending, records);
  for (const { item, reason } of settled.notApplied) {
    skipped.push({
      item,
      reason,
      message: `"${item.title}" was written and is not applied: ${reason}`,
    });
  }
  const refused =
    promoted === null
      ? null
      : { item: null, reason: promoted.refused, message: promoted.message, quote: null };
  return {
    written: settled.placed.map((p) => p.identity),
    placed: settled.placed,
    skipped,
    refused,
  };
}

/**
 * The corroboration rule (design D7.3), computed again on every run: each
 * Inbox card this intake landed on that two evidence records of different
 * known roots corroborate is moved to To do by the rule, naming them. A
 * run stopped between the evidence and the move completes the move when
 * it runs again; a card already moved is left alone. The writer's refusal,
 * or `null`.
 */
function promote(
  vault: string | null,
  store: StoreHandle,
  cards: ReadonlyArray<string>,
  options: BoardWriterName & BoardStoreTarget,
): BoardWriteRefused | null {
  const local: LocalRead = readLocal(store, boardTopicFoldOf(options));
  const moves: BoardWrite[] = [];
  for (const id of new Set(cards)) {
    const card = local.fold.cards.get(id);
    if (card === undefined || card.state !== COLUMN_INBOX) continue;
    const references = corroboratingRecords(card);
    if (references === null) continue;
    moves.push({
      kind: CARD_MOVE_KIND,
      body: {
        card: id,
        to: COLUMN_TODO,
        rule: RULE_CORROBORATED,
        references: [...references],
        seen: seenFor(local, card, [GROUP_LIFECYCLE]),
      },
    });
  }
  if (moves.length === 0) return null;
  const answer = writeBoardRecords(vault, moves, { channel: "rule", ...options });
  return "refused" in answer ? answer : null;
}
