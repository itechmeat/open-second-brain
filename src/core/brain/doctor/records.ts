/**
 * The pre-parsed views of the Brain store the checks read.
 *
 * Built once per pass and handed round on the check context, so the
 * three preference-walking lints do not each re-parse
 * `Brain/preferences/` and the two log-walking lints do not each re-read
 * `Brain/log/`. The retired snapshot, the log snapshot and the basename
 * universe a feature shares with a check live in
 * `../notes/record-reads.ts`; the readers here serve the pass alone.
 *
 * Each reader takes an optional sweep sink. WITH one - the doctor pass,
 * which resolves this context before any check runs and therefore before
 * anything can report - a directory it cannot read is named in the
 * uncertainty stream and the pass continues; without one, the failure
 * propagates to the caller exactly as it always has. There is no third
 * behaviour: nothing here turns an unread directory into an empty one.
 */

import { join } from "node:path";

import type { SweptPath } from "../../integrity/index.ts";
import { memoryFromStore } from "../../rules/memory-pages.ts";
import { storePreferenceRecords } from "../../rules/memory-page-records.ts";
import type { LogRecord } from "../notes/index.ts";
import { contextOf, listRecordDir, MARKDOWN_EXT, readLogSnapshot } from "../notes/record-reads.ts";
import { brainDirs } from "../paths.ts";
import { parsePreference } from "../../rules/preference.ts";

export interface PreferenceRecord {
  readonly path: string;
  readonly pref: import("../types.ts").BrainPreference;
}

/** Filename prefix of a preference file; also its id prefix. */
const PREFERENCE_FILE_PREFIX = "pref-";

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
  swept?: SweptPath,
  configPath?: string,
): ReadonlyArray<PreferenceRecord> {
  if (memoryFromStore(vault, configPath)) {
    return storePreferenceRecords(vault, contextOf(configPath)).records.map(({ path, pref }) => ({
      path,
      pref,
    }));
  }
  const dirs = brainDirs(vault);
  const entries = listRecordDir(dirs.preferences, swept);
  if (entries === null) return [];
  const out: PreferenceRecord[] = [];
  for (const entry of entries) {
    const name = entry.name;
    if (!name.endsWith(MARKDOWN_EXT) || !name.startsWith(PREFERENCE_FILE_PREFIX)) continue;
    const path = join(dirs.preferences, name);
    try {
      out.push({ path, pref: parsePreference(path) });
    } catch {
      // schema error — reported by the preference record check
    }
  }
  return out;
}

/** {@link readLogSnapshot}'s records alone, for lints that only count what they read. */
export function readAllLogRecords(vault: string, swept?: SweptPath): ReadonlyArray<LogRecord> {
  return readLogSnapshot(vault, swept).records;
}
