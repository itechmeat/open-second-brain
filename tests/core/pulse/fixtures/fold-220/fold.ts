/**
 * FROZEN COPY of the 2.2.0 release (design D12): the fold of the pulse
 * board exactly as a machine still on 2.2.0 runs it, kept for the test of
 * an updated machine beside it (`tests/core/pulse/beside-220.test.ts`).
 * Only the import paths differ from the released file; never change it.
 */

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
 *  - retention and archive (design D13), stale marks, work lines,
 *    checkpoints and numbers (`numbers.ts`).
 *
 * Rejected records are listed and never applied. {@link readPulseRecords}
 * reads the one stream the board folds; nothing else of the store.
 */

import { compareRecords, type StoreRecord } from "../../../../../src/core/store-engine/index.ts";
import {
  authorityRank,
  RegisterSet,
  type RejectedRecord,
} from "../../../../../src/core/store/fold.ts";
import { prepareRecords } from "../../../../../src/core/store-engine/index.ts";
import { parseHlc } from "../../../../../src/core/store-engine/index.ts";
import { readStreamRecords } from "../../../../../src/core/store/read/stream-read.ts";
import type { StoreHandle } from "../../../../../src/core/store/store-handle.ts";
import {
  PULSE_ANSWER_KIND,
  PULSE_ARCHIVE_KIND,
  PULSE_CHECKPOINT_KIND,
  PULSE_DEFAULT_KEEP_MS,
  PULSE_EDIT_KIND,
  PULSE_ITEM_KIND,
  PULSE_LINES_KIND,
  PULSE_NUMBER_KIND,
  PULSE_REOPEN_KIND,
  PULSE_SLOT_KIND,
  PULSE_STALE_MS,
  PULSE_STATE_KIND,
  PULSE_STREAM,
  type PulseArchiveReason,
  type PulseAuthority,
  type PulseCloseState,
  type PulseItemKind,
  type PulseState,
  type PulseWaiting,
} from "./constants.ts";
import { foldNumbers, type Numbering, type NumberFold, type SlotClaim } from "./numbers.ts";
import {
  PULSE_EDIT_FIELDS,
  pulseBodyRejection,
  isPulseRecordKind,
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
  readonly at: number;
  readonly device: string;
}

/** One item as the fold leaves it. */
export interface FoldedItem {
  readonly id: string;
  readonly project: string;
  readonly agent: string;
  readonly device: string;
  readonly session: string | null;
  readonly key: string | null;
  /** The number every surface prints: `n`, `s.n`, or `<number>@<device>` while displaced. */
  readonly number: string;
  /** The slot and `n` of its current numbering, for ordering. */
  readonly slot: number;
  readonly n: number;
  readonly formerNumbers: ReadonlyArray<string>;
  readonly displaced: boolean;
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
  readonly stale: boolean;
  /** When an open or answered item turns (or turned) stale. */
  readonly staleAt: number | null;
  readonly raisedAt: number;
  /**
   * Clock and device of the newest record that changed the item; a losing
   * close in a closed round changes only the list of closes.
   */
  readonly updatedAt: number;
  readonly updatedDevice: string;
}

/** The work lines of a group. */
export interface WorkLines {
  readonly now: string | null;
  readonly recent: ReadonlyArray<string>;
  readonly next: ReadonlyArray<string>;
}

/** One group: its work lines and its items on the board, in board order. */
export interface FoldedGroup {
  readonly project: string;
  readonly lines: WorkLines | null;
  readonly linesAt: number | null;
  readonly linesDevice: string | null;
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

/** The folded board. */
export interface PulseFold {
  /** Every item, archived ones included, by `ref`. */
  readonly items: ReadonlyMap<string, FoldedItem>;
  /** Every group a record names, by key, in key order. */
  readonly groups: ReadonlyMap<string, FoldedGroup>;
  readonly checkpoints: ReadonlyArray<PulseCheckpoint>;
  readonly numbers: NumberFold;
  readonly rejected: ReadonlyArray<RejectedRecord>;
  /** The newest record read, pending ones included; `null` for an empty stream. */
  readonly newest: StoreRecord | null;
  /** The earliest future retention end or stale time. */
  readonly nextChangeAt: number | null;
  readonly dueArchives: ReadonlyArray<DueArchive>;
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
    readonly at: number;
    readonly device: string;
    readonly seq: number;
    readonly closes: string | null;
  }>;
}

