/**
 * The answers of the pulse board (design D8): the compact listing of a
 * group, the replies waiting for an agent, and a full item read by number.
 *
 * Compact listings come from the snapshot, so a write and a read answer
 * from what the refresh built; a full item comes from the fold, since it
 * may be archived or displaced and the snapshot holds the board only.
 */

import {
  PULSE_COMPACT_ITEMS,
  PULSE_COMPACT_SUMMARY,
  PULSE_REPLY_CHARS,
  type PulseAuthority,
  type PulseItemKind,
  type PulseState,
  type PulseWaiting,
} from "./constants.ts";
import type { FoldedItem } from "./fold.ts";
import type { SnapshotGroup, SnapshotItem, SnapshotLines } from "./types.ts";

/** One item in a compact listing. */
export interface CompactItem {
  readonly number: string;
  readonly kind: PulseItemKind;
  readonly state: PulseState;
  readonly waiting: PulseWaiting | null;
  readonly summary: string;
  readonly agent: string;
  readonly deadline: string | null;
  readonly stale: boolean;
}

/** A group in compact form. */
export interface CompactBoard {
  readonly lines: SnapshotLines;
  readonly items: ReadonlyArray<CompactItem>;
  /** Open and answered items beyond the listed ones. */
  readonly more: number;
}

/** An owner answer an agent has not picked up. */
export interface PulseReply {
  readonly number: string;
  readonly answer: string;
  readonly answered_at: string;
}

/** One answer of a full item. */
export interface FullAnswer {
  readonly round: number;
  readonly text: string;
  readonly authority: PulseAuthority;
  readonly at: string;
}

/** A full item, as a read by number answers it. */
export interface FullItem {
  readonly number: string;
  readonly former_numbers: ReadonlyArray<string>;
  readonly displaced: boolean;
  readonly project: string;
  readonly kind: PulseItemKind;
  readonly state: PulseState;
  readonly round: number;
  readonly waiting: PulseWaiting | null;
  readonly meanwhile: string | null;
  readonly deadline: string | null;
  readonly summary: string;
  readonly details: string | null;
  readonly key: string | null;
  readonly agent: string;
  readonly device: string;
  readonly session: string | null;
  readonly raised_at: string;
  readonly updated_at: string;
  readonly stale: boolean;
  readonly archived: boolean;
  readonly keep_until: string | null;
  readonly checkpoint: string | null;
  readonly answers: ReadonlyArray<FullAnswer>;
}

export const EMPTY_LINES: SnapshotLines = Object.freeze({ now: null, recent: [], next: [] });

/** An ISO 8601 UTC instant of epoch milliseconds. */
export const isoOf = (ms: number): string => new Date(ms).toISOString();

/** `text` cut to at most `max` code points, the cut marked with an ellipsis. */
export function cutText(text: string, max: number): string {
  const points = [...text];
  return points.length <= max ? text : `${points.slice(0, max - 1).join("")}…`;
}

const openOrAnswered = (item: SnapshotItem): boolean =>
  item.state === "open" || item.state === "answered";

/** The compact board of `group` (open and answered items, at most 15, in board order). */
export function compactBoard(group: SnapshotGroup | undefined): CompactBoard {
  if (group === undefined) return { lines: EMPTY_LINES, items: [], more: 0 };
  const listed = group.items.filter(openOrAnswered);
  return {
    lines: group.lines,
    items: listed.slice(0, PULSE_COMPACT_ITEMS).map((item) => ({
      number: item.number,
      kind: item.kind,
      state: item.state,
      waiting: item.waiting,
      summary: cutText(item.summary, PULSE_COMPACT_SUMMARY),
      agent: item.agent,
      deadline: item.deadline,
      stale: item.stale,
    })),
    more: Math.max(0, listed.length - PULSE_COMPACT_ITEMS),
  };
}

/** The newest owner answer of the current round of each answered item of `group`. */
export function repliesOf(group: SnapshotGroup | undefined): PulseReply[] {
  const replies: PulseReply[] = [];
  for (const item of group?.items ?? []) {
    if (item.state !== "answered") continue;
    const newest = item.answers.findLast((a) => a.authority === "human");
    if (newest === undefined) continue;
    replies.push({
      number: item.number,
      answer: cutText(newest.text, PULSE_REPLY_CHARS),
      answered_at: newest.at,
    });
  }
  return replies;
}

/** The full read of a folded item. */
export function fullItem(item: FoldedItem): FullItem {
  return {
    number: item.number,
    former_numbers: item.formerNumbers,
    displaced: item.displaced,
    project: item.project,
    kind: item.fields.kind,
    state: item.state,
    round: item.round,
    waiting: item.fields.waiting,
    meanwhile: item.fields.meanwhile,
    deadline: item.fields.deadline,
    summary: item.fields.summary,
    details: item.fields.details,
    key: item.key,
    agent: item.agent,
    device: item.device,
    session: item.session,
    raised_at: isoOf(item.raisedAt),
    updated_at: isoOf(item.updatedAt),
    stale: item.stale,
    archived: item.archived,
    keep_until: item.close?.keepUntil ?? null,
    checkpoint: item.close?.checkpoint ?? null,
    answers: item.answers.map((a) => ({
      round: a.round,
      text: a.text,
      authority: a.authority,
      at: isoOf(a.at),
    })),
  };
}
