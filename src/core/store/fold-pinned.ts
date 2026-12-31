/**
 * The folds of the pinned notes: the one an earlier version shared among
 * all agents of the user, and that of each project. They stand in one file
 * because whatever folds one folds the other.
 *
 * ## The shared note
 *
 * The pinned context fold (design D4, task 1.6): the current-task
 * scratchpad every agent of the user shares, computed from its records.
 *
 * Input records (usually in the `events` stream):
 *
 *  - `pinned-set` `{ authority, content }`: replaces the whole pinned
 *    context with `content` (a string). An append is written as a set of
 *    the full new text, so the record says exactly what the writer saw.
 *  - `pinned-clear` `{ authority }`: a tombstone; the context is empty.
 *
 * Pinned context is one register, resolved by authority, then clock.
 * When agents on two machines replace it at nearly the same time, every
 * machine shows the replacement with the later clock; the other stays in
 * the history and can still be read from there.
 *
 * ## The notes of the projects
 *
 * The fold of the project notes (change lighter-faster-context, design D14):
 * the pinned note of the current task, kept with the project it belongs to.
 *
 * Input records (in the `events` stream):
 *
 *  - `pinned-project-set` `{ authority, project, origin, content, expires_at }`:
 *    replaces the whole note. An append is written as a set of the full new
 *    text, as for the shared note.
 *  - `pinned-project-clear` `{ authority, project, origin }`: a tombstone.
 *
 * One register per project and origin, resolved by authority, then clock.
 * `origin` keeps two projects of one name apart (`projectOriginOf`): a hash,
 * or `null` where a link declares the identity. The comparison is strict: a
 * note without an origin is not the one of a project that has one.
 *
 * The end date is data: the fold never reads a clock, so machines whose
 * clocks stand on both sides of it fold the same state. The fold gives the
 * winner and what would follow it once it ended ({@link PinnedProjectNote.succession});
 * every reader asks {@link noteInForce} which of them holds now, over every
 * register of the note it reads ({@link noteOver}).
 */

import {
  PINNED_CLEAR_KIND,
  PINNED_PROJECT_CLEAR_KIND,
  PINNED_PROJECT_SET_KIND,
  PINNED_SET_KIND,
  type Authority,
} from "./constants.ts";
import type { StorePartition, StoreRecord } from "../store-engine/index.ts";
import { compareRecords, prepareRecords } from "../store-engine/index.ts";
import {
  authorityRank,
  recordAuthority,
  RegisterSet,
  TOMBSTONE,
  type RegisterEntry,
  type RejectedRecord,
} from "./fold.ts";

export interface PinnedFold {
  /** The current content; `null` when nothing was pinned or a clear won. */
  readonly content: string | null;
  /** Whether a clear won. */
  readonly cleared: boolean;
  /** Id of the winning record, or `null` when there are no pinned records. */
  readonly winner: string | null;
  /** Every applied pinned record in fold order, the winner included. */
  readonly history: ReadonlyArray<RegisterEntry<string>>;
  readonly rejected: ReadonlyArray<RejectedRecord>;
}

const KEY = "pinned";

function rejection(record: StoreRecord): string | null {
  if (recordAuthority(record) === null) return "missing or invalid authority";
  if (record.kind === PINNED_SET_KIND && typeof record.body["content"] !== "string") {
    return "content must be a string";
  }
  return null;
}

/** Fold pinned context records (any order, duplicates allowed). */
export function foldPinned(input: Iterable<StoreRecord>): PinnedFold {
  const { records } = prepareRecords(input);
  const register = new RegisterSet<string>();
  const rejected: RejectedRecord[] = [];
  for (const record of records) {
    if (record.kind !== PINNED_SET_KIND && record.kind !== PINNED_CLEAR_KIND) continue;
    const reason = rejection(record);
    if (reason !== null) {
      rejected.push({ id: record.id, kind: record.kind, reason });
      continue;
    }
    const authority = recordAuthority(record)!;
    const value =
      record.kind === PINNED_CLEAR_KIND ? TOMBSTONE : (record.body["content"] as string);
    register.offer(KEY, { record, authority, value });
  }
  const state = register.get(KEY);
  return {
    content: state?.value ?? null,
    cleared: state?.removed ?? false,
    winner: state?.winner.record.id ?? null,
    history: state?.history ?? [],
    rejected,
  };
}

/** The resolved pinned state as plain JSON, for the state digest. */
export function pinnedFingerprint(fold: PinnedFold): unknown {
  return {
    content: fold.content,
    cleared: fold.cleared,
    winner: fold.winner,
    rejected: fold.rejected.map((r) => r.id),
  };
}

