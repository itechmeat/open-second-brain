/**
 * Informal privacy markers (write-honesty, F1).
 *
 * `paths/visibility.ts` reserves ONE token - `private` - and reads it from
 * the `visibility:` key only. Vaults written before that convention say
 * `access: private`, `confidentiality: secret` or
 * `sensitivity: confidential` instead, and those pages resolve to default
 * visibility: the reserved-token rule never sees the claim the author
 * wrote. This module is that missing reading, and nothing else.
 *
 * What it answers:
 *
 *   - {@link hasPrivacyDenyMarker} - does the frontmatter carry a value
 *     under one of the three marker keys that says "not for everyone";
 *   - {@link markerDenyTokens} - the reserved token to UNION into the
 *     page's declared visibility, or an empty list when no marker denies;
 *   - {@link remoteDenyVisibilityTokens} - the declaration and that union
 *     folded into one token list, for the read roots and the indexed
 *     column;
 *   - {@link declaresVisibilityUnclearly} - does the head of a page declare a
 *     visibility the parser cannot read. The parser keeps the answer with the
 *     fields ({@link judgedFrontmatter}), and the token list folds it in, so a
 *     page whose claim is not understood is closed to a remote reader;
 *   - {@link misspelledVisibilityKey} - does the frontmatter carry a key that
 *     nearly names one of these keys, so that a write can refuse it by name.
 *
 * ## Scope of the rule, stated rather than implied
 *
 * A marker reserves a page against REMOTE reads only. It is not a
 * caller-scope token: it never enters {@link pageVisibility} and no scope
 * request can name it, so it can neither widen nor narrow what a caller
 * reaches at local reach. Folding it into `pageVisibility` would have made
 * `visibility:` and an informal key one vocabulary with two spellings;
 * keeping it here leaves each statement saying exactly one thing.
 *
 * The values are token-matched through {@link normToken} - the same NFC +
 * trim + lower-case normalisation the visibility layer uses - rather than
 * through a second normaliser, and the KEYS are matched through it too: a
 * vault that spells the key `Access` or `CONFIDENTIALITY` makes the same
 * claim as the lower-case spelling. A value that spells something else (a
 * phrase, a negation, a Markdown sentence) is not a deny marker: this
 * module recognises the three token spellings the design pins and does not
 * guess at prose.
 */

import type { FrontmatterMap } from "../text/index.ts";
import { editDistance } from "../text/index.ts";
import { matchFrontmatterBlock } from "./frontmatter-block.ts";
import { REMOTE_DENY_VISIBILITY_TOKEN, normToken, pageVisibility } from "./visibility.ts";

/**
 * The informal frontmatter keys a pre-`visibility:` vault used to state a
 * privacy claim under. Closed: a key outside this list is not a marker,
 * whatever value it carries.
 */
export const PRIVACY_MARKER_KEYS: ReadonlyArray<string> = Object.freeze([
  "access",
  "confidentiality",
  "sensitivity",
]);

/**
 * The marker VALUES that deny a remote read, already in the normal form
 * {@link normToken} produces. Compared by exact normalised equality: a
 * value that merely contains one of these words is a different claim.
 */
export const PRIVACY_DENY_MARKER_VALUES: ReadonlyArray<string> = Object.freeze([
  "private",
  "secret",
  "confidential",
]);

/** Marker values declared as a string or an array of strings. */
function declaredValues(raw: unknown): string[] {
  if (typeof raw === "string") return [raw];
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === "string");
}

/**
 * The marker keys in the normal form {@link normToken} produces. The values
 * are matched after normalisation, so the KEYS are too: a vault that spells
 * the key `Access`, `ACCESS` or with stray surrounding whitespace makes the
 * same claim as the lower-case spelling, and a reader that matched keys by
 * exact case would hand that claim to a remote reader.
 */
const PRIVACY_MARKER_KEY_TOKENS: ReadonlySet<string> = Object.freeze(
  new Set(PRIVACY_MARKER_KEYS.map((key) => normToken(key))),
);

/**
 * Does this frontmatter carry ANY key under a marker key spelling, whatever
 * the value? The migration re-stamping the indexed visibility column gates
 * on this, because a row whose frontmatter carries a marker key at all is a
 * row the column's pre-marker stamp may understate.
 */
export function hasPrivacyMarkerKey(meta: FrontmatterMap): boolean {
  for (const key of Object.keys(meta)) {
    if (PRIVACY_MARKER_KEY_TOKENS.has(normToken(key))) return true;
  }
  return false;
}

