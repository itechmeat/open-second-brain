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
 *     for the board language and the view writer role, without the
 *     device clock (the refresh appends nothing, so it never waits for
 *     the clock lock);
 *  3. the new snapshot written atomically; a failed write is noted in the
 *     device-local hook audit and answered `rebuilt: true` with no
 *     changes, so the next written rebuild finds the same changes;
 *  4. only after a written rebuild with changes: the change command's
 *     queue and the view writer's page, whose lock a budgeted refresh
 *     waits for only until its deadline (a page then left is noted, and
 *     the next refresh writes it);
 *  5. on every path but an incomplete read and a baseline: the queue check.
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
 */

import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

import { atomicWriteText } from "../fs-atomic.ts";
import { appendAuditRecord } from "../reliability/audit.ts";
import { SETTING_PULSE_LANGUAGE, SETTING_VIEW_LANGUAGE } from "../store/constants.ts";
import { foldSettings, settingValue } from "../store/fold-settings.ts";
import { prepareRecords } from "../store/fold.ts";
import type { StoreRecord } from "../store/envelope.ts";
import { LockBusyError, withLocalLock } from "../store/local-lock.ts";
import { listShards, type ShardEntry } from "../store/shard-list.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { readStreamRecords } from "../store/read/stream-read.ts";
import { partitionDir } from "../store/store-paths.ts";
import { refreshPulsePage } from "../view/pulse-page.ts";
import { DEVICE_HOOK_AUDIT_DIR } from "../view/constants.ts";
import { DEFAULT_VIEW_LANGUAGE } from "../view/i18n.ts";
import { foldViewWriter } from "../view/writer-fold.ts";
import {
  PULSE_AUTHORITIES,
  PULSE_ITEM_KINDS,
  PULSE_REFRESH_LOCK,
  PULSE_SETTLE_MS,
  PULSE_SNAPSHOT_FILE,
  PULSE_SNAPSHOT_SCHEMA,
  PULSE_STATE_DIR,
  PULSE_STATES,
  PULSE_STREAM,
  PULSE_WAITING,
} from "./constants.ts";
import { foldPulse, readPulseRecords, recordMs, type PulseFold, type FoldedItem } from "./fold.ts";
import { EMPTY_LINES, isoOf } from "./read.ts";
import { checkPulseQueue, queuePulseChanges } from "./trigger.ts";
import type {
  PulseChangeOp,
  PulseChangeOrigin,
  PulseChanges,
  PulseItemChange,
  PulseLineChange,
  PulseSnapshot,
  SnapshotGroup,
  SnapshotItem,
  SnapshotLines,
  SnapshotSource,
} from "./types.ts";

/** What {@link refreshPulse} takes. */
export interface RefreshOptions {
  /** Epoch milliseconds now (production passes `Date.now`). */
  readonly now: () => number;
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
   * any other a fold made in memory.
   */
  readonly budgetMs?: number;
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

const NO_CHANGES: PulseChanges = Object.freeze({ changes: [], line_changes: [] });

/** The snapshot file of this machine's board. */
export function pulseSnapshotPath(store: StoreHandle): string {
  return join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_SNAPSHOT_FILE);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// The full shape check of a snapshot on disk: every field a reader of the
// snapshot (the diff, the page, the session block, the reply line, the
// change command's payload) takes from it. A file that parses but fails it
// is no snapshot, and the next refresh writes a baseline.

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

const isSnapshotItem = (i: unknown): boolean =>
  isRecord(i) &&
  isString(i["id"]) &&
  isString(i["number"]) &&
  isStringList(i["former_numbers"]) &&
  typeof i["displaced"] === "boolean" &&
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
  typeof i["stale"] === "boolean" &&
  Array.isArray(i["answers"]) &&
  i["answers"].every(isSnapshotAnswer) &&
  isNullableString(i["keep_until"]) &&
  isNullableString(i["checkpoint"]);

const isSnapshotLines = (lines: unknown): boolean =>
  isRecord(lines) &&
  isNullableString(lines["now"]) &&
  isStringList(lines["recent"]) &&
  isStringList(lines["next"]);

const isSnapshotGroup = (g: unknown): boolean =>
  isRecord(g) &&
  isString(g["project"]) &&
  isSnapshotLines(g["lines"]) &&
  isNullableDate(g["lines_at"]) &&
  isNullableString(g["lines_device"]) &&
  isRecord(g["open_by_agent"]) &&
  Object.values(g["open_by_agent"]).every(isCount) &&
  Array.isArray(g["items"]) &&
  g["items"].every(isSnapshotItem);

const isSnapshotSource = (entry: unknown): boolean =>
  isRecord(entry) &&
  isFiniteNumber(entry["size"]) &&
  isFiniteNumber(entry["mtime_ms"]) &&
  isFiniteNumber(entry["ctime_ms"]) &&
  typeof entry["settled"] === "boolean";

const isSnapshotCounts = (counts: unknown): boolean =>
  isRecord(counts) &&
  ["groups", "open", "answered", "blocked", "stale"].every((key) => isCount(counts[key]));

/**
 * The snapshot on disk when it can serve as the previous one: it parses,
 * its schema, store and device are this machine's, and every field has
 * its shape; `null` otherwise.
 */
export function readPulseSnapshot(store: StoreHandle): PulseSnapshot | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(pulseSnapshotPath(store), "utf8"));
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
    !parsed["groups"].every(isSnapshotGroup)
  ) {
    return null;
  }
  return parsed as unknown as PulseSnapshot;
}

