/**
 * Lane entries (design D14 items 2 and 4): the one generic record kind for
 * every Brain record lane that has no kind of its own (decisions,
 * obligations, pledges, entities, procedures, skill proposals, captures,
 * standing rules, exact-state pages and the rest).
 *
 *  - `lane-entry` `{ authority, lane, entry, fields, text }`, in `events`:
 *    the whole current entry. `fields` are the structured fields the page
 *    carried in its frontmatter (or the JSON object a JSON file held),
 *    `text` its Markdown body.
 *  - `lane-entry-remove` `{ authority, lane, entry }`, in `events`: the
 *    tombstone of an entry.
 *
 * Either kind may carry `acted_by`, the writer's own authority, when the
 * record is stored at a stronger one it keeps from the entry it replaces
 * (`lane-standing.ts`). The fold never reads it.
 *
 * Entries fold by `(lane, entry)` under design D4: one register per entry,
 * resolved by authority, then clock; a removal is a tombstone and nothing
 * is deleted. Standing rules are human-authored and carry `human`.
 *
 * This module holds the kind names, the record builder (the same
 * {@link DualWriteRecord} shape every other builder returns) and the fold.
 *
 * Beside them stands the `migrated` mark of an imported record: which legacy
 * item it came from, read by the migration and by the origin of a topic
 * candidate.
 */

import { ORIGIN_CHANNEL, ORIGIN_CHANNEL_FIELD } from "../origin-channel.ts";
import { isRecordRelPath } from "../record-path.ts";
import { AUTHORITY_FIELD } from "../store-engine/index.ts";
import { MIGRATED_FIELD, type Authority } from "./constants.ts";
import type { DualWriteRecord } from "./dual-write.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import { prepareRecords } from "../store-engine/index.ts";
import {
  recordAuthority,
  RegisterSet,
  TOMBSTONE,
  type RegisterEntry,
  type RejectedRecord,
} from "./fold.ts";
import { foldPlace } from "./fold-preferences.ts";
import { LEDGER_NAME_RE } from "./store-paths.ts";
import { ulidTime } from "./ulid.ts";

export const LANE_ENTRY_KIND = "lane-entry";
export const LANE_ENTRY_REMOVE_KIND = "lane-entry-remove";

/** The record kinds of lane entries, for the format document. */
export const LANE_RECORD_KINDS = Object.freeze([LANE_ENTRY_KIND, LANE_ENTRY_REMOVE_KIND] as const);

/** The lane of human-authored standing rules (design D14 item 4). */
export const STANDING_RULE_LANE = "standing-rule";

/** Lane names: lowercase words joined by hyphens, as ledger names are. */
export const LANE_NAME_RE = LEDGER_NAME_RE;

/** Longest entry id, in characters. */
export const LANE_ENTRY_ID_MAX = 512;

/**
 * An entry id: a non-empty single line of at most {@link LANE_ENTRY_ID_MAX}
 * characters that is a record path (`record-path.ts`): an entry id becomes
 * a file path under its lane folder (`brainRelOfEntry`), and a synced peer
 * can write any id, so `..`, absolute paths, backslashes, NUL, drive
 * prefixes and empty segments are refused.
 */
export function isLaneEntryId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim() !== "" &&
    value.length <= LANE_ENTRY_ID_MAX &&
    isRecordRelPath(value)
  );
}

/** A lane name from a folder name: lowercase, every other character a hyphen. */
export function laneNameOf(folder: string): string {
  const name = folder
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return LANE_NAME_RE.test(name) ? name : "lane";
}

function plainJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value ?? null)) as T;
}

/** One lane entry, as a writer (or the migration) records it. */
export function laneEntryRecord(input: {
  readonly lane: string;
  readonly entry: string;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly text: string;
  /** The file's text byte for byte, when the fields and text do not reproduce it. */
  readonly raw?: string;
  readonly authority: Authority;
  /**
   * The writer's own authority, when the record is stored at a stronger
   * one it keeps from the entry it replaces (`acted_by`); never folded.
   */
  readonly actedBy?: Authority;
  readonly agent?: string;
  readonly private: boolean;
  /** `true`: `private` when this machine holds it, else `shared`. */
  readonly privateWhenHeld?: boolean;
}): DualWriteRecord {
  if (!LANE_NAME_RE.test(input.lane)) throw new Error(`invalid lane name: ${input.lane}`);
  if (!isLaneEntryId(input.entry)) throw new Error(`invalid lane entry id: ${input.entry}`);
  const scope = input.fields["scope"];
  return {
    stream: "events",
    kind: LANE_ENTRY_KIND,
    ...(input.agent !== undefined ? { agent: input.agent } : {}),
    scope: typeof scope === "string" && scope.trim() !== "" ? scope.trim() : null,
    private: input.private,
    ...(input.privateWhenHeld === true ? { privateWhenHeld: true } : {}),
    body: {
      [AUTHORITY_FIELD]: input.authority,
      lane: input.lane,
      entry: input.entry,
      fields: plainJson(input.fields),
      text: input.text,
      ...(input.raw !== undefined ? { raw: input.raw } : {}),
      ...(input.actedBy !== undefined ? { acted_by: input.actedBy } : {}),
    },
  };
}