/**
 * Does this frontmatter carry a privacy-denying informal marker value?
 *
 * True when any key whose normalised spelling is one of
 * {@link PRIVACY_MARKER_KEYS} declares a string (or an array holding a
 * string) whose {@link normToken} form is one of
 * {@link PRIVACY_DENY_MARKER_VALUES}. Absent keys, non-string scalars,
 * empty values and every other token answer false.
 */
export function hasPrivacyDenyMarker(meta: FrontmatterMap): boolean {
  for (const key of Object.keys(meta)) {
    if (PRIVACY_MARKER_KEY_TOKENS.has(normToken(key)) && deniesByValue(meta[key])) return true;
  }
  return false;
}

/** Whether a declared value, or one of a list, is one of {@link PRIVACY_DENY_MARKER_VALUES}. */
function deniesByValue(raw: unknown): boolean {
  return declaredValues(raw).some((value) => PRIVACY_DENY_MARKER_VALUES.includes(normToken(value)));
}

/** The formal key, which {@link pageVisibility} reads. */
const VISIBILITY_KEY = "visibility";
/** A key two edits away is a word of its own unless it begins like this. */
const VISIBILITY_SLIP_RE = /^(?:vis|viz|vsi)/;
/** The most edits a misspelled key is away; more are not measured. */
const MISSPELLED_KEY_MAX_EDITS = 2;
/** A letter with the marks that belong to it. */
const LETTER_RE = /\P{M}\p{M}*/gu;
/** Stands for a letter of several UTF-16 units, so that it counts as one; no known key holds such a letter. */
const ONE_UNIT_LETTER = "\uFFFD";

/** What a validator and the page lint call a {@link misspelledVisibilityKey}. */
export const MISSPELLED_VISIBILITY_KEY_CODE = "misspelled-visibility-key";

/** A frontmatter key that nearly names a key by which a page is closed. */
export interface MisspelledVisibilityKey {
  /** The key as it is written. */
  readonly key: string;
  /** The key it misses. */
  readonly meant: string;
  /** Both in one sentence, for a refusal or a finding. */
  readonly message: string;
}

/**
 * The first key of `meta` that misses `visibility` or, with a value that
 * denies, one of {@link PRIVACY_MARKER_KEYS}; `null` when none does. Such a
 * page is open to every reader while its author believes it closed. With
 * `body`, the text `meta` was read from, the fields of its head that the reader
 * drops are asked as well ({@link fieldsOfBodyHead}).
 */
export function misspelledVisibilityKey(
  meta: FrontmatterMap,
  body?: string,
): MisspelledVisibilityKey | null {
  for (const key of Object.keys(meta)) {
    const meant = missedKey(normToken(key), meta[key]);
    if (meant === null) continue;
    return Object.freeze({
      key,
      meant,
      message:
        `frontmatter key ${JSON.stringify(key)} restricts no reader: ` +
        `did you mean ${JSON.stringify(meant)}?`,
    });
  }
  return body === undefined ? null : misspelledVisibilityKey(fieldsOfBodyHead(body));
}

/** The known key that `key`, in its normal form, misses. */
function missedKey(key: string, value: unknown): string | null {
  const word = key.replace(LETTER_RE, (letter) => (letter.length > 1 ? ONE_UNIT_LETTER : letter));
  const away = keyDistance(word, VISIBILITY_KEY);
  if (away === 1) return VISIBILITY_KEY;
  if (away === MISSPELLED_KEY_MAX_EDITS && VISIBILITY_SLIP_RE.test(word)) return VISIBILITY_KEY;
  if (!deniesByValue(value)) return null;
  return PRIVACY_MARKER_KEYS.find((known) => keyDistance(word, known) === 1) ?? null;
}

/** The edits between two keys; a difference in length is a bound no measure is needed for. */
function keyDistance(word: string, known: string): number {
  const longer = Math.abs(word.length - known.length);
  return longer > MISSPELLED_KEY_MAX_EDITS ? longer : editDistance(word, known);
}

/**
 * The token to union into the page's declared visibility when an informal
 * marker denies a remote read, or when the page declares its visibility in a
 * form that cannot be read ({@link visibilityIsUnclear}), else an empty list.
 *
 * Exactly the reserved token: the marker says the same thing the formal
 * reservation says, so it resolves to the same identifier rather than
 * minting a second one.
 */