function snapshotItem(item: FoldedItem): SnapshotItem {
  return {
    id: item.id,
    number: item.number,
    former_numbers: item.formerNumbers,
    displaced: item.displaced,
    kind: item.fields.kind,
    state: item.state,
    round: item.round,
    waiting: item.fields.waiting,
    meanwhile: item.fields.meanwhile,
    deadline: item.fields.deadline,
    summary: item.fields.summary,
    details: item.fields.details,
    agent: item.agent,
    device: item.device,
    raised_at: isoOf(item.raisedAt),
    updated_at: isoOf(item.updatedAt),
    updated_device: item.updatedDevice,
    stale: item.stale,
    answers: item.answers
      .filter((a) => a.round === item.round)
      .map((a) => ({ round: a.round, text: a.text, authority: a.authority, at: isoOf(a.at) })),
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
    readonly now: number;
    readonly language: string;
    readonly lastChangeAt: string | null;
    readonly source: Readonly<Record<string, SnapshotSource>>;
  },
): PulseSnapshot {
  const groups: SnapshotGroup[] = [];
  const counts = { groups: 0, open: 0, answered: 0, blocked: 0, stale: 0 };
  for (const group of fold.groups.values()) {
    if (group.lines === null && group.items.length === 0) continue;
    const items = group.items.map(snapshotItem);
    for (const item of items) {
      if (item.state === "open") counts.open += 1;
      if (item.state === "answered") counts.answered += 1;
      if ((item.state === "open" || item.state === "answered") && item.waiting === "blocked")
        counts.blocked += 1;
      if (item.stale) counts.stale += 1;
    }
    groups.push({
      project: group.project,
      lines: group.lines ?? EMPTY_LINES,
      lines_at: group.linesAt === null ? null : isoOf(group.linesAt),
      lines_device: group.linesDevice,
      open_by_agent: group.openByAgent,
      items,
    });
  }
  counts.groups = groups.length;
  return {
    schema: PULSE_SNAPSHOT_SCHEMA,
    store_id: meta.storeId,
    device: meta.device,
    built_at: isoOf(meta.now),
    language: meta.language,
    last_change_at: meta.lastChangeAt,
    next_change_at: fold.nextChangeAt === null ? null : isoOf(fold.nextChangeAt),
    source: meta.source,
    counts,
    groups,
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

/** The first op that holds for an item on the new board, or `null` for no change. */
function itemOp(was: SnapshotItem | undefined, item: SnapshotItem): PulseChangeOp | null {
  if (was === undefined) return item.round === 1 ? "raised" : "reopened";
  if (item.round > was.round) return "reopened";
  if ((item.state === "done" || item.state === "withdrawn") && item.state !== was.state)
    return item.state === "done" ? "closed" : "withdrawn";
  if (newOwnerAnswer(was, item)) return "answered";
  if (item.number !== was.number) return "renumbered";
  if (EDITABLE.some((field) => item[field] !== was[field])) return "edited";
  if (item.stale && !was.stale) return "stale";
  return null;
}

const sameLines = (a: SnapshotLines, b: SnapshotLines): boolean =>
  a.now === b.now &&
  a.recent.length === b.recent.length &&
  a.recent.every((line, i) => line === b.recent[i]) &&
  a.next.length === b.next.length &&
  a.next.every((line, i) => line === b.next[i]);

/**
 * The changes from `previous` to `next`, the snapshot of `fold`: at most
 * one per item, with the first op that holds (design D7), and one per
 * group whose work lines differ. `at` is the clock of the record that
 * made the change, or, for a change no record made (a passed retention, a
 * stale mark), the instant it took effect, never later than `now`.
 */
function diffPulse(
  previous: PulseSnapshot,
  next: PulseSnapshot,
  fold: PulseFold,
  context: { readonly device: string; readonly now: number },
): PulseChanges {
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
      const op = itemOp(was, item);
      if (op === null) continue;
      const staleAt = fold.items.get(item.id)?.staleAt ?? context.now;
      changes.push({
        op,
        number: item.number,
        previous_number: was === undefined || was.number === item.number ? null : was.number,
        kind: item.kind,
        project: group.project,
        summary: item.summary,
        waiting: item.waiting,
        state: item.state,
        origin: op === "stale" ? "time" : origin(item.updated_device),
        at: op === "stale" ? isoOf(Math.min(staleAt, context.now)) : item.updated_at,
      });
    }
  }
  for (const [id, { item, project }] of before) {
    if (onBoard.has(id)) continue;
    const folded = fold.items.get(id);
    const device =
      folded !== undefined && folded.archivedAt !== null ? folded.archivedDevice : null;
    const ms = folded?.archivedAt ?? context.now;
    changes.push({
      op: "archived",
      number: item.number,
      previous_number: null,
      kind: item.kind,
      project,
      summary: item.summary,
      waiting: item.waiting,
      state: item.state,
      origin: origin(device),
      at: isoOf(device === null ? Math.min(ms, context.now) : ms),
    });
  }
  const linesBefore = new Map(previous.groups.map((g) => [g.project, g.lines]));
  const lineChanges: PulseLineChange[] = [];
  for (const group of next.groups) {
    if (group.lines_at === null) continue;
    if (sameLines(linesBefore.get(group.project) ?? EMPTY_LINES, group.lines)) continue;
    lineChanges.push({
      project: group.project,
      now: group.lines.now,
      recent: group.lines.recent,
      next: group.lines.next,
      origin: origin(group.lines_device),
      at: group.lines_at,
    });
  }
  return { changes, line_changes: lineChanges };
}

