/**
 * Item notes as text (change task-board, WP16; design D18, D26
 * `renderCardNote`; spec board-vault-view "One note per item with fixed
 * properties", "Card note names are safe on every system").
 *
 * One note per item of the vault board's selection, a shared projected
 * item only (L5): frontmatter with the properties of the D18 table, every
 * value a JSON-quoted string or a bare date, `o2b_about` first; a body
 * with the title as a heading, the item's own evidence quotes as block
 * quotes and its own completions. Every line of record text sits behind a
 * fixed prefix (`# `, `> `, `- `) and is escaped as the pages escape it,
 * so no record text changes the note's structure. No board history, no
 * placement, claim, note, condition or `waiting_on`: those are private
 * board records.
 *
 * Text only: it writes nothing and imports nothing of `board-names.ts`;
 * `board-family.ts` passes every name in.
 */

import type { BoardItem, BoardItemDetail } from "../board/index.ts";
import { boardYamlString, escapeBoardText } from "./board-escape.ts";
import type { ViewBoardOperations } from "./ports.ts";

export interface CardNoteOptions {
  readonly storeId: string;
  /** The view line (design D13.1). */
  readonly about: string;
  /** What the note takes from the task board. */
  readonly board: Pick<ViewBoardOperations, "MARK_CONFLICT" | "MARK_LOOKS_DONE" | "columnLabel">;
  /** The name of the item's topic, or `null`. */
  readonly topicName: string | null;
  /** The item's own quotes and completions, when the projection gave them. */
  readonly detail: BoardItemDetail | null;
}

/** The marks a note lists (design D18): `overdue`, `looks-done`, `conflict`. */
function marksOf(item: BoardItem, board: CardNoteOptions["board"]): string[] {
  const { MARK_CONFLICT, MARK_LOOKS_DONE } = board;
  const marks: string[] = [];
  if (item.overdue) marks.push("overdue");
  if (item.marks.includes(MARK_LOOKS_DONE)) marks.push(MARK_LOOKS_DONE);
  if (item.marks.includes(MARK_CONFLICT) || item.conflict !== null) marks.push(MARK_CONFLICT);
  return marks;
}

/** The text of one item's note (see the module docblock). */
export function renderCardNote(item: BoardItem, options: CardNoteOptions): string {
  const marks = marksOf(item, options.board);
  const front = [
    "---",
    `o2b_about: ${boardYamlString(options.about)}`,
    `o2b_view: ${boardYamlString("board-card")}`,
    `o2b_store: ${boardYamlString(options.storeId)}`,
    `board_id: ${boardYamlString(item.identity)}`,
    `title: ${boardYamlString(item.title)}`,
    `status: ${boardYamlString(options.board.columnLabel(item.column))}`,
    `kind: ${boardYamlString(item.kind)}`,
    ...(item.project !== null ? [`project: ${boardYamlString(item.project)}`] : []),
    ...(options.topicName !== null ? [`topic: ${boardYamlString(options.topicName)}`] : []),
    ...(item.due !== null && /^\d{4}-\d{2}-\d{2}$/u.test(item.due) ? [`due: ${item.due}`] : []),
    ...(item.waitingFor !== null ? [`waiting_for: ${boardYamlString(item.waitingFor)}`] : []),
    ...(marks.length > 0 ? [`marks: [${marks.map(boardYamlString).join(", ")}]`] : []),
    "---",
    "",
  ];
  const body = [`# ${escapeBoardText(item.title)}`];
  for (const quote of options.detail?.quotes ?? []) {
    body.push("", ...quote.split(/\r\n|\r|\n/u).map((line) => `> ${escapeBoardText(line)}`));
  }
  const completions = options.detail?.completions ?? [];
  if (completions.length > 0) {
    body.push("", ...completions.map((line) => `- ${escapeBoardText(line)}`));
  }
  return `${[...front, ...body].join("\n")}\n`;
}