interface ItemAcc {
  readonly id: string;
  readonly project: string;
  readonly agent: string;
  readonly device: string;
  readonly session: string | null;
  readonly key: string | null;
  readonly raisedAt: number;
  readonly fields: RegisterSet<unknown>;
  readonly rounds: RoundAcc[];
  readonly humanAnswers: Array<PulseAnswer & { readonly seq: number }>;
  updatedAt: number;
  updatedDevice: string;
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

/** Board order: blocked first, then deadline, then age, then number. */
export function compareBoardItems(a: FoldedItem, b: FoldedItem): number {
  const blocked = (i: FoldedItem): number => (i.fields.waiting === "blocked" ? 0 : 1);
  if (blocked(a) !== blocked(b)) return blocked(a) - blocked(b);
  const da = a.fields.deadline;
  const db = b.fields.deadline;
  if (da !== db) {
    if (da === null) return 1;
    if (db === null) return -1;
    return da < db ? -1 : 1;
  }
  if (a.raisedAt !== b.raisedAt) return a.raisedAt - b.raisedAt;
  if (a.slot !== b.slot) return a.slot - b.slot;
  if (a.n !== b.n) return a.n - b.n;
  if (a.device !== b.device) return a.device < b.device ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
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
  readonly #lines = new RegisterSet<WorkLines>();
  readonly #checkpoints: Array<PulseCheckpoint & { readonly seq: number }> = [];
  readonly #projects = new Set<string>();
  /** The newest clock of an agent's own board records per group: `agent\0project`. */
  readonly #activity = new Map<string, number>();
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

  #active(agent: string, project: string, ms: number): void {
    const key = `${agent}\u0000${project}`;
    if ((this.#activity.get(key) ?? -Infinity) < ms) this.#activity.set(key, ms);
  }

  #reject(record: StoreRecord, reason: string): void {
    this.#rejected.push({ id: record.id, kind: record.kind, reason });
  }

  /** Fold one record; records must come in fold order. */
  add(record: StoreRecord): void {
    this.observe(record);
    const seq = this.#seq++;
    if (!isPulseRecordKind(record.kind)) return;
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
      this.#projects.add(project);
      if (authority === "agent") this.#active(record.agent, project, ms);
      if (record.kind === PULSE_LINES_KIND) {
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
        agent: record.agent,
        device: record.device,
        session: body["session"] as string | null,
        key: body["key"] as string | null,
        raisedAt: ms,
        fields: new RegisterSet<unknown>(),
        rounds: [newRound(1, null)],
        humanAnswers: [],
        updatedAt: ms,
        updatedDevice: record.device,
      };
      for (const field of PULSE_EDIT_FIELDS) {
        acc.fields.offer(field, { record, authority, value: body[field] ?? null });
      }
      this.#items.set(acc.id, acc);
      this.#projects.add(project);
      this.#numberings.push({
        item: acc.id,
        claim,
        n: body["n"] as number,
        device: record.device,
        record,
      });
      if (authority === "agent") this.#active(record.agent, project, ms);
      return;
    }
    // Every other kind names an item.
    const acc = this.#items.get(body["item"] as string);
    if (acc === undefined)
      return this.#reject(record, `names an unknown item ${String(body["item"])}`);
    const applied = applyItemRecord(record, body, acc, acc.rounds.at(-1)!, seq, ms, authority, {
      claimRefs: this.#claimRefs,
      reopenedCloses: this.#reopenedCloses,
      numberings: this.#numberings,
    });
    if (applied.reason !== null) return this.#reject(record, applied.reason);
    if (applied.changesItem && ms >= acc.updatedAt) {
      acc.updatedAt = ms;
      acc.updatedDevice = record.device;
    }
    if (authority === "agent") this.#active(record.agent, acc.project, ms);
  }

  /** The board as the records added so far leave it at `now`. */
  finish(now: number): PulseFold {
    const numbers = foldNumbers(this.#claims, this.#numberings);
    const folded = new Map<string, FoldedItem>();
    const byProject = new Map<string, FoldedItem[]>();
    const dueArchives: DueArchive[] = [];
    let nextChangeAt: number | null = null;
    const future = (ms: number | null): void => {
      if (ms !== null && ms > now && (nextChangeAt === null || ms < nextChangeAt))
        nextChangeAt = ms;
    };
    for (const acc of this.#items.values()) {
      const done = finishItem(acc, numbers, this.#checkpoints, this.#activity, now);
      folded.set(done.item.id, done.item);
      if (!done.item.archived) {
        const list = byProject.get(done.item.project) ?? [];
        list.push(done.item);
        byProject.set(done.item.project, list);
      }
      if (done.due !== null) dueArchives.push(done.due);
      future(done.retentionEnd);
      if (!done.item.stale) future(done.item.staleAt);
    }
    const groups = new Map<string, FoldedGroup>();
    for (const project of [...this.#projects].toSorted()) {
      const won = this.#lines.get(project);
      const onBoard = (byProject.get(project) ?? []).toSorted(compareBoardItems);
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
      groups.set(project, {
        project,
        lines: won === undefined ? null : won.value,
        linesAt: won === undefined ? null : recordMs(won.winner.record),
        linesDevice: won === undefined ? null : won.winner.record.device,
        items: onBoard,
        openByAgent,
      });
    }
    return {
      items: folded,
      groups,
      checkpoints: this.#checkpoints.map(({ seq: _seq, ...c }) => c),
      numbers,
      rejected: [...this.#rejected],
      newest: this.#newest,
      nextChangeAt,
      dueArchives,
    };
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
  switch (record.kind) {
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
      if (shared.reopenedCloses.has(closes))
        return {
          reason: `names the close ${closes}, which was reopened already`,
          changesItem: true,
        };
      shared.reopenedCloses.add(closes);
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
      named.archives.push({ at: ms, device: record.device, seq, closes });
      return applied(true);
    }
    default:
      return { reason: `unknown pulse record kind ${record.kind}`, changesItem: true };
  }
}

/** The folded item of `acc`, its owed archive record and its future retention end. */
function finishItem(
  acc: ItemAcc,
  numbers: NumberFold,
  checkpoints: ReadonlyArray<PulseCheckpoint & { readonly seq: number }>,
  activity: ReadonlyMap<string, number>,
  now: number,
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
          (c) => c.project === acc.project && c.label === close.checkpoint && c.seq > close.seq,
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
  const candidates: Array<{ at: number; device: string | null }> = [];
  if (byTime) candidates.push({ at: timeEnd!, device: null });
  if (reached !== null) candidates.push({ at: reached.at, device: reached.device });
  if (firstRecord !== null) candidates.push({ at: firstRecord.at, device: firstRecord.device });
  const first = candidates.reduce<{ at: number; device: string | null } | null>(
    (best, c) => (best === null || c.at < best.at ? c : best),
    null,
  );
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

  let staleAt: number | null = null;
  if (!archived && (state === "open" || state === "answered")) {
    const last = activity.get(`${acc.agent}\u0000${acc.project}`) ?? acc.raisedAt;
    staleAt = last + PULSE_STALE_MS;
  }
  const shown = numbers.shown.get(acc.id)!;
  const field = <T>(name: string): T => acc.fields.get(name)!.value as T;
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
  const item: FoldedItem = {
    id: acc.id,
    project: acc.project,
    agent: acc.agent,
    device: acc.device,
    session: acc.session,
    key: acc.key,
    number: shown.number,
    slot: shown.slot,
    n: shown.n,
    formerNumbers: shown.former,
    displaced: shown.displaced,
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
    reopenReason: round.reopenReason,
    answers: answers.map(({ seq: _seq, ...a }) => a),
    archived,
    archivedAt: archived ? first!.at : null,
    archivedDevice: archived ? first!.device : null,
    archiveRecorded,
    stale: staleAt !== null && now >= staleAt,
    staleAt,
    raisedAt: acc.raisedAt,
    updatedAt: acc.updatedAt,
    updatedDevice: acc.updatedDevice,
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
