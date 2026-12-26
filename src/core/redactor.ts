/**
 * Best-effort secret redactor + text-field normaliser shared across
 * the Brain writers.
 *
 * The redactor catches six secret-bearing keys in four assignment
 * shapes:
 *
 *   key=value                     env-style assignments, including a
 *                                 prefixed name (`ANTHROPIC_API_KEY=…`)
 *   key: value                    YAML / log lines / single-line `key: token`
 *   "key": "value"                JSON object entries
 *   Authorization: Bearer <token> HTTP authorization header (special case)
 *
 * and login cookies: `Cookie:` and `Set-Cookie:` headers in raw text, in
 * JSON and in an HTTP archive, and the value of curl's `-b` and `--cookie`
 * ({@link redactCookies}).
 *
 * Each match keeps the key (and surrounding quoting) and replaces the
 * value with the literal `***REDACTED***`. A change to these rules may only
 * ever hide more than the release before it: a frozen copy of an earlier
 * release under `tests/fixtures/redactor-baseline/` is the floor that
 * tests/core/redactor-differential.test.ts holds this module to. The transform is
 * intentionally narrow — receipts and signals carry a disclaimer that
 * the agent must visually inspect output before posting externally.
 *
 * An optional infra-topology pass (`redactInfra`) additionally scrubs
 * bare network coordinates that carry no `key=value` shape — public
 * IPv4/IPv6 literals, `user:pass@host` URL credentials, `host:port`
 * endpoints, and internal hostnames. It is off by default (the key/value
 * passes suffice for receipts) and enabled on the artifact store, which
 * persists full tool payloads where a bare IP or internal FQDN is the
 * most common topology leak. Every infra regex is bounded (no nested
 * unbounded quantifiers), so the pass stays linear on large inputs.
 *
 * Oversized input FAILS CLOSED: rather than silently dropping the tail
 * past the scan window as if it were clean, {@link redactRawOutput}
 * appends {@link SCAN_TRUNCATED_MARKER}. {@link wasScanTruncated} lets a
 * downstream consumer holding only bytes off disk detect that marker and
 * demote/exclude the artifact instead of trusting a partially-scanned
 * payload. A caller that RAN the scan reads truncation from
 * {@link scanRawOutput} instead - content is free to quote the marker,
 * so the text is not evidence about the scan that produced it.
 *
 * `redactStructured` is the tree form, used at the export boundary and by
 * every surface that hands a configuration mapping outside the vault. It
 * redacts each string leaf and replaces any value whose KEY NAME declares
 * a credential, because a serialised document cannot be scanned safely -
 * the `key: value` pass runs to end of line and would eat a closing JSON
 * quote - and because a bare token leaf carries no assignment shape for
 * the value passes to see.
 *
 * `normaliseTextField` is the shared input sanitiser for fields that
 * land in YAML frontmatter or single-line Markdown bullets. It strips
 * C0 control characters (except `\n` and `\t`), folds the unicode line
 * separators `U+2028` / `U+2029` to `\n`, NFC-normalises, and caps
 * length to `maxLen`. The function never throws — out-of-spec input
 * is silently coerced into something safe to persist. A misrecorded
 * signal is worse than a missed one (the dream pass picks up patterns
 * from repeats); a YAML-poisoning signal is worse than either.
 */

/**
 * The single replacement token every redaction in this project emits.
 * Exported because it is now the ONE spelling: `src/core/config.ts` used
 * to carry a private `redactMapping` that wrote `[REDACTED]` instead,
 * matched five substrings against key names only, and never looked at a
 * value - three answers to "is this a secret" where there should be one.
 * That copy was collapsed into {@link redactStructured}, and its callers
 * onto this token.
 */
export const REDACTION_PLACEHOLDER = "***REDACTED***";

const PLACEHOLDER = REDACTION_PLACEHOLDER;

/** The placeholder as a regular-expression source, every metacharacter escaped. */
const PLACEHOLDER_PATTERN = PLACEHOLDER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const PRIVATE_REGION_PLACEHOLDER = "***PRIVATE***";
const PRIVATE_PLACEHOLDER_PATTERN = PRIVATE_REGION_PLACEHOLDER.replace(
  /[.*+?^${}()|[\]\\]/g,
  "\\$&",
);

/**
 * Maximum input size scanned by `redactRawOutput`. Receipts have no
 * legitimate reason to embed multi-megabyte payloads — a runaway pipe
 * of server logs is the realistic cause of an oversize input. The
 * regex pipeline is linear, so the window is a DoS bound rather than a
 * correctness limit; 1 MiB is wide enough that a secret rarely lands
 * past it, and anything that does trips the fail-closed marker below
 * rather than being dropped as if it were clean.
 */
export const MAX_REDACTOR_INPUT = 1024 * 1024;

/**
 * Stable, machine-detectable sentinel embedded in {@link SCAN_TRUNCATED_MARKER}.
 * {@link wasScanTruncated} matches on this so downstream consumers can
 * demote/exclude a partially-scanned artifact without parsing prose.
 */
const SCAN_TRUNCATED_SENTINEL = "***SCAN_TRUNCATED***";

/**
 * Appended when input exceeds the scan window. The tail past the window
 * is dropped *and* flagged: because it was never scanned, the whole
 * payload must be treated as unverified rather than clean.
 */
export const SCAN_TRUNCATED_MARKER =
  `\n\n${SCAN_TRUNCATED_SENTINEL} [redactor scan window exceeded (> 1 MiB); the unscanned tail was dropped. ` +
  `This payload was only partially scanned — treat it as unverified and inspect the raw source before sharing.]\n`;

/**
 * True when `text` carries the fail-closed marker appended by
 * {@link redactRawOutput} on oversized input. Consumers use this to
 * demote or exclude an artifact that could not be fully scanned instead
 * of trusting the redactor's output as complete.
 */
export function wasScanTruncated(text: string): boolean {
  return typeof text === "string" && text.includes(SCAN_TRUNCATED_SENTINEL);
}

/**
 * An open tag's attributes stop at the next `<` as well as at `>`: with
 * `[^>]*` a run of `<private ` with no closing bracket made every attempt
 * scan to the end of the text, quadratic in its length. A tag whose
 * attributes reach a `<` or the end of the text still opens a region
 * there, so the bound never narrows what counts as private: the rule
 * fails closed and stays linear.
 */
export const PRIVATE_OPEN_TAG_RE = /<private\b[^<>]*(?:>|(?=<)|$)/gi;
export const PRIVATE_CLOSE_TAG_RE = /<\/private>/gi;

/**
 * Canonical list of secret-bearing field names. Each entry is the
 * underscore-separated canonical form; the regex builder below makes
 * `_` and `-` interchangeable and `_` optional, so a single entry
 * `api_key` covers `api_key` / `apikey` / `api-key` automatically.
 * Don't add the visual variants here — they're already covered.
 */
export const SECRET_KEYS: ReadonlyArray<string> = [
  "api_key",
  "token",
  "access_token",
  "refresh_token",
  "bearer",
  "secret",
  "client_secret",
  "authorization",
  "private_key",
  "password",
  "passwd",
  "pwd",
  "credential",
  "credentials",
  "session_token",
];

const KEY_PATTERN = SECRET_KEYS.map((k) => k.replace(/[-_]/g, "[-_]?")).join("|");

/**
 * Identifier parts in front of a credential word inside one label (`DB_`,
 * `tenant-7-`, `app.`), for the rules that read a label from its first
 * character: a JSON key, a block key, a command-line flag.
 */
const LABEL_PREFIX = "(?:[A-Za-z0-9]+[-_.])*";

/**
 * A short suffix after the credential word: the secret half of a key pair
 * (`SECRET_KEY`, `AWS_SECRET_ACCESS_KEY`). Narrow on purpose: any wider
 * suffix (`_count`, `_type`, `_url`) names something about a credential,
 * not the credential itself.
 */
export const LABEL_SUFFIX = "[-_](?:access[-_]?)?key";

/** A whole label: identifier parts, the credential word, an optional suffix. */
const LABEL_PATTERN = `${LABEL_PREFIX}(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?`;

/**
 * Bound on the reading of a quoted value that checks every character for a
 * label ({@link keyFreeQuoted}), so that check costs a fixed amount per
 * value. It never decides where a value ends: a value is read to its real
 * closing quote however long it is and however many lines it crosses
 * ({@link closedRest}), and is unfinished only when no real closing quote
 * stands after it at all.
 */
const QUOTED_VALUE_MAX = 4096;

/**
 * A label: a credential word that a rule reads as a label of its own,
 * because a colon or an equals sign follows it (after a suffix, a closing
 * quote and white space), or because it ends a command-line flag: one or
 * two dashes where a flag may start (as {@link FLAG_VALUE_RE} reads one),
 * at most eight identifier parts (`--app.private-key`), the word. No letter
 * or digit stands right before the word, as every rule that reads a label
 * requires: a credential word glued to a word (`atoken:`) is a word of the
 * value, which no rule reads as a label, so it vetoes no reading of the
 * value it stands in.
 */
const INNER_LABEL =
  `(?<![A-Za-z0-9])(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?["']?\\s*[:=]|` +
  `(?<![A-Za-z0-9._-])-{1,2}(?:[A-Za-z0-9]+[-_.]){0,8}(?:${KEY_PATTERN})`;

/**
 * No label starts here ({@link INNER_LABEL}). A credential word with
 * neither sign nor dash is a word of the value, and no rule starts a match
 * on it.
 */
const NOT_KEY = `(?!${INNER_LABEL})`;

/**
 * How a reading escapes a quote inside a quoted value. In every reading a
 * doubled quote is an escaped one (`'it''s'`, `"say ""hi"""`): it never
 * ends the value, so the first quote of a pair can never leave the rest of
 * the value standing. `backslash` also reads a backslash and the character
 * after it as one escape; `doubled` and `none` read a backslash as an
 * ordinary character.
 */
type QuoteEscape = "backslash" | "doubled" | "none";

/**
 * What may follow a closing quote: not the same quote, which would make
 * the two a doubled quote inside the value. A quote of the other kind may
 * follow: it is as often the end of a string the value stands in
 * (`"PASSWORD='abc'"`) as the next part of a shell word, and reading it as
 * more of the value would take the rest of a JSON line with it.
 */
function closeEnds(quote: '"' | "'"): string {
  return `(?!${quote})`;
}

/** A character of a quoted value that is no quote and starts no escape; across line breaks with `lines`. */
function plainChar(quote: '"' | "'", escape: QuoteEscape, lines: boolean): string {
  return `[^${quote}${escape === "backslash" ? "\\\\" : ""}${lines ? "" : "\\r\\n"}]`;
}

/** One escape of a quoted value ({@link QuoteEscape}). */
function escapeOf(quote: '"' | "'", escape: QuoteEscape, lines: boolean): string {
  const pair = `${quote}${quote}`;
  return escape === "backslash" ? `\\\\${lines ? "[\\s\\S]" : "[^\\r\\n]"}|${pair}` : pair;
}

/**
 * The rest of a quoted value after its opening quote, through its real
 * closing quote, with no bound: runs of plain characters between escapes,
 * one repetition per escape. Each character is read one way only, so the
 * reading is linear, and the engine never gives up on a long value (it
 * gives up on a long repetition of a group with a lookahead inside, which
 * a bounded reading has, and answers no match at all).
 */
function closedRest(quote: '"' | "'", escape: QuoteEscape, lines: boolean): string {
  const plain = plainChar(quote, escape, lines);
  return `${plain}*(?:(?:${escapeOf(quote, escape, lines)})${plain}*)*${quote}${closeEnds(quote)}`;
}

/**
 * A quoted value read to its real closing quote - escapes and line breaks
 * included - and only when no label starts anywhere inside it
 * ({@link NOT_KEY}).
 *
 * The condition is what keeps a longer reading safe. Every rule here runs
 * over what the rules before it left, and a label inside a quoted value
 * may start a later match that runs on past the closing quote: a
 * `key: value` runs to the end of its line. Hiding the whole quoted span
 * would hide that label and leave its tail standing, where the shorter
 * reading left the label for the later rule to find. With no label inside,
 * no such match can start there; a credential word that is no label (no
 * sign after it, no dash before it) starts none either. With a label
 * inside, the rule falls back to the shorter reading it had before.
 *
 * The check runs on every character up to {@link QUOTED_VALUE_MAX}. A value
 * longer than that, on one line or over several, with no quote of its kind
 * inside it (escaped or doubled), is read by a second reading with no
 * bound: the text up to its closing quote holds no label. A bound
 * never decides where such a value ends; the rest of the line after it (the
 * next entry of a JSON line, its closing brace) stays as it is.
 */
function keyFreeQuoted(quote: '"' | "'", escape: QuoteEscape): string {
  const unit =
    escape === "backslash"
      ? `[^${quote}\\\\]|\\\\${NOT_KEY}[\\s\\S]|${quote}${quote}`
      : `[^${quote}]|${quote}${quote}`;
  const bounded = `${quote}(?:${NOT_KEY}(?:${unit})){0,${QUOTED_VALUE_MAX}}${quote}${closeEnds(quote)}`;
  // No quote of its kind inside, escaped or doubled: the label check up to
  // the first such quote then covers the whole value. A long value with an
  // escaped quote inside is left to the readings after this one.
  const inner = escape === "backslash" ? `[^${quote}\\\\]|\\\\[^${quote}]` : `[^${quote}]`;
  const longer =
    `${quote}(?=(?:${inner}){${QUOTED_VALUE_MAX + 1}})` +
    `(?![^${quote}]*?(?:${INNER_LABEL}))` +
    `${escape === "backslash" ? `[^${quote}\\\\]*(?:\\\\[^${quote}][^${quote}\\\\]*)*` : `[^${quote}]*`}` +
    `${quote}${closeEnds(quote)}`;
  return `(?:${bounded}|${longer})`;
}

/**
 * Identifier parts in front of a credential word, as {@link LABEL_PREFIX}
 * reads them, at most eight: the rules below read them inside a run once
 * per character that may glue a label on, and an unbounded repetition of a
 * group there is what the regular expression engine refuses on a long run,
 * answering no match at all, so the value's own reading would be lost.
 */
const GLUED_PREFIX = "(?:[A-Za-z0-9]+[-_.]){0,8}";

/** A whole credential word, a label's suffix included: no letter or digit follows it. */
const WHOLE_KEY = `(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?(?![A-Za-z0-9])`;

/**
 * Where a label, a flag or a `Bearer` scheme is glued on inside a run with
 * no whitespace: before a character that is no letter, digit or
 * identifier separator and has a whole label behind it, identifier parts
 * included (`,tenant-7-password:`), so the label stays whole for the rules
 * that read it (the token pass hides a token-shaped one whole); or before
 * an identifier separator with a whole credential word behind it
 * (`-password:`). The walk over identifier parts starts only at the first
 * kind of character, so each part is walked once.
 */
const GLUED_LABEL = `(?:[^A-Za-z0-9\\s._-]${GLUED_PREFIX}|[._-])${WHOLE_KEY}`;

/**
 * A quote that ends a string the value stands in: white space, a
 * separator, a closing bracket or the end of the text follows it
 * (`"PASSWORD='a b'", "x": 1`). A run read after a value stops before it,
 * so the string around the value keeps its closing quote and a JSON line
 * stays JSON; a run the one-word reading of 2.6.2 took whole
 * ({@link quotedWord}, a plain word) is still taken whole.
 */
const STRING_END = `["'](?:[\\s,;:)\\]}]|(?![\\s\\S]))`;

/**
 * The same quote, read where a one-word reading of 2.6.2 took the whole
 * run: only when nothing but separators and closing brackets stand between
 * it and white space or the end of the text, so the reading still takes
 * every letter and digit that one took, and leaves only the quote that ends
 * the string and the punctuation after it (`PASSWORD=abc", "x": 1`). A
 * one-word reading that took that quote would take the closing quote of a
 * value its label stands in, and that value would close nowhere.
 */
const WORD_STRING_END = `["'][,;:)\\]}]*(?:\\s|(?![\\s\\S]))`;

/**
 * A credential flag or a `Bearer` scheme glued inside a run after a
 * character that ends a word (`abc;--password x`, `abc;Bearer x`): its value
 * is the next word, after white space.
 */
const GLUED_FLAG = `[^A-Za-z0-9\\s._-](?:-{1,2}${GLUED_PREFIX}(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?|Bearer)[ \\t]`;

/** Where a one-word reading ends: white space, the end, or a quote that ends a string ({@link WORD_STRING_END}). */
const WORD_END = `(?=${WORD_STRING_END}|\\s|(?![\\s\\S]))`;

/**
 * One word: a run with no white space, up to a quote that ends a string
 * ({@link WORD_END}); or, when a label with its own sign is glued inside
 * the run (`abc,TOKEN: two words`), the rest of the line, so the label is
 * hidden with its value instead of leaving that value standing after the
 * placeholder. Read as a lazy repetition of one character class, which the
 * regular expression engine reads however long the run is; a repeated
 * group with a lookahead inside is one it gives up on past a few thousand
 * characters, answering no match at all.
 */
const WORD =
  `(?=[^\\s]*?(?:${GLUED_LABEL}["']?[ \\t]*[:=]|${GLUED_FLAG}))[^\\r\\n]+|` + `[^\\s]+?${WORD_END}`;

/**
 * An unfinished placeholder an earlier run wrote ({@link unfinishedQuote}):
 * an opening quote and the placeholder at the end of a line. It is a whole
 * value. Read as the start of a longer value it would close at a quote a
 * later line holds - one an earlier run wrote around another placeholder,
 * or an escaped one - and a second run would hide more than the first.
 * When the first run wrote it, no real closing quote followed it, so none
 * of those quotes is its close.
 */
const UNFINISHED_HELD = `["']${PLACEHOLDER_PATTERN}(?=\\r|\\n|(?![\\s\\S]))`;

/**
 * A label at the start of what a rule would read as a value (`password=`
 * at the end of a line, `API_TOKEN = abc` on the next): a credential word
 * (identifier parts in front, a suffix and a quote after it) and its sign,
 * or a credential flag. Taken as one word, the label would be hidden and
 * its own value left standing after the placeholder; so such a value is the
 * rest of its line, the label's value included ({@link LABEL_VALUE}).
 */
const LABEL_START =
  `${GLUED_PREFIX}(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?["']?[ \\t]*[:=]|` +
  `-{1,2}${GLUED_PREFIX}(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?(?![A-Za-z0-9])`;

/** A value that opens with a label ({@link LABEL_START}): the rest of its line. */
const LABEL_VALUE = `(?=${LABEL_START})[^\\r\\n]+`;

/** The characters of a `Bearer` token (RFC 6750 `b64token`, `%` escapes included). */
const BEARER_CHARS = "A-Za-z0-9._\\-+/=~%";

/**
 * The rest of a whitespace-free run after a quoted value that a rule read
 * past its first whitespace, up to a quote that ends a string the value
 * stands in ({@link STRING_END}) or up to a label glued on ({@link GLUED_LABEL}),
 * whose character stays, so the label is still glued to it on a second
 * run; a run that is itself a label from its first character is not read
 * at all. It is bounded like a quoted value. Where the value's shorter
 * reading stopped at that whitespace,
 * everything after it was left to the rules that follow; a label in this
 * run is theirs, and a tail that took it would leave its value standing.
 */
const GLUED_TAIL = `(?:(?!${GLUED_PREFIX}${WHOLE_KEY})(?:(?!${GLUED_LABEL})(?!${STRING_END})[^\\s]){0,${QUOTED_VALUE_MAX}})?`;

/**
 * A quoted value with no whitespace in it and the rest of its run: the
 * same text the one-word reading of an assignment takes, read first so a
 * value that reading already took whole is still taken whole, label words
 * glued behind it included. In double quotes a backslash escapes the
 * character after it, and in either quotes a doubled quote is an escaped
 * one, so neither is an end of the value (`'it''s here'` has whitespace in
 * it and is no such value). No bound: runs of plain characters between
 * escapes.
 */
function quotedWord(quote: '"' | "'"): string {
  const rest = `[^\\s]*?${WORD_END}`;
  return quote === '"'
    ? `"[^\\s"\\\\]*(?:(?:\\\\[^\\s]|"")[^\\s"\\\\]*)*"${closeEnds('"')}${rest}`
    : `'[^\\s']*(?:''[^\\s']*)*'${closeEnds("'")}${rest}`;
}

/** A quoted value that closes on its own line, escapes as the rule reads them, however long. */
function quotedOnOneLine(quote: '"' | "'", escape: QuoteEscape): string {
  return `${quote}${closedRest(quote, escape, false)}`;
}

/**
 * An opening quote whose value does not close on its line but on a later
 * one, read to that real closing quote ({@link closedRest}, no bound).
 */
function openAcrossLines(quote: '"' | "'", escape: QuoteEscape): string {
  return `${quote}(?!${closedRest(quote, escape, false)})${closedRest(quote, escape, true)}`;
}

/**
 * A label's quoted value that closes on a later line, as any rule may read
 * it: double quotes with backslash escapes, single quotes with them and
 * without.
 */
const LABEL_VALUE_ACROSS_LINES =
  `(?:${openAcrossLines('"', "backslash")}|${openAcrossLines("'", "backslash")}|` +
  `${openAcrossLines("'", "none")})`;

/** A line break, with the white space before it and every blank line after it. */
const ON_LATER_LINE = `[ \\t]*(?:\\r\\n?|\\n)\\s*`;

/** A credential word with no letter or digit right before it, a suffix included. */
const LABEL_WORD = `(?<![A-Za-z0-9])(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?`;

/** What closes a quoted key after its word: its quote (escaped in escaped JSON), a subscript bracket. */
const KEY_CLOSE = `(?:\\\\?["'\`]\\]?|\\])`;

/**
 * A label, where it starts, whose value goes on past its line, read up to
 * where that value's last line goes on:
 *
 * - a credential word, a quoted key's close after it or not
 *   ({@link KEY_CLOSE}), and a sign, or a flag ending in one and white
 *   space, and then a quoted value that closes on a later line (never the
 *   key's own closing quote, which a sign or white space has to follow);
 * - a quoted key whose sign or value stands on a later line than the key,
 *   as the JSON rules read white space and line breaks around the sign;
 * - an assignment whose `=` or value stands on a later line, as the
 *   assignment rules read them;
 * - a `Bearer` scheme whose token stands on a later line.
 *
 * The rules read a value to the end of a line one after the other, so the
 * rule that reads this label may have run already: taken with the rest of
 * the line, the label would be gone and its later lines would stand where
 * nothing names them.
 */
const LABEL_PAST_LINE =
  `(?:${LABEL_WORD}` +
  `(?:(?:${KEY_CLOSE}?[ \\t]*(?:=>|[:=])[ \\t]*|[ \\t]+)${LABEL_VALUE_ACROSS_LINES}|` +
  `${KEY_CLOSE}(?:[ \\t]*(?:=>|[:=])${ON_LATER_LINE}|${ON_LATER_LINE}(?:=>|[:=])\\s*)` +
  `(?:${LABEL_VALUE_ACROSS_LINES})?|` +
  `(?:[ \\t]*=>?${ON_LATER_LINE}|${ON_LATER_LINE}=>?\\s*)(?:${LABEL_VALUE_ACROSS_LINES})?)|` +
  `(?<![A-Za-z0-9])Bearer${ON_LATER_LINE}(?:${LABEL_VALUE_ACROSS_LINES})?)`;

/**
 * The same label from the first character of its word: a key's opening
 * quote, a flag's dashes and the identifier parts in front of the
 * credential word. Read only where no identifier character stands before,
 * so each word is walked once.
 */
const LABEL_PAST_LINE_START = `(?<![A-Za-z0-9._-])(?:\\\\?["'\`])?-{0,2}(?:[A-Za-z0-9]+[-_.]){0,8}${LABEL_PAST_LINE}`;

/**
 * Bound on how many labels in a row {@link LINE_REST} reads on past their
 * lines in one match. On a repetition of a group some tens of thousands
 * long, with more of the pattern after it, the regular expression engine
 * answers no match at all, and the whole value would stand.
 */
const LABELS_PAST_LINE_MAX = 256;

/**
 * The rest of a line after a value, and of every later line a label on it
 * carries its own value onto ({@link LABEL_PAST_LINE}), one after the
 * other: the line where the last such value goes on is read to its end.
 * Past {@link LABELS_PAST_LINE_MAX} such labels, the reading ends where the
 * next one starts ({@link LABEL_PAST_LINE_START}), so that label stays whole
 * for the rules that read it, this one included on its next match. The
 * readings that hide a value to the end of its line read that end so.
 *
 * In a pattern it only marks where that reading starts, at the end of a
 * value; {@link readingRegExp} compiles such a pattern and
 * {@link replaceReadings} reads the rest in code ({@link lineRestEnd}).
 * Written in the pattern as a lazy run up to the next such label, the
 * reading made the regular expression engine leave its fast path on a line
 * some hundreds of thousands of characters long, and answer no match at
 * all on a longer one, which left every value on that line standing. The
 * marker is no valid pattern by itself, so a pattern holding it that is
 * compiled any other way fails at once.
 */
const LINE_REST = "(?#rest-of-line)";

/** The next label of {@link LINE_REST} on a line, or the end of that line. */
const NEXT_LABEL_PAST_LINE_RE = new RegExp(`(${LABEL_PAST_LINE})|[\\r\\n]`, "gi");

/** Where the next label of {@link LINE_REST} starts on a line, or the end of that line. */
const NEXT_LABEL_PAST_LINE_START_RE = new RegExp(`(${LABEL_PAST_LINE_START})|[\\r\\n]`, "gi");

/**
 * The next match of `re`'s first group from `from` on the line `from`
 * stands on, or null when the line ends first. Each start is tried by the
 * engine's own search, which keeps nothing from one start to the next,
 * however long the line.
 */
function onLineAt(re: RegExp, text: string, from: number): { index: number; end: number } | null {
  re.lastIndex = from;
  const found = re.exec(text);
  if (found === null || found[1] === undefined) return null;
  return { index: found.index, end: found.index + found[0].length };
}

/** The end of the line `from` stands on. */
function lineEnd(text: string, from: number): number {
  for (let at = from; at < text.length; at += 1) {
    const unit = text.charCodeAt(at);
    if (unit === 0x0a || unit === 0x0d) return at;
  }
  return text.length;
}

/**
 * Where {@link LINE_REST} ends when it starts at `from`: the next label on
 * the line whose value goes past it is read with that value, again on the
 * line where the value ends, up to {@link LABELS_PAST_LINE_MAX} of them;
 * then the line is read to the next such label's start, or to its end.
 * The same end the pattern read by a lazy run reached: the leftmost label
 * on the line each time, read as the engine reads it there.
 */
function lineRestEnd(text: string, from: number): number {
  let at = from;
  for (let read = 0; read < LABELS_PAST_LINE_MAX; read += 1) {
    const label = onLineAt(NEXT_LABEL_PAST_LINE_RE, text, at);
    // No such label on the rest of the line, so none starts there either.
    if (label === null) return lineEnd(text, at);
    at = label.end;
  }
  return onLineAt(NEXT_LABEL_PAST_LINE_START_RE, text, at)?.index ?? lineEnd(text, at);
}

/** A {@link LINE_REST} marker of a compiled pattern. */
interface RestMark {
  /** The number of its empty group. */
  readonly group: number;
  /** The numbers of the groups around it: each ends where it does. */
  readonly enclosing: readonly number[];
}

/** A pattern with {@link LINE_REST} markers, compiled by {@link readingRegExp}. */
interface Reading {
  readonly re: RegExp;
  readonly marks: readonly RestMark[];
}

/**
 * Where the group that opens at `at` (just past its `(`) closes: the index
 * of its `)`. Escapes and character classes are stepped over.
 */
function groupClose(source: string, at: number): number {
  let depth = 0;
  for (let i = at; i < source.length; i += 1) {
    const c = source[i];
    if (c === "\\") i += 1;
    else if (c === "[") i = classClose(source, i);
    else if (c === "(") depth += 1;
    else if (c === ")") {
      if (depth === 0) return i;
      depth -= 1;
    }
  }
  return source.length;
}

/** The index of the `]` that closes the character class opening at `at`. */
function classClose(source: string, at: number): number {
  let i = at + 1;
  if (source[i] === "^") i += 1;
  for (; i < source.length && source[i] !== "]"; i += 1) if (source[i] === "\\") i += 1;
  return i;
}

/**
 * True when nothing can be read after `at` in a match that reaches it: up
 * to the end of the pattern only group closes stand there, and other
 * alternatives of a group, which a match that reached `at` did not take.
 */
function nothingAfter(source: string, at: number): boolean {
  let i = at;
  while (i < source.length) {
    if (source[i] === ")") i += 1;
    else if (source[i] === "|") i = groupClose(source, i + 1);
    else return false;
  }
  return true;
}

/**
 * Compiles a pattern whose {@link LINE_REST} markers each become an empty
 * group, and records the number of each and of the groups around it. A
 * marker must end its match ({@link nothingAfter}): the rest of the line
 * is read past it in code, and the match and those groups are extended to
 * where it ends ({@link replaceReadings}).
 */
function readingRegExp(source: string, flags: string): Reading {
  // The labels past a line are looked for as every reading reads its own.
  if (flags !== "gi")
    throw new Error("redactor: a rest-of-line reading is global and ignores case");
  const parts = source.split(LINE_REST);
  const marks: RestMark[] = [];
  const open: number[] = [];
  let group = 0;
  let built = "";
  parts.forEach((part, k) => {
    if (k > 0) {
      if (!nothingAfter(parts.slice(k).join(LINE_REST), 0)) {
        throw new Error("redactor: a rest-of-line reading must end its match");
      }
      group += 1;
      // Inside a lookaround the marker would not end the match.
      if (open.includes(-1))
        throw new Error("redactor: a rest-of-line reading inside a lookaround");
      marks.push({ group, enclosing: open.filter((g) => g > 0) });
      built += "()";
    }
    for (let i = 0; i < part.length; i += 1) {
      const c = part[i];
      if (c === "\\") i += 1;
      else if (c === "[") i = classClose(part, i);
      else if (c === "(") {
        const capturing =
          part[i + 1] !== "?" ||
          (part[i + 2] === "<" && part[i + 3] !== "=" && part[i + 3] !== "!");
        if (capturing) group += 1;
        const lookaround = !capturing && /^\?(?:[=!]|<[=!])/.test(part.slice(i + 1, i + 4));
        open.push(capturing ? group : lookaround ? -1 : 0);
      } else if (c === ")") open.pop();
    }
    built += part;
  });
  const re = new RegExp(built, flags);
  if (new RegExp(`${built}|`, flags).exec("")!.length - 1 !== group) {
    throw new Error("redactor: the groups of a rest-of-line reading were miscounted");
  }
  return { re, marks };
}

/**
 * `text.replace(reading, replace)` for a pattern compiled by
 * {@link readingRegExp}: where a {@link LINE_REST} marker took part in a
 * match, the match, and every group around the marker, run on to where
 * {@link lineRestEnd} ends, and the next match starts there. `replace` gets
 * what `String.prototype.replace` gives a function, without the markers'
 * groups.
 */
function replaceReadings(
  text: string,
  reading: Reading,
  replace: (match: string, ...rest: any[]) => string,
): string {
  const { re, marks } = reading;
  const isMark = new Set(marks.map((mark) => mark.group));
  let out = "";
  let last = 0;
  re.lastIndex = 0;
  for (let found = re.exec(text); found !== null; found = re.exec(text)) {
    const start = found.index;
    let end = start + found[0].length;
    const values: Array<string | undefined> = [...found];
    const mark = marks.find((m) => found[m.group] !== undefined);
    if (mark !== undefined) {
      const restEnd = lineRestEnd(text, end);
      const rest = text.slice(end, restEnd);
      for (const g of mark.enclosing) values[g] = `${values[g] ?? ""}${rest}`;
      end = restEnd;
    }
    const groups = values.slice(1).filter((_, i) => !isMark.has(i + 1));
    out += text.slice(last, start) + replace(text.slice(start, end), ...groups, start, text);
    last = end;
    re.lastIndex = end > start ? end : end + 1;
  }
  return out + text.slice(last);
}

/**
 * A quoted value that does not close on its line but on a later one, read
 * to its real closing quote however far that is ({@link closedRest}, with
 * no bound, so a long value is never cut at the end of its first line and
 * its later lines left standing), and then to the end of that line. The
 * closing quote it finds may be the opening quote of a later label's
 * value; that label is inside this value then, and reading on to the end of
 * the line hides the value it opened instead of leaving it standing behind
 * a label that is gone. A label after the closing quote whose own value
 * goes on past that line is read with its value, to the end of the line
 * where that value goes on ({@link LINE_REST}). A quote that closes
 * nowhere is an unfinished value ({@link unfinishedQuoted}).
 */
function quotedAcrossLines(quote: '"' | "'", escape: QuoteEscape): string {
  return `${openAcrossLines(quote, escape)}${LINE_REST}`;
}

