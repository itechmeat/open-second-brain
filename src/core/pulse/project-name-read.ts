/**
 * The display names of the projects in force (change pulse-project-names,
 * design D1, D6), apart from their writes so that every reader of the
 * board (the snapshot, the answers of the tool and the verb) takes them
 * without the settings writer: the per-entry fold of
 * `pulse.project_names`, each entry that passes the rule of a name, by
 * project key.
 */

import type { StoreRecord } from "../store-engine/index.ts";
import { projectDisplayNames } from "../store/fold-settings.ts";

/**
 * The display names in force, by project key, from the records of the
 * `settings` stream; an entry that breaks the rule is left out.
 */
export function pulseProjectNamesOf(
  records: ReadonlyArray<StoreRecord>,
): ReadonlyMap<string, string> {
  return projectDisplayNames(records);
}
