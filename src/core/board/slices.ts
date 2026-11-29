/**
 * The ready-made slices of the board (change task-board, WP5; design D9.3,
 * D26 `selectSlice`; spec board-views "What should I do next", "Ready-made
 * slices").
 *
 * Pure: every slice is computed from the one projection of a read (its
 * items, in column and ready order) and, for what the projection does not
 * show, from the fold of the same read: a card's history for `changed`, a
 * card's last record for the quiet rule, and a card that ended in a
 * history state with a conflict for `stuck`. Nothing here reads a store.
 *
 * A card is quiet in `stuck` when it has no record for `board.quiet_days`,
 * or while the dream's quiet question on it is pending (an open `quiet`
 * proposal, which is itself the card's last record): the stuck slice is
 * the command the digest and the notices name for the quiet questions
 * they do not list (task-board, lead ruling on the report of WP12, item 3a).
 */

import { compareCodeUnits } from "../store/compare.ts";
import {
  COLUMN_DONE,
  COLUMN_INBOX,
  COLUMN_WAITING,
  STATE_DEFERRED,
  type BoardColumn,
} from "./constants.ts";
import { quietQuestionOpen } from "./fold.ts";
import type { BoardCard, BoardFold } from "./fold-types.ts";
import type { BoardAnswer, BoardItem, BoardLevel } from "./projection.ts";
import { sameProject } from "./project.ts";
import { isProjectedIdentity } from "./records.ts";

/** The slices of `show`, `open` and `export` (design D9.1). */
export const BOARD_SLICES = Object.freeze([
  "board",
  "next",
  "owed",
  "waiting-on-me",
  "stuck",
  "changed",
  COLUMN_DONE,
] as const);
export type BoardSlice = (typeof BOARD_SLICES)[number];

/** How many ready items `next` gives. */
export const NEXT_COUNT = 5;
/** How far back `changed` looks, in days. */
export const CHANGED_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/** What a slice is computed from: the projection, the fold of the same read and the settings. */
export interface SliceSource {
  readonly board: BoardAnswer;
  readonly fold: BoardFold;
  readonly now: Date;
  /** `board.quiet_days`. */
  readonly quietDays: number;
  /** The counterparties of each open pledge, by identity. */
  readonly counterparties: ReadonlyMap<string, ReadonlyArray<string>>;
}

/** One item of a slice: the projected item, or a card the projection does not show. */
export interface SliceItem {
  readonly identity: string;
  readonly kind: BoardItem["kind"];
  readonly title: string;
  /** The column; `null` for a card in a history state. */
  readonly column: BoardColumn | null;
  /** The card's history state when it has left the board, else the column. */
  readonly state: string;
  readonly due: string | null;
  readonly overdue: boolean;
  readonly waitingFor: string | null;
  readonly waitingOn: string | null;
  readonly project: string | null;
  readonly topic: string | null;
  readonly debtor: string;
  readonly marks: ReadonlyArray<string>;
  readonly claims: BoardItem["claims"];
  /** The deadline collision note of the item ("also due that day"), as the board shows it. */
  readonly conflict: BoardItem["conflict"];
  /** Why the item is in the slice (`stuck`): `waiting`, `quiet`, `overdue`, `conflict`. */
  readonly reasons: ReadonlyArray<string>;
  /** What changed (`changed`): `opened`, `moved`, `closed`, `completed`. */
  readonly change?: string;
  readonly atMs?: number;
}

/** A group of `owed`: whom a pledge is owed to, or who owes a card. */
export interface OwedGroup {
  readonly identities: ReadonlyArray<string>;
}

export interface SliceAnswer {
  readonly slice: BoardSlice;
  readonly level: BoardLevel;
  readonly computedAt: string;
  readonly items: ReadonlyArray<SliceItem>;
  /** `owed` only: the open pledges by counterparty. */
  readonly pledges?: ReadonlyArray<OwedGroup & { readonly counterparty: string }>;
  /** `owed` only: the open cards by debtor. */
  readonly cards?: ReadonlyArray<OwedGroup & { readonly debtor: string }>;
}

/** The counterparty a pledge without one is listed under. */
export const NO_COUNTERPARTY = "no counterparty";