export function markerDenyTokens(meta: FrontmatterMap): ReadonlyArray<string> {
  return hasPrivacyDenyMarker(meta) || visibilityIsUnclear(meta)
    ? Object.freeze([REMOTE_DENY_VISIBILITY_TOKEN])
    : Object.freeze([]);
}

/**
 * The page's declared visibility tokens plus any informal marker's
 * reservation, deduplicated in declaration order.
 *
 * This is what a read root hands to {@link isRemotelyReadable} and what
 * the indexer stamps into the measured column. The declared tokens are
 * kept verbatim (already normalised by {@link pageVisibility}); the
 * reserved token is appended only when a marker denies and it is not
 * already declared.
 */
export function remoteDenyVisibilityTokens(meta: FrontmatterMap): ReadonlyArray<string> {
  const declared = pageVisibility(meta);
  const out = [...declared];
  for (const token of markerDenyTokens(meta)) {
    if (!out.includes(token)) out.push(token);
  }
  return Object.freeze(out);
}

/**
 * The tokens the page says plainly: {@link remoteDenyVisibilityTokens} without
 * the verdict on a form that cannot be read. For a model on this machine, which
 * gets what the owner sees; never for a reader or a service elsewhere.
 */
export function plainVisibilityTokens(meta: FrontmatterMap): ReadonlyArray<string> {
  return visibilityIsUnclear(meta) ? pageVisibility(meta) : remoteDenyVisibilityTokens(meta);
}

/**
 * Where a parsed frontmatter keeps the verdict of
 * {@link declaresVisibilityUnclearly}. A symbol is no field: it is not listed,
 * written or stored, and a copy made by a spread carries it.
 */
const UNCLEAR_VISIBILITY = Symbol("unclear visibility");
type Judged = { [UNCLEAR_VISIBILITY]?: true };

/**
 * `meta`, the fields the parser read out of `raw`, with the verdict on what it
 * could not read, when they do not reserve the page themselves. The parser asks
 * this of every page, so whoever judges parsed fields judges the page and needs
 * no second look at its text.
 */
export function judgedFrontmatter(
  meta: FrontmatterMap,
  raw: string,
  block: ReturnType<typeof matchFrontmatterBlock>,
): FrontmatterMap {
  if (
    declaresVisibilityUnclearly(raw, block) &&
    !remoteDenyVisibilityTokens(meta).includes(REMOTE_DENY_VISIBILITY_TOKEN)
  ) {
    (meta as Judged)[UNCLEAR_VISIBILITY] = true;
  }
  return meta;
}

/** Whether the page these fields were parsed from declares its visibility in a form that cannot be read. */
export function visibilityIsUnclear(meta: FrontmatterMap): boolean {
  return (meta as Judged)[UNCLEAR_VISIBILITY] === true;
}

/** The keys under which a page can reserve itself. */
const RESERVING_KEYS: ReadonlyArray<string> = Object.freeze([
  VISIBILITY_KEY,
  ...PRIVACY_MARKER_KEYS,
]);
const RESERVING_WORDS = RESERVING_KEYS.join("|");
/**
 * A line that declares one of {@link RESERVING_KEYS}, in the spellings a
 * writer may use and the frontmatter reader drops without a word: quoted, an
 * item of a list, an explicit key of YAML, a key with a tag or an anchor, an
 * assignment of TOML.
 */
const DECLARED_KEY_RE = new RegExp(
  `^([-?]\\s+)?((?:[!&]\\S*\\s+)*)(["']?)(${RESERVING_WORDS})\\3(?:\\s*([:=])\\s*([^]*))?$`,
  "i",
);
/** The same keys inside a map written on one line, `{visibility: private}`. */
const MAPPED_KEY_RE = new RegExp(`^\\{.*["']?\\b(?:${RESERVING_WORDS})\\b["']?\\s*:`, "i");
/**
 * A key whose words stand elsewhere in the head: an alias, a merge of another
 * map, or a quoted key that spells a letter as an escape.
 */
