/**
 * The rows of the board projection (change task-board, WP3; design D4
 * table): each source turned into the items it shows today, before
 * placements, the level and the derived values. Pure: the callers in
 * `projection.ts` read the sources, these functions only map them.
 *
 * Identities (design D4): a card `c-<id>` (its short identity), a pledge
 * `pledge:<slug>`, an obligation occurrence `obligation:<slug>@<due>` (the
 * due date of that occurrence), a milestone `milestone:<owner topic
 * id>/<item id>` (the topic that holds the item, not the topic it is shown
 * under after a merge).
 */

import type { TopicFold } from "../topics/index.ts";
import type { BoardCard } from "./fold-types.ts";
import {
  COLUMN_DONE,
  COLUMN_TODO,
  COLUMN_WAITING,
  ENDED_TOPIC_STATUSES,
  STATE_DEFERRED,
  type BoardColumn,
  type ProjectVia,
  type WaitingOn,
} from "./constants.ts";
import type { BoardClaim } from "./fold-types.ts";
import { boardProjectKey } from "./project.ts";
import { MARK_OPEN_CHILDREN } from "./ready.ts";

/** The kinds of item the board shows. */
export type BoardItemKind = "card" | "pledge" | "obligation" | "milestone";

/** The debtor of a projected item: the user owes a pledge, an obligation and a milestone. */
export const PROJECTED_DEBTOR = "user";

/** The mark of a card or milestone whose completion was proposed without the standing to close it. */
export const MARK_LOOKS_DONE = "looks-done";

/** The mark of a card whose field heads disagree (design D3.5). */
export const MARK_CONFLICT = "conflict";

/** One row before the derived values; `createdMs` is its age when known. */
export interface BoardRow {
  readonly identity: string;
  readonly kind: BoardItemKind;
  readonly title: string;
  readonly column: BoardColumn;
  readonly project: string | null;
  readonly projectVia: ProjectVia | null;
  readonly topic: string | null;
  readonly due: string | null;
  readonly waitingFor: string | null;
  readonly waitingOn: WaitingOn | null;
  readonly debtor: string;
  readonly marks: ReadonlyArray<string>;
  readonly claims: ReadonlyArray<BoardClaim>;
  readonly createdMs?: number;
  /** A card's create record's clock counter, for the ready order (`ready.ts`). */
  readonly createdCounter?: number;
}

/** A pledge as the board reads it, from a page or a lane entry. */
export interface PledgeSource {
  readonly slug: string;
  readonly title: string;
  /** Empty when a hand edit broke it. */
  readonly due: string;
  readonly fulfilled: string | null;
  readonly createdMs?: number;
  /** Its evidence quotes, as its own record gives them; read for the vault audience only (WP15). */
  readonly evidence?: ReadonlyArray<string>;
}

/** An obligation as the board reads it, from a page or a lane entry. */
export interface ObligationSource {
  readonly slug: string;
  readonly title: string;
  readonly nextDue: string;
  readonly lastDone: string | null;
  readonly lastDue: string | null;
  readonly createdMs?: number;
}

