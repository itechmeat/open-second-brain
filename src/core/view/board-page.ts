/**
 * The vault board's pages as text (change task-board, WP15; design D13,
 * D22.3, D26 `renderBoardPage`; spec board-vault-view "board.md is a
 * Kanban plugin board in plain Markdown", "Items are grouped by project
 * and topic without headings", "A page per project", "The vault board is
 * capped").
 *
 *  - **The page.** Frontmatter first (`kanban-plugin: board` and the
 *    `o2b_*` keys), then one `##` lane per column in board order with the
 *    vocabulary's labels, `**Complete**` under Done, and one line per item
 *    (`- [ ] <title> · <facts>`, `- [x]` in Done). Nothing else: no
 *    comment, table, archive, settings block or capture-health line, and
 *    no heading that ends in a number in parentheses.
 *  - **The order.** Inside a column by project key ("no project" last),
 *    then by topic name ("no topic" last), then in the answer's ready
 *    order; Done newest first. A project page orders by topic.
 *  - **The selection.** {@link selectBoardItems}: at most the cap, chosen
 *    Doing, Waiting, To do in ready order, Done newest, Inbox newest,
 *    identity breaking ties, with a per-project minimum.
 *
 * Text only: it writes nothing and imports nothing of `board-names.ts`;
 * `board-family.ts` passes the folder and page names in as values.
 */

import type { BoardColumn, BoardItem } from "../board/index.ts";
import { boardYamlString, escapeBoardText } from "./board-escape.ts";
import type { ViewBoardOperations } from "./ports.ts";

/** What the order of a selection takes from the task board: the names of the columns. */
export type BoardOrderOperations = Pick<
  ViewBoardOperations,
  "COLUMN_DOING" | "COLUMN_DONE" | "COLUMN_INBOX" | "COLUMN_TODO" | "COLUMN_WAITING"
>;

/** What a page takes from the task board. */
export type BoardPageOperations = BoardOrderOperations &
  Pick<ViewBoardOperations, "BOARD_COLUMNS" | "MARK_CONFLICT" | "MARK_LOOKS_DONE" | "columnLabel">;

/** The level a page shows: the common board, or one project's slice. */
export type BoardPageLevel =
  | { readonly kind: "common" }
  | { readonly kind: "project"; readonly key: string };

export interface BoardPageOptions {
  readonly storeId: string;
  /** The view line (design D13.1). */
  readonly about: string;
  readonly board: BoardPageOperations;
  /** How many of this level's shared projected items the cap left out. */
  readonly notShown: number;
  /** A topic's name by its id; `null` when unknown. */
  readonly topicName: (id: string) => string | null;
  /** The date an item was done, for "Done newest first"; `null` when unknown. */
  readonly doneOn: (identity: string) => string | null;
  /** The link to an item's note from this page; `null` or absent when notes are off (WP16). */
  readonly noteLink?: (identity: string) => string | null;
}

/** The separator between a title and its facts: the one middle dot no record text can hold bare. */
const FACT_SEPARATOR = " · ";

/** The plugin's own marker of a complete lane (External formats 1.3). */
const COMPLETE_MARKER = "**Complete**";

/** Where a column comes in the selection order (design D13 "Cap"). */
function selectionRank(board: BoardOrderOperations): ReadonlyMap<BoardColumn, number> {
  return new Map<BoardColumn, number>([
    [board.COLUMN_DOING, 0],
    [board.COLUMN_WAITING, 1],
    [board.COLUMN_TODO, 2],
    [board.COLUMN_DONE, 3],
    [board.COLUMN_INBOX, 4],
  ]);
}

/** The most places a group is sure of before the rest are filled (design D13 "Cap"). */
const GROUP_MINIMUM = 10;

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareNullsLast(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return compareText(a, b);
}

/** Columns whose newest item comes first: Done and Inbox. */
function newestFirst(column: BoardColumn, board: BoardOrderOperations): boolean {
  return column === board.COLUMN_DONE || column === board.COLUMN_INBOX;
}

/**
 * The selection order of `items` (the answer's order is the ready order
 * inside each column): Doing, Waiting, To do in ready order, then Done
 * newest first, then Inbox newest first, identity breaking ties.
 */
export function selectionOrder(
  items: ReadonlyArray<BoardItem>,
  doneOn: (identity: string) => string | null,
  board: BoardOrderOperations,
): BoardItem[] {
  const ranks = selectionRank(board);
  const index = new Map(items.map((item, i) => [item.identity, i]));
  return items.toSorted((a, b) => {
    const rank = (ranks.get(a.column) ?? 9) - (ranks.get(b.column) ?? 9);
    if (rank !== 0) return rank;
    if (newestFirst(a.column, board)) {
      const dayA = doneOn(a.identity);
      const dayB = doneOn(b.identity);
      if (dayA !== dayB) {
        if (dayA === null) return 1;
        if (dayB === null) return -1;
        return dayA > dayB ? -1 : 1;
      }
      return compareText(a.identity, b.identity);
    }
    return index.get(a.identity)! - index.get(b.identity)! || compareText(a.identity, b.identity);
  });
}

/** What the cap kept, in the answer's order, and how many it left out. */
export interface BoardSelection {
  readonly items: ReadonlyArray<BoardItem>;
  readonly notShown: number;
}

