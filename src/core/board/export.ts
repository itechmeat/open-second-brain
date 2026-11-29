/**
 * The snapshot export of a slice (change task-board, WP5; design D9.7,
 * L1, L3, D26 `exportSlice`; spec board-views "A snapshot export").
 *
 * Pure: the export is rendered from the local answer of the slice (the
 * one projection of this device's board, uncapped), as text, JSON or CSV,
 * so the three formats hold the same items. Every card is private, so
 * there is no option to include or leave out private items; the answer
 * says that the export holds this machine's private cards. CSV follows
 * RFC 4180: fixed columns, every field quoted, quotes doubled, line breaks
 * kept inside quotes, rows ended by CRLF.
 *
 * A CSV cell that begins with `=`, `+`, `-` or `@` gets a single quote in
 * front of it: a spreadsheet that opens the file would otherwise evaluate
 * a card's or a note's text as a formula (formula injection, review of
 * WP3 and WP5, finding 3). The quote is the common mitigation; a spreadsheet
 * shows the cell as text, and a reader gets the original text back by
 * dropping a quote followed by one of those four characters. The text and
 * JSON forms keep the text as it is stored.
 */

import { renderBoardText } from "./render-text.ts";

export type ExportFormat = "text" | "json" | "csv";

/** What every export says about its content (design D9.7). */
export const EXPORT_NOTE =
  "this export holds this machine's private board; it goes wherever your own sync takes the folder it is written to";

/** The CSV columns, in order. */
export const EXPORT_CSV_COLUMNS = Object.freeze([
  "identity",
  "kind",
  "column",
  "title",
  "project",
  "topic",
  "due",
  "overdue",
  "waiting_for",
  "waiting_on",
  "debtor",
  "marks",
  "claims",
  "conflict",
] as const);

export interface ExportAnswer {
  readonly format: ExportFormat;
  readonly content: string;
  readonly count: number;
  readonly note: string;
}

/** What the export reads of an item (a board item or a slice item). */
interface ExportItem {
  readonly identity: string;
  readonly kind?: string;
  readonly column?: string | null;
  readonly state?: string;
  readonly title: string;
  readonly project?: string | null;
  readonly topic?: string | null;
  readonly due?: string | null;
  readonly overdue?: boolean;
  readonly waitingFor?: string | null;
  readonly waitingOn?: string | null;
  readonly debtor?: string;
  readonly marks?: ReadonlyArray<string>;
  readonly claims?: ReadonlyArray<{ readonly agent: string }>;
  readonly conflict?: { readonly note: string; readonly with: ReadonlyArray<string> } | null;
}

const quoted = (value: string): string => `"${value.replaceAll('"', '""')}"`;

/** A cell a spreadsheet would read as a formula, quoted as text (see the module docblock). */
const FORMULA_START = /^[=+\-@]/u;
const cellOf = (value: string): string => quoted(FORMULA_START.test(value) ? `'${value}` : value);

function csvRow(item: ExportItem): string {
  const fields = [
    item.identity,
    item.kind ?? "",
    item.column ?? item.state ?? "",
    item.title,
    item.project ?? "",
    item.topic ?? "",
    item.due ?? "",
    item.overdue === true ? "yes" : "no",
    item.waitingFor ?? "",
    item.waitingOn ?? "",
    item.debtor ?? "",
    (item.marks ?? []).join(" "),
    (item.claims ?? []).map((claim) => claim.agent).join(" "),
    item.conflict ? `${item.conflict.note}: ${item.conflict.with.join(" ")}` : "",
  ];
  return fields.map(cellOf).join(",");
}

/** The export of `answer` (the local answer of a slice) in `format`. */
export function exportSlice(
  answer: Readonly<Record<string, unknown>>,
  format: ExportFormat,
): ExportAnswer {
  const items = (answer["items"] as ReadonlyArray<ExportItem> | undefined) ?? [];
  let content: string;
  if (format === "csv") {
    content =
      [EXPORT_CSV_COLUMNS.map(quoted).join(","), ...items.map(csvRow)].join("\r\n") + "\r\n";
  } else if (format === "json") {
    content = JSON.stringify(
      {
        computedAt: answer["computedAt"] ?? null,
        level: answer["level"] ?? null,
        slice: answer["slice"] ?? "board",
        note: EXPORT_NOTE,
        items,
      },
      null,
      2,
    );
  } else {
    content = renderBoardText(answer, { cap: Number.POSITIVE_INFINITY });
  }
  return { format, content, count: items.length, note: EXPORT_NOTE };
}
