/**
 * The fold of the pulse board (design D2, D13; `FORMAT.md` "Pulse
 * board").
 *
 * {@link foldPulse} is pure: it takes the records of `shared/pulse`
 * and the time of the fold, and writes nothing. It orders the records
 * once (`prepareRecords`), then:
 *
 *  - item fields: one register per field, seeded by the item record,
 *    changed by edits and offered `waiting` and `meanwhile` by an accepted
 *    reopen, resolved by authority, then clock (`RegisterSet`), then
 *    shown in a shape the item rule accepts whatever the merge gave
 *    (`shownWaiting`);
 *  - rounds: every close, answer and reopen belongs to the round current
 *    at its place in fold order. An agent close written for an earlier
 *    round is rejected, and so is one written before its device saw the
 *    owner answer the round holds at its place (its `sees` does not name
 *    that answer), whatever the round's status; a human record never is.
 *    A close that orders after the round's latest owner answer supersedes
 *    a winner from before that answer, whatever the authorities. A losing
 *    close in a closed round changes nothing but the list of closes. A
 *    reopen is accepted once per close, when the round is closed at its
 *    place and it names the round's winning close;
 *  - state: a round with a close and no owner answer after its last close
 *    is closed in the state of its winning close (authority, then clock);
 *    else answered when it holds an owner answer; else open;
 *  - retention and archive (design D13), stale marks, checkpoints and the
 *    2.2.0 numbers (`numbers.ts`);
 *  - the kinds beside 2.2.0 (design D12.1): a `pulse-transition` and a
 *    `pulse-archive-2` are applied as the 2.2.0 kind of the same change,
 *    on an item of either release; a device whose newest record is of a
 *    2.2.0 kind, later than the first record of a kind beside it and at
 *    most seven days old, is the notice of a 2.2.0 writer;
 *  - projects and their letters, renames included (`projects.ts`), and
 *    the groups 2.2.0 named by a key (design D4.3): a key leads to the
 *    target of its adoption, else to the project of that key, else to an
 *    old group of its own, shown after the projects and before "Outside
 *    projects";
 *  - work lines per project and session (design D11): a block per session
 *    stamp, never per machine, while the session's newest record is less
 *    than four hours old and no end record follows it; the lines 2.2.0
 *    wrote as one block until a session of the project writes lines;
 *  - tokens (design D2): the number claims of items named by a token,
 *    raises and renumbers, walked in record order per project; the first
 *    claim of a number holds it, a later raise of it is displaced (its
 *    number is changing) until a renumber gives it a free number, and a
 *    renumbered item is marked "was" its old token for seven days after
 *    the renumber's clock. No number is shown with a device id.
 *
 * Rejected records are listed and never applied. {@link readPulseRecords}
 * reads the one stream the board folds; nothing else of the store.
 */

import { compareRecords, type StoreRecord } from "../store-engine/index.ts";
import {
  authorityRank,
  RegisterSet,
  type RegisterState,
  type RejectedRecord,
} from "../store/fold.ts";
import { prepareRecords } from "../store-engine/index.ts";
import { parseHlc } from "../store-engine/index.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import type { StoreHandle } from "../store/store-open.ts";
import {
  PULSE_ADOPT_KIND,
  PULSE_ANSWER_KIND,
  PULSE_ARCHIVE_2_KIND,
  PULSE_ARCHIVE_KIND,
  PULSE_CHECKPOINT_DECLARED_KIND,
  PULSE_CHECKPOINT_KIND,
  PULSE_DEFAULT_KEEP_MS,
  PULSE_DIFF_MAX,
  PULSE_EDIT_KIND,
  PULSE_ITEM_KIND,
  PULSE_LINES_SESSION_KIND,
  PULSE_LINES_KIND,
  PULSE_MOVE_KIND,
  PULSE_NUMBER_KIND,
  PULSE_OUTSIDE_GROUP,
  PULSE_OUTSIDE_ID,
  PULSE_OUTSIDE_LETTERS,
  PULSE_PROJECT_KIND,
  PULSE_RAISE_KIND,
  PULSE_RENAME_KIND,
  PULSE_RENUMBER_KIND,
  PULSE_REOPEN_KIND,
  PULSE_SESSION_END_KIND,
  PULSE_SLOT_KIND,
  PULSE_STALE_MS,
  PULSE_STATE_KIND,
  PULSE_STREAM,
  PULSE_TRANSITION_KIND,
  type PulseArchiveReason,
  type PulseAuthority,
  type PulseCloseState,
  type PulseItemKind,
  type PulseRecordKind,
  type PulseState,
  type PulseTransitionOp,
  type PulseWaiting,
} from "./constants.ts";
import type { PulseDiffOp } from "./types.ts";
import { statedLanguage } from "./language-rule.ts";
import {
  applyMoveRecord,
  expandFormerTokens,
  movedExtraDiffs,
  walkMoveClaim,
  type AppliedMove,
  type FormerHeldToken,
} from "./move-fold.ts";
import {
  foldNumbers,
  formatPulseNumber,
  type Numbering,
  type NumberFold,
  type ShownNumber,
  type SlotClaim,
} from "./numbers.ts";
import {
  PulseProjects,
  type FoldedProject,
  type ProjectRecordBody,
  type RenameRecordBody,
} from "./projects.ts";
import * as replaceFold from "./replace-fold.ts";
import type { FoldedReplacedLoss, FoldedReplacedNotice, ReplacedAcc } from "./replace-fold.ts";
import {
  PULSE_EDIT_FIELDS,
  pulseBodyRejection,
  pulseV2BodyRejection,
  isPulseRecordKind,
  isPulseV2RecordKind,
  itemRuleProblem,
} from "./records.ts";

/** The fields of an item that edits change. */
export interface ItemFields {
  readonly kind: PulseItemKind;
  readonly summary: string;
  readonly details: string | null;
  readonly waiting: PulseWaiting | null;
  readonly meanwhile: string | null;
  readonly deadline: string | null;
}

/** One answer of an item: an owner answer, or the text of a round's winning close. */
export interface PulseAnswer {
  /** The id of the record it comes from: the answer, or the close whose text it holds. */
  readonly id: string;
  readonly round: number;
  readonly text: string;
  readonly authority: PulseAuthority;
  /** Epoch milliseconds of the record's clock. */
  readonly at: number;
  readonly device: string;
}

/** The winning close of a round. */
export interface PulseClose {
  readonly ref: string;
  readonly state: PulseCloseState;
  readonly authority: PulseAuthority;
  readonly answer: string | null;
  readonly keepUntil: string | null;
  readonly checkpoint: string | null;
  /** The id of the item that replaced this one when the close is a replacement (design D9.1); else `null`. */
  readonly replacedBy: string | null;
  readonly at: number;
  readonly device: string;
}

/**
 * How an item is numbered: by a 2.2.0 number (`12`, `2.4`), or by a
 * token of its project's letters and a counter per project (`o2b4`).
 */
export type ItemForm = "number" | "token";

/** One item as the fold leaves it. */
export interface FoldedItem {
  readonly id: string;
  /** The item's group: its project's key, a 2.2.0 group key, or the group of outside projects. */
  readonly project: string;
  /**
   * The canonical id of its project, `outside` for outside projects, or
   * `null` for an item raised under 2.2.0, which names a group key only.
   */
  readonly projectId: string | null;
  /**
   * The 2.2.0 group key an item raised under 2.2.0 names, wherever it is
   * shown now; `null` for an item of a token (change pulse-project-names,
   * design D9: the live items a first write from that key's folder would
   * move).
   */
  readonly legacyKey: string | null;
  readonly form: ItemForm;
  readonly agent: string;
  readonly device: string;
  readonly session: string | null;
  readonly key: string | null;
  /**
   * The number every surface prints: a token (`o2b4`), or a 2.2.0 number
   * (`n`, `s.n`); while displaced, the number it claimed, which the mark
   * "number is changing" goes with. No device id is ever part of it.
   */
  readonly number: string;
  /** The slot and `n` of its current numbering, for ordering; slot 0 for a token. */
  readonly slot: number;
  readonly n: number;
  /**
   * The spellings it was shown by before and still answers to: the
   * numbers of its earlier 2.2.0 numberings, and its number under each
   * former letters of its project. None holds a device id.
   */
  readonly formerNumbers: ReadonlyArray<string>;
  /** Whether its number is changing: another item holds the number it claimed (design D2). */
  readonly displaced: boolean;
  /**
   * The token it claimed before its renumber, for seven days after the
   * renumber's clock (the mark "was `o2b4`", design D2); `null` otherwise.
   */
  readonly was: string | null;
  /** When the mark "was" ends, epoch milliseconds; `null` without the mark. */
  readonly wasUntil: number | null;
  readonly fields: ItemFields;
  /**
   * The registers as they merged: `fields` before the shown repair
   * (`shownWaiting`). A write compares the values it is given with these,
   * so an edit of a repaired shape writes what it was asked for.
   */
  readonly stored: ItemFields;
  readonly round: number;
  readonly state: PulseState;
  /** The winning close of the current round while the item is closed. */
  readonly close: PulseClose | null;
  /** The id of the item that replaced this one while a replacement is its winning close (design D9.1). */
  readonly replacedBy: string | null;
  /** The notices this item replaced, frozen at replacement time (design D9.1, D9.2). */
  readonly replaces: ReadonlyArray<FoldedReplacedNotice>;
  /** Claims in this item's `replaces` that did not hold when folded (design D9.1). */
  readonly replacesLost: ReadonlyArray<FoldedReplacedLoss>;
  /** The reason of the reopen that started the current round. */
  readonly reopenReason: string | null;
  /** Every answer of every round, in fold order. */
  readonly answers: ReadonlyArray<PulseAnswer>;
  readonly archived: boolean;
  /** When it left the board: the retention end, or the clock of the record that took it off. */
  readonly archivedAt: number | null;
  /** The device of the record that took it off; `null` for a passed retention. */
  readonly archivedDevice: string | null;
  /**
   * Whether a `pulse-archive` archives the current round: one naming
   * it, recorded after its last close, while it is closed.
   */
  readonly archiveRecorded: boolean;
  /**
   * The archive record that archives the current round (the first one
   * {@link archiveRecorded} counts): its id, clock and device; `null`
   * when none does. The change command reports an archive with it
   * (design D15).
   */
  readonly archiveRecord: {
    readonly id: string;
    readonly at: number;
    readonly device: string;
    /** The authority the record's own body names, as in {@link FoldedDiffEntry}. */
    readonly authority: PulseAuthority;
  } | null;
  /**
   * Whether what took it off the board first is a reached checkpoint
   * (change pulse-causal-scope): the declaration itself, or the archive
   * record written for it. A record of a project, never of the item, so
   * the change command makes no change of the item for it.
   */
  readonly archivedByCheckpoint: boolean;
  /** Whether its agent owes news on it; never `true` for a notice (change pulse-notices). */
  readonly stale: boolean;
  /** When an open or answered item turns (or turned) stale; `null` for a notice. */
  readonly staleAt: number | null;
  readonly raisedAt: number;
  /**
   * Clock and device of the newest record that changed the item; a losing
   * close in a closed round changes only the list of closes.
   */
  readonly updatedAt: number;
  readonly updatedDevice: string;
  /** Effective-change clock that orders open notices (finding 6). */
  readonly noticeChangedAt: number;
  /**
   * The item's ten newest changes in record order, newest last (design
   * D15). `text` is the record's sentence; `null` for a record that
   * carries none (a 2.2.0 record, a renumber, a rename, an adoption),
   * which the snapshot fills with the fixed sentence of the op. A
   * `stale` mark has no record and adds no entry.
   */
  readonly diff: ReadonlyArray<FoldedDiffEntry>;
  /**
   * The newest of all the item's changes that is no placement, no
   * project's record and no archive (no move, renumber, rename, adoption
   * or archive: {@link PULSE_NOT_FIRST_SIGHT_OPS}), whether or not it is
   * among the ten of `diff`; `null` when it has none (change
   * pulse-causal-scope). A first sight of the item tells it, however many
   * moves came after it.
   */
  readonly firstSight: FoldedDiffEntry | null;
}