/** What a note belongs to, beside its partition. */
export interface PinnedProjectKey {
  /** The project's key. */
  readonly project: string;
  /** The hash of the project's origin, or `null` for a linked or a named project. */
  readonly origin: string | null;
}

/** The text of a note and when it ends. */
export interface PinnedProjectText {
  readonly content: string;
  readonly expiresAt: string;
}

/** One project's note as its register resolves. */
export interface PinnedProjectNote extends PinnedProjectKey {
  /** The current text; `null` when a clear won. */
  readonly content: string | null;
  /** When the text ends (ISO 8601); `null` when a clear won. */
  readonly expiresAt: string | null;
  /** Whether a clear won. */
  readonly cleared: boolean;
  readonly authority: Authority;
  /** Id of the winning record. */
  readonly winner: string;
  /**
   * The winner, then what follows each one once it has ended: the best record
   * (authority, then clock) among those later than it, a clear like any other.
   */
  readonly succession: ReadonlyArray<RegisterEntry<PinnedProjectText>>;
  /** Every applied record of this note in fold order, the winner included. */
  readonly history: ReadonlyArray<RegisterEntry<PinnedProjectText>>;
}

/** What a reader asks {@link noteInForce} about. */
export type NoteRow = Pick<PinnedProjectNote, "succession">;

/** What holds of a note at one time. */
export interface NoteInForce {
  /** The text and its end; `null` when it was cleared and nothing came after. */
  readonly text: PinnedProjectText | null;
  /** Whether nothing holds: that text has ended, or was cleared. */
  readonly ended: boolean;
  readonly authority: Authority;
  /** Id of its record. */
  readonly winner: string;
}

export interface PinnedProjectsFold {
  /** The notes in the order of their keys. */
  readonly notes: ReadonlyArray<PinnedProjectNote>;
  /** The note of one project, a cleared one included. */
  note(project: string, origin: string | null): PinnedProjectNote | undefined;
  readonly rejected: ReadonlyArray<RejectedRecord>;
}

/** The kinds this fold reads. */
export const PINNED_PROJECT_KINDS: ReadonlySet<string> = new Set([
  PINNED_PROJECT_SET_KIND,
  PINNED_PROJECT_CLEAR_KIND,
]);

const ORIGIN_RE = /^[0-9a-f]{64}$/;
const ISO_TIME_RE = /^\d{4}-\d{2}-\d{2}T/;

const registerKey = (project: string, origin: string | null): string =>
  JSON.stringify([project, origin]);

/** Whose note a record is, or `null` when it does not say. */
export function pinnedProjectKeyOf(record: Pick<StoreRecord, "body">): PinnedProjectKey | null {
  const { project, origin } = record.body;
  if (typeof project !== "string" || project === "") return null;
  if (origin !== null && !(typeof origin === "string" && ORIGIN_RE.test(origin))) return null;
  return { project, origin };
}

function projectRejection(record: StoreRecord): string | null {
  if (recordAuthority(record) === null) return "missing or invalid authority";
  if (pinnedProjectKeyOf(record) === null) return "missing or invalid project or origin";
  if (record.kind === PINNED_PROJECT_CLEAR_KIND) return null;
  const { content, expires_at: end } = record.body;
  if (typeof content !== "string") return "content must be a string";
  if (typeof end !== "string" || !ISO_TIME_RE.test(end) || Number.isNaN(Date.parse(end))) {
    return "expires_at must be an ISO 8601 time";
  }
  return null;
}

type Texts = ReadonlyArray<RegisterEntry<PinnedProjectText>>;

/**
 * The row {@link PinnedProjectNote.succession} describes, from the records of
 * one register in fold order, or of several, the one read first leading. The
 * best record is the one of the highest authority; among those, the latest of
 * the first register that holds one. Only what is later than it follows it.
 */
function successionOf(...registers: ReadonlyArray<Texts>): RegisterEntry<PinnedProjectText>[] {
  const row: RegisterEntry<PinnedProjectText>[] = [];
  for (let left = registers; ;) {
    const rank = left
      .flat()
      .reduce((top, { authority }) => Math.max(top, authorityRank(authority)), -1);
    const best = left
      .map((texts) => texts.findLast(({ authority }) => authorityRank(authority) === rank))
      .find((entry) => entry !== undefined);
    if (best === undefined) return row;
    row.push(best);
    left = left.map((texts) =>
      texts.filter(({ record }) => compareRecords(record, best.record) > 0),
    );
  }
}

