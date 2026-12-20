/**
 * The board as text (change task-board, WP5; design D9.3, D9.10, D9.11,
 * D26 `renderBoardText`; spec board-views "The board as text", board-show
 * "The text board fits the chat that shows it", board-cards "Card text is
 * data").
 *
 * The text is rendered from the uncapped answer, never from a second read:
 *
 *  - It starts with the capture defaults line (where a capture would go
 *    and that every card is kept private on this machine), then the
 *    capture-health line (`captureHealth`, WP10; an answer that carries
 *    none says it is not computed) and the time the board was computed, then the answer's
 *    header lines.
 *  - Every card text (titles, conditions, notes, evidence) sits inside one
 *    untrusted-content fence (`fenceUntrustedContent`), whose body is
 *    neutralised so a text that imitates the closing line cannot end it.
 *    Each item line drops control and format characters (`oneLine`); the
 *    JSON and CSV forms keep the stored text.
 *  - `lists`: one heading per column, one line per item, each column
 *    capped at `cap` (default twenty) with how many it hides and how to
 *    see them. `table`: one GFM table, a column per board column, one item
 *    per cell, `|` escaped and line breaks collapsed, at most `cap`
 *    (default ten) rows and a last row of hidden counts.
 */

import { fenceUntrustedContent } from "../brain/policy/untrusted-source.ts";
import { BOARD_COLUMNS, columnLabel, type BoardColumn } from "./constants.ts";

export type BoardLayout = "lists" | "table";

export interface RenderOptions {
  readonly layout?: BoardLayout;
  /** Items per column (lists) or rows (table); twenty and ten when absent. */
  readonly cap?: number;
}

/** The fence's origin label for the board's card text. */
export const BOARD_FENCE_ORIGIN = "brain_board";
/** The capture-health line of an answer that carries none (`captureHealth`, WP10, fills it). */
export const CAPTURE_HEALTH_PLACEHOLDER = "capture health: not computed yet";
/** How to see what a capped text hides. */
export const SEE_HIDDEN =
  "see them with --json (the tool's JSON answer), or a narrower board or slice";

const LISTS_CAP = 20;
const TABLE_CAP = 10;

/** What the renderer reads of an item (a board item or a slice item); the HTML page reads the same. */
export interface TextItem {
  readonly identity: string;
  readonly title: string;
  readonly column: BoardColumn | null;
  readonly state?: string;
  readonly project?: string | null;
  readonly topic?: string | null;
  readonly due?: string | null;
  readonly overdue?: boolean;
  readonly waitingFor?: string | null;
  readonly marks?: ReadonlyArray<string>;
  readonly claims?: ReadonlyArray<{ readonly agent: string }>;
  readonly reasons?: ReadonlyArray<string>;
  readonly change?: string;
  readonly note?: { readonly progress?: string | null; readonly remainder?: string | null } | null;
}

/**
 * One line of text: line breaks and tabs collapsed to one space, every
 * other control character (`\p{Cc}`) and every format character
 * (`\p{Cf}`) dropped, so a title cannot move the cursor, colour a
 * terminal or turn its text around (review of WP3 and WP5, finding 4).
 * The fence strips most of them already, not every format character; the
 * JSON and CSV forms keep the stored text.
 */
