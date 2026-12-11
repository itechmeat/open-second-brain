/**
 * The listing layer of the pulse board (change pulse-notices, design D6;
 * spec `pulse-board` "Open notices are listed after the asks and the
 * answered items", "News is counted apart from what waits for the owner",
 * "No listing shows a deadline for a notice", "A notice is never stale").
 *
 * Every surface that lists the items of a group takes its order, its
 * counts and its marks from here: the board document of the web page, the
 * Markdown page, the session block and the compact answer of the tool.
 * The functions read the snapshot's items as they are stored, in any
 * order, so a snapshot an earlier release built is listed by this
 * release's rules with no rebuild:
 *
 *  - {@link pulseSections}: the open items that are not notices (the
 *    asks) in number order, then the answered items in number order, then
 *    the open notices by the time of their newest change, newest first
 *    (change pulse-notices, design D9.2; two changed at one instant in
 *    reverse number order), then the closed items, the most recently
 *    closed first;
 *  - {@link pulseReplaces}: the notices an item replaced (design D9.2);
 *  - {@link pulseTally}: what waits for the owner (the open asks), the
 *    news (the open notices), what blocks work and what was closed;
 *  - {@link pulseShownStale} and {@link pulseShownDeadline}: a notice
 *    waits for no agent and carries no deadline, so no listing shows a
 *    stale mark or a date for one, whatever the snapshot holds.
 *
 * The notices are ordered by `updated_at`, the clock of the newest record
 * that changed the item (a raise, an edit, a change that added `replaces`,
 * also a rename or a renumber): an edited old notice moves to the top.
 * An item that holds no `updated_at` is placed as one changed at the
 * start of the board, so a listing of items without it keeps the reverse
 * number order.
 *
 * Pure: it reads no store and no clock, and imports types only.
 */

import { PULSE_LETTERS_PATTERN, type PulseItemKind, type PulseState } from "./constants.ts";
import type { PulseSnapshot, SnapshotReplacedNotice } from "./types.ts";

/** What a listing reads of an item; a snapshot's item holds it. */
export interface PulseListedItem {
  readonly id: string;
  /** The token or the 2.2.0 number the item is shown by. */
  readonly number: string;
  readonly kind: PulseItemKind;
  readonly state: PulseState;
  /** ISO 8601 instant of the winning close while the item is closed. */
  readonly closed_at: string | null;
  /** ISO 8601 instant of the newest effective change of a notice (finding 6); falls back to `updated_at`. */
  readonly notice_changed_at?: string | null;
  /** ISO 8601 instant of the newest change of the item; a snapshot's item holds it. */
  readonly updated_at?: string | null;
  /** The token of the item that replaced it (design D9.2); a snapshot of this release holds it. */
  readonly replaced_by?: string | null;
  /** The notices this item replaced, frozen at replacement time (design D9.1, D9.2). */
  readonly replaces?: ReadonlyArray<SnapshotReplacedNotice>;
}

/** The clock that orders open notices (effective change, falling back to `updated_at`). */
const changedAt = (item: PulseListedItem): number => {
  const raw = typeof item.notice_changed_at === "string" ? item.notice_changed_at : item.updated_at;
  if (typeof raw !== "string") return -1;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : -1;
};

/** Newest change first; two changed at one instant in reverse number order. */
export function comparePulseNews(a: PulseListedItem, b: PulseListedItem): number {
  return changedAt(b) - changedAt(a) || comparePulseListed(b, a);
}

/** The items of one group by the section each is listed in, each section in its order. */
export interface PulseSections<T> {
  /** Open questions, approvals and actions, in number order: what waits for the owner. */
  readonly asks: ReadonlyArray<T>;
  /** Answered items of every kind, in number order: they wait for an agent. */
  readonly answered: ReadonlyArray<T>;
  /** Open notices, the most recently changed first. */
  readonly news: ReadonlyArray<T>;
  /** Done and withdrawn items, the most recently closed first. */
  readonly closed: ReadonlyArray<T>;
}

/** The counts every surface shows (design D6). */
export interface PulseTally {
  /** Open items that are not notices. */
  readonly waiting: number;
  /** Open notices. */
  readonly news: number;
  /** Open and answered items whose agent stopped. */
  readonly blocking: number;
  /** Closed items still on the board. */
  readonly closed: number;
}

/** A token: a project's letters (or `q`) and its number. */
const TOKEN_RE = new RegExp(`^(?:q|${PULSE_LETTERS_PATTERN})([1-9][0-9]{0,8})$`);
/** A 2.2.0 number: `12`, or `2.1` under a later slot. */
const NUMBER_RE = /^([1-9][0-9]{0,8})(?:\.([1-9][0-9]{0,8}))?$/;

