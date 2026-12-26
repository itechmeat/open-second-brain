/**
 * The device-local snapshot of the pulse board (design D5) and the
 * changes between two snapshots (design D7).
 *
 * `refreshPulse` is the one entry every board entry point calls:
 *
 *  1. the cheap check, with no lock: the `pulse` shards of `shared`
 *     are listed and stated and compared with the snapshot's `source`; a
 *     shard of this device is trusted by its stamp at once (only this
 *     device appends to it, and every append grows it), a shard of
 *     another device only when its stamp was at least two seconds old at
 *     the build (`FORMAT.md` "Reading"). Nothing changed and no retention
 *     end or stale time come: the snapshot on disk is the answer;
 *  2. otherwise, under the refresh lock, the check again, then the stream
 *     read whole (an unreadable shard: nothing written, a fold made in
 *     memory answered with `incomplete`), the fold, the diff against the
 *     snapshot on disk, and the `settings` stream of `shared` read once
 *     for the view writer role and the project order and names, without the
 *     device clock (the refresh appends nothing, so it never waits for
 *     the clock lock);
 *  3. the new snapshot written atomically; a failed write is noted in the
 *     device-local hook audit and answered `rebuilt: true` with no
 *     changes, so the next written rebuild finds the same changes;
 *  4. only after a written rebuild with changes: the change command's
 *     queue and the view writer's page, whose lock a budgeted refresh
 *     waits for only until its deadline (a page then left is noted, and
 *     the next refresh writes it);
 *  5. on every path but an incomplete read: the queue check, a baseline
 *     included (a queue an earlier version left waits for it).
 *
 * A refresh with a budget has one deadline, the budget from its entry:
 * every lock wait inside the call gets what is left of it, so a refresh
 * never waits twice its budget. The page an earlier refresh left is
 * written by a call that did not just try the page itself, while anything
 * is left of the deadline; its note goes only when the page was written
 * or a whole read of the settings shows this machine is not the view
 * writer.
 *
 * It appends no record. A snapshot with no usable predecessor (none, one
 * that does not parse, one of another schema, store or device) is a
 * baseline: its diff is empty by definition.
 *
 * The index of spellings (design D5.3; `resolver.ts`) is a file of its
 * own beside the snapshot, `spellings.json`: each item's metadata once
 * under its id, each spelling with the ids it names, summaries cut to
 * `PULSE_INDEX_SUMMARY`. A rebuild writes it first and the snapshot
 * after it, each atomically; a failed write of either is one failure,
 * noted as the snapshot's, and a failed index write writes no snapshot,
 * so the pair on disk stays the one an earlier rebuild wrote. Both carry
 * one generation stamp, the digest of the index: the prompt hook reads
 * the index only while its stamp is the snapshot's
 * ({@link pulseReplyIndex}), and otherwise resolves from the snapshot's
 * own items, so it never pairs a snapshot with the index of another
 * rebuild (a reader between the two replacements, a write that failed
 * between them, a snapshot folded in memory). The snapshot carries no
 * index, so parsing it costs what it cost before the index existed, and
 * only the prompt hook reads the index, and only for a prompt with a
 * reply line. A snapshot of a build that wrote no index file, or no
 * stamp, is still a snapshot (its diff goes on).
 */

import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

import { readOwnRegularFile } from "../fs/index.ts";
import { atomicWriteText } from "../fs-atomic.ts";
import { sha256Hex } from "../integrity/index.ts";
import { appendAuditRecord } from "../reliability/audit.ts";
import {
  SETTING_PULSE_PROJECT_NAMES,
  SETTING_PULSE_PROJECT_ORDER,
  SETTING_PULSE_TURN_REMINDER,
} from "../store/constants.ts";
import { foldSettings, settingValue } from "../store/fold-settings.ts";
import { prepareRecords } from "../store-engine/index.ts";
import type { StoreRecord } from "../store-engine/index.ts";
import { LockBusyError } from "../store-engine/index.ts";
import { withLocalLock } from "../store/local-lock.ts";
import { listShards } from "../store/shard-list.ts";
import type { ShardEntry } from "../store-engine/index.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import { partitionDir } from "../store-engine/index.ts";
import { PULSE_FIXED_LANGUAGE, PULSE_STRINGS, pulseGroupLabel } from "./i18n.ts";
import { DEVICE_HOOK_AUDIT_DIR } from "../paths/index.ts";
import {
  PULSE_AUTHORITIES,
  PULSE_INDEX_FILE,
  PULSE_INDEX_SCHEMA,
  PULSE_ITEM_KINDS,
  PULSE_REFRESH_LOCK,
  PULSE_SESSIONS_SHOWN,
  PULSE_SETTLE_MS,
  PULSE_SNAPSHOT_FILE,
  PULSE_SNAPSHOT_SCHEMA,
  PULSE_STATE_DIR,
  PULSE_STATES,
  PULSE_STREAM,
  PULSE_WAITING,
  pulseOneLine,
  type PulseAuthority,
  type PulseChangeActor,
} from "./constants.ts";
import {
  PULSE_NOT_FIRST_SIGHT_OPS,
  foldPulse,
  readPulseRecords,
  recordMs,
  type FoldedDiffEntry,
  type PulseFold,
  type FoldedItem,
} from "./fold.ts";
import { isSnapshotReplacesList, snapshotReplaces } from "./replace-fold.ts";
import { EMPTY_LINES } from "./read.ts";
import { isoOf } from "./format.ts";
import { spokenOfChange } from "./text-shape.ts";
import {
  pulseEntrySentenceKey,
  pulseSentenced,
  type PulseSentenceKey,
  type PulseSentenceValues,
} from "./sentences.ts";
import { knownProjectOrder, orderPulseGroups, pulseProjectOrderOf } from "./group-order.ts";
import { pulseProjectNamesOf } from "./project-name-read.ts";
import { buildSpellingIndex, EMPTY_INDEX, snapshotSpellingIndex } from "./resolver.ts";
import type { SpellingIndex } from "./types.ts";
import { checkPulseQueue, queuePulseChanges } from "./trigger.ts";
import {
  requireMembers,
  requirePulseViewOperations,
  rethrowMissingOperation,
  type PulseViewOperations,
} from "./view-operations.ts";
import {
  leaveOut,
  projectChanges,
  snapshotProjects,
  type LeftOut,
  type LeftOutReason,
} from "./causal-scope.ts";
import {
  PULSE_DIFF_OPS,
  type PulseChangeOp,
  type PulseChangeOrigin,
  type PulseChanges,
  type PulseIndexFile,
  type PulseItemChange,
  type PulseLineChange,
  type PulseSnapshot,
  type SnapshotGroup,
  type SnapshotDiffEntry,
  type SnapshotGroupKind,
  type SnapshotItem,
  type SnapshotLines,
  type SnapshotSource,
} from "./types.ts";

/** What {@link refreshPulse} takes. */
export interface RefreshOptions {
  /** Epoch milliseconds now (production passes `Date.now`). */
  readonly now: () => number;
  /** The view operations the page refresh and render run through. */
  readonly view: PulseViewOperations;
  /** The machine config of the caller. */
  readonly configPath?: string;
  /** The caller already knows this device writes the view (the render pass). */
  readonly viewWriter?: boolean;
  /** The view folder of the caller; absent: the one the machine config names. */
  readonly viewTarget?: string;
  /**
   * How long to wait for the refresh lock and the page lock, in
   * milliseconds; absent: the store lock wait. A caller that passes one
   * (a hook) gets the snapshot on disk when the refresh lock stays busy,
   * and {@link PulseBoardBusyError} when no usable snapshot is on disk: it
   * never folds the stream once its budget is spent. Any other caller gets
   * a fold made in memory.
   */
  readonly budgetMs?: number;
}

/**
 * The refresh lock stayed busy past a caller's budget and no usable
 * snapshot is on disk (none, or one of another schema): a hook answers
 * that the board could not be read just now, instead of folding the whole
 * stream with no deadline the host could still meet.
 */
export class PulseBoardBusyError extends Error {
  /** The code of every busy lock: who waits for the board tries again. */
  readonly code = "ELOCKED";

  constructor() {
    super(
      "the pulse board's refresh lock stayed busy past the hook's budget and no snapshot is on disk",
    );
    this.name = "PulseBoardBusyError";
  }
}

/** What {@link refreshPulse} answers. */
export interface RefreshResult {
  readonly snapshot: PulseSnapshot;
  /** Whether this call folded the board again. */
  readonly rebuilt: boolean;
  /** The changes this call took against the snapshot on disk (empty unless it wrote one). */
  readonly changes: PulseChanges;
  /** Partition-relative paths of the board shards that could not be read whole. */
  readonly incomplete: ReadonlyArray<string>;
  /** The fold this call made, when it folded (a rebuild or a fold in memory); absent otherwise. */
  readonly fold?: PulseFold;
}

const NO_CHANGES: PulseChanges = Object.freeze({
  changes: [],
  line_changes: [],
  project_changes: [],
});

/**
 * The largest snapshot a reader opens (change stale-session-after-update,
 * review of group 5): a larger file, like one that is no regular file, is
 * no snapshot, so a hook that reads it never waits on a FIFO or reads
 * without end.
 */
export const PULSE_SNAPSHOT_MAX_BYTES = 16 * 1024 * 1024;

/** The snapshot file of this machine's board. */
export function pulseSnapshotPath(store: StoreHandle): string {
  return join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_SNAPSHOT_FILE);
}