/**
 * The vault board's one selection (design D13 "Cap"): every group (a
 * project, or "no project") first gets up to `m` of its items in the
 * selection order, `m` being ten or `floor(cap / groups)` when smaller,
 * and at least one; when the groups outnumber the places, the groups whose
 * best item comes first get one place each; then the places left are
 * filled in the selection order.
 */
export function selectBoardItems(
  items: ReadonlyArray<BoardItem>,
  cap: number,
  doneOn: (identity: string) => string | null,
  board: BoardOrderOperations,
): BoardSelection {
  const ordered = selectionOrder(items, doneOn, board);
  const groups = new Map<string, BoardItem[]>();
  for (const item of ordered) {
    const key = item.project ?? "";
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const chosen = new Set<string>();
  const minimum = Math.max(1, Math.min(GROUP_MINIMUM, Math.floor(cap / Math.max(1, groups.size))));
  // The groups in the order of their best item, so that when they outnumber
  // the places the first ones get a place each.
  const byBest = [...groups.values()].toSorted(
    (a, b) => ordered.indexOf(a[0]!) - ordered.indexOf(b[0]!),
  );
  for (const members of byBest) {
    for (const item of members.slice(0, minimum)) {
      if (chosen.size >= cap) break;
      chosen.add(item.identity);
    }
  }
  for (const item of ordered) {
    if (chosen.size >= cap) break;
    chosen.add(item.identity);
  }
  return {
    items: items.filter((item) => chosen.has(item.identity)),
    notShown: items.length - chosen.size,
  };
}

/** The facts after an item's title (design D13.4): fixed words as they are, record text escaped. */
function factsOf(item: BoardItem, level: BoardPageLevel, options: BoardPageOptions): string[] {
  const facts: string[] = [];
  const { MARK_CONFLICT, MARK_LOOKS_DONE } = options.board;
  const text = escapeBoardText;
  if (level.kind === "common" && item.project !== null) facts.push(`project ${text(item.project)}`);
  const topic = item.topic === null ? null : options.topicName(item.topic);
  if (topic !== null) facts.push(`topic ${text(topic)}`);
  if (item.due !== null) facts.push(`due ${text(item.due)}`);
  if (item.overdue) facts.push("overdue");
  if (item.waitingFor !== null) facts.push(`waiting for: ${text(item.waitingFor)}`);
  if (item.marks.includes(MARK_LOOKS_DONE)) facts.push("looks done, confirm");
  if (item.marks.includes(MARK_CONFLICT)) facts.push(MARK_CONFLICT);
  if (item.conflict !== null) facts.push(text(item.conflict.note));
  facts.push(text(item.kind));
  return facts;
}

/** One item's line (design D13.4): the title, the facts, and the note link when notes are on. */
function itemLine(item: BoardItem, level: BoardPageLevel, options: BoardPageOptions): string {
  const box = item.column === options.board.COLUMN_DONE ? "- [x] " : "- [ ] ";
  const parts = [escapeBoardText(item.title), ...factsOf(item, level, options)];
  const link = options.noteLink?.(item.identity) ?? null;
  if (link !== null) parts.push(`[note](${link})`);
  return `${box}${parts.join(FACT_SEPARATOR)}`;
}

/** The order of a column's lines: by project (common board), by topic name, then the given order. */
function columnLines(
  items: ReadonlyArray<BoardItem>,
  level: BoardPageLevel,
  options: BoardPageOptions,
): BoardItem[] {
  const name = (item: BoardItem): string | null =>
    item.topic === null ? null : (options.topicName(item.topic) ?? item.topic);
  return items.toSorted(
    (a, b) =>
      (level.kind === "common" ? compareNullsLast(a.project, b.project) : 0) ||
      compareNullsLast(name(a), name(b)) ||
      compareNullsLast(a.topic, b.topic),
  );
}

/**
 * The text of one board page (`board.md`, or a project page) from the
 * selected items of its level, in the answer's order. Text only.
 */
export function renderBoardPage(
  answer: { readonly items: ReadonlyArray<BoardItem> },
  level: BoardPageLevel,
  options: BoardPageOptions,
): string {
  const front = [
    "---",
    "kanban-plugin: board",
    `o2b_about: ${boardYamlString(options.about)}`,
    `o2b_view: ${level.kind === "common" ? "board" : "board-project"}`,
    ...(level.kind === "project" ? [`o2b_project: ${boardYamlString(level.key)}`] : []),
    `o2b_store: ${options.storeId}`,
    `o2b_not_shown: ${options.notShown}`,
    "---",
    "",
  ];
  const lines: string[] = [];
  const { board } = options;
  for (const column of board.BOARD_COLUMNS) {
    lines.push(`## ${board.columnLabel(column)}`, "");
    if (column === board.COLUMN_DONE) lines.push(COMPLETE_MARKER, "");
    let items = answer.items.filter((item) => item.column === column);
    if (newestFirst(column, board)) items = selectionOrder(items, options.doneOn, board);
    const shown = columnLines(items, level, options).map((item) => itemLine(item, level, options));
    if (shown.length > 0) lines.push(...shown, "");
  }
  while (lines.at(-1) === "") lines.pop();
  return `${[...front, ...lines].join("\n")}\n`;
}
