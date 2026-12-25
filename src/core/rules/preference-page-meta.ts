/**
 * A preference page's frontmatter rebuilt from the store's preference
 * fold (task 2.10). A leaf of the preference writer and parser
 * (`preference.ts`), so the readers that walk the fold's pages
 * (`memory-pages.ts`) reach it without importing the writer:
 *
 *  - {@link DERIVED_FIELDS}, the fields a page spells with a `_` prefix;
 *  - {@link storeEntryMeta}, the frontmatter the page of one fold entry
 *    would carry, typed as the legacy parser types it.
 */

import { countersAtReach, type StorePreference } from "../store/read/store-entities.ts";
import type { FrontmatterMap } from "../text/index.ts";
import { formatFrontmatter, parseFrontmatterText } from "../vault.ts";
import { isRetiredEntry } from "./preference-store.ts";
import { DERIVED_FIELDS } from "../store/preference-fields.ts";

const DERIVED_FIELD_SET: ReadonlySet<string> = new Set(DERIVED_FIELDS);

/** The derived fields a page always has, with the text `null` for no value (`preference.ts`). */
const NULL_TEXT_FIELDS: ReadonlySet<string> = new Set([
  "confirmed_at",
  "last_evidence_at",
  "confidence_value",
]);

/**
 * `storePreferenceMeta` (`preference.ts`) for an entry the caller already holds, so a
 * reader walking every preference of the fold reads the store once.
 */
export function storeEntryMeta(
  entry: StorePreference,
  slug: string,
): { readonly meta: FrontmatterMap; readonly retired: boolean } {
  const retired = isRetiredEntry(entry);
  const meta: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(entry.state.fields)) {
    // `text` is the page body, not frontmatter (see `textOfFields`).
    if (name === "kind" || name === "id" || name === "text") continue;
    // A write clears a field with `null`: the page then has no such key,
    // but for the three the page writer spells `null`.
    const held = value === null && NULL_TEXT_FIELDS.has(name) ? "null" : value;
    if (held !== null) meta[DERIVED_FIELD_SET.has(name) ? `_${name}` : name] = held;
  }
  // Below local reach without the private partition's evidence (task 3.18).
  const counters = countersAtReach(entry);
  meta["_applied_count"] = counters.applied_count;
  meta["_violated_count"] = counters.violated_count;
  meta["kind"] = retired ? "brain-retired" : "brain-preference";
  meta["id"] = `${retired ? "ret" : "pref"}-${slug}`;
  const [typed] = parseFrontmatterText(formatFrontmatter(meta as FrontmatterMap, ""));
  return { meta: typed, retired };
}