/** The index of spellings beside the snapshot. */
export function pulseIndexPath(store: StoreHandle): string {
  return join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_INDEX_FILE);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// The full shape check of a snapshot on disk: every field a reader of the
// snapshot (the diff, the page, the session block, the reply line, the
// change command's payload) takes from it. A file that parses but fails it
// is no snapshot, and the next refresh writes a baseline. The index of
// spellings is checked apart: a file that is missing or fails its check
// names nothing until the next rebuild replaces it.

const isString = (value: unknown): value is string => typeof value === "string";
const isNullableString = (value: unknown): boolean => value === null || isString(value);
const isDate = (value: unknown): boolean => isString(value) && Number.isFinite(Date.parse(value));
const isNullableDate = (value: unknown): boolean => value === null || isDate(value);
const isStringList = (value: unknown): boolean => Array.isArray(value) && value.every(isString);
const isCount = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 0;
const isFiniteNumber = (value: unknown): boolean =>
  typeof value === "number" && Number.isFinite(value);
const isOneOf = (list: ReadonlyArray<string>, value: unknown): boolean =>
  isString(value) && list.includes(value);

const isSnapshotAnswer = (a: unknown): boolean =>
  isRecord(a) &&
  isCount(a["round"]) &&
  isString(a["text"]) &&
  isOneOf(PULSE_AUTHORITIES, a["authority"]) &&
  isDate(a["at"]);

const isSnapshotDiffEntry = (e: unknown): boolean =>
  isRecord(e) &&
  isString(e["id"]) &&
  isDate(e["at"]) &&
  isOneOf(PULSE_DIFF_OPS, e["op"]) &&
  isString(e["text"]) &&
  // Absent in a snapshot of an earlier release, taken as null, false or absent.
  (e["spoken_text"] === undefined || isNullableString(e["spoken_text"])) &&
  (e["language"] === undefined || isNullableString(e["language"])) &&
  (e["fixed"] === undefined || typeof e["fixed"] === "boolean") &&
  (e["authority"] === undefined || isOneOf(PULSE_AUTHORITIES, e["authority"])) &&
  (e["via"] === undefined || e["via"] === null || e["via"] === "seen") &&
  (e["answer"] === undefined || isNullableString(e["answer"])) &&
  (e["reason"] === undefined || isNullableString(e["reason"])) &&
  (e["sentence_key"] === undefined || isNullableString(e["sentence_key"])) &&
  (e["sentence_values"] === undefined ||
    e["sentence_values"] === null ||
    (isRecord(e["sentence_values"]) && Object.values(e["sentence_values"]).every(isString)));

const isSnapshotItem = (i: unknown): boolean =>
  isRecord(i) &&
  isString(i["id"]) &&
  isString(i["number"]) &&
  Array.isArray(i["diff"]) &&
  i["diff"].every(isSnapshotDiffEntry) &&
  isStringList(i["former_numbers"]) &&
  typeof i["displaced"] === "boolean" &&
  isNullableString(i["was"]) &&
  isNullableDate(i["was_until"]) &&
  isOneOf(PULSE_ITEM_KINDS, i["kind"]) &&
  isOneOf(PULSE_STATES, i["state"]) &&
  isCount(i["round"]) &&
  (i["waiting"] === null || isOneOf(PULSE_WAITING, i["waiting"])) &&
  isNullableString(i["meanwhile"]) &&
  isNullableString(i["deadline"]) &&
  isString(i["summary"]) &&
  isNullableString(i["details"]) &&
  isString(i["agent"]) &&
  isString(i["device"]) &&
  isDate(i["raised_at"]) &&
  isDate(i["updated_at"]) &&
  isString(i["updated_device"]) &&
  // Absent in a snapshot of an earlier release, which a reader takes as `null`.
  (i["session"] === undefined || isNullableString(i["session"])) &&
  (i["notice_changed_at"] === undefined || isNullableDate(i["notice_changed_at"])) &&
  typeof i["stale"] === "boolean" &&
  Array.isArray(i["answers"]) &&
  i["answers"].every(isSnapshotAnswer) &&
  isNullableDate(i["closed_at"]) &&
  isNullableString(i["keep_until"]) &&
  // Absent in a snapshot of 2.3.1, which a reader takes as `null`.
  (i["replaced_by"] === undefined || isNullableString(i["replaced_by"])) &&
  // Absent in a snapshot of 2.3.1, which a reader takes as empty.
  isSnapshotReplacesList(i["replaces"]) &&
  isNullableString(i["checkpoint"]);

const isSnapshotLines = (lines: unknown): boolean =>
  isRecord(lines) &&
  isNullableString(lines["now"]) &&
  isStringList(lines["recent"]) &&
  isStringList(lines["next"]);

const isSnapshotSession = (b: unknown): boolean =>
  isRecord(b) &&
  isNullableString(b["label"]) &&
  isNullableString(b["tag"]) &&
  isString(b["agent"]) &&
  isNullableString(b["session"]) &&
  isSnapshotLines(b["lines"]) &&
  // Absent in a snapshot of 2.4.0, which a reader takes as `null` (`readPulseSnapshot`).
  (b["text"] === undefined || isNullableString(b["text"])) &&
  // Absent in a snapshot of an earlier release, which a reader takes as `null`.
  (b["spoken_text"] === undefined || isNullableString(b["spoken_text"])) &&
  // Absent in a snapshot of an earlier release, which a reader takes as `null`.
  (b["language"] === undefined || isNullableString(b["language"])) &&
  isDate(b["at"]) &&
  isString(b["device"]);

const isSnapshotGroup = (g: unknown): boolean =>
  isRecord(g) &&
  isString(g["project"]) &&
  isNullableString(g["id"]) &&
  isOneOf(SNAPSHOT_GROUP_KINDS, g["kind"]) &&
  isNullableString(g["name"]) &&
  (g["display_name"] === undefined || isNullableString(g["display_name"])) &&
  isNullableString(g["letters"]) &&
  Array.isArray(g["sessions"]) &&
  g["sessions"].every(isSnapshotSession) &&
  isCount(g["more_sessions"]) &&
  isRecord(g["open_by_agent"]) &&
  Object.values(g["open_by_agent"]).every(isCount) &&
  Array.isArray(g["items"]) &&
  g["items"].every(isSnapshotItem);

const isSpellingItem = (item: unknown): boolean =>
  isRecord(item) &&
  isString(item["number"]) &&
  (item["displaced"] === undefined || item["displaced"] === true) &&
  isString(item["project"]) &&
  isString(item["summary"]) &&
  isDate(item["raised_at"]);

const isSpellingIndex = (index: unknown): boolean =>
  isRecord(index) &&
  isRecord(index["items"]) &&
  Object.values(index["items"]).every(isSpellingItem) &&
  isRecord(index["spellings"]) &&
  Object.values(index["spellings"]).every(isStringList);

const isIndexFile = (file: unknown, store: StoreHandle): file is PulseIndexFile =>
  isRecord(file) &&
  file["schema"] === PULSE_INDEX_SCHEMA &&
  file["store_id"] === store.storeId &&
  isString(file["generation"]) &&
  isSpellingIndex(file);

const isSnapshotSource = (entry: unknown): boolean =>
  isRecord(entry) &&
  isFiniteNumber(entry["size"]) &&
  isFiniteNumber(entry["mtime_ms"]) &&
  isFiniteNumber(entry["ctime_ms"]) &&
  typeof entry["settled"] === "boolean";

const isSnapshotCounts = (counts: unknown): boolean =>
  isRecord(counts) &&
  ["groups", "open", "answered", "blocked", "stale", "closed"].every((key) => isCount(counts[key]));

const SNAPSHOT_GROUP_KINDS: ReadonlyArray<SnapshotGroupKind> = ["project", "old", "outside"];

/** The project state of a snapshot (change pulse-causal-scope): key, letters, adopted groups. */
const isSnapshotProjects = (projects: unknown): boolean =>
  Array.isArray(projects) &&
  projects.every(
    (p) =>
      isRecord(p) && isString(p["project"]) && isString(p["letters"]) && isStringList(p["adopted"]),
  );

/**
 * Give every block of work lines of `snapshot` its `text`: a snapshot of
 * 2.4.0 holds none on it, and it reads `null` (change pulse-spoken-text),
 * so no caller meets a missing field. Runs on the document the reader
 * parsed, which is its own.
 */
function withBlockText(snapshot: Record<string, unknown>): void {
  for (const group of snapshot["groups"] as Array<Record<string, unknown>>) {
    for (const block of group["sessions"] as Array<Record<string, unknown>>) {
      if (block["text"] === undefined) block["text"] = null;
      // A snapshot of an earlier release holds none (change pulse-spoken-ear).
      if (block["spoken_text"] === undefined) block["spoken_text"] = null;
      // A snapshot of an earlier release holds none (change pulse-writing-language).
      if (block["language"] === undefined) block["language"] = null;
    }
    for (const item of group["items"] as Array<Record<string, unknown>>) {
      for (const entry of (item["diff"] ?? []) as Array<Record<string, unknown>>) {
        if (entry["spoken_text"] === undefined) entry["spoken_text"] = null;
        if (entry["language"] === undefined) entry["language"] = null;
        if (entry["fixed"] === undefined) entry["fixed"] = false;
        if (entry["via"] === undefined) entry["via"] = null;
        // The authority is left as it is when absent: a snapshot an
        // earlier release wrote holds none, and defaulting it would name
        // every record of the board the owner's. The absence keeps the
        // snapshot from counting as unchanged (it is rebuilt once) and
        // the delivery from restoring an actor (change pulse-spoken-name).
      }
    }
  }
}