/** The place of a shown number in number order: 2.2.0 numbers by slot and number, then tokens by number. */
function placeOf(number: string): readonly [form: number, slot: number, n: number] {
  const legacy = NUMBER_RE.exec(number);
  if (legacy !== null) {
    return legacy[2] === undefined
      ? [0, 1, Number(legacy[1])]
      : [0, Number(legacy[1]), Number(legacy[2])];
  }
  const token = TOKEN_RE.exec(number);
  if (token !== null) return [1, 0, Number(token[1])];
  // No number of the board: after every item that has one.
  return [2, 0, 0];
}

/**
 * Number order of two listed items, the fold's (`compareBoardItems`):
 * 2.2.0 numbers first, by slot, then by number; then tokens by number; two
 * items shown by one number by id, so the order is total.
 */
export function comparePulseListed(a: PulseListedItem, b: PulseListedItem): number {
  const pa = placeOf(a.number);
  const pb = placeOf(b.number);
  for (let i = 0; i < pa.length; i += 1) {
    if (pa[i] !== pb[i]) return pa[i]! - pb[i]!;
  }
  if (a.number !== b.number) return a.number < b.number ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

const isClosed = (item: PulseListedItem): boolean =>
  item.state === "done" || item.state === "withdrawn";

/** The sections of a group's `items`, whatever order they are stored in. */
export function pulseSections<T extends PulseListedItem>(
  items: ReadonlyArray<T>,
): PulseSections<T> {
  const open = items.filter((item) => item.state === "open");
  return {
    asks: open.filter((item) => item.kind !== "notice").toSorted(comparePulseListed),
    answered: items.filter((item) => item.state === "answered").toSorted(comparePulseListed),
    news: open.filter((item) => item.kind === "notice").toSorted(comparePulseNews),
    closed: items.filter(isClosed).toSorted((a, b) => {
      const ca = a.closed_at ?? "";
      const cb = b.closed_at ?? "";
      if (ca !== cb) return ca < cb ? 1 : -1;
      return comparePulseListed(a, b);
    }),
  };
}

/** The live items of a group as every listing orders them: the asks, the answered items, the news. */
export function pulseLiveItems<T extends PulseListedItem>(items: ReadonlyArray<T>): T[] {
  const sections = pulseSections(items);
  return [...sections.asks, ...sections.answered, ...sections.news];
}

/** The tally of `snapshot`: its fields are counted from its items, so one an earlier release built is counted the same way. */
export function pulseTally(snapshot: Pick<PulseSnapshot, "groups">): PulseTally {
  let waiting = 0;
  let news = 0;
  let blocking = 0;
  let closed = 0;
  for (const group of snapshot.groups) {
    for (const item of group.items) {
      if (item.state === "open") {
        if (item.kind === "notice") news += 1;
        else waiting += 1;
      }
      if ((item.state === "open" || item.state === "answered") && item.waiting === "blocked")
        blocking += 1;
      if (isClosed(item)) closed += 1;
    }
  }
  return { waiting, news, blocking, closed };
}

/** The stale mark a listing shows for an item: never one for a notice, whatever the snapshot holds. */
export const pulseShownStale = (item: {
  readonly kind: PulseItemKind;
  readonly stale: boolean;
}): boolean => item.kind !== "notice" && item.stale;

/** The deadline a listing shows for an item: none for a notice, whatever its records hold. */
export const pulseShownDeadline = (item: {
  readonly kind: PulseItemKind;
  readonly deadline: string | null;
}): string | null => (item.kind === "notice" ? null : item.deadline);

/** One notice an item replaced, as the board document shows it (design D9.2). */
export interface PulseReplacedNotice {
  /** Its current token while on the board, else `token_at` from replacement time. */
  readonly token: string;
  /** Its frozen summary as it stood when replaced. */
  readonly summary: string;
  /** Its frozen details as they stood when replaced; `null` when it held none. */
  readonly details: string | null;
  /** ISO 8601 instant of the replacement. */
  readonly replaced_at: string;
}

/**
 * The notices `successor` replaced, in the order its records name them,
 * with their frozen texts. Resolves each predecessor's current token from
 * `items` when it is still on the board and falls back to `token_at` when
 * it has left the board.
 */
export function pulseReplaces(
  items: ReadonlyArray<Pick<PulseListedItem, "id" | "number">>,
  successor: Pick<PulseListedItem, "replaces">,
): PulseReplacedNotice[] {
  const byId = new Map(items.map((item) => [item.id, item.number] as const));
  return (successor.replaces ?? []).map((entry) => ({
    token: byId.get(entry.item) ?? entry.token_at,
    summary: entry.summary,
    details: entry.details,
    replaced_at: entry.replaced_at,
  }));
}
