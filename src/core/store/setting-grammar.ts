/**
 * The grammar of the persisted setting keys and values the brain store's
 * settings fold enforces (`fold-settings.ts`, `fold-setting-lists.ts`):
 * one lower decoder, so the fold never imports a feature for it (design
 * Decision 2 of the change `decouple-storage-and-diagnostics`). The
 * schema features and the pulse board take the same rules from here:
 *
 *  - the scoped-rule key rule a project, harness or host value is keyed
 *    by (`../brain/scoped-rule-key.ts` takes it from here);
 *  - the token and compound-key grammar of the schema settings
 *    (`../brain/schema-vocab.ts` takes it from here);
 *  - the line breaks of the pulse board's one rule, and the grammar of
 *    an entry, a display name and a whole list of `pulse.project_names`
 *    (change pulse-project-names, design D1 and D3;
 *    `../pulse/name-rule.ts` takes it from here).
 *
 * A leaf: it imports nothing.
 */

// ----- The scoped-rule key rule ----------------------------------------------

export const SCOPED_RULE_KEY_MAX_CHARS = 64;

const NON_KEY_RUN = /[^\p{L}\p{M}\p{N}]+/gu;

/**
 * File key for one scope value: NFC, lowercase, NFC again (lowercasing
 * can decompose), every run of characters that are not a Unicode letter,
 * combining mark or digit becomes one `-`, leading and trailing dashes
 * removed, capped at {@link SCOPED_RULE_KEY_MAX_CHARS} code units (never
 * half of a surrogate pair), `null` when nothing is left. No language is
 * enumerated, so a name with no Latin character still keys, and a word
 * written with vowel signs or diacritic marks keys whole.
 */
export function scopedRuleKey(value: string): string | null {
  const folded = value.normalize("NFC").toLowerCase().normalize("NFC").replace(NON_KEY_RUN, "-");
  const trimmed = stripDashes(capCodeUnits(stripDashes(folded), SCOPED_RULE_KEY_MAX_CHARS));
  return trimmed === "" ? null : trimmed;
}

/** Slice to `max` code units without leaving half of a surrogate pair. */
function capCodeUnits(value: string, max: number): string {
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

function stripDashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === "-") start += 1;
  while (end > start && value[end - 1] === "-") end -= 1;
  return value.slice(start, end);
}

// ----- Schema tokens -----------------------------------------------------------

export function normalizeSchemaToken(raw: string): string {
  return raw.normalize("NFC").trim().toLowerCase();
}

/**
 * The two halves of a compound `type.field` key (the `attributes` and
 * `frontmatter_tiers` entries), split at its first `.`, or `null` when
 * either half would be empty. `rawKey` is the trimmed text before the
 * entry's `=`; the halves are not normalised. The pack parser and the
 * store's per-entry fold of those lists both split here, so they agree on
 * which entries name one key.
 */
export function splitCompoundSchemaKey(rawKey: string): readonly [string, string] | null {
  const dot = rawKey.indexOf(".");
  if (dot <= 0 || dot === rawKey.length - 1) return null;
  return [rawKey.slice(0, dot), rawKey.slice(dot + 1)];
}

// ----- The pulse board's line breaks and project names -------------------------

/**
 * The line breaks of the pulse board's one rule: `\n`, vertical tab,
 * form feed, `\r`, U+0085, U+2028 and U+2029, each of which some reader
 * takes for the end of a line (`../pulse/constants.ts`).
 */
export const PULSE_LINE_BREAK_CHARS = "\\n\\v\\f\\r\\u0085\\u2028\\u2029";

const LINE_BREAK_RE = new RegExp(`[${PULSE_LINE_BREAK_CHARS}]`, "u");

/** The most code points of a display name (design D3). */
export const PULSE_NAME_MAX = 64;
/** The most combining marks of a display name (design D3). */
export const PULSE_NAME_MARKS_MAX = 16;
/** The most entries of a whole-list value of `pulse.project_names` (design D1). */
export const PULSE_NAMES_MAX = 64;

/** The separator of an entry: the first ASCII space (U+0020). */
export const PULSE_NAME_SEPARATOR = " ";

const CONTROL_RE = /\p{Cc}/u;
/** The bidirectional controls a name may not hold (design D3): the Unicode property Bidi_Control. */
const BIDI_RE = /\p{Bidi_Control}/u;
/** A letter, a number, a punctuation mark or a symbol: something a reader sees. */
const VISIBLE_RE = /[\p{L}\p{N}\p{P}\p{S}]/u;
const MARK_RE = /\p{M}/gu;
const EDGE_SPACE_RE = /^\p{White_Space}|\p{White_Space}$/u;
const EDGE_SPACES_RE = /^\p{White_Space}+|\p{White_Space}+$/gu;