/**
 * The snapshot on disk when it can serve as the previous one: it parses,
 * its schema, store and device are this machine's, and every field has
 * its shape; `null` otherwise. A snapshot of schema 1 (2.2.0 and the
 * builds before the session blocks of design D11) is none: the next
 * rebuild is a baseline and replaces it. Only a regular file of at most
 * {@link PULSE_SNAPSHOT_MAX_BYTES} is read, with no link followed. Every
 * block of work lines is returned with a `text`: the one the file holds,
 * or `null` when it holds none (2.4.0).
 */
export function readPulseSnapshot(store: StoreHandle): PulseSnapshot | null {
  // Only a regular file under the cap, opened without following a link or
  // waiting: a FIFO, a link or a flood at its place is no snapshot.
  const text = readOwnRegularFile(pulseSnapshotPath(store), PULSE_SNAPSHOT_MAX_BYTES, {
    whole: true,
  });
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    !isRecord(parsed) ||
    parsed["schema"] !== PULSE_SNAPSHOT_SCHEMA ||
    parsed["store_id"] !== store.storeId ||
    parsed["device"] !== store.device ||
    !isDate(parsed["built_at"]) ||
    !isString(parsed["language"]) ||
    !isNullableDate(parsed["last_change_at"]) ||
    !isNullableDate(parsed["next_change_at"]) ||
    !isRecord(parsed["source"]) ||
    !Object.values(parsed["source"]).every(isSnapshotSource) ||
    !isSnapshotCounts(parsed["counts"]) ||
    !Array.isArray(parsed["groups"]) ||
    !parsed["groups"].every(isSnapshotGroup) ||
    typeof parsed["language_seeded"] !== "boolean" ||
    typeof parsed["notice"] !== "boolean" ||
    !isNullableString(parsed["generation"]) ||
    !(parsed["project_order"] === undefined || isStringList(parsed["project_order"])) ||
    !(parsed["settings_applied"] === undefined || isStringList(parsed["settings_applied"])) ||
    !(parsed["fixed_words"] === undefined || isString(parsed["fixed_words"])) ||
    !(parsed["projects"] === undefined || isSnapshotProjects(parsed["projects"]))
  ) {
    return null;
  }
  withBlockText(parsed);
  return parsed as unknown as PulseSnapshot;
}

/**
 * The index of spellings beside the snapshot: what the last successful
 * rebuild wrote, for this store; the empty index when there is none (a
 * build that wrote none, a file that does not parse or is another
 * store's). Never throws: an empty index answers "no item" until the
 * next rebuild replaces the file.
 */
export function readPulseIndex(store: StoreHandle): SpellingIndex {
  const file = readIndexFile(store);
  return file === null ? EMPTY_INDEX : { items: file.items, spellings: file.spellings };
}

/** The index file beside the snapshot when it parses and is this store's; `null` otherwise. */
function readIndexFile(store: StoreHandle): PulseIndexFile | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(pulseIndexPath(store), "utf8"));
  } catch {
    return null;
  }
  return isIndexFile(parsed, store) ? parsed : null;
}

/**
 * The index the prompt hook resolves the spellings of `snapshot` against
 * (design D5.3): the index file beside it when the file is this store's
 * and carries the snapshot's generation stamp, so the two were written by
 * one rebuild; otherwise the index of the snapshot's own items, archived
 * items aside ({@link snapshotSpellingIndex}). A snapshot paired with the
 * index of another rebuild (a reader between the two replacements, a
 * failed write between them, a snapshot folded in memory, a build before
 * the stamp) therefore never names an item it does not hold as archived,
 * nor misses one it holds. Never throws.
 */
export function pulseReplyIndex(store: StoreHandle, snapshot: PulseSnapshot): SpellingIndex {
  return pulseSnapshotIndex(store, snapshot) ?? snapshotSpellingIndex(snapshot);
}

/**
 * The index file beside `snapshot` when it is this store's and carries
 * the snapshot's generation, so one rebuild wrote both; `null` otherwise.
 * Never throws.
 */
export function pulseSnapshotIndex(
  store: StoreHandle,
  snapshot: PulseSnapshot,
): SpellingIndex | null {
  const file = snapshot.generation === null ? null : readIndexFile(store);
  return file !== null && file.generation === snapshot.generation
    ? { items: file.items, spellings: file.spellings }
    : null;
}

/**
 * An item's recent changes as the snapshot holds them (design D15): the
 * writer's own sentence as it was written; the product's sentence, where
 * the record marks its sentence as the product's template, as this
 * release writes it (the template of its op, or of the owner's mark of a
 * notice seen), whatever language an earlier release stored it in; or the
 * fixed sentence of its op where the record carries none (a 2.2.0 record,
 * a renumber, a rename, an adoption), so every machine shows the same
 * list and every fixed sentence is English. A raise or a change of an
 * item with no sentence was made by a record of 2.2.0 (every such record
 * of this release carries one), which an agent or the owner may have
 * written: its sentence names neither.
 */
function diffOf(diff: ReadonlyArray<FoldedDiffEntry>): SnapshotDiffEntry[] {
  return diff.map((entry) => ({
    id: entry.id,
    at: isoOf(entry.at),
    op: entry.op,
    ...entrySentence(entry),
    spoken_text: oneLineOrNull(entry.spoken_text),
    // The tag the writing agent stated (change pulse-writing-language).
    language: entry.language,
    // Where the sentence came from, decided where the record's sentence
    // was read (change pulse-spoken-ear): the product's template when the
    // record carried none or marked it so, its writer's own otherwise.
    fixed: entry.fixed,
    // The record's own authority, as it was written: the actor of a
    // change a queue an earlier release wrote is restored from it (change
    // pulse-spoken-name).
    authority: entry.authority,
    // The semantic marker of the record (change pulse-silence): the close
    // the owner's mark of a notice seen made stays marked here, so a
    // queue an earlier release wrote can keep the silence too.
    via: entry.via,
    // The answer and the reopen reason the record's body held, carried
    // into the change document by the entry's id (change
    // pulse-whole-item). A snapshot of an earlier release holds neither;
    // a reader of this release takes their absence as `null`.
    answer: entry.answer ?? null,
    reason: entry.reason ?? null,
  }));
}

/**
 * The sentence an entry of an item's recent changes shows (design D15,
 * change pulse-sentence-key): its writer's own as it was written, with no
 * key; or the fixed sentence of the key the fold's choice names
 * ({@link pulseEntrySentenceKey}), rendered from the one table of
 * sentences, with its key and its values.
 */
function entrySentence(entry: Pick<FoldedDiffEntry, "op" | "text" | "fixed" | "via">): {
  readonly text: string;
  readonly sentence_key: PulseSentenceKey | null;
  readonly sentence_values: PulseSentenceValues | null;
} {
  const key = pulseEntrySentenceKey(entry);
  // A key is never null for a record that carries no sentence.
  if (key === null)
    return { text: pulseOneLine(entry.text!), sentence_key: null, sentence_values: null };
  const fixed = pulseSentenced(key);
  return { ...fixed, text: pulseOneLine(fixed.text) };
}

/** `text` of a one-line field, `null` kept: a line break a record holds is collapsed (the board's one rule). */
const oneLineOrNull = (text: string | null): string | null =>
  text === null ? null : pulseOneLine(text);

/** Work lines as the snapshot holds them: each one line (the board's one rule). */
const oneLineLines = (lines: SnapshotLines): SnapshotLines => ({
  now: oneLineOrNull(lines.now),
  recent: lines.recent.map(pulseOneLine),
  next: lines.next.map(pulseOneLine),
});

/**
 * `replaced_by` (change pulse-notices, design D9.2): the token of the
 * item that replaced it while a replacement is its winning close, else
 * `null`. The successor is looked up among the items of the same fold.
 */
function snapshotItem(item: FoldedItem, items: ReadonlyMap<string, FoldedItem>): SnapshotItem {
  return {
    replaced_by: item.replacedBy === null ? null : (items.get(item.replacedBy)?.number ?? null),
    replaces: snapshotReplaces(item.replaces),
    id: item.id,
    number: item.number,
    diff: diffOf(item.diff),
    former_numbers: item.formerNumbers,
    displaced: item.displaced,
    was: item.was,
    was_until: item.wasUntil === null ? null : isoOf(item.wasUntil),
    kind: item.fields.kind,
    state: item.state,
    round: item.round,
    waiting: item.fields.waiting,
    // One-line fields: a line break a record already holds is collapsed,
    // so no text of an item stands on a line of its own wherever it is shown.
    meanwhile: oneLineOrNull(item.fields.meanwhile),
    deadline: item.fields.deadline,
    summary: pulseOneLine(item.fields.summary),
    details: item.fields.details,
    agent: item.agent,
    device: item.device,
    raised_at: isoOf(item.raisedAt),
    updated_at: isoOf(item.updatedAt),
    updated_device: item.updatedDevice,
    session: item.session,
    notice_changed_at: isoOf(item.noticeChangedAt),
    stale: item.stale,
    answers: item.answers
      .filter((a) => a.round === item.round)
      .map((a) => ({ round: a.round, text: a.text, authority: a.authority, at: isoOf(a.at) })),
    closed_at: item.close === null ? null : isoOf(item.close.at),
    keep_until: item.close?.keepUntil ?? null,
    checkpoint: item.close?.checkpoint ?? null,
  };
}

