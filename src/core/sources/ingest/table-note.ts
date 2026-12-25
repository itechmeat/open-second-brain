/**
 * CSV and TSV table notes: source bytes in, a fenced plain-text `## Table`
 * section out. Pure, no I/O: the caller decides whether the bytes may be
 * read at all (the reach order lives in `extract-source.ts`).
 *
 * The section is fenced plain text, not a GFM table: inside a fence a
 * `[[x]]` or `#word` cell stays out of the link graph, and the chunker
 * never splits a table it does not recognise as one. Each row group sits
 * under its own `### Rows a-b` heading and repeats the header record, so
 * every chunk carries both the column names and a heading path.
 *
 * Parsing follows the delimiter the extension names: `.tsv` is TAB with no
 * quote processing (fields cannot hold a TAB or a line break); `.csv` is a
 * comma with lenient RFC 4180 quoting, read with semicolons only when the
 * first record has two or more fields with semicolons and more with
 * semicolons than with commas (the spreadsheet export whose decimal
 * separator is a comma). The first
 * record is always the header: a file on disk carries no `header=` MIME
 * parameter, and any heuristic guesses wrong on all-text tables.
 */

import { fenceFor } from "../../markdown-fence.ts";
import {
  isSecretKeyName,
  keyHidesValue,
  keyWords,
  REDACTION_PLACEHOLDER,
  redactRawOutput,
  stripPrivateAfterCodes,
  stripSignInSecrets,
  type TextPlace,
} from "../../redactor.ts";
import { countChunkTokens } from "../../text/index.ts";
import type { FrontmatterMap } from "../../text/index.ts";
import { SOURCE_FORMAT, sourceFormatOf } from "./source-formats.ts";

/** Data rows rendered at most; the rest are counted, not shown. */
export const TABLE_NOTE_MAX_ROWS = 1_000;
/** Columns rendered at most; wider records are cut at the right. */
export const TABLE_NOTE_MAX_COLUMNS = 64;
/** Code points kept per cell; a longer cell is cut and marked. */
export const TABLE_NOTE_MAX_CELL_CHARS = 256;
/** UTF-8 bytes of the rendered section at most; rows stop at the last whole group that fits. */
export const TABLE_NOTE_MAX_BYTES = 262_144;
/** Data rows per group at most. */
export const TABLE_NOTE_ROWS_PER_GROUP = 50;
/** Chunker tokens per group block at most, so one group fits one chunk. */
export const TABLE_NOTE_GROUP_MAX_TOKENS = 600;

/** The delimiter a table was read with, recorded on the page as a word. */
export const TABLE_DELIMITER = Object.freeze({
  comma: "comma",
  semicolon: "semicolon",
  tab: "tab",
} as const);

export type TableDelimiter = (typeof TABLE_DELIMITER)[keyof typeof TABLE_DELIMITER];

/** Which cap cut the rendering. Closed four-piece vocabulary (census row `TABLE_TRUNCATION`). */
export const TABLE_TRUNCATION = Object.freeze({
  /** More data rows than {@link TABLE_NOTE_MAX_ROWS}. */
  rows: "rows",
  /** A record wider than {@link TABLE_NOTE_MAX_COLUMNS}. */
  columns: "columns",
  /** A cell longer than {@link TABLE_NOTE_MAX_CELL_CHARS}. */
  cells: "cells",
  /** Row groups dropped to keep the section within {@link TABLE_NOTE_MAX_BYTES}. */
  bytes: "bytes",
} as const);

export type TableTruncation = (typeof TABLE_TRUNCATION)[keyof typeof TABLE_TRUNCATION];

/** Membership list, in the order the caps are applied. */
export const TABLE_TRUNCATIONS: ReadonlyArray<TableTruncation> = Object.freeze(
  Object.values(TABLE_TRUNCATION),
);

export function isTableTruncation(value: unknown): value is TableTruncation {
  return typeof value === "string" && (TABLE_TRUNCATIONS as ReadonlyArray<string>).includes(value);
}

/**
 * Why no table was rendered. Closed four-piece vocabulary (census row
 * `TABLE_NOTE_SKIP_REASON`). Data, not an error: the summary page and its
 * entities are written either way.
 */
export const TABLE_NOTE_SKIP_REASON = Object.freeze({
  /** A URL, an absent file or a file hidden at the caller's reach: one token for all three. */
  sourceNotLocal: "source-not-local",
  /** The bytes are not strict UTF-8. */
  notUtf8: "not-utf8",
  /** The text holds a NUL character (a binary or UTF-16 file). */
  containsNul: "contains-nul",
  /** A quoted field is still open at the end of the input; `detail` is its 1-based record number. */
  malformedQuoting: "malformed-quoting",
  /** No data record after the header. */
  empty: "empty",
} as const);