/** One recent change of an item as the fold holds it (design D15). */
export interface FoldedDiffEntry {
  /** The id of the record that made the change. */
  readonly id: string;
  /** The record's clock, epoch milliseconds. */
  readonly at: number;
  readonly op: PulseDiffOp;
  /** The record's sentence; `null` when the record carries none. */
  readonly text: string | null;
  /**
   * The record's sentence as it is pronounced (change pulse-spoken-ear);
   * `null` when the record carries none. A record without the field
   * (a release before) folds to `null`.
   */
  readonly spoken_text: string | null;
  /**
   * The language tag the writing agent stated with the write that made
   * the change (change pulse-writing-language): the record's
   * `owner_language` when an agent's record carries a tag; `null` for a
   * record of the owner or the product, and for one that carries none.
   */
  readonly language: string | null;
  /** The record's device: the origin of the change it reports, never in the snapshot document. */
  readonly device: string;
  /**
   * The authority the record's own body names, as it was written: an
   * answer keeps its writer's, though the round folds it with the
   * owner's (design D12.1). The change command reports the change as the
   * actor `owner` for `human` and `agent` otherwise (change
   * pulse-spoken-name).
   */
  readonly authority: PulseAuthority;
  /**
   * Whether the sentence is the product's, not its writer's (change
   * pulse-spoken-ear): `true` when the record carries none (the fixed
   * one of the op stands) or when its body marks the template with
   * `fixed: true` (the writer's plan picked the template), `false` when
   * the record carries its own sentence. Decided where the text is
   * chosen, never from the authority.
   */
  readonly fixed: boolean;
  /**
   * The semantic marker of the record that made the change: `"seen"` for
   * the close the owner's mark of a notice seen on the page makes, `null`
   * otherwise. A voice stays silent for it, whatever its sentence says.
   */
  readonly via: "seen" | null;
  /**
   * The answer text the record holds: a close's `answer`, or the text of
   * an owner answer; `null` on a record that holds none (a raise, an
   * edit, a reopen, a renumber, a rename, an adoption, an archive).
   * Carried through the snapshot entry into the change document, so a
   * later change of the item does not leak into an earlier one.
   */
  readonly answer: string | null;
  /** The reason a reopen record holds; `null` on every other record. */
  readonly reason: string | null;
}

/** An entry in the making, with the record's place in fold order. */
interface DiffAcc extends FoldedDiffEntry {
  readonly seq: number;
}

/**
 * A change no record of the item made, kept by its place in fold order
 * (design D15): a renumber the walk applied, a rename that holds or an
 * adoption that holds.
 */
interface ExtraAcc extends FoldedDiffEntry {
  /**
   * The record of a renumber, a rename or an adoption carries no
   * sentence (a renumber an earlier build wrote with one is read without
   * it): the fixed one stands.
   */
  readonly text: null;
  /** No spoken sentence either: the fixed one is spoken whole (change pulse-spoken-ear). */
  readonly spoken_text: null;
  readonly fixed: true;
  readonly via: null;
  /** No answer and no reason: a renumber, a rename and an adoption hold none. */
  readonly answer: null;
  readonly reason: null;
  /** The item (a renumber), the canonical project (a rename) or the 2.2.0 group key (an adoption). */
  readonly target: string;
  readonly seq: number;
}

/** The work lines of a group. */
export interface WorkLines {
  readonly now: string | null;
  readonly recent: ReadonlyArray<string>;
  readonly next: ReadonlyArray<string>;
}

/** How long a session's block stays after its last board write (design D11.2). */
export const PULSE_SESSION_SILENCE_MS = 4 * 60 * 60 * 1000;

/**
 * One block of work lines of a group (design D11): a session's, keyed by
 * its project and session stamp and never by a machine, or the one block
 * of the lines 2.2.0 wrote, which names no session.
 */
export interface FoldedBlock {
  /** The session stamp; `null` for the block of 2.2.0 lines. */
  readonly session: string | null;
  /** The agent of its newest lines record. */
  readonly agent: string;
  /** The device of its newest lines record (for the change command's origin; never shown). */
  readonly device: string;
  /**
   * The agent's name while the group shows two blocks or more, `null`
   * otherwise and always for the block of 2.2.0 lines.
   */
  readonly label: string | null;
  /** The first six characters of the stamp, when another labelled block has the same label. */
  readonly tag: string | null;
  readonly lines: WorkLines;
  /**
   * The sentence the agent wrote with the write that set the lines
   * (change pulse-spoken-text): `lines.change_text`, stored on the
   * lines record. `null` for a record a release before wrote and for
   * the block of 2.2.0 lines.
   */
  readonly text: string | null;
  /**
   * The sentence as it is pronounced (change pulse-spoken-ear):
   * `lines.spoken_text`; `null` when the record carries none.
   */
  readonly spoken_text: string | null;
  /** The language tag the agent stated with the write that set the lines (change pulse-writing-language); `null` when none. */
  readonly language: string | null;
  /** Its last board write, epoch milliseconds: the newest record of its session, or of the 2.2.0 lines. */
  readonly at: number;
}

/**
 * What a group of the board is (design D4, D7.2): a project, a group 2.2.0
 * wrote that nobody has adopted yet (shown under its old label), or
 * "Outside projects".
 */
export type PulseGroupKind = "project" | "old" | "outside";

/** One group: its work lines and its items on the board, in board order. */
export interface FoldedGroup {
  /** Its key: a project's key, a 2.2.0 group's key, or the group of outside projects. */
  readonly project: string;
  /** The canonical id of its project, `outside` for outside projects, `null` for an old group. */
  readonly id: string | null;
  readonly kind: PulseGroupKind;
  /** A project's name as its folder is named, an old group's key; `null` for outside projects. */
  readonly name: string | null;
  /** A project's letters, `q` for outside projects; `null` for an old group. */
  readonly letters: string | null;
  /**
   * Its live blocks of work lines, the most recently active first (design
   * D11): an ended session's, a session's silent for four hours, an empty
   * one and 2.2.0 lines a session of the project wrote over are not here.
   */
  readonly sessions: ReadonlyArray<FoldedBlock>;
  readonly items: ReadonlyArray<FoldedItem>;
  /** Open and answered items per agent. */
  readonly openByAgent: Readonly<Record<string, number>>;
}

/** One declared checkpoint. */
export interface PulseCheckpoint {
  readonly project: string;
  readonly label: string;
  readonly at: number;
  readonly device: string;
}

/** An archive record a board write owes. */
export interface DueArchive {
  readonly item: string;
  readonly round: number;
  readonly reason: PulseArchiveReason;
  /** The `ref` of the winning close whose retention ran out. */
  readonly closes: string;
}

/** A record that made a change of a project (change pulse-causal-scope): its id, clock, device and authority. */
export interface FoldedRecordRef {
  readonly id: string;
  readonly at: number;
  readonly device: string;
  readonly authority: PulseAuthority;
  /** The language tag the writing agent stated on the record (change pulse-writing-language); `null` when none. */
  readonly language: string | null;
}

/**
 * The ops of an item's changes that place it or that a project's record
 * made (change pulse-causal-scope): a move, a renumber, a rename of the
 * project's letters, an adoption of its 2.2.0 group. A first sight of an
 * item tells its newest change of another op: its own words, never its
 * placement.
 */
export const PULSE_PLACEMENT_OPS: ReadonlySet<string> = new Set([
  "renamed",
  "adopted",
  "renumbered",
  "moved",
]);

/**
 * The ops a first sight of an item never tells (change
 * pulse-causal-scope): its placements (above) and an archive. An item
 * first seen on the board is live, so an archive among its changes is
 * the board's housekeeping of an earlier round (a device that missed a
 * reopen archived the round it closed), and the board's housekeeping is
 * no change; the reopen after it, or the raise, is what the item says.
 */
export const PULSE_NOT_FIRST_SIGHT_OPS: ReadonlySet<string> = new Set([
  ...PULSE_PLACEMENT_OPS,
  "archived",
]);

/** When a project was made, and the renames applied to it (change pulse-causal-scope). */
export interface FoldedProjectHistory {
  readonly since: number;
  readonly renames: ReadonlyArray<{ readonly at: number; readonly was: string }>;
}

/** The folded board. */
export interface PulseFold {
  /** Every item, archived ones included, by `ref`. */
  readonly items: ReadonlyMap<string, FoldedItem>;
  /** Every group a record names, by key, in the order of first appearance on the board. */
  readonly groups: ReadonlyMap<string, FoldedGroup>;
  readonly checkpoints: ReadonlyArray<PulseCheckpoint>;
  readonly numbers: NumberFold;
  readonly rejected: ReadonlyArray<RejectedRecord>;
  /** The newest record read, pending ones included; `null` for an empty stream. */
  readonly newest: StoreRecord | null;
  /** The earliest future retention end, stale time or end of a renumber's mark "was". */
  readonly nextChangeAt: number | null;
  readonly dueArchives: ReadonlyArray<DueArchive>;
  /** Every project, by key, in the order of its first record (design D4). */
  readonly projects: ReadonlyMap<string, FoldedProject>;
  /**
   * Every id a project record carried, mapped to its project's canonical
   * id: an alias minted by a machine that wrote the project before it
   * synced resolves to the one project (change pulse-project-order, D2).
   */
  readonly projectIds: ReadonlyMap<string, string>;
  /**
   * The largest number any claim named, per project (its canonical id,
   * `outside` for outside projects): raise and renumber claims alike,
   * archived items included (design D1, D2).
   */
  readonly tokenMax: ReadonlyMap<string, number>;
  /** Every group key a 2.2.0 record names, in the order of first appearance (design D4.3). */
  readonly legacyKeys: ReadonlySet<string>;
  /**
   * The adoptions that hold (design D4.3): a 2.2.0 group key and the
   * canonical id of what it was bound to, a project's or `outside`.
   */
  readonly adoptions: ReadonlyMap<string, string>;
  /**
   * The rename record that set each project's letters, by project key
   * (change pulse-causal-scope); a project no rename applied to is absent.
   */
  readonly lettersSetBy: ReadonlyMap<string, FoldedRecordRef>;
  /** The record of each adoption that holds, by the 2.2.0 group key (change pulse-causal-scope). */
  readonly adoptedBy: ReadonlyMap<string, FoldedRecordRef>;
  /**
   * Per project key (change pulse-causal-scope): the clock of its first
   * project record, and the renames applied to it in record order, each
   * with its clock and the letters it renamed from. The project changes
   * read the letters a project held at an earlier snapshot from it, when
   * that snapshot (of a release before) showed the project no group.
   */
  readonly projectHistory: ReadonlyMap<string, FoldedProjectHistory>;
  /**
   * Whether a machine still on 2.2.0 writes the board (design D12.3),
   * decided per device: some device's newest board record is of a 2.2.0
   * kind, orders after the first record of a kind beside 2.2.0, and is at
   * most seven days old. A write of an updated machine does not clear it;
   * a board no updated machine wrote yet carries none.
   */
  readonly notice: boolean;
}

/** Where a group key of the fold leads: the group its items are shown in. */
interface GroupRef {
  readonly key: string;
  readonly id: string | null;
  readonly kind: PulseGroupKind;
}

const OUTSIDE_REF: GroupRef = Object.freeze({
  key: PULSE_OUTSIDE_GROUP,
  id: PULSE_OUTSIDE_ID,
  kind: "outside",
});

/** The seven days a renumbered item is marked "was" its old token (design D2). */
export const PULSE_WAS_MS = 7 * 24 * 60 * 60 * 1000;

/** How long after a device's newest 2.2.0 record the page notices a 2.2.0 writer (design D12.3). */
export const PULSE_NOTICE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * One number claim of a token, in record order: the raise of an item
 * named by a token, its renumber, or the renumber of an item 2.2.0
 * numbered that lost its number (`legacy`, design D2, D5), which gives
 * that item a token of the project it names.
 */
interface TokenClaim {
  readonly kind: "raise" | "renumber" | "legacy" | "move";
  readonly item: string;
  /** The canonical id of its project, or `outside`. */
  readonly project: string;
  readonly n: number;
  /** The record's clock, epoch milliseconds. */
  readonly at: number;
  readonly record: StoreRecord;
  /** The record's place in fold order. */
  readonly seq: number;
}

/** Whether a block of work lines holds no line. */
const empty = (lines: WorkLines): boolean =>
  lines.now === null && lines.recent.length === 0 && lines.next.length === 0;

/** Keep the newer of the known activity of `key` and the record at `seq`. */
function noteActivity(
  map: Map<string, { readonly ms: number; readonly seq: number }>,
  key: string,
  ms: number,
  seq: number,
): void {
  const known = map.get(key);
  if (known === undefined || known.seq < seq) map.set(key, { ms, seq });
}

