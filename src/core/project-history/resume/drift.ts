/**
 * What differs between the checkout a record was written in and the present
 * one (design D4). A difference is stated and never explained: a commit that
 * is not here may have been rebased, or live on another device. A value one
 * side does not know leads to no sentence.
 */

import { isAbsolute, relative, resolve, sep } from "node:path";

import { branchFingerprint, type CheckoutState } from "../../audit/lineage/git-identity.ts";
import type { ResumeCheckout, ResumeRecord } from "./facts.ts";
import { clip, clipPath } from "./line.ts";

const SHORT_ID_CHARS = 7;
const NAME_MAX_CHARS = 60;
const FILES_SHOWN = 5;
/** How many files of one record are looked for at most. */
const FILES_LOOKED_FOR = 50;

/** The sentences that name each difference, none for a record without a state. */
export function checkoutDrift(
  record: Pick<ResumeRecord, "workspace" | "files">,
  checkout: ResumeCheckout,
): ReadonlyArray<string> {
  const then = record.workspace;
  const now = checkout.state;
  if (then === null || now === null) return [];
  const out: string[] = [];
  if (then.commit !== undefined && now.commit !== undefined) {
    out.push(commitSentence(then.commit, now.commit, checkout));
  }
  const here = recordedOn(then, checkout.branch);
  if (then.branch !== undefined && !here) {
    const name = checkout.branches().find((branch) => recordedOn(then, branch));
    out.push(
      `Recorded on ${name === undefined ? "another branch" : `branch ${clip(name, NAME_MAX_CHARS)}`}; ` +
        `this checkout is on ${checkout.branch === null ? "no branch" : clip(checkout.branch, NAME_MAX_CHARS)}.`,
    );
  }
  if (then.device !== undefined && now.device !== undefined && then.device !== now.device) {
    out.push("Written on another device.");
  } else if (here && then.device !== undefined && now.device !== undefined) {
    const gone = goneFiles(record.files, checkout);
    if (gone.length > 0) out.push(`Files it names that are gone: ${gone.join(", ")}.`);
  }
  return out;
}

/**
 * Whether a state was recorded on `branch`. Its mark is made with the
 * repository value of its own time, which another remote has since changed.
 */
export function recordedOn(then: CheckoutState | null, branch: string | null): boolean {
  if (then?.repository === undefined || branch === null) return false;
  return branchFingerprint(then.repository, branch) === then.branch;
}

function commitSentence(then: string, now: string, checkout: ResumeCheckout): string {
  if (then === now) return "Recorded at the same commit.";
  const absent =
    checkout.holdsCommit(then) === false ? ", a commit this checkout does not hold" : "";
  return `Recorded at ${short(then)}${absent}; this checkout is at ${short(now)}.`;
}

function short(id: string): string {
  return clip(id.slice(0, SHORT_ID_CHARS), SHORT_ID_CHARS);
}

/**
 * The named files that are not there, as paths below the checkout. A path
 * outside it is not looked for, and neither is a relative one: the folder it
 * was relative to is not recorded.
 */
function goneFiles(files: ReadonlyArray<string>, checkout: ResumeCheckout): string[] {
  const { root } = checkout;
  if (root === null) return [];
  const out: string[] = [];
  for (const file of files.slice(0, FILES_LOOKED_FOR)) {
    if (!isAbsolute(file)) continue;
    const path = resolve(file);
    const below = relative(root, path);
    if (below === "" || isAbsolute(below) || /^\.\.(?:[\\/]|$)/.test(below)) continue;
    if (checkout.gone(path)) out.push(clipPath(below.replaceAll(sep, "/"), NAME_MAX_CHARS));
    if (out.length === FILES_SHOWN) break;
  }
  return out;
}