export type TableNoteSkipReason =
  (typeof TABLE_NOTE_SKIP_REASON)[keyof typeof TABLE_NOTE_SKIP_REASON];

/** Membership list, in the order a source meets the checks. */
export const TABLE_NOTE_SKIP_REASONS: ReadonlyArray<TableNoteSkipReason> = Object.freeze(
  Object.values(TABLE_NOTE_SKIP_REASON),
);

export function isTableNoteSkipReason(value: unknown): value is TableNoteSkipReason {
  return (
    typeof value === "string" && (TABLE_NOTE_SKIP_REASONS as ReadonlyArray<string>).includes(value)
  );
}

export type TableFormat = typeof SOURCE_FORMAT.csv | typeof SOURCE_FORMAT.tsv;

export interface TableNoteRendered {
  readonly rendered: true;
  readonly format: TableFormat;
  readonly delimiter: TableDelimiter;
  /** Rendered column count: the widest rendered record, capped. */
  readonly columns: number;
  /** Data records in the source, header excluded. */
  readonly rows: number;
  readonly rowsRendered: number;
  /** Every cap that cut the rendering, in {@link TABLE_TRUNCATIONS} order; empty when none. */
  readonly truncated: ReadonlyArray<TableTruncation>;
  readonly redactedCells: number;
  readonly section: string;
}

export interface TableNoteSkipped {
  readonly rendered: false;
  readonly format: TableFormat;
  readonly reason: TableNoteSkipReason;
  readonly detail?: string;
}

export type TableNoteResult = TableNoteRendered | TableNoteSkipped;

const TABLE_HEADING = "## Table";
const GROUP_HEADING_PREFIX = "### Rows ";
const FENCE_INFO = "table";
const CELL_SEPARATOR = " | ";
const NEWLINE = "\n";
const BLOCK_SEPARATOR = "\n\n";

const QUOTE = '"';
const CR = "\r";
const LF = "\n";
const NUL = "\u0000";

const DELIMITER_CHAR: Readonly<Record<TableDelimiter, string>> = Object.freeze({
  comma: ",",
  semicolon: ";",
  tab: "\t",
});

/**
 * Cell characters escaped so one record stays one line, a cell boundary
 * stays unambiguous, no rendered line opens with a backtick run (the
 * chunker closes a fence on any line that starts with three backticks,
 * whatever the opening fence's length) and no control character reaches a
 * page or a terminal. Line breaks and TAB keep their short form; every
 * other C0 control, DEL and C1 control becomes `\u{XXXX}`. Reversible:
 * `\` is escaped too.
 */
const CELL_ESCAPES: Readonly<Record<string, string>> = Object.freeze({
  "\\": "\\\\",
  "|": "\\|",
  "`": "\\`",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
});
// oxlint-disable-next-line no-control-regex -- matching control characters is the point
const CELL_ESCAPE_RE = /[\\|`\u0000-\u001f\u007f-\u009f]/g;
const CODE_POINT_HEX_DIGITS = 4;

/** `\u{XXXX}`: a control character by its code point. */
function codePointEscape(ch: string): string {
  const hex = ch.codePointAt(0)!.toString(16).toUpperCase().padStart(CODE_POINT_HEX_DIGITS, "0");
  return `\\u{${hex}}`;
}

/** Marks a cell cut at {@link TABLE_NOTE_MAX_CELL_CHARS}. */
const CUT_MARKER = "\u2026";

/**
 * Code units of a cell the value pass reads at most. A cell is cut to
 * {@link TABLE_NOTE_MAX_CELL_CHARS} anyway, so the window only has to be
 * wide enough that a credential the cap would split is still seen whole;
 * bounding it keeps one megabyte-sized cell from costing seconds.
 */
const CELL_SCAN_MAX_CHARS = 4_096;

/**
 * The value pass over a cell window: key=value credentials, private
 * regions and URL userinfo, never truncated by the redactor itself (the
 * window bounds the input and the cell cap applies after the pass).
 */
const CELL_REDACTION = Object.freeze({
  redactUrlCredentials: true,
  maxInput: Number.POSITIVE_INFINITY,
});

const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true });
const UTF8_ENCODER = new TextEncoder();

function utf8Length(text: string): number {
  return UTF8_ENCODER.encode(text).length;
}

type Records = string[][];
/** Where a field stands in the parsed text, its quotes included. */
type FieldSpan = TextPlace;
/** A quote that never closes leaves the records before the open one and the place where that one starts. */
type ParseOutcome =
  | { readonly ok: true; readonly records: Records }
  | {
      readonly ok: false;
      readonly record: number;
      readonly records: Records;
      readonly start: number;
    };

/**
 * Split `text` into records. Records end at CRLF, LF or a lone CR outside
 * quotes; a fully empty line is skipped; a final line break makes no empty
 * record. With `quoting`, a field that opens with `"` is quoted (`""` is a
 * literal quote, delimiters and line breaks are literal), text after the
 * closing quote is appended literally, and a bare `"` elsewhere is kept.
 * Stops after `maxRecords` records. With `spans`, the place of each field
 * is pushed there, record by record, and last the fields that ended before a
 * quote that never closes. Linear in the input.
 */
