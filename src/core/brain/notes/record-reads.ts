/**
 * The record readers a check and a feature share: the retired records,
 * the log snapshot and the wikilink basename universe of the Brain store.
 * The record views of the rules module they read arrive from the caller,
 * which takes them from the rules door.
 *
 * Each reader takes an optional sweep sink. WITH one - the doctor pass,
 * which resolves its context before any check runs and therefore before
 * anything can report - a directory it cannot read is named in the
 * uncertainty stream and the pass continues; without one, the failure
 * propagates to the caller exactly as it always has. There is no third
 * behaviour: nothing here turns an unread directory into an empty one.
 *
 * They sit here, below the doctor and below every feature that reads the
 * same records (page lint, the stale-dependency audit, orphan repair), so
 * a check and a feature take one definition and neither imports the
 * other. The pass-only readers stay in `doctor/records.ts`.
 */

import { existsSync, readdirSync, type Dirent } from "node:fs";
import { join } from "node:path";

import { compareCodeUnits } from "../../store/compare.ts";
import {
  readSweptDir,
  reportSweptFailure,
  SWEEP_ORIGIN,
  type SweptPath,
} from "../../integrity/index.ts";

import { requirePolicyOperations } from "../../paths/index.ts";
import { memoryFromStore } from "../../store/read/memory-ids.ts";
import type { BasenameReadPolicy, RetiredReadPolicy } from "./note-walk.ts";
import { storeLogDays } from "../../audit/log-days.ts";
import { listLogDates, readLogDay } from "../log-jsonl.ts";
import { brainDirs } from "../paths.ts";

export interface RetiredRecord {
  readonly path: string;
  readonly retired: import("../types.ts").BrainRetired;
}

export interface LogRecord {
  readonly date: string;
  readonly entries: ReadonlyArray<import("../log.ts").BrainLogEntry>;
}

/** Filename prefix of a retired file; also its id prefix. */
const RETIRED_FILE_PREFIX = "ret-";

/** Extension every Brain record file carries. */
export const MARKDOWN_EXT = ".md";

/**
 * The entries of `dir`, or `null` when there are none to read.
 *
 * The `existsSync` gate lives only on the sink-less path, where "absent"
 * is the only fail-soft answer the caller ever had. With a sink the same
 * question is asked of the failure itself, because `existsSync` answers
 * false for a permission denial on a parent component as readily as for
 * a directory nobody created - and those are different findings.
 */
export function listRecordDir(dir: string, swept: SweptPath | undefined): Dirent[] | null {
  const entries =
    swept !== undefined
      ? readSweptDir(dir, swept, SWEEP_ORIGIN.root)
      : existsSync(dir)
        ? readdirSync(dir, { withFileTypes: true })
        : null;
  // In name order: `readdir` answers in whatever order the filesystem
  // keeps (hash order on ext4), and the records of a store-only machine
  // come sorted by path, so an unsorted listing made the two machines'
  // answers differ in order only.
  return entries === null ? null : entries.toSorted((a, b) => compareCodeUnits(a.name, b.name));
}

/** The readers a retired snapshot reads from its policy value. */
export const RETIRED_READ_MEMBERS = Object.freeze([
  "storeRetiredRecords",
  "parseRetired",
] as const satisfies ReadonlyArray<keyof RetiredReadPolicy>);

/**
 * Refuse by name, before any read, a policy value without the page view
 * the basename universe of a store-only machine is read from.
 */
export function requireBasenameReads(policy: unknown, consumer: string): void {
  requirePolicyOperations(policy, ["storeRecordPages"], consumer);
  if (!((policy as { readonly UNSTAGED_STATES?: unknown }).UNSTAGED_STATES instanceof Set)) {
    throw new TypeError(`${consumer} requires the policy value UNSTAGED_STATES from the caller`);
  }
}

/** The read context of the machine config the doctor was started against. */
export function contextOf(configPath: string | undefined): { readonly configPath?: string } {
  return configPath !== undefined ? { configPath } : {};
}

/**
 * The same pre-parsed snapshot for `Brain/retired/`.
 *
 * Retirement is the store's supersession event: `moveToRetired` stamps
 * `retired_at` and the lint that wants to know which consumers predate
 * that instant needs the records, not the directory. Reading them here
 * rather than inside the check keeps the parse discipline identical to
 * the preference snapshot above - one place decides what a record is,
 * and one sweep sink decides what an unreadable directory means.
 *
 * Files that fail to parse are omitted, exactly as above: a retired file
 * whose frontmatter is wrong is already a finding of the retired record
 * check, and reporting it twice would say nothing new.
 *
 * On a store-only machine: the retired preferences of the fold.
 */
export function readAllRetiredRecords(
  vault: string,
  policy: RetiredReadPolicy,
  swept?: SweptPath,
  configPath?: string,
): ReadonlyArray<RetiredRecord> {
  requirePolicyOperations(policy, RETIRED_READ_MEMBERS, "readAllRetiredRecords");
  if (memoryFromStore(vault, configPath)) {
    return policy
      .storeRetiredRecords(vault, contextOf(configPath))
      .records.map(({ path, retired }) => ({
        path,
        retired,
      }));
  }
  const dirs = brainDirs(vault);
  const entries = listRecordDir(dirs.retired, swept);
  if (entries === null) return [];
  const out: RetiredRecord[] = [];
  for (const entry of entries) {
    const name = entry.name;
    if (!name.endsWith(MARKDOWN_EXT) || !name.startsWith(RETIRED_FILE_PREFIX)) continue;
    const path = join(dirs.retired, name);
    try {
      out.push({ path, retired: policy.parseRetired(path) });
    } catch {
      // schema error — reported by the retired record check
    }
  }
  return out;
}