function itemOf(item: BoardItem, reasons: ReadonlyArray<string> = []): SliceItem {
  const { ready: _ready, projectVia: _via, ...shown } = item;
  return { ...shown, state: item.column, reasons };
}

function cardItem(card: BoardCard, reasons: ReadonlyArray<string> = []): SliceItem {
  return {
    identity: card.identity,
    kind: "card",
    title: card.title,
    column: card.column,
    state: card.state,
    due: card.due,
    overdue: false,
    waitingFor: card.waitingFor,
    waitingOn: card.waitingOn,
    project: card.project,
    topic: card.topic,
    debtor: card.debtor,
    marks: [],
    claims: card.claims,
    conflict: null,
    reasons,
  };
}

/** Whether a card of the fold is on `level` (the projection's rule for cards). */
function cardOnLevel(
  card: BoardCard,
  level: BoardLevel,
  canonical: (id: string) => string,
): boolean {
  switch (level.kind) {
    case "common":
      return true;
    case "project":
      return card.project !== null && sameProject(card.project, level.key);
    case "no-project":
      return card.project === null;
    case "topic":
      return card.topic !== null && canonical(card.topic) === canonical(level.id);
  }
}

const isOpenColumn = (column: BoardColumn | null): boolean =>
  column !== null && column !== COLUMN_DONE && column !== COLUMN_INBOX;

function stuck(source: SliceSource): SliceItem[] {
  const { board, fold, now, quietDays } = source;
  const quietBefore = now.getTime() - quietDays * DAY_MS;
  const cards = new Map([...fold.cards.values()].map((card) => [card.identity, card]));
  const out: SliceItem[] = [];
  const shown = new Set<string>();
  for (const item of board.items) {
    const reasons: string[] = [];
    if (item.column === COLUMN_WAITING) reasons.push(COLUMN_WAITING);
    const card = item.kind === "card" ? cards.get(item.identity) : undefined;
    if (
      card !== undefined &&
      isOpenColumn(item.column) &&
      (card.updatedMs < quietBefore || quietQuestionOpen(card))
    ) {
      reasons.push("quiet");
    }
    if (item.overdue) reasons.push("overdue");
    if (card !== undefined && card.conflicts.length > 0) reasons.push("conflict");
    if (reasons.length > 0) {
      out.push(itemOf(item, reasons));
      shown.add(item.identity);
    }
  }
  // A conflict also when the card ended in a history state, and a pending
  // quiet question on a card deferred by condition: the projection shows neither.
  for (const card of fold.cards.values()) {
    if (shown.has(card.identity) || card.column !== null) continue;
    const reasons = [
      ...(card.state === STATE_DEFERRED && quietQuestionOpen(card) ? ["quiet"] : []),
      ...(card.conflicts.length > 0 ? ["conflict"] : []),
    ];
    if (reasons.length === 0 || !cardOnLevel(card, board.level, (id) => id)) continue;
    out.push(cardItem(card, reasons));
  }
  return out;
}

const CHANGE_OF_KIND: Readonly<Record<string, string>> = Object.freeze({
  "card-create": "opened",
  "card-move": "moved",
  "card-claim": "moved",
  "card-reopen": "moved",
  "card-defer": "moved",
  "card-close": "closed",
  "card-expire": "closed",
  "board-placement": "moved",
  "board-done": "completed",
});