/** The snapshot document of a fold. */
function buildSnapshot(
  fold: PulseFold,
  meta: {
    readonly storeId: string;
    readonly device: string;
    readonly generation: string | null;
    readonly now: number;
    readonly lastChangeAt: string | null;
    readonly source: Readonly<Record<string, SnapshotSource>>;
    /** The owner's order of the projects, `null` when none is set (change pulse-project-order). */
    readonly order: ReadonlyArray<string> | null;
    /** The display names in force by project key (change pulse-project-names, D6). */
    readonly names: ReadonlyMap<string, string>;
    /** The shared settings the build applied (D6 "Upgrade"). */
    readonly settingsApplied: ReadonlyArray<string>;
  },
): PulseSnapshot {
  const groups: SnapshotGroup[] = [];
  const counts = { groups: 0, open: 0, answered: 0, blocked: 0, stale: 0, closed: 0 };
  for (const group of fold.groups.values()) {
    if (group.sessions.length === 0 && group.items.length === 0) continue;
    const items = group.items.map((item) => snapshotItem(item, fold.items));
    for (const item of items) {
      if (item.state === "open") counts.open += 1;
      if (item.state === "answered") counts.answered += 1;
      if ((item.state === "open" || item.state === "answered") && item.waiting === "blocked")
        counts.blocked += 1;
      if (item.stale) counts.stale += 1;
      if (item.closed_at !== null) counts.closed += 1;
    }
    groups.push({
      project: group.project,
      id: group.id,
      kind: group.kind,
      name: oneLineOrNull(group.name),
      // A project's display name by its key; an old group and outside projects have none.
      display_name: group.kind === "project" ? (meta.names.get(group.project) ?? null) : null,
      letters: group.letters,
      sessions: group.sessions.slice(0, PULSE_SESSIONS_SHOWN).map((b) => ({
        label: b.label,
        tag: b.tag,
        agent: b.agent,
        session: b.session,
        lines: oneLineLines(b.lines),
        text: oneLineOrNull(b.text),
        spoken_text: oneLineOrNull(b.spoken_text),
        language: b.language,
        at: isoOf(b.at),
        device: b.device,
      })),
      // The blocks not shown that are sessions: the one block of the lines
      // 2.2.0 wrote names none, so it is never counted (design D11).
      more_sessions: group.sessions.slice(PULSE_SESSIONS_SHOWN).filter((b) => b.session !== null)
        .length,
      open_by_agent: group.openByAgent,
      items,
    });
  }
  counts.groups = groups.length;
  const order = meta.order === null ? [] : knownProjectOrder(fold, meta.order);
  return {
    schema: PULSE_SNAPSHOT_SCHEMA,
    store_id: meta.storeId,
    device: meta.device,
    built_at: isoOf(meta.now),
    generation: meta.generation,
    // Constants kept for a reader of an earlier release, which refuses a
    // snapshot without them (change pulse-writing-language): the board
    // has no language, and nothing seeds one.
    language: PULSE_FIXED_LANGUAGE,
    language_seeded: false,
    notice: fold.notice,
    last_change_at: meta.lastChangeAt,
    next_change_at: fold.nextChangeAt === null ? null : isoOf(fold.nextChangeAt),
    source: meta.source,
    counts,
    ...(order.length > 0 ? { project_order: order } : {}),
    settings_applied: meta.settingsApplied,
    fixed_words: PULSE_FIXED_LANGUAGE,
    // The project state the change command's project changes are taken
    // from (change pulse-causal-scope), empty projects included.
    projects: snapshotProjects(fold),
    groups: orderPulseGroups(groups, order),
  };
}

// ---------------------------------------------------------------------------
// The diff (design D7)
// ---------------------------------------------------------------------------

const EDITABLE: ReadonlyArray<keyof SnapshotItem> = [
  "kind",
  "summary",
  "details",
  "waiting",
  "meanwhile",
  "deadline",
];

const answerKey = (a: { readonly at: string; readonly text: string }): string =>
  `${a.at}\u0000${a.text}`;

/** Whether the item's current round holds an owner answer `was` did not show. */
function newOwnerAnswer(was: SnapshotItem, item: SnapshotItem): boolean {
  const shown = new Set(was.answers.filter((a) => a.authority === "human").map(answerKey));
  return item.answers.some((a) => a.authority === "human" && !shown.has(answerKey(a)));
}

/** The letters of a token as the page shows it; "" for a 2.2.0 number. */
const lettersOf = (token: string): string => /^([a-z0-9]*[a-z])[1-9][0-9]*$/.exec(token)?.[1] ?? "";

/** The number of a token as the page shows it, its letters aside; the whole of a 2.2.0 number. */
const numberOf = (token: string): string => token.slice(lettersOf(token).length);

/** The newest entry of `op` in an item's recent changes, or `null` (design D15). */
const newestDiffEntry = <E extends { readonly op: string }>(
  diff: ReadonlyArray<E>,
  op: string,
): E | null => diff.findLast((entry) => entry.op === op) ?? null;

/**
 * The ops of an item's recent changes that a record of a project makes in
 * every item it touches (change pulse-causal-scope): a rename of letters,
 * an adoption. Such an entry stays in the item's recent changes and on the
 * page, and is never a change of the item.
 */
const PROJECT_OPS: ReadonlySet<string> = new Set(["renamed", "adopted"]);

/**
 * The ops a first sight of an item does not report (change
 * pulse-causal-scope): a record of a project, a renumber, the board's own
 * repair of a collision, a move, where the owner put an item this
 * machine never showed, and an archive of an earlier round. An item new
 * to this machine is reported by its newest own change of another op:
 * its own words, never its placement or the board's housekeeping. The
 * fold's `firstSight` keeps the newest such change by the same rule.
 */
const NOT_FIRST_SIGHT: ReadonlySet<string> = PULSE_NOT_FIRST_SIGHT_OPS;

const isOver = (item: { readonly state: string }): boolean =>
  item.state === "done" || item.state === "withdrawn";

/**
 * Whether an edit of this step made the item the successor of a notice
 * it did not replace before (change pulse-causal-scope): an edit may
 * replace and set no field, and the predecessor's end is told by the
 * successor's change, so that edit is the successor's `edited` change.
 * It takes a new `edited` entry: a replacement that came to hold with no
 * edit of this step (a claim a sync settled) is no record of this item
 * here. A snapshot of a release that wrote no `replaces` tells nothing.
 */
function replacedByEdit(was: SnapshotItem, item: SnapshotItem): boolean {
  if (was.replaces === undefined || item.replaces === undefined) return false;
  const held = new Set(was.replaces.map((r) => r.item));
  if (!item.replaces.some((r) => !held.has(r.item))) return false;
  const shown = new Set(was.diff.map((entry) => entry.id));
  return item.diff.some((entry) => entry.op === "edited" && !shown.has(entry.id));
}

/**
 * What {@link itemOps} answers: the ops that hold for an item in one
 * step, in the order of precedence, or none and why.
 */
interface ItemOps {
  readonly ops: ReadonlyArray<PulseChangeOp>;
  /** Whether the step ended the item: its end is told, whatever else holds. */
  readonly ended: boolean;
  readonly leftOut: LeftOutReason | null;
}

const noOps = (leftOut: LeftOutReason | null): ItemOps => ({ ops: [], ended: false, leftOut });

/**
 * The ops that hold for an item the previous snapshot held too, in the
 * order of precedence, with the reason a change it would have made by
 * another's cause was left out (change pulse-causal-scope). An item makes
 * at most one change in a step; when two records of it land in one step
 * (a sync, or a write and the renumber the board owes after it), the
 * change is chosen from this table by {@link itemChanges}:
 *
 * | Rank | Op | Holds when | Voice |
 * |---|---|---|---|
 * | 1 | `closed`, `withdrawn` | the item is over and the step ended it (its state, or its round, changed) | the writer's: an agent's spoken, the owner's and a mark seen silent |
 * | 2 | `reopened` | its round rose | an agent's spoken, the owner's silent |
 * | 3 | `answered` | its round holds an owner answer the previous one did not show | a relayed answer spoken, the owner's silent |
 * | 4 | `edited` | an editable field differs, or an edit of the step replaced a notice ({@link replacedByEdit}) | always spoken (an agent's words; a 2.2.0 edit its summary) |
 * | 5 | `moved` | a move entry is new | always silent (the owner's placement) |
 * | 6 | `renumbered` | its number changed while it is live | always silent (the board's repair) |
 *
 * Rank 1 wins outright: no ask stands on an item that is over, so an
 * agent's words in the same step are not told after its end. Below it,
 * from the records of the item's live round (after its newest close or
 * withdrawal), every record of an op counted, the first op of the table
 * with a spoken record wins, with its newest spoken record; when none is
 * spoken, the newest record of the first op of the table. So a silent op (a renumber, a move, the
 * owner's own reopen or answer, which the owner needs no voice to know)
 * never hides an agent's words that landed in the same step: the change
 * carries the spoken record's op, id, text and spoken text, and the
 * token the item holds now with the token it held before.
 *
 * Not ops of the item, never told for it: a close its successor made (a
 * notice replaced: the successor's change), a renumber of an item that is
 * over, a stale mark (its agent's silence in the group, told once for the
 * group by {@link projectChanges}), a rename of its project's letters and
 * an adoption of its 2.2.0 group (each its project's one change).
 */