/** The newest work lines of one session block, as the fold keeps them. */
interface SessionLinesAcc {
  /** The canonical id of the project, or `outside`. */
  readonly projectId: string;
  readonly session: string;
  readonly agent: string;
  readonly device: string;
  readonly lines: WorkLines;
  /** The sentence of the write that set the lines; `null` on a record of a release before 2.5.0. */
  readonly text: string | null;
  /** The sentence as it is pronounced (change pulse-spoken-ear); `null` when none. */
  readonly spoken_text: string | null;
  /** The language tag the agent stated (change pulse-writing-language); `null` when none. */
  readonly language: string | null;
}

/** The token a renumber gave an item 2.2.0 numbered (design D2, D5): its project, number and the renumber's clock. */
interface LegacyToken {
  /** The canonical id of the project whose tokens it claimed from, or `outside`. */
  readonly project: string;
  readonly n: number;
  readonly at: number;
}

/** How an item named by a token is shown after the walk of its project's claims. */
interface ShownToken {
  /** The canonical id of the project the item holds `n` in, or `outside`. */
  readonly project: string;
  /** The number it holds, or the number it claimed while displaced. */
  readonly n: number;
  readonly displaced: boolean;
  /** The number its raise claimed and lost, and the clock of the renumber that gave it `n`. */
  readonly renumbered: { readonly from: number; readonly at: number } | null;
}

interface CloseAcc extends PulseClose {
  readonly id: string;
  readonly seq: number;
}

interface RoundAcc {
  readonly round: number;
  readonly reopenReason: string | null;
  readonly closes: CloseAcc[];
  winner: CloseAcc | null;
  /** The place of the close the state and the archive rule count; a losing close in a closed round leaves it. */
  lastCloseSeq: number;
  lastHumanAnswerSeq: number;
  /** The id of the round's latest owner answer record. */
  lastAnswerId: string | null;
  /** The archive records naming this round, each with its place in fold order. */
  readonly archives: Array<{
    readonly id: string;
    readonly at: number;
    readonly device: string;
    readonly authority: PulseAuthority;
    readonly seq: number;
    readonly closes: string | null;
    /** Why the record archives the round: a reached checkpoint, or a retention that ran out. */
    readonly cause: "checkpoint" | "retention";
  }>;
}

interface ItemAcc {
  readonly id: string;
  project: string;
  /** The canonical id of its project or `outside`; `null` for a 2.2.0 item. */
  projectId: string | null;
  form: ItemForm;
  readonly initialForm: ItemForm;
  readonly initialProject: string;
  readonly initialProjectId: string | null;
  readonly moves: AppliedMove[];
  readonly agent: string;
  readonly device: string;
  readonly session: string | null;
  readonly key: string | null;
  /** Held replacement entries frozen at fold time, and claims that did not hold (design D9.1). */
  readonly replaces: ReplacedAcc[];
  readonly replacesLost: FoldedReplacedLoss[];
  readonly raisedAt: number;
  readonly fields: RegisterSet<unknown>;
  readonly rounds: RoundAcc[];
  readonly humanAnswers: Array<PulseAnswer & { readonly seq: number }>;
  /** The changes of the item its own records made, in fold order (design D15). */
  readonly diff: DiffAcc[];
  /** The place of its raise in fold order: a rename or an adoption changes the items raised before it. */
  readonly raiseSeq: number;
  updatedAt: number;
  updatedDevice: string;
  noticeChangedAt: number;
}

/** Epoch milliseconds of a record's clock (the physical part of its stamp). */
export function recordMs(record: StoreRecord): number {
  return parseHlc(record.hlc)!.physical;
}

/** The instant a `YYYY-MM-DD` UTC day ends. */
export function dayEndMs(day: string): number {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d + 1);
}

function newRound(round: number, reopenReason: string | null): RoundAcc {
  return {
    round,
    reopenReason,
    closes: [],
    winner: null,
    lastCloseSeq: -1,
    lastHumanAnswerSeq: -1,
    lastAnswerId: null,
    archives: [],
  };
}

/** `open`, `answered` or `closed` for a round as far as the fold has come. */
function roundStatus(round: RoundAcc): "open" | "answered" | "closed" {
  if (round.lastCloseSeq >= 0 && round.lastHumanAnswerSeq < round.lastCloseSeq) return "closed";
  return round.lastHumanAnswerSeq >= 0 ? "answered" : "open";
}

/**
 * Whether `acc` is archived at `now` (design D13), as far as the fold has
 * come: its round is closed and its retention end has passed, or a
 * `pulse-archive` of the round's winning close folded after that close,
 * or the close's checkpoint was already declared reached for the project
 * the item belongs to now (a move of such an item would carry it out of
 * the reach of the declaration, so the move is refused before anything
 * of the item or of the token claims changes).
 */
function accArchivedAt(
  acc: ItemAcc,
  now: number,
  checkpoints: ReadonlyArray<PulseCheckpoint & { readonly seq: number }> = [],
  groupKey = "",
): boolean {
  const round = acc.rounds.at(-1);
  if (round === undefined || roundStatus(round) !== "closed" || round.winner === null) return false;
  const close = round.winner;
  if (
    round.archives.some(
      (a) => a.seq > round.lastCloseSeq && (a.closes === null || a.closes === close.ref),
    )
  ) {
    return true;
  }
  if (
    close.checkpoint !== null &&
    checkpoints.some(
      (c) => c.project === groupKey && c.label === close.checkpoint && c.seq > close.seq,
    )
  ) {
    return true;
  }
  let timeEnd: number | null = null;
  if (close.keepUntil !== null) timeEnd = dayEndMs(close.keepUntil);
  else if (close.checkpoint === null) timeEnd = close.at + PULSE_DEFAULT_KEEP_MS;
  return timeEnd !== null && now >= timeEnd;
}

/**
 * Number order of two items (design D7.3): 2.2.0 numbers first, by slot,
 * then by number; then tokens by number; two items of one slot and
 * number (a collision not yet renumbered) by id, so the order is total
 * and the same on every machine.
 */