/** `last_change_at` of a rebuild with changes: the later of the previous value and theirs. */
function latestChangeAt(previous: string | null, changes: PulseChanges): string | null {
  let latest = previous === null ? null : Date.parse(previous);
  for (const change of [...changes.changes, ...changes.line_changes]) {
    const ms = Date.parse(change.at);
    if (latest === null || ms > latest) latest = ms;
  }
  return latest === null ? null : isoOf(latest);
}

// ---------------------------------------------------------------------------
// The refresh (design D5)
// ---------------------------------------------------------------------------

/** The board shards of `shared`, or `null` when they cannot be listed. */
function boardShards(store: StoreHandle): ShardEntry[] | null {
  try {
    return listShards(partitionDir(store.root, "shared"), { stream: PULSE_STREAM });
  } catch {
    return null;
  }
}

const sourceKey = (shard: ShardEntry): string => `shared/${shard.rel}`;

/** Step 1: whether the snapshot on disk still shows the board at `now`. */
function unchanged(store: StoreHandle, disk: PulseSnapshot, now: number): boolean {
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

/** The stamps of the board shards, taken before the read so no append slips between them. */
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
function readBoardSettings(store: StoreHandle): ReadonlyArray<StoreRecord> | null {
  if (!store.partitions.has("shared")) return [];
  listShards(partitionDir(store.root, "shared"), { stream: "settings" });
  const read = readStreamRecords(store.root, "shared", { stream: "settings" });
  if (read.unreadable.length > 0) return null;
  return prepareRecords(read.records).records;
}

interface BoardSettings {
  readonly language: string | null;
  readonly viewWriter: boolean;
  /** Whether the `settings` stream was read whole: the role is known, not a caller's guess. */
  readonly whole: boolean;
}

/** The board language and the view writer role, from the `settings` stream of `shared`. */
function readSettings(store: StoreHandle, options: RefreshOptions): BoardSettings {
  const records = readBoardSettings(store);
  // A caller that knows its role keeps it when the settings cannot be read whole.
  if (records === null)
    return { language: null, viewWriter: options.viewWriter ?? false, whole: false };
  return {
    language: boardLanguage(records),
    viewWriter: options.viewWriter ?? foldViewWriter(records).writer === store.device,
    whole: true,
  };
}

/** `pulse.language`, else `view.language`, else the default (design D14). */
function boardLanguage(records: ReadonlyArray<StoreRecord>): string {
  const settings = foldSettings(records);
  for (const key of [SETTING_PULSE_LANGUAGE, SETTING_VIEW_LANGUAGE]) {
    const value = settingValue(settings, key);
    if (typeof value === "string") return value;
  }
  return DEFAULT_VIEW_LANGUAGE;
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
    now,
    language: disk?.language ?? DEFAULT_VIEW_LANGUAGE,
    lastChangeAt: disk?.last_change_at ?? newestAt(fold),
    source: {},
  });
}