function parseRecords(
  text: string,
  delimiter: string,
  quoting: boolean,
  maxRecords = Number.POSITIVE_INFINITY,
  spans?: FieldSpan[][],
): ParseOutcome {
  const records: Records = [];
  let record: string[] = [];
  let recordSpans: FieldSpan[] = [];
  let field = "";
  let fieldStart = 0;
  let recordStarted = false;
  let recordStart = 0;
  let fieldStarted = false;
  let inQuotes = false;
  let i = 0;
  const endField = (): void => {
    record.push(field);
    if (spans !== undefined) recordSpans.push({ start: fieldStart, end: i });
    field = "";
    fieldStarted = false;
  };
  const endRecord = (): void => {
    endField();
    records.push(record);
    spans?.push(recordSpans);
    record = [];
    recordSpans = [];
    recordStarted = false;
  };
  while (i < text.length && records.length < maxRecords) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === QUOTE) {
        if (text[i + 1] === QUOTE) {
          field += QUOTE;
          i += 2;
          continue;
        }
        inQuotes = false;
      } else {
        field += ch;
      }
      i += 1;
      continue;
    }
    if (ch === CR || ch === LF) {
      if (recordStarted) endRecord();
      i += ch === CR && text[i + 1] === LF ? 2 : 1;
      fieldStart = i;
      continue;
    }
    if (!recordStarted) recordStart = i;
    recordStarted = true;
    if (ch === delimiter) {
      endField();
      fieldStart = i + 1;
    } else if (quoting && ch === QUOTE && !fieldStarted) {
      inQuotes = true;
      fieldStarted = true;
    } else {
      field += ch;
      fieldStarted = true;
    }
    i += 1;
  }
  if (inQuotes) {
    spans?.push(recordSpans);
    return { ok: false, record: records.length + 1, records, start: recordStart };
  }
  if (recordStarted && records.length < maxRecords) endRecord();
  return { ok: true, records };
}

/**
 * The CSV delimiter: a comma, unless the first record has two or more
 * fields with semicolons and more with semicolons than with commas. A
 * semicolon export quotes only fields holding a semicolon, so its header
 * may carry a bare comma (`Name;Price, EUR;Qty`).
 */
function csvDelimiter(text: string): TableDelimiter {
  const first = (delimiter: TableDelimiter): number => {
    const parsed = parseRecords(text, DELIMITER_CHAR[delimiter], true, 1);
    return parsed.ok ? (parsed.records[0]?.length ?? 0) : 0;
  };
  const comma = first(TABLE_DELIMITER.comma);
  const semicolon = first(TABLE_DELIMITER.semicolon);
  if (semicolon >= 2 && semicolon > comma) return TABLE_DELIMITER.semicolon;
  return TABLE_DELIMITER.comma;
}