export function compareBoardItems(a: FoldedItem, b: FoldedItem): number {
  if (a.form !== b.form) return a.form === "number" ? -1 : 1;
  if (a.slot !== b.slot) return a.slot - b.slot;
  if (a.n !== b.n) return a.n - b.n;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/**
 * The section an item on the board is listed in: open (an ask that waits
 * for the owner), answered (it waits for the agent), news (an open notice,
 * change pulse-notices), or closed.
 */
export type BoardSection = "open" | "answered" | "news" | "closed";

export const sectionOf = (item: FoldedItem): BoardSection => {
  if (item.state === "open") return item.fields.kind === "notice" ? "news" : "open";
  return item.state === "answered" ? "answered" : "closed";
};

/**
 * Board order (design D7.3; spec `pulse-board` "The board orders items
 * without a priority scale", "Open notices are listed after the asks and
 * the answered items", "Open notices are listed by their newest change"):
 * the open items that are not notices in number order, then answered
 * items in number order, then the open notices by the time of their
 * newest change, newest first (design D9.2; two changed at one instant in
 * reverse number order), then the closed items, the most recently closed
 * first. `listing.ts` lists a snapshot's items by the same rule.
 */
export function compareBoardSections(a: FoldedItem, b: FoldedItem): number {
  const section = { open: 0, answered: 1, news: 2, closed: 3 } as const;
  const sa = section[sectionOf(a)];
  const sb = section[sectionOf(b)];
  if (sa !== sb) return sa - sb;
  if (sa === section.news) return b.noticeChangedAt - a.noticeChangedAt || compareBoardItems(b, a);
  if (sa === section.closed) {
    const ca = a.close?.at ?? 0;
    const cb = b.close?.at ?? 0;
    if (ca !== cb) return cb - ca;
  }
  return compareBoardItems(a, b);
}

/** The records of `shared/pulse`, and the shards that could not be read whole. */
export function readPulseRecords(store: StoreHandle): {
  readonly records: ReadonlyArray<StoreRecord>;
  readonly unreadable: ReadonlyArray<string>;
} {
  const read = readStreamRecords(store.root, "shared", { stream: PULSE_STREAM });
  return { records: read.records, unreadable: read.unreadable };
}

/** Fold the records of the board at `now` (epoch milliseconds). */
export function foldPulse(
  input: Iterable<StoreRecord>,
  options: { readonly now: number },
): PulseFold {
  const prepared = prepareRecords(input);
  const folder = new PulseFolder();
  for (const record of prepared.records) folder.add(record);
  for (const record of prepared.pending) folder.observe(record);
  return folder.finish(options.now);
}

/**
 * The fold as an accumulator: records are added in fold order, and
 * {@link finish} gives the board at a time. A write adds the records it
 * builds after the ones it read (they order after every record read), so
 * each change of a call is checked against the effects of the earlier
 * ones without folding the stream again.
 */
export class PulseFolder {
  readonly #rejected: RejectedRecord[] = [];
  readonly #refs = new Set<string>();
  readonly #claims: SlotClaim[] = [];
  readonly #claimRefs = new Set<string>();
  readonly #numberings: Numbering[] = [];
  readonly #items = new Map<string, ItemAcc>();
  readonly #reopenedCloses = new Set<string>();
  /** The work lines of 2.2.0, per 2.2.0 group key. */
  readonly #lines = new RegisterSet<WorkLines>();
  /**
   * The declared checkpoints, each naming a group key: a 2.2.0 group's
   * (`legacy`, resolved at the end through adoption) or a group the fold
   * already resolved.
   */
  readonly #checkpoints: Array<
    PulseCheckpoint & { readonly seq: number; readonly legacy: boolean }
  > = [];
  /** Every group key a 2.2.0 record names, in the order of first appearance. */
  readonly #legacyKeys = new Set<string>();
  /** Whether any record names outside projects. */
  #outsideSeen = false;
  /** The adoptions that hold: a 2.2.0 group key and the canonical id it was bound to (design D4.3). */
  readonly #adoptions = new Map<string, string>();
  /** The project records, in record order (design D4). */
  readonly #projectRecords = new PulseProjects();
  /** The number claims of items named by a token, raises and renumbers, in record order (design D1, D2). */
  readonly #tokenClaims: TokenClaim[] = [];
  /** The newest clock of an agent's own board records per resolved group: `agent\0group`. */
  readonly #activity = new Map<string, number>();
  /** The same for records that name a 2.2.0 group key, resolved at the end: `agent\0key`. */
  readonly #legacyActivity = new Map<string, number>();
  /** The newest place in record order of each 2.2.0 group key's `pulse-lines`. */
  readonly #legacyLinesNewest = new Map<string, { readonly ms: number; readonly seq: number }>();
  /** The newest work lines of each session block (design D11), by `projectId\0session`. */
  readonly #sessionLines = new Map<string, SessionLinesAcc>();
  /** The newest board record of each session, by `projectId\0session` (design D11.2). */
  readonly #sessionActivity = new Map<string, { readonly ms: number; readonly seq: number }>();
  /** The records that name an item and a session, whose project is known only at the end. */
  readonly #itemSessionActivity: Array<{
    readonly item: string;
    readonly session: string;
    readonly ms: number;
    readonly seq: number;
  }> = [];
  /** The newest end record of each session, by `projectId\0session`: its place in record order. */
  readonly #sessionEnds = new Map<string, number>();
  /** The place in record order of each project's newest session lines (design D11.2a). */
  readonly #newestSessionLines = new Map<string, number>();
  /** The renames that hold, in record order: the canonical project each renamed (design D3, D15). */
  readonly #renames: ExtraAcc[] = [];
  /** The clock of each project key's first record, and the renames applied to it (change pulse-causal-scope). */
  readonly #projectHistory = new Map<
    string,
    { readonly since: number; readonly renames: Array<{ at: number; was: string }> }
  >();
  /** The adoptions that hold, in record order: the 2.2.0 group key each bound (design D4.3, D15). */
  readonly #adoptionsHeld: ExtraAcc[] = [];
  /** The place in record order of the first record of a kind beside 2.2.0 (design D12.3). */
  #firstV2Seq = -1;
  /** Each device's newest board record: its place, its clock and whether it is of a 2.2.0 kind. */
  readonly #newestOfDevice = new Map<
    string,
    { readonly seq: number; readonly ms: number; readonly legacy: boolean }
  >();
  #seq = 0;
  #newest: StoreRecord | null = null;

  /** Note a record read but not folded (a pending body), for the newest clock. */
  observe(record: StoreRecord): void {
    if (this.#newest === null || compareRecords(record, this.#newest) > 0) this.#newest = record;
  }

  /** Whether a slot claim with this `ref` was folded. */
  hasClaim(ref: string): boolean {
    return this.#claimRefs.has(ref);
  }

  #active(agent: string, group: string, ms: number, legacy = false): void {
    const map = legacy ? this.#legacyActivity : this.#activity;
    const key = `${agent}\u0000${group}`;
    if ((map.get(key) ?? -Infinity) < ms) map.set(key, ms);
  }

  /** The activity of an item's agent: an item of 2.2.0 names its group by a 2.2.0 key. */
  #activeOn(agent: string, acc: ItemAcc, ms: number): void {
    this.#active(agent, acc.project, ms, acc.form === "number");
  }

  /**
   * Where a 2.2.0 group key leads (design D4.3, D12.2): the target of the
   * adoption that holds for it; else the project of that key, so a 2.2.0
   * raise in a project joins it by key; else the old group itself.
   */
  #resolveLegacy(key: string): GroupRef {
    const adopted = this.#adoptions.get(key);
    if (adopted !== undefined) return this.#refOfId(adopted);
    const project = this.#projectRecords.byKey(key);
    if (project !== undefined) return { key: project.key, id: project.id, kind: "project" };
    return { key, id: null, kind: "old" };
  }

  /** The group of a canonical id: a project's, or outside projects. */
  #refOfId(id: string): GroupRef {
    if (id === PULSE_OUTSIDE_ID) return OUTSIDE_REF;
    const project = this.#projectRecords.byId(id)!;
    return { key: project.key, id: project.id, kind: "project" };
  }

  /** The canonical id a record's `project_id` names, or `null` when it names no known project. */
  #canonicalId(named: string): string | null {
    if (named === PULSE_OUTSIDE_ID) return PULSE_OUTSIDE_ID;
    return this.#projectRecords.byId(named)?.id ?? null;
  }

  /** Note a board record of `session` in the project `projectId` (design D11.2). */
  #sessionActive(projectId: string, session: string, ms: number, seq: number): void {
    noteActivity(this.#sessionActivity, `${projectId}\u0000${session}`, ms, seq);
  }

  #reject(record: StoreRecord, reason: string): void {
    this.#rejected.push({ id: record.id, kind: record.kind, reason });
  }

  /** Fold one record; records must come in fold order. */
  add(record: StoreRecord): void {
    this.observe(record);
    const seq = this.#seq++;
    const rejectedBefore = this.#rejected.length;
    const v2 = isPulseV2RecordKind(record.kind);
    if (v2) this.#addV2(record, seq);
    else if (isPulseRecordKind(record.kind))
      this.#addLegacy(record as StoreRecord & { readonly kind: PulseRecordKind }, seq);
    else return;
    // A rejected record changes nothing of the board, the compatibility
    // notice included: the device bookkeeping the notice reads, and the
    // first place in record order of a 2.2.0 kind, are written only for a
    // record the fold accepted.
    if (this.#rejected.length === rejectedBefore) {
      if (v2 && this.#firstV2Seq < 0) this.#firstV2Seq = seq;
      this.#newestOfDevice.set(record.device, { seq, ms: recordMs(record), legacy: !v2 });
    }
  }

  /** Fold one 2.2.0 record (design D12). */
  #addLegacy(record: StoreRecord & { readonly kind: PulseRecordKind }, seq: number): void {
    const body = record.body;
    const invalid = pulseBodyRejection(record.kind, body);
    if (invalid !== null) return this.#reject(record, invalid);
    const ms = recordMs(record);
    const authority = body["authority"] as PulseAuthority;
    // Only the kinds whose body defines a `ref` share its namespace; a
    // stray `ref` on another kind's body is not a repeat of one.
    const definesRef =
      record.kind === PULSE_SLOT_KIND ||
      record.kind === PULSE_ITEM_KIND ||
      record.kind === PULSE_STATE_KIND;
    const ownRef = definesRef && typeof body["ref"] === "string" ? (body["ref"] as string) : null;
    if (ownRef !== null) {
      if (this.#refs.has(ownRef))
        return this.#reject(record, `repeats the ref ${ownRef} of an earlier record`);
      this.#refs.add(ownRef);
    }
    if (record.kind === PULSE_SLOT_KIND) {
      this.#claims.push({
        ref: ownRef!,
        slot: body["slot"] as number,
        replaces: body["replaces"] as string | null,
        device: record.device,
        record,
      });
      this.#claimRefs.add(ownRef!);
      return;
    }
    if (record.kind === PULSE_LINES_KIND || record.kind === PULSE_CHECKPOINT_KIND) {
      const project = body["project"] as string;
      this.#legacyKeys.add(project);
      if (authority === "agent") this.#active(record.agent, project, ms, true);
      if (record.kind === PULSE_LINES_KIND) {
        this.#legacyLinesNewest.set(project, { ms, seq });
        this.#lines.offer(project, {
          record,
          authority,
          value: {
            now: body["now"] as string | null,
            recent: body["recent"] as string[],
            next: body["next"] as string[],
          },
        });
      } else {
        this.#checkpoints.push({
          project,
          label: body["label"] as string,
          at: ms,
          device: record.device,
          seq,
          legacy: true,
        });
      }
      return;
    }
    if (record.kind === PULSE_ITEM_KIND) {
      const claim = body["claim"] as string;
      if (!this.#claimRefs.has(claim))
        return this.#reject(record, `names an unknown slot claim ${claim}`);
      const project = body["project"] as string;
      const acc: ItemAcc = {
        id: ownRef!,
        project,
        projectId: null,
        form: "number",
        initialForm: "number",
        initialProject: project,
        initialProjectId: null,
        moves: [],
        agent: record.agent,
        device: record.device,
        session: body["session"] as string | null,
        key: body["key"] as string | null,
        replaces: [],
        replacesLost: [],
        raisedAt: ms,
        fields: new RegisterSet<unknown>(),
        rounds: [newRound(1, null)],
        humanAnswers: [],
        // The first record of the item in order is its raise (design D15).
        diff: [
          {
            id: record.id,
            at: ms,
            op: "raised",
            text: null,
            spoken_text: null,
            language: null,
            device: record.device,
            authority: recordAuthority(body),
            // A record of 2.2.0 carries no sentence: the fixed one stands.
            fixed: true,
            via: null,
            answer: null,
            reason: null,
            seq,
          },
        ],
        raiseSeq: seq,
        updatedAt: ms,
        updatedDevice: record.device,
        noticeChangedAt: ms,
      };
      for (const field of PULSE_EDIT_FIELDS) {
        acc.fields.offer(field, { record, authority, value: body[field] ?? null });
      }
      this.#items.set(acc.id, acc);
      this.#legacyKeys.add(project);
      this.#numberings.push({
        item: acc.id,
        claim,
        n: body["n"] as number,
        device: record.device,
        record,
      });
      if (authority === "agent") this.#active(record.agent, project, ms, true);
      return;
    }
    // Every other kind names an item: a 2.2.0 record carries no sentence (design D15).
    this.#changeItem(record, record.kind, body, seq, ms, authority, null, null);
  }

  /**
   * Apply a record that changes a known item, as the 2.2.0 kind `kind`
   * with `body` does: a 2.2.0 record as it is, a `pulse-transition` or a
   * `pulse-archive-2` as the 2.2.0 kind of the same change (design D12.1).
   */
  #changeItem(
    record: StoreRecord,
    kind: PulseRecordKind,
    body: StoreRecord["body"],
    seq: number,
    ms: number,
    authority: PulseAuthority,
    changeText: string | null,
    spokenText: string | null,
  ): void {
    const acc = this.#items.get(body["item"] as string);
    if (acc === undefined)
      return this.#reject(record, `names an unknown item ${String(body["item"])}`);
    const beforeDisplay = kind === PULSE_EDIT_KIND ? replaceFold.noticeDisplayOf(acc) : null;
    const applied = applyItemRecord(
      record,
      kind,
      body,
      acc,
      acc.rounds.at(-1)!,
      seq,
      ms,
      authority,
      {
        claimRefs: this.#claimRefs,
        reopenedCloses: this.#reopenedCloses,
        numberings: this.#numberings,
      },
    );
    if (applied.reason !== null) return this.#reject(record, applied.reason);
    if (applied.changesItem) {
      if (kind === PULSE_EDIT_KIND)
        replaceFold.applyEditReplaces(
          acc,
          beforeDisplay!,
          body["replaces"],
          record,
          ms,
          seq,
          changeText,
          spokenText,
          // Whether the sentence is the template: the same rule as the
          // entry below takes (change pulse-spoken-ear).
          changeText === null || body["fixed"] === true,
          this.#replaceLookup(),
        );
      // One entry per record that changes the item, in record order (design D15).
      const op = diffOpOf(kind, body);
      if (op !== null)
        acc.diff.push({
          id: record.id,
          at: ms,
          op,
          text: changeText,
          spoken_text: spokenText,
          language: bodyLanguage(body),
          device: record.device,
          // The write's own authority: an answer keeps its writer's (design D12.1).
          authority: recordAuthority(body),
          // The sentence is the writer's own unless the record marks it as
          // the product's template; a record that carries none is filled
          // with the template (change pulse-spoken-ear).
          fixed: changeText === null || body["fixed"] === true,
          // The owner's mark of a notice seen carries the semantic marker
          // its plan wrote; a voice stays silent for it.
          via: body["via"] === "seen" ? "seen" : null,
          // The answer and the reopen reason the record's body holds,
          // through to the snapshot entry and the change document (change
          // pulse-whole-item).
          answer: bodyAnswer(kind, body),
          reason: bodyReason(kind, body),
          seq,
        });
      if (ms >= acc.updatedAt) {
        acc.updatedAt = ms;
        acc.updatedDevice = record.device;
      }
    }
    if (body["authority"] === "agent") this.#activeOn(record.agent, acc, ms);
  }

  /**
   * A change of an item written as a kind beside 2.2.0 (design D12.1),
   * on an item of either release: applied as the 2.2.0 kind of the same
   * change. A close defines its `ref` in the namespace of the 2.2.0
   * closes; an answer is the owner's whoever relayed it; a record that
   * names a session counts as that session's board write (design D11.2).
   */
  #addChange(record: StoreRecord, seq: number): void {
    const body = record.body;
    const ms = recordMs(record);
    // The sentence the owner reads for this change (design D15), read
    // before the body takes its 2.2.0 shape, where `text` is an answer.
    const changeText = typeof body["text"] === "string" ? (body["text"] as string) : null;
    const spokenText = bodySpokenText(body);
    const as = changeAs2_2_0(record.kind, body);
    if (as.kind === PULSE_STATE_KIND) {
      const ref = body["ref"] as string;
      if (this.#refs.has(ref))
        return this.#reject(record, `repeats the ref ${ref} of an earlier record`);
      this.#refs.add(ref);
    }
    if (typeof body["session"] === "string" && body["session"] !== "") {
      this.#itemSessionActivity.push({
        item: body["item"] as string,
        session: body["session"],
        ms,
        seq,
      });
    }
    this.#changeItem(record, as.kind, as.body, seq, ms, as.authority, changeText, spokenText);
  }

  /**
   * Fold one record of a kind beside 2.2.0 (design D12): a project, an
   * adoption, a rename, a raise, a change of an item (a transition or an
   * archive, as its 2.2.0 kind), a renumber, a declared checkpoint, a
   * session's work lines or its end.
   */
  #addV2(record: StoreRecord, seq: number): void {
    const body = record.body;
    const invalid = pulseV2BodyRejection(record.kind, body);
    if (invalid !== null) return this.#reject(record, invalid);
    if (record.kind === PULSE_LINES_SESSION_KIND || record.kind === PULSE_SESSION_END_KIND)
      return this.#addSession(record, seq);
    if (record.kind === PULSE_PROJECT_KIND) {
      const reason = this.#projectRecords.add(body as unknown as ProjectRecordBody);
      if (reason !== null) return this.#reject(record, reason);
      const key = body["key"] as string;
      if (!this.#projectHistory.has(key))
        this.#projectHistory.set(key, { since: recordMs(record), renames: [] });
      return;
    }
    if (record.kind === PULSE_ADOPT_KIND) return this.#addAdopt(record, seq);
    if (record.kind === PULSE_MOVE_KIND) return this.#addMove(record, seq);
    if (record.kind === PULSE_TRANSITION_KIND || record.kind === PULSE_ARCHIVE_2_KIND)
      return this.#addChange(record, seq);
    if (record.kind === PULSE_CHECKPOINT_DECLARED_KIND) return this.#addCheckpoint(record, seq);
    if (record.kind === PULSE_RENUMBER_KIND) return this.#addRenumber(record, seq);
    if (record.kind === PULSE_RENAME_KIND) {
      const reason = this.#projectRecords.rename(body as unknown as RenameRecordBody);
      if (reason !== null) return this.#reject(record, reason);
      const renamedKey = this.#projectRecords.byId(body["project_id"] as string)?.key;
      if (renamedKey !== undefined)
        this.#projectHistory
          .get(renamedKey)
          ?.renames.push({ at: recordMs(record), was: body["was"] as string });
      // Every item of the project raised before this record is renamed by it (design D15).
      const renamed = this.#canonicalId(body["project_id"] as string);
      if (renamed !== null)
        this.#renames.push({
          id: record.id,
          at: recordMs(record),
          op: "renamed",
          text: null,
          spoken_text: null,
          // The tag the agent stated with a rename through its tool.
          language: bodyLanguage(body),
          device: record.device,
          // The record's own authority: a rename through the agent's tool
          // keeps the agent's (change pulse-spoken-name).
          authority: recordAuthority(body),
          // No record sentence: the fixed one is rendered from the template.
          fixed: true,
          via: null,
          answer: null,
          reason: null,
          target: renamed,
          seq,
        });
      return;
    }
    if (record.kind !== PULSE_RAISE_KIND) return;
    const id = body["item"] as string;
    if (this.#items.has(id) || this.#refs.has(id))
      return this.#reject(record, `repeats the item ${id} of an earlier record`);
    const named = body["project_id"] as string;
    let projectId: string;
    let project: string;
    if (named === PULSE_OUTSIDE_ID) {
      projectId = PULSE_OUTSIDE_ID;
      project = PULSE_OUTSIDE_GROUP;
    } else {
      const found = this.#projectRecords.byId(named);
      if (found === undefined) return this.#reject(record, `names an unknown project ${named}`);
      projectId = found.id;
      project = found.key;
    }
    const ms = recordMs(record);
    const authority = body["authority"] as PulseAuthority;
    const acc: ItemAcc = {
      id,
      project,
      projectId,
      form: "token",
      initialForm: "token",
      initialProject: project,
      initialProjectId: projectId,
      moves: [],
      agent: record.agent,
      device: record.device,
      session: body["session"] as string | null,
      key: body["key"] as string | null,
      replaces: [],
      replacesLost: [],
      raisedAt: ms,
      fields: new RegisterSet<unknown>(),
      rounds: [newRound(1, null)],
      humanAnswers: [],
      diff: [
        {
          id: record.id,
          at: ms,
          op: "raised",
          text: body["text"] as string,
          spoken_text: bodySpokenText(body),
          language: bodyLanguage(body),
          device: record.device,
          authority: recordAuthority(body),
          // The writer's own sentence unless the plan marked the template.
          fixed: body["fixed"] === true,
          via: null,
          answer: null,
          reason: null,
          seq,
        },
      ],
      raiseSeq: seq,
      updatedAt: ms,
      updatedDevice: record.device,
      noticeChangedAt: ms,
    };
    for (const field of PULSE_EDIT_FIELDS) {
      acc.fields.offer(field, { record, authority, value: body[field] ?? null });
    }
    this.#items.set(id, acc);
    replaceFold.applyReplacesClaim(
      acc,
      body["replaces"],
      record,
      ms,
      seq,
      body["text"] as string,
      bodySpokenText(body),
      body["fixed"] === true,
      this.#replaceLookup(),
    );
    if (projectId === PULSE_OUTSIDE_ID) this.#outsideSeen = true;
    if (typeof body["session"] === "string")
      this.#sessionActive(projectId, body["session"], ms, seq);
    this.#tokenClaims.push({
      kind: "raise",
      item: id,
      project: projectId,
      n: (body["claim"] as { readonly n: number }).n,
      at: ms,
      record,
      seq,
    });
    if (authority === "agent") this.#active(record.agent, project, ms);
  }

  /**
   * A session's work lines or its end (design D11): kept by the canonical
   * id of the project the record names and the session stamp, never by a
   * machine. Lines replace the session's block whole; the newest in record
   * order hold. One that names an unknown project is rejected. The
   * block keeps the sentence of the record that set its lines (change
   * pulse-spoken-text); a record of a release before carries none.
   */
  #addSession(record: StoreRecord, seq: number): void {
    const body = record.body;
    const projectId = this.#canonicalId(body["project_id"] as string);
    if (projectId === null)
      return this.#reject(record, `names an unknown project ${String(body["project_id"])}`);
    const session = body["session"] as string;
    const key = `${projectId}\u0000${session}`;
    if (projectId === PULSE_OUTSIDE_ID) this.#outsideSeen = true;
    if (record.kind === PULSE_SESSION_END_KIND) {
      this.#sessionEnds.set(key, seq);
      return;
    }
    const ms = recordMs(record);
    this.#sessionLines.set(key, {
      projectId,
      session,
      agent: record.agent,
      device: record.device,
      lines: {
        now: body["now"] as string | null,
        recent: body["recent"] as string[],
        next: body["next"] as string[],
      },
      text: typeof body["text"] === "string" ? body["text"] : null,
      spoken_text: bodySpokenText(body),
      language: bodyLanguage(body),
    });
    this.#newestSessionLines.set(projectId, seq);
    this.#sessionActive(projectId, session, ms, seq);
    if (body["authority"] === "agent") this.#active(record.agent, this.#refOfId(projectId).key, ms);
  }

  /**
   * The live blocks of work lines of every group, by group key, the most
   * recently active first, labelled and tagged (design D11), and the time
   * each one leaves when nothing more is written.
   */
  #blocks(now: number): {
    readonly byGroup: ReadonlyMap<string, FoldedBlock[]>;
    readonly ends: ReadonlyArray<number>;
  } {
    // The records that name an item and a session count in the item's
    // project, known only now: an adoption may come after them.
    const activity = new Map(this.#sessionActivity);
    for (const a of this.#itemSessionActivity) {
      const acc = this.#items.get(a.item);
      if (acc === undefined) continue;
      const id = acc.form === "number" ? this.#resolveLegacy(acc.project).id : acc.projectId;
      if (id !== null) noteActivity(activity, `${id}\u0000${a.session}`, a.ms, a.seq);
    }
    const blocks = new Map<string, Array<FoldedBlock & { readonly seq: number }>>();
    const ends: number[] = [];
    const add = (group: string, block: FoldedBlock & { readonly seq: number }): void => {
      blocks.set(group, [...(blocks.get(group) ?? []), block]);
    };
    for (const [key, entry] of this.#sessionLines) {
      const last = activity.get(key)!;
      const ended = (this.#sessionEnds.get(key) ?? -1) > last.seq;
      const until = last.ms + PULSE_SESSION_SILENCE_MS;
      if (ended || now >= until || empty(entry.lines)) continue;
      ends.push(until);
      add(this.#refOfId(entry.projectId).key, {
        session: entry.session,
        agent: entry.agent,
        device: entry.device,
        label: null,
        tag: null,
        lines: entry.lines,
        text: entry.text,
        spoken_text: entry.spoken_text,
        language: entry.language,
        at: last.ms,
        seq: last.seq,
      });
    }
    // The lines 2.2.0 wrote, one unlabelled block per group (design D11.2a):
    // of the 2.2.0 keys that lead to one group (several adopted into one
    // project or into outside projects), the newest lines, until a session
    // of the project writes lines after them or four hours pass.
    const legacy = new Map<
      string,
      {
        readonly won: RegisterState<WorkLines>;
        readonly newest: { readonly ms: number; readonly seq: number };
        readonly ref: GroupRef;
      }
    >();
    for (const key of this.#legacyKeys) {
      const won = this.#lines.get(key);
      const newest = this.#legacyLinesNewest.get(key);
      if (won === undefined || newest === undefined) continue;
      const ref = this.#resolveLegacy(key);
      const known = legacy.get(ref.key);
      if (known === undefined || known.newest.seq < newest.seq)
        legacy.set(ref.key, { won, newest, ref });
    }
    for (const { won, newest, ref } of legacy.values()) {
      const overwritten =
        ref.id !== null && (this.#newestSessionLines.get(ref.id) ?? -1) > newest.seq;
      const until = newest.ms + PULSE_SESSION_SILENCE_MS;
      if (won.value === null || overwritten || now >= until || empty(won.value)) continue;
      ends.push(until);
      add(ref.key, {
        session: null,
        agent: won.winner.record.agent,
        device: won.winner.record.device,
        label: null,
        tag: null,
        lines: won.value,
        // The lines 2.2.0 wrote carry no sentence.
        text: null,
        spoken_text: null,
        language: null,
        at: newest.ms,
        seq: newest.seq,
      });
    }
    const byGroup = new Map<string, FoldedBlock[]>();
    for (const [group, list] of blocks) {
      const ordered = list.toSorted((a, b) => b.seq - a.seq);
      const labelled = ordered.length >= 2;
      const names = new Map<string, number>();
      for (const b of ordered) {
        if (labelled && b.session !== null) names.set(b.agent, (names.get(b.agent) ?? 0) + 1);
      }
      byGroup.set(
        group,
        ordered.map(({ seq: _seq, ...b }) => {
          if (!labelled || b.session === null) return b;
          const tag = (names.get(b.agent) ?? 0) > 1 ? b.session.slice(0, 6) : null;
          return { ...b, label: b.agent, tag };
        }),
      );
    }
    return { byGroup, ends };
  }

  /**
   * A checkpoint declared for a group named by its project's id (design
   * D12.1): the same as a 2.2.0 one for the group the id leads to, and,
   * when it names a session, a board write of that session. One that names
   * an unknown project is rejected.
   */
  #addCheckpoint(record: StoreRecord, seq: number): void {
    const body = record.body;
    const projectId = this.#canonicalId(body["project_id"] as string);
    if (projectId === null)
      return this.#reject(record, `names an unknown project ${String(body["project_id"])}`);
    const group = this.#refOfId(projectId).key;
    const ms = recordMs(record);
    if (projectId === PULSE_OUTSIDE_ID) this.#outsideSeen = true;
    if (body["authority"] === "agent") this.#active(record.agent, group, ms);
    // A declaration that names its session is that session's board write (design D11.2).
    if (typeof body["session"] === "string" && body["session"] !== "")
      this.#sessionActive(projectId, body["session"], ms, seq);
    this.#checkpoints.push({
      project: group,
      label: body["label"] as string,
      at: ms,
      device: record.device,
      seq,
      legacy: false,
    });
  }

  /**
   * An adoption (design D4.3): binds a 2.2.0 group key to a project or to
   * outside projects. Of two adoptions of one key into different targets
   * the first in record order holds and the other is rejected; a second
   * one into the same target changes nothing. One that names an unknown
   * project is rejected.
   */
  #addAdopt(record: StoreRecord, seq: number): void {
    const body = record.body;
    const oldKey = body["old_key"] as string;
    const target =
      body["outside"] === true ? PULSE_OUTSIDE_ID : this.#canonicalId(body["project_id"] as string);
    if (target === null)
      return this.#reject(record, `names an unknown project ${String(body["project_id"])}`);
    const held = this.#adoptions.get(oldKey);
    if (held !== undefined) {
      if (held !== target) {
        const bound = this.#refOfId(held);
        this.#reject(
          record,
          `adopts the group ${oldKey}, which an earlier adoption bound to ${bound.key}`,
        );
      }
      return;
    }
    this.#adoptions.set(oldKey, target);
    // Every item of the old group raised before this record is moved by it (design D15).
    this.#adoptionsHeld.push({
      id: record.id,
      at: recordMs(record),
      op: "adopted",
      text: null,
      spoken_text: null,
      // An adoption carries only its fixed sentence: no agent wrote words.
      language: null,
      device: record.device,
      // The record's own body authority: the owner's verb (`o2b brain
      // pulse adopt`) writes `human`, the adoption an agent's write owes
      // (design D4.3) writes `agent` — the actor follows the record, as
      // everywhere else (change pulse-spoken-name).
      authority: recordAuthority(body),
      fixed: true,
      via: null,
      answer: null,
      reason: null,
      target: oldKey,
      seq,
    });
    if (target === PULSE_OUTSIDE_ID) this.#outsideSeen = true;
  }

  /** Move one item to another project or outside projects (design D10.1). */
  #addMove(record: StoreRecord, seq: number): void {
    const id = record.body["item"] as string;
    const acc = this.#items.get(id);
    if (acc === undefined) return this.#reject(record, `names an unknown item ${id}`);
    // The group the item belongs to as the fold has come, before anything
    // of the move is applied.
    const currentGroup =
      acc.form === "number"
        ? this.#resolveLegacy(acc.project).key
        : this.#refOfId(acc.projectId!).key;
    // The owner's verb refuses an archived item, so a move of one never
    // folds: the record is rejected and the item stays where it is. A
    // close whose checkpoint was declared reached leaves the item
    // archived here too, so the move cannot carry it out of the reach of
    // the declaration.
    if (accArchivedAt(acc, recordMs(record), this.#checkpoints, currentGroup))
      return this.#reject(record, `names an archived item ${id}`);
    const targetId = this.#canonicalId(record.body["project_id"] as string);
    if (targetId === null)
      return this.#reject(record, `names an unknown project ${String(record.body["project_id"])}`);
    const currentId = acc.form === "number" ? this.#resolveLegacy(acc.project).id : acc.projectId;
    if (currentId === targetId) return;
    if (targetId === PULSE_OUTSIDE_ID) this.#outsideSeen = true;
    const claim = applyMoveRecord(
      acc,
      targetId,
      this.#refOfId(targetId).key,
      record,
      recordMs(record),
      seq,
    );
    this.#tokenClaims.push(claim);
  }

  /**
   * A renumber's claim (design D2 step 3): kept in record order with the
   * raises' claims of its item's project, for the walk. One that names no
   * known item is rejected. One that names an item 2.2.0 numbered claims
   * a token of the project its `project_id` names (design D5): one that
   * names no known project is rejected.
   */
  #addRenumber(record: StoreRecord, seq: number): void {
    const id = record.body["item"] as string;
    const acc = this.#items.get(id);
    if (acc === undefined) return this.#reject(record, `names an unknown item ${id}`);
    const n = (record.body["claim"] as { readonly n: number }).n;
    if (acc.form !== "token") {
      const named = record.body["project_id"];
      const project = typeof named === "string" ? this.#canonicalId(named) : null;
      if (project === null)
        return this.#reject(record, `renumbers the item ${id} of 2.2.0 into no known project`);
      this.#tokenClaims.push({
        kind: "legacy",
        item: id,
        project,
        n,
        at: recordMs(record),
        record,
        seq,
      });
      return;
    }
    this.#tokenClaims.push({
      kind: "renumber",
      item: id,
      project: acc.projectId!,
      n,
      at: recordMs(record),
      record,
      seq,
    });
  }

  #replaceLookup(): replaceFold.ReplaceFoldLookup {
    return {
      items: this.#items,
      groupKeyOf: (a) =>
        ((a as ItemAcc).form === "number"
          ? this.#resolveLegacy((a as ItemAcc).project)
          : this.#refOfId((a as ItemAcc).projectId!)
        ).key,
      lettersOf: (a) =>
        (a as ItemAcc).form === "token" && (a as ItemAcc).projectId !== null
          ? this.#lettersOf((a as ItemAcc).projectId!).letters
          : null,
      roundStatusOf: (r) => roundStatus(r as RoundAcc),
    };
  }

  /**
   * Walk the number claims in record order, per project (design D2): a
   * raise holds its number unless an earlier claim holds it, else its
   * item is displaced and shown with the number it claimed; a renumber
   * gives a displaced item that holds nothing yet its number, unless an
   * earlier claim holds that one, and is ignored otherwise, listed when it
   * is the second renumber of one displacement. A renumber of an item
   * 2.2.0 numbered gives it the token when the item had lost its 2.2.0
   * number at the renumber's place in record order (`displacedAt`), no
   * earlier renumber gave it one and no earlier claim holds the number;
   * it is ignored otherwise, listed when it is the second one. The largest
   * number each project's claims named, ignored ones included, is kept for
   * the counter. A pure function of the records: the walk reads nothing
   * local.
   */
  #walkTokens(displacedAt: (item: string, record: StoreRecord) => boolean): {
    readonly shown: ReadonlyMap<string, ShownToken>;
    /** The tokens the renumbers gave items 2.2.0 numbered (design D5). */
    readonly legacy: ReadonlyMap<string, LegacyToken>;
    readonly formerTokens: ReadonlyMap<string, ReadonlyArray<FormerHeldToken>>;
    readonly max: ReadonlyMap<string, number>;
    readonly rejected: ReadonlyArray<RejectedRecord>;
    /** The renumbers the walk applied, in record order: an entry of each item's list (design D15). */
    readonly renumbered: ReadonlyArray<ExtraAcc>;
    readonly probed: ReadonlyMap<string, replaceFold.TokenAtPoint>;
  } {
    const shown = new Map<string, ShownToken>();
    const legacy = new Map<string, LegacyToken>();
    const formerTokens = new Map<string, FormerHeldToken[]>();
    const max = new Map<string, number>();
    const held = new Map<string, Set<number>>();
    const rejected: RejectedRecord[] = [];
    const renumbered: ExtraAcc[] = [];
    const probe = replaceFold.createTokenProbe(this.#items.values());
    const applied = (claim: TokenClaim): void => {
      renumbered.push({
        id: claim.record.id,
        at: claim.at,
        op: "renumbered",
        text: null,
        spoken_text: null,
        language: null,
        device: claim.record.device,
        // The record's own authority: an automatic renumber of an agent's
        // write or an adoption keeps the agent's (change pulse-spoken-name).
        authority: recordAuthority(claim.record.body),
        // No record sentence: the fixed one is rendered from the template.
        fixed: true,
        via: null,
        answer: null,
        reason: null,
        target: claim.item,
        seq: claim.seq,
      });
    };
    for (const claim of this.#tokenClaims) {
      probe.before(claim.seq, shown, legacy);
      max.set(claim.project, Math.max(max.get(claim.project) ?? 0, claim.n));
      const numbers = held.get(claim.project) ?? new Set<number>();
      held.set(claim.project, numbers);
      if (claim.kind === "legacy") {
        const earlier = legacy.get(claim.item);
        if (earlier !== undefined) {
          rejected.push({
            id: claim.record.id,
            kind: claim.record.kind,
            reason: `a second renumber of ${claim.item}, which an earlier renumber numbered ${earlier.n}`,
          });
          continue;
        }
        // An item that held its 2.2.0 number there, or a number an earlier claim holds: ignored.
        if (!displacedAt(claim.item, claim.record) || numbers.has(claim.n)) continue;
        numbers.add(claim.n);
        legacy.set(claim.item, { project: claim.project, n: claim.n, at: claim.at });
        applied(claim);
        continue;
      }
      if (claim.kind === "raise") {
        const displaced = numbers.has(claim.n);
        if (!displaced) numbers.add(claim.n);
        shown.set(claim.item, { project: claim.project, n: claim.n, displaced, renumbered: null });
        continue;
      }
      if (claim.kind === "move") {
        walkMoveClaim(claim, numbers, shown, legacy, formerTokens);
        continue;
      }
      const current = shown.get(claim.item)!;
      if (current.renumbered !== null) {
        rejected.push({
          id: claim.record.id,
          kind: claim.record.kind,
          reason: `a second renumber of ${claim.item}, which an earlier renumber numbered ${current.n}`,
        });
        continue;
      }
      // An item that holds its number, or a number an earlier claim holds: ignored.
      if (!current.displaced || numbers.has(claim.n)) continue;
      numbers.add(claim.n);
      shown.set(claim.item, {
        project: current.project,
        n: claim.n,
        displaced: false,
        renumbered: { from: current.n, at: claim.at },
      });
      applied(claim);
    }
    return {
      shown,
      legacy,
      formerTokens,
      max,
      rejected,
      renumbered,
      probed: probe.finish(shown, legacy),
    };
  }

  /**
   * The newest of `held` for each key `keyOf` gives its target (change
   * pulse-causal-scope): the record that last made the change of a project.
   */
  #recordsBy(
    held: ReadonlyArray<ExtraAcc>,
    keyOf: (target: string) => string | undefined,
  ): ReadonlyMap<string, FoldedRecordRef> {
    const out = new Map<string, FoldedRecordRef>();
    for (const e of held) {
      const key = keyOf(e.target);
      if (key === undefined) continue;
      out.set(key, {
        id: e.id,
        at: e.at,
        device: e.device,
        authority: e.authority,
        language: e.language,
      });
    }
    return out;
  }

  /** The letters of a project id and the ones it held before: its project's, `q` for outside projects. */
  #lettersOf(projectId: string): {
    readonly letters: string;
    readonly former: ReadonlyArray<string>;
  } {
    if (projectId === PULSE_OUTSIDE_ID) return { letters: PULSE_OUTSIDE_LETTERS, former: [] };
    const project = this.#projectRecords.byId(projectId)!;
    return { letters: project.letters, former: project.former };
  }

  /** The board as the records added so far leave it at `now`. */
  finish(now: number): PulseFold {
    const numbers = foldNumbers(this.#claims, this.#numberings);
    // Whether an item 2.2.0 numbered had lost its number at a record's
    // place: the numberings before that record, folded alone.
    const displacedAt = (item: string, record: StoreRecord): boolean =>
      foldNumbers(
        this.#claims,
        this.#numberings.filter((n) => compareRecords(n.record, record) < 0),
      ).shown.get(item)?.displaced === true;
    const tokens = this.#walkTokens(displacedAt);
    // Each item's 2.2.0 numberings in fold order, with whether each held
    // its number and its record's clock (the entries follow the numberings).
    const numberingsOf = new Map<
      string,
      Array<{ readonly number: string; readonly holds: boolean; readonly at: number }>
    >();
    numbers.entries.forEach((entry, i) => {
      const list = numberingsOf.get(entry.item) ?? [];
      list.push({
        number: entry.number,
        holds: entry.holds,
        at: recordMs(this.#numberings[i]!.record),
      });
      numberingsOf.set(entry.item, list);
    });
    const shownOf = (acc: ItemAcc): Shown => {
      if (acc.form === "number") {
        // A 2.2.0 number is shown without the device that issued it: a
        // displaced one by the number it claimed, with the mark (design D7.4).
        const shown = numbers.shown.get(acc.id)!;
        const list = numberingsOf.get(acc.id) ?? [];
        // The numbers it held before, without the ones it lost: a lost number
        // names it only while the mark "was" stands (design D2, D5).
        const heldBefore = list.slice(0, -1).flatMap((e) => (e.holds ? [e.number] : []));
        const legacy = tokens.legacy.get(acc.id);
        // The number it lost and the clock of the record that settled it: a
        // renumber's token, or a later 2.2.0 numbering that holds.
        let settled: { readonly lost: string; readonly at: number } | null = null;
        let number = shown.displaced ? formatPulseNumber(shown.slot, shown.n) : shown.number;
        let former = heldBefore;
        if (legacy !== undefined) {
          const { letters, former: formerLetters } = this.#lettersOf(legacy.project);
          const lost = list.findLast((e) => !e.holds && e.at <= legacy.at);
          number = `${letters}${legacy.n}`;
          former = [
            ...formerLetters.map((l) => `${l}${legacy.n}`),
            ...list.flatMap((e) => (e.holds ? [e.number] : [])),
          ];
          if (lost !== undefined) settled = { lost: lost.number, at: legacy.at };
        } else if (!shown.displaced) {
          const current = list.at(-1);
          const lost = list.slice(0, -1).findLast((e) => !e.holds);
          if (current !== undefined && lost !== undefined)
            settled = { lost: lost.number, at: current.at };
        }
        const until = settled === null ? null : settled.at + PULSE_WAS_MS;
        const marked = until !== null && now < until;
        return {
          ...shown,
          number,
          displaced: legacy === undefined && shown.displaced,
          former: [...new Set(former)],
          was: marked ? settled!.lost : null,
          wasUntil: marked ? until : null,
        };
      }
      const token = tokens.shown.get(acc.id)!;
      // The project's letters now, open and closed items alike; under each
      // former letters the item keeps answering (design D3).
      const { letters, former } = this.#lettersOf(acc.projectId!);
      const until = token.renumbered === null ? null : token.renumbered.at + PULSE_WAS_MS;
      const marked = until !== null && now < until;
      // While the mark "was" stands, the token it claimed under each former
      // letters is one of its spellings too, so the old spelling lists both
      // items for the seven days as the new one does (design D2, D3).
      const claimed = marked ? former.map((l) => `${l}${token.renumbered!.from}`) : [];
      const current = `${letters}${token.n}`;
      const legacyHeld =
        acc.initialForm === "number"
          ? (numberingsOf.get(acc.id) ?? []).flatMap((e) => (e.holds ? [e.number] : []))
          : [];
      const extra = [
        ...(token.displaced ? [] : [...former.map((l) => `${l}${token.n}`), ...claimed]),
        ...legacyHeld,
      ];
      return {
        number: current,
        slot: 0,
        n: token.n,
        displaced: token.displaced,
        former: expandFormerTokens(
          current,
          tokens.formerTokens.get(acc.id) ?? [],
          (id) => this.#lettersOf(id),
          extra,
        ),
        was: marked ? `${letters}${token.renumbered!.from}` : null,
        wasUntil: marked ? until : null,
      };
    };
    // Every record that names a 2.2.0 group key is read in the group the key
    // leads to now (design D4.3): its activity and its checkpoints.
    const activity = new Map(this.#activity);
    for (const [key, ms] of this.#legacyActivity) {
      const split = key.indexOf("\u0000");
      const resolved = `${key.slice(0, split)}\u0000${this.#resolveLegacy(key.slice(split + 1)).key}`;
      if ((activity.get(resolved) ?? -Infinity) < ms) activity.set(resolved, ms);
    }
    const checkpoints = this.#checkpoints.map(({ legacy, ...c }) =>
      legacy ? { ...c, project: this.#resolveLegacy(c.project).key } : c,
    );
    const folded = new Map<string, FoldedItem>();
    const byProject = new Map<string, FoldedItem[]>();
    const dueArchives: DueArchive[] = [];
    let nextChangeAt: number | null = null;
    const future = (ms: number | null): void => {
      if (ms !== null && ms > now && (nextChangeAt === null || ms < nextChangeAt))
        nextChangeAt = ms;
    };
    for (const acc of this.#items.values()) {
      // An item of 2.2.0 names its group by a 2.2.0 key; a token's, by its project's id.
      const group: GroupRef =
        acc.form === "number" ? this.#resolveLegacy(acc.project) : this.#refOfId(acc.projectId!);
      // The changes no record of the item made, for an item raised before them (design D15).
      const initialId =
        acc.initialForm === "number"
          ? this.#resolveLegacy(acc.initialProject).id
          : acc.initialProjectId;
      const replaces = replaceFold.finishReplaces(
        acc.replaces,
        tokens.probed,
        (pid) => this.#lettersOf(pid).letters,
        (id) => numbers.shown.get(id)?.number ?? shownOf(this.#items.get(id)!).number,
      );
      const done = finishItem(
        acc,
        group,
        shownOf(acc),
        checkpoints,
        activity,
        now,
        [
          ...tokens.renumbered.filter((e) => e.target === acc.id),
          ...movedExtraDiffs(acc, initialId, group.id, this.#renames, this.#adoptionsHeld),
        ],
        replaces,
      );
      folded.set(done.item.id, done.item);
      if (!done.item.archived) {
        const list = byProject.get(done.item.project) ?? [];
        list.push(done.item);
        byProject.set(done.item.project, list);
      }
      if (done.due !== null) dueArchives.push(done.due);
      future(done.retentionEnd);
      if (!done.item.stale) future(done.item.staleAt);
      // The end of the mark "was" is a change of the board in time (design D2).
      future(done.item.wasUntil);
    }
    const blocks = this.#blocks(now);
    for (const until of blocks.ends) future(until);
    // The notice of a 2.2.0 writer (design D12.3), per device; its end is a
    // change of the board in time.
    // One rule for its end and for the instant scheduled: it shows while
    // `now` is before the end, so a refresh at the end shows none.
    let notice = false;
    for (const newest of this.#newestOfDevice.values()) {
      if (!newest.legacy || this.#firstV2Seq < 0 || newest.seq < this.#firstV2Seq) continue;
      const until = newest.ms + PULSE_NOTICE_MS;
      if (now >= until) continue;
      notice = true;
      future(until);
    }
    // The groups in the page's order (design D7.2): the projects in the
    // order of their project records, then the 2.2.0 groups nobody adopted,
    // in the order of their first appearance, then outside projects; the
    // same on every machine.
    const refs: GroupRef[] = this.#projectRecords
      .list()
      .map((p) => ({ key: p.key, id: p.id, kind: "project" as const }));
    let outside = this.#outsideSeen;
    for (const key of this.#legacyKeys) {
      const ref = this.#resolveLegacy(key);
      if (ref.kind === "old") refs.push(ref);
      if (ref.kind === "outside") outside = true;
    }
    if (outside) refs.push(OUTSIDE_REF);
    const groups = new Map<string, FoldedGroup>();
    for (const ref of refs) {
      const project = ref.key;
      const onBoard = (byProject.get(project) ?? []).toSorted(compareBoardSections);
      // Counted in a map: an agent may be named like a member of
      // `Object.prototype` (`constructor`, `__proto__`), which a plain
      // object's lookup would find. `Object.fromEntries` then defines every
      // name as an own property, so the JSON shape stays the same.
      const openCounts = new Map<string, number>();
      for (const i of onBoard) {
        if (i.state === "open" || i.state === "answered")
          openCounts.set(i.agent, (openCounts.get(i.agent) ?? 0) + 1);
      }
      const openByAgent: Record<string, number> = Object.fromEntries(openCounts);
      const named = ref.kind === "project" ? this.#projectRecords.byKey(project)! : null;
      groups.set(project, {
        project,
        id: ref.id,
        kind: ref.kind,
        name: named !== null ? named.name : ref.kind === "old" ? project : null,
        letters:
          named !== null ? named.letters : ref.kind === "outside" ? PULSE_OUTSIDE_LETTERS : null,
        sessions: blocks.byGroup.get(project) ?? [],
        items: onBoard,
        openByAgent,
      });
    }
    return {
      items: folded,
      groups,
      checkpoints: checkpoints.map(({ seq: _seq, ...c }) => c),
      numbers,
      rejected: [...this.#rejected, ...tokens.rejected],
      newest: this.#newest,
      nextChangeAt,
      dueArchives,
      projects: new Map(this.#projectRecords.list().map((p) => [p.key, p])),
      projectIds: this.#projectRecords.ids(),
      tokenMax: tokens.max,
      legacyKeys: new Set(this.#legacyKeys),
      adoptions: new Map(this.#adoptions),
      lettersSetBy: this.#recordsBy(this.#renames, (target) =>
        target === PULSE_OUTSIDE_ID ? undefined : this.#projectRecords.byId(target)?.key,
      ),
      adoptedBy: this.#recordsBy(this.#adoptionsHeld, (target) => target),
      projectHistory: new Map(
        [...this.#projectHistory].map(([key, h]) => [
          key,
          { since: h.since, renames: h.renames.map((r) => ({ ...r })) },
        ]),
      ),
      notice,
    };
  }
}

/**
 * The authority the record's own body names, as it was written: `agent`
 * from the tool, `human` from the verb and from a record that names none
 * (a 2.2.0 record). An answer keeps its writer's, though the round folds
 * it with the owner's (design D12.1); the change command reports the
 * actor from this one (change pulse-spoken-name).
 */
const recordAuthority = (body: StoreRecord["body"]): PulseAuthority =>
  body["authority"] === "agent" ? "agent" : "human";

/**
 * The record's sentence as it is pronounced (change pulse-spoken-ear):
 * `null` when the body carries none, as every record a release before
 * wrote does.
 */
const bodySpokenText = (body: StoreRecord["body"]): string | null =>
  typeof body["spoken_text"] === "string" ? (body["spoken_text"] as string) : null;

/** The tag the writing agent stated on the record (change pulse-writing-language). */
const bodyLanguage = statedLanguage;

/**
 * The answer text the record of the change holds: the close's `answer`
 * (a state transition), or, for an answer (a 2.2.0 record carries it as
 * `text`), that text; `null` on every other record, even one whose body
 * carries a stray `answer` field — an edit or a reopen holds no answer,
 * and validators allow unknown fields on old records.
 */
const bodyAnswer = (kind: PulseRecordKind, body: StoreRecord["body"]): string | null =>
  kind === PULSE_ANSWER_KIND
    ? typeof body["text"] === "string"
      ? (body["text"] as string)
      : null
    : kind === PULSE_STATE_KIND && typeof body["answer"] === "string"
      ? (body["answer"] as string)
      : null;

/** The reason a reopen record holds; `null` on every other record. */
const bodyReason = (kind: PulseRecordKind, body: StoreRecord["body"]): string | null =>
  kind === PULSE_REOPEN_KIND && typeof body["reason"] === "string"
    ? (body["reason"] as string)
    : null;

/**
 * The 2.2.0 kind of the same change as a `pulse-transition` or a
 * `pulse-archive-2` (design D12.1), its body in that kind's shape, and the
 * authority the change is folded with: an answer is the owner's.
 */
function changeAs2_2_0(
  kind: string,
  body: StoreRecord["body"],
): {
  readonly kind: PulseRecordKind;
  readonly body: StoreRecord["body"];
  readonly authority: PulseAuthority;
} {
  const authority = body["authority"] as PulseAuthority;
  if (kind === PULSE_ARCHIVE_2_KIND) return { kind: PULSE_ARCHIVE_KIND, body, authority };
  switch (body["op"] as PulseTransitionOp) {
    case "edited":
      return { kind: PULSE_EDIT_KIND, body, authority };
    case "closed":
      return { kind: PULSE_STATE_KIND, body: { ...body, state: "done" }, authority };
    case "withdrawn":
      return { kind: PULSE_STATE_KIND, body: { ...body, state: "withdrawn" }, authority };
    case "reopened":
      return { kind: PULSE_REOPEN_KIND, body, authority };
    case "answered":
      return {
        kind: PULSE_ANSWER_KIND,
        body: { ...body, text: body["answer"] },
        authority: "human",
      };
  }
}

/**
 * The op of an item's list (design D15) for a record that changed the
 * item as the 2.2.0 kind `kind` with `body`; `null` for a kind that
 * names no op of the list.
 */
function diffOpOf(kind: PulseRecordKind, body: StoreRecord["body"]): PulseDiffOp | null {
  switch (kind) {
    case PULSE_EDIT_KIND:
      return "edited";
    case PULSE_STATE_KIND:
      return body["state"] === "withdrawn" ? "withdrawn" : "closed";
    case PULSE_ANSWER_KIND:
      return "answered";
    case PULSE_REOPEN_KIND:
      return "reopened";
    case PULSE_ARCHIVE_KIND:
      return "archived";
    case PULSE_NUMBER_KIND:
      return "renumbered";
    default:
      return null;
  }
}

/** An applied record: not rejected, and whether it changed the item. */
const applied = (
  changesItem: boolean,
): { readonly reason: null; readonly changesItem: boolean } => ({
  reason: null,
  changesItem,
});

/**
 * Apply one record that names a known item to its current round. Returns
 * the reason it is rejected, or `null` when it was applied, with whether
 * it changed the item: a close that loses in a closed round is recorded
 * in the list of closes and changes nothing else.
 */
function applyItemRecord(
  record: StoreRecord,
  kind: PulseRecordKind,
  body: StoreRecord["body"],
  acc: ItemAcc,
  round: RoundAcc,
  seq: number,
  ms: number,
  authority: PulseAuthority,
  shared: {
    readonly claimRefs: ReadonlySet<string>;
    readonly reopenedCloses: Set<string>;
    readonly numberings: Numbering[];
  },
): { readonly reason: string | null; readonly changesItem: boolean } {
  switch (kind) {
    case PULSE_NUMBER_KIND: {
      const claim = body["claim"] as string;
      if (!shared.claimRefs.has(claim))
        return { reason: `names an unknown slot claim ${claim}`, changesItem: true };
      shared.numberings.push({
        item: acc.id,
        claim,
        n: body["n"] as number,
        device: record.device,
        record,
      });
      return applied(true);
    }
    case PULSE_EDIT_KIND: {
      const fields = body["fields"] as Record<string, unknown>;
      for (const field of PULSE_EDIT_FIELDS) {
        if (field in fields) acc.fields.offer(field, { record, authority, value: fields[field] });
      }
      return applied(true);
    }
    case PULSE_STATE_KIND: {
      const written = body["round"] as number;
      if (authority === "agent" && written < round.round) {
        return {
          reason: `an agent close written for round ${written} after the item reached round ${round.round}`,
          changesItem: true,
        };
      }
      const status = roundStatus(round);
      const sees = (body["sees"] ?? null) as string | null;
      // The owner's answer is never undone by an agent that wrote before
      // its device saw it: an agent close is rejected whenever the round
      // holds an owner answer at its place and its `sees` does not name
      // the latest one, whatever the status of the round.
      if (authority === "agent" && round.lastAnswerId !== null && sees !== round.lastAnswerId) {
        return {
          reason: "an agent close written before its device saw the owner's answer",
          changesItem: true,
        };
      }
      const close: CloseAcc = {
        id: record.id,
        ref: body["ref"] as string,
        state: body["state"] as PulseCloseState,
        authority,
        answer: body["answer"] as string | null,
        keepUntil: body["keep_until"] as string | null,
        checkpoint: body["checkpoint"] as string | null,
        replacedBy: null,
        at: ms,
        device: record.device,
        seq,
      };
      round.closes.push(close);
      // A close that orders after the round's latest owner answer supersedes
      // a winner from before that answer, whatever the authorities.
      const wins =
        round.winner === null ||
        round.winner.seq < round.lastHumanAnswerSeq ||
        authorityRank(authority) >= authorityRank(round.winner.authority);
      // A losing close in a closed round cannot bring an archived item back
      // or restart its retention.
      // A close that loses in a closed round changes nothing but the list
      // of closes: the round's winner, its place, the item's update clock.
      if (wins || status !== "closed") {
        round.lastCloseSeq = seq;
        if (wins) round.winner = close;
      }
      return applied(wins || status !== "closed");
    }
    case PULSE_ANSWER_KIND:
      round.lastHumanAnswerSeq = seq;
      round.lastAnswerId = record.id;
      acc.humanAnswers.push({
        id: record.id,
        round: round.round,
        text: body["text"] as string,
        authority: "human",
        at: ms,
        device: record.device,
        seq,
      });
      return applied(true);
    case PULSE_REOPEN_KIND: {
      const closes = body["closes"] as string;
      if (roundStatus(round) !== "closed")
        return { reason: `reopens round ${round.round}, which is not closed`, changesItem: true };
      if (round.winner!.ref !== closes)
        return {
          reason: `names ${closes}, not the winning close of round ${round.round}`,
          changesItem: true,
        };
      // Defensive: a reopened close belongs to an earlier round, so the
      // winner check above already refuses a second reopen of it; kept so
      // the rule holds on its own if the round rules ever change.
      const reopenKey = `${acc.id}\u0000${closes}`;
      if (shared.reopenedCloses.has(reopenKey))
        return {
          reason: `names the close ${closes}, which was reopened already`,
          changesItem: true,
        };
      shared.reopenedCloses.add(reopenKey);
      acc.rounds.push(newRound(round.round + 1, body["reason"] as string));
      for (const field of ["waiting", "meanwhile"] as const) {
        if (body[field] !== null)
          acc.fields.offer(field, { record, authority, value: body[field] });
      }
      return applied(true);
    }
    case PULSE_ARCHIVE_KIND: {
      const named = acc.rounds.find((r) => r.round === (body["round"] as number));
      if (named === undefined)
        return {
          reason: `archives round ${String(body["round"])}, which the item has not reached`,
          changesItem: true,
        };
      // An archive is written for a closed round; one whose round is not
      // closed at its place (the owner answered it first) archives nothing.
      if (roundStatus(named) !== "closed")
        return {
          reason: `archives round ${named.round}, which is not closed at its place`,
          changesItem: true,
        };
      // An archive is written for the close whose retention ran out on its
      // writer's device; one that names a close that does not win the round
      // at its place was written without a later close of the round and
      // archives nothing.
      const closes = (body["closes"] ?? null) as string | null;
      if (closes !== null && named.winner!.ref !== closes)
        return {
          reason: `archives the close ${closes}, not the winning close of round ${named.round}`,
          changesItem: true,
        };
      named.archives.push({
        id: record.id,
        at: ms,
        device: record.device,
        // The write's own authority, as in the item's diff entries (change pulse-spoken-name).
        authority: recordAuthority(body),
        seq,
        closes,
        // A record written for a reached checkpoint archives by a project's
        // record, not by the item's own clock (change pulse-causal-scope).
        cause: body["reason"] === "checkpoint" ? "checkpoint" : "retention",
      });
      return applied(true);
    }
    default:
      return { reason: `unknown pulse record kind ${kind}`, changesItem: true };
  }
}

/** How an item is shown: its number and former spellings, and the mark "was" of a renumber. */
type Shown = ShownNumber & { readonly was: string | null; readonly wasUntil: number | null };

/** The folded item of `acc`, its owed archive record and its future retention end. */
function finishItem(
  acc: ItemAcc,
  group: GroupRef,
  shown: Shown,
  checkpoints: ReadonlyArray<PulseCheckpoint & { readonly seq: number }>,
  activity: ReadonlyMap<string, number>,
  now: number,
  extra: ReadonlyArray<ExtraAcc>,
  replaces: ReadonlyArray<FoldedReplacedNotice>,
): {
  readonly item: FoldedItem;
  readonly due: DueArchive | null;
  readonly retentionEnd: number | null;
} {
  const round = acc.rounds.at(-1)!;
  const status = roundStatus(round);
  const close = status === "closed" ? round.winner : null;
  let state: PulseState = status === "answered" ? "answered" : "open";
  if (close !== null) state = close.state;

  const answers: Array<PulseAnswer & { readonly seq: number }> = [...acc.humanAnswers];
  for (const r of acc.rounds) {
    if (r.winner !== null && r.winner.answer !== null) {
      answers.push({
        id: r.winner.id,
        round: r.round,
        text: r.winner.answer,
        authority: r.winner.authority,
        at: r.winner.at,
        device: r.winner.device,
        seq: r.winner.seq,
      });
    }
  }
  answers.sort((a, b) => a.seq - b.seq);

  // Retention of the current round's close (design D13).
  let timeEnd: number | null = null;
  let reached: PulseCheckpoint | null = null;
  if (close !== null) {
    if (close.keepUntil !== null) timeEnd = dayEndMs(close.keepUntil);
    else if (close.checkpoint === null) timeEnd = close.at + PULSE_DEFAULT_KEEP_MS;
    if (close.checkpoint !== null) {
      reached =
        checkpoints.find(
          (c) => c.project === group.key && c.label === close.checkpoint && c.seq > close.seq,
        ) ?? null;
    }
  }
  const byTime = timeEnd !== null && now >= timeEnd;
  // An archive record counts only while its round is closed at the end of
  // the fold, it was recorded after the round's last close, and it names
  // that close or none: an owner's answer, or a close after one, ordered
  // after it is never taken off the board by it.
  const effective =
    close !== null
      ? round.archives.filter(
          (a) => a.seq > round.lastCloseSeq && (a.closes === null || a.closes === close.ref),
        )
      : [];
  const firstRecord = effective[0] ?? null;
  const archiveRecorded = firstRecord !== null;
  const archived = archiveRecorded || byTime || reached !== null;
  const candidates: Array<{ at: number; device: string | null; checkpoint: boolean }> = [];
  if (byTime) candidates.push({ at: timeEnd!, device: null, checkpoint: false });
  if (reached !== null)
    candidates.push({ at: reached.at, device: reached.device, checkpoint: true });
  if (firstRecord !== null)
    candidates.push({
      at: firstRecord.at,
      device: firstRecord.device,
      checkpoint: firstRecord.cause === "checkpoint",
    });
  const first = candidates.reduce<{
    at: number;
    device: string | null;
    checkpoint: boolean;
  } | null>((best, c) => (best === null || c.at < best.at ? c : best), null);
  let due: DueArchive | null = null;
  if (!archiveRecorded && (byTime || reached !== null)) {
    const byCheckpoint = reached !== null && (!byTime || reached.at <= timeEnd!);
    due = {
      item: acc.id,
      round: round.round,
      reason: byCheckpoint ? "checkpoint" : "retention",
      closes: close!.ref,
    };
  }

  const field = <T>(name: string): T => acc.fields.get(name)!.value as T;
  // The stale mark says the agent that raised an item owes news on it. A
  // notice waits for no agent, so it is never stale (change pulse-notices,
  // design D6): the snapshot, its counts and every surface follow.
  let staleAt: number | null = null;
  if (
    !archived &&
    (state === "open" || state === "answered") &&
    field<PulseItemKind>("kind") !== "notice"
  ) {
    const last = activity.get(`${acc.agent}\u0000${group.key}`) ?? acc.raisedAt;
    staleAt = last + PULSE_STALE_MS;
  }
  const waiting = shownWaiting(
    field<PulseItemKind>("kind"),
    field<PulseWaiting | null>("waiting"),
    field<string | null>("meanwhile"),
  );
  const stored: ItemFields = {
    kind: field<PulseItemKind>("kind"),
    summary: field<string>("summary"),
    details: field<string | null>("details"),
    waiting: field<PulseWaiting | null>("waiting"),
    meanwhile: field<string | null>("meanwhile"),
    deadline: field<string | null>("deadline"),
  };
  // Every change of the item in record order, newest last.
  const all = [...acc.diff, ...extra]
    .toSorted((a, b) => a.seq - b.seq)
    .map(({ seq: _seq, ...entry }) => entry);
  const item: FoldedItem = {
    id: acc.id,
    project: group.key,
    projectId: group.id,
    legacyKey: acc.form === "number" ? acc.project : null,
    form: acc.form,
    agent: acc.agent,
    device: acc.device,
    session: acc.session,
    key: acc.key,
    number: shown.number,
    slot: shown.slot,
    n: shown.n,
    formerNumbers: shown.former,
    displaced: shown.displaced,
    was: shown.was,
    wasUntil: shown.wasUntil,
    fields: {
      kind: field<PulseItemKind>("kind"),
      summary: field<string>("summary"),
      details: field<string | null>("details"),
      waiting: waiting.waiting,
      meanwhile: waiting.meanwhile,
      deadline: field<string | null>("deadline"),
    },
    stored,
    round: round.round,
    state,
    close: close === null ? null : stripSeq(close),
    replacedBy: close === null ? null : close.replacedBy,
    replaces,
    replacesLost: [...acc.replacesLost],
    reopenReason: round.reopenReason,
    answers: answers.map(({ seq: _seq, ...a }) => a),
    archived,
    archivedAt: archived ? first!.at : null,
    archivedDevice: archived ? first!.device : null,
    archiveRecorded,
    archiveRecord:
      firstRecord === null
        ? null
        : {
            id: firstRecord.id,
            at: firstRecord.at,
            device: firstRecord.device,
            authority: firstRecord.authority,
          },
    archivedByCheckpoint: archived && first!.checkpoint,
    stale: staleAt !== null && now >= staleAt,
    staleAt,
    raisedAt: acc.raisedAt,
    updatedAt: acc.updatedAt,
    updatedDevice: acc.updatedDevice,
    noticeChangedAt: acc.noticeChangedAt,
    // The ten newest in record order, newest last: the eleventh change drops the oldest (design D15).
    diff: all.slice(-PULSE_DIFF_MAX),
    firstSight: all.findLast((entry) => !PULSE_NOT_FIRST_SIGHT_OPS.has(entry.op)) ?? null,
  };
  return { item, due, retentionEnd: close !== null && !archived ? timeEnd : null };
}

/**
 * An item's `waiting` and `meanwhile` as the fold shows them: a shape
 * the item rule accepts (`itemRuleProblem`), whatever the merge gave.
 * Each field is resolved on its own, so edits that were each valid where
 * they were written may give a notice with a `meanwhile`, or a `question`
 * with no `waiting`. A notice shows neither; a kind that needs `waiting`
 * and has none shows `blocked`; `continuing` with no `meanwhile` shows
 * `blocked` too, since the rule wants a meanwhile line the fold cannot
 * write. A valid shape is shown as it merged (a blocked item may carry a
 * `meanwhile` by the rule, which is kept).
 */
function shownWaiting(
  kind: PulseItemKind,
  waiting: PulseWaiting | null,
  meanwhile: string | null,
): { readonly waiting: PulseWaiting | null; readonly meanwhile: string | null } {
  if (itemRuleProblem(kind, waiting, meanwhile) === null) return { waiting, meanwhile };
  if (kind === "notice") return { waiting: null, meanwhile: null };
  return { waiting: "blocked", meanwhile };
}

function stripSeq(close: CloseAcc): PulseClose {
  const { id: _id, seq: _seq, ...rest } = close;
  return rest;
}