/**
 * A quoted value that never closes: an opening quote with no real closing
 * quote after it, on its line or any later one ({@link closedRest}, which
 * has no bound, so a long value that closes is never taken for one),
 * escapes as the rule reads them, read to the end of the line. A value that
 * closes on a later line is read there ({@link quotedAcrossLines}). Every rule tries it
 * after its readings of a value that closes, so it takes only a value none
 * of them could end; it then hides the whole rest of the line, where a
 * one-word reading hid the first word and left the rest of the value
 * standing. The value is replaced by a placeholder that stays unfinished
 * ({@link unfinishedQuote}).
 */
function unfinishedQuoted(quote: '"' | "'", escape: QuoteEscape): string {
  return `${quote}(?!${closedRest(quote, escape, true)})[^\\r\\n]*`;
}

/**
 * The token of a `Bearer` value, read as the Bearer pass reads one, up to
 * a label glued inside its run with its own sign after it
 * (`abc=password: …`), which is the rules' that follow. A credential word
 * glued inside the token with no sign after it is part of the token. The
 * token is read one character at a time up to where it ends, with no
 * bound, so a long token is never cut and left standing; a lazy repetition
 * of one character class keeps that linear, where a repeated group with a
 * lookahead inside is refused by the regular expression engine on a long
 * run.
 */
const BEARER_TOKEN = `[${BEARER_CHARS}]+?(?=${GLUED_LABEL}["']?[ \\t]*[:=]|[^${BEARER_CHARS}]|(?![\\s\\S]))`;

/**
 * The value of an assignment whose value is one word (`key=value`, a
 * credential flag's value): a quoted value that the one-word reading
 * takes whole is taken that way; a quoted value with whitespace in it is
 * read to its real closing quote when no credential word stands inside it,
 * and on through the rest of its run up to a glued label
 * ({@link GLUED_TAIL}); a `Bearer` value is the scheme word and its token;
 * anything else is one word. A quoted value that holds a credential word
 * and crosses a line break is read to its real closing quote and then to
 * the end of that line ({@link quotedAcrossLines}), so no line of it stays.
 * With `whole` (the rules that run after the block rules, after the rule
 * of a label inside the value has read it), such a value on one line is
 * read to its closing quote too. Without it (the env rule, which runs
 * before the rules of most labels), it is read to its closing quote and
 * on to the end of its line: everything the rule of the label inside it
 * would hide on that line is hidden with it, and no word of the value
 * between its first word and that label is left standing. An end of a line
 * is read on through a later line a label on it carries its value onto
 * ({@link LINE_REST}).
 * A placeholder with a label or another placeholder glued behind it, with
 * a label glued on directly, or with a quote that ends a string after it
 * ({@link STRING_END}), is the value such a reading left on an earlier run:
 * it is the whole value, so a second run changes nothing.
 */
function wordValue(singleQuoteEscape: QuoteEscape, whole: boolean): string {
  const quoted = [
    UNFINISHED_HELD,
    quotedWord('"'),
    quotedWord("'"),
    `${keyFreeQuoted('"', "backslash")}${GLUED_TAIL}`,
    `${keyFreeQuoted("'", singleQuoteEscape)}${GLUED_TAIL}`,
    ...(whole
      ? [
          `${quotedOnOneLine('"', "backslash")}${GLUED_TAIL}`,
          `${quotedOnOneLine("'", singleQuoteEscape)}${GLUED_TAIL}`,
        ]
      : [
          `${quotedOnOneLine('"', "backslash")}${LINE_REST}`,
          `${quotedOnOneLine("'", singleQuoteEscape)}${LINE_REST}`,
        ]),
    quotedAcrossLines('"', "backslash"),
    quotedAcrossLines("'", singleQuoteEscape),
    unfinishedQuoted('"', "backslash"),
    unfinishedQuoted("'", singleQuoteEscape),
  ];
  return (
    `${quoted.join("|")}|${LABEL_VALUE}|Bearer[ \\t]+${LABEL_VALUE}|` +
    `Bearer[ \\t]+${BEARER_TOKEN}${GLUED_TAIL}|` +
    `${PLACEHOLDER_PATTERN}(?=${GLUED_LABEL}|${GLUED_PREFIX}${WHOLE_KEY}|[^A-Za-z0-9\\s]${PLACEHOLDER_PATTERN}|${STRING_END})|${WORD}`
  );
}

/**
 * Credential field-identifier fragments matched ONLY against a mapping's
 * key NAME, never against free text. `key` lives here rather than in
 * {@link SECRET_KEYS} because a bare `key: value` line in prose is not a
 * credential assignment and redacting every one of them would mangle
 * ordinary text, while a configuration entry whose identifier contains
 * `key` (`openai_key`, `keyfile`, `signing_key`) reliably is one. It is a
 * field identifier, not a prose word - the same class as every other
 * literal in this module.
 */
const SECRET_KEY_NAME_FRAGMENTS: ReadonlyArray<string> = ["key"];

/**
 * Matches anywhere inside an identifier, because configuration keys
 * compose (`telegram_bot_token`, `openrouter_api_key`).
 */
const SECRET_KEY_NAME_RE = new RegExp(
  `(?:${KEY_PATTERN}|${SECRET_KEY_NAME_FRAGMENTS.join("|")})`,
  "i",
);

/**
 * True when a mapping key's NAME declares its value to be a credential.
 * Takes `unknown` so a key read back off disk needs no pre-check.
 */
export function isSecretKeyName(name: unknown): boolean {
  return typeof name === "string" && SECRET_KEY_NAME_RE.test(name);
}

/**
 * The words of a key, split at separators and at camel-case humps
 * (`githubToken`, `APIKey`, `x-api-key`), lower-cased.
 */
export function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/gu, "$1_$2")
    .replace(/([A-Z])([A-Z][a-z])/gu, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((word) => word !== "");
}

/** Whether `words` end with `tail`. */
function endsWithWords(words: readonly string[], tail: readonly string[]): boolean {
  return (
    tail.length <= words.length &&
    tail.every((word, k) => words[words.length - tail.length + k] === word)
  );
}

/**
 * Whether a key's words end with a credential word ({@link SECRET_KEYS}),
 * in any case and spelling (`api_key`, `apiKey`, `APIKEY`), with any words
 * in front (`githubToken`, `db.password`) and optionally the secret half
 * of a key pair after it (`secretKey`, `secret_access_key`).
 */
function credentialKeyWords(key: string): boolean {
  const words = keyWords(key);
  for (const tail of [[], ["key"], ["access", "key"]]) {
    if (!endsWithWords(words, tail)) continue;
    const head = words.slice(0, words.length - tail.length);
    for (const secret of SECRET_KEYS) {
      const parts = secret.split("_");
      if (endsWithWords(head, parts) || head.at(-1) === parts.join("")) return true;
    }
  }
  return false;
}

/**
 * Whether a JSON entry under `key` holds a credential: the raw redactor
 * hides its value in a serialised row (`"token": …`, `"db_password": …`),
 * or the key's words end with a credential word ({@link credentialKeyWords}).
 */
export function keyHidesValue(key: string): boolean {
  const entry = JSON.stringify({ [key]: 0 });
  return (
    redactRawOutput(entry, { maxInput: Number.POSITIVE_INFINITY }) !== entry ||
    credentialKeyWords(key)
  );
}

// `key=value` (env-style): value runs to whitespace or end of line.
//
// The key may be the SUFFIX of a longer identifier, and the boundary here
// has to say so explicitly. `\b` was what stood in this position, and `_`
// is a word character, so the boundary never fired after one:
// `export ANTHROPIC_API_KEY=…` and `MY_DB_PASSWORD=…` - the single most
// common shape a credential takes in a shell line, a `.env` file or an
// agent transcript - both passed through this pass untouched while the
// unprefixed `API_KEY=…` was caught. What still came out redacted in the
// common cases came out that way through the vendor-prefix rule on the
// VALUE (`sk-…`, `ghp_…`), not through this key-name pass, so a
// non-vendor secret under a prefixed name left verbatim.
//
// `(?<![A-Za-z0-9])` is the replacement: the key may begin at the start of
// the identifier or immediately after a `_` / `-` separator, which is how
// a prefixed environment variable is spelled, and nowhere else. It stays
// deliberately narrow at both ends. `--max-tokens=4096` keeps its value,
// because `token` there is followed by `s` rather than by the assignment.
// `MYTOKEN=…` also keeps its value, because `TOKEN` starts mid-identifier
// with no separator in front of it - the same under-match `\b` already
// had, left in place rather than widened into every word that happens to
// end in a secret name.
//
// A label may also carry a short suffix after the credential word, the
// spelling of a key pair's secret half (`SECRET_KEY=`,
// `AWS_SECRET_ACCESS_KEY=`); {@link ENV_SUFFIXED_RE} reads those.
//
// The value runs to whitespace. A value that opens with a quote and has
// whitespace inside is read to its real closing quote instead - escapes and
// line breaks included - when no credential word stands inside it
// ({@link keyFreeQuoted}), and on through the rest of its run up to a
// label glued behind it, which keeps its own value; otherwise it is read
// as before. A `Bearer <token>` value is one value, the scheme word and
// the whole token, because the Bearer pass below can no longer see a
// scheme word this pass has replaced ({@link wordValue}).
const ENV_RE = readingRegExp(
  `(?<![A-Za-z0-9])(${KEY_PATTERN})(\\s*=>?\\s*)(${wordValue("none", false)})`,
  "gi",
);

/**
 * The same assignment under a label with a suffix after the credential
 * word ({@link LABEL_SUFFIX}). It runs after every other rule, on what they
 * left, so it only ever hides more; a quoted value is read to its real
 * closing quote ({@link wordValue}). `mark` may stand before the value.
 */
function envSuffixedRe(mark: string): Reading {
  return readingRegExp(
    `(?<![A-Za-z0-9])((?:${KEY_PATTERN})${LABEL_SUFFIX})(\\s*=>?\\s*(?:${mark})?)(${wordValue("none", true)})`,
    "gi",
  );
}
const ENV_SUFFIXED_RE = envSuffixedRe("");

/**
 * The value behind a mark {@link markSuffixedValues} set after its sign: the
 * mark keeps the value's place when the token pass has replaced its label.
 */
function markedValueRe(mark: string): Reading {
  return readingRegExp(`(${mark})()(${wordValue("none", true)})`, "gi");
}

/**
 * A `Bearer <placeholder>` header value the Bearer pass already redacted:
 * the colon rules leave it as it stands, scheme word included. A header's
 * token is one word; what follows it on the line (another header or flag
 * of a one-line command) is read by its own rules.
 */
const BEARER_HEADER_DONE = `Bearer\\s+${PLACEHOLDER_PATTERN}`;

// `key: value` outside of JSON quoting. Excludes the `"key": ...` JSON
// shape and the `Authorization: Bearer X` header (handled below).
//
// The separator is horizontal whitespace ONLY. With `\s*` it matched
// across a newline, so `password:\nnext_key: kept` read the FOLLOWING
// line as this key's value and deleted a key that was never a secret. A
// value on the next line is not a value; a value indented under the key
// is a block, and {@link YAML_SECRET_BLOCK_RE} owns that case.
//
// An unquoted value runs to the end of the line, and it is never left out
// because an earlier pass already put a placeholder into it: on a line that
// holds several secrets that placeholder stands for another secret, and the
// text around it is still this value. A quoted value is read to its real
// closing quote - escapes and line breaks included - when no credential
// word stands inside it ({@link keyFreeQuoted}); otherwise to its closing
// quote on its own line, an escaped or doubled quote no close, and when
// that quote is on a later line on to the end of that line: the quote may
// open a later label's value, and the label is inside this value then. An
// end of a line is read on through a later line a label on it carries its
// own value onto ({@link LINE_REST}): the rule of that label may have run
// already. The replacement keeps the value's line breaks. A value that
// never closes runs to the end of its line and keeps an unfinished
// placeholder ({@link unfinishedQuote}).
// A `Bearer <placeholder>` value is the header the
// Bearer pass already redacted: it is matched as a unit and left as it
// stands, scheme word included, and the rest of the line is read on.
const COLON_VALUE_RE = readingRegExp(
  `(?<!")\\b(${KEY_PATTERN})([ \\t]*:[ \\t]*)` +
    `(${UNFINISHED_HELD}|${keyFreeQuoted('"', "backslash")}|${keyFreeQuoted("'", "doubled")}|` +
    `${quotedOnOneLine('"', "backslash")}${LINE_REST}|${quotedOnOneLine("'", "doubled")}${LINE_REST}|` +
    `${quotedAcrossLines('"', "backslash")}|${quotedAcrossLines("'", "doubled")}|` +
    `"[^"]*"${LINE_REST}|'[^']*'${LINE_REST}|${BEARER_HEADER_DONE}|(?=[^\\r\\n])${LINE_REST})`,
  "gi",
);

/**
 * A `key: "value"` (or `key="value"`) whose quoted value crosses a line
 * break, read before the single-line rules. An earlier `key: value` on the same line runs to the
 * end of the line, and that end can sit inside this quoted value: it would
 * then take this label with it and leave the value's later lines standing.
 * Replaced first - the placeholder followed by the value's own line breaks
 * - the value keeps every line where it was, and the earlier value still
 * ends where it ended. Only a value with no credential word inside, as
 * {@link keyFreeQuoted} explains; a value without a line break is left to
 * the rules below. The label is read like {@link COLON_WIDE_RE} reads one,
 * from a lookbehind: a pattern that walks identifier parts from every start
 * position is quadratic on a long run of them.
 */
const COLON_QUOTED_LINES_RE = new RegExp(
  `(?<![A-Za-z0-9])((?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?)([ \\t]*[:=][ \\t]*)` +
    `(${UNFINISHED_HELD}|${keyFreeQuoted('"', "backslash")}|${keyFreeQuoted("'", "doubled")})`,
  "gi",
);

/**
 * `key: value` under a label {@link COLON_VALUE_RE} does not read: a label
 * with identifier parts in front (`DB_PASSWORD:`, `tenant-7-password:`,
 * `app.token:`), a label with a suffix (`secret_key:`), or a label right
 * after a quote (`"password: …` inside a string). It runs after that rule,
 * on the text it left, so it only ever hides more. A quoted value is read
 * like that rule reads one: to its real closing quote when no credential
 * word stands inside it, else on its own line, else across line breaks and
 * on to the end of the closing quote's line ({@link quotedAcrossLines}).
 */
const COLON_WIDE_RE = readingRegExp(
  `(?<![A-Za-z0-9])((?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?)([ \\t]*:[ \\t]*)` +
    `(${UNFINISHED_HELD}|${keyFreeQuoted('"', "backslash")}|${keyFreeQuoted("'", "doubled")}|` +
    `${quotedOnOneLine('"', "backslash")}${LINE_REST}|${quotedOnOneLine("'", "doubled")}${LINE_REST}|` +
    `${quotedAcrossLines('"', "backslash")}|${quotedAcrossLines("'", "doubled")}|` +
    `${BEARER_HEADER_DONE}|(?=[^\\r\\n])${LINE_REST})`,
  "gi",
);

const REDACTED_BEARER_VALUE_RE = new RegExp(`^Bearer\\s+${PLACEHOLDER_PATTERN}$`, "i");

/**
 * A command-line flag that names a credential (`--api-key`,
 * `--oauth2-bearer`, `-password`). The name has to END in the credential
 * word, so `--max-tokens` and `--token-file` are not one, and a negation
 * (`--no-password`) takes no value.
 */
const SECRET_FLAG_PATTERN = `-{1,2}(?!no[-_])${LABEL_PATTERN}`;

/**
 * `--password value` inside a command line held as one string: the word
 * after the flag is its value, whatever its first character, read like an
 * env value (`--password = value` included, `=` and all; {@link wordValue}).
 * It runs after the colon rules, on the text they left, so it only ever
 * hides more.
 */
const FLAG_VALUE_RE = readingRegExp(
  `(?<![A-Za-z0-9._-])(${SECRET_FLAG_PATTERN})([ \\t]+)` +
    `((?:=[ \\t]*)?(?:${wordValue("none", true)}))`,
  "gi",
);

/**
 * A terminal colour or style code: the escape byte, or one of the ways it is
 * written out, `[`, its numbers and a letter; or the one-character form.
 */
const COLOUR_CODE =
  "(?:(?:\\u001b|\\^\\[|\\\\(?:x1b|u001b|u\\{1b\\}|0?33|e))\\[|\\u009b)[0-9;:]*[A-Za-z]";

/**
 * A secret key whose value CONTINUES on more-indented lines: a block
 * scalar (`token: |`), a block list, or a nested mapping. The whole
 * continuation is replaced as one unit, because replacing the first line
 * alone orphans the rest - `token: |` became `token: ***REDACTED***`
 * followed by its still-readable indented block, and
 * `token:\n  - a\n  - b` became `token:\n  ***REDACTED***\n  - b`.
 *
 * Colour codes may stand in front of the indent.
 *
 * The backreference pins the continuation to a deeper indent than the
 * key, so a following key at the same level is never swallowed. Blank
 * lines inside the block belong to it (a block scalar may hold them); the
 * block ends at the first non-blank line that is not indented deeper.
 *
 * The head reads the whitespace after the colon once: two whitespace runs
 * side by side around the optional block indicator split a long run of
 * spaces every possible way before giving up, quadratic in its length. The
 * block indicator takes its chomping and indentation marks in either
 * order (`|-2`, `|2-`), and a comment may end the head.
 */
const BLOCK_HEAD_TAIL = `[ \\t]*:[ \\t]*(?:[|>](?:[+-]?\\d{0,2}|\\d{1,2}[+-])[ \\t]*)?(?:#[^\\r\\n]*)?\\r?\\n`;

const YAML_SECRET_BLOCK_RE = new RegExp(
  `^((?:${COLOUR_CODE})*)([ \\t]*)(${LABEL_PATTERN})${BLOCK_HEAD_TAIL}` +
    "(?:(?:[ \\t]*\\r?\\n)*\\2[ \\t]+[^\\r\\n]*\\r?\\n?)+",
  "gim",
);

/**
 * The same block under a list-item key (`- token: |`). The key stands
 * after the dash, so the mapping it belongs to is indented by the dash and
 * the gap after it: the continuation has to be deeper than that column,
 * which the backreferences spell as the item's indent, one character for
 * the dash, the gap, and at least one more. A sibling key of the same item
 * (`  other: x`) sits exactly at that column and is never swallowed.
 */
const YAML_SECRET_LIST_BLOCK_RE = new RegExp(
  `^((?:${COLOUR_CODE})*)([ \\t]*)-([ \\t]+)(${LABEL_PATTERN})${BLOCK_HEAD_TAIL}` +
    "(?:(?:[ \\t]*\\r?\\n)*\\2[ \\t]\\3[ \\t]+[^\\r\\n]*\\r?\\n?)+",
  "gim",
);

/**
 * The sign of a JSON or Python-literal entry: a colon, an equals sign, or
 * a hash rocket read whole. An equals sign with `>` after it is the rocket,
 * never a sign with a value `>` after it: read so when the rule declined
 * the quoted value after the rocket, the key would be taken with `>` as its
 * value, and the rules after it, which read the key, would find it gone and
 * leave the value standing.
 */
const ENTRY_SIGN = `(?:=>|[:=](?!>))`;

/**
 * An unquoted value of a JSON or Python-literal entry: a number, a literal,
 * or any other bare word, read whole up to white space or the separator or
 * bracket that ends it. It stops at white space: read further, it would
 * take a later label on the line and the opening quote of its value. Read as a number or a literal only, the rest of a
 * word that opens like one (`nullabc`, `0xabc`) was left standing.
 */
const BARE_ENTRY_VALUE = `[^\\s"',:{}\\[\\]][^\\s,}\\]]*`;

/** Bound on the length of the next member's key {@link NEXT_MEMBER} reads. */
const MEMBER_KEY_MAX = 256;

/**
 * A key that starts a member of an object or a literal: its opening quote
 * follows `{` or a comma, white space and line breaks allowed between them.
 * Read after the quote, so the look back runs once per quote, over the
 * white space before it only.
 */
const MEMBER_KEY_START = `(["'])(?<=[{,]\\s*["'])`;

/**
 * What follows a value that is a whole member of an object or a literal:
 * the next member's quoted key and its sign after a comma (a key of at most
 * {@link MEMBER_KEY_MAX} characters with no escape in it), or the brace that
 * closes the object, then only more closing brackets and a comma before
 * the end of the line. White space and line breaks are allowed before the
 * comma or the brace. Any other text after the value (a quoted string with
 * no sign after it, prose after the brace) is no proof that the value is a
 * member.
 */
const NEXT_MEMBER =
  `(?=\\s*(?:,\\s*(?:"[^"\\\\\\r\\n]{0,${MEMBER_KEY_MAX}}"|'[^'\\\\\\r\\n]{0,${MEMBER_KEY_MAX}}')\\s*(?::|=>)|` +
  `\\}(?:[ \\t]*[}\\]])*[ \\t]*(?:,[ \\t]*)?(?:\\r|\\n|(?![\\s\\S]))))`;

/**
 * A quoted value of a member read to its real closing quote on its line,
 * when the next member or the closing brace follows that quote
 * ({@link NEXT_MEMBER}): the value is a whole string of the object, so a
 * label inside it names nothing past its closing quote, and the whole
 * string is hidden with it while the next members stay. A value that no
 * such text follows is left to the readings that hide a value with a label
 * inside it to the end of its line.
 */
function entryValue(quote: '"' | "'"): string {
  return `${quotedOnOneLine(quote, "backslash")}${NEXT_MEMBER}`;
}

/**
 * A member of an object or a literal under a credential key
 * (`{"db_password": "…", "next": …}`, `{'password': '…'}`): the key
 * starts a member ({@link MEMBER_KEY_START}), a colon or `=>` follows it, and
 * its quoted value is a whole member ({@link entryValue}). Only such a value
 * is hidden to its closing quote with a label inside it. An assignment, a
 * subscript, a flag or prose with the same key is left to
 * {@link JSON_ENTRY_RE}, {@link JSON_WIDE_ENTRY_RE} and the rules after
 * them, where a value with a label inside is hidden to the end of its line.
 */
const JSON_MEMBER_RE = new RegExp(
  `(${MEMBER_KEY_START}${LABEL_PATTERN}\\2\\s*(?::|=>)\\s*)` +
    `(${entryValue('"')}|${entryValue("'")})`,
  "gi",
);

// `"key": "value"` JSON entries. Every value, a number or a literal
// included, becomes a JSON string, so the entry stays valid JSON. A quoted
// value is taken whole here when no label stands inside it
// ({@link keyFreeQuoted}). With one inside, a member of an object was read
// before ({@link JSON_MEMBER_RE}); in any other place (an assignment, a
// subscript) the label may name what follows the closing quote, so a value
// that closes on a later line is hidden to its close and the rest of that
// line ({@link quotedAcrossLines}), and one that closes on its own line is
// left to the rules after this one, which hide it to the end of its line.
const JSON_ENTRY_RE = readingRegExp(
  `("(?:${KEY_PATTERN})"\\]?\\s*${ENTRY_SIGN}\\s*)(${UNFINISHED_HELD}|${keyFreeQuoted('"', "backslash")}|${quotedAcrossLines('"', "backslash")}|${unfinishedQuoted('"', "backslash")}|${BARE_ENTRY_VALUE})`,
  "gi",
);

/**
 * A JSON or Python-literal entry under a key {@link JSON_ENTRY_RE} does not
 * read: a key with identifier parts around the credential word
 * (`"db_password"`, `"secret_key"`), or a key in single quotes
 * (`{'password': …}`). No rule before read these entries, so the value is
 * taken whole only when no credential word stands inside it; a member of
 * an object with one inside is read before ({@link JSON_MEMBER_RE}). A
 * value with one inside that closes on a later line is hidden to its close
 * and the rest of that line ({@link quotedAcrossLines}): read line by line,
 * the label's rule would end at its own line and leave the later lines of
 * the value standing.
 */
const JSON_WIDE_ENTRY_RE = readingRegExp(
  `((["'\`])${LABEL_PATTERN}\\2\\]?\\s*${ENTRY_SIGN}\\s*)` +
    `(${UNFINISHED_HELD}|${keyFreeQuoted('"', "backslash")}|${keyFreeQuoted("'", "backslash")}|` +
    `${quotedAcrossLines('"', "backslash")}|${quotedAcrossLines("'", "backslash")}|` +
    `${unfinishedQuoted('"', "backslash")}|${unfinishedQuoted("'", "backslash")}|` +
    `${BARE_ENTRY_VALUE})`,
  "gi",
);

/**
 * The same entries once more, after every other rule: a quoted value that
 * still stands is read to its real closing quote with no check for a label
 * inside it. {@link JSON_WIDE_ENTRY_RE} leaves a value with a label inside
 * to the rule that reads that label, since hiding it whole would hide the
 * label and leave the label's own value, which may run past the closing
 * quote, standing; a value no such rule took is the key's value all the
 * same, so it is hidden here. A value a rule already took in part is read
 * to the quote that now closes it.
 */
const JSON_WIDE_LAST_RE = readingRegExp(
  `((["'\`])${LABEL_PATTERN}\\2\\]?\\s*${ENTRY_SIGN}\\s*)` +
    `(${UNFINISHED_HELD}|${quotedOnOneLine('"', "backslash")}|${quotedOnOneLine("'", "backslash")}|` +
    `${quotedAcrossLines('"', "backslash")}|${quotedAcrossLines("'", "backslash")}|` +
    `${unfinishedQuoted('"', "backslash")}|${unfinishedQuoted("'", "backslash")})`,
  "gi",
);

// `Authorization: Bearer <token>` header. COLON_VALUE_RE already
// redacts `authorization: ...` lines, but the canonical HTTP header is
// common enough that we preserve the `Bearer ` prefix for readability
// and only replace the token portion.
//
// After `bearer = value`, which {@link ENV_RE} has already redacted, the
// "token" is the assignment sign and that placeholder: both go as one, so
// the line does not end up with two placeholders side by side.
const BEARER_RE = new RegExp(
  `\\b(Bearer\\s+)(${LABEL_VALUE}|=\\s*${PLACEHOLDER_PATTERN}|[${BEARER_CHARS}]+)`,
  "gi",
);

/**
 * The body of a value in escaped quotes, read as the string inside the
 * string reads it: the text decodes once to the inner string, where a
 * backslash escapes the character after it. In the text, two backslashes
 * are the inner backslash, so they and the escape or character after them
 * (a backslash and a quote: an inner quote that is no close) are one
 * character of the value; any other escape (a backslash and `n`) and any
 * other character are one too; a backslash and the value's quote alone is
 * no body: it is the close. Each place is read one way only, so the reading
 * is linear. `\\2` is the quote of the regular expression it stands in.
 */
const ESCAPED_BODY = `(?:\\\\\\\\(?:\\\\[^\\r\\n]|[^\\\\\\r\\n])|\\\\(?!\\\\|\\2)[^\\r\\n]|[^\\\\\\r\\n])*`;

/**
 * A JSON entry inside a JSON string, its quotes escaped
 * (`{\\"password\\":\\"abc\\"}` in a logged payload): the value in escaped
 * quotes up to the escaped quote its own escapes leave unescaped
 * ({@link ESCAPED_BODY}), when a separator, a closing bracket, an escaped
 * line break or the end follows it; else, when no such close stands on the
 * line, to the end of the line; or a bare word. Replaced by the placeholder
 * in escaped quotes, so the outer string stays a string.
 */
const ESCAPED_JSON_ENTRY_RE = new RegExp(
  `(\\\\(["'])${LABEL_PATTERN}\\\\\\2\\s*:\\s*)` +
    `(\\\\\\2${ESCAPED_BODY}\\\\\\2(?=\\s*(?:[,}\\]]|\\\\[nrt]|(?![\\s\\S])))|\\\\\\2[^\\r\\n]*|[^\\s,}\\]\\\\]+)`,
  "gi",
);

// A bare JSON Web Token: three base64url segments joined by dots. The
// shape carries no key=value assignment for the passes above and no
// vendor prefix for the token pass, and the canonical 20-character
// header slips HIGH_ENTROPY_TOKEN_RE's 24-character gate - so under the
// token pass the payload and signature were eaten while the header
// stayed, announcing a credential and naming its algorithm. Default-on:
// a JWT is a bearer credential wherever it appears, not only where a
// key names it.
//
// The header prefix anchors the match, while matching any three
// dot-separated base64url runs would also claim ordinary dotted
// identifiers. A compact header `{"` encodes to `eyJ`; a header written
// with whitespace after the brace encodes to `eyA` (`{ `), `ewo` (`{\n`),
// `ew0` (`{\r`) or `ewk` (`{\t`), so all five open the match. The header
// segment must be at least 12 characters in total (a real header is far
// longer), which keeps short dotted words such as `ewok.a.b` prose.
// Segments are bounded (64 KiB each, room for a large claims payload),
// so the pass stays linear on large inputs.
const JWT_RE =
  /\b(?:eyJ|eyA|ewo|ew0|ewk)[A-Za-z0-9_-]{9,65533}(?:\.[A-Za-z0-9_-]{4,65536}){2}(?![A-Za-z0-9_-])/g;

// ----- Infra-topology detectors (opt-in via `redactInfra`) ------------------
//
// These scrub network coordinates that carry no key=value shape, so the
// assignment passes above never see them. Every regex uses only bounded
// repetition ({m,n}) — no nested unbounded quantifiers — so the pass is
// linear and cannot be driven into catastrophic backtracking (ReDoS) by
// a large adversarial input.

/** A single dotted-quad octet (0-255), used to compose IPv4 patterns. */
const IPV4_OCTET = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
/** A syntactically-valid IPv4 literal (four octets). */
const IPV4 = `${IPV4_OCTET}(?:\\.${IPV4_OCTET}){3}`;

// `scheme://user:pass@host` — strip the embedded credentials but keep the
// scheme and `@host` for readability. Run first so the host that follows
// is still available to the host/port passes below.
//
// The password class is `[^\s@]+`, not `[^\s/@]+`: a generated database
// password routinely carries `/`, and with the old class the regex failed
// the match ENTIRELY - both the user and the password left verbatim, a
// wider leak than if the pass had never run. The username may be EMPTY -
// a password-only authority is a spelling connection strings really use
// (`scheme://:pass@host`) - while the colon between the halves stays
// mandatory and adjacent, so a URL whose path carries an `@` but no
// userinfo colon is untouched. Every class still cannot cross whitespace,
// the `://` scheme anchor and the `@` anchor are kept. The anchors alone do
// not keep the pass linear: a run that never meets its terminator is
// rescanned from every word boundary, which is quadratic on a long line of
// `a://b:` or `a.` repeats. Each run therefore has a length bound (scheme
// 32, user 256, password 4096 characters), so a start position costs at
// most a fixed number of steps; a password longer than the bound is not
// recognised by this pass.
//
// Because the password class crosses `/`, a `host:port/path@x` URL would
// read the port colon as the userinfo colon and swallow the host, the port
// and half the path (`http://localhost:5173/@vite/client`). The lookahead
// rejects a colon followed by 1-5 digits and then `/`: that is a port and a
// path, not a password. Two accepted trade-offs, both as on main: a slash
// password that begins with 1-5 digits (`bob:8080/x@host`) is missed, and a
// query or fragment directly after a port with an `@` in it
// (`example.com:443?x@y`) is still read as userinfo - far rarer than a
// password such as `123?secret`, which this keeps redacted.
const BASIC_AUTH_URL_RE =
  /\b([a-zA-Z][a-zA-Z0-9+.-]{0,31}:\/\/)([^\s/:@]{0,256}):(?!\d{1,5}\/)([^\s@]{1,4096})@/g;

// The userinfo of an address whose scheme was hidden as a token
// (`Authorization: Bearer https://user:pass@host`), which the pass above no
// longer finds. A run stops at a quote that ends the string it stands in, and
// at the next such address, so many of them in a row are each read once. A
// quote right before the colon belongs to the user name, unless a space or the
// start of a value follows, as after a quoted key.
const HIDDEN_SCHEME_USERINFO_RE = new RegExp(
  `(${PLACEHOLDER_PATTERN}://)(?:(?:(?!${STRING_END})[^\\s/:@]|["'](?=:[^\\s"'[{])){0,256}:(?!\\d{1,5}/)(?:(?!${STRING_END}|${PLACEHOLDER_PATTERN}://)[^\\s@]){1,4096}|` +
    `(?:(?!${STRING_END})[^\\s/:?#@]){1,4096})@(?:(?:(?!${STRING_END})[^\\s/?#@]){1,4096}@)*`,
  "g",
);

// `ipv4:port` — a reachable service endpoint. Redacted whole regardless of
// whether the address is public or private (the port is what leaks the
// service). Runs before the bare-IPv4 pass so the port form is caught first.
const IPV4_PORT_RE = new RegExp(`\\b${IPV4}:\\d{1,5}\\b`, "g");

