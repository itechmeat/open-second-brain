/**
 * The pre-parsed views of the Brain store the checks read.
 *
 * Built once per pass and handed round on the check context, so the
 * three preference-walking lints do not each re-parse
 * `Brain/preferences/` and the two log-walking lints do not each re-read
 * `Brain/log/`. The retired snapshot, the log snapshot and the basename
 * universe a feature shares with a check are operations of the notes
 * module, handed to the pass in its policy value; the reader here serves
 * the pass alone.
 *
 * The reader takes an optional sweep sink. WITH one - the doctor pass,
 * which resolves this context before any check runs and therefore before
 * anything can report - a directory it cannot read is named in the
 * uncertainty stream and the pass continues; without one, the failure
 * propagates to the caller exactly as it always has. There is no third
 * behaviour: nothing here turns an unread directory into an empty one.
 */

import { existsSync, readdirSync, type Dirent } from "node:fs";
import { join } from "node:path";

import { readSweptDir, SWEEP_ORIGIN, type SweptPath } from "../../integrity/index.ts";
import { compareCodeUnits } from "../../store/compare.ts";
import {
  MissingOperationError,
  requireOperationFacts,
  requirePolicyOperations,
} from "../../paths/index.ts";
import type { RulesDiagnosticReadsGroup } from "../../rules/index.ts";
import { brainDirs } from "../paths.ts";

export interface PreferenceRecord {
  readonly path: string;
  readonly pref: import("../types.ts").BrainPreference;
}

/** What the snapshot of the preferences reads of the rules. */
export type PreferenceRecordReads = Pick<
  RulesDiagnosticReadsGroup,
  "memoryFromStore" | "parsePreference" | "storePreferenceRecords"
>;

/** Filename prefix of a preference file; also its id prefix. */
const PREFERENCE_FILE_PREFIX = "pref-";

/** Extension every preference file carries. */
const MARKDOWN_EXT = ".md";

/**
 * Refuse by name, before any read, a policy value without the basename
 * universe or without the page view a store-only machine reads it from.
 */
export function requireKnownBasenames(policy: unknown, consumer: string): void {
  requirePolicyOperations(policy, ["collectAllBasenames", "storeRecordPages"], consumer);
  requireOperationFacts(policy, ["UNSTAGED_STATES"], consumer);
  const { UNSTAGED_STATES: states } = policy as { readonly UNSTAGED_STATES: unknown };
  requireFactShape(states instanceof Set, "UNSTAGED_STATES", consumer);
}

/** Refuse by name a constant of another shape than its module gives it: it is no constant of that module. */
export function requireFactShape(holds: boolean, member: string, consumer: string): void {
  if (holds) return;
  throw new MissingOperationError(`${consumer} requires the policy fact ${member} from the caller`);
}

/**
 * The entries of the preference folder in name order, or `null` when there
 * are none to read. With a sink the failure itself says why, because
 * `existsSync` answers false for a permission denial on a parent as
 * readily as for a folder nobody created.
 */
function listPreferenceDir(dir: string, swept: SweptPath | undefined): Dirent[] | null {
  const entries =
    swept !== undefined
      ? readSweptDir(dir, swept, SWEEP_ORIGIN.root)
      : existsSync(dir)
        ? readdirSync(dir, { withFileTypes: true })
        : null;
  return entries === null ? null : entries.toSorted((a, b) => compareCodeUnits(a.name, b.name));
}

/**
 * Build a single pre-parsed snapshot of `Brain/preferences/` so the
 * three pref-walking lints don't each re-parse the directory.
 * Files that fail to parse are silently omitted — schema errors are
 * already reported by the preference record check.
 *
 * On a store-only machine the snapshot is the preference fold, each
 * record parsed by the page's rules under the path its page would have
 * (task 2.10); the legacy folder is not read.
 */
export function readAllPreferenceRecords(
  vault: string,
  policy: PreferenceRecordReads,
  swept?: SweptPath,
  configPath?: string,
): ReadonlyArray<PreferenceRecord> {
  if (policy.memoryFromStore(vault, configPath)) {
    const context = configPath !== undefined ? { configPath } : {};
    return policy.storePreferenceRecords(vault, context).records.map(({ path, pref }) => ({
      path,
      pref,
    }));
  }
  const dirs = brainDirs(vault);
  const entries = listPreferenceDir(dirs.preferences, swept);
  if (entries === null) return [];
  const out: PreferenceRecord[] = [];
  for (const entry of entries) {
    const name = entry.name;
    if (!name.endsWith(MARKDOWN_EXT) || !name.startsWith(PREFERENCE_FILE_PREFIX)) continue;
    const path = join(dirs.preferences, name);
    try {
      out.push({ path, pref: policy.parsePreference(path) });
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      // schema error — reported by the preference record check
    }
  }
  return out;
}