function changed(source: SliceSource): SliceItem[] {
  const { board, fold, now } = source;
  const to = now.getTime();
  const from = to - CHANGED_DAYS * DAY_MS;
  const within = (atMs: number): boolean => atMs >= from && atMs <= to;
  const shown = new Map(board.items.map((item) => [item.identity, item]));
  const out: SliceItem[] = [];
  for (const card of fold.cards.values()) {
    if (!cardOnLevel(card, board.level, (id) => id)) continue;
    for (const entry of fold.history.get(card.id) ?? []) {
      const change = CHANGE_OF_KIND[entry.kind];
      if (change === undefined || entry.outcome === "refused" || !within(entry.atMs)) continue;
      out.push({ ...cardItem(card), change, atMs: entry.atMs });
    }
  }
  for (const [identity, entries] of fold.history) {
    if (!isProjectedIdentity(identity)) continue;
    const item = shown.get(identity);
    if (item === undefined && board.level.kind !== "common") continue;
    for (const entry of entries) {
      const change = CHANGE_OF_KIND[entry.kind];
      if (change === undefined || entry.outcome !== "applied" || !within(entry.atMs)) continue;
      out.push({
        identity,
        kind: item?.kind ?? (identity.split(":")[0] as BoardItem["kind"]),
        title: item?.title ?? identity,
        column: item?.column ?? null,
        state: item?.column ?? "",
        due: item?.due ?? null,
        overdue: item?.overdue ?? false,
        waitingFor: item?.waitingFor ?? null,
        waitingOn: item?.waitingOn ?? null,
        project: item?.project ?? null,
        topic: item?.topic ?? null,
        debtor: item?.debtor ?? "user",
        marks: item?.marks ?? [],
        claims: item?.claims ?? [],
        conflict: item?.conflict ?? null,
        reasons: [],
        change,
        atMs: entry.atMs,
      });
    }
  }
  return out.toSorted(
    (a, b) => (b.atMs ?? 0) - (a.atMs ?? 0) || (a.identity < b.identity ? -1 : 1),
  );
}

function grouped<K extends string>(
  entries: ReadonlyArray<readonly [string, string]>,
  key: K,
): Array<OwedGroup & Record<K, string>> {
  const groups = new Map<string, string[]>();
  for (const [group, identity] of entries) {
    groups.set(group, [...(groups.get(group) ?? []), identity]);
  }
  return [...groups.keys()]
    .toSorted()
    .map(
      (group) =>
        ({ [key]: group, identities: groups.get(group)! }) as OwedGroup & Record<K, string>,
    );
}

/**
 * The slice `slice` of `answer` (design D9.3). `board` gives every item of
 * the level; the others narrow it, each from the same read.
 */
export function selectSlice(answer: SliceSource, slice: BoardSlice): SliceAnswer {
  const board = answer.board;
  const base = { slice, level: board.level, computedAt: board.computedAt };
  switch (slice) {
    case "board":
      return { ...base, items: board.items.map((item) => itemOf(item)) };
    case "next":
      return {
        ...base,
        items: board.items
          .filter((item) => item.ready)
          .slice(0, NEXT_COUNT)
          .map((item) => itemOf(item)),
      };
    case "waiting-on-me":
      return {
        ...base,
        items: board.items
          .filter((item) => item.column === COLUMN_WAITING && item.waitingOn === "user")
          .map((item) => itemOf(item)),
      };
    case COLUMN_DONE:
      return {
        ...base,
        items: board.items
          .filter((item) => item.column === COLUMN_DONE)
          .map((item) => itemOf(item)),
      };
    case "stuck":
      return { ...base, items: stuck(answer) };
    case "changed":
      return { ...base, items: changed(answer) };
    case "owed": {
      const open = board.items.filter((item) => item.column !== COLUMN_DONE);
      const pledges = open.filter((item) => item.kind === "pledge");
      const cards = open.filter((item) => item.kind === "card");
      return {
        ...base,
        items: [...pledges, ...cards].map((item) => itemOf(item)),
        pledges: grouped(
          pledges.flatMap((item) => {
            const named = answer.counterparties.get(item.identity) ?? [];
            return (named.length > 0 ? named : [NO_COUNTERPARTY]).map(
              (counterparty) => [counterparty, item.identity] as const,
            );
          }),
          "counterparty",
        ),
        cards: grouped(
          cards.map((item) => [item.debtor, item.identity] as const),
          "debtor",
        ),
      };
    }
  }
}

// ----- the board's header and its views (design D9.3, D9.6, D27.8, D27.9) ----------

/** The line every project board carries (D27.9): `project_via` cannot tell two repositories apart. */
export const PROJECT_NAMING_LINE =
  "a project is named by its directory's key, so directories with one name are one project";

/** The line of a project board whose cards came from a linked folder and from a repository (D27.9). */
export const PROJECT_COLLISION_LINE =
  "a linked directory and a git repository share this key and are shown as one project; " +
  "renaming one of the directories separates them for new cards, and edit moves a stored card";

const VIA_WORDS: Readonly<Record<string, string>> = Object.freeze({
  linked: "a linked folder",
  repository: "a git repository",
  explicit: "an explicit name",
});

