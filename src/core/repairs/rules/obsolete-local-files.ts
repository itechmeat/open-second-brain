/**
 * Repair rule `obsolete-local-files`: device-local files an earlier
 * version kept and this one never reads are moved aside, not deleted.
 *
 * The pattern for local state: a rule names the files, relative to the
 * store's device-local directory; the runner moves each into
 * `repairs/attic/<day>/` and removes an attic day after
 * {@link ATTIC_KEEP_DAYS} days. Nothing here is ever a record or synced,
 * and every such file is rebuildable or dead, never brain memory.
 *
 * The first entry is real: `decide-asked.json`, the asked set of the
 * topic decision questions, which the dream work queue replaced (FORMAT.md,
 * "Device-local state": no longer read or written).
 */

import { lstatSync } from "node:fs";
import { join } from "node:path";

import { ATTIC_KEEP_DAYS } from "../local-state.ts";
import { NO_PLAN, type RepairRule, type Violation } from "../types.ts";

export const OBSOLETE_LOCAL_FILES_RULE = "obsolete-local-files";

/** Device-local files no version from this one on reads, relative to the store's directory. */
export const OBSOLETE_LOCAL_FILES: ReadonlyArray<string> = Object.freeze(["decide-asked.json"]);

export const obsoleteLocalFilesRule: RepairRule = {
  id: OBSOLETE_LOCAL_FILES_RULE,
  since: "2.6.3",
  scope: "device-local",
  kind: "mechanical-safe",
  cost: "instant",
  writes: { kinds: [], local: OBSOLETE_LOCAL_FILES },
  after: [],
  reads: [],
  olderReaders: "writes no record; an older release that still wanted the file rebuilds it",
  summary: `Device-local files no version reads are moved aside for ${ATTIC_KEEP_DAYS} days`,
  detect(state) {
    const local = state.local;
    if (local === null) return [];
    const out: Violation[] = [];
    for (const rel of OBSOLETE_LOCAL_FILES) {
      try {
        if (lstatSync(join(local.dir, rel)).isFile()) {
          out.push({ target: `local:${rel}`, partition: null, detail: { rel } });
        }
      } catch {
        // absent: nothing to do
      }
    }
    return out;
  },
  plan(violations) {
    if (violations.length === 0) return NO_PLAN;
    return {
      records: [],
      moves: violations.map((v) => ({ target: v.target, from: String(v.detail["rel"]) })),
      work: [],
    };
  },
};
