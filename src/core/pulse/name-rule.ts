/**
 * The rule of a project's display name on the pulse board (change
 * pulse-project-names, design D1, D3 and D6): the shape of one entry of
 * the shared setting `pulse.project_names`, the rule of a name, the rule
 * of a whole list, and the one function every human reader passes a
 * stored name through before it prints it.
 *
 * A leaf: it imports the board's constants and the key rule only, so the
 * settings fold (`store/fold-setting-lists.ts`), the board's fixed words and
 * every reader take the rule from here without an import cycle.
 */

import { scopedRuleKey } from "../brain/scoped-rule-key.ts";
import { textCarriesPrivateRegion } from "../store/private-region.ts";
import { PULSE_LINE_BREAK_RE, pulseOneLine } from "./constants.ts";

/** The most code points of a display name (design D3). */
export const PULSE_NAME_MAX = 64;
/** The most combining marks of a display name (design D3). */
export const PULSE_NAME_MARKS_MAX = 16;
/** The most entries of a whole-list value of `pulse.project_names` (design D1). */
export const PULSE_NAMES_MAX = 64;

/** The separator of an entry: the first ASCII space (U+0020). */
const SEPARATOR = " ";

const CONTROL_RE = /\p{Cc}/u;
const CONTROL_ALL_RE = /\p{Cc}/gu;
/** The bidirectional controls a name may not hold (design D3). */
const BIDI_RE = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
const BIDI_ALL_RE = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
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
  if (PULSE_LINE_BREAK_RE.test(name)) return "a name must be one line: it holds a line break";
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
 * `records.ts`, kept here too so the settings fold reads it from a leaf):
 * a name already folded by the scoped-rule key rule.
 */
export const isPulseGroupKey = (value: string): boolean =>
  value !== "" && scopedRuleKey(value) === value;
const isKey = isPulseGroupKey;

/** One entry split at its first ASCII space: the key, and the name (`null` when there is none). */
export interface PulseNameEntry {
  readonly key: string;
  readonly name: string | null;
}

/** `entry` split at its first ASCII space (design D1). */
export function splitPulseNameEntry(entry: string): PulseNameEntry {
  const at = entry.indexOf(SEPARATOR);
  return at < 0
    ? { key: entry, name: null }
    : { key: entry.slice(0, at), name: entry.slice(at + SEPARATOR.length) };
}

/** The entry that names the project of `key` `name`. */
export const pulseNameEntry = (key: string, name: string): string => `${key}${SEPARATOR}${name}`;

/**
 * Why `entry` is no entry of `pulse.project_names`, or `null`. An entry
 * that sets a name (`present`) is `<key> <name>`, the key a project's key
 * and the name one that passes {@link pulseNameProblem}; one that removes
 * a name is the key alone.
 */
export function pulseNameEntryProblem(entry: unknown, present: boolean): string | null {
  if (typeof entry !== "string") return "an entry must be a string";
  const { key, name } = splitPulseNameEntry(entry);
  if (!isKey(key)) {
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

/**
 * A stored display name as a human reader prints it (design D6,
 * "Defensive rendering"): its line breaks collapsed, its control and
 * bidirectional characters removed; `null` when nothing visible is left
 * (or there is no name), and the reader then prints its label of today.
 * Each reader applies its own escaping after this.
 */
export function pulseShownName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const shown = pulseTrimName(
    pulseOneLine(name).replace(CONTROL_ALL_RE, "").replace(BIDI_ALL_RE, ""),
  );
  return VISIBLE_RE.test(shown) ? shown : null;
}

/**
 * Why `name`, trimmed, cannot be a display name: the rule of a name
 * (design D3), or a private region (design D4.4); `null` when it can.
 */
export function pulseNameRefusal(name: string): string | null {
  if (textCarriesPrivateRegion(name)) {
    return (
      "a name must hold no private region (<private> or ***PRIVATE***): the names of the " +
      "projects are shared with every machine"
    );
  }
  return pulseNameProblem(name);
}