/** Words of a column header that say the column holds the value of a setting. */
const VALUE_COLUMN_WORDS: ReadonlySet<string> = new Set(["value", "values", "val"]);
/** The column count of a plain list of names and values. */
const NAME_VALUE_COLUMNS = 2;
/** The word that ends the name of a key (`openai_key`). */
const KEY_WORD = "key";
const TOKEN_WORD = "token";
/** Words that make a name ending in {@link KEY_WORD} an ordinary one. */
const ORDINARY_KEY_WORDS: ReadonlySet<string> = new Set([
  "cache",
  "composite",
  "dedupe",
  "foreign",
  "hot",
  "idempotency",
  "index",
  "issue",
  "object",
  "partition",
  "primary",
  "public",
  "row",
  "shortcut",
  "sort",
  "translation",
  "unique",
]);
/** Words before `token` in the names of a language model's marks and of prices. */
const ORDINARY_TOKEN_WORDS: ReadonlySet<string> = new Set([
  "bos",
  "cls",
  "eos",
  "first",
  "last",
  "mask",
  "max",
  "min",
  "pad",
  "per",
  "sep",
  "special",
  "stop",
  "unk",
]);
/** Words of the text ids of an interface (`form.label.password`). */
const INTERFACE_WORDS: ReadonlySet<string> = new Set([
  "caption",
  "hint",
  "i18n",
  "label",
  "placeholder",
  "title",
  "tooltip",
]);
/** First words of a cell of several words that names a task or a switch, not a setting. */
const ACTION_WORDS: ReadonlySet<string> = new Set([
  "add",
  "allow",
  "change",
  "check",
  "create",
  "delete",
  "fix",
  "forgot",
  "forgotten",
  "generate",
  "has",
  "hide",
  "is",
  "missing",
  "needs",
  "no",
  "remove",
  "renew",
  "require",
  "requires",
  "reset",
  "revoke",
  "rotate",
  "set",
  "show",
  "test",
  "update",
]);
/** Words after a credential's name that say which one it is (`password_prod`, `Password (new)`). */
const VARIANT_WORDS: ReadonlySet<string> = new Set([
  "admin",
  "backup",
  "current",
  "dev",
  "hash",
  "live",
  "main",
  "new",
  "old",
  "prod",
  "production",
  "root",
  "staging",
  "test",
  "user",
]);
/** Headings of a second column that holds no value of a setting. */
const ORDINARY_HEADINGS: ReadonlySet<string> = new Set([
  "assignee",
  "clicks",
  "comment",
  "count",
  "datatype",
  "date",
  "definition",
  "description",
  "done",
  "frequency",
  "hits",
  "label",
  "meaning",
  "message",
  "note",
  "notes",
  "owner",
  "price",
  "priority",
  "required",
  "result",
  "sessions",
  "size",
  "state",
  "status",
  "summary",
  "text",
  "title",
  "total",
  "translation",
  "type",
  "url",
  "users",
  "views",
  "visits",
]);
/** A value that is no credential under any name: a switch, nothing, or a decimal number. */
const PLAIN_VALUE_RE = /^(?:true|false|yes|no|on|off|none|null|nil|n\/a|-|\d+\.\d+)$/i;
/** A value under a name that only ends in `key`: long, with letters and digits, and neither an id in parts nor a file. */
const KEY_VALUE_RE = /^(?=.*[A-Za-z])(?=.*\d)(?!.*\/[^/]*\.[a-z0-9]{1,5}$)[^\s:]{16,}$/i;
/** A cell that is a value rather than a heading: letters and digits meet in it again and again. */
const VALUE_CELL_RE = /^(?:\S*?(?:[A-Za-z]\d|\d[A-Za-z])){3}/;
/** Words a name cell has at most; a longer cell is a sentence. */
const NAME_CELL_MAX_WORDS = 3;
/** Code units a name cell has at most, so a long cell is never judged as a name. */
const NAME_CELL_MAX_CHARS = 128;
const SENTENCE_PUNCTUATION_RE = /[.,;:!?](?:\s|$)/u;
const WHITESPACE_RE = /\s+/u;

/** What a cell names: a credential, something with a key of its own, or neither. */
type NamedValue = "credential" | "key" | null;

/**
 * What a cell names. A credential is a name, not a sentence or a task, that
 * the redactor would hide the value of ({@link keyHidesValue}), also with a
 * word after it that says which one. One identifier of several words that
 * ends in `key` may name a credential or an id: its value decides.
 */
function namedValue(cell: string): NamedValue {
  if (cell.length > NAME_CELL_MAX_CHARS) return null;
  const name = cell.trim().replace(/[:=]$/u, "").trimEnd();
  if (name === "" || SENTENCE_PUNCTUATION_RE.test(name)) return null;
  const parts = name.split(WHITESPACE_RE);
  const words = keyWords(name);
  if (parts.length > NAME_CELL_MAX_WORDS || words.length === 0) return null;
  if (parts.length > 1 && ACTION_WORDS.has(words[0]!)) return null;
  if (name.includes(".") && words.some((word) => INTERFACE_WORDS.has(word))) return null;
  const last = words.at(-1)!;
  const before = words.at(-2) ?? "";
  if (last === KEY_WORD && ORDINARY_KEY_WORDS.has(before)) return null;
  if (last === TOKEN_WORD && ORDINARY_TOKEN_WORDS.has(before)) return null;
  if (keyHidesValue(name)) return "credential";
  let end = words.length;
  while (end > 1 && VARIANT_WORDS.has(words[end - 1]!)) end -= 1;
  if (end < words.length && keyHidesValue(words.slice(0, end).join("_"))) return "credential";
  return parts.length === 1 && words.length > 1 && last === KEY_WORD ? "key" : null;
}

/** What ends a heading that names several credentials or one of them: a number, a plural. */
const HEADING_END_RE = /(?:s?[ _-]{0,4}\d{1,4}|s)$/iu;
/** The words of a heading after its name (`Password for admin account`). */
const HEADING_PURPOSE_RE = /\s(?:for|of)\s.*$/iu;

/**
 * What the heading of a column names: what a cell names ({@link namedValue}),
 * also in the plural, numbered or with a purpose after it. A column of
 * `tokens` may hold counts, so its values decide.
 */
function namedColumn(heading: string): NamedValue {
  const named = namedValue(heading);
  if (named !== null || heading.length > NAME_CELL_MAX_CHARS) return named;
  const name = heading.trim().replace(HEADING_PURPOSE_RE, "");
  const one = namedValue(name.replace(HEADING_END_RE, ""));
  return one === "credential" && /tokens[ _-]{0,4}\d*$/iu.test(name) ? "key" : one;
}

