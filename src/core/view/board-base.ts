/**
 * `board.base` as text (change task-board, WP16; design D18, D26
 * `renderBoardBase`; spec board-vault-view "A Bases file shows the notes
 * as a kanban").
 *
 * YAML for Obsidian Bases: its first line the comment that says it is a
 * view, then filters that select the notes by their properties (this
 * store's `board-card` notes, wherever the view folder sits), then the
 * `All` kanban view grouped by `status` in the column order, and one
 * kanban view per project of the selection, named by its key, with the
 * extra filter `project == "<key>"`. No view for the items without a
 * project (they are in `All`) and no `Waiting on me` view: who holds the
 * ball is a board record, which never reaches the vault (L5).
 *
 * Text only: `board-family.ts` writes it and passes every value in.
 */

import { BOARD_COLUMNS } from "../board/constants.ts";
import { boardYamlString } from "./board-escape.ts";
import { viewStrings } from "./i18n.ts";

/** The properties a kanban card shows, in order (design D18). */
const CARD_ORDER = ["title", "due", "waiting_for", "project", "topic"];

/** One kanban view of the base: its name and, for a project, the project filter. */
function kanbanView(name: string, labels: ReadonlyArray<string>, project: string | null): string[] {
  return [
    "  - type: kanban",
    `    name: ${boardYamlString(name)}`,
    ...(project !== null
      ? ["    filters:", "      and:", `        - 'project == ${JSON.stringify(project)}'`]
      : []),
    "    groupBy:",
    "      property: note.status",
    "      direction: ASC",
    "    groupOrder:",
    ...labels.map((label) => `      - ${boardYamlString(label)}`),
    "    order:",
    ...CARD_ORDER.map((property) => `      - ${property}`),
  ];
}

/**
 * The text of `board.base` for the store `storeId`, the project keys of
 * the selection (sorted by the caller) and the view language `language`.
 */
export function renderBoardBase(
  storeId: string,
  projects: ReadonlyArray<string>,
  language: string | null,
): string {
  const strings = viewStrings(language);
  const labels = BOARD_COLUMNS.map((column) => strings.boardColumn(column));
  const lines = [
    `# ${strings.boardAbout}`,
    "filters:",
    "  and:",
    `    - 'o2b_view == "board-card"'`,
    `    - 'o2b_store == ${JSON.stringify(storeId)}'`,
    "views:",
    ...kanbanView("All", labels, null),
    ...projects.flatMap((key) => kanbanView(key, labels, key)),
  ];
  return `${lines.join("\n")}\n`;
}