/** The tombstone of one lane entry. */
export function laneEntryRemoveRecord(input: {
  readonly lane: string;
  readonly entry: string;
  readonly authority: Authority;
  /** The writer's own authority, when it differs from `authority` (`acted_by`). */
  readonly actedBy?: Authority;
  readonly private: boolean;
  /** `true`: `private` when this machine holds it, else `shared`. */
  readonly privateWhenHeld?: boolean;
}): DualWriteRecord {
  // The fold rejects a tombstone it cannot place, so refuse it here, loudly.
  if (!LANE_NAME_RE.test(input.lane)) throw new Error(`invalid lane name: ${input.lane}`);
  if (!isLaneEntryId(input.entry)) throw new Error(`invalid lane entry id: ${input.entry}`);
  return {
    stream: "events",
    kind: LANE_ENTRY_REMOVE_KIND,
    private: input.private,
    ...(input.privateWhenHeld === true ? { privateWhenHeld: true } : {}),
    body: {
      [AUTHORITY_FIELD]: input.authority,
      lane: input.lane,
      entry: input.entry,
      ...(input.actedBy !== undefined ? { acted_by: input.actedBy } : {}),
    },
  };
}

/** The current value of one entry. */
export interface LaneEntryValue {
  readonly lane: string;
  readonly entry: string;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly text: string;
  /**
   * The file's text byte for byte, when the fields and text do not
   * reproduce it; served only when it parses back to them (`lane-raw.ts`).
   */
  readonly raw?: string;
}

export interface LaneEntryState {
  readonly value: LaneEntryValue | null;
  readonly removed: boolean;
  /** Id of the winning record. */
  readonly winner: string;
  readonly history: ReadonlyArray<RegisterEntry<LaneEntryValue>>;
}

export interface LaneFold {
  /** Every entry seen, keyed by `<lane>/<entry>`, removed ones included. */
  readonly entries: ReadonlyMap<string, LaneEntryState>;
  readonly rejected: ReadonlyArray<RejectedRecord>;
}

/** The fold key of an entry. */
export function laneEntryKey(lane: string, entry: string): string {
  return `${lane}/${entry}`;
}

function rejection(record: StoreRecord): string | null {
  if (recordAuthority(record) === null) return "missing or invalid authority";
  const { lane, entry, fields, text } = record.body;
  if (typeof lane !== "string" || !LANE_NAME_RE.test(lane)) return "invalid lane";
  if (!isLaneEntryId(entry)) return "invalid entry id";
  if (record.kind === LANE_ENTRY_REMOVE_KIND) return null;
  if (fields === null || typeof fields !== "object" || Array.isArray(fields)) {
    return "fields must be an object";
  }
  if (typeof text !== "string") return "text must be a string";
  return null;
}

/** Fold lane-entry records (any order, duplicates allowed). */
export function foldLaneEntries(input: Iterable<StoreRecord>): LaneFold {
  const { records } = prepareRecords(input);
  const register = new RegisterSet<LaneEntryValue>();
  const rejected: RejectedRecord[] = [];
  for (const record of records) {
    if (record.kind !== LANE_ENTRY_KIND && record.kind !== LANE_ENTRY_REMOVE_KIND) continue;
    const reason = rejection(record);
    if (reason !== null) {
      rejected.push({ id: record.id, kind: record.kind, reason });
      continue;
    }
    const lane = record.body["lane"] as string;
    const entry = record.body["entry"] as string;
    const value =
      record.kind === LANE_ENTRY_REMOVE_KIND
        ? TOMBSTONE
        : {
            lane,
            entry,
            fields: record.body["fields"] as Record<string, unknown>,
            text: record.body["text"] as string,
            ...(typeof record.body["raw"] === "string" ? { raw: record.body["raw"] } : {}),
          };
    register.offer(laneEntryKey(lane, entry), {
      record,
      authority: recordAuthority(record)!,
      value,
    });
  }
  const entries = new Map<string, LaneEntryState>();
  for (const key of register.keys()) {
    const state = register.get(key)!;
    entries.set(key, {
      value: state.value,
      removed: state.removed,
      winner: state.winner.record.id,
      history: state.history,
    });
  }
  return { entries, rejected };
}

/** The body field naming the device whose legacy shard an item came from. */
export const LEGACY_DEVICE_FIELD = "legacy_device";

/** A vault as the journal and a `migrated` mark record it (`../store-migration/journal-scope.ts`). */
export interface JournalVault {
  readonly vault_id: string | null;
  readonly path_sum: string;
}

