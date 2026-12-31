/**
 * Read facade for Brain log events over a date range (design D5, D14,
 * task 2.10): the `log-event` records of the `log` stream on a store-only
 * machine, the log day files (`readLogDay`) on an unswitched one, in the
 * shape `readLogDay` returns its entries.
 *
 * The store side reads only the shards whose month can hold an event of
 * the range: a shard is named by the UTC month of its records' clocks,
 * and an event's date is the date its timestamp is written in. An event
 * is written at or after its timestamp (a backfill or an import writes
 * old events today), so every shard from the month before the range on
 * is read; older shards cannot hold one. That is the selection the index
 * `records` table would make (it keys records by shard and clock but
 * holds no body), without opening the index; a reader that needs an
 * index-wide query keeps using search. Events are ordered by timestamp,
 * then fold order.
 *
 * Like the legacy reader, a payload value that is neither a string nor a
 * list of strings is left out of the returned body.
 */

import { listLogShardFiles, readLogDay, type LogShardFile } from "../../brain/log-jsonl.ts";
import type { BrainLogEntry } from "../../brain/log.ts";
import type { BrainLogEventKind } from "../../brain/types.ts";
import { LOG_EVENT_KIND } from "../constants.ts";
import {
  STORE_FORMAT_VERSION,
  STORE_PARTITIONS,
  type StoreInspection,
  type StorePartition,
} from "../../store-engine/index.ts";
import { compareRecords, isBlobRef, parseHlc, type StoreRecord } from "../../store-engine/index.ts";
import { shardMonth } from "../store-paths.ts";
import { readSource, type ReadContext } from "./read-context.ts";
import { activeStoreReadView } from "./read-view.ts";
import { readStreamViewed } from "./viewed-read.ts";
import { readStreamRecords } from "./stream-read.ts";

/** An inclusive range of `YYYY-MM-DD` dates. */
export interface LogDateRange {
  readonly from: string;
  readonly to: string;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function assertRange(range: LogDateRange): void {
  if (!DATE_RE.test(range.from) || !DATE_RE.test(range.to)) {
    throw new Error(`log date range must be YYYY-MM-DD dates, got ${range.from}..${range.to}`);
  }
}

/**
 * The legacy day files in `range`: the days that exist, never every
 * calendar day, with the shard listing they came from (`Brain/log/` is
 * listed once, then handed to every `readLogDay`).
 */
function legacyDates(
  vault: string,
  range: LogDateRange,
): { dates: string[]; shards: LogShardFile[] } {
  const shards = listLogShardFiles(vault);
  const dates = [...new Set(shards.map((f) => f.date))]
    .filter((date) => date >= range.from && date <= range.to)
    .toSorted();
  return { dates, shards };
}

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

/** The log event a `log-event` record holds, or `null` when it holds none. */
export function logEntryOf(record: StoreRecord): BrainLogEntry | null {
  const {
    timestamp,
    event_type: eventType,
    body,
  } = record.body as {
    timestamp?: unknown;
    event_type?: unknown;
    body?: unknown;
  };
  if (typeof timestamp !== "string" || typeof eventType !== "string") return null;
  const payload: Record<string, string | ReadonlyArray<string>> = {};
  if (typeof body === "object" && body !== null && !Array.isArray(body)) {
    for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
      if (typeof v === "string") payload[k] = v;
      else if (Array.isArray(v) && v.every((x) => typeof x === "string")) payload[k] = v;
    }
  }
  const agent = typeof payload["agent"] === "string" ? payload["agent"] : undefined;
  return {
    timestamp,
    eventType: eventType as BrainLogEventKind,
    ...(agent !== undefined ? { agent } : {}),
    body: Object.freeze(payload),
  };
}

/** Every log event dated within `range` (inclusive), oldest first. */
export function readLogEvents(range: LogDateRange, context: ReadContext = {}): BrainLogEntry[] {
  return readLogEventsReport(range, context).entries;
}

/** {@link readLogEvents}, with the store shards that could not be read. */
export interface LogEventsRead {
  readonly entries: BrainLogEntry[];
  /** `<partition>/<shard>` of every store shard skipped: the answer may be short. */
  readonly unreadable: ReadonlyArray<string>;
}

/**
 * {@link readLogEvents} for a caller that must know the answer is whole:
 * a locked or corrupt store shard makes the read shorter, never a throw,
 * and `unreadable` names it.
 */
export function readLogEventsReport(
  range: LogDateRange,
  context: ReadContext = {},
  options: StoreLogReadOptions = {},
): LogEventsRead {
  assertRange(range);
  if (range.from > range.to) return { entries: [], unreadable: [] };
  const source = readSource(context);
  if (source.kind === "legacy") {
    const { dates, shards } = legacyDates(source.vault, range);
    const entries = dates.flatMap((date) => [...readLogDay(source.vault, date, shards).entries]);
    return { entries, unreadable: [] };
  }
  const read = storeLogEvents(range, source.store, options);
  return { entries: read.dated.map((d) => d.entry), unreadable: read.unreadable };
}