/** The two windows of the projection, in days (design D14). */
export interface ProjectionWindows {
  /** `board.done_window_days`: a completed item stays in Done this many days after it. */
  readonly doneDays: number;
  /** `board.obligation_lead_days`: an occurrence shows this many days before it is due. */
  readonly leadDays: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

/** `date` shifted by `days` (UTC calendar days). */
export function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The UTC calendar date of a time in ms. */
export function dateOfMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Whether a completion on `doneDate` is still in Done on `today` (the boundary day included). */
export function inDoneWindow(doneDate: string, today: string, windows: ProjectionWindows): boolean {
  return ISO_DATE_RE.test(doneDate) && today <= shiftDate(doneDate, windows.doneDays);
}

function projected(
  identity: string,
  kind: BoardItemKind,
  title: string,
  column: BoardColumn,
  due: string | null,
  extra: Partial<BoardRow> = {},
): BoardRow {
  return {
    identity,
    kind,
    title,
    column,
    project: null,
    projectVia: null,
    topic: null,
    due,
    waitingFor: null,
    waitingOn: null,
    debtor: PROJECTED_DEBTOR,
    marks: [],
    claims: [],
    ...extra,
  };
}

/** An open pledge in To do; a fulfilled one in Done for the window, then gone. */
export function pledgeRows(
  pledges: ReadonlyArray<PledgeSource>,
  today: string,
  windows: ProjectionWindows,
): BoardRow[] {
  const rows: BoardRow[] = [];
  for (const pledge of pledges) {
    const due = ISO_DATE_RE.test(pledge.due) ? pledge.due : null;
    const age = pledge.createdMs !== undefined ? { createdMs: pledge.createdMs } : {};
    if (pledge.fulfilled === null) {
      rows.push(projected(`pledge:${pledge.slug}`, "pledge", pledge.title, COLUMN_TODO, due, age));
    } else if (inDoneWindow(pledge.fulfilled, today, windows)) {
      rows.push(projected(`pledge:${pledge.slug}`, "pledge", pledge.title, COLUMN_DONE, due, age));
    }
  }
  return rows;
}

/**
 * The current occurrence of each obligation in To do from its lead date,
 * and its latest completion in Done for the window under the identity of
 * the occurrence it completed (`last_due`; `last_done` for a page completed
 * before `last_due` was written). An earlier completion is not a row.
 */
export function obligationRows(
  obligations: ReadonlyArray<ObligationSource>,
  today: string,
  windows: ProjectionWindows,
): BoardRow[] {
  const rows: BoardRow[] = [];
  for (const obligation of obligations) {
    const age = obligation.createdMs !== undefined ? { createdMs: obligation.createdMs } : {};
    if (obligation.lastDone !== null && inDoneWindow(obligation.lastDone, today, windows)) {
      const completed = obligation.lastDue ?? obligation.lastDone;
      rows.push(
        projected(
          `obligation:${obligation.slug}@${completed}`,
          "obligation",
          obligation.title,
          COLUMN_DONE,
          completed,
          age,
        ),
      );
    }
    if (
      ISO_DATE_RE.test(obligation.nextDue) &&
      today >= shiftDate(obligation.nextDue, -windows.leadDays)
    ) {
      rows.push(
        projected(
          `obligation:${obligation.slug}@${obligation.nextDue}`,
          "obligation",
          obligation.title,
          COLUMN_TODO,
          obligation.nextDue,
          age,
        ),
      );
    }
  }
  return rows;
}

/** The project key of a topic's scope: `project:<name>` keyed, `null` for `personal` (design D4). */
export function scopeProject(scope: string): string | null {
  if (!scope.startsWith("project:")) return null;
  return boardProjectKey(scope.slice("project:".length));
}

/**
 * The milestones of every topic that is not merged away: an open one in To
 * do (Waiting with the topic's status as its condition when the topic is
 * `waiting` or `blocked`, hidden when it is `on-hold`), a done one in Done
 * for the window; none of a `done` or `closed` topic. `sharedOnly` leaves
 * out a private topic and a private item (the vault audience, design L5).
 */
export function milestoneRows(
  fold: TopicFold,
  today: string,
  windows: ProjectionWindows,
  sharedOnly: boolean,
): BoardRow[] {
  const rows: BoardRow[] = [];
  for (const topic of fold.topics.values()) {
    if (topic.mergedInto !== null) continue;
    if (ENDED_TOPIC_STATUSES.includes(topic.status)) continue;
    if (sharedOnly && topic.private) continue;
    const project = scopeProject(topic.scope);
    for (const item of topic.items) {
      if (item.kind !== "milestone") continue;
      if (sharedOnly && item.private) continue;
      const identity = `milestone:${item.owner}/${item.id}`;
      const base = { project, topic: topic.id, createdMs: item.createdAt };
      if (item.done !== undefined) {
        if (inDoneWindow(dateOfMs(item.done.at), today, windows)) {
          rows.push(projected(identity, "milestone", item.text, COLUMN_DONE, null, base));
        }
        continue;
      }
      if (topic.status === "on-hold") continue;
      const marks = item.doneProposed !== undefined ? [MARK_LOOKS_DONE] : [];
      const waiting = topic.status === "waiting" || topic.status === "blocked";
      rows.push(
        projected(identity, "milestone", item.text, waiting ? COLUMN_WAITING : COLUMN_TODO, null, {
          ...base,
          marks,
          ...(waiting ? { waitingFor: topic.status } : {}),
        }),
      );
    }
  }
  return rows;
}

/**
 * This device's cards: each in its folded column, a deferred one back in
 * the column it had once its date has come (no record written), a card in
 * Done for the window after its last record; a card in a history state is
 * not shown. Its topic is the topic its topic merged into, if any.
 */
export function cardRows(
  cards: Iterable<BoardCard>,
  topics: TopicFold,
  today: string,
  windows: ProjectionWindows,
): BoardRow[] {
  const rows: BoardRow[] = [];
  for (const card of cards) {
    let column: BoardColumn | null = card.column;
    if (card.state === STATE_DEFERRED) {
      column =
        card.deferUntil !== null && card.deferUntil <= today ? (card.before ?? COLUMN_TODO) : null;
    }
    if (column === null) continue;
    if (column === COLUMN_DONE && !inDoneWindow(dateOfMs(card.updatedMs), today, windows)) continue;
    const marks = new Set<string>(card.proposals.map((p) => p.proposal));
    if (card.openChildren.length > 0) marks.add(MARK_OPEN_CHILDREN);
    if (card.conflicts.length > 0) marks.add(MARK_CONFLICT);
    rows.push({
      identity: card.identity,
      kind: "card",
      title: card.title,
      column,
      project: card.project,
      projectVia: card.projectVia,
      topic: card.topic === null ? null : (topics.canonical(card.topic) ?? card.topic),
      due: card.due,
      waitingFor: card.waitingFor,
      waitingOn: card.waitingOn,
      debtor: card.debtor,
      marks: [...marks].toSorted(),
      claims: card.claims,
      createdMs: card.createdMs,
      createdCounter: card.createdCounter,
    });
  }
  return rows;
}