/** Whether `value` is hidden under a name of the kind `named`. */
function hidesValue(named: NamedValue, value: string): boolean {
  if (named === "credential") return !PLAIN_VALUE_RE.test(value.trim());
  return named === "key" && KEY_VALUE_RE.test(value.trim());
}

/**
 * How the rows of a table are read as settings: the columns that hold the
 * value of a setting (empty when the table is no such list), the width of
 * the header, whether the first record is a row as well, and whether a
 * first column headed as the value may be the name of a first setting
 * (`min_value,3`), so that a row can name its credential there.
 */
interface SettingsLayout {
  readonly valueColumns: ReadonlySet<number>;
  readonly width: number;
  readonly firstRecordIsRow: boolean;
  readonly nameMayComeFirst: boolean;
}

/**
 * The layout of a table from its first record: columns headed as values, or
 * a table of exactly two columns, whose second one is the value unless its
 * heading says otherwise. In the latter the first record counts as a row,
 * because an export without a header starts with data.
 */
function settingsLayout(first: ReadonlyArray<string>): SettingsLayout {
  let width = first.length;
  while (width > NAME_VALUE_COLUMNS && first[width - 1]!.trim() === "") width -= 1;
  const headed = first.flatMap((name, column) =>
    name.length <= NAME_CELL_MAX_CHARS &&
    keyWords(name).some((word) => VALUE_COLUMN_WORDS.has(word))
      ? [column]
      : [],
  );
  const pair =
    width === NAME_VALUE_COLUMNS && !ORDINARY_HEADINGS.has(first[1]!.trim().toLowerCase());
  if (headed.length > 0) {
    const nameMayComeFirst =
      pair && headed.length === 1 && headed[0] === 0 && keyWords(first[0]!).length > 1;
    return { valueColumns: new Set(headed), width, firstRecordIsRow: false, nameMayComeFirst };
  }
  return {
    valueColumns: new Set(pair ? [1] : []),
    width,
    firstRecordIsRow: pair,
    nameMayComeFirst: false,
  };
}

/**
 * Whether the cell at each column of `record` is the value of a setting
 * named as a credential. Cells past the header belong to the value: an
 * unquoted delimiter in it splits them off. The names are read from the
 * source cells, so call this before anything in the record is hidden.
 */
function credentialValues(
  record: ReadonlyArray<string>,
  layout: SettingsLayout,
): (column: number) => boolean {
  const { valueColumns, width } = layout;
  const isValue = (column: number): boolean => valueColumns.has(column) || column >= width;
  if (valueColumns.size === 0) return () => false;
  const names = record.flatMap((cell, column) => (isValue(column) ? [] : [namedValue(cell)]));
  const named = names.includes("credential") ? "credential" : names.includes("key") ? "key" : null;
  const firstNamed = layout.nameMayComeFirst ? namedValue(record[0] ?? "") : null;
  return (column) => {
    const cell = record[column] ?? "";
    if (column > 0 && hidesValue(firstNamed, cell)) return true;
    return isValue(column) && hidesValue(named, cell);
  };
}

/** The records of a text with the place of each field, as they were read. */
interface PlacedRecords {
  readonly records: Records;
  readonly spans: ReadonlyArray<ReadonlyArray<FieldSpan>>;
}

/**
 * The readings of a table for its archived copy. One whose quoting never
 * closes is read twice: with quotes up to the open one, and line by line
 * from the first field that crosses a line break on, since a quote out of
 * place may have joined lines there.
 */
function placedRecords(text: string, delimiter: string, csv: boolean): PlacedRecords[] {
  const spans: FieldSpan[][] = [];
  const parsed = parseRecords(text, delimiter, csv, Number.POSITIVE_INFINITY, spans);
  const quoted = { records: parsed.records, spans };
  if (parsed.ok) return [quoted];
  const joined = parsed.records.findIndex((record) => record.some((cell) => /[\r\n]/u.test(cell)));
  const from = joined === -1 ? parsed.start : spans[joined]![0]!.start;
  const tail: FieldSpan[][] = [];
  const lines = parseRecords(text.slice(from), delimiter, false, Number.POSITIVE_INFINITY, tail);
  const placed = tail.map((record) =>
    record.map(({ start, end }) => ({ start: from + start, end: from + end })),
  );
  return [quoted, { records: lines.records, spans: placed }];
}

/**
 * The place of a cell without its quotes, since a code may have to end the
 * text it is in; text may follow the closing quote.
 */
function insideQuotes(text: string, span: FieldSpan, csv: boolean): FieldSpan {
  const close = csv && text[span.start] === QUOTE ? text.lastIndexOf(QUOTE, span.end - 1) : -1;
  return close > span.start ? { start: span.start + 1, end: close } : span;
}