/** A journal identity read from untrusted JSON, or null. */
export function parseJournalVault(value: unknown): JournalVault | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const { vault_id, path_sum } = value as Record<string, unknown>;
  if (typeof path_sum !== "string") return null;
  return { vault_id: typeof vault_id === "string" ? vault_id : null, path_sum };
}

/**
 * The `migrated` field of an imported record: the item key, its content
 * checksum, and which of the item's records this is (`part` of `parts`),
 * so an item whose records were only partly written is completed.
 */
export interface MigratedMark {
  readonly key: string;
  readonly sum: string;
  readonly part: number;
  readonly parts: number;
  /** The vault the item came from (`../store-migration/journal-scope.ts`); null in a mark written before it was recorded. */
  readonly vault: JournalVault | null;
}

/**
 * The legacy item an imported record came from, or null. A key that is no
 * record path (`record-path.ts`: `..`, absolute, backslashes and the rest)
 * is no mark: the rollback writes an imported record back at its key, and
 * a synced peer can write any key.
 */
export function migratedMark(record: StoreRecord): MigratedMark | null {
  const mark = record.body[MIGRATED_FIELD];
  if (mark === null || typeof mark !== "object" || Array.isArray(mark)) return null;
  const { key, sum, part, parts, vault } = mark as Record<string, unknown>;
  if (!isRecordRelPath(key) || typeof sum !== "string") return null;
  const count = Number.isInteger(parts) && (parts as number) > 0 ? (parts as number) : 1;
  const index = Number.isInteger(part) && (part as number) >= 0 ? (part as number) : 0;
  return {
    key,
    sum,
    part: Math.min(index, count - 1),
    parts: count,
    vault: parseJournalVault(vault),
  };
}

// ----- A file of the vault beside what the store holds ----------------------------
//
// The rule the import of late writes decides by. A writer that finds a file the
// store has not taken in asks the same functions, so it decides as the import will.

/**
 * Whether a legacy page records a human decision: it was written through
 * the CLI (`origin_channel: cli`, the channel `authorityFromOrigin` reads
 * as human), or it is pinned, which only the CLI-only `o2b brain pin` sets.
 */
export function pageRecordsHumanDecision(frontmatter: Readonly<Record<string, unknown>>): boolean {
  return frontmatter[ORIGIN_CHANNEL_FIELD] === ORIGIN_CHANNEL.cli || frontmatter["pinned"] === true;
}

/** The weakest authority: a record that carries it wins over no text a person or an agent wrote. */
export const EARLIER_VERSION: Authority = "model";

/** The field that names an earlier version's own authority. */
export const ACTED_BY = "acted_by";

/** Whether an import wrote `record` as an earlier version. */
export function keptAsEarlier(record: StoreRecord): boolean {
  return (
    migratedMark(record) !== null &&
    recordAuthority(record) === EARLIER_VERSION &&
    ACTED_BY in record.body
  );
}

/**
 * `records` of one key, in fold order, without the earlier versions. The first
 * one is no earlier version of anything: the store held nothing of the page
 * when it came in beside a missing text.
 */
export function withoutEarlierVersions(
  records: ReadonlyArray<StoreRecord>,
): ReadonlyArray<StoreRecord> {
  return records.filter((record, i) => i === 0 || !keptAsEarlier(record));
}

/**
 * When the machine that wrote `record` wrote it, by its own clock. A record
 * of a machine whose store holds later ones takes their time and one more
 * step; its id keeps the time of the machine (`FORMAT.md`, `id`). A copy of
 * the state of a rule counts from the record it copies.
 */
function ownMs(record: StoreRecord): number {
  return Math.min(foldPlace(record).hlc.physical, ulidTime(record.id));
}

/**
 * When `entry` was written, which is never before what it replaced: the clock
 * of its machine may be behind. Times after `now` prove nothing.
 */
export function writtenMs<V>(
  { record }: RegisterEntry<V>,
  history: ReadonlyArray<RegisterEntry<V>>,
  now: number,
): number {
  const at = history.findIndex((entry) => entry.record === record);
  const before = history.slice(0, Math.max(at, 0)).map((entry) => ownMs(entry.record));
  return Math.max(ownMs(record), ...before.filter((ms) => ms <= now));
}

/**
 * The time (ms) up to which the winning `removal` stands over a file: one
 * written before it stays removed. No file is under a removal that came from
 * a file itself or that its machine wrote while its pages were files
 * (`besideFiles`), and every file is under one a person made.
 */
export function removalStandsUntil<V>(
  removal: RegisterEntry<V>,
  history: ReadonlyArray<RegisterEntry<V>>,
  besideFiles: (record: StoreRecord) => boolean,
  now: number,
): number {
  if (migratedMark(removal.record) !== null || besideFiles(removal.record)) return -Infinity;
  return removal.authority === "human" ? Infinity : writtenMs(removal, history, now);
}
