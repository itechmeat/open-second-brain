/**
 * Informal privacy markers that are not formally stamped (write-honesty, F1).
 *
 * The read roots withhold a page saying `access: private`,
 * `confidentiality: secret` or `sensitivity: confidential` from a remote
 * caller (see `paths/privacy-markers.ts`), but the reservation lives in an
 * informal key. Nothing that reads `visibility:` - derived-page stamping,
 * an export filtering on the token, an operator auditing reservations -
 * can see it, and a page whose author believed it declared its audience
 * has a claim that only two of this tree's readers honour.
 *
 * This check is the discovery path for that gap: ONE warning carrying the
 * count and the paths, silent when there are none. The population is the
 * restamp's own candidate list ({@link planPrivacyMarkerRestamp}), so the
 * finding, its count, and the preview an operator then reads cannot drift
 * apart. A marker page already carrying `visibility: private` is not in
 * that population and does not appear here.
 *
 * The same scan meets the pages that are closed to a remote reader because
 * their visibility cannot be read for certain. Nothing else tells an owner
 * which pages those are, so a second warning names them.
 *
 * A page the caller may not read is not named and does not move the count
 * (`ctx.readable`, the contract every other counting check follows): a
 * remote caller must not learn how many reserved pages exist.
 */

import { planPrivacyMarkerRestamp } from "../../repairs/privacy-marker-restamp.ts";
import type { DoctorIssue } from "../types.ts";
import type { DoctorFindings, StoreSideCheckContext, StoreSideDoctorCheck } from "./check.ts";

/** Marker pages whose `visibility:` does not carry the reserved token. */
export const PRIVACY_MARKER_UNSTAMPED_CODE = "privacy-marker-unstamped";

/** Pages closed to a remote reader because their visibility cannot be read. */
export const VISIBILITY_UNCLEAR_CODE = "visibility-unclear";

/** How many paths one finding names before it counts the rest. */
const NAMED_PATH_LIMIT = 5;

/** The first paths, and how many more there are. */
function named(paths: ReadonlyArray<string>): string {
  const more = paths.length - NAMED_PATH_LIMIT;
  return `${paths.slice(0, NAMED_PATH_LIMIT).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/**
 * One check for a vault with its brain in files and for one whose brain is in
 * the store: the notes stay files either way. With no vault there are none.
 */
export const privacyMarkerCheck: StoreSideDoctorCheck = {
  failSoft: true,
  run({ vault, readable: shown }: StoreSideCheckContext, out: DoctorFindings): void {
    if (vault === null) return;
    const closed: string[] = [];
    const { candidates } = planPrivacyMarkerRestamp(vault, {
      onUnclear: (path) => closed.push(path),
    });
    const readable = (path: string): boolean => shown?.(path) ?? true;
    const unclear = closed.filter(readable).toSorted();
    if (unclear.length > 0) {
      out.issues.push({
        severity: "warning",
        code: VISIBILITY_UNCLEAR_CODE,
        path: vault,
        message:
          `${unclear.length} page(s) name their visibility in a form that cannot be read for ` +
          `certain, so they are closed to remote readers and outside services: ${named(unclear)}. ` +
          "To settle a page, write visibility: private at the top level of its frontmatter, or " +
          "remove the line that names it",
      } satisfies DoctorIssue);
    }
    const unstamped = candidates.map(({ path }) => path).filter(readable);
    if (unstamped.length === 0) return;
    out.issues.push({
      severity: "warning",
      code: PRIVACY_MARKER_UNSTAMPED_CODE,
      path: vault,
      message:
        `${unstamped.length} page(s) reserve themselves with an informal privacy marker ` +
        "(access / confidentiality / sensitivity) rather than a visibility: declaration: " +
        `${named(unstamped)}. Remote reads are already denied, but tools that ` +
        "read visibility: cannot see the reservation. The preview-first restamp reports each " +
        "would-be visibility line and writes only on request, additively. After an apply a " +
        "stamped page is also excluded from default-scope local search (the CLI reaches it " +
        "again with search --visibility private)",
    } satisfies DoctorIssue);
  },
};