function itemOps(was: SnapshotItem, item: SnapshotItem): ItemOps {
  if (isOver(item) && (item.state !== was.state || item.round > was.round)) {
    // A notice its successor ended: the successor's record names it, not this item.
    if (item.state === "withdrawn" && (item.replaced_by ?? null) !== null)
      return noOps("replacement");
    return { ops: [item.state === "done" ? "closed" : "withdrawn"], ended: true, leftOut: null };
  }
  const ops: PulseChangeOp[] = [];
  if (item.round > was.round) ops.push("reopened");
  if (newOwnerAnswer(was, item)) ops.push("answered");
  if (EDITABLE.some((field) => item[field] !== was[field]) || replacedByEdit(was, item))
    ops.push("edited");
  const moved = newestDiffEntry(item.diff, "moved");
  if (moved !== null && !was.diff.some((entry) => entry.id === moved.id)) ops.push("moved");
  const renumbered = numberOf(item.number) !== numberOf(was.number);
  if (renumbered && !isOver(item)) ops.push("renumbered");
  if (ops.length > 0) return { ops, ended: false, leftOut: null };
  if (renumbered) return noOps("ended-renumber");
  if (item.stale && !was.stale) return noOps("stale");
  if (item.number !== was.number) return noOps("letters");
  const adopted = newestDiffEntry(item.diff, "adopted");
  if (adopted !== null && !was.diff.some((entry) => entry.id === adopted.id))
    return noOps("adoption");
  return noOps(null);
}

/** Whether a voice says the change an entry of an item's recent changes makes. */
function entrySpoken(entry: SnapshotDiffEntry, summary: string): boolean {
  // A renumber is the board's own repair: never spoken (change pulse-causal-scope).
  if (entry.op === "renumbered") return false;
  return (
    spokenOfChange(
      {
        text: entry.text,
        spoken_text: entry.spoken_text ?? null,
        fixed: entry.fixed ?? false,
        via: entry.via ?? null,
        actor: entry.authority === "human" ? "owner" : "agent",
      },
      summary,
    ).spoken !== null
  );
}

/** One change of an item: its op, its tokens, and the record that made it (design D15). */
interface ItemChange {
  readonly op: PulseChangeOp;
  readonly token: string;
  readonly previousToken: string | null;
  /** The record's id. */
  readonly id: string | null;
  readonly at: string;
  readonly text: string;
  /** The key of the fixed sentence `text` is, `null` for its writer's own (change pulse-sentence-key). */
  readonly sentenceKey: string | null;
  readonly sentenceValues: PulseSentenceValues | null;
  readonly spoken_text: string | null;
  /** The tag the writing agent stated (change pulse-writing-language); `null` when none. */
  readonly language: string | null;
  readonly fixed: boolean;
  /** The semantic marker of the record (change pulse-silence), when its entry holds one. */
  readonly via: "seen" | null;
  /** The item's details, as the snapshot item holds them (change pulse-whole-item). */
  readonly details: string | null;
  /** The editable fields the edit changed (change pulse-whole-item); `null` where not computable. */
  readonly changed: ReadonlyArray<string> | null;
  /** The answer the record holds (change pulse-whole-item); `null` where it holds none. */
  readonly answer: string | null;
  /** The reason the record holds (change pulse-whole-item); `null` where it holds none. */
  readonly reason: string | null;
}

/**
 * The change of an item on the new board (design D7, D15; change
 * pulse-causal-scope), at most one, with the id, time and text of one
 * entry of the item's recent changes as the board's JSON holds it, so no
 * change pairs a record with the time or the sentence of another; and the
 * reason a change was left out, when one was:
 *
 *  - an item the previous snapshot did not hold (new to this machine, or
 *    back after its retention) is one change, its newest own entry that
 *    is no placement (no move, no renumber) and no archive, with that entry's op
 *    (`raised` when the raise is the newest), `firstSight` (the fold's,
 *    kept apart from the ten) when the ten hold none, unless the item is
 *    already closed or withdrawn: then it makes none;
 *  - an item it held is one change, chosen from the ops {@link itemOps}
 *    names by its table: an end of the item outright, else the first op
 *    whose record of this step is spoken, else the first op; with that
 *    record's entry. When no entry of this step is left in the ten, the
 *    newest entry of the first op, else of an op of the item's own,
 *    stands for the change with its own op.
 */
function itemChanges(
  was: SnapshotItem | undefined,
  item: SnapshotItem,
  firstSight: SnapshotDiffEntry | null = null,
): { readonly changes: ItemChange[]; readonly leftOut: LeftOutReason | null } {
  // The newest entry of the item's own, never one a project's record wrote.
  const newestOwn = item.diff.findLast((entry) => !PROJECT_OPS.has(entry.op));
  // The editable fields the edit changed, in the editable set's order
  // (change pulse-whole-item): an `edited` change of an item the previous
  // snapshot did not hold has no previous values, and reports `null`.
  const changedOf = (op: PulseChangeOp): ReadonlyArray<string> | null => {
    if (op !== "edited" || was === undefined) return null;
    const changed = EDITABLE.filter((field) => item[field] !== was[field]);
    // Nothing editable differs (a fallback entry of another op stands for
    // an `edited` change of an edit that left the ten and undid itself):
    // not known rather than an empty list, which the contract forbids.
    return changed.length === 0 ? null : changed;
  };
  const whole = (entry: SnapshotDiffEntry, previousToken: string | null): ItemChange => ({
    op: entry.op,
    token: item.number,
    previousToken,
    id: entry.id,
    at: entry.at,
    text: entry.text,
    // The snapshot this rebuild built holds the key of every entry.
    sentenceKey: entry.sentence_key ?? null,
    sentenceValues: entry.sentence_values ?? null,
    spoken_text: entry.spoken_text ?? null,
    language: entry.language ?? null,
    fixed: entry.fixed ?? false,
    via: entry.via ?? null,
    details: item.details,
    changed: changedOf(entry.op),
    answer: entry.answer ?? null,
    reason: entry.reason ?? null,
  });
  if (was === undefined) {
    // First seen already over: arrived by sync, or back from retention, closed.
    if (isOver(item)) return { changes: [], leftOut: "first-seen-ended" };
    // Its newest change that is no placement, also when more moves than
    // the ten hold came after it (the fold keeps it apart from the ten).
    const first =
      item.diff.findLast((entry) => !NOT_FIRST_SIGHT.has(entry.op)) ?? firstSight ?? newestOwn;
    return { changes: first === undefined ? [] : [whole(first, null)], leftOut: null };
  }
  const { ops, ended, leftOut } = itemOps(was, item);
  if (ops.length === 0) return { changes: [], leftOut };
  const previousToken = was.number === item.number ? null : was.number;
  // The entries of each op that the previous snapshot did not hold, the
  // newest first: the records of this step that made it. An op that holds
  // with no such entry (a field a reopen set, an entry that left the ten)
  // has no record of its own here to choose. Every entry of an op is a
  // candidate, so a silent entry of an op (the owner's answer) never
  // hides a spoken one of the same op (an answer an agent relayed). An
  // item the step did not end is told from its live round only: the
  // entries after its newest close or withdrawal, so the words of a round
  // the step closed are not brought back by a later reopen.
  const shown = new Set(was.diff.map((entry) => entry.id));
  const lastEnd = item.diff.findLastIndex((e) => e.op === "closed" || e.op === "withdrawn");
  const told = ended || lastEnd < 0 ? item.diff : item.diff.slice(lastEnd + 1);
  const candidates = ops.flatMap((op) =>
    told.filter((e) => e.op === op && !shown.has(e.id)).toReversed(),
  );
  const chosen = ended
    ? candidates[0]
    : (candidates.find((entry) => entrySpoken(entry, item.summary)) ?? candidates[0]);
  // No entry of this step stands for any op (all left the ten): the
  // newest entry of the first op, else the item's newest own entry.
  const entry = chosen ?? newestDiffEntry(item.diff, ops[0]!) ?? newestOwn;
  return { changes: entry === undefined ? [] : [whole(entry, previousToken)], leftOut: null };
}

const sameLines = (a: SnapshotLines, b: SnapshotLines): boolean =>
  a.now === b.now &&
  a.recent.length === b.recent.length &&
  a.recent.every((line, i) => line === b.recent[i]) &&
  a.next.length === b.next.length &&
  a.next.every((line, i) => line === b.next[i]);

/** A block of work lines of a group, by its session (none for the lines 2.2.0 wrote). */
const blockKey = (project: string, session: string | null): string =>
  `${project}\u0000${session ?? ""}`;

/**
 * The changes from `previous` to `next`, the snapshot of `fold`: per item
 * the one of {@link itemChanges} (design D7, D15), one per group whose
 * work lines differ, and the project changes of {@link projectChanges}
 * (change pulse-causal-scope); with the item changes it left out because
 * another cause made them or the item was over, by reason. `at` is the
 * clock of the record that made the change, or, for a change no record
 * made (a passed retention, a stale mark), the instant it took effect,
 * never later than `now`.
 */
