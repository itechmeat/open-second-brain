/**
 * The rule of a project's display name on the pulse board (change
 * pulse-project-names, design D1, D3 and D6): the shape of one entry of
 * the shared setting `pulse.project_names`, the rule of a name, the rule
 * of a whole list, and the one function every human reader passes a
 * stored name through before it prints it.
 *
 * The grammar of an entry, a name and a whole list is the settings
 * grammar of the brain store (`../store/setting-grammar.ts`, design
 * Decision 2 of the change `decouple-storage-and-diagnostics`), which the
 * settings fold enforces; this module takes it from there by name and
 * adds what a reader and the owner's command add: the entry builder, the
 * shown name and the refusal.
 */

import { textCarriesPrivateRegion } from "../store/private-region.ts";
import {
  PULSE_NAME_MARKS_MAX,
  PULSE_NAME_MAX,
  PULSE_NAMES_MAX,
  PULSE_NAME_SEPARATOR,
  isPulseGroupKey,
  pulseNameEntryProblem,
  pulseNameProblem,
  pulseNamesValueProblem,
  pulseTrimName,
  splitPulseNameEntry,
  type PulseNameEntry,
} from "../store/setting-grammar.ts";
import { pulseOneLine } from "./constants.ts";

export {
  PULSE_NAME_MARKS_MAX,
  PULSE_NAME_MAX,
  PULSE_NAMES_MAX,
  isPulseGroupKey,
  pulseNameEntryProblem,
  pulseNameProblem,
  pulseNamesValueProblem,
  pulseTrimName,
  splitPulseNameEntry,
};
export type { PulseNameEntry };

const CONTROL_ALL_RE = /\p{Cc}/gu;
const BIDI_ALL_RE = /\p{Bidi_Control}/gu;
/** A letter, a number, a punctuation mark or a symbol: something a reader sees. */
const VISIBLE_RE = /[\p{L}\p{N}\p{P}\p{S}]/u;

/** The entry that names the project of `key` `name`. */
export const pulseNameEntry = (key: string, name: string): string =>
  `${key}${PULSE_NAME_SEPARATOR}${name}`;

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
