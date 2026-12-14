/**
 * Names of the directories and journal files the state layout lists
 * (`surfaces.ts`) for features above storage. Storage owns these names
 * (design Decision 2 of the change `decouple-storage-and-diagnostics`):
 * the skill rewrite tasks and the maintenance journal take them from
 * here, so the layout never imports a feature for a name. A leaf: it
 * imports nothing.
 */

/**
 * The benchmark directory under `Brain/`, one skill-document folder per
 * skill. A constant, not a literal scattered through callers: the state
 * surface row, the paths builder and the CLI all name it from here.
 */
export const SKILL_BENCHMARKS_DIR = "skill-benchmarks";

/** The maintenance journal's shard stem: `maintenance-runs[.<deviceId>].jsonl`. */
export const MAINTENANCE_JOURNAL_STEM = "maintenance-runs";