/** One store log event with the device that wrote it (a day file's shard id). */
export interface StoreLogEvent {
  readonly entry: BrainLogEntry;
  readonly device: string;
  /** The record's clock: grows with every append of its device, whatever the entry's timestamp. */
  readonly hlc: string;
  /**
   * The partition the record was read from. A record id present in both
   * partitions reads as `private`: the strict answer when devices disagree.
   */
  readonly partition: StorePartition;
}

/**
 * {@link readStoreLogEvents} with the store shards that could not be read:
 * the answer may be short, and `unreadable` names every skipped shard as
 * `<partition>/<shard>`. `null` on an unswitched machine, whose callers
 * keep the day files. A caller that must know the answer is whole (an
 * exporter, the manifest counts) refuses when `unreadable` is not empty.
 */
export function readStoreLogEventsReport(
  range: LogDateRange,
  context: ReadContext = {},
  options: StoreLogReadOptions = {},
): {
  events: StoreLogEvent[];
  unreadable: ReadonlyArray<string>;
  /** Whether a record was left out because its text has not arrived. */
  skippedPending: boolean;
} | null {
  assertRange(range);
  const source = readSource(context);
  if (source.kind === "legacy") return null;
  if (range.from > range.to) return { events: [], unreadable: [], skippedPending: false };
  const read = storeLogEvents(range, source.store, options);
  return {
    events: read.dated.map((d) => ({
      entry: d.entry,
      device: d.record.device,
      hlc: d.record.hlc,
      partition: d.partition,
    })),
    unreadable: read.unreadable,
    skippedPending: read.skippedPending,
  };
}

/**
 * The log events of `range` with their writing device, on a store-only
 * machine; `null` on an unswitched one, whose readers keep the day files
 * and their shard ids (`readLogDay`). For readers that filter by device.
 */
export function readStoreLogEvents(
  range: LogDateRange,
  context: ReadContext = {},
  options: StoreLogReadOptions = {},
): StoreLogEvent[] | null {
  return readStoreLogEventsReport(range, context, options)?.events ?? null;
}

/** What a store log read keeps. */
export interface StoreLogReadOptions {
  /**
   * Only the events of these types, judged as each record is read: a
   * reader that needs a few types (the dream pass's evidence) never holds
   * the rest of a long migrated log. Absent, every event.
   */
  readonly eventTypes?: ReadonlySet<string>;
  /**
   * Read only up to this boundary: per partition, the byte limit of each
   * `log` shard (`./shards-from.ts` `untilOf`); a shard it does not name
   * is not read.
   */
  readonly until?: ReadonlyMap<StorePartition, ReadonlyMap<string, number>>;
}

/** One log event with the record that holds it. */
interface DatedEvent {
  readonly entry: BrainLogEntry;
  readonly record: StoreRecord;
  readonly partition: StorePartition;
}

/** Every log event of the shards from one month on, whatever date it names, in log order. */
export interface LogMonths {
  /** The first month (`YYYY-MM`) whose shards were read. */
  readonly first: string;
  readonly events: ReadonlyArray<DatedEvent>;
}

/**
 * The events of `range`, out of `held` and the shards it
 * lacks: a caller that asks twice, the second time further back, has the
 * older shards read alone, and no shard twice. `store` is the one `held`
 * was read from. The answer is what {@link readStoreLogEvents} gives for
 * the same dates, for an event an older shard holds is left out here too.
 */
export function logEventsSince(
  range: LogDateRange,
  store: StoreInspection,
  held: LogMonths | null,
): { readonly entries: ReadonlyArray<BrainLogEntry>; readonly held: LogMonths } {
  assertRange(range);
  const first = firstShardMonth(range.from);
  let months = held;
  if (months === null || first < months.first) {
    const older = readLogShards(store, { first, before: months?.first }, {}).events;
    months = { first, events: [...(months?.events ?? []), ...older].toSorted(byLogOrder) };
  }
  const entries = months.events
    .filter((e) => isWithin(range, e) && monthOf(e.record) >= first)
    .map((e) => e.entry);
  return { entries, held: months };
}

/** One inline log event exactly as the store writes it, up to its event type. */
const LOG_LINE_HEAD_RE = new RegExp(
  String.raw`^\{"v":${STORE_FORMAT_VERSION},"id":"[0-9A-Z]+","hlc":"([0-9.]+)","device":"([^"\\]+)",` +
    String.raw`"agent":"[^"\\]*","kind":"${LOG_EVENT_KIND}","scope":(?:null|"[^"\\]*"),` +
    String.raw`"topic":(?:null|"[^"\\]*"),"sum":"[0-9a-f]+","body":\{"timestamp":"[^"\\]*",` +
    String.raw`"event_type":"([a-z-]+)","body":`,
);

/** A key that, named again after the head, would replace what the head says. */
const RESTATED_KEY_RE = /"(?:hlc|device|kind|body|event_type)"\s*:/;