function oneLine(text: string): string {
  return text
    .replace(/[\r\n\t\u2028\u2029]+/gu, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .trim();
}

/** The facts shown after an item's title, in the text and on the HTML page (`render-html.ts`). */
export function facts(item: TextItem): string[] {
  const out: string[] = [];
  if (item.project) out.push(`project ${item.project}`);
  if (item.topic) out.push(`topic ${item.topic}`);
  if (item.due) out.push(`due ${item.due}${item.overdue ? ", overdue" : ""}`);
  if (item.waitingFor) out.push(`waiting for ${oneLine(item.waitingFor)}`);
  for (const mark of item.marks ?? []) out.push(mark);
  const claims = (item.claims ?? []).map((claim) => claim.agent);
  if (claims.length > 0) out.push(`claimed by ${claims.join(", ")}`);
  if (item.note?.progress) out.push(`progress: ${oneLine(item.note.progress)}`);
  if (item.note?.remainder) out.push(`left: ${oneLine(item.note.remainder)}`);
  if (item.reasons !== undefined && item.reasons.length > 0) out.push(item.reasons.join(", "));
  if (item.change !== undefined) out.push(item.change);
  if (item.column === null && item.state !== undefined) out.push(item.state);
  return out;
}

function itemLine(item: TextItem): string {
  const known = facts(item);
  return oneLine(
    `- ${item.identity} ${item.title}${known.length > 0 ? ` (${known.join("; ")})` : ""}`,
  );
}

function hiddenLine(hidden: number): string {
  return `${hidden} more: ${SEE_HIDDEN}`;
}

function listsBody(items: ReadonlyArray<TextItem>, cap: number): string[] {
  const lines: string[] = [];
  for (const column of BOARD_COLUMNS) {
    const own = items.filter((item) => item.column === column);
    lines.push(`## ${columnLabel(column)} (${own.length})`);
    for (const item of own.slice(0, cap)) lines.push(itemLine(item));
    if (own.length > cap) lines.push(hiddenLine(own.length - cap));
  }
  return lines;
}

/** A table cell: `|` escaped, line breaks collapsed. */
function cell(text: string): string {
  return oneLine(text).replaceAll("|", "\\|");
}

function tableBody(items: ReadonlyArray<TextItem>, cap: number): string[] {
  const columns = BOARD_COLUMNS.map((column) => items.filter((item) => item.column === column));
  const lines = [
    `| ${BOARD_COLUMNS.map((column) => columnLabel(column)).join(" | ")} |`,
    `| ${BOARD_COLUMNS.map(() => "---").join(" | ")} |`,
  ];
  const rows = Math.min(cap, Math.max(0, ...columns.map((own) => own.length)));
  for (let row = 0; row < rows; row += 1) {
    const cells = columns.map((own) => {
      const item = own[row];
      if (item === undefined) return "";
      return cell(`${item.identity} ${item.title}${item.due ? `, due ${item.due}` : ""}`);
    });
    lines.push(`| ${cells.join(" | ")} |`);
  }
  const hidden = columns.map((own) => Math.max(0, own.length - cap));
  if (hidden.some((n) => n > 0)) {
    lines.push(`| ${hidden.map((n) => (n > 0 ? `${n} more` : "")).join(" | ")} |`);
    lines.push("");
    lines.push(SEE_HIDDEN);
  }
  return lines;
}

/** A slice: one list in the slice's order, capped like a column. */
function sliceBody(slice: string, items: ReadonlyArray<TextItem>, cap: number): string[] {
  const lines = [`## ${slice} (${items.length})`];
  for (const item of items.slice(0, cap)) {
    lines.push(`${itemLine(item)}${item.column !== null ? ` [${columnLabel(item.column)}]` : ""}`);
  }
  if (items.length > cap) lines.push(hiddenLine(items.length - cap));
  return lines;
}

/**
 * The text of a board answer (`show`, `open`, a slice) in `layout`. The
 * card text is fenced; the lines before the fence name no card.
 */
export function renderBoardText(
  answer: Readonly<Record<string, unknown>>,
  options: RenderOptions = {},
): string {
  const layout = options.layout ?? "lists";
  const cap = options.cap ?? (layout === "table" ? TABLE_CAP : LISTS_CAP);
  const defaults = answer["captureDefaults"] as { readonly line?: string } | undefined;
  const health = answer["health"] as { readonly line?: string | null } | null | undefined;
  const head = [
    defaults?.line ?? "",
    health?.line ?? CAPTURE_HEALTH_PLACEHOLDER,
    `computed at ${String(answer["computedAt"] ?? "")}`,
    ...((answer["header"] as ReadonlyArray<string> | undefined) ?? []),
  ];
  const partial = answer["partial"] as { readonly sources?: ReadonlyArray<string> } | null;
  if (partial?.sources !== undefined && partial.sources.length > 0) {
    head.push(`not read whole: ${partial.sources.join(", ")}; the board may miss items there`);
  }
  const items = (answer["items"] as ReadonlyArray<TextItem> | undefined) ?? [];
  const slice = typeof answer["slice"] === "string" ? answer["slice"] : null;
  const body =
    slice !== null && slice !== "board"
      ? sliceBody(slice, items, cap)
      : layout === "table"
        ? tableBody(items, cap)
        : listsBody(items, cap);
  return [...head, fenceUntrustedContent(body.join("\n"), BOARD_FENCE_ORIGIN)].join("\n");
}

/**
 * The text of a `why` answer: every line inside one fence, the item's
 * identity before it. `JSON.stringify` escapes every control character
 * inside a string; the format characters are dropped as `oneLine` drops
 * them.
 */
export function renderWhyText(answer: Readonly<Record<string, unknown>>): string {
  return [
    `why ${oneLine(String(answer["identity"] ?? ""))}`,
    fenceUntrustedContent(
      JSON.stringify(answer, null, 2).replace(/\p{Cf}/gu, ""),
      BOARD_FENCE_ORIGIN,
    ),
  ].join("\n");
}