/**
 * The text of the CSV or TSV source at `path` without its private regions and
 * the one-time codes whose words may stand in one ({@link
 * stripPrivateAfterCodes}). `tableStart` says where the table begins in the
 * text without its regions.
 */
export function visibleTableText(
  path: string,
  text: string,
  tableStart: (visible: string) => number = () => 0,
): string {
  const csv = tableFormatOf(path) === SOURCE_FORMAT.csv;
  return stripPrivateAfterCodes(text, (visible) => {
    const from = tableStart(visible);
    const table = visible.slice(from);
    const delimiter = DELIMITER_CHAR[csv ? csvDelimiter(table) : TABLE_DELIMITER.tab];
    const spans: FieldSpan[][] = [];
    parseRecords(table, delimiter, csv, Number.POSITIVE_INFINITY, spans);
    return spans.flat().map((span) => {
      const { start, end } = insideQuotes(table, span, csv);
      return { start: from + start, end: from + end };
    });
  });
}

/** `text` with the one-time codes and login links out of every cell its quoted reading finished. */
function withoutSignInCells(text: string, delimiter: string, csv: boolean): string {
  const spans: FieldSpan[][] = [];
  parseRecords(text, delimiter, csv, Number.POSITIVE_INFINITY, spans);
  const out: string[] = [];
  let copied = 0;
  for (const span of spans.flat()) {
    const { start, end } = insideQuotes(text, span, csv);
    out.push(text.slice(copied, start), stripSignInSecrets(text.slice(start, end)));
    copied = end;
  }
  out.push(text.slice(copied));
  return out.join("");
}

/**
 * The text of the CSV or TSV source at `path` with the cells that hold a
 * credential by their name replaced: the value of a setting named as one,
 * and the column headed as one, with the cells past the header under a last
 * heading. One-time codes and login links go out of their cell. Every other character stays,
 * quoting and line ends included. Private regions are expected to be taken
 * out already.
 */
export function hideTableCredentials(path: string, given: string): string {
  const csv = tableFormatOf(path) === SOURCE_FORMAT.csv;
  const delimiter = DELIMITER_CHAR[csv ? csvDelimiter(given) : TABLE_DELIMITER.tab];
  let text = given;
  let readings = placedRecords(text, delimiter, csv);
  if (readings.length > 1) {
    // The two readings part the text at different places, so the cells that
    // ended before the quote lose their codes in a pass of its own.
    text = withoutSignInCells(text, delimiter, csv);
    readings = placedRecords(text, delimiter, csv);
  }
  const first = readings.find(({ records }) => records.length > 0)?.records[0];
  if (first === undefined) return text;
  const layout = settingsLayout(first);
  const columnNames = first.slice(0, layout.width).map((name) => namedColumn(name));
  // In a list without a header a random value beside the first name shows
  // that it heads no column; the note hides the names below it all the same.
  if (layout.firstRecordIsRow && VALUE_CELL_RE.test(first[1]!.trim())) columnNames[0] = null;
  // Below a first name such as `tokens` a cell may be the name of a setting.
  const mayHoldNames =
    layout.firstRecordIsRow && columnNames[0] === "key" && namedValue(first[0]!) === null;
  const edits: { readonly span: FieldSpan; readonly text: string }[] = [];
  for (const { records, spans } of readings) {
    for (const [index, record] of records.entries()) {
      const isHeader = record === first;
      const holdsValue =
        isHeader && !layout.firstRecordIsRow ? () => false : credentialValues(record, layout);
      for (const [column, cell] of record.entries()) {
        if (cell === "") continue;
        const span = spans[index]![column]!;
        const isName = mayHoldNames && column === 0 && namedValue(cell) !== null;
        const heading =
          isHeader || isName ? null : columnNames[Math.min(column, layout.width - 1)]!;
        if (holdsValue(column) || heading === "credential" || hidesValue(heading, cell)) {
          edits.push({ span, text: REDACTION_PLACEHOLDER });
        } else if (readings.length === 1) {
          const inner = insideQuotes(text, span, csv);
          const words = text.slice(inner.start, inner.end);
          const kept = stripSignInSecrets(words);
          if (kept !== words) edits.push({ span: inner, text: kept });
        }
      }
    }
  }
  if (readings.length > 1) edits.sort((a, b) => a.span.start - b.span.start);
  const out: string[] = [];
  let copied = 0;
  for (const edit of edits) {
    // Two readings may name parts of one place; it is replaced once.
    if (edit.span.start >= copied) out.push(text.slice(copied, edit.span.start), edit.text);
    copied = Math.max(copied, edit.span.end);
  }
  out.push(text.slice(copied));
  return out.join("");
}