const newestAt = (fold: PulseFold): string | null =>
  fold.newest === null ? null : isoOf(recordMs(fold.newest));

/** Step 3's failure: a line in the device-local hook audit; never thrown. */
function noteWriteFailure(store: StoreHandle, path: string, err: unknown): void {
  try {
    appendAuditRecord(join(store.deviceStateDir, DEVICE_HOOK_AUDIT_DIR), {
      timestamp: new Date().toISOString(),
      actor: "pulse-board",
      action: "snapshot-write",
      target: PULSE_SNAPSHOT_FILE,
      ok: false,
      details: { path, error: err instanceof Error ? err.message : String(err) },
    });
  } catch {
    // best effort: the next entry point tries again
  }
}

/** The change command's queue (design D7), after a written rebuild with changes. */
function queueChanges(
  store: StoreHandle,
  previous: PulseSnapshot,
  changes: PulseChanges,
  now: number,
  options: RefreshOptions,
): void {
  queuePulseChanges(store, {
    previousChangeAt: previous.last_change_at,
    changes,
    now,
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
  const outcome = refreshPulsePage(store, {
    viewWriter,
    current: () => readPulseSnapshot(store),
    ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
    ...(options.viewTarget !== undefined ? { viewTarget: options.viewTarget } : {}),
    ...(deadline !== undefined ? { budgetMs: remaining(deadline) } : {}),
  });
  const settled = outcome === "page" || (outcome === "nothing" && roleKnown);
  try {
    if (settled) rmSync(pagePendingPath(store), { force: true });
    else atomicWriteText(pagePendingPath(store), "");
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
    const onDisk = options.budgetMs !== undefined ? readPulseSnapshot(store) : null;
    if (onDisk !== null)
      return { snapshot: onDisk, rebuilt: false, changes: NO_CHANGES, incomplete: [] };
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
  const built = buildSnapshot(fold, {
    storeId: store.storeId,
    device: store.device,
    now,
    language: settings.language ?? disk?.language ?? DEFAULT_VIEW_LANGUAGE,
    lastChangeAt: disk === null ? newestAt(fold) : disk.last_change_at,
    source,
  });
  const changes =
    disk === null ? NO_CHANGES : diffPulse(disk, built, fold, { device: store.device, now });
  const snapshot: PulseSnapshot =
    disk !== null && (changes.changes.length > 0 || changes.line_changes.length > 0)
      ? { ...built, last_change_at: latestChangeAt(disk.last_change_at, changes) }
      : built;
  const path = pulseSnapshotPath(store);
  try {
    atomicWriteText(path, `${JSON.stringify(snapshot, null, 2)}\n`);
  } catch (err) {
    noteWriteFailure(store, path, err);
    return { snapshot, rebuilt: true, changes: NO_CHANGES, incomplete: [], fold };
  }
  if (disk !== null && (changes.changes.length > 0 || changes.line_changes.length > 0)) {
    queueChanges(store, disk, changes, now, options);
    renderPage(store, settings.viewWriter, settings.whole, options, deadline);
  }
  if (disk !== null) checkQueue(store, options, true, deadline);
  return { snapshot, rebuilt: true, changes, incomplete: [], fold };
}