/** Fold project note records (any order, duplicates allowed). */
export function foldPinnedProjects(input: Iterable<StoreRecord>): PinnedProjectsFold {
  const { records } = prepareRecords(input);
  const registers = new RegisterSet<PinnedProjectText>();
  const owners = new Map<string, PinnedProjectKey>();
  const rejected: RejectedRecord[] = [];
  for (const record of records) {
    if (!PINNED_PROJECT_KINDS.has(record.kind)) continue;
    const reason = projectRejection(record);
    if (reason !== null) {
      rejected.push({ id: record.id, kind: record.kind, reason });
      continue;
    }
    const owner = pinnedProjectKeyOf(record)!;
    const key = registerKey(owner.project, owner.origin);
    owners.set(key, owner);
    registers.offer(key, {
      record,
      authority: recordAuthority(record)!,
      value:
        record.kind === PINNED_PROJECT_CLEAR_KIND
          ? TOMBSTONE
          : {
              content: record.body["content"] as string,
              expiresAt: record.body["expires_at"] as string,
            },
    });
  }
  const byKey = new Map<string, PinnedProjectNote>();
  for (const key of registers.keys()) {
    const state = registers.get(key)!;
    byKey.set(key, {
      ...owners.get(key)!,
      content: state.value?.content ?? null,
      expiresAt: state.value?.expiresAt ?? null,
      cleared: state.removed,
      authority: state.winner.authority,
      winner: state.winner.record.id,
      succession: successionOf(state.history),
      history: state.history,
    });
  }
  return {
    notes: [...byKey.values()],
    note: (project, origin) => byKey.get(registerKey(project, origin)),
    rejected,
  };
}

/**
 * One note over the registers of it a machine reads, the one it reads first
 * leading among notes of one authority: a note of higher authority holds
 * whichever register it stands in, and one that was passed over never comes
 * back. A register that holds none of the note is left out.
 */
export const noteOver = (registers: ReadonlyArray<PinnedProjectNote | undefined>): NoteRow => ({
  succession: successionOf(...registers.map((note) => note?.history ?? [])),
});

/**
 * What holds of a note by the reader's clock: the first of its succession that
 * has not ended. A clear removes what was there and holds nothing back that
 * came after it. When nothing holds, it is the one that ended last since the
 * last clear, or that clear.
 */
export function noteInForce({ succession }: NoteRow, now: number = Date.now()): NoteInForce {
  let last: (NoteInForce & { readonly end: number }) | null = null;
  for (const { record, authority, value } of succession) {
    const held = { authority, winner: record.id };
    if (value === TOMBSTONE) {
      last = { ...held, text: null, ended: true, end: Number.NEGATIVE_INFINITY };
      continue;
    }
    const end = Date.parse(value.expiresAt);
    if (end > now) return { ...held, text: value, ended: false };
    if (last === null || end > last.end) last = { ...held, text: value, ended: true, end };
  }
  const { end: _end, ...ended } = last!;
  return ended;
}

/** The notes of the projects by the partition that keeps them. */
export class ProjectNotes extends Map<StorePartition, PinnedProjectsFold> {
  /**
   * The partitions of which the read these notes come from may have missed a
   * record of a note: a shard could not be read, or a body has not arrived.
   * It stands beside the notes so that nobody asks a second read about the first.
   */
  readonly missed = new Set<StorePartition>();

  /**
   * What holds of the note `key` over the registers of it in `partitions`, the
   * one read first leading, and in which it stands; `null` when none has one.
   * With `strongest`, what will hold of it among the texts of no higher authority.
   */
  held(
    partitions: ReadonlyArray<StorePartition>,
    { project, origin }: PinnedProjectKey,
    strongest: Authority = "human",
  ): { readonly partition: StorePartition; readonly current: NoteInForce } | null {
    const noteOf = (partition: StorePartition) => this.get(partition)?.note(project, origin);
    const succession = noteOver(partitions.map(noteOf)).succession.filter(
      ({ authority }) => authorityRank(authority) <= authorityRank(strongest),
    );
    if (succession.length === 0) return null;
    const current = noteInForce({ succession });
    const isIts = ({ record }: { readonly record: StoreRecord }) => record.id === current.winner;
    const partition = partitions.find((one) => noteOf(one)?.history.some(isIts) === true)!;
    return { partition, current };
  }
}

/** The resolved notes as plain JSON, for the state digest. */
export function pinnedProjectsFingerprint(fold: PinnedProjectsFold): unknown {
  return {
    notes: fold.notes.map(({ project, origin, content, expiresAt, cleared, winner }) => ({
      project,
      origin,
      content,
      expires_at: expiresAt,
      cleared,
      winner,
    })),
    rejected: fold.rejected.map((r) => r.id),
  };
}