/** `name` with the white space at both of its ends removed, once (design D3). */
export const pulseTrimName = (name: string): string => name.replace(EDGE_SPACES_RE, "");

/**
 * Why `name` breaks the rule of a display name (design D3), or `null`:
 * one line, no control or bidirectional character, no white space at
 * either end, something visible, at most {@link PULSE_NAME_MAX} code
 * points, of which at most {@link PULSE_NAME_MARKS_MAX} combining marks.
 * Each message names the rule broken.
 */
export function pulseNameProblem(name: unknown): string | null {
  if (typeof name !== "string") return "a name must be a string";
  if (name === "") return "a name must not be empty";
  if (LINE_BREAK_RE.test(name)) return "a name must be one line: it holds a line break";
  if (CONTROL_RE.test(name)) return "a name must hold no control character";
  if (BIDI_RE.test(name)) return "a name must hold no bidirectional control character";
  if (EDGE_SPACE_RE.test(name)) return "a name must have no white space at either end";
  if (!VISIBLE_RE.test(name)) {
    return "a name must hold at least one letter, number, punctuation mark or symbol";
  }
  const points = [...name].length;
  if (points > PULSE_NAME_MAX) {
    return `a name must be at most ${PULSE_NAME_MAX} code points, not ${points}`;
  }
  const marks = name.match(MARK_RE)?.length ?? 0;
  if (marks > PULSE_NAME_MARKS_MAX) {
    return `a name must hold at most ${PULSE_NAME_MARKS_MAX} combining marks, not ${marks}`;
  }
  return null;
}

/**
 * Whether `value` is a group key by the board's key rule (`isGroupKey` of
 * `../pulse/records.ts`, kept here too so the settings fold reads it from
 * storage): a name already folded by the scoped-rule key rule.
 */
export const isPulseGroupKey = (value: string): boolean =>
  value !== "" && scopedRuleKey(value) === value;

/** One entry split at its first ASCII space: the key, and the name (`null` when there is none). */
export interface PulseNameEntry {
  readonly key: string;
  readonly name: string | null;
}

/** `entry` split at its first ASCII space (design D1). */
export function splitPulseNameEntry(entry: string): PulseNameEntry {
  const at = entry.indexOf(PULSE_NAME_SEPARATOR);
  return at < 0
    ? { key: entry, name: null }
    : { key: entry.slice(0, at), name: entry.slice(at + PULSE_NAME_SEPARATOR.length) };
}

/**
 * Why `entry` is no entry of `pulse.project_names`, or `null`. An entry
 * that sets a name (`present`) is `<key> <name>`, the key a project's key
 * and the name one that passes {@link pulseNameProblem}; one that removes
 * a name is the key alone.
 */
export function pulseNameEntryProblem(entry: unknown, present: boolean): string | null {
  if (typeof entry !== "string") return "an entry must be a string";
  const { key, name } = splitPulseNameEntry(entry);
  if (!isPulseGroupKey(key)) {
    return `an entry must start with a project's key (lower case, letters, marks and digits joined by -), not ${JSON.stringify(key)}`;
  }
  if (!present) return name === null ? null : "an entry that removes a name is the key alone";
  if (name === null) return "an entry must be <key> <name>, with one space after the key";
  return pulseNameProblem(name);
}

/**
 * Why a whole-list value of `pulse.project_names` is malformed, or
 * `null`: a list of 1 to {@link PULSE_NAMES_MAX} entries `<key> <name>`,
 * each key at most once (design D1).
 */
export function pulseNamesValueProblem(value: unknown): string | null {
  if (!Array.isArray(value)) return "a list of entries <key> <name>";
  if (value.length === 0 || value.length > PULSE_NAMES_MAX) {
    return `a list of 1 to ${PULSE_NAMES_MAX} entries <key> <name>, not ${value.length}`;
  }
  const keys = new Set<string>();
  for (const entry of value) {
    const problem = pulseNameEntryProblem(entry, true);
    if (problem !== null) return `a list of entries <key> <name>: ${problem}`;
    const { key } = splitPulseNameEntry(entry as string);
    if (keys.has(key))
      return `a list of entries <key> <name> that names each key once: ${key} twice`;
    keys.add(key);
  }
  return null;
}