/**
 * The header lines of a board answer: the level, for a project board its
 * key, how its visible cards got it and the naming rule (with the
 * collision line when they came from a linked folder and a repository),
 * the level a server's start directory chose, and the items elsewhere.
 */
export function boardHeader(board: BoardAnswer, fromServerStart: boolean): string[] {
  const level = board.level;
  const lines: string[] = [];
  switch (level.kind) {
    case "common":
      lines.push("the common board");
      break;
    case "no-project":
      lines.push("the items without a project");
      break;
    case "topic":
      lines.push(`the board of topic ${level.id}`);
      break;
    case "project": {
      const vias = [
        ...new Set(
          board.items
            .filter((item) => item.kind === "card" && item.projectVia !== null)
            .map((item) => item.projectVia!),
        ),
      ].toSorted();
      lines.push(
        vias.length === 0
          ? `the board of project ${level.key}: no card of it yet`
          : `the board of project ${level.key}: its cards got it from ${vias.map((via) => VIA_WORDS[via] ?? via).join(" and ")}`,
      );
      lines.push(PROJECT_NAMING_LINE);
      if (vias.includes("linked") && vias.includes("repository"))
        lines.push(PROJECT_COLLISION_LINE);
      if (fromServerStart) {
        lines.push(
          `project ${level.key} is the directory the server started in; pass workspace or board to choose another board`,
        );
      }
      break;
    }
  }
  if (level.kind !== "common") lines.push(`${board.elsewhere} more elsewhere`);
  return lines;
}

/** One topic of the project view: its items, in board order. */
export interface TopicGroup {
  readonly topic: string | null;
  readonly title: string | null;
  readonly identities: ReadonlyArray<string>;
}

/**
 * The project view (D9.6): the items grouped by whatever topic each has,
 * `personal` topics included, by topic title; items without a topic last.
 */
export function projectView(
  board: BoardAnswer,
  titleOf: (topic: string) => string | null,
): TopicGroup[] {
  const groups = new Map<string | null, string[]>();
  for (const item of board.items) {
    groups.set(item.topic, [...(groups.get(item.topic) ?? []), item.identity]);
  }
  const topics = [...groups.keys()]
    .filter((topic): topic is string => topic !== null)
    .map((topic) => ({ topic, title: titleOf(topic) }))
    // Code units, as `readyOrder` compares identities: the same answer on every
    // machine, whatever its locale (review of WP3 and WP5, finding 6).
    .toSorted(
      (a, b) =>
        compareCodeUnits(a.title ?? "", b.title ?? "") || compareCodeUnits(a.topic, b.topic),
    );
  const out: TopicGroup[] = topics.map(({ topic, title }) => ({
    topic,
    title,
    identities: groups.get(topic)!,
  }));
  const loose = groups.get(null);
  if (loose !== undefined) out.push({ topic: null, title: null, identities: loose });
  return out;
}

/** One row of the portfolio: an open column's count and the overdue count. */
export interface PortfolioRow {
  readonly project: string | null;
  readonly todo: number;
  readonly doing: number;
  readonly waiting: number;
  readonly inbox: number;
  readonly overdue: number;
}

const emptyRow = (project: string | null): PortfolioRow => ({
  project,
  todo: 0,
  doing: 0,
  waiting: 0,
  inbox: 0,
  overdue: 0,
});

/** The portfolio (D9.6): per project of the common board, by key, and one "no project" row last. */
export function portfolioView(common: BoardAnswer): PortfolioRow[] {
  const rows = new Map<string | null, PortfolioRow>();
  rows.set(null, emptyRow(null));
  for (const item of common.items) {
    if (item.column === COLUMN_DONE) continue;
    const row = rows.get(item.project) ?? emptyRow(item.project);
    rows.set(item.project, {
      ...row,
      [item.column]: row[item.column as keyof Omit<PortfolioRow, "project">] + 1,
      overdue: row.overdue + (item.overdue ? 1 : 0),
    });
  }
  const projects = [...rows.keys()].filter((key): key is string => key !== null).toSorted();
  return [...projects.map((key) => rows.get(key)!), rows.get(null)!];
}