// `fqdn:port` — a named service endpoint (`db.example.com:5432`). The final
// label is alphabetic, so this never collides with `ipv4:port`. A negative
// lookahead skips source-file extensions (`index.js:42`, `app.ts:128`) so
// diagnostics and stack frames are not mistaken for service endpoints when
// `redactInfra` runs over tool output (e.g. ArtifactStore.put).
const FQDN_PORT_SOURCE_EXTS =
  "js|ts|tsx|jsx|py|json|rs|go|java|rb|php|c|cc|cpp|cxx|h|hpp|css|scss|sass|less|" +
  "html|htm|xml|yaml|yml|toml|ini|cfg|md|markdown|sh|bash|sql|vue|svelte|gradle|" +
  "kt|swift|scala|clj|ex|exs|erl|elm|dart|lua|pl|pm|r|jl|tf|lock|map|txt|csv|log";
const FQDN_PORT_RE = new RegExp(
  "\\b(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\\.)+(?!(" +
    FQDN_PORT_SOURCE_EXTS +
    "):\\d)[a-zA-Z]{2,63}:\\d{1,5}\\b",
  "g",
);

// Internal hostnames — FQDNs under a private/self-hosted suffix
// (`db.internal`, `svc.cluster.local`, `host.corp`, …). These reveal
// internal topology even without a port.
const INTERNAL_HOST_RE =
  /\b(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+(?:internal|intranet|localdomain|local|lan|corp|home)\b/gi;

// Bare IPv6 literals: either a full 8-group address or any `::`-compressed
// form. Requiring `::` or 8 groups keeps `HH:MM:SS`-style timestamps (only
// two colons, no `::`) from being mistaken for an address. Every quantifier
// is bounded.
const IPV6_RE = new RegExp(
  "(?<![\\w:.])(?:" +
    // full 8 groups
    "(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}" +
    "|" +
    // `::`-compressed with leading groups (e.g. 2001:db8::1, fe80::)
    "(?:[0-9A-Fa-f]{1,4}:){0,6}[0-9A-Fa-f]{1,4}::(?:[0-9A-Fa-f]{1,4}:){0,6}[0-9A-Fa-f]{0,4}" +
    "|" +
    // leading `::` (e.g. ::1, ::ffff:1.2.3.4-style prefix)
    "::(?:[0-9A-Fa-f]{1,4}:){0,6}[0-9A-Fa-f]{1,4}" +
    ")(?![\\w:.])",
  "g",
);

// Bare IPv4 literal not part of a longer dotted run (excludes version
// strings like `1.2.3.4.5` and `v1.2.3`). Public-only: the callback skips
// private/reserved ranges.
const IPV4_BARE_RE = new RegExp(`(?<![\\w.])${IPV4}(?![\\w.])`, "g");

/** RFC 1918 / loopback / link-local / CGNAT / multicast+reserved IPv4. */
function isPrivateOrReservedIPv4(ip: string): boolean {
  const octets = ip.split(".");
  const a = Number.parseInt(octets[0] ?? "", 10);
  const b = Number.parseInt(octets[1] ?? "", 10);
  if (a === 0 || a === 10 || a === 127) return true; // this-network, private, loopback
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 169 && b === 254) return true; // link-local
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // multicast + reserved (224+)
  return false;
}

/** Loopback / unspecified / link-local (fe80::/10) / unique-local (fc00::/7). */
function isPrivateOrReservedIPv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::" || lower === "::1") return true;
  if (/^fe[89ab]/.test(lower)) return true; // link-local
  if (/^f[cd]/.test(lower)) return true; // unique-local
  return false;
}

// ----- Bare high-entropy token detector (opt-in via `redactTokens`) ---------
//
// Credential tokens passed as bare positional values carry no key=value
// shape for the assignment passes to latch onto (e.g. an argv like
// `["mytool", "sk-abc123"]`). Two complementary shapes are scrubbed:
// well-known vendor-prefixed keys, and long mixed-class runs that look
// like an API key or hash. Every quantifier is bounded, so the pass stays
// linear and cannot be driven into catastrophic backtracking.

/**
 * Vendor-prefixed credential tokens (OpenAI/Stripe `sk-`/`sk_`/`rk_`/`pk_`,
 * GitHub `ghp_`/`gho_`/…/`github_pat_`, Slack `xox?-`, AWS `AKIA…`, Google
 * `AIza…`, GitLab, Doppler, Supabase, Cloudflare). The recognizable prefix
 * is what lets a short token like `sk-abc123` be caught without a length
 * gate that would also hit ordinary words.
 *
 * Where the vendor publishes a length, it is the floor here:
 *   - GitLab lists its prefixes (docs.gitlab.com/security/tokens) and
 *     makes the part after one of 20 characters or more, which keeps
 *     `gldt-model-name` a name; `glpat-` is read from 6 on, as before. A
 *     routable token carries a version, a length and a checksum after two
 *     dots (docs.gitlab.com/development/cells/http_router).
 *   - Doppler publishes the expressions themselves
 *     (docs.doppler.com/reference/auth-token-formats).
 *   - Supabase documents the prefixes of its secret key and its access
 *     token, no length; a publishable key is public and stays.
 *   - Cloudflare: `cfk_`, `cfut_`, `cfat_` and 40 characters with a
 *     checksum, `cfoat_` with no length
 *     (developers.cloudflare.com/fundamentals/api/get-started/token-formats).
 *     The older tokens have no prefix; the bare-run rule below reads those
 *     that are not plain hexadecimal.
 *   - Telegram: the id of the bot, a colon and the key
 *     (core.telegram.org/bots/api). It has no prefix, so the key must mix
 *     cases and digits: `12345:` before a long file name is a line number.
 */
const VENDOR_TOKEN_RE = new RegExp(
  [
    "\\b(?:sk|rk|pk)[-_][A-Za-z0-9._-]{3,200}",
    "\\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{6,255}",
    "\\bgithub_pat_[A-Za-z0-9_]{6,255}",
    "\\bxox[baprs]-[A-Za-z0-9-]{6,200}",
    "\\bAKIA[0-9A-Z]{16}\\b",
    "\\bAIza[0-9A-Za-z._-]{10,100}",
    "\\bgl(?:pat-[A-Za-z0-9_-]{6,300}|" +
      "(?:oas|dt|rtr?|cbt|jsrt|ptt|ft|imt|agent|wt|soat|ffct|hcat)-[A-Za-z0-9_-]{20,300})" +
      "(?:\\.[0-9a-z]{2}\\.[0-9a-z]{9})?",
    "\\bdp\\.(?:ct|pt|st|sa|said|scim|audit)\\.(?:[a-z0-9_-]{2,35}\\.)?[A-Za-z0-9]{40,200}",
    "\\b(?:sb_secret|sbp)_[A-Za-z0-9_-]{16,200}",
    "\\bcf(?:k|ut|at)_[A-Za-z0-9_-]{40,200}",
    "\\bcfoat_[A-Za-z0-9._-]{16,200}",
    "(?<!\\d)\\d{5,16}:(?=[A-Za-z0-9_-]{0,63}[a-z])(?=[A-Za-z0-9_-]{0,63}[A-Z])" +
      "(?=[A-Za-z0-9_-]{0,63}\\d)[A-Za-z0-9_-]{30,64}(?![A-Za-z0-9_-])",
  ].join("|"),
  "g",
);

/**
 * A long bare run that mixes letters and digits — the shape of an
 * unprefixed API key, session id, or hash. Length-gated (≥ 24) so ordinary
 * words and short ids are never touched, with bounded repetition so the
 * lookaheads stay linear.
 */
const HIGH_ENTROPY_TOKEN_RE =
  /\b(?=[A-Za-z0-9_-]{24,200}\b)(?=[A-Za-z0-9_-]{0,199}[A-Za-z])(?=[A-Za-z0-9_-]{0,199}\d)[A-Za-z0-9_-]{24,200}\b/g;

/**
 * A CONTENT ADDRESS: a hexadecimal run, optionally dash-grouped. Digests
 * (`sha256`, git object ids), canonical uuids and the hashed directory
 * names they end up in all have this shape, and all three are identifiers
 * a knowledge bundle has to carry unchanged - a wikilink target
 * `[[Brain/artifacts/<sha256>.json]]` that comes back as a placeholder is
 * a corrupted restore on the export/import round trip, not a mangled copy.
 *
 * Excluding the shape costs the high-entropy pass any credential that is
 * pure hexadecimal. That is the narrower risk: credentials in this
 * ecosystem carry a vendor prefix (caught by {@link VENDOR_TOKEN_RE}
 * regardless of alphabet) or mix alphabets beyond hexadecimal, while
 * content addresses are pervasive in every vault this exports.
 */
const CONTENT_ADDRESS_RE = /^[0-9a-fA-F]+(?:-[0-9a-fA-F]+)*$/;

function isContentAddress(run: string): boolean {
  return CONTENT_ADDRESS_RE.test(run);
}

/**
 * A SIGNAL ID: `sig-<YYYY-MM-DD>-<slug>`, the filename and frontmatter
 * `id` every taste signal in a Brain vault carries, and the target every
 * preference's `_evidenced_by` wikilink points at. The same carve-out
 * argument as {@link CONTENT_ADDRESS_RE}, arriving through a second
 * shape: 26 characters of `[A-Za-z0-9_-]` mixing letters and digits, not
 * pure hexadecimal, so `HIGH_ENTROPY_TOKEN_RE` claimed it. A slug of nine
 * characters is enough to cross the gate, which is routine, so an export
 * shipped `_evidenced_by: ["[[***REDACTED***]]"]` and the import wrote
 * that back verbatim - reporting a full success while every preference
 * that lost a signal id landed on ONE dangling wikilink. A placeholder is
 * a constant, so replacing an identifier merges the things it identified.
 *
 * The carve-out is the SHAPE, not the prefix: an ISO date, then lowercase
 * alphanumeric runs joined by dashes, which is exactly what `slugify`
 * emits plus the `-<n>` collision suffix `allocateAndCreate` appends. A
 * credential wearing a `sig-` prefix is still redacted whenever it fails
 * either half - no ISO date, or the mixed case, underscore or other
 * punctuation a slug cannot carry - which covers every credential format
 * this redactor was written against.
 *
 * It is not an absolute, and the earlier wording here said it was. A
 * secret that is entirely lowercase alphanumeric AND is written behind
 * `sig-` AND behind an ISO date passes: `sig-2026-08-16-<secret>` is
 * indistinguishable from a signal id whose slug happens to be that
 * string, because at that point it IS one by shape. Nothing narrower
 * would do without keying on the prefix, which is what the paragraph
 * above rejects - and a key wearing three disguises to reach a Brain
 * signal filename is a different threat from the one this pass is for.
 */
const SIGNAL_ID_RE = /^sig-\d{4}-\d{2}-\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

function isSignalId(run: string): boolean {
  return SIGNAL_ID_RE.test(run);
}

/**
 * True when a high-entropy run is an IDENTIFIER this boundary must hand
 * through unchanged rather than a payload it may replace. One predicate
 * so the two passes that ask the question - the bare-token replacer and
 * the identifier scan - cannot drift into disagreeing about what an
 * identifier is.
 */
function isPreservedIdentifier(run: string): boolean {
  return isContentAddress(run) || isSignalId(run);
}

/**
 * A base64 credential: the shape `HIGH_ENTROPY_TOKEN_RE` cannot see,
 * because its class excludes `+` and `/`. An AWS secret access key
 * (`wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY`) splits into sub-runs of
 * 13, 21 and 5 under that class - each below the 24-gate - so it passed
 * verbatim while its paired `AKIA…` id was caught, leaking the half that
 * matters.
 *
 * Narrow on purpose, because this class of run is also what long paths
 * and embedded blobs look like:
 *   - the MAXIMAL run is 32 to 64 characters (a blob runs to thousands
 *     and is left whole; a shorter run is not a credential);
 *   - it carries at least one `+`, `/` or `=`, since a pure-alphanumeric
 *     run is already {@link HIGH_ENTROPY_TOKEN_RE}'s job;
 *   - it mixes upper, lower and digit;
 *   - it neither starts nor ends with `/`, so a rooted path cannot match
 *     from its first character.
 *
 * What remains reachable is a long extension-less mixed-case path inside
 * prose - a `.`, `-` or `_` anywhere in it breaks the run - and at an
 * egress boundary that copy is recoverable where a leaked key is not.
 */
const BASE64_SECRET_RE = new RegExp(
  "(?<![A-Za-z0-9+/=])" +
    "(?=[A-Za-z0-9+/=]{32,64}(?![A-Za-z0-9+/=]))" +
    "(?=[A-Za-z0-9+/=]{0,63}[a-z])" +
    "(?=[A-Za-z0-9+/=]{0,63}[A-Z])" +
    "(?=[A-Za-z0-9+/=]{0,63}\\d)" +
    "(?=[A-Za-z0-9+/=]{0,63}[+/=])" +
    "[A-Za-z0-9+=][A-Za-z0-9+/=]{30,62}[A-Za-z0-9+=]",
  "g",
);

/** The end of a label a base64 run may hold, and the start of what follows its sign. */
const BASE64_RUN_END_RE = /[A-Za-z0-9+/=]{0,64}$/;
const BASE64_RUN_START_RE = /^[A-Za-z0-9+/=]{0,64}/;