const INDIRECT_KEY_RE = /^(?:[-?]\s+)?(?:\*\S+\s*:|(["']?)<<\1\s*:|"(?=[^"]*\\[xuU])[^"]*"\s*:)/;
/** A head without one of these declares none of the keys, directly or not. */
const RESERVING_WORD_RE = new RegExp(`\\b(?:${RESERVING_WORDS})\\b|\\\\[xuU]`, "i");
/** Values of YAML the frontmatter reader takes for plain words: a map, a block, an alias, a tag, an escape. */
const STRUCTURED_VALUE_RE = /^[{|>&*!]|^\[[^\]]*$|\s#|\\/;
/** Everything between the words of a value. */
const BETWEEN_WORDS_RE = /[^\p{L}\p{N}]+/u;
/** The fence of a head, of YAML or of TOML. */
const HEAD_OPENS_RE = /^(?:---|\+\+\+)/;
const HEAD_ENDS_RE = /^(?:---|\+\+\+|\.\.\.)/;
/** The lines at the top that are a fence or empty. */
const OPENING_FENCES_RE = /^(?:(?:(?:---|\+\+\+)[^\r\n]*|[^\S\r\n]*)(?:\r\n?|\n|$))+/;
const HEAD_END_LINE_RE = /(?:^|[\r\n])(?:---|\+\+\+|\.\.\.)/;
/** What a file may hold ahead of its head: a directive, a comment, a comment of HTML. */
const PREAMBLE_RE = /^(?:\s+|[%#][^\r\n]*|<!--[^]*?-->)+/;
/** A line only a head has, once text stands ahead of the fence: a key, a list item, a deeper line, a comment. */
const HEAD_LINE_RE = /^(?:\s*$|\s|#|-\s|[^\s:=]+\s*[:=](?:\s|$))/;
const LINE_END_RE = /\r\n?|\n/;
/** A fence right after the head that was read, empty lines between them or not. */
const SECOND_HEAD_RE = /\s*(?:---|\+\+\+)/y;
const CONFLICT_OPENS_RE = /^<{7}(?:\s|$)/;
/** The line ahead of each side of a merge conflict. */
const CONFLICT_MARKER_RE = /^(?:<{7}|\|{7}|={7})(?:\s|$)/;
/** Characters that are not seen and split a word all the same, the marks of writing direction among them. */
const UNSEEN_RE = /\p{Default_Ignorable_Code_Point}/gu;
const LEADING_UNSEEN_RE = /^[\s\p{Default_Ignorable_Code_Point}]+/u;

/**
 * Whether the head of a page declares its visibility in a form this version
 * cannot read. Asked of a page the reader takes to be open: then its answer
 * "not reserved" proves nothing.
 */
export function declaresVisibilityUnclearly(
  raw: string,
  block: ReturnType<typeof matchFrontmatterBlock> = matchFrontmatterBlock(raw),
): boolean {
  if (block !== null && secondHead(raw, block.length).length > 0) return true;
  const head = block === null ? unreadHead(raw) : block.block;
  // Every page that is parsed is asked, and most name none of the keys.
  if (head === "" || !RESERVING_WORD_RE.test(head.replace(UNSEEN_RE, ""))) return false;
  const written = head.split(LINE_END_RE);
  const lines = written.map((line) => line.replace(UNSEEN_RE, ""));
  const listsPlainValues = plainListsOf(lines);
  for (const [at, line] of lines.entries()) {
    const text = line.trim();
    if (MAPPED_KEY_RE.test(text) || INDIRECT_KEY_RE.test(text)) return true;
    const declared = DECLARED_KEY_RE.exec(text);
    if (declared === null) continue;
    const [, item, properties, quote, spelled, sign, rest] = declared;
    // A bare word is a declaration only as an explicit key, `? visibility`:
    // in a list it is a tag or another name of the page.
    if (sign === undefined && !item?.startsWith("?")) continue;
    const key = spelled!.toLowerCase();
    const value = valueOf(key, rest);
    // `- Access: from 9` in a list of opening hours: a marker with a value that
    // is all there and plain, and that reserves nothing in any head.
    if (key !== "visibility" && value !== "" && !unclearValue(key, value)) continue;
    // A head that never closes is no frontmatter to the reader at all.
    if (block === null || item !== undefined || sign !== ":") return true;
    if (properties !== "" || quote !== "") return true;
    // The reader finds no key in a word that an unseen character splits.
    if (!DECLARED_KEY_RE.test(written[at]!.trim())) return true;
    if (unclearValue(key, value)) return true;
    if (value === "" && !listsPlainValues(key, at + 1)) return true;
  }
  return false;
}

/** The head the reader did not take for one, up to the fence that ends it if there is one. */
function unreadHead(raw: string): string {
  const text = raw.replace(LEADING_UNSEEN_RE, "");
  if (CONFLICT_OPENS_RE.test(text)) return conflictHeads(text).join("\n");
  if (!HEAD_OPENS_RE.test(text)) return headAfterPreamble(text).join("\n");
  // The fences at the top, more than one of them and empty lines between, are no part of it.
  const head = text.replace(OPENING_FENCES_RE, "");
  const end = HEAD_END_LINE_RE.exec(head);
  return end === null ? head : head.slice(0, end.index);
}

/**
 * The lines of a head that stands after a directive or a comment. A title and
 * a rule open many a page of plain text the same way, so it is a head only
 * when a fence ends it and every line between the two could stand in one, and
 * only the lines whose value reserves the page are asked about.
 */
function headAfterPreamble(text: string): string[] {
  const preamble = PREAMBLE_RE.exec(text);
  if (preamble === null || !HEAD_OPENS_RE.test(text.slice(preamble[0].length))) return [];
  return closedHead(text.slice(preamble[0].length).split(LINE_END_RE).slice(1));
}

/**
 * The reserving lines of a head that stands right after the one the reader
 * took: a template or an import put its own in front of it.
 */
function secondHead(raw: string, from: number): string[] {
  SECOND_HEAD_RE.lastIndex = from;
  if (!SECOND_HEAD_RE.test(raw)) return [];
  return closedHead(raw.slice(from).trimStart().split(LINE_END_RE).slice(1));
}

/** A line of a head that gives a key a value, in the spellings {@link DECLARED_KEY_RE} takes. */
const KEY_LINE_RE = /^(?:[-?]\s+)?(["']?)([^\s"':=]+)\1\s*[:=]\s*([^]*)$/;

/** An item of a list below its key. */
const LIST_ITEM_RE = /^\s*-\s+([^]*)$/;

/** An item that gives a key a value of its own: `- a: b`, and not `- a:b` or an address. */
const MAPPED_ITEM_RE = /^-\s+(?:"[^"]*"|'[^']*'|[^\s"':=]+)\s*[:=](?:\s|$)/;

/** A tag or an anchor ahead of a value. */
const NODE_PROPERTIES_RE = /^(?:[!&][^\s[\]{},]*(?:\s+|$))+/;
/** A quote opens a string only where a value or an item begins. */
const QUOTED_OR_COMMENT_RE = /(?<=^|[[,]|\s)("[^"]*"|'[^']*')|(?:^|\s)#.*$/g;
const LISTED_RE = /\s*("[^"]*"|'[^']*'|[^,]+)/g;

/** The words of a value as a head writes it: one or a list in brackets, without quotes and a comment behind it. */
function wordsOf(written: string): string[] {
  const value = written
    .replace(NODE_PROPERTIES_RE, "")
    .replace(QUOTED_OR_COMMENT_RE, (_all, quoted?: string) => quoted ?? "");
  const listed = /^\[(.*)\]$/.exec(value.trim());
  const words = listed === null ? [value] : (listed[1]!.match(LISTED_RE) ?? []);
  return words.map((word) => word.trim().replace(/^(["'])(.*)\1$/, "$2")).filter(Boolean);
}

/**
 * The keys and values of a head at the beginning of the body of a page, as
 * far as {@link secondHead} recognises one: of YAML or TOML, plain or quoted.
 */
function fieldsOfBodyHead(body: string): FrontmatterMap {
  const text = body.replace(LEADING_UNSEEN_RE, "");
  if (!HEAD_OPENS_RE.test(text)) return {};
  const fields = new Map<string, string[]>();
  // A key may stand in several items, and each of its values counts.
  const add = (key: string, words: string[]): string[] => {
    const held = fields.get(key);
    if (held === undefined) fields.set(key, words);
    else for (const word of words) held.push(word);
    return held ?? words;
  };
  // The lists that items below belong to: of the last key without a value of
  // its own, and of the last item that is such a key.
  let list: string[] | null = null;
  let inner: string[] | null = null;
  for (const written of linesOfHead(text.split(LINE_END_RE), 1)) {
    const line = written.replace(UNSEEN_RE, "").trim();
    if (line === "" || line.startsWith("#")) continue;
    const item = LIST_ITEM_RE.exec(line);
    if (item !== null && !MAPPED_ITEM_RE.test(line)) {
      const words = wordsOf(item[1]!);
      list?.push(...words);
      if (inner !== list) inner?.push(...words);
      // `- a:b` is a word of a list, and may be meant as a key all the same.
      const meant = KEY_LINE_RE.exec(line);
      if (meant !== null) add(meant[2]!, wordsOf(meant[3]!));
      continue;
    }
    const field = KEY_LINE_RE.exec(line);
    const words = wordsOf(field?.[3] ?? "");
    const empty = words.length === 0;
    const held = field === null ? null : add(field[2]!, words);
    const open = empty ? held : null;
    if (item === null) [list, inner] = [open, null];
    else inner = open;
  }
  return Object.fromEntries(fields);
}

/**
 * The reserving lines of the heads in a file whose markers of a merge conflict
 * stand around all of it: each side opens with a head of its own.
 */
function conflictHeads(text: string): string[] {
  const lines = text.split(LINE_END_RE);
  return lines.flatMap((line, at) => {
    if (!CONFLICT_MARKER_RE.test(line)) return [];
    const opens = lines[at + 1] ?? "";
    return HEAD_OPENS_RE.test(opens) ? closedHead(lines, at + 2) : [];
  });
}

/** The lines of the head whose first is at `from`, when a fence ends it and each could stand in one. */
function linesOfHead(lines: ReadonlyArray<string>, from: number): string[] {
  let end = from;
  while (end < lines.length && !HEAD_ENDS_RE.test(lines[end]!)) end++;
  const head = end < lines.length ? lines.slice(from, end) : [];
  return head.every((line) => HEAD_LINE_RE.test(line)) ? head : [];
}

/** The reserving lines of the head whose first line is at `from`. */
function closedHead(lines: ReadonlyArray<string>, from = 0): string[] {
  const head = linesOfHead(lines, from);
  const listsPlainValues = plainListsOf(head);
  return head.filter((line, at) => {
    const declared = DECLARED_KEY_RE.exec(line.replace(UNSEEN_RE, "").trim());
    if (declared === null || declared[5] === undefined) return false;
    const key = declared[4]!.toLowerCase();
    const value = valueOf(key, declared[6]);
    return value === "" ? !listsPlainValues(key, at + 1) : unclearValue(key, value);
  });
}

/**
 * What stands after a key on its line; nothing when a comment does: the value
 * is on the lines below. A comment that itself names a reserving word may be
 * meant as the mark, so it stays a value that is not clear.
 */
function valueOf(key: string, rest: string | undefined): string {
  const value = rest?.trim() ?? "";
  if (!value.startsWith("#")) return value;
  // Its words alone count: a `#` or a backslash in a comment is no structure.
  return unclearValue(key, value.replace(/[#\\]/g, " ")) ? value : "";
}

/**
 * A value the reader takes for plain words, and that may still reserve the
 * page: it is a structure of YAML, it is a visibility that names the reserved
 * token among other words, or it is a marker that denies: a list of which one
 * item does, or a value made of denying words alone. A marker that merely
 * contains such a word is a different claim, as it is for
 * {@link hasPrivacyDenyMarker}.
 */
function unclearValue(key: string, value: string): boolean {
  if (STRUCTURED_VALUE_RE.test(value)) return true;
  const words = value
    .split(BETWEEN_WORDS_RE)
    .filter((word) => word !== "")
    .map(normToken);
  if (key === "visibility") return words.includes(REMOTE_DENY_VISIBILITY_TOKEN);
  const denies = (word: string): boolean => PRIVACY_DENY_MARKER_VALUES.includes(word);
  return value.startsWith("[") ? words.some(denies) : words.length > 0 && words.every(denies);
}

/**
 * Whether what follows an empty value is a list of plain words, or nothing that
 * belongs to it. The line that settles it settles the same question for every
 * line before it, so a list whose items each hold an empty value is read once
 * for each key and not once for each item.
 */
function plainListsOf(lines: ReadonlyArray<string>): (key: string, from: number) => boolean {
  const settled = new Map<string, { readonly at: number; readonly plain: boolean }>();
  const settle = (key: string, from: number): { at: number; plain: boolean } => {
    for (let at = from; at < lines.length; at++) {
      const line = lines[at]!;
      const text = line.trim();
      if (text === "" || text.startsWith("#")) continue;
      if (!text.startsWith("-")) return { at, plain: !/^\s/.test(line) };
      const item = text.slice(1).trim();
      if (unclearValue(key, item) || /:\s/.test(item)) return { at, plain: false };
    }
    return { at: lines.length, plain: true };
  };
  return (key, from) => {
    let known = settled.get(key);
    if (known === undefined || known.at < from) {
      known = settle(key, from);
      settled.set(key, known);
    }
    return known.plain;
  };
}
