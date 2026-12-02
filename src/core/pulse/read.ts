/**
 * The answers of the pulse board (design D8): the compact listing of a
 * group, the replies waiting for an agent, and full items read by
 * spelling.
 *
 * Compact listings come from the snapshot, so a write and a read answer
 * from what the refresh built; a full item comes from the fold, since it
 * may be archived or displaced and the snapshot holds the board only. An
 * item a read names is shown by the number the resolver names it by.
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
import type { FoldedItem, PulseFold } from "./fold.ts";
import { cutText, isoOf } from "./format.ts";
import { orderPulseGroups } from "./group-order.ts";
import { buildSpellingIndex, resolveSpelling } from "./resolver.ts";
import type { SnapshotGroup, SnapshotItem, SnapshotLines } from "./types.ts";

/** One item in a compact listing. */
export interface CompactItem {
  /** The token the board shows it by (design D1, D5). */
  readonly token: string;
  /** Whether its number is changing: another item holds the number it claimed (design D2). */
  readonly displaced: boolean;
  /** The token it was shown by before its renumber, while the seven-day mark stands; else `null`. */
  readonly was: string | null;
  readonly kind: PulseItemKind;
  readonly state: PulseState;
  readonly waiting: PulseWaiting | null;
  readonly summary: string;
  readonly agent: string;
  readonly deadline: string | null;
  readonly stale: boolean;
}

/** One block of work lines in compact form (design D11). */
export interface CompactSession {
  /** The agent's name while the group shows two blocks or more; else `null`. */
  readonly label: string | null;
  /** The first six characters of the session stamp when two labels match; else `null`. */
  readonly tag: string | null;
  readonly lines: SnapshotLines;
}

/** A group in compact form. */
export interface CompactBoard {
  /**
   * The caller's own block of work lines when the group shows one, else
   * the most recently active block, else none (design D11).
   */
  readonly lines: SnapshotLines;
  /** The blocks of work lines the group shows, the most recently active first. */
  readonly sessions: ReadonlyArray<CompactSession>;
  /** The live blocks beyond the ones shown. */
  readonly more_sessions: number;
  readonly items: ReadonlyArray<CompactItem>;
  /** Open and answered items beyond the listed ones. */
  readonly more: number;
}