/** A value that is the name of a cookie header. */
const COOKIE_HEAD_VALUE_RE = /^["']?(?:set[-_]?)?cookie2?["']?(?::|$)/i;
/** Whether a cookie header starts in `value` and goes on behind it: no quote closes around it. */
function opensCookieHeader(value: string): boolean {
  const quote = /^["']/.exec(value)?.[0];
  const closed = quote !== undefined && value.length > 1 && value.endsWith(quote);
  return !closed && COOKIE_HEAD_VALUE_RE.test(value);
}
/** The end of a cookie's name and its sign inside a base64 run. */
const COOKIE_IN_RUN_RE = /cookie2?[-_]?(?:headers?|string|value|jar)?=/i;
/** Characters before a run that may belong to such a name. */
const COOKIE_BEFORE_RUN = 16;

/**
 * The cookies whose name stands inside a base64 run of the token pass
 * (`SESSION_COOKIE=sid=...`), hidden before that pass takes the name with
 * the sign and leaves the later pairs. What stands before the name in the
 * run goes too, and so does a rest that proves to be no cookie. `mark` is a
 * character the text does not hold.
 */
function redactCookiesInRuns(text: string, mark: string): string {
  let found = false;
  const cut = text.replace(BASE64_SECRET_RE, (run: string, offset: number) => {
    const before = text.slice(Math.max(0, offset - COOKIE_BEFORE_RUN), offset);
    const at = `${before}${run}`.search(COOKIE_IN_RUN_RE) - before.length;
    if (at < -before.length) return run;
    found = true;
    return at <= 0 ? run : `${PLACEHOLDER}${mark}${run.slice(at)}`;
  });
  if (!found) return text;
  return redactCookies(cut)
    .replace(new RegExp(`${mark}([A-Za-z0-9]{1,20}=)(?=${PLACEHOLDER_PATTERN})`, "gi"), "$1")
    .replace(new RegExp(`${mark}[A-Za-z0-9+/=]*`, "g"), "");
}

/**
 * Set `mark` before every value {@link ENV_SUFFIXED_RE} reads, so that the
 * value is still found when the token pass takes its label for a token,
 * whatever token shape that is. A base64 run of the token pass may hold the
 * label's last word, the sign and the start of the value; there the run and
 * the whole value are replaced at once, unless the value opens with the name
 * of a cookie header, whose cookie is still to be read.
 */
function markSuffixedValues(text: string, mark: string): string {
  return replaceReadings(
    text,
    ENV_SUFFIXED_RE,
    (_match: string, key: string, sep: string, value: string) => {
      const label = BASE64_RUN_END_RE.exec(key)![0];
      const run = `${label}${sep}${BASE64_RUN_START_RE.exec(value)![0]}`;
      if (run.search(BASE64_SECRET_RE) !== 0) return `${key}${sep}${mark}${value}`;
      const start = `${key.slice(0, key.length - label.length)}${PLACEHOLDER}`;
      return COOKIE_HEAD_VALUE_RE.test(value) ? `${start}${mark}${value}` : start;
    },
  );
}

/**
 * Hide the values behind `mark` and take the mark out. A value that opens
 * with the name of a cookie header keeps its mark when `beforeCookies` is
 * set: the cookie pass reads past the end of that value, and what it does
 * not take is hidden after it.
 */
function hideMarkedValues(text: string, mark: string, beforeCookies: boolean): string {
  if (!text.includes(mark)) return text;
  return replaceReadings(
    text,
    markedValueRe(mark),
    (match: string, _mark: string, sep: string, value: string, ...where: unknown[]) =>
      beforeCookies && COOKIE_HEAD_VALUE_RE.test(value)
        ? match
        : wordValueReplacement(match, "", sep, value, ...where),
  );
}

function redactBareTokens(text: string): string {
  return text
    .replace(VENDOR_TOKEN_RE, PLACEHOLDER)
    .replace(BASE64_SECRET_RE, PLACEHOLDER)
    .replace(HIGH_ENTROPY_TOKEN_RE, (run: string) =>
      isPreservedIdentifier(run) ? run : PLACEHOLDER,
    );
}

/**
 * The credential half of the infra pass, split out so a caller can take
 * it WITHOUT the topology half. `user:pass@host` is a credential by any
 * reading; a bare public IP or an internal FQDN is topology. An export of
 * authored knowledge wants the first and not the second, because
 * redacting every `host:port` in a knowledge bundle mangles legitimate
 * references for a class of leak the operator already controls by
 * choosing the destination.
 *
 * Also the first step of {@link redactSpecifierCredentials}.
 */
function redactUrlCredentials(text: string): string {
  return text.replace(BASIC_AUTH_URL_RE, (_m, scheme: string) => `${scheme}${PLACEHOLDER}@`);
}

/**
 * Query parameter keys whose value is a credential in a module source or
 * import specifier: the Terraform git getter's `sshkey`, S3 and GCS
 * signing and access-key parameters, and the generic token, password and
 * signature names. Matched without regard to case.
 */
export const CREDENTIAL_QUERY_KEYS: ReadonlyArray<string> = Object.freeze([
  "sshkey",
  "token",
  "access_token",
  "password",
  "secret",
  "signature",
  "sig",
  "key",
  "aws_access_key_id",
  "aws_access_key_secret",
  "aws_secret_access_key",
  "aws_access_token",
  "x-amz-signature",
  "x-amz-credential",
  "x-amz-security-token",
  "x-goog-signature",
  "x-goog-credential",
]);

const CREDENTIAL_QUERY_KEY_SET: ReadonlySet<string> = new Set(CREDENTIAL_QUERY_KEYS);

/** A Terraform go-getter forcing prefix (`git::`, `s3::`, `gcs::`), kept as written. */
const GETTER_PREFIX_RE = /^[a-z0-9]+::/i;

/** Schemes whose userinfo has no conventional login: a bare user there is a token. */
const TOKEN_USERINFO_SCHEMES: ReadonlySet<string> = new Set([
  "http:",
  "https:",
  "git+http:",
  "git+https:",
]);

/**
 * A user name that reads as a login (`git`, `deploy`) rather than a token;
 * kept on the schemes where a bare login is conventional (`ssh://git@`).
 */
const PLAUSIBLE_LOGIN_RE = /^[a-z_][a-z0-9._-]{0,31}$/;

function decodedKey(raw: string): string {
  try {
    return decodeURIComponent(raw.replaceAll("+", " ")).toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

/** `search` with the value of every credential key replaced, or null when none matched. */
function redactCredentialQuery(search: string): string | null {
  if (search.length <= 1) return null;
  let changed = false;
  const pairs = search
    .slice(1)
    .split("&")
    .map((pair) => {
      const eq = pair.indexOf("=");
      if (eq < 0 || !CREDENTIAL_QUERY_KEY_SET.has(decodedKey(pair.slice(0, eq)))) return pair;
      changed = true;
      return `${pair.slice(0, eq + 1)}${PLACEHOLDER}`;
    });
  return changed ? `?${pairs.join("&")}` : null;
}

/**
 * The credential query pass for a specifier the URL parser refuses (the
 * scp-like `git@host:org/repo?sshkey=...` form, a host without a scheme):
 * the text between the first `?` and the first `#` after it is read as the
 * query.
 */
function redactUnparsedQuery(specifier: string): string {
  const start = specifier.indexOf("?");
  if (start < 0) return specifier;
  const hash = specifier.indexOf("#", start);
  const end = hash < 0 ? specifier.length : hash;
  const search = redactCredentialQuery(specifier.slice(start, end));
  return search === null
    ? specifier
    : `${specifier.slice(0, start)}${search}${specifier.slice(end)}`;
}

/**
 * The credential pass for a module source or import specifier. Covered:
 * the `user:password@` pair of any scheme ({@link redactUrlCredentials}),
 * a password containing `@`, a bare userinfo of an http(s) or git+http(s) URL (a token,
 * with or without a go-getter prefix such as `git::`), a userinfo of any
 * other scheme that does not read as a login (`ssh://git@` is kept), and
 * the value of every {@link CREDENTIAL_QUERY_KEYS} parameter. A specifier
 * that does not parse as a URL gets the `user:password@` pass and the
 * query pass ({@link redactUnparsedQuery}), not the bare-userinfo one; a
 * credential in a path segment, a fragment or an unnamed query key is not
 * recognised. A specifier with nothing to redact is returned
 * byte-identical; a redacted one is re-serialised by the URL parser.
 */
export function redactSpecifierCredentials(specifier: string): string {
  const basic = redactUrlCredentials(specifier);
  const prefix = GETTER_PREFIX_RE.exec(basic)?.[0] ?? "";
  let url: URL;
  try {
    url = new URL(basic.slice(prefix.length));
  } catch {
    return redactUnparsedQuery(basic);
  }
  let changed = false;
  if (url.password !== "") {
    url.username = PLACEHOLDER;
    url.password = "";
    changed = true;
  } else if (
    url.username !== "" &&
    url.username !== PLACEHOLDER &&
    (TOKEN_USERINFO_SCHEMES.has(url.protocol) || !PLAUSIBLE_LOGIN_RE.test(url.username))
  ) {
    url.username = PLACEHOLDER;
    changed = true;
  }
  const search = redactCredentialQuery(url.search);
  if (search !== null) {
    url.search = search;
    changed = true;
  }
  return changed ? `${prefix}${url.href}` : basic;
}

function redactInfraTopology(text: string): string {
  // Credentials first, so the host that follows is still available to the
  // host/port passes below - the order this pass has always run in.
  let out = redactUrlCredentials(text);
  out = out.replace(IPV4_PORT_RE, PLACEHOLDER);
  out = out.replace(FQDN_PORT_RE, PLACEHOLDER);
  out = out.replace(INTERNAL_HOST_RE, PLACEHOLDER);
  out = out.replace(IPV6_RE, (match: string) =>
    isPrivateOrReservedIPv6(match) ? match : PLACEHOLDER,
  );
  out = out.replace(IPV4_BARE_RE, (match: string) =>
    isPrivateOrReservedIPv4(match) ? match : PLACEHOLDER,
  );
  return out;
}

// ----- Keeping a redacted frontmatter block parseable -----------------------
//
// The placeholder opens with `*`, which YAML reads as an ALIAS node. A
// placeholder written unquoted into a mapping value therefore makes the
// whole block unparseable to Obsidian and to every spec-compliant reader -
// while this repository's own lenient parser accepts it, which is how the
// defect shipped. Any pass can put a placeholder there (the key-name rule,
// the bare-token pass), so the quoting is applied once at the end over the
// frontmatter block rather than at each producer.

/** Leading `---` fenced block of a markdown document, captured in parts. */
const FRONTMATTER_BLOCK_RE = /^(---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/;

/** `key: ***REDACTED***…` at the start of a mapping value. */
const FRONTMATTER_SCALAR_RE = new RegExp(
  `^([ \\t]*[^\\s#][^:\\r\\n]*:[ \\t]*)(${PLACEHOLDER_PATTERN}[^\\r\\n]*)$`,
  "gm",
);

/**
 * `key: "***REDACTED***" more` - a quoted placeholder with more text after
 * it on the line. The colon rule writes this when a quoted value has more
 * text after its closing quote: the value ends there, and a secret after it
 * is replaced on its own. In YAML the rest of the line is ONE scalar, and a
 * quoted scalar with text after it does not parse, so inside frontmatter
 * the value is collapsed to the one quoted placeholder. A tail that is only
 * a comment is valid YAML and is kept.
 */
const FRONTMATTER_QUOTED_TAIL_RE = new RegExp(
  `^([ \\t]*[^\\s#][^:\\r\\n]*:[ \\t]*)("${PLACEHOLDER_PATTERN}"|'${PLACEHOLDER_PATTERN}')[ \\t]+[^\\s#][^\\r\\n]*$`,
  "gm",
);

/** `- ***REDACTED***…` at the start of a block-list item. */
const FRONTMATTER_ITEM_RE = new RegExp(
  `^([ \\t]*-[ \\t]+)(${PLACEHOLDER_PATTERN}[^\\r\\n]*)$`,
  "gm",
);

/**
 * `[***REDACTED***]` - a placeholder as an item of a FLOW sequence or
 * mapping. `formatFrontmatter` writes lists inline, so `aliases:` comes
 * back as `[…]` and the two line-anchored rules above never see it. Same
 * alias node, same parse error, one position further in.
 */
const FRONTMATTER_FLOW_ITEM_RE = new RegExp(
  `([[{,][ \\t]*)(${PLACEHOLDER_PATTERN})(?=[ \\t]*[,\\]}])`,
  "g",
);

function quoteYamlScalar(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function quoteRedactedFrontmatter(text: string): string {
  if (!text.startsWith("---")) return text;
  return text.replace(
    FRONTMATTER_BLOCK_RE,
    (_match, open: string, body: string, close: string) =>
      open +
      body
        .replace(
          FRONTMATTER_QUOTED_TAIL_RE,
          (_m, prefix: string, quoted: string) => `${prefix}${quoted}`,
        )
        .replace(FRONTMATTER_SCALAR_RE, (_m, prefix: string, value: string) =>
          value.startsWith('"') ? `${prefix}${value}` : `${prefix}${quoteYamlScalar(value)}`,
        )
        .replace(FRONTMATTER_ITEM_RE, (_m, prefix: string, value: string) =>
          value.startsWith('"') ? `${prefix}${value}` : `${prefix}${quoteYamlScalar(value)}`,
        )
        .replace(
          FRONTMATTER_FLOW_ITEM_RE,
          (_m, prefix: string, value: string) => `${prefix}${quoteYamlScalar(value)}`,
        ) +
      close,
  );
}

/** One outermost private region: `[start, end)`, tags included. */
export interface PrivateRegionSpan {
  readonly start: number;
  readonly end: number;
}

/**
 * Every outermost `<private>` region of `text`, in order. Nested open tags
 * deepen the region; an unclosed region runs to the end of the text and
 * ends the walk. Linear: the next open and the next close are each found
 * once and reused until the scan passes them, so a run of nested opens
 * before one far close no longer re-scans to that close per open.
 */
export function privateRegionSpans(text: string): PrivateRegionSpan[] {
  const spans: PrivateRegionSpan[] = [];
  const open = new RegExp(PRIVATE_OPEN_TAG_RE.source, "gi");
  const close = new RegExp(PRIVATE_CLOSE_TAG_RE.source, "gi");
  const nextAt = (re: RegExp, from: number): RegExpExecArray | null => {
    re.lastIndex = from;
    return re.exec(text);
  };
  let cursor = 0;
  while (cursor < text.length) {
    const first = nextAt(open, cursor);
    if (!first) break;
    let depth = 1;
    let scan = first.index + first[0].length;
    let nextOpen = nextAt(open, scan);
    let nextClose = nextAt(close, scan);
    while (depth > 0) {
      if (!nextClose) {
        spans.push({ start: first.index, end: text.length });
        return spans;
      }
      if (nextOpen && nextOpen.index < nextClose.index) {
        depth += 1;
        scan = nextOpen.index + nextOpen[0].length;
      } else {
        depth -= 1;
        scan = nextClose.index + nextClose[0].length;
      }
      if (nextOpen && nextOpen.index < scan) nextOpen = nextAt(open, scan);
      if (nextClose.index < scan) nextClose = nextAt(close, scan);
    }
    spans.push({ start: first.index, end: scan });
    cursor = scan;
  }
  return spans;
}

export function stripPrivateRegions(text: string): string {
  if (!text) return text;
  let output = "";
  let cursor = 0;
  for (const span of privateRegionSpans(text)) {
    output += text.slice(cursor, span.start) + PRIVATE_REGION_PLACEHOLDER;
    cursor = span.end;
  }
  return output + text.slice(cursor);
}

/** {@link stripPrivateRegions}, with every line break of a region kept: each line keeps its number. */
export function maskPrivateRegions(text: string): string {
  let output = "";
  let cursor = 0;
  for (const { start, end } of privateRegionSpans(text)) {
    const breaks = text.slice(start, end).replace(/[^\n]+/g, "");
    output += text.slice(cursor, start) + PRIVATE_REGION_PLACEHOLDER + breaks;
    cursor = end;
  }
  return output + text.slice(cursor);
}

/** A private key as its file holds it; one that is cut off runs to the end of the text. */
const PRIVATE_KEY_BLOCK_RE =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;

/**
 * `text` without its private regions, private keys and credentials, line by
 * line: a line of the answer is the line of the same number, changed where it
 * held one. A rule that takes several lines at once would move the ones below
 * it, so then each line that did not come through whole is hidden, and so is
 * each line equal to one that was taken out.
 */
export function hiddenPartsMasked(text: string): string {
  const masked = maskPrivateRegions(text).replace(
    PRIVATE_KEY_BLOCK_RE,
    (block) => PLACEHOLDER + block.replace(/[^\n]+/g, ""),
  );
  const shown = credentialsMaskedByLine(masked);
  if (masked === text) return shown.join("\n");
  // A region or a key that takes in the end of a value around it leaves that
  // value without one: a line is shown only where the whole text shows it too.
  // Of a region that text has the shape: no tags, and no words of its own, so
  // the lines around it do not tell what it holds.
  let bare = "";
  let cursor = 0;
  for (const { start, end } of privateRegionSpans(text)) {
    const region = text.slice(start, end).replace(ANY_TAG_RE, (tag) => tag.replace(/[^\n]+/g, ""));
    bare += text.slice(cursor, start) + region.replace(/[A-Za-z0-9@]/g, "x");
    cursor = end;
  }
  bare += text.slice(cursor);
  const lines = bare.split("\n");
  const whole = credentialsMaskedByLine(bare);
  return shown
    .map((line, i) =>
      whole[i] === lines[i] || line === whole[i] || BARE_MARK_LINE.has(line.trim())
        ? line
        : PLACEHOLDER,
    )
    .join("\n");
}

/** What a line holds that shows nothing of the text. */
const BARE_MARK_LINE: ReadonlySet<string> = new Set(["", PLACEHOLDER, PRIVATE_REGION_PLACEHOLDER]);

/** The lines of `text` without credentials, each in its place. */
function credentialsMaskedByLine(text: string): string[] {
  const redacted = redactRawOutput(text, {
    redactVendorTokens: true,
    redactUrlCredentials: true,
    maxInput: Number.POSITIVE_INFINITY,
  }).split("\n");
  const lines = text.split("\n");
  if (redacted.length === lines.length) return redacted;
  const missing = new Map<string, number>();
  for (const line of lines) missing.set(line, (missing.get(line) ?? 0) + 1);
  for (const line of redacted) missing.set(line, (missing.get(line) ?? 0) - 1);
  return lines.map((line) => (line.trim() === "" || missing.get(line) === 0 ? line : PLACEHOLDER));
}

/**
 * The text of every outermost `<private>` region in `text`, tags included,
 * using the same nesting rule as {@link stripPrivateRegions}. An unclosed
 * region runs to the end of the text. A caller holding only a slice of a
 * page (a search chunk) uses this over the whole page to tell whether the
 * slice carries private text whose tags fell outside the slice.
 */
export function privateRegionTexts(text: string): string[] {
  if (!text) return [];
  return privateRegionSpans(text).map((span) => text.slice(span.start, span.end));
}

/** Whole lines taken out of a text: a marker as its parser gives it. */
export interface TakenLines {
  /** 1-based line the excerpt starts on. */
  readonly originLine: number;
  readonly originText: string;
  /** A `block` starts at its fence line, which `originText` leaves out. */
  readonly shape: "inline" | "block";
}

/**
 * Whether whole lines taken out of `text` touch one of its private regions, for
 * a caller that takes them and leaves the tags behind. The regions are found
 * once, for every excerpt asked about.
 */
export function privateLinesOf(text: string): (taken: TakenLines) => boolean {
  const regions = privateRegionSpans(text);
  if (regions.length === 0) return () => false;
  const starts = [0];
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) starts.push(at + 1);
  return ({ originLine, originText, shape }) => {
    const count = originText.split("\n").length + (shape === "block" ? 1 : 0);
    const from = starts[originLine - 1] ?? 0;
    const to = starts[originLine - 1 + count] ?? text.length + 1;
    return regions.some((region) => region.start < to && region.end > from);
  };
}

const ORPHAN_PRIVATE_CLOSE_RE = /<\/private\s*>/i;
const ANY_TAG_RE = /<private\b[^<>]*>?|<\/private\s*>/gi;
/** The two tags around a whole region. */
const OUTER_TAGS_RE = /^<private\b[^<>]*>?|<\/private>$/gi;

/**
 * Whether `text` (already stripped of whole regions) still carries a line
 * of one of the page's private regions: the chunk boundary fell inside a
 * region, so a tag is missing and stripping found nothing to remove. Any
 * non-blank line that occurs inside a region counts, which errs towards
 * withholding a public line that repeats private text. So does a line around
 * a region inside the region, which holds the placeholder where that one was.
 */
export function carriesPrivateText(text: string, regions: ReadonlyArray<string>): boolean {
  // A close tag left after stripping has no matching open tag in this
  // slice: the slice starts inside a region (a chunk or sentence boundary
  // fell there), so the text before the tag is private, even when a public
  // tail on the same line keeps the line from matching a region.
  if (ORPHAN_PRIVATE_CLOSE_RE.test(text)) return true;
  if (regions.length === 0) return false;
  let stripped: string[] | undefined;
  for (const raw of text.split("\n")) {
    const line = raw.split(PRIVATE_REGION_PLACEHOLDER).join("").trim();
    if (line === "") continue;
    if (regions.some((region) => region.includes(line))) return true;
    if (!raw.includes(PRIVATE_REGION_PLACEHOLDER)) continue;
    stripped ??= regions.map((region) => stripPrivateRegions(region.replace(OUTER_TAGS_RE, "")));
    if (stripped.some((region) => region.includes(raw.trim()))) return true;
  }
  return false;
}

/** What a window puts where it cut a text off. */
const CUT_MARK_RE = /^\s*(?:…|\.{3})|(?:…|\.{3})\s*$/gu;
/** A slice up to a close tag whose region began before it. */
const TO_ORPHAN_CLOSE_RE = /^[\s\S]*<\/private\s*>/i;

/**
 * `text` for a reader who may not see private regions: each gives way to the
 * placeholder. With `page`, the whole text `text` was cut from, so does the part
 * of a region a cut left without its tags: by its place in the page where the
 * slice stands there as it is, else line by line, where a line that also occurs
 * inside a region goes too.
 */
export function withoutPrivateParts(text: string, page = ""): string {
  const spans = privateRegionSpans(page);
  const bare = text.replace(CUT_MARK_RE, "");
  const at = spans.length === 0 || bare === "" ? -1 : page.indexOf(bare);
  if (at >= 0) {
    let out = "";
    let cursor = at;
    const end = at + bare.length;
    for (const span of spans) {
      if (span.end <= at || span.start >= end) continue;
      out += page.slice(cursor, Math.max(cursor, span.start)) + PRIVATE_REGION_PLACEHOLDER;
      cursor = Math.min(end, span.end);
    }
    return cursor === at ? text : text.replace(bare, () => out + page.slice(cursor, end));
  }
  const kept = stripPrivateRegions(text).replace(TO_ORPHAN_CLOSE_RE, PRIVATE_REGION_PLACEHOLDER);
  // A card is cut from the page with every run of white space made one space.
  const flat = (part: string): string => part.replace(/\s+/g, " ").trim();
  const regions = spans.map((span) => flat(page.slice(span.start, span.end)));
  // A whole line of the page is looked up, so a page of many regions costs its
  // length once; only a line cut short is searched for in every region.
  const linesOf = (part: string): Set<string> => new Set(part.split("\n").map(flat));
  const hidden = linesOf(privateRegionTexts(page).join("\n").replace(ANY_TAG_RE, ""));
  const shown = spans.length === 0 ? "" : stripPrivateRegions(page);
  const open = linesOf(shown);
  let shownFlat: string | undefined;
  // A secret hidden before this leaves a line that stands nowhere in the page:
  // what is left around the placeholder is looked up in its place.
  const aroundSecretIsPrivate = (line: string): boolean => {
    if (spans.length === 0 || !line.includes(PLACEHOLDER)) return false;
    const parts = line.split(PLACEHOLDER).map((part) => part.replace(/^["'\s]+|["'\s]+$/g, ""));
    const kept = parts.filter((part) => part !== "");
    if (kept.length === 0 || !regions.some((region) => kept.every((part) => region.includes(part))))
      return false;
    const around = (shownFlat ??= flat(shown));
    return !kept.every((part) => around.includes(part));
  };
  const isPrivate = (line: string): boolean =>
    line !== "" &&
    (hidden.has(line) ||
      (!open.has(line) && (carriesPrivateText(line, regions) || aroundSecretIsPrivate(line))));
  const lines = kept
    .split("\n")
    .map((line) =>
      isPrivate(flat(line.replace(CUT_MARK_RE, ""))) ? PRIVATE_REGION_PLACEHOLDER : line,
    );
  return lines
    .filter((line, n) => line !== PRIVATE_REGION_PLACEHOLDER || line !== lines[n - 1])
    .join("\n");
}

// ----- Login cookies --------------------------------------------------------
//
// A `Cookie:` or `Set-Cookie:` header is a login by itself, and so is what
// curl takes after `-b` and `--cookie`. Its names carry no credential word,
// so no labelled rule above reads it. Three shapes are read: the header, in
// raw text, in a quoted argument and as a key of JSON or source code; the
// `{name, value}` entries of an HTTP archive, header entries and the
// `cookies` list; and the value of the curl flag. A value is a cookie only
// with a `name=` in it: `Cookie: none`, a recipe and a CSS class are not,
// and curl itself reads a `-b` argument without `=` as a file name.
//
// The passes find a head with a regular expression whose every run is
// bounded, then read the value by index. A value that is replaced is never
// read again, and a head that turns out to carry no cookie costs at most
// COOKIE_WINDOW characters, so the passes stay linear.

/** How far behind a head its first `name=` is looked for. */
const COOKIE_WINDOW = 512;

/** A cookie name (an RFC 6265 token, and the brackets some frameworks use) and its sign. */
const COOKIE_PAIR = "[A-Za-z0-9!#$%&*+.^_|~\\[\\]-]{1,256}=(?!>)";

/** A `name=` at the start of a value, or after a `;` in it. */
const COOKIE_PAIR_RE = new RegExp(`(?:^|;)\\s{0,64}${COOKIE_PAIR}`);

/**
 * The same where the name, or its end, was in a private region, or went with
 * the start of the value for a token: the rest of the value stands right behind it.
 */
const PRIVATE_COOKIE_NAME =
  "[A-Za-z0-9!#$%&*+.^_|~\\[\\]-]{0,256}" +
  `(?:${PRIVATE_PLACEHOLDER_PATTERN}[^\\s;,.:"'\`)\\]}\\\\]|${PLACEHOLDER_PATTERN}[A-Za-z0-9_-])`;
/** Whether a text can hold such a name. */
const HIDDEN_NAME_RE = new RegExp(
  `${PRIVATE_PLACEHOLDER_PATTERN}|${PLACEHOLDER_PATTERN}[A-Za-z0-9_-]`,
);
const PRIVATE_COOKIE_NAME_RE = new RegExp(`(?:^|;)\\s{0,64}${PRIVATE_COOKIE_NAME}`);

/** The names a reading of the cookies knows: where a cookie starts, and its next pair from a `;` on. */
interface CookieNames {
  readonly starts: ReadonlyArray<RegExp>;
  readonly next: RegExp;
}

/** The names that can be read. */
const PLAIN_NAMES: CookieNames = {
  starts: [COOKIE_PAIR_RE],
  next: new RegExp(`;[ \\t]{0,64}${COOKIE_PAIR}`, "y"),
};
/** Those, and the names a private region held or a token took. */
const PRIVATE_NAMES_TOO: CookieNames = {
  starts: [COOKIE_PAIR_RE, PRIVATE_COOKIE_NAME_RE],
  next: new RegExp(`;[ \\t]{0,64}(?:${COOKIE_PAIR}|${PRIVATE_COOKIE_NAME})`, "y"),
};

/** The word of a cookie header or list: a whole word, or right after an escaped line break. */
const COOKIE_WORD_RE =
  /(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))(?:Set[-_]?)?Cookie(?:2|(s))?(?![A-Za-z0-9_-])/gi;

/** A cookie name that speaks of a login, whatever its value looks like. */
const LOGIN_NAME_RE = /^[^=]{0,256}(?:sess|auth|tok|key|csrf|login|user|pass|id=)/i;

/**
 * A sentence with a `name=word` in it ("Our cookie: theme=Dark setting is
 * stored"): the value is one short word or a small number, plain words go
 * on after it to the end of the line, or of the string, and no further pair
 * follows. A cookie holds no white space.
 */
const COOKIE_SENTENCE_RE =
  /^[^\s=;]{1,256}=(?:[A-Za-z]?[a-z]{1,7}|\d{1,3}) [a-z][^=;"'\\\r\n]*(?:["'\\\r\n]|$)/;

/**
 * The plain words of an ordinary list, two or more of them ("12 g", "two
 * cups"), under the `value` of an entry in `cookies`, which a recipe also
 * has. No cookie: its value holds no white space, and a run of mixed cases
 * or of letters and digits is no word here.
 */
const PLAIN_WORDS_RE =
  /^(?:\d{1,6}(?:[.,/]\d{1,4})?|[A-Z]?[a-z]{1,15})(?: (?:\d{1,6}|[A-Z]?[a-z]{1,15})){1,8}$/;
/** The longest text {@link PLAIN_WORDS_RE} is asked about. */
const PLAIN_WORDS_MAX = 160;

/** A quote with the backslashes that escape it, one level of quoting per doubling. */
const ESCAPED_QUOTE_RE = /(\\{0,15})(["'`])/y;

/** What stands between a cookie header's name and its value. */
const COOKIE_SIGN_RE = /[ \t]{0,64}(=>|[:=])(?:\\?[ \t]){0,64}/y;
/** The same after a quoted name, where the value may be on a later line or be the next argument. */
const COOKIE_KEY_SIGN_RE = /\]?\s{0,256}(=>|[:=,])\s{0,256}/y;
/** The `"value":` of an archive entry, right after its `"name": "Cookie",`. */
const COOKIE_ENTRY_VALUE_RE = /\\{0,15}["']value\\{0,15}["']\s{0,256}:\s{0,256}/y;

/** The start of a `cookies` list, after its name. */
const COOKIE_LIST_HEAD_RE = /(?:\\{0,15}["'`]\]?)?\s{0,64}(?:=>|[:=])\s{0,256}\[/y;

/** An entry whose `value` stands before its `name`: the start of that value. */
const COOKIE_VALUE_FIRST_RE = /(\\{0,15}["'])value\1\s{0,256}:\s{0,256}\1/g;
/** The `name` of such an entry, right after its value. */
const COOKIE_NAME_AFTER_RE =
  /(\\{0,15}["'])\s{0,256},\s{0,256}\1(?:name|key)\1\s{0,256}:\s{0,256}\1(?:Set-)?Cookie2?\1/iy;

/** curl's short flags that take no value, any of which may stand before `b` in one word. */
const CURL_SWITCHES = "[0-9aBfgGiIjklLMnNOpqRsSvZ#:]{0,16}";

/** A curl command (`curl.exe` and `curl-8.1` too), a line break, or a cookie flag. */
const COOKIE_FLAG_RE = new RegExp(
  `(\\bcurl(?![A-Za-z0-9]))|(\\r\\n?|\\n)|(?<![A-Za-z0-9_-])(?:(--cookie)(?![A-Za-z0-9_-])|-${CURL_SWITCHES}b)`,
  "g",
);
/** The programs with a `-b` of their own that are known by name, all but `tar` by a subcommand too. */
const PROGRAM_WITH_B =
  "(?:(?:docker|podman)\\s{1,8}(?:run|build|create|exec|compose)|" +
  "git\\s{1,8}(?:checkout|switch|clone|worktree|branch)|tar)";

/**
 * What stands before a `-b` of another program than curl: any name right
 * after a `|`, `;` or `&`, or one of {@link PROGRAM_WITH_B} with a few words
 * and flags after it. Any other words before the flag leave it to curl, for
 * a word too many hidden is less than a login shown. So does a word with
 * `curl` in it (`docker run curlimages/curl -b`), a quote, and a name that
 * is the value of an option or the host.
 */
const OTHER_PROGRAM_RE = new RegExp(
  "(?:[|;&]\\s{1,8}(?!\\S{0,32}curl)[a-z][\\w.-]{0,32}|" +
    `(?<![^\\s|;&]|(?:^|\\s)(?:-\\S{0,32}|\\S{0,32}curl(?:[-_.][\\w.]{1,16})?)\\s{1,8})${PROGRAM_WITH_B}` +
    "(?:\\s{1,8}(?!\\S{0,64}curl)[^\\s|;&\"'`]{1,64}){0,6})\\s{1,8}$",
);
/** The most of the text before a flag that {@link OTHER_PROGRAM_RE} needs. */
const OTHER_PROGRAM_WINDOW = 160;

/** What stands between a cookie flag and its value: `=`, white space, or the comma of an array. */
const COOKIE_FLAG_SIGN_RE = /\\{0,15}["'`]\s{0,256},\s{0,256}|=|(?:[ \t]|[\\^`]\r?\n){1,64}/y;
/** The same flags as a whole argv item, the cookie glued to `-b` or not. */
const COOKIE_FLAG_ITEM_RE = new RegExp(`^(?:--cookie|-${CURL_SWITCHES}b(${COOKIE_PAIR})?)`);
/** A cookie glued to `-b`. */
const GLUED_COOKIE_RE = new RegExp(COOKIE_PAIR, "y");

/** A quoted value at an index: its quote, how often it is escaped, where its text starts. */
interface OpenQuote {
  readonly quote: string;
  readonly escapes: number;
  readonly start: number;
}

/** `re` (sticky) at `at`. */
function matchAt(re: RegExp, text: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(text);
}

function quoteAt(text: string, at: number): OpenQuote | null {
  const match = matchAt(ESCAPED_QUOTE_RE, text, at);
  return match === null
    ? null
    : { quote: match[2]!, escapes: match[1]!.length, start: at + match[0].length };
}

/** How many backslashes stand right before `at`, no further back than `from`. */
function backslashesBefore(text: string, at: number, from: number): number {
  let count = 0;
  while (at - count > from && text[at - count - 1] === "\\") count += 1;
  return count;
}

/**
 * Where the text of a quoted value ends: before the backslashes of its
 * closing quote, or -1 when none closes it before `limit` or a line break. A quote
 * escaped `n` times over is closed by one with as many backslashes, not
 * counting pairs that stand for a backslash of the value itself.
 */
function quoteClose(text: string, open: OpenQuote, limit: number): number {
  for (let at = open.start; at < limit; at += 1) {
    const char = text[at];
    if (char === "\n" || char === "\r") return -1;
    if (char !== open.quote) continue;
    const slashes = backslashesBefore(text, at, open.start);
    if (slashes % (2 * (open.escapes + 1)) === open.escapes) return at - open.escapes;
  }
  return -1;
}

/** The quote an identifier ending at `at` was opened with, if one stands right before it. */
function quoteBefore(text: string, at: number): OpenQuote | null {
  let start = at;
  while (start > 0 && at - start < 64 && identifierCode(text.charCodeAt(start - 1))) start -= 1;
  const quote = text[start - 1];
  if (quote !== '"' && quote !== "'" && quote !== "`") return null;
  return { quote, escapes: backslashesBefore(text, start - 1, Math.max(0, start - 16)), start };
}

/** Whether a cookie starts at `at`; read up to `limit`, a line break or the window's end. */
function cookieStartsAt(text: string, at: number, limit: number, names: CookieNames): boolean {
  const window = text.slice(at, Math.min(limit, at + COOKIE_WINDOW));
  const line = window.search(/[\r\n]/);
  const value = line === -1 ? window : window.slice(0, line);
  return names.starts.some((start) => start.test(value));
}

/** The longest object read as the value of a cookie; browsers keep no longer cookie. */
const COOKIE_OBJECT_MAX = 4096;
/** How many that do not close are read in one header, each as far as the longest. */
const OPEN_OBJECTS_MAX = 8;

/**
 * Behind the object or array that opens at `at`, whose own quotes close
 * nothing around it, or -1 when it does not close on its line.
 */
function objectEnd(text: string, at: number): number {
  const limit = Math.min(text.length, at + COOKIE_OBJECT_MAX);
  let depth = 0;
  while (at < limit) {
    const char = text[at]!;
    if (char === "\n" || char === "\r") return -1;
    if (char === "\\" && (text[at + 1] === "n" || text[at + 1] === "r")) return -1;
    const open = char === "\\" || char === '"' ? quoteAt(text, at) : null;
    if (open?.quote === '"') {
      // Behind anything else it closes the string around the object.
      if (!/[{[,:\s]/.test(text[at - 1]!)) return -1;
      const close = quoteClose(text, open, limit);
      if (close === -1) return -1;
      at = close + open.escapes + 1;
      continue;
    }
    if (char === "{" || char === "[") depth += 1;
    else if ((char === "}" || char === "]") && --depth === 0) return at + 1;
    at += 1;
  }
  return -1;
}

/**
 * Where an unquoted cookie ends: with its line, at an escaped line break
 * (a header inside a JSON string), at a quote that closes the string around
 * it, or, from `wordFrom` on, at white space no further pair follows.
 */
function bareCookieEnd(text: string, from: number, wordFrom: number, names: CookieNames): number {
  let at = from;
  let tries = OPEN_OBJECTS_MAX;
  while (at < text.length) {
    const char = text[at]!;
    if (char === "\n" || char === "\r") return at;
    if (at >= wordFrom && (char === " " || char === "\t")) return at;
    if (char === "\\" && (text[at + 1] === "n" || text[at + 1] === "r")) return at;
    const pair = char === ";" ? matchAt(names.next, text, at) : null;
    if (pair !== null) {
      at += pair[0].length;
      continue;
    }
    if (tries > 0 && (char === "{" || char === "[") && at > from && text[at - 1] === "=") {
      const end = objectEnd(text, at);
      if (end === -1) tries -= 1;
      at = end === -1 ? at + 1 : end;
      continue;
    }
    const open = char === "\\" || char === '"' || char === "'" ? quoteAt(text, at) : null;
    if (open === null) {
      at += 1;
      continue;
    }
    const close = at > from && text[at - 1] === "=" ? quoteClose(text, open, text.length) : -1;
    if (close !== -1) at = close + open.escapes + 1;
    else if (
      /^(?:$|[\s,:)\]}>|&\\])/.test(text.slice(open.start, open.start + 1)) ||
      (text[open.start] === ";" && matchAt(names.next, text, open.start) === null)
    ) {
      return at;
    } else at = open.start;
  }
  return at;
}

/** Text put together from what is kept and what is replaced, in order. */
class Rewriter {
  private readonly parts: string[] = [];
  private kept = 0;

  constructor(private readonly text: string) {}

  hide(from: number, to: number, by: string): void {
    this.parts.push(this.text.slice(this.kept, from), by);
    this.kept = to;
  }

  done(): string {
    return this.parts.join("") + this.text.slice(this.kept);
  }
}

/**
 * Hide a quoted value from `from` to its closing quote, or to the end of its
 * line when none closes it, the opening quote then left open as the other
 * rules leave it ({@link unfinishedQuote}). A shell joins what is glued to a
 * closing quote to the same argument (`'Cookie: a='"$A"'; b=c'`), so that
 * goes too. Returns where reading goes on.
 */
function hideQuoted(text: string, out: Rewriter, open: OpenQuote, from: number): number {
  const close = quoteClose(text, open, text.length);
  if (close === -1) {
    const end = lineEnd(text, from);
    out.hide(from, end, PLACEHOLDER);
    return end;
  }
  let after = close + open.escapes + 1;
  if (open.escapes === 0 && open.quote !== "`") {
    while (after < text.length && /["'$\\A-Za-z0-9_%{-]/.test(text[after]!)) {
      const char = text[after]!;
      if (char === "\\" && /^(?:$|[\r\n])/.test(text.slice(after + 1, after + 2))) break;
      if (char === '"' || char === "'") {
        const next = quoteClose(text, { quote: char, escapes: 0, start: after + 1 }, text.length);
        if (next === -1) break;
        after = next + 1;
      } else after += char === "\\" ? 2 : 1;
    }
  }
  out.hide(from, after, `${PLACEHOLDER}${"\\".repeat(open.escapes)}${open.quote}`);
  return after;
}

/** The cookies among the strings of the array at `at` (`"set-cookie": ["a=b", "c=d"]`). */
function hideCookieArray(text: string, out: Rewriter, from: number, names: CookieNames): number {
  let at = from;
  for (;;) {
    at += matchAt(/\s{0,256}/y, text, at)?.[0].length ?? 0;
    const open = quoteAt(text, at);
    if (open === null) return at;
    if (cookieStartsAt(text, open.start, text.length, names)) {
      at = hideQuoted(text, out, open, open.start);
    } else {
      const close = quoteClose(text, open, text.length);
      if (close === -1) return open.start;
      at = close + open.escapes + 1;
    }
    const comma = matchAt(/\s{0,256},/y, text, at);
    if (comma === null) return at;
    at += comma[0].length;
  }
}

/** The next token of a cookie list that matters: a quote, a bare `value` key or a bracket. */
const COOKIE_LIST_TOKEN_RE = /\\{0,15}["'`]|\bvalue(?=\s{0,64}:)|[[\]{}]/g;

/**
 * The values of a `cookies` list (an HTTP archive, a browser's stored
 * state), whose opening bracket stands right before `from`: whatever stands
 * under `value` up to the bracket that closes the list. Returns where
 * reading goes on.
 */
function hideCookieList(text: string, out: Rewriter, from: number): number {
  let depth = 1;
  let at = from;
  while (depth > 0) {
    COOKIE_LIST_TOKEN_RE.lastIndex = at;
    const token = COOKIE_LIST_TOKEN_RE.exec(text);
    if (token === null) return at;
    at = token.index + token[0].length;
    const word = token[0];
    if (word === "[" || word === "{") depth += 1;
    else if (word === "]" || word === "}") depth -= 1;
    else {
      const key = word === "value" ? null : quoteAt(text, token.index)!;
      if (key !== null) {
        const close = quoteClose(text, key, text.length);
        if (close === -1) return at;
        at = close + key.escapes + 1;
        if (text.slice(key.start, close) !== "value") continue;
      }
      const sign = matchAt(/\s{0,256}:\s{0,256}/y, text, at);
      if (sign === null) continue;
      at += sign[0].length;
      const value = quoteAt(text, at);
      if (value !== null) {
        const empty = quoteClose(text, value, value.start + value.escapes + 1) === value.start;
        const close = quoteClose(text, value, value.start + PLAIN_WORDS_MAX);
        if (close !== -1 && PLAIN_WORDS_RE.test(text.slice(value.start, close))) {
          at = close + value.escapes + 1;
          continue;
        }
        at = empty ? value.start + value.escapes + 1 : hideQuoted(text, out, value, value.start);
        continue;
      }
      const number = matchAt(/-?\d[\w.+-]{0,64}/y, text, at);
      if (number === null) continue;
      const quote = key === null ? '"' : `${"\\".repeat(key.escapes)}${key.quote}`;
      out.hide(at, at + number[0].length, `${quote}${PLACEHOLDER}${quote}`);
      at += number[0].length;
    }
  }
  return at;
}

/**
 * From where white space ends the header value `value` that starts at `at`: never
 * where a name of it can be read. Where only a private part says that there is
 * one, the words behind the first word after it may be a sentence.
 */
function cookieWordFrom(value: string, at: number): number {
  const line = value.split(/[\r\n]/, 1)[0]!;
  const name = COOKIE_PAIR_RE.test(line) ? null : PRIVATE_COOKIE_NAME_RE.exec(line);
  return name === null ? Number.POSITIVE_INFINITY : at + name.index + name[0].length;
}

/** The cookie of a header or a key whose word ends at `from`; returns where reading goes on. */
function hideCookieHeader(
  text: string,
  out: Rewriter,
  word: number,
  from: number,
  names: CookieNames,
): number {
  const closing = quoteAt(text, from);
  const sign = matchAt(
    closing === null ? COOKIE_SIGN_RE : COOKIE_KEY_SIGN_RE,
    text,
    closing === null ? from : closing.start,
  );
  if (sign === null) return from;
  let at = sign.index + sign[0].length;
  // A quoted name is a key, or an argument of its own; any other name in
  // quotes opens the string the whole header stands in.
  const around = closing === null ? quoteBefore(text, word) : null;
  if (around !== null) {
    return cookieStartsAt(text, at, text.length, names) ? hideQuoted(text, out, around, at) : from;
  }
  if (sign[1] === ",") at += matchAt(COOKIE_ENTRY_VALUE_RE, text, at)?.[0].length ?? 0;
  if (text[at] === "[") return hideCookieArray(text, out, at + 1, names);
  const open = quoteAt(text, at);
  if (open !== null) {
    return cookieStartsAt(text, open.start, text.length, names)
      ? hideQuoted(text, out, open, open.start)
      : from;
  }
  if (sign[1] === "," || !cookieStartsAt(text, at, text.length, names)) return from;
  // `a.cookie:hover[lang=en]` is a selector, `cookie = a==b` a comparison.
  const start = text.slice(at, at + COOKIE_WINDOW);
  if (sign[0] === ":" && /^[^=]*\[/.test(start)) return from;
  if (sign[1] !== ":" && /^[^=]*==/.test(start)) return from;
  if (COOKIE_SENTENCE_RE.test(start) && !LOGIN_NAME_RE.test(start)) return from;
  const end = bareCookieEnd(text, at, cookieWordFrom(start, at), names);
  // On a line of its own the value is quoted, as every `key: value` is: bare, the
  // placeholder would not parse as YAML.
  const quote = sign[1] === ":" && /^(?:$|[\r\n])/.test(text.slice(end, end + 1)) ? '"' : "";
  out.hide(at, end, `${quote}${PLACEHOLDER}${quote}`);
  return end;
}

function redactCookieHeaders(text: string, names: CookieNames): string {
  const out = new Rewriter(text);
  COOKIE_WORD_RE.lastIndex = 0;
  for (;;) {
    const word = COOKIE_WORD_RE.exec(text);
    if (word === null) return out.done();
    const from = word.index + word[0].length;
    if (word[1] === undefined) {
      COOKIE_WORD_RE.lastIndex = hideCookieHeader(text, out, word.index, from, names);
      continue;
    }
    const list = matchAt(COOKIE_LIST_HEAD_RE, text, from);
    if (list !== null) COOKIE_WORD_RE.lastIndex = hideCookieList(text, out, from + list[0].length);
  }
}

/** The entries of an archive that name the cookie after its value. */
function redactCookieValuesFirst(text: string, names: CookieNames): string {
  const out = new Rewriter(text);
  COOKIE_VALUE_FIRST_RE.lastIndex = 0;
  for (;;) {
    const head = COOKIE_VALUE_FIRST_RE.exec(text);
    if (head === null) return out.done();
    const start = head.index + head[0].length;
    const open = { quote: head[1]!.at(-1)!, escapes: head[1]!.length - 1, start };
    const close = quoteClose(text, open, text.length);
    if (close === -1 || matchAt(COOKIE_NAME_AFTER_RE, text, close) === null) continue;
    if (!cookieStartsAt(text, start, close, names)) continue;
    out.hide(start, close, PLACEHOLDER);
    COOKIE_VALUE_FIRST_RE.lastIndex = close;
  }
}

/** Whether the line break at `at` leaves the command open: a continuation, or the next item of an array. */
function commandGoesOn(text: string, at: number): boolean {
  return /[\\^`,][ \t]{0,64}$/.test(text.slice(Math.max(0, at - 66), at));
}

/** Whether the flag at `at` belongs to another program than the curl before it. */
function otherProgramAt(text: string, at: number): boolean {
  return OTHER_PROGRAM_RE.test(text.slice(Math.max(0, at - OTHER_PROGRAM_WINDOW), at));
}

/**
 * The value of curl's cookie flag. `--cookie` says so by itself; `-b` is a
 * flag of many programs, so it is read only behind `curl` in the same
 * command. A value without `=` is the name of a file.
 */
function redactCookieFlags(text: string, names: CookieNames): string {
  const out = new Rewriter(text);
  let curl = false;
  COOKIE_FLAG_RE.lastIndex = 0;
  for (;;) {
    const match = COOKIE_FLAG_RE.exec(text);
    if (match === null) return out.done();
    if (match[1] !== undefined) curl = true;
    else if (match[2] !== undefined) curl &&= commandGoesOn(text, match.index);
    else if (match[3] !== undefined || (curl && !otherProgramAt(text, match.index))) {
      const from = match.index + match[0].length;
      const sign = matchAt(COOKIE_FLAG_SIGN_RE, text, from);
      let at = from + (sign?.[0].length ?? 0);
      if (sign === null && matchAt(GLUED_COOKIE_RE, text, at) === null) continue;
      if (text[at] === "$" && quoteAt(text, at + 1) !== null) at += 1;
      const open = quoteAt(text, at);
      const end =
        open === null
          ? bareCookieEnd(text, at, at, names)
          : quoteClose(text, open, Math.min(text.length, open.start + QUOTED_VALUE_MAX));
      const stop = end === -1 ? Math.min(lineEnd(text, at), at + QUOTED_VALUE_MAX) : end;
      if (
        !text.slice(at, stop).includes("=") &&
        !cookieStartsAt(text, open?.start ?? at, stop, names)
      )
        continue;
      if (open !== null) at = hideQuoted(text, out, open, open.start);
      else {
        out.hide(at, end, PLACEHOLDER);
        at = end;
      }
      COOKIE_FLAG_RE.lastIndex = at;
    }
  }
}

/** Every reading of a login cookie, over what the rules for labelled values left. */
function redactCookies(text: string): string {
  if (!/cookie|curl/i.test(text)) return text;
  const read = (part: string, names: CookieNames, last: boolean): string => {
    const flags = redactCookieFlags(part, names);
    const headers = redactCookieHeaders(redactCookieValuesFirst(flags, names), names);
    return redactCookieLayouts(redactCookieNames(headers, names, last), names);
  };
  // The names that can be read come first: a private name never takes the start
  // of a cookie that they hide.
  if (!HIDDEN_NAME_RE.test(text)) return read(text, PLAIN_NAMES, true);
  return read(read(text, PLAIN_NAMES, false), PRIVATE_NAMES_TOO, true);
}

// Two more readings over what those left: names that contain the word, and
// headers laid out by a document or a browser.

/** The word itself, wherever it stands in a name. */
const COOKIE_PART_RE = /cookie/gi;
/** Characters of a name read on each side of the word. */
const COOKIE_NAME_REACH = 64;
/** What may follow the word in a name that still holds the cookie itself. */
const COOKIE_HOLDER_WORDS: ReadonlySet<string> = new Set([
  "header",
  "headers",
  "string",
  "value",
  "jar",
]);
/** First words of a name that tells something about a cookie. */
const COOKIE_FLAG_WORDS: ReadonlySet<string> = new Set([
  "allow",
  "delete",
  "enable",
  "has",
  "is",
  "no",
  "remove",
  "show",
]);
const COOKIE_WORD = "cookie";
const COOKIE_JAR = "jar";
/** The bare or quoted word after a cookie name's sign. */
const COOKIE_OPAQUE_VALUE_RE = /(["']?)([A-Za-z0-9._~%+/=-]{16,4096})(?=\1(?:[\s,;)}]|$))/y;
/** curl's `-H` with the header glued to it. */
const GLUED_HEADER_FLAG_RE = new RegExp(`(?:^|\\s|["'])-${CURL_SWITCHES}H$`);

/** An attribute of a cookie with nothing after it: it holds nothing of the cookie. */
const COOKIE_ATTRIBUTE =
  "(?:(?:samesite|max-?age|path|domain|expires|secure|httponly|partitioned|priority|enabled)=|name=value\\b)" +
  "[^;|\"'`\\r\\n]{0,256}(?:[|\"'`\\r\\n]|$)";
/** A name's sign with an attribute right after it. */
const COOKIE_ATTRIBUTE_VALUE_RE = new RegExp(
  `["'\`]?\\s{0,8}[:=]\\s{0,8}["'\`]?${COOKIE_ATTRIBUTE}`,
  "iy",
);

/** Whether the words of a name say that it holds the cookie itself (`requestCookie`, `cookie_header`). */
function wordsHoldCookie(words: readonly string[]): boolean {
  const word = words.lastIndexOf(COOKIE_WORD);
  return (
    word !== -1 &&
    !COOKIE_FLAG_WORDS.has(words[0]!) &&
    words.slice(word + 1).every((w) => COOKIE_HOLDER_WORDS.has(w))
  );
}

/** Where the run of name characters around `at` ends, in the direction of `step`. */
function nameEnd(text: string, at: number, step: 1 | -1): number {
  let end = at;
  for (let n = 0; n < COOKIE_NAME_REACH; n += 1) {
    const next = step === 1 ? end : end - 1;
    if (next < 0 || next >= text.length || !/[\w-]/.test(text[next]!)) break;
    end += step;
  }
  return end;
}

/** Hide the header glued to curl's `-H`, whose name ends at `from`; returns where reading goes on. */
function hideGluedHeader(text: string, out: Rewriter, from: number, names: CookieNames): number {
  const sign = matchAt(COOKIE_SIGN_RE, text, from);
  if (sign === null) return from;
  const start = from + sign[0].length;
  if (!cookieStartsAt(text, start, text.length, names)) return from;
  const end = bareCookieEnd(text, start, start, names);
  out.hide(start, end, PLACEHOLDER);
  return end;
}

/** Hide a random value under a cookie name that ends at `from`; returns where reading goes on. */
function hideOpaqueCookie(text: string, out: Rewriter, from: number): number {
  const closing = quoteAt(text, from);
  const sign =
    closing === null
      ? matchAt(COOKIE_SIGN_RE, text, from)
      : matchAt(COOKIE_KEY_SIGN_RE, text, closing.start);
  if (sign === null || sign[1] === ",") return from;
  const value = matchAt(COOKIE_OPAQUE_VALUE_RE, text, sign.index + sign[0].length);
  if (value === null || !isOpaque(value[2]!)) return from;
  const start = value.index + value[1]!.length;
  out.hide(start, start + value[2]!.length, PLACEHOLDER);
  return start + value[2]!.length;
}

/**
 * The cookie under a name that contains the word (`requestCookie`,
 * `cookie_header`, `SESSION_COOKIE`, `cookieJar`): one with a pair, a random
 * value, or the values of a list. A name that goes on with another word
 * (`cookie_name`, `cookieConsent`) says something about a cookie. A header
 * glued to a flag is read in the last reading only: its word can hold the name
 * of the next cookie.
 */
function redactCookieNames(text: string, names: CookieNames, last: boolean): string {
  const out = new Rewriter(text);
  COOKIE_PART_RE.lastIndex = 0;
  for (;;) {
    const part = COOKIE_PART_RE.exec(text);
    if (part === null) return out.done();
    const start = nameEnd(text, part.index, -1);
    const end = nameEnd(text, part.index + part[0].length, 1);
    COOKIE_PART_RE.lastIndex = end;
    const glued = GLUED_HEADER_FLAG_RE.test(text.slice(Math.max(0, start - 1), part.index));
    const words = keyWords(text.slice(glued ? part.index : start, end));
    if (!wordsHoldCookie(words) || matchAt(COOKIE_ATTRIBUTE_VALUE_RE, text, end) !== null) continue;
    if (glued) {
      if (last) COOKIE_PART_RE.lastIndex = hideGluedHeader(text, out, end, names);
      continue;
    }
    const list = words.at(-1) === COOKIE_JAR ? matchAt(COOKIE_LIST_HEAD_RE, text, end) : null;
    if (list !== null) {
      COOKIE_PART_RE.lastIndex = hideCookieList(text, out, end + list[0].length);
      continue;
    }
    const after = hideCookieHeader(text, out, part.index, end, names);
    COOKIE_PART_RE.lastIndex = after === end ? hideOpaqueCookie(text, out, end) : after;
  }
}

/**
 * A cookie header as a document or a browser lays it out, up to its first
 * pair: the name in bold or code marks, in the cell of a table before the
 * value's cell, or on a line of its own before the value's line (a copied
 * header list, a YAML block).
 */
const cookieLayoutRe = (pair: string): RegExp =>
  new RegExp(
    "(?<![A-Za-z0-9_-])(?:Set[-_]?)?Cookie2?(?:" +
      "[*_`]{0,3}[ \\t]{0,8}(?:[:=][ \\t]{0,8}[*_`]{1,3}|(\\|))[ \\t]{0,16}[*_`]{0,3}|" +
      "[*_`]{1,3}[ \\t]{0,8}[:=][ \\t]{0,16}[*_`]{0,3}|" +
      "([*_`]{0,3}[ \\t]{0,8}:?[*_`]{0,3}[ \\t]{0,8}(?:[|>][+-]?\\d?)?[ \\t]{0,8}\\r?\\n[ \\t>]{0,64}))" +
      `(?!${COOKIE_ATTRIBUTE}|${PLACEHOLDER_PATTERN}(?![A-Za-z0-9_-]))(?=${pair})`,
    "gi",
  );
const COOKIE_LAYOUT_RE = cookieLayoutRe(COOKIE_PAIR);
/** The same where a private region held the name of the first pair. */
const PRIVATE_COOKIE_LAYOUT_RE = cookieLayoutRe(PRIVATE_COOKIE_NAME);
/** What may stand before the name on a line of its own. */
const COOKIE_LINE_LEAD_RE = /(?:^|[\r\n])[ \t>*_`-]{0,64}$/;
/** What may stand before the name in a cell of its own. */
const COOKIE_CELL_LEAD_RE =
  /(?:^|[\r\n|])[ \t>*_`-]{0,64}(?:(?:request|response|session|http|auth|headers?)[ .]{1,3})?$/i;
/** The end of a table's cell. */
const CELL_END_RE = /[|\r\n]/g;
/** A line that goes on with a header or a block: a pair first. */
const COOKIE_NEXT_LINE_RE = new RegExp(
  `\\r?\\n([ \\t]{1,64})(?=${COOKIE_PAIR}|${PRIVATE_COOKIE_NAME})`,
  "y",
);
/** The name of a header a rule has hidden the first line of. */
const HIDDEN_COOKIE_LINE_RE = new RegExp(
  "(?<![A-Za-z0-9_-])(?:Set[-_]?)?Cookie2?[\"']?[ \\t]{0,8}:[ \\t]{0,8}[\"']?" +
    `${PLACEHOLDER_PATTERN}["']?(?=\\r?\\n[ \\t])`,
  "gi",
);

/** How many spaces stand before the name at `at`; at most {@link COOKIE_NAME_REACH}. */
function indentBefore(text: string, at: number): number {
  let start = at;
  while (start > 0 && at - start < COOKIE_NAME_REACH && /[ \t]/.test(text[start - 1]!)) start -= 1;
  return at - start;
}

/**
 * Hide the lines after `from` that go on with the cookie of the name at
 * `word`: indented deeper than the name, a pair first. Returns where
 * reading goes on.
 */
function hideCookieLines(text: string, out: Rewriter, word: number, from: number): number {
  const indent = indentBefore(text, word);
  let at = from;
  for (;;) {
    const next = matchAt(COOKIE_NEXT_LINE_RE, text, at);
    if (next === null || next[1]!.length <= indent) return at;
    const start = at + next[0].length;
    const wordFrom = cookieWordFrom(text.slice(start, start + COOKIE_WINDOW), start);
    at = Number.isFinite(wordFrom)
      ? bareCookieEnd(text, start, wordFrom, PRIVATE_NAMES_TOO)
      : lineEnd(text, start);
    out.hide(start, at, PLACEHOLDER);
  }
}

/** Where the text of the cell around `from` ends, the spaces before its bar left out. */
function cellEnd(text: string, from: number): number {
  CELL_END_RE.lastIndex = from;
  const bar = CELL_END_RE.exec(text)?.index ?? text.length;
  return from + text.slice(from, bar).trimEnd().length;
}

/** The laid-out headers of {@link COOKIE_LAYOUT_RE}. */
function redactLaidOutCookies(text: string, names: CookieNames): string {
  const out = new Rewriter(text);
  const layoutRe = names === PLAIN_NAMES ? COOKIE_LAYOUT_RE : PRIVATE_COOKIE_LAYOUT_RE;
  layoutRe.lastIndex = 0;
  for (;;) {
    const head = layoutRe.exec(text);
    if (head === null) return out.done();
    const [whole, tableBar, ownLine] = head;
    const lead = text.slice(Math.max(0, head.index - COOKIE_NAME_REACH - 1), head.index);
    if (ownLine !== undefined && !COOKIE_LINE_LEAD_RE.test(lead)) continue;
    if (tableBar !== undefined && !COOKIE_CELL_LEAD_RE.test(lead)) continue;
    const start = head.index + whole.length;
    const wordFrom = cookieWordFrom(text.slice(start, start + COOKIE_WINDOW), start);
    const cell = tableBar === undefined ? Number.POSITIVE_INFINITY : cellEnd(text, start);
    const end =
      Number.isFinite(cell) && !Number.isFinite(wordFrom)
        ? cell
        : Math.min(cell, bareCookieEnd(text, start, wordFrom, names));
    out.hide(start, end, PLACEHOLDER);
    layoutRe.lastIndex = ownLine === undefined ? end : hideCookieLines(text, out, head.index, end);
  }
}

/** The later lines of a header whose first line is hidden. */
function redactFoldedCookies(text: string): string {
  const out = new Rewriter(text);
  HIDDEN_COOKIE_LINE_RE.lastIndex = 0;
  for (;;) {
    const head = HIDDEN_COOKIE_LINE_RE.exec(text);
    if (head === null) return out.done();
    const end = head.index + head[0].length;
    HIDDEN_COOKIE_LINE_RE.lastIndex = hideCookieLines(text, out, head.index, end);
  }
}

function redactCookieLayouts(text: string, names: CookieNames): string {
  return redactFoldedCookies(redactLaidOutCookies(text, names));
}

/** A key or header name that carries a cookie. */
const COOKIE_NAME_RE = /^(?:[A-Za-z0-9]+[-_.])*(?:Set[-_]?)?Cookie2?$/i;

/** Characters of a name that is read word by word. */
const COOKIE_NAME_MAX_CHARS = 128;

/**
 * Whether `value` under the name `name` is a cookie: a string with a pair in
 * it, or a random value, under a header's name or one that contains the word
 * ({@link wordsHoldCookie}). The pair is read as it stands or without the
 * private regions of the value, which can hold its name.
 */
export function isCookieValue(name: unknown, value: unknown): boolean {
  if (typeof name !== "string" || typeof value !== "string" || !/cookie/i.test(name)) return false;
  const holds = name.length <= COOKIE_NAME_MAX_CHARS && wordsHoldCookie(keyWords(name));
  if (!holds && !COOKIE_NAME_RE.test(name)) return false;
  const paired = [value, stripPrivateRegions(value)].some((text) =>
    cookieStartsAt(text, 0, text.length, PRIVATE_NAMES_TOO),
  );
  return paired || (holds && isOpaque(value));
}

/** Whether a `{name, value}` pair is a cookie header, its name under `name`, `key` or `header`. */
export function isCookiePair(record: Readonly<Record<string, unknown>>): boolean {
  return isCookieValue(record["name"] ?? record["key"] ?? record["header"], record["value"]);
}

export interface RedactRawOutputOptions {
  /**
   * When `true`, replace bare tokens with a vendor's prefix, and only those:
   * the part of {@link redactTokens} that never takes an id or a file name
   * for a token.
   */
  readonly redactVendorTokens?: boolean;
  /**
   * Maximum input length before the truncation guard fires. Defaults to
   * {@link MAX_REDACTOR_INPUT} (1 MiB) - the right cap for receipts,
   * where a multi-megabyte payload is a runaway log pipe. Callers that
   * must redact-without-losing-data (the MCP artifact store, whose whole
   * job is to preserve the full payload for later fetch) pass
   * `Number.POSITIVE_INFINITY` to disable truncation while still scrubbing
   * secrets.
   */
  readonly maxInput?: number;
  /**
   * Known secret values to scrub verbatim (write-time-integrity-
   * governance, secret custody): every literal occurrence is replaced
   * before the pattern passes run, so a credential injected into a
   * subprocess env can never travel back through captured output even
   * when no key=value shape surrounds it.
   */
  readonly literals?: ReadonlyArray<string>;
  /**
   * When `true`, also run the infra-topology pass (public IPv4/IPv6,
   * `user:pass@host` URL credentials, `host:port` endpoints, internal
   * hostnames). Off by default — the key/value passes suffice for
   * receipts, and blanket IP/host redaction would mangle legitimate
   * prose. Enabled on the artifact store, whose full tool payloads are
   * where a bare coordinate is the likeliest topology leak.
   */
  readonly redactInfra?: boolean;
  /**
   * When `true`, also scrub bare high-entropy credential tokens that carry
   * no key=value shape — vendor-prefixed keys (`sk-…`, `ghp_…`, `AKIA…`)
   * and long mixed letter+digit runs. Off by default (over-redacting prose
   * is worse than the narrow key/value passes). Enabled on the secret-exec
   * audit trail, whose long-lived log records a full argv that may carry a
   * foreign credential passed as a positional argument.
   */
  readonly redactTokens?: boolean;
  /**
   * When `true`, scrub credentials embedded in a URL authority
   * (`scheme://user:pass@host`) while leaving network topology alone.
   * Implied by {@link redactInfra}, which takes the whole infra pass.
   * The export boundary takes this half on its own: a URL password is a
   * credential, whereas a `host:port` in an authored note is a reference
   * a portable bundle has to keep.
   */
  readonly redactUrlCredentials?: boolean;
}

/**
 * A scan and what it could and could not see. `truncated` is a fact about
 * the SCAN - the input was longer than the window - and never a fact read
 * back off the output text. {@link wasScanTruncated} exists for a consumer
 * holding only bytes off disk; a caller that ran the scan itself must use
 * this, because a payload is free to quote the marker verbatim and a
 * substring test on the output would then let an oversized string report
 * itself as fully scanned.
 */
export interface RawScanResult {
  readonly text: string;
  readonly truncated: boolean;
}

/**
 * The line breaks of a replaced span, to follow its placeholder. A span
 * that crosses a line break - a quoted value read to its real closing
 * quote - would otherwise join two lines into one, and a rule that reads to
 * the end of a line would then run on into text that was never its value
 * and could hide a later label while leaving that label's own value, which
 * crosses the next break, standing.
 */
function lineBreaksOf(span: string): string {
  return span.match(/\r\n|\n|\r/g)?.join("") ?? "";
}

/**
 * Whether a match ends where its line ends, from the offset and the whole
 * text a replacement function receives after its groups.
 */
function endsLine(match: string, where: readonly unknown[]): boolean {
  const text = where.findLast((item): item is string => typeof item === "string");
  const offset = where.findLast((item): item is number => typeof item === "number");
  if (text === undefined || offset === undefined) return false;
  const next = text.charCodeAt(offset + match.length);
  return Number.isNaN(next) || next === 0x0a || next === 0x0d;
}

/**
 * The quote a value opens with when the value never closes it and runs to
 * the end of its line ({@link unfinishedQuoted}), else null. It reads the
 * value as the rule that matched it does: a doubled quote is no close, a
 * backslash escapes the character after it in double quotes, and in single
 * quotes only under a rule that reads it so (`singleQuoteEscape`; a shell
 * or YAML single-quoted value ends at its next quote, a backslash before it
 * included). So a value is unfinished here exactly when the rule found no
 * close, and a closed value keeps a closed placeholder, which nothing reads
 * as running on into the next line or the next string. Such a value is replaced by the opening
 * quote and the placeholder, with no closing quote and none of the line
 * breaks a reading to an escaped quote on a later line took (they would
 * leave blank lines where the value stood, and a blank line ends a
 * paragraph the ask check reads as one line): the value is still
 * unfinished, so a later read of the same text joined to its next line
 * (the ask check makes each paragraph one line) reads that line as more of
 * the value and hides it too, where a closed placeholder would end the
 * value there and leave the rest standing. A second run reads the same
 * unfinished value and writes the same text.
 */
function unfinishedQuote(
  value: string,
  atLineEnd: boolean,
  singleQuoteEscape: QuoteEscape,
): '"' | "'" | null {
  const quote = value[0];
  if (!atLineEnd || (quote !== '"' && quote !== "'")) return null;
  const backslash = quote === '"' || singleQuoteEscape === "backslash";
  for (let k = 1; k < value.length; k += 1) {
    const char = value[k];
    if ((backslash && char === "\\") || (char === quote && value[k + 1] === quote)) k += 1;
    else if (char === quote) return null;
  }
  return quote;
}

/** The placeholder in the quotes `value` opened with, if any. */
function quotedPlaceholder(value: string): string {
  if (value.startsWith('"')) return `"${PLACEHOLDER}"`;
  if (value.startsWith("'")) return `'${PLACEHOLDER}'`;
  return PLACEHOLDER;
}

/**
 * The replacement for a `key: value` match. A `Bearer <placeholder>` value
 * stays as the Bearer pass left it; any other value becomes one quoted
 * placeholder, quoted even when the source value was bare: the placeholder
 * opens with `*`, which YAML reads as an alias node, so an unquoted
 * replacement turns a valid mapping into a parse error.
 */
function redactColonValue(
  match: string,
  key: string,
  sep: string,
  value: string,
  ...where: unknown[]
): string {
  if (REDACTED_BEARER_VALUE_RE.test(value)) return match;
  const breaks = lineBreaksOf(value);
  const open = unfinishedQuote(value, endsLine(match, where), "doubled");
  if (open !== null) return `${key}${sep}${open}${PLACEHOLDER}`;
  if (value.startsWith("'") && value.endsWith("'")) return `${key}${sep}'${PLACEHOLDER}'${breaks}`;
  return `${key}${sep}"${PLACEHOLDER}"${breaks}`;
}

/**
 * The replacement for a quoted value across lines
 * ({@link COLON_QUOTED_LINES_RE}): the placeholder in the value's quotes,
 * then the value's line breaks; a value on one line is left as it is.
 */
function quotedLinesReplacement(match: string, key: string, sep: string, value: string): string {
  const breaks = lineBreaksOf(value);
  return breaks === "" ? match : `${key}${sep}${quotedPlaceholder(value)}${breaks}`;
}

/**
 * The replacement for a JSON or Python-literal entry under a wide key
 * ({@link JSON_WIDE_ENTRY_RE}, {@link JSON_WIDE_LAST_RE}): the placeholder
 * in the value's own quotes (a bare value in the key's), a backslash an
 * escape in both kinds of quotes.
 */
function jsonWideReplacement(
  match: string,
  keyPart: string,
  quote: string,
  value: string,
  ...where: unknown[]
): string {
  const open = unfinishedQuote(value, endsLine(match, where), "backslash");
  if (open !== null) return `${keyPart}${open}${PLACEHOLDER}`;
  // A quoted value keeps its own quotes, so whatever followed its closing
  // quote reads the same on a second run; a bare one takes the key's.
  const own =
    value.startsWith('"') || value.startsWith("'") ? value[0]! : quote === "`" ? '"' : quote;
  return `${keyPart}${own}${PLACEHOLDER}${own}${lineBreaksOf(value)}`;
}

/**
 * The replacement for an assignment or a flag whose value is read as one
 * word ({@link wordValue}): the label and its sign kept, the value one
 * placeholder with the value's line breaks after it, or the opening quote
 * and the placeholder for a value that never closes ({@link unfinishedQuote});
 * a flag's own `=` belongs to its value.
 */
function wordValueReplacement(
  match: string,
  label: string,
  sep: string,
  value: string,
  ...where: unknown[]
): string {
  const bare = value.replace(/^=[ \t]*/u, "");
  const open = unfinishedQuote(bare, endsLine(match, where), "none");
  return open !== null
    ? `${label}${sep}${open}${PLACEHOLDER}`
    : `${label}${sep}${PLACEHOLDER}${lineBreaksOf(value)}`;
}

const COLOUR_CODE_RE = new RegExp(COLOUR_CODE, "i");
const COLOUR_CODES_RE = new RegExp(COLOUR_CODE, "gi");

/** The private-use code points a mark is taken from. */
const MARK_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0xe000, 0xf8ff],
  [0xf0000, 0xffffd],
  [0x100000, 0x10fffd],
];

/**
 * A character `text` does not hold, to mark a place while the passes run and
 * take out again. It is neither a word character nor white space, so every
 * rule may start right after it. A text that holds every private-use
 * character there is cannot be read safely and is refused.
 */
export function absentMark(text: string): string {
  const usual = String.fromCodePoint(MARK_RANGES[0]![0]);
  if (!text.includes(usual)) return usual;
  const held = new Set(text);
  for (const [first, last] of MARK_RANGES) {
    for (let code = first; code <= last; code++) {
      const mark = String.fromCodePoint(code);
      if (!held.has(mark)) return mark;
    }
  }
  throw new Error("the text holds every private-use character: no mark is left for the redactor");
}

/** A slash of a link, as it is, escaped in JSON or percent-encoded. */
const LINK_SLASH = "(?:\\\\?/|%2F)";
/** One part of a share link's fragment: an id, a key, or what a pass left of it. */
const LINK_PART_CHARS = "[A-Za-z0-9_*%=+.~-]";
const LINK_PART = `${LINK_PART_CHARS}{4,256}`;
/** What a query before the fragment may hold. */
const LINK_QUERY_REST = "[^\\s#\"'<>]{0,512}";
/**
 * How the address of a share link runs up to a sign that starts its fragment:
 * an optional slash and query, and how far an id before them reaches.
 */
interface LinkReach {
  readonly query: string;
  readonly lazy: "" | "?";
}
/** Up to the last sign that fits. */
const LAST_SIGN: LinkReach = { query: `${LINK_SLASH}?(?:\\?${LINK_QUERY_REST})?`, lazy: "" };
/** Up to the first one, with an encoded query too; a token can take the digits of its sign. */
const FIRST_SIGN: LinkReach = {
  query: `${LINK_SLASH}?(?:(?:\\?|%3F|%(?=${PLACEHOLDER_PATTERN}))${LINK_QUERY_REST}?)??`,
  lazy: "?",
};
/** What a link in running text may hold after its `#`. */
const LINK_REST_CHARS = "[^\\s\"'<>`)\\]}]";

/**
 * The links of password-sharing services that carry the secret in the
 * fragment: host and path, then the form of a fragment that holds a key.
 *   - 1Password item links (agilebits.github.io/security-design/share.html).
 *   - Bitwarden Send (libs/common/src/tools/send in github.com/bitwarden/clients).
 *   - Proton Pass secure links (proton.me/support/pass-secure-link-security).
 *   - Keeper One-Time Share (docs.keeper.io, One-Time Share).
 *   - Yopass (github.com/jhaals/yopass, website/src).
 */
const shareLinks = ({
  query,
  lazy,
}: LinkReach): ReadonlyArray<readonly [address: string, fragment: string]> => [
  [`share\\.1password\\.(?:com|eu|ca)${LINK_SLASH}s${query}`, ""],
  [`send\\.bitwarden\\.com${query}`, `${LINK_SLASH}?${LINK_PART}${LINK_SLASH}${LINK_PART}`],
  [
    `vault\\.(?:bitwarden\\.(?:com|eu)|bitwarden-gov\\.com)${query}`,
    `${LINK_SLASH}send${LINK_SLASH}${LINK_PART}${LINK_SLASH}${LINK_PART}`,
  ],
  [
    // The id in the path can go for a token, and with it the end of the host,
    // the last word of the path or the digits of an encoded slash.
    `pass\\.proton\\.(?:me${LINK_SLASH}(?:s|secure-link)${LINK_SLASH}${LINK_PART}${lazy}|` +
      `(?:me${LINK_SLASH}(?:secure-|(?:s|secure-link)%))?${PLACEHOLDER_PATTERN}${LINK_PART_CHARS}{0,256}${lazy})${query}`,
    "",
  ],
  [
    `(?:keepersecurity\\.(?:com|eu|com\\.au|ca|jp)|govcloud\\.keepersecurity\\.us)` +
      `${LINK_SLASH}vault${LINK_SLASH}share${query}`,
    "",
  ],
  [
    `(?:share\\.)?yopass\\.se${query}`,
    `${LINK_SLASH}(?:[sf]${LINK_SLASH}${LINK_PART}${LINK_SLASH}${LINK_PART}|r${LINK_SLASH}${LINK_PART})`,
  ],
];
/** A fragment another rule has hidden a part of: a token can end inside a key and take the slash before it. */
const LINK_PART_HIDDEN = `(?:(?!#)${LINK_REST_CHARS}){0,256}?${PLACEHOLDER_PATTERN}`;
/** The sign before the fragment; of an encoded one a token can take the digits. */
const LINK_SIGN = `(?:#|%23|%(?=${PLACEHOLDER_PATTERN}))`;
const shareLinkRegExp = (reach: LinkReach): RegExp =>
  new RegExp(
    `(?:(?<![A-Za-z0-9.-])|(?<=%2F))((?:${shareLinks(reach)
      .map(
        ([address, fragment]) =>
          `${address}(?=${LINK_SIGN}(?:${fragment}${LINK_REST_CHARS}|${LINK_PART_HIDDEN}))`,
      )
      .join("|")})${LINK_SIGN})${LINK_REST_CHARS}+`,
    "gi",
  );
const SHARE_LINK_LAST_RE = shareLinkRegExp(LAST_SIGN);
const SHARE_LINK_FIRST_RE = shareLinkRegExp(FIRST_SIGN);

/**
 * Replace the fragment of a password share link; its address stays. A mark such
 * as a bracket ends a fragment, so of several signs both ends are read: the key
 * can stand behind the first, and more of the link behind the last.
 */
function redactShareLinks(text: string): string {
  const hide = (_match: string, address: string): string => `${address}${PLACEHOLDER}`;
  return text.replace(SHARE_LINK_LAST_RE, hide).replace(SHARE_LINK_FIRST_RE, hide);
}

/** Tags and marks that may stand around a code or its label in a message. */
const CODE_DECOR = "(?:<[^<>\\r\\n]{0,200}>|[\"'*_`(\\[]){0,8}";
/** Words after a number that make it a count. */
const COUNTED_WORDS =
  "(?:lines?|loc|bits?|bytes?|[kmg]b|chars?|characters?|words?|tokens?|files?|tests?|items?|rows?|times?|" +
  "errors?|warnings?|users?|commits?|functions?|ms|s|secs?|seconds?|mins?|minutes?|hours?|days?|px|percent)";
/**
 * What a sign-in code looks like: digits, two groups of digits, capitals and
 * digits, or two groups of four of them.
 */
const SIGN_IN_CODE =
  `(?:[A-Z]-)?(?:\\d{3,4}[ -]\\d{3,4}|\\d{6,8}|\\d{4,5}(?!\\d|[ \\t]{0,4}%|[ \\t]{1,4}${COUNTED_WORDS}\\b)|` +
  "[A-Z0-9]{4}-[A-Z0-9]{4}|(?=[A-Z0-9]{0,9}\\d)(?=[A-Z0-9]{0,9}[A-Z])[A-Z0-9]{6,10})(?![A-Za-z0-9]|[-.]\\d)";
/** A code of six characters or more follows. */
const LONG_CODE_AHEAD = "(?=[A-Z0-9-]{6}|\\d{3,4} \\d{3})";
/** A space inside a phrase, or the line break a mail program sets there. */
const PHRASE_GAP = "(?:[ -]|[ \\t]?\\r?\\n[ \\t>]{0,8})";
/** Kinds of code that sign nobody in. */
const ORDINARY_CODE_KINDS =
  "(?:discount|promo|promotion|promotional|coupon|voucher|gift|referral|invite|invitation|order|booking|tracking|error|exit|" +
  "status|country|area|postal|zip|product|project|source|qr|bar)";
/** The words that name such a code. */
const SIGN_IN_PHRASE =
  "(?:(?:verification|confirmation|sign[- ]?in|log[- ]?in|security|authentication|two-factor|2fa|mfa|" +
  `one[- ]time|single[- ]use|password[- ]reset)${PHRASE_GAP}(?:pass)?code|` +
  `one[- ]time${PHRASE_GAP}(?:password|passcode|pin)|otp|passcode|your code)`;
/** Words after "your code" that make it a piece of a program. */
const PROGRAM_WORDS =
  "(?:base|block|coverage|editor|length|limit|lines?|owners?|path|quality|review|sample|size|style)";
/** The same with the sender's name inside it (`your Example code`); it needs a sign and a long code. */
const NAMED_PHRASE = `(?:${SIGN_IN_PHRASE}|your(?:[ \\t]{1,4}(?!${ORDINARY_CODE_KINDS}\\b)[^\\s.,:;]{1,40}){1,3}?[ \\t]{1,4}code)`;
/** The short name of such a code in brackets after the phrase: `one-time password (OTP)`. */
const PHRASE_SHORT_NAME =
  "(?:[ \\t]{1,4}[(\\[](?:\\d?[A-Za-z]{2,12}|[A-Za-z]{4}\\d|[A-Za-z]{6,11}\\d{1,3})[)\\]])?";
/** Words right after the phrase that say where the code is for. */
const PHRASE_TAIL = "(?:[ \\t]+(?:for|to|from)(?:[ \\t]+[^\\s,:;]{1,60}){1,5}?)?";
/** The verbs that ask for a code, and what it is entered for. */
const SIGN_IN_PURPOSE =
  "(?:complete[ \\t]{1,4}(?:your[ \\t]{1,4})?)?(?:sign[- ]?in|log[- ]?in|verify|authenticate|confirm)";

/**
 * The sentences that bind a code to a sign-in. The first group is what
 * stays, the second the code; what follows the code is only looked at.
 *   1. the phrase, a sign or `is`, the code; after a table's bar, or with a
 *      name inside the phrase, one of six characters or more
 *   2. the phrase, then the code alone on the next line that is not empty;
 *      one line that asks to enter it may stand between them
 *   3. the phrase with the code right behind it, six characters or more
 *   4. the code, then "is your ... code"
 *   5. "enter" or "use", the code, then what it is for
 *   6. "enter this code", what it is for, the code
 */
const SIGN_IN_CODE_RES: ReadonlyArray<RegExp> = [
  `(\\b${SIGN_IN_PHRASE}${PHRASE_SHORT_NAME}${PHRASE_TAIL}${CODE_DECOR}[ \\t]{0,8}(?:is[ \\t]{0,2}:?|[:=-])${CODE_DECOR}\\s{0,8}${CODE_DECOR})(${SIGN_IN_CODE})`,
  `(\\b${NAMED_PHRASE}${PHRASE_SHORT_NAME}${PHRASE_TAIL}${CODE_DECOR}[ \\t]{0,8}(?:is[ \\t]{0,2}:?|[:=|-])${CODE_DECOR}\\s{0,8}${CODE_DECOR})${LONG_CODE_AHEAD}(${SIGN_IN_CODE})`,
  `(\\b${SIGN_IN_PHRASE}\\b[^\\r\\n]{0,120}(?:\\r?\\n[ \\t>|]{0,16}){1,4}` +
    `(?:(?:please[ \\t]{1,4})?(?:enter|use|type|copy)\\b[^\\r\\n]{0,120}(?:\\r?\\n[ \\t>|]{0,16}){1,4})?` +
    `${CODE_DECOR}[ \\t]{0,8})(?=[A-Z0-9-]{5}|\\d{3,4} \\d)(${SIGN_IN_CODE})` +
    `(?=${CODE_DECOR}[ \\t|.]{0,16}(?:[\\r\\n]|$))`,
  `(\\b${SIGN_IN_PHRASE}${PHRASE_SHORT_NAME}[ \\t]{1,8}${CODE_DECOR})${LONG_CODE_AHEAD}(${SIGN_IN_CODE})`,
  `(?<![A-Za-z0-9.,#/-])()(${SIGN_IN_CODE})(?=${CODE_DECOR}[ \\t]{1,8}(?:is|as)[ \\t]{1,8}your[ \\t]{1,8}` +
    `(?:(?!${ORDINARY_CODE_KINDS}\\b)[^\\s.,:;]{1,40}[ \\t]{1,8}){0,3}?(?:code|otp|passcode|pin|one[- ]time[ -]password)\\b` +
    `(?![ \\t]{1,4}${PROGRAM_WORDS}\\b))`,
  `(\\b(?:enter|use|type)[ \\t]{1,8}(?:the[ \\t]{1,8})?(?:code[ \\t]{1,8}${CODE_DECOR}|${CODE_DECOR}${LONG_CODE_AHEAD}))(${SIGN_IN_CODE})` +
    `(?=${CODE_DECOR}[ \\t]{1,8}(?:to|for)[ \\t]{1,8}${SIGN_IN_PURPOSE})`,
  `(\\b(?:enter|use|type)[ \\t]{1,8}(?:this|the|the following)[ \\t]{1,8}code[ \\t]{1,8}(?:to|for)[ \\t]{1,8}` +
    `${SIGN_IN_PURPOSE}\\b[^\\r\\n:]{0,80}:${CODE_DECOR}\\s{0,8}${CODE_DECOR})(${SIGN_IN_CODE})`,
].map((source) => new RegExp(source, "gi"));

/**
 * The last line of a message that binds a code to a site; its form is fixed,
 * so it needs no words. The site is a host with a dot, and the code holds a
 * digit; one in small letters holds letters between digits: `@ann #garden`
 * and `@ann.example.com #day1` are a mention and a tag. A year is no code.
 */
const SITE_BOUND_CODE_RE =
  /((?:^|\n)@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}[ \t]+#)(?=[A-Z-]{0,11}\d[A-Z0-9-]{0,11}(?!\S)|[A-Za-z0-9-]{0,10}\d[A-Za-z]{1,9}\d)(?!(?:19|20)\d\d(?!\S))([A-Za-z0-9-]{4,12})(?=(?:[ \t]+[@%][^\s]{1,253})?\s*$)/;

/**
 * No code: a year, a name with a number in it (`SHA256`, `RFC6238`), an error
 * or a ticket (`TS2345`, `JIRA1234`), or two words (`READ-ONLY`).
 */
const NO_CODE_RE =
  /^(?:(?:19|20)\d\d|[A-Z]{2,5}\d{4}|(?:E|TS|RFC|SHA|AES|ISO|IEC|HS|RS|ES|PS|MD|UTF|HTTP|TLS|BASE|FIPS)\d+|(?=[A-Z-]*[AEIOU])[A-Z]{4}-[A-Z]{4})$/i;

/**
 * A link in running text: scheme and host, then the rest. A slash, an `&`
 * and a `=` may be escaped as JSON text holds them, and a mark as Markdown
 * does (`\_`); any other backslash ends the link.
 */
const LINK_RE =
  /(\bhttps?:(?:\\?\/){2}(?:[^\s"'<>`)\]\\/?#]|\\[._~-])+)((?=[/?#]|\\\/)[^\s"'<>`)\]\\]*(?:\\(?:[/_.~=&?#%+!*-]|u0026|u003d)[^\s"'<>`)\]\\]*)*)/gi;
/** What parts the pieces of a link after its host. */
const LINK_SEPARATOR_RE = /(\\?[/?#&]|\\u0026|;)/iu;
/** Marks that end a value: they belong to the text or the table around the link. */
const LINK_MARK_RE = /[,|!*]/u;
/** Text after such a mark that is no more of the link; `!` and `*` may stand in a value, so no word follows them. */
const LINK_TAIL_RE = /^(?:[!*]+(?![!*\p{L}\p{N}_-])[^&=/?#\\]*|[,|][^&=/?#\\]*)$/u;
/** An encoded character, which parts words inside a value. */
const ENCODED_CHARACTER_RE = /%[0-9A-F]{2}/gi;
/** Path segments that name what a sign-in link does. */
const LOGIN_SEGMENTS: ReadonlySet<string> = new Set([
  "magic-link",
  "magiclink",
  "magic",
  "login",
  "log-in",
  "signin",
  "sign-in",
  "reset",
  "reset-password",
  "password-reset",
  "change-password",
  "forgot-password",
  "new-password",
  "set-password",
  "verify",
  "verify-account",
  "verify-email",
  "email-verification",
  "confirm",
  "confirm-account",
  "confirm-email",
  "confirmation",
  "invite",
  "invites",
  "invitation",
  "magic-login",
  "otp",
  "shared-invite",
  "activate",
  "activate-account",
  "activation",
]);
/** Query fields that hold the value of such a link. */
const LOGIN_CODE_FIELD = "code";
const LOGIN_FIELDS: ReadonlySet<string> = new Set([
  LOGIN_CODE_FIELD,
  "token",
  "otp",
  "ticket",
  "key",
]);
/** A value with a digit in it, or long enough for a token; a `code` in letters is one in capitals. */
const LOGIN_NUMBER_RE = /^(?=.*\d).{4,}$/;
const LOGIN_LETTERS_RE = /^.{10,}$/;
const LOGIN_CAPITALS_RE = /^[A-Z]{6,}$/;

/** Whether `value` in the field `name` of a login link signs somebody in; `code=error` does not. */
function holdsLoginValue(name: string, value: string): boolean {
  if (LOGIN_NUMBER_RE.test(value)) return true;
  return (name === LOGIN_CODE_FIELD ? LOGIN_CAPITALS_RE : LOGIN_LETTERS_RE).test(value);
}

/** Query fields that say where to go, who asks or where a visit came from. */
const ORDINARY_LINK_FIELD_RE =
  /^(?:next|continue|callback|service|scope|state|ref|source|lang|locale|url|(?:client|app)-id|redirect(?:-ur[il]|-to)?|return(?:-?url|-to)?|utm-.*)$/;
/** Path segments of a source repository or a page's own files, whose hashes open nothing. */
const REPOSITORY_SEGMENTS: ReadonlySet<string> = new Set([
  "archive",
  "assets",
  "blame",
  "blob",
  "commit",
  "commits",
  "compare",
  "pull",
  "raw",
  "releases",
  "src",
  "static",
  "tree",
]);
const OPAQUE_VALUE_RE = /^[A-Za-z0-9._~%=:+-]{16,}$/;
const OPAQUE_PIECE_MIN = 12;
/** Places inside one piece where small and capital letters and digits meet, as random text has them. */
const MIXED_PLACE_RE = /(?<=[a-z])[A-Z]|(?<=[A-Za-z])\d|(?<=\d)[A-Za-z]/g;
const MIXED_PLACES_MIN = 4;

/**
 * Whether a value is random, not words: a long piece that mixes letters and
 * digits, or small and capital letters and digits meeting again and again.
 */
function isOpaque(value: string): boolean {
  if (!OPAQUE_VALUE_RE.test(value)) return false;
  if ((value.match(MIXED_PLACE_RE)?.length ?? 0) >= MIXED_PLACES_MIN && /[A-Z]/.test(value)) {
    return true;
  }
  return value
    .split(/[-._~:+]/u)
    .some(
      (piece) => piece.length >= OPAQUE_PIECE_MIN && /[A-Za-z]/u.test(piece) && /\d/u.test(piece),
    );
}

/** Whether a part of a link is random: a hexadecimal number there is a public address or a digest. */
function isOpaqueInLink(part: string): boolean {
  return !/^0x[0-9a-fA-F]+$/.test(part) && isOpaque(part);
}

/** A segment or field name of a link in one spelling: `resetPassword`, `reset_password`, `reset-password`. */
function linkName(name: string): string {
  return name
    .replace(/\.(?:php|aspx?|html?|jsp)$/i, "")
    .replace(/([a-z])([A-Z])/g, "$1-$2")
    .replaceAll("_", "-")
    .toLowerCase();
}

/**
 * What stays behind a link that signs somebody in, read from `rest`, all
 * that follows its host: an action, then its value. Null for any other link.
 */
function textAfterSignIn(rest: string): string | null {
  let action = false;
  let end = 0;
  for (const [index, piece] of rest.split(LINK_SEPARATOR_RE).entries()) {
    const start = end;
    end += piece.length;
    if (index % 2 === 1) continue;
    const mark = piece.search(LINK_MARK_RE);
    const word = mark === -1 ? piece : piece.slice(0, mark);
    const plain = piece.replace(/\\u003d/giu, "=").replaceAll("\\", "");
    // The signs at the end pad a base64 value; they name no field.
    const part = (mark === -1 ? plain : plain.slice(0, plain.search(LINK_MARK_RE))).replace(
      /={1,2}$/u,
      "",
    );
    const eq = part.indexOf("=");
    const name = linkName(eq === -1 ? part : part.slice(0, eq));
    if (action) {
      if (eq === -1 && REPOSITORY_SEGMENTS.has(name)) return null;
      const value = part.slice(eq + 1);
      const opaque =
        !(eq !== -1 && ORDINARY_LINK_FIELD_RE.test(name)) &&
        isOpaqueInLink(value.replace(ENCODED_CHARACTER_RE, "---"));
      const field = eq !== -1 && LOGIN_FIELDS.has(name);
      if (opaque || (field && holdsLoginValue(name, value))) {
        const tail = rest.slice(start + word.length);
        return LINK_TAIL_RE.test(tail) && !tail.split(LINK_MARK_RE).some(isOpaqueInLink)
          ? tail
          : "";
      }
      if (field && mark !== -1 && holdsLoginValue(name, plain.slice(eq + 1))) return "";
    }
    action ||= eq === -1 && mark === -1 && LOGIN_SEGMENTS.has(name);
  }
  return null;
}

/** Take the codes a sentence or the last line binds to a sign-in out of `text`. */
function stripSignInCodes(text: string): string {
  let out = text;
  for (const re of SIGN_IN_CODE_RES) {
    out = out.replace(re, (match: string, lead: string, code: string) =>
      // The words are read in any case, a code in capitals only.
      /[a-z]/u.test(code) || NO_CODE_RE.test(code) ? match : `${lead}${PLACEHOLDER}`,
    );
  }
  return out.replace(SITE_BOUND_CODE_RE, `$1${PLACEHOLDER}`);
}

/** `text` with the rest of every login link, all that follows its host, put through `hide`; text after the link stays. */
function cutLoginLinks(text: string, hide: (rest: string) => string): string {
  return text.replace(LINK_RE, (match: string, origin: string, rest: string) => {
    const tail = textAfterSignIn(rest);
    return tail === null
      ? match
      : `${origin}${hide(rest.slice(0, rest.length - tail.length))}${tail}`;
  });
}

/**
 * Take one-time codes and login links out of a text the product received
 * from outside. A code goes only where the sentence binds it to a sign-in,
 * a link only when a part of its path names the action and a random value
 * follows; its scheme and host stay. Not part of {@link redactRawOutput}: a
 * number beside such a word is ordinary in a tool's output. Private regions
 * keep their tags.
 */
export function stripSignInSecrets(text: string): string {
  const coded = stripSignInCodes(text);
  const out = cutLoginLinks(coded, () => `/${PLACEHOLDER}`);
  // A link cut short can bring a code into the reach of the words that name
  // it. They may stand in the link too, so the codes are read before it as well.
  return out === coded ? out : stripSignInCodes(out);
}

/** {@link stripSignInCodes}, also past a long login link, as {@link stripSignInSecrets} reads them; the links stay whole. */
function stripCodesPastLinks(text: string): string {
  const coded = stripSignInCodes(text);
  const mark = absentMark(coded);
  const rests: string[] = [];
  const short = cutLoginLinks(coded, (rest) => {
    rests.push(rest);
    return mark;
  });
  if (rests.length === 0) return coded;
  // A code holds no mark, so each mark is still there, in the same order.
  let next = 0;
  return stripSignInCodes(short).replaceAll(mark, () => rests[next++]!);
}

/** A place in a text: `[start, end)`. */
export interface TextPlace {
  readonly start: number;
  readonly end: number;
}

/**
 * `text` without its private regions, the one-time codes read before: the words
 * that name a code can stand in a region while the code stands outside it. The
 * links stay, because one can take the separators of a table with it: they are
 * for the caller, cell by cell. `cellsOf` gives the places of the cells in the
 * text without its regions, in order: each cell that held a region is read once
 * more by itself with the region in it, since a code may have to end its cell.
 */
export function stripPrivateAfterCodes(
  text: string,
  cellsOf?: (visible: string) => Iterable<TextPlace>,
): string {
  const coded = stripCodesPastLinks(text);
  const visible = stripPrivateRegions(coded);
  if (cellsOf === undefined || visible === coded) return visible;
  const regions = privateRegionSpans(coded);
  let out = "";
  let copied = 0;
  let region = 0;
  // How much further a place stands in `coded` than in `visible`.
  let shift = 0;
  const passRegions = (end: number): void => {
    for (; region < regions.length && regions[region]!.start - shift < end; region++) {
      const { start, end: close } = regions[region]!;
      shift += close - start - PRIVATE_REGION_PLACEHOLDER.length;
    }
  };
  for (const { start, end } of cellsOf(visible)) {
    passRegions(start);
    const from = start + shift;
    const before = region;
    passRegions(end);
    if (region === before) continue;
    const cell = stripPrivateRegions(stripCodesPastLinks(coded.slice(from, end + shift)));
    out += visible.slice(copied, start) + cell;
    copied = end;
  }
  return out + visible.slice(copied);
}

/** Received text without its private regions, one-time codes and login links. */
export function stripPrivateAndSignIn(text: string): string {
  return stripSignInSecrets(stripPrivateAfterCodes(text));
}

/** An object or list on the way down of {@link stripSignInSecretsIn}: its entries, read up to `next`. */
interface OpenContainer {
  readonly source: object;
  readonly entries: [key: string, child: unknown][];
  next: number;
  changed: boolean;
}

/**
 * {@link stripSignInSecrets} over every string of a JSON-shaped value; a value
 * without any is returned as it is. The walk keeps its own stack, so no depth
 * of a received value stops it; one that holds itself is refused.
 */
export function stripSignInSecretsIn<T>(value: T): T {
  const open: OpenContainer[] = [];
  const inside = new Set<object>();
  const enter = (source: object): void => {
    open.push({ source, entries: Object.entries(source), next: 0, changed: false });
    inside.add(source);
  };
  const settle = (frame: OpenContainer, kept: unknown): void => {
    const entry = frame.entries[frame.next++]!;
    frame.changed ||= entry[1] !== kept;
    entry[1] = kept;
  };
  enter([value]);
  for (;;) {
    const frame = open.at(-1)!;
    if (frame.next < frame.entries.length) {
      const child = frame.entries[frame.next]![1];
      if (typeof child === "string") settle(frame, stripSignInSecrets(child));
      else if (
        typeof child !== "object" ||
        child === null ||
        !(Array.isArray(child) || isPlainContainer(child))
      ) {
        settle(frame, child);
      } else if (inside.has(child)) {
        throw new TypeError("a value that holds itself cannot be read for sign-in secrets");
      } else enter(child);
      continue;
    }
    open.pop();
    inside.delete(frame.source);
    const parent = open.at(-1);
    if (parent === undefined) return frame.entries[0]![1] as T;
    let kept = frame.source;
    if (frame.changed) {
      kept = Array.isArray(frame.source)
        ? frame.entries.map(([, child]) => child)
        : Object.fromEntries(frame.entries);
    }
    settle(parent, kept);
  }
}

/**
 * The scanning form of {@link redactRawOutput}, returning the redacted
 * text together with whether the scan window was exceeded. Every caller
 * that has to REFUSE on a partial scan (the egress guard, through
 * {@link redactStructured}) reads truncation from here.
 */
export function scanRawOutput(text: string, opts: RedactRawOutputOptions = {}): RawScanResult {
  if (!text) return { text, truncated: false };

  // Scrub known literals BEFORE the truncation guard: a secret value
  // straddling the cut boundary must not survive as a partial
  // fragment in the kept prefix.
  let out = text;
  for (const literal of opts.literals ?? []) {
    if (literal.length === 0) continue;
    out = out.split(literal).join(PLACEHOLDER);
  }

  // Fail closed on oversized input: scan the prefix that fits the window,
  // drop the unscanned tail, and flag the result so a downstream consumer
  // treats it as unverified rather than trusting it as fully scanned.
  const maxInput = opts.maxInput ?? MAX_REDACTOR_INPUT;
  const truncated = out.length > maxInput;
  if (truncated) out = out.slice(0, maxInput) + SCAN_TRUNCATED_MARKER;

  out = redactPasses(stripPrivateRegions(out), opts);

  // A colour code ends in a letter, so a credential right after it is glued
  // to a word. Read once more with a mark after each code, over what the
  // passes left: nothing hidden so far can show again.
  if (COLOUR_CODE_RE.test(out)) {
    const mark = absentMark(out);
    const marked = out.replace(COLOUR_CODES_RE, (code) => `${code}${mark}`);
    out = redactPasses(marked, opts).replaceAll(mark, "");
  }
  return { text: out, truncated };
}

/** Every pass over a text whose private regions are gone, in order. */
function redactPasses(text: string, opts: RedactRawOutputOptions): string {
  let out = text;

  // Order matters: handle JSON entries first so the COLON_VALUE_RE
  // doesn't also match inside JSON pairs (the negative-lookbehind
  // keeps it off the `"key":` portion, but if we ran COLON_VALUE_RE
  // first, a value like `"token": "abc123"` could be partially
  // mangled).
  // A value that never closes keeps its opening quote and no closing one
  // ({@link unfinishedQuote}), in every rule below. A member of an object
  // first, to its closing quote, whatever stands inside it.
  out = out.replace(JSON_MEMBER_RE, jsonWideReplacement);
  out = replaceReadings(
    out,
    JSON_ENTRY_RE,
    (match: string, keyPart: string, value: string, ...where: unknown[]) => {
      const open = unfinishedQuote(value, endsLine(match, where), "backslash");
      return open !== null ? `${keyPart}${open}${PLACEHOLDER}` : `${keyPart}"${PLACEHOLDER}"`;
    },
  );
  // The value is quoted as the key is, a number or a literal included.
  out = replaceReadings(out, JSON_WIDE_ENTRY_RE, jsonWideReplacement);

  out = out.replace(
    ESCAPED_JSON_ENTRY_RE,
    // A bare value is replaced by a bare placeholder: in escaped quotes, a
    // second run would read the text after it as more of a quoted value.
    (_match: string, keyPart: string, quote: string, value: string) =>
      value.startsWith("\\")
        ? `${keyPart}\\${quote}${PLACEHOLDER}\\${quote}`
        : `${keyPart}${PLACEHOLDER}`,
  );
  out = replaceReadings(out, ENV_RE, wordValueReplacement);

  // Bearer headers BEFORE the generic colon rule.
  out = out.replace(BEARER_RE, (_match, prefix: string) => `${prefix}${PLACEHOLDER}`);

  // Bare JWTs BEFORE the opt-in passes: the token pass would eat only the
  // payload and signature segments (the header slips the entropy gate) and
  // leave a half-standing credential, and the URL pass must see a
  // JWT-in-a-password already collapsed.
  out = out.replace(JWT_RE, PLACEHOLDER);

  // Indented continuations BEFORE the single-line rule: `token: |` has a
  // same-line value the colon rule would consume, leaving its block behind.
  out = out.replace(
    YAML_SECRET_BLOCK_RE,
    (_match, codes: string, indent: string, key: string) =>
      `${codes}${indent}${key}: "${PLACEHOLDER}"\n`,
  );
  out = out.replace(
    YAML_SECRET_LIST_BLOCK_RE,
    (_match, codes: string, indent: string, gap: string, key: string) =>
      `${codes}${indent}-${gap}${key}: "${PLACEHOLDER}"\n`,
  );

  out = out.replace(COLON_QUOTED_LINES_RE, quotedLinesReplacement);
  out = replaceReadings(out, COLON_VALUE_RE, redactColonValue);
  out = replaceReadings(out, COLON_WIDE_RE, redactColonValue);
  out = replaceReadings(out, FLAG_VALUE_RE, wordValueReplacement);

  // The bare-token pass AFTER every labelled rule: a label can itself be
  // token-shaped (`tenant-12345678-password`), and replaced first it would
  // no longer name its value for the rule that reads it.
  let valueMark: string | null = null;
  if (opts.redactTokens) {
    out = redactCookiesInRuns(out, absentMark(out));
    valueMark = absentMark(out);
    out = redactBareTokens(markSuffixedValues(out, valueMark));
  } else if (opts.redactVendorTokens) {
    valueMark = absentMark(out);
    out = markSuffixedValues(out, valueMark).replace(VENDOR_TOKEN_RE, PLACEHOLDER);
  }

  // Infra-topology pass last: it runs on values the key/value passes
  // already left untouched (bare coordinates), and any value they redacted
  // is now a placeholder with no IP/host shape left to match.
  if (opts.redactInfra) out = redactInfraTopology(out);
  else if (opts.redactUrlCredentials) out = redactUrlCredentials(out);

  // Labels with a suffix last of all, over what every rule above left: the
  // value starts after `=`, which a base64 run of the token pass may hold,
  // so replaced any earlier it would stop that run from hiding the label's
  // own last word.
  if (valueMark !== null) out = hideMarkedValues(out, valueMark, true);
  const cookieMark = valueMark ?? absentMark(out);
  out = replaceReadings(
    out,
    out.includes(cookieMark) ? envSuffixedRe(cookieMark) : ENV_SUFFIXED_RE,
    (match: string, label: string, sep: string, value: string, ...where: unknown[]) => {
      const sign = sep.replace(cookieMark, "");
      // Hidden here, the name of a cookie header would leave its pairs without it.
      return opensCookieHeader(value)
        ? `${label}${sign}${cookieMark}${value}`
        : wordValueReplacement(match, label, sign, value, ...where);
    },
  );
  out = replaceReadings(out, JSON_WIDE_LAST_RE, jsonWideReplacement);

  // Cookies over what every labelled rule left: hidden earlier, a label
  // inside a cookie would be gone, and with it what its rule reads past the
  // end of the cookie.
  const waiting = out.includes(cookieMark);
  out = redactCookies(out);
  if (waiting) {
    // A value that waited may have covered a later label of its line.
    out = hideMarkedValues(out, cookieMark, false);
    out = replaceReadings(out, ENV_SUFFIXED_RE, wordValueReplacement);
  }

  // Share links, over what the other rules left. An address with a hidden scheme
  // may run into one, so it comes after them. Then last: a placeholder any pass
  // put into frontmatter value position has to be quoted or the block stops
  // parsing.
  out = redactShareLinks(out).replace(HIDDEN_SCHEME_USERINFO_RE, `$1${PLACEHOLDER}@`);
  return quoteRedactedFrontmatter(out);
}

export function redactRawOutput(text: string, opts: RedactRawOutputOptions = {}): string {
  return scanRawOutput(text, opts).text;
}

/**
 * `stem`, or `stem0`, `stem1`, …: the first of them that `text` does not
 * hold. A word set into or after a text to watch what a reading does with
 * it is told apart from anything the text holds only when the text holds
 * no copy of it; so it is chosen per text, never fixed.
 *
 * One pass over the text. `stem<n>` is in the text exactly when a copy of
 * the stem stands there with the digits of `n` at the start of the digits
 * that follow it. With `c` copies, at most `c * w` numbers of up to `w`
 * digits are so taken, so the first number not taken has at most `w`
 * digits when `10 ** w` exceeds that count; the prefixes of up to `w`
 * digits of each copy's digits are all that is collected.
 */
export function wordAbsentFrom(text: string, stem: string): string {
  if (stem === "") throw new Error("the stem of an absent word is empty");
  const ends: number[] = [];
  for (let at = text.indexOf(stem); at !== -1; at = text.indexOf(stem, at + 1)) {
    ends.push(at + stem.length);
  }
  if (ends.length === 0) return stem;
  let width = 1;
  while (10 ** width <= ends.length * width) width += 1;
  // Only the first `width` digits after each copy can take a number of up
  // to `width` digits; reading no further keeps the pass linear even when
  // the copies overlap (a stem of digits in a run of digits).
  const taken = new Set<string>();
  for (const end of ends) {
    let k = end;
    while (k < text.length && k - end < width) {
      const code = text.charCodeAt(k);
      if (code < 0x30 || code > 0x39) break;
      k += 1;
      taken.add(text.slice(end, k));
    }
  }
  let n = 0;
  while (taken.has(String(n))) n += 1;
  return `${stem}${n}`;
}

/**
 * What a text that ends with a label ends in, or holds: a credential word
 * (a suffix and a quote may follow it) and its sign, or a `Bearer` scheme at
 * the very end; or a quote anywhere, which may open a value that never
 * closes. A credential flag at the end is read from the text's last run
 * ({@link FLAG_AT_END_RE}). Every rule that reads a value after its label
 * needs one of them, so a text with none ends with no label, and the two
 * redactor runs of {@link endsWithLabel} are spared on ordinary prose.
 */
const MAY_END_WITH_LABEL_RE = new RegExp(
  `["']|(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?["']?\\s*(?:=>|[:=])[ \\t]*$|\\bbearer$`,
  "i",
);

/**
 * A credential flag as a whole run of identifier characters: a flag starts
 * where no such character stands before it ({@link FLAG_VALUE_RE}), so a
 * flag at the end of a text is the text's last run, read once from its
 * start. Searched for anywhere in the text instead, the pattern would be
 * tried from every dash of a long run, each try reading to the run's end.
 */
const FLAG_AT_END_RE = new RegExp(
  `^-{1,2}[A-Za-z0-9._-]*(?:${KEY_PATTERN})(?:${LABEL_SUFFIX})?$`,
  "i",
);

/** Whether a character code is a letter, a digit, `.`, `_` or `-`. */
function identifierCode(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    code === 0x2e ||
    code === 0x5f ||
    code === 0x2d
  );
}

/** Whether `text` may end with a label ({@link MAY_END_WITH_LABEL_RE}, {@link FLAG_AT_END_RE}). */
function mayEndWithLabel(text: string): boolean {
  if (MAY_END_WITH_LABEL_RE.test(text)) return true;
  let start = text.length;
  while (start > 0 && identifierCode(text.charCodeAt(start - 1))) start -= 1;
  return FLAG_AT_END_RE.test(text.slice(start));
}

/**
 * Whether `text` ends with a label whose value would be what follows it
 * (the next line of a paragraph made one line, the next string of a row):
 * read with a word after it, one space apart, the redactor hides that word,
 * and not merely as more of a value the text already holds (that value
 * ends where the text ends). A text whose value opens a quote and never
 * closes it ends unfinished, and its value runs on too. The word is one
 * the text does not hold ({@link wordAbsentFrom}).
 */
export function endsWithLabel(text: string, opts: RedactRawOutputOptions = {}): boolean {
  return labelEnding(text, opts) !== null;
}

/**
 * Whether the label `text` ends with reads its value on past a blank line
 * (`password=` and `Bearer` read across any white space): a word set after
 * a blank line is hidden. The word is one the text does not hold.
 */
export function labelReadsPastBlankLine(text: string, opts: RedactRawOutputOptions = {}): boolean {
  const head = text.trimEnd();
  if (head === "" || !mayEndWithLabel(head)) return false;
  const probe = wordAbsentFrom(head, "q7probe");
  return !redactRawOutput(`${head}\n\n${probe}`, opts).includes(probe);
}

/**
 * How `text` ends with a label ({@link endsWithLabel}): null when it does
 * not; else the quote its value opened and never closed, which only a
 * later quote of that kind ends (`unfinished`), or null there for a label
 * whose value is the next word or line.
 */
export function labelEnding(
  text: string,
  opts: RedactRawOutputOptions = {},
): { readonly unfinished: '"' | "'" | null } | null {
  const head = text.trimEnd();
  if (head === "" || !mayEndWithLabel(head)) return null;
  const alone = redactRawOutput(head, opts);
  if (alone.endsWith(`"${PLACEHOLDER}`)) return { unfinished: '"' };
  if (alone.endsWith(`'${PLACEHOLDER}`)) return { unfinished: "'" };
  const probe = wordAbsentFrom(head, "q7probe");
  const read = redactRawOutput(`${head} ${probe}`, opts);
  return !read.includes(probe) && read !== alone ? { unfinished: null } : null;
}

// ----- A received text, hidden in place -------------------------------------

/**
 * Every tag that parts a received text: those of a private region and those
 * of the blocks `personWords` of the text module takes out of a user turn.
 * The names stand here again because this file imports nothing. A tag added
 * there is added here and to tests/core/brain/sessions/mined-words.test.ts,
 * whose law fails when one it lists is missing here.
 */
const PARTING_TAG_RE =
  /(<\/?(?:private|untrusted_source|system-reminder|task-notification|command-(?:name|message|args)|local-command-(?:caveat|stdout|stderr)|bash-(?:input|stdout|stderr)|pasted_content)\b)([^<>]*)(>|(?=<)|$)/gi;

const RECEIVED_TEXT_REDACTION: RedactRawOutputOptions = Object.freeze({
  redactVendorTokens: true,
  redactUrlCredentials: true,
  maxInput: Number.POSITIVE_INFINITY,
});

const QUOTE_OR_HIDDEN_RE = new RegExp(`(:[ \\t]*)"(${PLACEHOLDER_PATTERN}")|\\\\.|["\\r\\n]`, "g");

/**
 * The common rules for one part. The colon rule sets quotes round what it
 * hides to the end of a line; inside a quoted value, as the principle of a
 * marker is, the first of them would end that value and the marker be lost.
 */
function redactPart(text: string): string {
  let quoted = false;
  return redactRawOutput(text, RECEIVED_TEXT_REDACTION).replace(
    QUOTE_OR_HIDDEN_RE,
    (match: string, colon: string | undefined, hidden: string | undefined) => {
      if (colon !== undefined && quoted) {
        quoted = false;
        return `${colon}${hidden!}`;
      }
      if (match === '"') quoted = !quoted;
      else if (match === "\n" || match === "\r") quoted = false;
      return match;
    },
  );
}

/**
 * One text between two tags with its credentials hidden. White space at its
 * end stays as it is, so a tag behind it stands where it stood in its line.
 * `before` is what stands in front of a private tag, as received: a label or
 * an open quote at its end has its value here, and so has a value the tag cut
 * in two, which `hiddenBefore` shows: it goes to the next white space, as a
 * value does, and punctuation alone is none of it. With `goesOn` the part is
 * read inside a value that reaches to the end of its line.
 */
function hidePart(text: string, before = "", hiddenBefore = "", goesOn = false): string {
  const core = text.trimEnd();
  if (core === "") return text;
  const lead = core.slice(0, core.length - core.trimStart().length);
  let body = core.slice(lead.length);
  const label = before === "" ? null : labelEnding(before, RECEIVED_TEXT_REDACTION);
  if (goesOn && !/[\r\n]/.test(lead)) {
    body = body.replace(/^[^\r\n\p{L}\p{N}]*[\p{L}\p{N}][^\r\n]*/u, PLACEHOLDER);
  } else if (label !== null) {
    const context =
      label.unfinished === null
        ? `${before
            .trimEnd()
            .split(/[\r\n]/)
            .at(-1)!} `
        : `password=${label.unfinished}`;
    const read = redactPart(`${context}${body}`);
    // A whole quoted value loses its quotes, and the one behind the tag has to stay.
    const closed = `password=${PLACEHOLDER}`;
    if (read.startsWith(context)) body = read.slice(context.length);
    else if (label.unfinished !== null && read.startsWith(closed)) {
      body = `${PLACEHOLDER}${label.unfinished}${read.slice(closed.length)}`;
    }
    // Where the reading leaves the label otherwise than it stands, the line goes whole.
    else body = body.replace(/^[^\r\n]*/, PLACEHOLDER);
  } else if (lead === "" && endsInHiddenValue(before, hiddenBefore)) {
    body = body.replace(/^[^\s\p{L}\p{N}]*[\p{L}\p{N}]\S*/u, PLACEHOLDER);
  }
  return `${redactPart(lead + body).trimEnd()}${text.slice(core.length)}`;
}

/**
 * Whether a value was hidden at the end of a part and may go on behind the tag
 * there. What follows `key="value"` without a space is hidden with it, since
 * that rule drops the quotes.
 */
function endsInHiddenValue(before: string, hiddenBefore: string): boolean {
  return hiddenBefore.endsWith(PLACEHOLDER) || endsInHiddenLine(before, hiddenBefore);
}

/**
 * Whether the colon rule hid the end of a part. It reads to the end of the line
 * and sets quotes round what it hides; a quote that stood there as received has
 * closed the value.
 */
function endsInHiddenLine(before: string, hiddenBefore: string): boolean {
  return hiddenBefore.endsWith(`${PLACEHOLDER}"`) && !before.endsWith('"');
}

/** What the part behind `received` is read after: an open quote runs on until a part closes it. */
function readBehind(before: string, received: string): string {
  const quote = before === "" ? null : labelEnding(before, RECEIVED_TEXT_REDACTION)?.unfinished;
  if (quote === null || quote === undefined) return received;
  const open = `password=${quote}`;
  const still = labelEnding(open + received, RECEIVED_TEXT_REDACTION)?.unfinished === quote;
  return still ? open : received;
}

/** `text` without the white space behind its last visible character or line break. */
function trimLineEnd(text: string): string {
  const core = text.trimEnd();
  const tail = text.slice(core.length);
  return core + tail.slice(0, Math.max(tail.lastIndexOf("\n"), tail.lastIndexOf("\r")) + 1);
}

function hideOnce(text: string): string {
  const coded = stripSignInSecrets(text);
  let out = "";
  let before = "";
  let hiddenBefore = "";
  /** The part in front ended inside a value that reaches to the end of its line. */
  let inLine = false;
  /** Such a value goes on over a region that begins in it, to the end of the line. */
  let goesOn = false;
  let cursor = 0;
  const part = (end: number): void => {
    // The `<` that ends an unfinished tag goes with the tag, not with a value behind it.
    if (cursor > 0 && end > cursor && coded[cursor] === "<" && coded[cursor - 1] !== ">") {
      out += "<";
      cursor++;
    }
    const received = coded.slice(cursor, end);
    const hidden = hidePart(received, before, hiddenBefore, goesOn);
    const isSameLine = !/[\r\n]/.test(received);
    goesOn &&= isSameLine;
    if (received.trim() !== "" || !isSameLine) {
      inLine = endsInHiddenLine(trimLineEnd(received), trimLineEnd(hidden));
    }
    if (received.trim() !== "") [before, hiddenBefore] = [readBehind(before, received), hidden];
    // White space alone ends a value cut in two; a label or an open quote reads on over it.
    else if (received !== "") hiddenBefore = "";
    out += hidden;
  };
  for (const tag of coded.matchAll(PARTING_TAG_RE)) {
    part(tag.index);
    out += tag[1]! + hidePart(tag[2]!) + tag[3]!;
    cursor = tag.index + tag[0].length;
    // A label in a host block has no value in the person's text, nor the other way round.
    if (!/^<\/?private$/i.test(tag[1]!)) {
      before = hiddenBefore = "";
      inLine = goesOn = false;
    } else if (tag[1]!.startsWith("</")) {
      // A value that began in the region ends with it.
      inLine &&= goesOn;
    } else if (inLine) goesOn = true;
  }
  part(coded.length);
  return out;
}

/**
 * A text the product received, with every credential the common rules know,
 * every one-time code and every login link hidden, and all else in its
 * place: the tags of private regions and of host blocks stay, and what stands
 * between them is hidden part by part, so no rule reads across a tag and
 * takes it for a value. Hiding twice gives what hiding once gives.
 */
export function hideCredentials(text: string): string {
  let hidden = text;
  // A placeholder can bring a later word into the reach of a rule.
  for (let next = hideOnce(text); next !== hidden; next = hideOnce(next)) hidden = next;
  return hidden;
}

// ----- Identifiers, which are checked rather than rewritten ----------------
//
// A payload can be replaced: the vault still holds the original and the
// copy is merely poorer. An IDENTIFIER cannot. Redacting a filename merges
// the pages it names (three notes collapsed onto `concepts/***REDACTED***`,
// two bodies destroyed); redacting a mapping key renames a field; redacting
// a path segment hands a support person a path that does not exist. So an
// identifier is scanned and REPORTED, never rewritten - and a caller at a
// trust boundary decides what a report is worth.

/**
 * Key names whose value NAMES something rather than carrying content.
 * Matched on the last underscore/dash-separated segment, because
 * identifier keys compose (`bundle_path`, `session_id`, `config_path`).
 */
const IDENTIFIER_KEY_RE =
  /(^|[_-])(id|ids|uuid|uuids|guid|path|paths|slug|slugs|filename|filenames|basename)$/i;

/** True when a mapping key declares its value to be an identity. */
export function isIdentifierKeyName(name: unknown): boolean {
  return typeof name === "string" && IDENTIFIER_KEY_RE.test(name);
}

/** Rooted path forms, where internal whitespace is still a path. */
const PATH_ANCHOR_RE = /^(?:[/\\]|~[/\\]|\.{1,2}[/\\]|[A-Za-z]:[/\\])/;

/**
 * True when a whole string leaf is a filesystem path. A URL authority is
 * deliberately excluded (`://`, `@`): `scheme://user:pass@host` is a
 * credential the url-credential pass must still reach.
 */
export function isPathLikeValue(value: string): boolean {
  if (value.length === 0 || value.length > 4096) return false;
  if (value.includes("@") || value.includes("://")) return false;
  if (!value.includes("/") && !value.includes("\\")) return false;
  return PATH_ANCHOR_RE.test(value) || !/\s/.test(value);
}

/** Non-global copy: `.test` on a `/g` regex carries `lastIndex` between calls. */
const VENDOR_TOKEN_TEST_RE = new RegExp(VENDOR_TOKEN_RE.source);

/**
 * Does an identifier VALUE carry a credential? Vendor prefixes only. A
 * long mixed run is a guess, which is the right trade for a payload and
 * the wrong one for an identity: record ids, slugs and build ids are long
 * mixed runs BY CONSTRUCTION (`ctn_20260815120000_a1b2c3d4e5f6a7b8`), and
 * refusing every export that contains one would refuse every export.
 */
function identifierCarriesSecret(value: string): boolean {
  return VENDOR_TOKEN_TEST_RE.test(value);
}

/**
 * The FULL detector set applied to one string: a vendor prefix anywhere in
 * it, or a high-entropy run that is not one of the identifier shapes this
 * boundary hands through unchanged.
 *
 * One predicate rather than two copies, because the two positions that ask
 * for it - a mapping key name, and an identifier a foreign runtime named -
 * are asking the same question and must not drift into answering it
 * differently.
 */
function carriesBareCredential(value: string): boolean {
  if (identifierCarriesSecret(value)) return true;
  for (const match of value.matchAll(HIGH_ENTROPY_TOKEN_RE)) {
    if (!isPreservedIdentifier(match[0])) return true;
  }
  return false;
}

/**
 * Does a mapping KEY carry a credential? The full detector set, because a
 * key name is authored vocabulary rather than a generated identity: a
 * 24-character mixed run in key position is anomalous where the same run
 * in an id is ordinary. The OKF manifest's `producer_meta` is built from a
 * page's `x-*` frontmatter keys, which is how a token reaches this
 * position at all.
 */
function keyNameCarriesSecret(name: string): boolean {
  return carriesBareCredential(name);
}

/**
 * Does an identifier VALUE that a FOREIGN runtime named carry a
 * credential? The full detector set again, and the reason is that
 * {@link identifierCarriesSecret}'s narrowing does not reach here.
 *
 * That narrowing - vendor prefixes only, because "record ids, slugs and
 * build ids are long mixed runs BY CONSTRUCTION" - is an argument about
 * identities THIS vault generates, whose construction this code knows.
 * `session_id` and `turn_id` on a transcript record are neither: they are
 * a foreign harness's filename and a foreign harness's turn uuid, and
 * nothing in this build constrains their shape. A bare high-entropy run
 * in one of them is therefore not "an id by construction", it is an
 * unexplained secret-shaped string, and treating it as the former let a
 * transcript named `Xk7Qp2Rm9Wz4Tn6Yb8Vc3Ld5.jsonl` export verbatim under
 * exit 0 while its vendor-prefixed sibling refused the whole run.
 *
 * Opt-in ({@link RedactStructuredOptions.foreignIdentifiers}) rather than
 * the default, because the narrowing is still correct everywhere the
 * identifiers ARE vault-authored: turning this on for the preference and
 * OKF exports would refuse them over their own content addresses and
 * container ids.
 */
function foreignIdentifierCarriesSecret(value: string): boolean {
  return carriesBareCredential(value);
}

/** Bound on the reported list, so a refusal message stays readable. */
const MAX_REPORTED_IDENTIFIERS = 12;

// ----- Structured (mapping / tree) redaction --------------------------------

/**
 * Outcome of {@link redactStructured}: the transformed value plus the two
 * facts a caller at a trust boundary has to act on.
 */
export interface StructuredRedaction {
  /** The redacted value. Same shape as the input. */
  readonly value: unknown;
  /** True when any leaf changed - nothing was silently altered. */
  readonly redacted: boolean;
  /**
   * True when some string was larger than the scan window, so only its
   * prefix was examined. The value is NOT clean and NOT provably dirty;
   * a caller about to hand it outside must refuse rather than report
   * success. {@link wasScanTruncated} is the underlying reader.
   */
  readonly truncated: boolean;
  /**
   * Tree locations (`manifest.pages[2].bundle_path`, `producer_meta#0`)
   * where an IDENTIFIER is secret-shaped. Each one was left verbatim -
   * rewriting it would merge or rename what it identifies - so a caller
   * handing these bytes outside must act on this list rather than assume
   * the value is clean. Locations only: the identifier itself is the
   * secret, and echoing it into a message would leak what the refusal is
   * refusing to write.
   */
  readonly secretIdentifiers: ReadonlyArray<string>;
}

/**
 * {@link redactStructured}'s options: the raw-scan policy every string leaf
 * is scanned under, plus the one decision that only exists for a tree.
 */
export interface RedactStructuredOptions extends RedactRawOutputOptions {
  /**
   * When `true`, an IDENTIFIER value is judged by the full bare-token
   * detector ({@link foreignIdentifierCarriesSecret}) instead of by vendor
   * prefixes alone. Off by default, and set only by a boundary whose
   * identifiers were named OUTSIDE this vault - the transcript corpus,
   * whose `session_id` is a foreign harness's filename and whose `turn_id`
   * is its turn uuid. See {@link foreignIdentifierCarriesSecret} for why
   * the default narrowing is right everywhere else.
   */
  readonly foreignIdentifiers?: boolean;
}

/** Walked as data; anything else (Date, Map, class instance) passes through. */
function isPlainContainer(value: object): boolean {
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === Object.prototype || proto === null;
}

/** A whole argv item that is a credential flag ({@link SECRET_FLAG_PATTERN}). */
const SECRET_FLAG_RE = new RegExp(`^${SECRET_FLAG_PATTERN}$`, "i");

/**
 * True when `item` is the value of the argv flag `flag`: the flag names a
 * credential and the item is a string or a number. In an argv array the
 * flag and its value are two leaves, and the per-leaf scan sees the value
 * without the name that makes it one. A leading dash does not make the item
 * another flag: a program reads the word after such a flag as its value
 * whatever it starts with.
 */
function argvValueOfSecretFlag(flag: unknown, item: unknown): boolean {
  if (typeof flag !== "string" || !SECRET_FLAG_RE.test(flag)) return false;
  return typeof item === "number" || typeof item === "string";
}

/**
 * True for the sibling-pair shape configuration formats use for
 * environment entries: `{ name: "DB_PASSWORD", value: … }`. The credential
 * NAME sits in a SIBLING member, so the key-name rule - which reads only
 * the CURRENT key, and here sees `value`, which says nothing - never
 * fires, and a literal secret rode past the walk untouched.
 *
 * The matcher is the same {@link isSecretKeyName} the object branch
 * applies to a key; no new secret-name vocabulary. An entry without a
 * literal `value` member - the ECS `valueFrom` reference shape - is not a
 * literal secret and stays with the normal walk. A caller whose field names
 * are its own judges the name by `declares` instead. A name under `key` or
 * `header` has to declare a credential by its last words as well
 * ({@link keyHidesValue}): such pairs hold ordinary counts and ids too.
 */
export function siblingPairDeclaresSecret(
  item: unknown,
  declares: (name: unknown) => boolean = isSecretKeyName,
): boolean {
  if (typeof item !== "object" || item === null) return false;
  if (!isPlainContainer(item)) return false;
  const record = item as Record<string, unknown>;
  if (!("value" in record)) return false;
  if (declares(record["name"]) || isCookiePair(record)) return true;
  // An HTTP archive keeps a header as such a pair, some tools under `key`.
  return [record["key"], record["header"]].some(
    (label) => typeof label === "string" && declares(label) && keyHidesValue(label),
  );
}

/**
 * True when `item` is the cookie of curl's flag `flag` in an argv array: it
 * holds a pair. Without one it is the name of a cookie file.
 */
function argvValueOfCookieFlag(flag: unknown, item: unknown): boolean {
  if (typeof flag !== "string" || typeof item !== "string") return false;
  const match = COOKIE_FLAG_ITEM_RE.exec(flag);
  return match !== null && match[0] === flag && match[1] === undefined && item.includes("=");
}

/** The program name of curl in an argv array, `curl.exe`, `curl-8.1` and an image's tag too. */
const CURL_PROGRAM_RE = /(?:^|[\\/])curl(?![A-Za-z0-9])[^\\/\s]{0,64}$/i;

/**
 * True when the item at `index` is a value by the item before it: the
 * argument of a credential or cookie flag, or the cookie after its header's
 * name, as pairs and flat lists of raw headers hold it. An item that is such
 * a value names nothing itself, so a caller passes `taken` for the one
 * before.
 */
export function itemHoldsCredential(
  items: ReadonlyArray<unknown>,
  index: number,
  taken: boolean,
): boolean {
  if (index === 0 || taken) return false;
  const before = items[index - 1];
  const item = items[index];
  return (
    argvValueOfSecretFlag(before, item) ||
    argvValueOfCookieFlag(before, item) ||
    isCookieValue(before, item)
  );
}

/** The items of an argv array, one with the cookie glued to curl's `-b` hidden; any other stays. */
export function gluedCookiesHidden(items: ReadonlyArray<unknown>): ReadonlyArray<unknown> {
  let curl = typeof items[0] === "string" && /curl/i.test(items[0]);
  return items.map((item) => {
    if (typeof item !== "string") return item;
    curl ||= CURL_PROGRAM_RE.test(item);
    return curl && COOKIE_FLAG_ITEM_RE.exec(item)?.[1] !== undefined ? PLACEHOLDER : item;
  });
}

/** The name of a list of cookies: `cookies`, `cookieJar`. */
export const COOKIE_LIST_NAME_RE = /^(?:[A-Za-z0-9][A-Za-z0-9_.-]{0,255})?cookie(?:s|[-_]?jar)$/i;

/** A pair whose value is long and holds a digit: `chip=1` in a recipe is none. */
const LISTED_COOKIE_RE = /=(?=[^\s;]{0,64}\d)[^\s;]{8}/;

/** Whether `item` of a list named `key` is a cookie as a text, also in a list that only its name declares. */
export function isCookieText(key: string, item: unknown): boolean {
  if (isCookieValue(key, item)) return true;
  if (typeof item !== "string" || !COOKIE_LIST_NAME_RE.test(key)) return false;
  return LISTED_COOKIE_RE.test(item) && isCookieValue("cookie", item);
}

/** An entry of a `cookies` list: `value` is the cookie, whatever its name. */
export function isCookieEntry(item: unknown): item is Record<string, unknown> {
  return (
    typeof item === "object" &&
    item !== null &&
    isPlainContainer(item) &&
    ("name" in item || "key" in item) &&
    "value" in item &&
    item.value !== "" &&
    item.value !== PLACEHOLDER &&
    !(typeof item.value === "string" && PLAIN_WORDS_RE.test(item.value))
  );
}

/**
 * Redact a JSON-shaped value tree: every string leaf through
 * {@link redactRawOutput}, and every value whose KEY NAME declares a
 * credential ({@link isSecretKeyName}) replaced whole.
 *
 * This exists because redacting a SERIALISED document is unsafe. The
 * `key: value` pass consumes to end of line, so a note body reading
 * `my token: abc` inside a pretty-printed JSON string would lose the
 * closing quote and the document would stop parsing. Redacting the tree
 * and serialising afterwards has neither problem, and it is also the only
 * way the key-name rule can fire at all - a bare `sk-…` leaf carries no
 * assignment shape for the value passes to latch onto.
 *
 * `null` and `undefined` under a credential key are left alone on
 * purpose: absence is not a secret, and stamping a placeholder over it
 * would report a credential that is not configured as one that is.
 */
export function redactStructured(
  input: unknown,
  opts: RedactStructuredOptions = {},
): StructuredRedaction {
  let redacted = false;
  let truncated = false;
  const secretIdentifiers = new Set<string>();

  const record = (location: string): void => {
    if (secretIdentifiers.size < MAX_REPORTED_IDENTIFIERS) secretIdentifiers.add(location);
  };

  /**
   * `child` under the key `key` with the cookies of a list hidden: the
   * strings of a `set-cookie` array, the entries of a `cookies` array.
   */
  const cookiesHidden = (key: string, child: unknown): unknown => {
    if (!Array.isArray(child)) return child;
    const entries = COOKIE_LIST_NAME_RE.test(key);
    if (!entries && !/cookie/i.test(key)) return child;
    return child.map((item: unknown) => {
      const entry = entries && isCookieEntry(item);
      if (!entry && !isCookieText(key, item)) return item;
      redacted = true;
      return entry ? { ...item, value: PLACEHOLDER } : PLACEHOLDER;
    });
  };

  /**
   * Walk a plain object's entries under `location`, marking each value
   * secret when `secretKey` says its key declares one. One loop for both
   * positions that walk an object - the object branch, and the array
   * branch's sibling `{name, value}` pair - so the key reporting and the
   * location spelling cannot drift between them.
   */
  const walkEntries = (
    source: Record<string, unknown>,
    location: string,
    secretKey: (key: string, child: unknown) => boolean,
  ): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    let index = 0;
    for (const [key, child] of Object.entries(source)) {
      // The key is reported by POSITION, never by name: the name is the
      // secret in this case.
      const position = `${location}#${index}`;
      const keyIsSecret = keyNameCarriesSecret(key);
      if (keyIsSecret) record(position);
      const named = location === "" ? key : `${location}.${key}`;
      const childLocation = keyIsSecret ? position : named;
      out[key] = walk(
        cookiesHidden(key, child),
        childLocation,
        secretKey(key, child),
        isIdentifierKeyName(key),
      );
      index += 1;
    }
    return out;
  };

  const scanLeaf = (value: string): string => {
    // Truncation comes from the scan, never from a substring test on the
    // output: a leaf is free to quote the marker verbatim, and reading
    // the answer back out of the text let such a leaf release at any
    // size with its unscanned tail silently dropped.
    const scan = scanRawOutput(value, opts);
    if (scan.text !== value) redacted = true;
    if (scan.truncated) truncated = true;
    return scan.text;
  };

  const walk = (
    value: unknown,
    location: string,
    underSecretKey: boolean,
    underIdentifierKey: boolean,
  ): unknown => {
    if (underSecretKey) {
      if (value === null || value === undefined) return value;
      // A value that is already the placeholder is left as it is: nothing
      // was hidden now.
      if (value !== PLACEHOLDER) redacted = true;
      return PLACEHOLDER;
    }
    if (typeof value === "string" && /<private\b/i.test(value)) {
      // Before the look for a path: the close tag holds a slash. A text that
      // was no path with the region is none without it: its secrets are hidden.
      const bare = stripPrivateRegions(value);
      redacted = true;
      return underIdentifierKey || isPathLikeValue(value)
        ? walk(bare, location, false, underIdentifierKey)
        : scanLeaf(bare);
    }
    if (typeof value === "string" && (underIdentifierKey || isPathLikeValue(value))) {
      // Checked, never collapsed: see the identifier section above.
      //
      // The wider detector is applied only under an identifier KEY, never
      // to a leaf that merely looks path-shaped: `foreignIdentifiers` is a
      // statement about where a NAME came from, and a path-shaped run of
      // prose carries no such provenance.
      const secretShaped =
        opts.foreignIdentifiers === true && underIdentifierKey
          ? foreignIdentifierCarriesSecret(value)
          : identifierCarriesSecret(value);
      if (secretShaped) record(location);
      // One exception, and it is not a collapse: a `user:pass@host`
      // authority is not part of what an identifier identifies. Stripping
      // it leaves the identifier pointing at the same resource, where
      // replacing the identifier would point it at nothing. Without this,
      // a URL under a key named `source_path` would be exempt from the
      // credential pass that catches the same URL one key over. The key in
      // a password share link is no part of its address either.
      const cleaned = redactShareLinks(
        opts.redactInfra === true || opts.redactUrlCredentials === true
          ? redactUrlCredentials(value)
          : value,
      );
      if (cleaned !== value) redacted = true;
      return cleaned;
    }
    if (typeof value === "string") return scanLeaf(value);
    if (Array.isArray(value)) {
      // An item taken as a flag's value is no flag of its own: the item
      // after it is no value.
      let valueTaken = false;
      const items = gluedCookiesHidden(value);
      return items.map((item, index) => {
        if (item !== value[index]) redacted = true;
        const itemLocation = `${location}[${index}]`;
        const isValue = itemHoldsCredential(value, index, valueTaken);
        valueTaken = isValue;
        if (isValue) return walk(item, itemLocation, true, false);
        if (!siblingPairDeclaresSecret(item)) {
          return walk(item, itemLocation, false, underIdentifierKey);
        }
        // A `{name, value}` pair whose NAME declares a credential: the
        // literal rides in the sibling `value` member, so that member is
        // walked under a secret key. Every other member keeps the normal
        // per-key decision.
        return walkEntries(item as Record<string, unknown>, itemLocation, (key) =>
          key === "value" ? true : isSecretKeyName(key),
        );
      });
    }
    if (typeof value === "object" && value !== null) {
      if (!isPlainContainer(value)) return value;
      // A pair outside a list is no setting by its shape, so its name has to
      // declare a credential by its last words, as in a stored row.
      const secretPair = siblingPairDeclaresSecret(
        value,
        (name) => typeof name === "string" && keyHidesValue(name),
      );
      return walkEntries(
        value as Record<string, unknown>,
        location,
        (key, child) =>
          isSecretKeyName(key) || isCookieValue(key, child) || (secretPair && key === "value"),
      );
    }
    return value;
  };

  return {
    value: walk(input, "", false, false),
    redacted,
    truncated,
    secretIdentifiers: Object.freeze([...secretIdentifiers].toSorted()),
  };
}

// ----- Words the owner declares ---------------------------------------------

/*
 * A declared pattern describes words in a small notation instead of a regular
 * expression, so its cost is known before it runs. The step over these words
 * is no part of `scanRawOutput`: it runs on the finished result of the built-in
 * rules, so it can only hide more, and a caller that asks whether the built-in
 * rules changed a text is not misled by it.
 */

/** The bounds of a declared list. */
export const DECLARED_LIMITS = Object.freeze({
  patterns: 50,
  exceptions: 16,
  patternLength: 100,
  words: 4,
  listLength: 2000,
  /** Letters or digits of a pattern that stand for themselves. */
  fixed: 3,
  /** The same for a pattern in ideographs, where two make a name. */
  fixedIdeographs: 2,
});

/** Why an entry of the list, or a part of one, is not used. */
export type DeclaredProblem =
  | "not_a_list"
  | "not_an_entry"
  | "exception_unusable"
  | "empty"
  | "too_long"
  | "too_many_words"
  | "character"
  | "star_place"
  | "word_start"
  | "too_few_fixed"
  | "too_many_patterns"
  | "too_many_exceptions"
  | "list_too_long";

/** The number that stands for the list as a whole. */
export const NO_LIST_ENTRY = 0;

/** An entry by its number, counted from 1, or {@link NO_LIST_ENTRY}. */
export interface DeclaredFinding {
  readonly entry: number;
  readonly problem: DeclaredProblem;
}

/** One entry as it is stored. */
export interface DeclaredEntry {
  readonly pattern: string;
  readonly except?: ReadonlyArray<string>;
}

/** What stands between two of the characters that part a word. */
interface DeclaredPart {
  /** `*` before the fixed piece. */
  readonly lead: boolean;
  readonly head: string;
  /** The second fixed piece of `head*tail`. */
  readonly tail: string | null;
  /** `*` after the fixed piece. */
  readonly trail: boolean;
}

interface DeclaredPattern {
  readonly parts: ReadonlyArray<DeclaredPart>;
  /** What stands behind each part but the last: one character, or a space. */
  readonly joints: ReadonlyArray<string>;
  /** The longest piece without `#`: a text that lacks it holds no match. */
  readonly anchor: string;
}

interface DeclaredRule {
  readonly entry: number;
  readonly pattern: DeclaredPattern;
  readonly except: ReadonlyArray<DeclaredPattern>;
}

/** The usable entries of a list, and what is wrong with the others. */
export interface DeclaredList {
  readonly rules: ReadonlyArray<DeclaredRule>;
  readonly findings: ReadonlyArray<DeclaredFinding>;
}

export const NO_DECLARED_LIST: DeclaredList = Object.freeze({
  rules: Object.freeze([]),
  findings: Object.freeze([]),
});

/** The characters that part a word and stand for themselves. */
const JOINT_CHARS = ".@+'&";
const PATTERN_CHARS_RE = /^[\p{L}\p{M}\p{N}_\-.@+'&#* ]+$/u;
/**
 * How no word begins. A space is a `-` or `_` of the text too, so a word that
 * began with one could begin in two places, and a `*` alone in any.
 */
const NO_WORD_START_RE = /^\*?(?:[_-]|$)/;
const FIXED_CHAR_RE = /[\p{L}\p{N}]/gu;
const IDEOGRAPH_RE = /\p{Ideographic}/u;

const UPPER_LETTER_RE = /\p{Changes_When_Lowercased}/gu;
/** A lower-case letter that has another one of its own, such as a final form. */
const FOLDS_FURTHER_RE = /\p{Changes_When_Casefolded}/gu;

/** `letter` in the form `fold` gives, unless that is longer. */
const asLong = (letter: string, fold: (letter: string) => string): string => {
  const folded = fold(letter);
  return folded.length === letter.length ? folded : letter;
};

/**
 * The form texts and patterns are compared in, the same for a letter alone
 * and in a word. It is as long as the composed text, so that no letter makes
 * a comparison cost more than its place.
 */
function foldedForm(text: string): string {
  const composed = text.normalize("NFC");
  const lower = composed.toLowerCase();
  const small =
    lower.length === composed.length
      ? lower
      : composed.replace(UPPER_LETTER_RE, (one) => asLong(one, (letter) => letter.toLowerCase()));
  return small
    .replace(FOLDS_FURTHER_RE, (one) => asLong(one, (letter) => letter.toUpperCase().toLowerCase()))
    .replaceAll("\u2019", "'");
}

const NO_LETTERS: DeclaredPart = Object.freeze({
  lead: false,
  head: "",
  tail: null,
  trail: false,
});

function readPart(source: string): DeclaredPart | null {
  if (source === "") return null;
  // An ideograph stands in no run, so a `*` beside one would take nothing.
  if (source.includes("*") && IDEOGRAPH_RE.test(source)) return null;
  const lead = source.startsWith("*");
  const trail = source.length > 1 && source.endsWith("*");
  const inner = source.slice(lead ? 1 : 0, trail ? -1 : undefined);
  const pieces = inner.split("*");
  if (pieces.length === 1) return { lead, head: inner, tail: null, trail };
  const [head, tail] = pieces;
  if (pieces.length > 2 || lead || trail || !head || !tail) return null;
  return { lead: false, head, tail, trail: false };
}

/** The pattern of `source`, or the reason it is none. */
function compilePattern(source: string, exception: boolean): DeclaredPattern | DeclaredProblem {
  const folded = foldedForm(source).trim();
  if (folded === "") return "empty";
  if (folded.length > DECLARED_LIMITS.patternLength) return "too_long";
  if (!PATTERN_CHARS_RE.test(folded)) return "character";
  const words = folded.split(/ +/u);
  if (words.length > DECLARED_LIMITS.words) return "too_many_words";
  if (!exception) {
    const fixed = folded.match(FIXED_CHAR_RE)?.length ?? 0;
    const least = IDEOGRAPH_RE.test(folded)
      ? DECLARED_LIMITS.fixedIdeographs
      : DECLARED_LIMITS.fixed;
    if (fixed < least) return "too_few_fixed";
  }
  const parts: DeclaredPart[] = [];
  const joints: string[] = [];
  for (const [k, word] of words.entries()) {
    if (NO_WORD_START_RE.test(word)) return "word_start";
    if (k > 0) joints.push(" ");
    let from = 0;
    for (let i = 0; i <= word.length; i += 1) {
      if (i < word.length && !JOINT_CHARS.includes(word[i]!)) continue;
      // `&` between two names is a word without letters.
      const part = k > 0 && word === "&" ? NO_LETTERS : readPart(word.slice(from, i));
      if (part === null) return word.includes("*") ? "star_place" : "character";
      parts.push(part);
      if (i < word.length) joints.push(word[i]!);
      from = i + 1;
    }
  }
  const pieces = parts.flatMap((part) => [part.head, part.tail ?? ""]);
  const anchor = pieces
    .flatMap((piece) => piece.split("#"))
    .reduce((longest, piece) => (piece.length > longest.length ? piece : longest), "");
  return { parts, joints, anchor };
}

/** Whether two patterns are written differently only where the matcher sees no difference. */
export const samePattern = (a: string, b: string): boolean => {
  const [one, other] = [a, b].map((source) => foldedForm(source).trim().replace(/ +/g, " "));
  return one === other;
};

/** The reason `pattern` cannot be declared, or null. */
export function declaredPatternProblem(pattern: string, exception = false): DeclaredProblem | null {
  const compiled = compilePattern(pattern, exception);
  return typeof compiled === "string" ? compiled : null;
}

function readEntry(value: unknown): DeclaredEntry | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { pattern, except } = value as Record<string, unknown>;
  if (typeof pattern !== "string") return null;
  if (except === undefined) return { pattern };
  if (!Array.isArray(except)) return null;
  return { pattern, except: except as ReadonlyArray<string> };
}

/** Whether the value of the setting is no list at all: it is missing or empty. */
export const declaresNothing = (text: string | undefined): boolean => (text ?? "").trim() === "";

/**
 * The list a configuration value holds. It never throws: an entry that cannot
 * be used is left out and named by its number, and an exception that cannot
 * be used is left out of its entry, which then hides more and not less.
 */
export function readDeclaredList(text: string | undefined): DeclaredList {
  if (declaresNothing(text)) return NO_DECLARED_LIST;
  let entries: unknown;
  try {
    entries = JSON.parse(text ?? "");
  } catch {
    entries = null;
  }
  if (!Array.isArray(entries)) {
    return { rules: [], findings: [{ entry: NO_LIST_ENTRY, problem: "not_a_list" }] };
  }
  const rules: DeclaredRule[] = [];
  const findings: DeclaredFinding[] = [];
  let length = 0;
  for (const [index, value] of entries.entries()) {
    const entry = index + 1;
    // Nothing behind a limit is in use, so every such entry is named.
    if (entry > DECLARED_LIMITS.patterns || length > DECLARED_LIMITS.listLength) {
      const many = entry > DECLARED_LIMITS.patterns;
      findings.push({ entry, problem: many ? "too_many_patterns" : "list_too_long" });
      continue;
    }
    const read = readEntry(value);
    if (read === null) {
      findings.push({ entry, problem: "not_an_entry" });
      continue;
    }
    const pattern = compilePattern(read.pattern, false);
    if (typeof pattern === "string") {
      findings.push({ entry, problem: pattern });
      continue;
    }
    length += read.pattern.length;
    if (length > DECLARED_LIMITS.listLength) {
      findings.push({ entry, problem: "list_too_long" });
      continue;
    }
    const except: DeclaredPattern[] = [];
    const given = read.except ?? [];
    if (given.length > DECLARED_LIMITS.exceptions) {
      findings.push({ entry, problem: "too_many_exceptions" });
    }
    for (const source of given.slice(0, DECLARED_LIMITS.exceptions)) {
      const exception = typeof source === "string" ? compilePattern(source, true) : "not_an_entry";
      const fits =
        typeof exception !== "string" && length + source.length <= DECLARED_LIMITS.listLength;
      if (fits) {
        except.push(exception);
        length += source.length;
      } else {
        findings.push({ entry, problem: "exception_unusable" });
      }
    }
    rules.push({ entry, pattern, except });
  }
  return { rules, findings };
}

/** What a character is to a match. */
const WORD_CLASS = 1;
const RUN_CLASS = 2;
const DIGIT_CLASS = 4;
const IDEOGRAPH_CLASS = 8;

function classOf(ch: string): number {
  if (ch === "_" || ch === "-") return RUN_CLASS;
  if (/\p{Nd}/u.test(ch)) return WORD_CLASS | RUN_CLASS | DIGIT_CLASS;
  // No part of a run: without spaces a `*` would take the rest of the sentence.
  if (IDEOGRAPH_RE.test(ch)) return WORD_CLASS | IDEOGRAPH_CLASS;
  return /[\p{L}\p{M}\p{N}]/u.test(ch) ? WORD_CLASS | RUN_CLASS : 0;
}

const ASCII_CLASSES: ReadonlyArray<number> = Object.freeze(
  Array.from({ length: 0x80 }, (_, code) => classOf(String.fromCharCode(code))),
);

/** What a declared placeholder looks like, numbered or not. */
const DECLARED_PLACEHOLDER_PATTERN = "\\(redacted(?:-\\d+)?\\)";
/** The note of a cut scan, whole or its first words alone: a text that quotes them goes on behind. */
const SCAN_TRUNCATED_PATTERN = [SCAN_TRUNCATED_MARKER.trim(), SCAN_TRUNCATED_SENTINEL]
  .map((note) => note.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"))
  .join("|");
/** The reference to a stored payload (`brain/payload-registry.ts`), which a reader follows. */
const PAYLOAD_REFERENCE_PATTERN =
  "(?:\\[payload: )?o(?:sb|2b)-payload://[a-f0-9]{64}(?: chars=\\d+\\])?";
/** Spans that hold no words: what is hidden already, a cut scan, a reference to a payload, and base64. */
const WORDLESS_RE = new RegExp(
  `${PLACEHOLDER_PATTERN}|${PRIVATE_PLACEHOLDER_PATTERN}|${DECLARED_PLACEHOLDER_PATTERN}|` +
    `${PAYLOAD_REFERENCE_PATTERN}|` +
    `${SCAN_TRUNCATED_PATTERN}|data:[^\\s,"']{0,200};base64,[a-z0-9+/=]*`,
  "gi",
);
/** White space, also as JSON writes it. */
const WHITE_SPACE_RE = /(?:\s|\\[nrt])+/gu;
/** Marks of emphasis, of which this many may stand on each side of a space. */
const EMPHASIS = "*_~`";
const EMPHASIS_REACH = 3;
/** Each word may lie behind that many runs of marks, so this many runs are in question at once. */
const RUNS_KEPT = DECLARED_LIMITS.words * EMPHASIS_REACH;
/** The end of a colour code, as it is or as JSON writes it. */
const COLOUR_END_RE = /(?:\x1b|\\u001b|\\x1b)\[[0-9;]{0,16}m$/i;
const COLOUR_CODE_REACH = 24;
/** The letters behind a backslash that write a control character. */
const ESCAPE_LETTERS = "nrtbfv";

/**
 * A character written as percent-encoded bytes, or by its number in JSON. No
 * encoder writes a plain letter or digit so, and `5%4711` holds none. Two
 * backslashes write one, so a `u` behind them begins no number.
 */
const WRITTEN_CHAR_RE =
  /%(?:[0-2][0-9a-f]|3[a-f]|40|[57][b-f]|60)|%[cd][0-9a-f]%[89ab][0-9a-f]|%e[0-9a-f](?:%[89ab][0-9a-f]){2}|%f[0-4](?:%[89ab][0-9a-f]){3}|\\(?:\\|u[0-9a-f]{4})/gi;

/** The character that `written`, a match of {@link WRITTEN_CHAR_RE}, stands for; itself when it is none. */
function writtenChar(written: string): string {
  if (written === "\\\\") return written;
  if (written.startsWith("\\")) return String.fromCharCode(Number.parseInt(written.slice(2), 16));
  try {
    return decodeURIComponent(written);
  } catch {
    return written;
  }
}

/** `text` with every written character ({@link WRITTEN_CHAR_RE}) in its place. */
const readCharacters = (text: string): string => text.replace(WRITTEN_CHAR_RE, writtenChar);

/** `text` as {@link readCharacters} gives it, and where each of its places begins and ends in `text`. */
function charactersWithPlaces(text: string): {
  readonly read: string;
  readonly from: ReadonlyArray<number>;
  readonly to: ReadonlyArray<number>;
} {
  let read = "";
  const from: number[] = [];
  const to: number[] = [];
  let done = 0;
  const copyUntil = (end: number): void => {
    read += text.slice(done, end);
    for (; done < end; done += 1) {
      from.push(done);
      to.push(done + 1);
    }
  };
  for (const { 0: written, index } of text.matchAll(WRITTEN_CHAR_RE)) {
    copyUntil(index);
    const char = writtenChar(written);
    done = index + written.length;
    read += char;
    for (let k = 0; k < char.length; k += 1) {
      from.push(index);
      to.push(done);
    }
  }
  copyUntil(text.length);
  return { read, from, to };
}

/** A text in the form it is compared in, with the way back to its characters. */
interface FoldedText {
  readonly text: string;
  readonly classes: Uint8Array;
  readonly start: (at: number) => number;
  readonly end: (at: number) => number;
}

/**
 * A letter or digit with the marks on it, or one other character: a mark
 * behind a quote or behind an escape of JSON takes neither with it.
 */
const CLUSTER_RE = /(?<=\\)[nrtbfv]|[\p{L}\p{N}]\p{M}*|\p{M}+|[^\p{L}\p{N}\p{M}]/gu;

/** The first letter or mark that another one can be composed with to a new one. */
const FIRST_COMPOSING = 0x300;

/** Whether `next` is a part of the letter `held` begins: some letters are written in parts that are letters too. */
function composes(held: string, next: string): boolean {
  if (held.charCodeAt(0) < FIRST_COMPOSING || next.charCodeAt(0) < FIRST_COMPOSING) return false;
  const apart = held.normalize("NFC").length + next.normalize("NFC").length;
  return (held + next).normalize("NFC").length < apart;
}

function foldText(source: string): FoldedText {
  let text = foldedForm(source);
  let start = (at: number): number => at;
  let end = (at: number): number => at;
  // The form is as long as the composed text, so of that it keeps each place.
  if (text.length !== source.length || source.normalize("NFC") !== source) {
    const from: number[] = [];
    const to: number[] = [];
    let folded = "";
    const add = (cluster: string, index: number): void => {
      const form = foldedForm(cluster);
      folded += form;
      for (let k = 0; k < form.length; k += 1) {
        from.push(index);
        to.push(index + cluster.length);
      }
    };
    let held = "";
    let at = 0;
    for (const { 0: cluster, index } of source.matchAll(CLUSTER_RE)) {
      if (composes(held, cluster)) {
        held += cluster;
        continue;
      }
      add(held, at);
      held = cluster;
      at = index;
    }
    add(held, at);
    text = folded;
    start = (at) => from[at]!;
    end = (at) => to[at - 1]!;
  }
  text = text.replace(WORDLESS_RE, (span) => "\0".repeat(span.length));
  const classes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      classes[i] = ASCII_CLASSES[code]!;
      continue;
    }
    const ch = String.fromCodePoint(text.codePointAt(i)!);
    const kind = classOf(ch);
    classes[i] = kind;
    if (ch.length === 2) classes[(i += 1)] = kind;
  }
  return { text, classes, start, end };
}

interface DeclaredSpan {
  readonly from: number;
  readonly to: number;
  readonly entry: number;
}

/** What is known of the places of one run, looked at from its end down to `low`. */
interface RunSearch {
  readonly to: number;
  low: number;
  /** The last place that ends the match, and the end it gives; -1 as long as there is none. */
  at: number;
  end: number;
}

/** For each part of a pattern the runs it was looked for in: by where it ends, and by where its piece stands. */
type Known = ReadonlyArray<{ readonly ends: RunSearch[]; readonly pieces: RunSearch[] }>;

/** Looks for patterns in one text and counts the characters it compares, with one for each space. */
class DeclaredScan {
  compared = 0;
  private readonly text: string;
  private readonly classes: Uint8Array;
  private runEnds: Int32Array | null = null;
  private spaceEnds: Int32Array | null = null;

  /** `endsEscape` tells whether the letter at a place of `folded` ends an escape of JSON. */
  constructor(
    folded: FoldedText,
    private readonly endsEscape: (at: number) => boolean,
  ) {
    this.text = folded.text;
    this.classes = folded.classes;
  }

  /** Whether `piece` stands at `at`; `#` is any digit. */
  private stands(piece: string, at: number): boolean {
    if (at < 0 || at + piece.length > this.text.length) return false;
    for (let k = 0; k < piece.length; k += 1) {
      this.compared += 1;
      const wanted = piece[k]!;
      const here = this.text[at + k]!;
      if (wanted === "#" ? (this.classes[at + k]! & DIGIT_CLASS) === 0 : wanted !== here) {
        return false;
      }
    }
    return true;
  }

  /** Whether a match may lie between `at - 1` and `at`. */
  private border(at: number): boolean {
    if (at <= 0 || at >= this.text.length) return true;
    const before = this.classes[at - 1]!;
    const after = this.classes[at]!;
    if ((before & WORD_CLASS) === 0 || (after & WORD_CLASS) === 0) return true;
    if (((before | after) & IDEOGRAPH_CLASS) !== 0) return true;
    const last = this.text[at - 1]!;
    if (ESCAPE_LETTERS.includes(last) && this.text[at - 2] === "\\") return true;
    return (
      last === "m" && COLOUR_END_RE.test(this.text.slice(Math.max(0, at - COLOUR_CODE_REACH), at))
    );
  }

  /** The end of the run of letters, digits, `_` and `-` that `at` stands in. */
  private runEnd(at: number): number {
    this.runEnds ??= this.endsOfRuns();
    return this.runEnds[at] ?? at;
  }

  /** For each place the end of its run; the place itself where it stands in none. */
  private endsOfRuns(): Int32Array {
    const ends = new Int32Array(this.classes.length);
    for (let at = ends.length - 1; at >= 0; at -= 1) {
      const inRun = (this.classes[at]! & RUN_CLASS) !== 0;
      const goesOn = inRun && at + 1 < ends.length && (this.classes[at + 1]! & RUN_CLASS) !== 0;
      ends[at] = goesOn ? ends[at + 1]! : at + (inRun ? 1 : 0);
    }
    return ends;
  }

  /** The end of the white space that `at` stands in, which is `at` where it stands in none. */
  private spaceEnd(at: number): number {
    if (this.spaceEnds === null) {
      this.spaceEnds = new Int32Array(this.text.length);
      for (const { 0: space, index } of this.text.matchAll(WHITE_SPACE_RE)) {
        const end = index + space.length;
        // The letter of an escape is no place where white space goes on.
        for (let k = index; k < end; k += this.text[k] === "\\" ? 2 : 1) this.spaceEnds[k] = end;
      }
    }
    // Zero stands for a place in none.
    return Math.max(at, this.spaceEnds[at] ?? 0);
  }

  /** How many marks of emphasis stand from `at` on, `most` at most. */
  private marks(at: number, most: number): number {
    let count = 0;
    while (count < most && at + count < this.text.length) {
      if (!EMPHASIS.includes(this.text[at + count]!)) break;
      count += 1;
    }
    return count;
  }

  /**
   * Where the next word begins behind a space of a pattern at `at`, or -1:
   * white space, one `-`, `_` or the `+` of a query, with marks of emphasis.
   */
  private overSpace(at: number): number {
    let end = -1;
    for (let lead = this.marks(at, EMPHASIS_REACH); lead >= 0 && end < 0; lead -= 1) {
      const place = at + lead;
      const space = this.spaceEnd(place);
      if (space > place) end = space;
      else if (place < this.text.length && "-_+".includes(this.text[place]!)) end = place + 1;
    }
    return end < 0 ? -1 : end + this.marks(end, EMPHASIS_REACH);
  }

  /** Whether the letter at `at` belongs to an escape: a second backslash ahead of the first ends one. */
  private escaped(at: number): boolean {
    if (this.text[at - 1] !== "\\" || !ESCAPE_LETTERS.includes(this.text[at]!)) return false;
    let from = at - 1;
    while (this.text[from - 1] === "\\") from -= 1;
    this.compared += at - from;
    return (at - from) % 2 === 1;
  }

  /**
   * The last place in `[from, to]` for which `ends` gives an end of the
   * match, and that end. `to` is the end of a run. What was learnt of a run is
   * kept, so that no place of it is asked twice for one part of a pattern.
   */
  private lastIn(
    kept: RunSearch[],
    from: number,
    to: number,
    ends: (at: number) => number,
  ): { readonly at: number; readonly end: number } | null {
    let search = kept.find((one) => one.to === to);
    if (search === undefined) {
      search = { to, low: to + 1, at: -1, end: -1 };
      if (kept.unshift(search) > RUNS_KEPT) kept.pop();
    }
    while (search.at < 0 && search.low > from) {
      search.low -= 1;
      this.compared += 1;
      const end = ends(search.low);
      if (end >= 0) Object.assign(search, { at: search.low, end });
    }
    return search.at >= from ? search : null;
  }

  /** Where the match goes on behind part `k`, which ends at `at`, and ends; -1 when it does not. */
  private behind(pattern: DeclaredPattern, k: number, at: number, known: Known): number {
    if (k === pattern.joints.length) return at;
    const joint = pattern.joints[k]!;
    if (joint !== " ") {
      return this.text[at] === joint ? this.endOf(pattern, k + 1, at + 1, known) : -1;
    }
    const next = this.overSpace(at);
    if (next < 0) return -1;
    // Where the white space ends is known, so a space costs one look.
    this.compared += 1;
    return this.endOf(pattern, k + 1, next, known);
  }

  /**
   * Where a match of the parts from `k` on that begins at `at` ends, or -1. A
   * `*` takes as much of its run as the rest of the pattern leaves it: a space
   * of a pattern is also a `-` or `_`, so the next word may stand in the run.
   */
  private endOf(pattern: DeclaredPattern, k: number, at: number, known: Known): number {
    const { lead, head, tail, trail } = pattern.parts[k]!;
    if (!lead && !trail && tail === null) {
      const end = at + head.length;
      return this.stands(head, at) && this.border(end) ? this.behind(pattern, k, end, known) : -1;
    }
    const to = this.runEnd(at);
    const { ends, pieces } = known[k]!;
    if (!lead && !this.stands(head, at)) return -1;
    const from = lead ? at : at + head.length;
    const piece = lead ? head : (tail ?? "");
    const open = trail || piece === "";
    if (!open) {
      return (
        this.lastIn(ends, from, to, (place) => {
          const end = place + piece.length;
          return end <= to && this.stands(piece, place) && this.border(end)
            ? this.behind(pattern, k, end, known)
            : -1;
        })?.end ?? -1
      );
    }
    // Ahead of a space the run may end the part anywhere, else where it ends itself.
    const lowest = pattern.joints[k] === " " ? from : to;
    const last = this.lastIn(ends, lowest, to, (place) => this.behind(pattern, k, place, known));
    if (last === null) return -1;
    if (piece === "") return last.end;
    // `*piece*` holds its piece somewhere before the place it ends at.
    const held = this.lastIn(pieces, from, to, (place) =>
      place + piece.length <= last.at && this.stands(piece, place) ? place : -1,
    );
    return held === null ? -1 : last.end;
  }

  /** Every match of `pattern`, in order. */
  matches(pattern: DeclaredPattern): Array<{ from: number; to: number }> {
    const found: Array<{ from: number; to: number }> = [];
    const { text, classes } = this;
    if (!text.includes(pattern.anchor)) return found;
    const known = pattern.parts.map(() => ({ ends: [], pieces: [] }));
    const first = pattern.parts[0]!;
    const wide = first.lead || first.trail || first.tail !== null;
    let at = 0;
    while (at < text.length) {
      const starts = (classes[at]! & (RUN_CLASS | IDEOGRAPH_CLASS)) !== 0;
      if (!starts || !this.border(at)) {
        at += 1;
        continue;
      }
      // The letter of an escape of JSON begins no word. Elsewhere it may, as
      // in a path of Windows, and only a `*` at the beginning leaves it.
      if (text[at - 1] === "\\" && ESCAPE_LETTERS.includes(text[at]!) && this.endsEscape(at)) {
        at += 1;
        continue;
      }
      const escaped = first.lead && this.escaped(at);
      let from = escaped ? at + 1 : at;
      let to = this.endOf(pattern, 0, from, known);
      if (escaped && to <= from) {
        from = at;
        to = this.endOf(pattern, 0, from, known);
      }
      if (to > from) {
        found.push({ from, to });
        at = to;
        continue;
      }
      // A part with `*` reaches the same end from every place of its run, so
      // the first place where its fixed piece stands answers for the run.
      // An ideograph stands in no run: there the next place is asked, and the
      // piece is not compared a second time.
      const run = wide && (classes[at]! & RUN_CLASS) !== 0;
      const next = run && (first.lead || this.stands(first.head, at)) ? this.runEnd(at) : 0;
      at = Math.max(at + 1, next);
    }
    return found;
  }
}

/** Whether `text` is an object or an array of JSON. A path in quotes alone reads as a string of it, and is none. */
function isJson(text: string): boolean {
  if (!/^\s*[[{]/.test(text)) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Tells of a letter in `text` whether it ends an escape of JSON: a backslash
 * that is written as one stands before it and none ahead of that takes it, and
 * the text is JSON or its line is. Each line is read once for all patterns.
 */
function escapesIn(text: string): (at: number) => boolean {
  let whole: boolean | null = null;
  let line = { from: 0, to: -1 };
  const known = new Map<number, boolean>();
  return (at) => {
    let first = at;
    while (text[first - 1] === "\\") first -= 1;
    if ((at - first) % 2 === 0) return false;
    whole ??= isJson(text);
    if (whole) return true;
    if (at < line.from || at > line.to) {
      const next = text.indexOf("\n", at);
      line = { from: text.lastIndexOf("\n", at - 1) + 1, to: next < 0 ? text.length : next };
    }
    let json = known.get(line.from);
    if (json === undefined) {
      json = isJson(text.slice(line.from, line.to));
      known.set(line.from, json);
    }
    return json;
  };
}

/** The places in `text` the rules of `list` hide, and what it cost to find them. */
export function declaredSpans(
  text: string,
  list: DeclaredList,
): { readonly spans: ReadonlyArray<DeclaredSpan>; readonly compared: number } {
  if (list.rules.length === 0 || text === "") return { spans: [], compared: 0 };
  // Read as a link reads it, so that a link to a page is met where the page is.
  const places = text.search(WRITTEN_CHAR_RE) < 0 ? null : charactersWithPlaces(text);
  const folded = foldText(places?.read ?? text);
  const start = (at: number): number => places?.from[folded.start(at)] ?? folded.start(at);
  const end = (at: number): number => places?.to[folded.end(at) - 1] ?? folded.end(at);
  const endsEscape = escapesIn(text);
  const scan = new DeclaredScan(folded, (at) => endsEscape(start(at)));
  const spans: DeclaredSpan[] = [];
  for (const rule of list.rules) {
    const found = scan.matches(rule.pattern);
    if (found.length === 0) continue;
    const freed = rule.except.map((pattern) => scan.matches(pattern));
    const next = freed.map(() => 0);
    for (const match of found) {
      const free = freed.some((spansOf, k) => {
        while (next[k]! < spansOf.length && spansOf[next[k]!]!.to < match.to) next[k]! += 1;
        const around = spansOf[next[k]!];
        return around !== undefined && around.from <= match.from;
      });
      if (free) continue;
      spans.push({
        from: start(match.from),
        to: end(match.to),
        entry: rule.entry,
      });
    }
  }
  spans.sort((a, b) => a.from - b.from || b.to - a.to);
  return { spans, compared: scan.compared };
}

/** A bare number or word of JSON around a place, and what may stand beside it there. */
const JSON_LITERAL_RE = /^(?:-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null)$/i;
const LITERAL_REACH = 40;
const LITERAL_CHAR_RE = /[\w.+-]/;

/** The first place from `at` on, in steps of `step`, whose character `passes` does not take. */
function skip(text: string, at: number, step: 1 | -1, passes: RegExp, most = text.length): number {
  let place = at;
  for (let k = 0; k < most && place >= 0 && place < text.length; k += 1) {
    if (!passes.test(text[place]!)) break;
    place += step;
  }
  return place;
}

/**
 * `span` widened to the bare JSON value it lies in, or null when it lies in
 * none. A word in brackets is no JSON value, so there it needs quotes.
 */
function bareJsonValue(
  text: string,
  span: { from: number; to: number },
): { from: number; to: number } | null {
  const from = skip(text, span.from - 1, -1, LITERAL_CHAR_RE, LITERAL_REACH) + 1;
  const to = skip(text, span.to, 1, LITERAL_CHAR_RE, LITERAL_REACH);
  if (!JSON_LITERAL_RE.test(text.slice(from, to))) return null;
  const before = skip(text, from - 1, -1, /\s/);
  const isValue =
    text[before] === "," ||
    text[before] === "[" ||
    (text[before] === ":" && text[skip(text, before - 1, -1, /\s/)] === '"');
  const after = text[skip(text, to, 1, /\s/)];
  return isValue && (after === "," || after === "}" || after === "]") ? { from, to } : null;
}

/** `text` with the words of `list` replaced by what `placeholderFor` gives for each spelling. */
function hideDeclaredWords(
  text: string,
  list: DeclaredList,
  placeholderFor: (spelling: string) => string,
  spans: ReadonlyArray<DeclaredSpan> = declaredSpans(text, list).spans,
): string {
  if (spans.length === 0) return text;
  let out = "";
  let done = 0;
  for (let k = 0; k < spans.length; k += 1) {
    let { from, to } = spans[k]!;
    while (k + 1 < spans.length && spans[k + 1]!.from < to) {
      k += 1;
      to = Math.max(to, spans[k]!.to);
    }
    if (from < done) continue;
    const bare = bareJsonValue(text, { from, to });
    if (bare !== null && bare.from >= done) ({ from, to } = bare);
    const placeholder = placeholderFor(text.slice(from, to));
    out += text.slice(done, from) + (bare === null ? placeholder : `"${placeholder}"`);
    done = to;
  }
  return out + text.slice(done);
}

/** What stands for a declared word in a stored text. */
export const DECLARED_PLACEHOLDER = "(redacted)";

/** The name of a field: a single plain word, which the program may have defined. */
const FIELD_NAME_RE = /^[\p{L}\p{M}\p{N}_-]+$/u;

/** A value as it may leave, and what became of the declared words in it. */
export interface DeclaredExport<T> {
  readonly value: T;
  readonly hidden: boolean;
  /** The names of fields seen so far that hold a declared word and were left as they are. */
  readonly fieldNames: number;
}

/** Hides the declared words of everything one command sends out. */
export type DeclaredExporter = <T>(value: T) => DeclaredExport<T>;

const NUMBERED_RE = /\(redacted-(\d+)(?:\)|%29|\\u0029)/g;

/** Add the numbers of the placeholders that stand in `node` already to `found`. */
function placeholderNumbers(node: unknown, found: Set<string>): void {
  if (typeof node === "string") {
    for (const [, number] of node.matchAll(NUMBERED_RE)) found.add(number!);
  } else if (Array.isArray(node)) {
    for (const item of node) placeholderNumbers(item, found);
  } else if (typeof node === "object" && node !== null && isPlainContainer(node)) {
    for (const [key, child] of Object.entries(node)) {
      placeholderNumbers(key, found);
      placeholderNumbers(child, found);
    }
  }
}

/**
 * An exporter for one command. Each spelling gets one number for as long as
 * the exporter lives, so two pages keep two names and a link still meets its
 * page. A spelling with written characters, as in an encoded link, gets the
 * number of what it reads as and a placeholder that is written so too: it
 * leads to the same page and is no second page of that name. A number that
 * stands in `value` already, as in a page that came from an earlier export,
 * is given to no word.
 */
export function declaredExporter(list: DeclaredList): DeclaredExporter {
  const numbers = new Map<string, number>();
  const present = new Set<string>();
  let last = 0;
  const written = new Map<string, string>();
  const fieldNames = new Set<string>();
  const numberOf = (name: string): number => {
    const known = numbers.get(name);
    if (known !== undefined) return known;
    do last += 1;
    while (present.has(String(last)));
    numbers.set(name, last);
    return last;
  };
  const placeholderFor = (spelling: string): string => {
    const read = readCharacters(spelling);
    if (read === spelling) return `(redacted-${numberOf(spelling)})`;
    const shown = `(redacted-${numberOf(read)}${spelling.includes("%") ? "%29" : "\\u0029"}`;
    if (!written.has(shown)) written.set(shown, spelling);
    // A second way to write the same name is a name of its own.
    return written.get(shown) === spelling ? shown : `(redacted-${numberOf(`\0${spelling}`)})`;
  };
  return <T>(value: T): DeclaredExport<T> => {
    if (list.rules.length === 0) return { value, hidden: false, fieldNames: 0 };
    placeholderNumbers(value, present);
    let hidden = false;
    const hide = (text: string): string => {
      const out = hideDeclaredWords(text, list, placeholderFor);
      if (out !== text) hidden = true;
      return out;
    };
    const walk = (node: unknown): unknown => {
      if (typeof node === "string") return hide(node);
      if (typeof node === "number") {
        const text = String(Math.abs(node));
        const { spans } = declaredSpans(text, list);
        const whole = spans.some((span) => span.from === 0 && span.to === text.length);
        if (!whole) return node;
        hidden = true;
        return placeholderFor(text);
      }
      if (Array.isArray(node)) return node.map(walk);
      if (typeof node !== "object" || node === null || !isPlainContainer(node)) return node;
      const taken = new Set<string>();
      return Object.fromEntries(
        Object.entries(node).map(([key, child]) => {
          let name = key;
          if (!FIELD_NAME_RE.test(key)) name = hide(key);
          else if (declaredSpans(key, list).spans.length > 0) fieldNames.add(key);
          while (taken.has(name)) name += "'";
          taken.add(name);
          return [name, walk(child)];
        }),
      );
    };
    return { value: walk(value) as T, hidden, fieldNames: fieldNames.size };
  };
}

/** How far from a word the name of a page around it is looked for. */
const PAGE_NAME_REACH = 300;
const LINK_BEFORE_RE = /\[\[[^[\]\n|]*$/;
const LINK_AFTER_RE = /^[^[\]\n]*\]\]/;
const PATH_AFTER_RE = /^[^\s"'`()<>[\]|]*\.md(?![\p{L}\p{N}_])/iu;

/** Whether `span` lies in what names a page: the target of a link, or a path to a note. */
function namesPage(text: string, span: { readonly from: number; readonly to: number }): boolean {
  const before = text.slice(Math.max(0, span.from - PAGE_NAME_REACH), span.from);
  const after = text.slice(span.to, span.to + PAGE_NAME_REACH);
  return (
    (LINK_BEFORE_RE.test(before) && LINK_AFTER_RE.test(after)) ||
    PATH_AFTER_RE.test(after) ||
    /\.md$/i.test(text.slice(span.from, span.to))
  );
}

/** A piece of a text, from its first place to the one behind its last. */
interface TextArea {
  readonly from: number;
  readonly to: number;
}

/** The declared words of a text that is to be stored; the names of pages in it are none. */
const storedSpans = (text: string, list: DeclaredList): ReadonlyArray<DeclaredSpan> =>
  declaredSpans(text, list).spans.filter((span) => !namesPage(text, span));

/**
 * `text` as it may be stored. The names of pages in it stay, for the page a
 * text names decides who may read it. A stored text is scanned without the rules for
 * bare tokens and addresses, which an export has: a declared word in the
 * middle of a token would cut it into pieces no later scan finds. So what
 * stands around a declared word, up to the next white space, is first given
 * the scan of an export; an id elsewhere in the text stays. Only there a word
 * is hidden: that scan moves what stands around a name further from it, and a
 * name that no longer reads as one has a token around it that was not scanned.
 */
export function hideDeclaredInText(text: string, list: DeclaredList): string {
  const spans = storedSpans(text, list);
  if (spans.length === 0) return text;
  let scanned = "";
  let done = 0;
  const areas: TextArea[] = [];
  for (const span of spans) {
    if (span.to <= done) continue;
    let { from, to } = span;
    while (from > done && !/\s/.test(text[from - 1]!)) from -= 1;
    while (to < text.length && !/\s/.test(text[to]!)) to += 1;
    from = Math.max(from, done);
    const around = redactRawOutput(text.slice(from, to), {
      maxInput: Number.POSITIVE_INFINITY,
      redactTokens: true,
      redactUrlCredentials: true,
    });
    scanned += text.slice(done, from) + around;
    areas.push({ from: scanned.length - around.length, to: scanned.length });
    done = to;
  }
  scanned += text.slice(done);
  let area = 0;
  const inAreas = storedSpans(scanned, list).filter((span) => {
    while (area < areas.length && areas[area]!.to <= span.from) area += 1;
    return area < areas.length && areas[area]!.from < span.to;
  });
  return hideDeclaredWords(scanned, list, () => DECLARED_PLACEHOLDER, inAreas);
}

/**
 * Fields of a stored row that name something, by the last word of their name.
 * They stay as they are, so that a row points at what it pointed at and is
 * recognised when it comes again.
 */
const ROW_NAME_RE =
  /(?:^|[_-])(?:key|keys|hash|hashes|digest|sha256|ref|refs|agent|agents|skill|skills|tool|tools|project|page|pages|file|files|target|targets|source|sources|link|links|at|date|cursor)$/i;
/** Fields that hold one of a few words a reader compares. With white space in it the text is prose. */
const ROW_WORD_RE =
  /(?:^|[_-])(?:schema|kind|type|status|state|event|action|scope|role|channel|model)$/i;

/** A text that is one path: without white space, or with an ending of a file. */
const isOnePath = (text: string): boolean =>
  isPathLikeValue(text) && (!/\s/.test(text) || /\.[A-Za-z0-9]{1,8}$/.test(text));

/** The id of a record with its digest, by which a later read compares it. */
const RECORD_DIGEST_RE = /^[^\s:]+:[0-9a-f]{64}$/;

const isReference = (text: string): boolean => isOnePath(text) || RECORD_DIGEST_RE.test(text);

/** Fields that hold what somebody wrote, where a line that begins with a command reads like a path. */
const ROW_PROSE_RE =
  /(?:^|[_-])(?:(?:text|content|note|message|prompt|signal|title|description|reason|principle)s?|body|summar(?:y|ies)|quer(?:y|ies))$/i;

/** Which texts under `key` stay: every one, one without white space, or a path or digest alone. */
function keptUnder(key: string): (text: string) => boolean {
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1_$2");
  if (ROW_NAME_RE.test(words) || isIdentifierKeyName(key)) return () => true;
  if (ROW_WORD_RE.test(words)) return (text) => !/\s/.test(text) || isOnePath(text);
  if (ROW_PROSE_RE.test(words)) return (text) => !/\s/.test(text) && isReference(text);
  return isReference;
}

/** Whether `node` is a pair whose name declares a credential, in a list or outside one, and `hidden` is not. */
function namesSecretNoMore(node: object, hidden: object): boolean {
  const byLastWords = (name: unknown): boolean => typeof name === "string" && keyHidesValue(name);
  return [undefined, byLastWords].some(
    (declares) =>
      siblingPairDeclaresSecret(node, declares) && !siblingPairDeclaresSecret(hidden, declares),
  );
}

/**
 * `value` as it may be stored in a row: the declared words are hidden in its
 * texts, while its keys, numbers, paths and the fields that name something
 * stay, and so does a text of which `kept` says that hiding takes away what
 * the row needs. The value itself is returned when nothing was hidden.
 */
export function hideDeclaredInRow<T>(
  value: T,
  list: DeclaredList,
  kept: (text: string, hidden: string) => boolean = () => false,
): T {
  if (list.rules.length === 0) return value;
  const walk = (node: unknown, stays: (text: string) => boolean): unknown => {
    if (typeof node === "string") {
      if (stays(node)) return node;
      const hidden = hideDeclaredInText(node, list);
      return hidden !== node && kept(node, hidden) ? node : hidden;
    }
    if (Array.isArray(node)) {
      const items = node.map((item) => walk(item, stays));
      return items.some((item, k) => item !== node[k]) ? Object.freeze(items) : node;
    }
    if (typeof node !== "object" || node === null || !isPlainContainer(node)) return node;
    let changed = false;
    const entries = Object.entries(node).map(([key, child]): [string, unknown] => {
      const shown = walk(child, keptUnder(key));
      if (shown !== child) changed = true;
      return [key, shown];
    });
    if (!changed) return node;
    // An export reads such a name to know that the value is a credential, and
    // finds it no more where a word in the name is hidden.
    const hidden = Object.fromEntries(entries);
    if (hidden["value"] !== null && namesSecretNoMore(node, hidden)) {
      hidden["value"] = REDACTION_PLACEHOLDER;
    }
    return Object.freeze(hidden);
  };
  return walk(value, isOnePath) as T;
}

// ----- Text-field normaliser ------------------------------------------------

/**
 * C0 control characters (U+0000…U+001F) are illegal in YAML scalars
 * except for `\t` (`	`) and `\n` (`
`). U+007F (DEL) is
 * similarly hazardous. Strip everything in that range outside the
 * two allowed control bytes — those are what we encounter in normal
 * text and want to preserve verbatim.
 */
const FORBIDDEN_C0_RE = /[\x00-\x08\x0B-\x0C\x0E-\x1F\x7F]/g;

/**
 * The Unicode line separator (U+2028) and paragraph separator
 * (U+2029) are technically legal but render as line breaks in most
 * editors and confuse one-line YAML scalars. Fold both to `\n` so
 * a downstream Markdown reader sees normal line breaks.
 */
const UNICODE_LINE_SEP_RE = /[\u2028\u2029]/g;

export interface NormaliseTextFieldOptions {
  /** Hard upper bound on output length in UTF-16 code units. */
  readonly maxLen: number;
  /**
   * When `true`, also strip newlines and tabs — appropriate for
   * single-line fields like `principle` or `scope` where a stray
   * newline would corrupt the YAML scalar.
   */
  readonly singleLine?: boolean;
}

/**
 * Normalise a free-form text field for safe persistence in Brain
 * frontmatter or apply-evidence log payloads. Never throws — invalid
 * input is coerced to a safe shape (empty string for non-strings,
 * truncation for over-length input).
 *
 * Pipeline:
 *   1. Coerce non-string to empty.
 *   2. Strip forbidden C0 controls (everything except `\t`/`\n`).
 *   3. Fold U+2028 / U+2029 to `\n`.
 *   4. If `singleLine`, collapse `\n`/`\r`/`\t` runs to a single space.
 *   5. NFC-normalise so combining characters don't trip the length cap.
 *   6. Truncate to `maxLen`.
 *
 * Trim is left to the caller — the writer for a given field decides
 * whether leading / trailing whitespace is significant.
 */
export function normaliseTextField(value: unknown, opts: NormaliseTextFieldOptions): string {
  if (typeof value !== "string") return "";
  let s = value.replace(FORBIDDEN_C0_RE, "");
  s = s.replace(UNICODE_LINE_SEP_RE, "\n");
  if (opts.singleLine) {
    s = s.replace(/[\r\n\t]+/g, " ");
  } else {
    // Normalise CRLF to LF so multi-line fields don't carry Windows
    // line endings into YAML or Markdown.
    s = s.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  }
  s = s.normalize("NFC");
  if (s.length > opts.maxLen) {
    s = s.slice(0, opts.maxLen);
  }
  return s;
}

/**
 * Convenience: redact + normalise in one call. Used by the Brain
 * writers (`writeSignal`, `appendApplyEvidence`) to keep field
 * sanitisation consistent across surfaces.
 */
export function sanitiseTextField(value: unknown, opts: NormaliseTextFieldOptions): string {
  if (typeof value !== "string") return "";
  return normaliseTextField(redactRawOutput(value), opts);
}