function diffPulse(
  previous: PulseSnapshot,
  next: PulseSnapshot,
  fold: PulseFold,
  context: {
    readonly device: string;
    readonly now: number;
    /** The display names in force in this rebuild, by project key (change pulse-project-names). */
    readonly names: ReadonlyMap<string, string>;
  },
): { readonly changes: PulseChanges; readonly leftOut: LeftOut } {
  const leftOut: LeftOut = {};
  // A project's display name; a 2.2.0 group and outside projects have none.
  const nameOf = (project: string): string | null =>
    fold.projects.has(project) ? (context.names.get(project) ?? null) : null;
  // What a voice says for a group (change pulse-spoken-name, change
  // pulse-spoken-ear): the same label the page shows for it, through the
  // one label function — a project's display name when one is set, else
  // the group's own name, which for a project is its label and for a
  // 2.2.0 group its key.
  const groupNames = new Map(next.groups.map((g) => [g.project, g.name]));
  const strings = PULSE_STRINGS;
  // A group whose last item left the board (archived, withdrawn) holds no
  // group here: its own name still comes from the fold, so the change
  // that emptied it says what the page showed for it (change
  // pulse-spoken-name).
  const spokenOf = (project: string): string =>
    pulseGroupLabel(
      project,
      strings,
      nameOf(project) ?? groupNames.get(project) ?? fold.groups.get(project)?.name ?? null,
    );
  // Who made the change (change pulse-spoken-name): the record's own
  // authority, `owner` for the owner's verb or the page's mark, `agent`
  // for the tool's write (an answer an agent relayed included).
  const actorOf = (authority: PulseAuthority | undefined): PulseChangeActor =>
    authority === "human" ? "owner" : "agent";
  const origin = (device: string | null): PulseChangeOrigin => {
    if (device === null) return "time";
    return device === context.device ? "local" : "sync";
  };
  const before = new Map<string, { readonly item: SnapshotItem; readonly project: string }>();
  for (const group of previous.groups) {
    for (const item of group.items) before.set(item.id, { item, project: group.project });
  }
  const changes: PulseItemChange[] = [];
  const onBoard = new Set<string>();
  for (const group of next.groups) {
    for (const item of group.items) {
      onBoard.add(item.id);
      const was = before.get(item.id)?.item;
      const folded = fold.items.get(item.id);
      // The fold's entry of a record a change carries: one of the ten, or
      // the first sight kept apart from them.
      const entryOf = (id: string): FoldedDiffEntry | undefined =>
        folded?.diff.find((entry) => entry.id === id) ??
        (folded?.firstSight?.id === id ? folded.firstSight : undefined);
      // The device of the record a change carries is its origin; a stale mark has no record.
      const originOf = (id: string | null): PulseChangeOrigin =>
        id === null ? "time" : origin(entryOf(id)?.device ?? item.updated_device);
      // The authority of the record a change carries, as its actor: a
      // stale mark has no record, and so is the product's.
      const actorChangeOf = (id: string | null): PulseChangeActor =>
        id === null ? "product" : actorOf(entryOf(id)?.authority);
      // What a voice says (change pulse-spoken-ear, change
      // pulse-writing-language), by the one rule the queues an earlier
      // release wrote take too ({@link spokenOfChange}): the writer's
      // sentence; for a fixed sentence never the sentence, only the
      // summary's first sentence of a change an agent made; silence for
      // the close the owner's mark of a notice seen made.
      // A renumber is the board's own repair of a collision: the page and
      // a text feed show the new token, no voice says it (change
      // pulse-causal-scope).
      const voiceOf = (change: ItemChange): ReturnType<typeof spokenOfChange> => {
        const voice = spokenOfChange({ ...change, actor: actorChangeOf(change.id) }, item.summary);
        return change.op === "renumbered"
          ? { ...voice, spoken: null, spoken_summary: null }
          : voice;
      };
      const firstSight =
        was === undefined && folded?.firstSight != null ? diffOf([folded.firstSight])[0]! : null;
      const made = itemChanges(was, item, firstSight);
      if (made.leftOut !== null) leaveOut(leftOut, made.leftOut);
      for (const change of made.changes) {
        changes.push({
          op: change.op,
          ...voiceOf(change),
          token: change.token,
          previous_token: change.previousToken,
          item: item.id,
          kind: item.kind,
          project: group.project,
          project_name: nameOf(group.project),
          project_spoken_name: spokenOf(group.project),
          actor: actorChangeOf(change.id),
          summary: item.summary,
          waiting: item.waiting,
          state: item.state,
          origin: originOf(change.id),
          at: change.at,
          id: change.id,
          text: change.text,
          sentence_key: change.sentenceKey,
          sentence_values: change.sentenceValues,
          language: change.language,
          details: change.details,
          changed: change.changed,
          answer: change.answer,
          reason: change.reason,
        });
      }
    }
  }
  // An item that left the board is never a change (change
  // pulse-causal-scope): an archive is the board's housekeeping of an item
  // already closed or withdrawn, by its retention, by a reached checkpoint
  // or by an archive record from this machine or another, and the owner
  // need not learn it. The board, its counts and the item's own history
  // (its archive entry) show it; the trigger log counts it.
  for (const [id] of before) {
    if (onBoard.has(id)) continue;
    leaveOut(leftOut, fold.items.get(id)?.archivedByCheckpoint === true ? "checkpoint" : "archive");
  }
  // One change per block whose lines differ from the same block's before
  // (design D11): a session's block by its session, the 2.2.0 one apart.
  // Two blocks are "the same lines" by their lines only: a block whose
  // lines did not change makes no line change, whatever sentence either
  // snapshot holds (change pulse-spoken-text), so the first rebuild after
  // the upgrade reports none.
  const linesBefore = new Map(
    previous.groups.flatMap((g) =>
      g.sessions.map((b) => [blockKey(g.project, b.session), b.lines]),
    ),
  );
  const lineChanges: PulseLineChange[] = [];
  for (const group of next.groups) {
    for (const block of group.sessions) {
      const was = linesBefore.get(blockKey(group.project, block.session)) ?? EMPTY_LINES;
      if (sameLines(was, block.lines)) continue;
      lineChanges.push({
        project: group.project,
        project_name: nameOf(group.project),
        project_spoken_name: spokenOf(group.project),
        session: block.session,
        now: block.lines.now,
        recent: block.lines.recent,
        next: block.lines.next,
        // The sentence of the record that set the lines; a block the
        // snapshot on disk holds without one (2.4.0) is read as `null`.
        text: block.text ?? null,
        spoken_text: block.spoken_text ?? null,
        spoken: block.spoken_text ?? block.text ?? null,
        // The tag the agent stated with the write that set the lines.
        language: block.language ?? null,
        origin: origin(block.device),
        at: block.at,
      });
    }
  }
  const projects = projectChanges(previous, next, fold, {
    device: context.device,
    now: context.now,
    nameOf,
    spokenOf,
  });
  return {
    changes: { changes, line_changes: lineChanges, project_changes: projects },
    leftOut,
  };
}

/** `last_change_at` of a rebuild with changes: the later of the previous value and theirs. */
function latestChangeAt(previous: string | null, changes: PulseChanges): string | null {
  let latest = previous === null ? null : Date.parse(previous);
  for (const change of [...changes.changes, ...changes.line_changes, ...changes.project_changes]) {
    const ms = Date.parse(change.at);
    if (latest === null || ms > latest) latest = ms;
  }
  return latest === null ? null : isoOf(latest);
}

// ---------------------------------------------------------------------------
// The refresh (design D5)
// ---------------------------------------------------------------------------

/** The stream of the shared settings: the view writer role, the project order and names. */
const SETTINGS_STREAM = "settings";

/**
 * The shards the cheap check watches (design D10.3): the `pulse` shards
 * of `shared`, and the `settings` shards beside them, which carry the
 * view writer role and the project order and names; `null` when they cannot be
 * listed.
 */
function boardShards(store: StoreHandle): ShardEntry[] | null {
  try {
    const shared = partitionDir(store.root, "shared");
    return [
      ...listShards(shared, { stream: PULSE_STREAM }),
      ...listShards(shared, { stream: SETTINGS_STREAM }),
    ];
  } catch {
    return null;
  }
}

const sourceKey = (shard: ShardEntry): string => `shared/${shard.rel}`;

/**
 * The shared settings a build of this release applies (change
 * pulse-project-names, design D6 "Upgrade"): a snapshot whose
 * `settings_applied` lacks one was built by a release that did not apply
 * it, and is rebuilt once whatever its stamps.
 */
export const PULSE_SETTINGS_APPLIED: ReadonlyArray<string> = Object.freeze([
  // The key of the board language an earlier release applied (change
  // pulse-writing-language): no setting now, it stays in the list so a
  // snapshot this release builds is not rebuilt by an earlier release
  // still running on the machine, and the reverse.
  "pulse.language",
  SETTING_PULSE_PROJECT_ORDER,
  SETTING_PULSE_PROJECT_NAMES,
]);

/** Whether `disk` was built applying every setting this release applies. */
const appliesAll = (disk: PulseSnapshot): boolean =>
  PULSE_SETTINGS_APPLIED.every((key) => disk.settings_applied?.includes(key) === true);

