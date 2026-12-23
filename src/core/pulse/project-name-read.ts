/**
 * The display names of the projects in force (change pulse-project-names,
 * design D1, D6), apart from their writes so that every reader of the
 * board (the snapshot, the answers of the tool and the verb) takes them
 * without the settings writer: the per-entry fold of
 * `pulse.project_names`, each entry that passes the rule of a name, by
 * project key.
 */

import { SETTING_PULSE_PROJECT_NAMES } from "../store/constants.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import { foldSettings, settingValue } from "../store/fold-settings.ts";
import { pulseNameEntryProblem, splitPulseNameEntry } from "./name-rule.ts";

/**
 * The display names in force, by project key, from the records of the
 * `settings` stream; an entry that breaks the rule is left out.
 */
export function pulseProjectNamesOf(
  records: ReadonlyArray<StoreRecord>,
): ReadonlyMap<string, string> {
  const value = settingValue(foldSettings(records), SETTING_PULSE_PROJECT_NAMES);
  const names = new Map<string, string>();
  if (!Array.isArray(value)) return names;
  for (const entry of value) {
    if (pulseNameEntryProblem(entry, true) !== null) continue;
    const { key, name } = splitPulseNameEntry(entry as string);
    if (name !== null && !names.has(key)) names.set(key, name);
  }
  return names;
}