/** A cell cut to {@link TABLE_NOTE_MAX_CELL_CHARS} code points, the last one the marker. */
function capCell(cell: string): { readonly text: string; readonly cut: boolean } {
  // A UTF-16 length within the cap is a code-point count within it.
  if (cell.length <= TABLE_NOTE_MAX_CELL_CHARS) return { text: cell, cut: false };
  const points = Array.from(cell);
  if (points.length <= TABLE_NOTE_MAX_CELL_CHARS) return { text: cell, cut: false };
  return { text: points.slice(0, TABLE_NOTE_MAX_CELL_CHARS - 1).join("") + CUT_MARKER, cut: true };
}

function escapeCell(cell: string): string {
  return cell.replace(CELL_ESCAPE_RE, (ch) => CELL_ESCAPES[ch] ?? codePointEscape(ch));
}

/** One record as it is rendered: its line and what the caps and redaction did to it. */
interface PreparedLine {
  readonly line: string;
  readonly width: number;
  readonly redacted: number;
  readonly columnsCut: boolean;
  readonly cellsCut: boolean;
  /** Chunker tokens of {@link line}. */
  readonly tokens: number;
}

/**
 * Cut, redact, cap and escape one record. Only the first
 * {@link CELL_SCAN_MAX_CHARS} code units of a cell are read, and a cell
 * longer than that counts as cut. A cell `holdsCredential` answers for is
 * replaced whole; every other cell, header cells included (the first record may be
 * data), loses its one-time codes and login links while its line breaks
 * still stand, and goes through the value pass. No bare-token pass: it would
 * erase order ids, SKUs and hashes, which are table data.
 */
function prepareLine(
  record: ReadonlyArray<string>,
  holdsCredential: (column: number) => boolean,
): PreparedLine {
  const kept = record.slice(0, TABLE_NOTE_MAX_COLUMNS);
  let redacted = 0;
  let cellsCut = false;
  const cells = kept.map((raw, column) => {
    const windowCut = raw.length > CELL_SCAN_MAX_CHARS;
    const window = windowCut ? raw.slice(0, CELL_SCAN_MAX_CHARS) : raw;
    const clean =
      raw.length > 0 && holdsCredential(column)
        ? REDACTION_PLACEHOLDER
        : redactRawOutput(stripSignInSecrets(window), CELL_REDACTION);
    if (clean !== window) redacted += 1;
    const capped = capCell(clean);
    if (capped.cut || windowCut) cellsCut = true;
    return escapeCell(capped.text);
  });
  const line = cells.join(CELL_SEPARATOR);
  return {
    line,
    width: kept.length,
    redacted,
    columnsCut: record.length > kept.length,
    cellsCut,
    tokens: countChunkTokens(line),
  };
}

function groupHeading(first: number, last: number): string {
  return `${GROUP_HEADING_PREFIX}${first}-${last}`;
}

function renderGroup(header: string, lines: ReadonlyArray<string>, first: number): string {
  const body = [header, ...lines].join(NEWLINE);
  const fence = fenceFor(body);
  const heading = groupHeading(first, first + lines.length - 1);
  return `${heading}${BLOCK_SEPARATOR}${fence}${FENCE_INFO}${NEWLINE}${body}${NEWLINE}${fence}`;
}

function closingLine(rendered: number, total: number): string {
  return `Rendered ${rendered} of ${total} rows.`;
}