/** Step 1: whether the snapshot on disk still shows the board at `now`. */
function unchanged(store: StoreHandle, disk: PulseSnapshot, now: number): boolean {
  if (!appliesAll(disk)) return false;
  // A snapshot an earlier release built holds its fixed sentences in the
  // language of its time, and its page shows them: it is rebuilt once,
  // with the old snapshot as the diff baseline, so no change replays.
  if (disk.fixed_words !== PULSE_FIXED_LANGUAGE) return false;
  // A diff entry without its authority was written by a release before
  // the actor change: the metadata is rebuilt once, with the old
  // snapshot as the diff baseline, so no change replays and the entries
  // carry the authority again (change pulse-spoken-name).
  if (disk.groups.some((g) => g.items.some((i) => i.diff.some((e) => e.authority === undefined))))
    return false;
  if (disk.next_change_at !== null && Date.parse(disk.next_change_at) <= now) return false;
  const shards = boardShards(store);
  if (shards === null) return false;
  if (shards.length !== Object.keys(disk.source).length) return false;
  for (const shard of shards) {
    const seen = disk.source[sourceKey(shard)];
    if (seen === undefined || !seen.settled) return false;
    try {
      const stat = statSync(shard.path);
      if (
        stat.size !== seen.size ||
        stat.mtimeMs !== seen.mtime_ms ||
        stat.ctimeMs !== seen.ctime_ms
      )
        return false;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Whether `disk`, a snapshot read from `store`, still shows the board at
 * `now` (the cheap check a refresh starts with, read only): a reader that
 * finds something missing from it may take the absence as the board's
 * only when this holds.
 */
export function pulseSnapshotCurrent(
  store: StoreHandle,
  disk: PulseSnapshot,
  now: number,
): boolean {
  return unchanged(store, disk, now);
}

/** `source` with every settings shard stamped as not settled: the next cheap check reads them again. */
function unsettledSettings(
  source: Readonly<Record<string, SnapshotSource>>,
): Record<string, SnapshotSource> {
  return Object.fromEntries(
    Object.entries(source).map(([key, stamp]) => [
      key,
      key.startsWith(`shared/${SETTINGS_STREAM}/`) ? { ...stamp, settled: false } : stamp,
    ]),
  );
}

/** The stamps of the board and settings shards, taken before the read so no append slips between them. */
function shardStamps(store: StoreHandle, now: number): Record<string, SnapshotSource> {
  const source: Record<string, SnapshotSource> = {};
  for (const shard of boardShards(store) ?? []) {
    try {
      const stat = statSync(shard.path);
      source[sourceKey(shard)] = {
        size: stat.size,
        mtime_ms: stat.mtimeMs,
        ctime_ms: stat.ctimeMs,
        settled:
          shard.device === store.device ||
          (now - stat.mtimeMs >= PULSE_SETTLE_MS && now - stat.ctimeMs >= PULSE_SETTLE_MS),
      };
    } catch {
      // A shard that cannot be stated is left out: the next check sees it as added.
    }
  }
  return source;
}

/**
 * The records of the `settings` stream of `shared`, in fold order, or
 * `null` when a shard of it could not be read whole. No clock is
 * observed: the refresh appends no record and needs no clock tick, so it
 * never waits for the clock lock, whatever its budget (design D5). A
 * stream that cannot be listed throws, as it stops a render pass.
 */
export function readSettingsRecords(store: StoreHandle): ReadonlyArray<StoreRecord> | null {
  if (!store.partitions.has("shared")) return [];
  listShards(partitionDir(store.root, "shared"), { stream: SETTINGS_STREAM });
  const read = readStreamRecords(store.root, "shared", { stream: SETTINGS_STREAM });
  if (read.unreadable.length > 0) return null;
  return prepareRecords(read.records).records;
}

/**
 * Whether this machine holds the view writer role and so writes the
 * Markdown page (design D10.1): from the `settings` stream of `shared`
 * read whole, as the refresh reads it; `null` when that stream cannot be
 * read whole or listed. Throws only for a missing operation, by its name.
 */
export function pulseViewWriterRole(
  store: StoreHandle,
  view: Pick<PulseViewOperations, "viewWriterOf">,
): boolean | null {
  requireMembers("pulseViewWriterRole", view, ["viewWriterOf"]);
  try {
    const records = readSettingsRecords(store);
    return records === null ? null : view.viewWriterOf(records) === store.device;
  } catch (err) {
    rethrowMissingOperation(err);
    return null;
  }
}

interface BoardSettings {
  readonly viewWriter: boolean;
  /** Whether the `settings` stream was read whole: the role is known, not a caller's guess. */
  readonly whole: boolean;
  /** The owner's order of the projects, `null` when none is set or the stream was not read whole. */
  readonly order: ReadonlyArray<string> | null;
  /** The display names by project key; empty when none is set or the stream was not read whole. */
  readonly names: ReadonlyMap<string, string>;
}

/** The view writer role, the project order and names, from the `settings` stream of `shared`. */
function readSettings(store: StoreHandle, options: RefreshOptions): BoardSettings {
  const records = readSettingsRecords(store);
  // A caller that knows its role keeps it when the settings cannot be read whole.
  if (records === null)
    return {
      viewWriter: options.viewWriter ?? false,
      whole: false,
      order: null,
      names: new Map(),
    };
  return {
    viewWriter: options.viewWriter ?? options.view.viewWriterOf(records) === store.device,
    whole: true,
    order: pulseProjectOrderOf(records),
    names: pulseProjectNamesOf(records),
  };
}

/**
 * Whether the turn reminder is on (the setting `pulse.turn_reminder`,
 * change pulse-notices, design D11): from the `settings` stream of
 * `shared` read whole. On, the default, when the
 * stream cannot be read whole or listed. Never throws.
 */
export function pulseTurnReminderOn(store: StoreHandle): boolean {
  try {
    const records = readSettingsRecords(store);
    if (records !== null) {
      return settingValue(foldSettings(records), SETTING_PULSE_TURN_REMINDER) !== false;
    }
  } catch {
    // a stream that cannot be listed: the reminder stays on
  }
  return true;
}

/** A snapshot that is answered but not written: a fold made in memory. */
function inMemory(
  store: StoreHandle,
  fold: PulseFold,
  now: number,
  disk: PulseSnapshot | null,
): PulseSnapshot {
  return buildSnapshot(fold, {
    storeId: store.storeId,
    device: store.device,
    // Never written, so no index file was written with it.
    generation: null,
    now,
    lastChangeAt: disk?.last_change_at ?? newestAt(fold),
    source: {},
    ...settingsInForce(store, disk),
  });
}

/**
 * The display names of the snapshot on disk by project key: what a build
 * that cannot read the `settings` stream whole keeps (design D6).
 */
function namesOnDisk(disk: PulseSnapshot | null): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const group of disk?.groups ?? []) {
    if (group.kind === "project" && typeof group.display_name === "string") {
      names.set(group.project, group.display_name);
    }
  }
  return names;
}

/**
 * The owner's order of the projects and the display names for a snapshot
 * made in memory: from the `settings` stream read whole, else those of the
 * snapshot on disk. Never throws.
 */
function settingsInForce(
  store: StoreHandle,
  disk: PulseSnapshot | null,
): {
  readonly order: ReadonlyArray<string> | null;
  readonly names: ReadonlyMap<string, string>;
  readonly settingsApplied: ReadonlyArray<string>;
} {
  try {
    const records = readSettingsRecords(store);
    if (records !== null) {
      return {
        order: pulseProjectOrderOf(records),
        names: pulseProjectNamesOf(records),
        settingsApplied: PULSE_SETTINGS_APPLIED,
      };
    }
  } catch {
    // a stream that cannot be listed: the snapshot on disk names them
  }
  return {
    order: disk?.project_order ?? null,
    names: namesOnDisk(disk),
    settingsApplied: disk?.settings_applied ?? [],
  };
}

const newestAt = (fold: PulseFold): string | null =>
  fold.newest === null ? null : isoOf(recordMs(fold.newest));

/** Step 3's failure: a line in the device-local hook audit; never thrown. */
function noteWriteFailure(store: StoreHandle, target: string, path: string, err: unknown): void {
  try {
    appendAuditRecord(join(store.deviceStateDir, DEVICE_HOOK_AUDIT_DIR), {
      timestamp: new Date().toISOString(),
      actor: "pulse-board",
      action: "snapshot-write",
      target,
      ok: false,
      details: { path, error: err instanceof Error ? err.message : String(err) },
    });
  } catch {
    // best effort: the next entry point tries again
  }
}

/**
 * The change command's queue (design D7), after a written rebuild with
 * changes; the rebuild's index and snapshot carry a queue of the previous
 * build over.
 */
function queueChanges(
  store: StoreHandle,
  previous: PulseSnapshot,
  changes: PulseChanges,
  leftOut: LeftOut,
  now: number,
  options: RefreshOptions,
  earlier: { readonly index: SpellingIndex; readonly snapshot: PulseSnapshot },
): void {
  queuePulseChanges(store, {
    previousChangeAt: previous.last_change_at,
    changes,
    leftOut,
    now,
    earlier,
    launch: options.view.launch,
    host: options.view.host,
    ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
  });
}

/** The device-local note of a page a refresh left for later (its page lock stayed busy past its deadline, or its write failed). */
const PAGE_PENDING_FILE = "page-pending";

const pagePendingPath = (store: StoreHandle): string =>
  join(store.deviceStateDir, PULSE_STATE_DIR, PAGE_PENDING_FILE);

/**
 * The view writer's page (design D6), after a written rebuild with
 * changes: rendered under the page lock from the snapshot on disk then,
 * waiting for that lock only until `deadline`. The note goes only when
 * the page was written, or when a whole read of the settings (`roleKnown`)
 * says this machine does not write the view: a busy lock, a failed write
 * or an unknown role leaves the page as it was, so the note stays (and
 * is written), and the next refresh tries again.
 */
function renderPage(
  store: StoreHandle,
  viewWriter: boolean,
  roleKnown: boolean,
  options: RefreshOptions,
  deadline: Deadline,
): void {
  const outcome = options.view.refreshPage(store, {
    viewWriter,
    current: () => readPulseSnapshot(store),
    ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
    ...(options.viewTarget !== undefined ? { viewTarget: options.viewTarget } : {}),
    ...(deadline !== undefined ? { budgetMs: remaining(deadline) } : {}),
  });
  const settled = outcome === "page" || (outcome === "nothing" && roleKnown);
  try {
    if (settled) rmSync(pagePendingPath(store), { force: true });
    // A page that waits for long is noted once, so an idle watch writes nothing.
    else if (!existsSync(pagePendingPath(store))) atomicWriteText(pagePendingPath(store), "");
  } catch {
    // best effort: the next render pass looks at the page anyway
  }
}

/**
 * The page an earlier refresh left, when it did not get written since
 * (design D6). Skipped when nothing is left of the deadline.
 */
function writePendingPage(store: StoreHandle, options: RefreshOptions, deadline: Deadline): void {
  if (!existsSync(pagePendingPath(store))) return;
  if (remaining(deadline) === 0) return;
  const settings = readSettings(store, options);
  renderPage(store, settings.viewWriter, settings.whole, options, deadline);
}

/**
 * The queue check (design D5 step 5, D7): starts a dispatcher for a queue
 * nobody serves. The lock it may take waits until `deadline`.
 */
function checkQueue(
  store: StoreHandle,
  options: RefreshOptions,
  locked: boolean,
  deadline: Deadline,
): void {
  checkPulseQueue(store, {
    now: options.now(),
    locked,
    launch: options.view.launch,
    host: options.view.host,
    ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
    ...(deadline !== undefined ? { budgetMs: remaining(deadline) } : {}),
  });
}

/**
 * The deadline of a refresh with a budget: the clock of its entry plus
 * the budget (`undefined` without one). What is left of it is taken just
 * before each lock wait, so the waits of one call share the budget.
 */
type Deadline = number | undefined;

const remaining = (deadline: Deadline): number | undefined =>
  deadline === undefined ? undefined : Math.max(0, deadline - Date.now());

/**
 * Refresh the board's snapshot when a shard changed or a time-driven
 * change came (design D5). Appends no record; never fails the caller for
 * a snapshot it cannot write.
 */
export function refreshPulse(store: StoreHandle, options: RefreshOptions): RefreshResult {
  requirePulseViewOperations(options.view, "refreshPulse");
  const deadline = options.budgetMs === undefined ? undefined : Date.now() + options.budgetMs;
  const result = refreshBoard(store, options, deadline);
  // A rebuild with changes wrote the page or noted it as left; on any
  // other path a page an earlier refresh left is written now.
  if (!result.rebuilt || result.changes.changes.length === 0)
    writePendingPage(store, options, deadline);
  return result;
}

/** The refresh itself, before the page an earlier one left. */
function refreshBoard(
  store: StoreHandle,
  options: RefreshOptions,
  deadline: Deadline,
): RefreshResult {
  const disk = readPulseSnapshot(store);
  if (disk !== null && unchanged(store, disk, options.now())) {
    checkQueue(store, options, false, deadline);
    return { snapshot: disk, rebuilt: false, changes: NO_CHANGES, incomplete: [] };
  }
  try {
    return withLocalLock(
      join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_REFRESH_LOCK),
      () => rebuild(store, options, deadline),
      remaining(deadline),
    );
  } catch (err) {
    if (!(err instanceof LockBusyError)) throw err;
    if (options.budgetMs !== undefined) {
      // A caller with a budget (a hook) answers from the disk or not at
      // all: a fold of the whole stream has no deadline it could keep.
      const onDisk = readPulseSnapshot(store);
      if (onDisk === null) throw new PulseBoardBusyError();
      return { snapshot: onDisk, rebuilt: false, changes: NO_CHANGES, incomplete: [] };
    }
    const now = options.now();
    const read = readPulseRecords(store);
    const fold = foldPulse(read.records, { now });
    return {
      snapshot: inMemory(store, fold, now, readPulseSnapshot(store)),
      rebuilt: false,
      changes: NO_CHANGES,
      incomplete: read.unreadable,
      fold,
    };
  }
}

