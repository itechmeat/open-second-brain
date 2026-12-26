/** The pinned preference predicate, a pure fact shared with the dream planning stage. */

import type { BrainPreference } from "../brain/types.ts";

/** Whether a preference is pinned (the trivial accessor dream planning reads). */
export function isPinned(pref: Pick<BrainPreference, "pinned">): boolean {
  return pref.pinned === true;
}