/** One log day the snapshot could not read, with why. */
export interface UnreadableLogDay {
  readonly date: string;
  readonly detail: string;
}

/** The pre-parsed log snapshot plus the days it had to leave out. */
export interface LogSnapshot {
  readonly records: ReadonlyArray<LogRecord>;
  /**
   * Days whose read threw. Empty means the snapshot is complete; a check
   * that resolves identities against the log must not read a non-empty
   * list as "those days held nothing".
   */
  readonly unreadableDays: ReadonlyArray<UnreadableLogDay>;
}

/**
 * Build a single pre-parsed snapshot of `Brain/log/` so the log-walking
 * lints don't each re-parse the directory, and name every day that could
 * not be read so no caller mistakes a partial snapshot for a whole one.
 * With `eventTypes`, a store-only machine's snapshot holds only events
 * of those types (`log-days.ts`), so a long migrated log is not held for
 * the whole doctor run; the day files of an unswitched machine are read
 * whole either way, so a reader still filters by type itself.
 */
export function readLogSnapshot(
  vault: string,
  swept?: SweptPath,
  configPath?: string,
  eventTypes?: ReadonlySet<string>,
): LogSnapshot {
  // Store-only (task 2.10): the log is the store's `log-event` records.
  const stored = storeLogDays(vault, {
    ...contextOf(configPath),
    ...(eventTypes !== undefined ? { eventTypes } : {}),
  });
  if (stored !== null) {
    return {
      records: stored.map((day) => ({ date: day.date, entries: day.entries })),
      unreadableDays: [],
    };
  }
  // Shard-aware (Memory Integrity Suite): dates come from the single
  // discovery helper and entries arrive merged across device shards.
  const records: LogRecord[] = [];
  const unreadableDays: UnreadableLogDay[] = [];
  for (const date of listLogDatesSwept(vault, swept)) {
    try {
      const day = readLogDay(vault, date);
      records.push({ date, entries: day.entries });
      // A shard the listing showed but the read could not obtain comes
      // back as a line-0 warning beside the entries of the other shards:
      // the day is partial, and a partial day is an unreadable one here.
      const failed = day.warnings.filter((w) => w.lineNumber === 0);
      if (failed.length > 0) {
        unreadableDays.push({ date, detail: failed.map((w) => w.message).join("; ") });
      }
    } catch (err) {
      // The parse error itself is surfaced by the log shard check; the
      // day is named here so identity resolution knows it is missing.
      unreadableDays.push({ date, detail: err instanceof Error ? err.message : String(err) });
    }
  }
  return { records, unreadableDays };
}

/**
 * The dates the log directory holds. Discovery is behind a shared
 * helper, so a `Brain/log` that is a regular file arrives here as a
 * throw - which, resolved before any check runs, ended the whole pass
 * with no findings at all.
 */
function listLogDatesSwept(vault: string, swept: SweptPath | undefined): ReadonlyArray<string> {
  if (swept === undefined) return listLogDates(vault);
  try {
    return listLogDates(vault);
  } catch (err) {
    reportSweptFailure(
      brainDirs(vault).log,
      "log date discovery failed",
      err,
      swept,
      SWEEP_ORIGIN.root,
    );
    return [];
  }
}

/**
 * Build the universe of valid wikilink targets inside `Brain/`. The
 * doctor pass is scoped to Brain content; cross-layer wikilinks
 * pointing at user-authored notes outside Brain/ are out of scope
 * and stay accepted.
 *
 * Set is keyed by basename (without `.md`) so Obsidian's basename
 * match works.
 *
 * On a store-only machine the preferences, retired preferences and
 * signals of every state come from the folds (their page names, so a
 * link to one still resolves); the `Brain/` root and the log folder are
 * still listed, as they are not memory records.
 */
export function collectAllBasenames(
  vault: string,
  policy: BasenameReadPolicy,
  swept?: SweptPath,
): ReadonlySet<string> {
  requireBasenameReads(policy, "collectAllBasenames");
  const out = new Set<string>();
  const dirs = brainDirs(vault);
  const fromStore = memoryFromStore(vault);
  if (fromStore) {
    for (const page of policy.storeRecordPages(vault, { signalStates: policy.UNSTAGED_STATES }))
      out.add(page.id);
  }
  const listed = fromStore
    ? [dirs.brain, dirs.log]
    : [
        dirs.brain,
        dirs.inbox,
        dirs.processed,
        dirs.archived,
        dirs.preferences,
        dirs.retired,
        dirs.log,
      ];
  for (const d of listed) {
    const entries = listRecordDir(d, swept);
    if (entries === null) continue;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!entry.name.endsWith(MARKDOWN_EXT)) continue;
      out.add(entry.name.slice(0, -MARKDOWN_EXT.length));
    }
  }
  return out;
}