/** Steps 2 to 5, under the refresh lock. */
function rebuild(store: StoreHandle, options: RefreshOptions, deadline: Deadline): RefreshResult {
  const disk = readPulseSnapshot(store);
  const now = options.now();
  if (disk !== null && unchanged(store, disk, now)) {
    checkQueue(store, options, true, deadline);
    return { snapshot: disk, rebuilt: false, changes: NO_CHANGES, incomplete: [] };
  }
  const source = shardStamps(store, now);
  const read = readPulseRecords(store);
  const fold = foldPulse(read.records, { now });
  if (read.unreadable.length > 0) {
    return {
      snapshot: inMemory(store, fold, now, disk),
      rebuilt: false,
      changes: NO_CHANGES,
      incomplete: read.unreadable,
      fold,
    };
  }
  const settings = readSettings(store, options);
  // The index of spellings and its stamp, the digest of its content: the
  // snapshot carries the same stamp, so a reader pairs the two only when
  // one rebuild wrote both.
  const spellings = buildSpellingIndex(fold);
  const generation = sha256Hex(JSON.stringify(spellings));
  // Settings that cannot be read whole keep the order and names of the
  // snapshot on disk, and their shards are stamped as not settled, so the next
  // entry point reads them again instead of trusting this build.
  const built = buildSnapshot(fold, {
    storeId: store.storeId,
    device: store.device,
    generation,
    now,
    lastChangeAt: disk === null ? newestAt(fold) : disk.last_change_at,
    source: settings.whole ? source : unsettledSettings(source),
    order: settings.whole ? settings.order : (disk?.project_order ?? null),
    names: settings.whole ? settings.names : namesOnDisk(disk),
    // A build that cannot read the settings whole applied only what the
    // snapshot on disk did; its settings shards are not settled anyway.
    settingsApplied: settings.whole ? PULSE_SETTINGS_APPLIED : (disk?.settings_applied ?? []),
  });
  const diffed =
    disk === null
      ? { changes: NO_CHANGES, leftOut: {} }
      : diffPulse(disk, built, fold, {
          device: store.device,
          now,
          names: settings.whole ? settings.names : namesOnDisk(disk),
        });
  const changes = diffed.changes;
  const changed =
    changes.changes.length > 0 ||
    changes.line_changes.length > 0 ||
    changes.project_changes.length > 0;
  const snapshot: PulseSnapshot =
    disk !== null && changed
      ? { ...built, last_change_at: latestChangeAt(disk.last_change_at, changes) }
      : built;
  // The index first and the snapshot after it: the snapshot's stamps are
  // what the cheap check compares, so a failure of either write leaves a
  // snapshot the next refresh rebuilds, writing both again. A failed index
  // write writes no snapshot, so the pair on disk keeps one generation; a
  // failed snapshot write leaves an index whose generation the snapshot on
  // disk does not carry, which the hook then does not read.
  const index: PulseIndexFile = {
    schema: PULSE_INDEX_SCHEMA,
    store_id: store.storeId,
    generation,
    ...spellings,
  };
  try {
    atomicWriteText(pulseIndexPath(store), JSON.stringify(index));
  } catch (err) {
    noteWriteFailure(store, PULSE_INDEX_FILE, pulseIndexPath(store), err);
    return { snapshot, rebuilt: true, changes: NO_CHANGES, incomplete: [], fold };
  }
  const path = pulseSnapshotPath(store);
  try {
    atomicWriteText(path, `${JSON.stringify(snapshot, null, 2)}\n`);
  } catch (err) {
    noteWriteFailure(store, PULSE_SNAPSHOT_FILE, path, err);
    return { snapshot, rebuilt: true, changes: NO_CHANGES, incomplete: [], fold };
  }
  // A rebuild that left a change out logs it even when it queues none
  // (change pulse-causal-scope): a checkpoint's archives, say.
  if (disk !== null && (changed || Object.keys(diffed.leftOut).length > 0))
    queueChanges(store, disk, changes, diffed.leftOut, now, options, {
      index: spellings,
      snapshot,
    });
  // A change of the board, or of anything else the page shows (design
  // D10): a project's order or name alone (a settings shard), the marks
  // "was" (a renumber's mark ended, design D2), the notice of a 2.2.0
  // writer (design D12.3), a block of work lines that ended or went silent
  // and the count of the blocks not shown (design D11), an item moved
  // under another heading (design D4.3). The page holds no time of the
  // rebuild, so its text differs exactly when what it shows does.
  if (
    disk !== null &&
    (changed || options.view.renderPage(disk) !== options.view.renderPage(snapshot))
  ) {
    renderPage(store, settings.viewWriter, settings.whole, options, deadline);
  }
  // A baseline too: a queue an earlier version left waits for the first
  // snapshot of this build, which is this one (design D15).
  checkQueue(store, options, true, deadline);
  return { snapshot, rebuilt: true, changes, incomplete: [], fold };
}