/** Data rows split into groups of at most {@link TABLE_NOTE_ROWS_PER_GROUP} rows and {@link TABLE_NOTE_GROUP_MAX_TOKENS} tokens. */
function groupRows(
  header: PreparedLine,
  rows: ReadonlyArray<PreparedLine>,
): ReadonlyArray<ReadonlyArray<PreparedLine>> {
  // Tokens are whitespace-delimited, so a group's count is the sum of its
  // lines plus the fixed lines around them (heading, fences, header).
  const overhead = countChunkTokens(renderGroup(header.line, [], 1));
  const groups: PreparedLine[][] = [];
  let current: PreparedLine[] = [];
  let tokens = overhead;
  for (const row of rows) {
    const full =
      current.length === TABLE_NOTE_ROWS_PER_GROUP ||
      (current.length > 0 && tokens + row.tokens > TABLE_NOTE_GROUP_MAX_TOKENS);
    if (full) {
      groups.push(current);
      current = [];
      tokens = overhead;
    }
    current.push(row);
    tokens += row.tokens;
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

function tableFormatOf(path: string): TableFormat {
  const format = sourceFormatOf(path);
  if (format === SOURCE_FORMAT.csv || format === SOURCE_FORMAT.tsv) return format;
  throw new TypeError(`not a table source (csv or tsv): ${path}`);
}

/**
 * Render the table note of the CSV or TSV file at `path` from its bytes.
 * Throws `TypeError` naming `path` when its extension is not a table
 * format: that is a caller error, not a property of the bytes.
 */
export function tableNote(path: string, bytes: Uint8Array): TableNoteResult {
  const format = tableFormatOf(path);
  const skip = (reason: TableNoteSkipReason, detail?: string): TableNoteSkipped =>
    detail === undefined
      ? { rendered: false, format, reason }
      : { rendered: false, format, reason, detail };

  let text: string;
  try {
    text = UTF8_STRICT.decode(bytes);
  } catch {
    return skip(TABLE_NOTE_SKIP_REASON.notUtf8);
  }
  if (text.includes(NUL)) return skip(TABLE_NOTE_SKIP_REASON.containsNul);
  // A private region follows the vault-wide rule before any parsing, so a
  // region that spans records hides every row between its tags, not only
  // the cells that hold a tag. The codes go first: a region can hold the words
  // that name one.
  text = visibleTableText(path, text);

  const delimiter = format === SOURCE_FORMAT.tsv ? TABLE_DELIMITER.tab : csvDelimiter(text);
  const parsed = parseRecords(text, DELIMITER_CHAR[delimiter], format === SOURCE_FORMAT.csv);
  if (!parsed.ok) return skip(TABLE_NOTE_SKIP_REASON.malformedQuoting, String(parsed.record));
  const [headerRecord, ...dataRecords] = parsed.records;
  if (headerRecord === undefined || dataRecords.length === 0) {
    return skip(TABLE_NOTE_SKIP_REASON.empty);
  }

  const credentialColumns = headerRecord.map((name) => isSecretKeyName(name));
  const layout = settingsLayout(headerRecord);
  // Cells past a last heading that names a credential are the rest of its value.
  const lastNamed = namedColumn(headerRecord[layout.width - 1]!);
  const header = prepareLine(
    headerRecord,
    layout.firstRecordIsRow ? credentialValues(headerRecord, layout) : () => false,
  );
  const rows = dataRecords.slice(0, TABLE_NOTE_MAX_ROWS).map((record) => {
    const holdsValue = credentialValues(record, layout);
    return prepareLine(
      record,
      (column) =>
        credentialColumns[column] === true ||
        (column >= layout.width &&
          (lastNamed === "credential" || hidesValue(lastNamed, record[column] ?? ""))) ||
        holdsValue(column),
    );
  });

  // Groups are added while the section, with room for the closing line,
  // stays within the byte cap; the last group needs no closing line when
  // nothing else was cut.
  const total = dataRecords.length;
  const reserve = utf8Length(BLOCK_SEPARATOR + closingLine(total, total));
  const groups = groupRows(header, rows);
  const blocks: string[] = [TABLE_HEADING];
  let bytesUsed = utf8Length(TABLE_HEADING);
  let rowsRendered = 0;
  let redactedCells = header.redacted;
  let columns = header.width;
  let columnsCut = header.columnsCut;
  let cellsCut = header.cellsCut;
  let bytesCut = false;
  for (const [index, group] of groups.entries()) {
    const block = renderGroup(
      header.line,
      group.map((row) => row.line),
      rowsRendered + 1,
    );
    const size = utf8Length(BLOCK_SEPARATOR + block);
    const completes = index === groups.length - 1 && rows.length === total;
    if (bytesUsed + size + (completes ? 0 : reserve) > TABLE_NOTE_MAX_BYTES) {
      bytesCut = true;
      break;
    }
    blocks.push(block);
    bytesUsed += size;
    rowsRendered += group.length;
    for (const row of group) {
      redactedCells += row.redacted;
      columns = Math.max(columns, row.width);
      columnsCut ||= row.columnsCut;
      cellsCut ||= row.cellsCut;
    }
  }
  if (rowsRendered < total) blocks.push(closingLine(rowsRendered, total));

  const cuts: Readonly<Record<TableTruncation, boolean>> = {
    rows: total > rows.length,
    columns: columnsCut,
    cells: cellsCut,
    bytes: bytesCut,
  };
  return {
    rendered: true,
    format,
    delimiter,
    columns,
    rows: total,
    rowsRendered,
    truncated: TABLE_TRUNCATIONS.filter((kind) => cuts[kind]),
    redactedCells,
    section: blocks.join(BLOCK_SEPARATOR),
  };
}

/** Every key {@link tableNoteFrontmatter} can write. */
export const TABLE_NOTE_KEYS: ReadonlyArray<string> = Object.freeze([
  "table_delimiter",
  "table_columns",
  "table_rows",
  "table_rows_rendered",
  "table_truncated",
]);

/**
 * The frontmatter keys a rendered table adds to its summary page, in the
 * pinned order; `table_truncated` only when a cap cut the rendering.
 */
export function tableNoteFrontmatter(result: TableNoteRendered): FrontmatterMap {
  const keys: FrontmatterMap = {
    table_delimiter: result.delimiter,
    table_columns: result.columns,
    table_rows: result.rows,
    table_rows_rendered: result.rowsRendered,
  };
  if (result.truncated.length > 0) keys.table_truncated = [...result.truncated];
  return keys;
}
