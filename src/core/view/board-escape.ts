/**
 * Card text as literal text (change task-board, WP15; design D13.7, D26
 * `escapeBoardText`; spec board-vault-view "Card text is written as
 * literal text"; review of WP15 and WP16, findings 1 and 4).
 *
 * A title, a condition, a project or topic name, a quote or a fact taken
 * from a record is written on the board family's pages, Kanban lines and
 * note bodies so that Markdown, the Kanban plugin and Dataview all read it
 * as the literal text:
 *
 *  - **Behind a backslash, wherever they stand:** `\` `` ` `` `*` `_` `[`
 *    `]` `<` `>` `#` `|` `^` `@` `=` `~` `%` `$` `(` `)` `:` `&` `!` `.`
 *    `+`. Each is ASCII punctuation, which CommonMark lets a backslash make
 *    literal, so a reader sees the character and no backslash. The colon
 *    keeps every Dataview inline field (`key:: value`, `[key:: value]`,
 *    `(key:: value)`) out of Dataview's index, and breaks every URL scheme
 *    a bare URL autolinks from (`http:`, `https:`, `obsidian:`, `mailto:`); the
 *    full stop breaks `www.`; `&` keeps a character reference in the text
 *    as typed; `%` stops a `%%` comment, `$` a math span.
 *  - **Two colons in a row** get the word joiner U+2060 between them, as
 *    its numeric character reference `&#8288;` (`::` is written
 *    `\:&#8288;\:`, `:::` holds two): Dataview renders an inline field from
 *    text whose backslashes are already gone, in the reading view and on a
 *    Kanban plugin card, so the backslash alone does not keep `key:: value`
 *    from rendering as a field; the joiner is invisible and keeps the two
 *    colons apart in the rendered text too.
 *  - **A leading `-`** is put behind a backslash too, so a quote or a
 *    completion behind its prefix never opens a list; leading spaces are
 *    dropped, so none opens indented code.
 *  - **The middle dot** `·` of a record is written as its numeric
 *    character reference `&#183;` (CommonMark reads a reference as the
 *    character, a backslash before `·` would stay visible): the reader sees
 *    a middle dot, and the one bare `·` of a line is the separator between
 *    a title and its facts.
 *  - Line breaks and tabs collapse to one space, so a value stays on its
 *    one line.
 *
 * No word list: the rule is by character, and by position for the leading
 * `-` and spaces. YAML frontmatter and `board.base` are not written
 * through here: their values are quoted scalars ({@link boardYamlString}),
 * where none of this is structure.
 */

/** Every character D13.7 puts behind a backslash, the record's middle dot, and a leading `-`. */
const BOARD_SPECIALS = /[\\`*_[\]<>#|^@=~%$():&!.+·]|^-/gu;

/** A record's middle dot as written: its numeric character reference. */
const MIDDLE_DOT_REFERENCE = "&#183;";

/** The word joiner written between two neighbouring colons of Markdown text: its numeric character reference. */
const WORD_JOINER_REFERENCE = "&#8288;";

/** Line breaks, tabs and the other separators a line may not hold, as one run. */
const BREAKS = /[\t\n\v\f\r\u0085\u2028\u2029]+/gu;

/** `text` as literal text on one line of a board family file. */
export function escapeBoardText(text: string): string {
  return text
    .replace(BREAKS, " ")
    .replace(/^ +/u, "")
    .replace(BOARD_SPECIALS, (c, at: number, line: string) => {
      if (c === "·") return MIDDLE_DOT_REFERENCE;
      if (c === ":" && line[at + 1] === ":") return `\\:${WORD_JOINER_REFERENCE}`;
      return `\\${c}`;
    });
}

/**
 * `value` as a YAML scalar that can never close the frontmatter or open
 * any YAML structure: a JSON string (a valid YAML double-quoted scalar),
 * with the line separators YAML 1.1 readers break on escaped as well, and
 * every colon that directly follows a colon written as the escape
 * `\u003a`, so no raw frontmatter line holds `::`: Dataview reads inline
 * fields from the raw line, so a title `x (due:: 2099-12-31)` would give
 * the note a second `due`. A YAML or JSON reader reads the same value.
 */
export function boardYamlString(value: string): string {
  return JSON.stringify(value).replace(/[\u0085\u2028\u2029]|(?<=:):/gu, (c) =>
    c === ":" ? "\\u003a" : `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}