/** An owner answer an agent has not picked up. */
export interface PulseReply {
  readonly token: string;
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

/** A full item, as a read by tokens answers it. */
export interface FullItem {
  /** The item's immutable id, which an answer of a listed choice names (design D2). */
  readonly id: string;
  readonly token: string;
  /** The spellings it was shown by before and still answers to (design D3, D5). */
  readonly former_tokens: ReadonlyArray<string>;
  readonly displaced: boolean;
  /** The token it was shown by before its renumber, while the seven-day mark stands; else `null`. */
  readonly was: string | null;
  readonly project: string;
  /**
   * The display name of its project (change pulse-project-names, design
   * D6); `null` when none is set, for a 2.2.0 group and outside projects.
   */
  readonly project_name: string | null;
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

// Kept here for the modules that import them from the reads.
export { cutText, isoOf };

export const EMPTY_LINES: SnapshotLines = Object.freeze({ now: null, recent: [], next: [] });

const openOrAnswered = (item: SnapshotItem): boolean =>
  item.state === "open" || item.state === "answered";

/**
 * The compact board of `group` (open and answered items, at most 15, in
 * board order), with the block of work lines of the caller's `session`
 * as its `lines` when the group shows it.
 */
export function compactBoard(
  group: SnapshotGroup | undefined,
  session: string | null = null,
): CompactBoard {
  if (group === undefined)
    return { lines: EMPTY_LINES, sessions: [], more_sessions: 0, items: [], more: 0 };
  const listed = group.items.filter(openOrAnswered);
  const own = session === null ? undefined : group.sessions.find((b) => b.session === session);
  return {
    lines: (own ?? group.sessions[0])?.lines ?? EMPTY_LINES,
    sessions: group.sessions.map((b) => ({ label: b.label, tag: b.tag, lines: b.lines })),
    more_sessions: group.more_sessions,
    items: listed.slice(0, PULSE_COMPACT_ITEMS).map((item) => ({
      token: item.number,
      displaced: item.displaced,
      was: item.was,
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
      token: item.number,
      answer: cutText(newest.text, PULSE_REPLY_CHARS),
      answered_at: newest.at,
    });
  }
  return replies;
}

/**
 * The full read of a folded item, named by `number`: the token the one
 * resolver shows it by, never the `n@device` form of a displaced item,
 * which is an input spelling only (design D5).
 */
export function fullItem(item: FoldedItem, number: string, projectName: string | null): FullItem {
  return {
    id: item.id,
    token: number,
    former_tokens: item.formerNumbers,
    displaced: item.displaced,
    was: item.was,
    project: item.project,
    project_name: projectName,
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

/** What a read by spellings answers: the items, and the spellings naming nothing. */
export interface ItemsBySpellings {
  /** Every item the spellings name, each once, archived and displaced ones included. */
  readonly items: ReadonlyArray<FullItem>;
  /** The spellings that name no item, as given. */
  readonly unknown: ReadonlyArray<string>;
  /** Each spelling that names several items, with their ids in record order; none selects one. */
  readonly several: ReadonlyArray<{
    readonly spelling: string;
    readonly items: ReadonlyArray<string>;
  }>;
}

/**
 * The place of every item on the board in the page's order (design D7.2,
 * D7.6): the groups in the owner's order (change pulse-project-order,
 * D2), else the fold's with the group of outside projects last, and
 * inside a group its items in board order (open, answered, closed). An
 * archived item has no place.
 */
function boardPlaces(
  fold: PulseFold,
  order: ReadonlyArray<string> | null | undefined,
): ReadonlyMap<string, number> {
  const ordered = orderPulseGroups([...fold.groups.values()], order);
  const places = new Map<string, number>();
  for (const group of ordered) for (const item of group.items) places.set(item.id, places.size);
  return places;
}

/**
 * The full items `spellings` name, through the one resolver (design
 * D5.3): a spelling that names several items lists them all, each with
 * its current number, never `n@device` (the rule the hook's list follows).
 * The items come in the page's order (design D7.6), the same sections as
 * the page and the session block; archived items, which are on no page,
 * after them in the order the spellings name them.
 */
export function itemsBySpellings(
  fold: PulseFold,
  spellings: ReadonlyArray<string>,
  order?: ReadonlyArray<string> | null,
  names: ReadonlyMap<string, string> = new Map(),
): ItemsBySpellings {
  const index = buildSpellingIndex(fold);
  const named: Array<{ readonly id: string; readonly number: string }> = [];
  const seen = new Set<string>();
  const unknown: string[] = [];
  const several: Array<{ readonly spelling: string; readonly items: ReadonlyArray<string> }> = [];
  for (const spelling of spellings) {
    const found = resolveSpelling(spelling, index);
    if (found.kind === "unknown") unknown.push(spelling);
    if (found.kind === "several") several.push({ spelling, items: found.items.map((e) => e.item) });
    for (const entry of found.items) {
      if (seen.has(entry.item)) continue;
      seen.add(entry.item);
      named.push({ id: entry.item, number: entry.number });
    }
  }
  const places = boardPlaces(fold, order);
  const place = (id: string): number => places.get(id) ?? Number.POSITIVE_INFINITY;
  // A stable sort: archived items keep the order the spellings named them in.
  const items = named
    .toSorted((a, b) => place(a.id) - place(b.id) || 0)
    .map((n) => {
      const item = fold.items.get(n.id)!;
      // A display name is a project's: a 2.2.0 group and outside projects have none.
      const name = fold.projects.has(item.project) ? (names.get(item.project) ?? null) : null;
      return fullItem(item, n.number, name);
    });
  return { items, unknown, several };
}
