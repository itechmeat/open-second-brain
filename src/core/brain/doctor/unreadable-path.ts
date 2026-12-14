/**
 * The doctor's own finding for a path whose failure stops a whole pass.
 *
 * The sweep reads themselves - a directory listing or a file read that
 * fails soft and names the skipped subtree in the uncertainty stream -
 * live in `core/integrity` (`swept-read.ts`), below every sweep that
 * uses them. What stays here is the one finding the pass entry point
 * reports when the Brain layer itself could not be reached.
 *
 * The code is `vault-walk-entry-skipped` from the closed
 * {@link DegradationCode} vocabulary, which already names this exact
 * condition for the shared vault walker. It is SPELLED here rather than
 * referenced through the constant so the doctor's exit census can read
 * the doctor's own code population out of its source; the two cannot
 * drift, because the return type of {@link sweptPathWarning} pins the
 * code to the closed union and a spelling the vocabulary does not hold
 * fails the build.
 */

import type { DegradationCode } from "../../integrity/index.ts";
import type { DoctorIssue } from "../types.ts";

/** See the module docblock: spelled, and pinned to the vocabulary by the return type below. */
const VAULT_WALK_ENTRY_SKIPPED_CODE = "vault-walk-entry-skipped";

/**
 * The same condition as a reportable issue, for a path whose failure
 * stops a whole pass rather than one subtree. Built here so the code is
 * written down once, beside the vocabulary member it is pinned to.
 */
export function sweptPathWarning(
  path: string,
  message: string,
): DoctorIssue & { readonly code: DegradationCode } {
  return { severity: "warning", code: VAULT_WALK_ENTRY_SKIPPED_CODE, path, message };
}