/**
 * The clock of a log line whose event type is not among `asked`, or `null`
 * for a line that has to be parsed. It answers only where the head of the
 * line decides the record: the line begins as the store writes an inline
 * log event of `shardDevice`, the event type is a plain word, no key that
 * could replace one of these is named again after it, and no letter of a
 * key can hide behind a unicode escape.
 */
export function unaskedLogLine(
  text: string,
  shardDevice: string | null,
  asked: ReadonlySet<string>,
): string | null {
  const head = LOG_LINE_HEAD_RE.exec(text);
  if (head === null || head[2] !== shardDevice || asked.has(head[3]!)) return null;
  if (text.includes("\\u")) return null;
  return RESTATED_KEY_RE.test(text.slice(head[0].length)) ? null : head[1]!;
}

/** The month of the oldest shard that can hold an event dated `from`. */
function firstShardMonth(from: string): string {
  return shiftMonth(from.slice(0, 7), -1);
}

/** The month a record's shard is named by. */
function monthOf(record: StoreRecord): string {
  return shardMonth(parseHlc(record.hlc)!.physical);
}

function isWithin(range: LogDateRange, { entry }: DatedEvent): boolean {
  const date = entry.timestamp.slice(0, 10);
  return date >= range.from && date <= range.to;
}

/** By timestamp, then fold order. */
function byLogOrder(a: DatedEvent, b: DatedEvent): number {
  if (a.entry.timestamp !== b.entry.timestamp) {
    return a.entry.timestamp < b.entry.timestamp ? -1 : 1;
  }
  return compareRecords(a.record, b.record);
}

/** The events of `range` in log order, for a caller that has resolved the store it reads. */
export function storeLogEvents(
  range: LogDateRange,
  store: StoreInspection | null,
  options: StoreLogReadOptions,
): { dated: DatedEvent[]; unreadable: string[]; skippedPending: boolean } {
  if (store === null) return { dated: [], unreadable: [], skippedPending: false };
  const { events, ...rest } = readLogShards(store, { first: firstShardMonth(range.from) }, options);
  return { dated: events.filter((e) => isWithin(range, e)).toSorted(byLogOrder), ...rest };
}

/** The log events of the shards of the months from `first` on, and before `before`. */
function readLogShards(
  store: StoreInspection,
  { first, before }: { readonly first: string; readonly before?: string | undefined },
  options: StoreLogReadOptions,
): { events: DatedEvent[]; unreadable: string[]; skippedPending: boolean } {
  const { eventTypes, until } = options;
  const month = (m: string): boolean => m >= first && (before === undefined || m < before);
  // The records of both partitions by record id: a record appended to
  // `private` and copied (or synced) into `shared` counts once, as
  // `private` - the strict answer when devices disagree.
  const byId = new Map<string, { record: StoreRecord; partition: StorePartition }>();
  const unreadable: string[] = [];
  let skippedPending = false;
  for (const partition of STORE_PARTITIONS) {
    if (!store.partitions.has(partition)) continue;
    const keep = (record: StoreRecord): boolean => {
      if (record.kind !== LOG_EVENT_KIND) return false;
      // One whose text has not arrived does not say its type; the read reports it.
      if (eventTypes === undefined || isBlobRef(record.body)) return true;
      const type = record.body["event_type"];
      return typeof type === "string" && eventTypes.has(type);
    };
    // Inside a dream window (`read-view.ts`) the log is the window's: its
    // applications below the boundary up to the instant, and the rest of
    // the log as it is now.
    const view = until === undefined ? activeStoreReadView() : null;
    const read =
      view !== null
        ? readStreamViewed(store.root, partition, { stream: "log" }, view, {
            month,
            keep,
            cacheKey: `log\n${first}..${before ?? ""}\n${eventTypes === undefined ? "*" : [...eventTypes].toSorted().join(",")}`,
          })
        : readStreamRecords(
            store.root,
            partition,
            { stream: "log" },
            {
              month,
              ...(until !== undefined
                ? { until: until.get(partition) ?? new Map<string, number>() }
                : {}),
              keep,
              ...(eventTypes !== undefined
                ? { passOver: (text, device) => unaskedLogLine(text, device, eventTypes) }
                : {}),
            },
          );
    unreadable.push(...read.unreadable.map((rel) => `${partition}/${rel}`));
    skippedPending ||= read.skippedPending;
    for (const record of read.records) {
      if (record.kind !== LOG_EVENT_KIND) continue;
      const prior = byId.get(record.id);
      if (prior !== undefined && (prior.partition === "private" || partition !== "private")) {
        continue;
      }
      byId.set(record.id, { record, partition });
    }
  }
  const events: DatedEvent[] = [];
  for (const { record, partition } of byId.values()) {
    const read = logEntryOf(record);
    if (read === null) continue;
    const entry: BrainLogEntry =
      partition === "private" ? { ...read, fromPrivatePartition: true } : read;
    events.push({ entry, record, partition });
  }
  return { events, unreadable, skippedPending };
}
