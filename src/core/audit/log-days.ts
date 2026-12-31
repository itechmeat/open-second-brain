/**
 * The operational log as days, on either side of the switch (design D14,
 * task 2.10): the day files of `Brain/log/` on an unswitched machine, the
 * store's `log-event` records grouped by the date their timestamp names on
 * a store-only one.
 *
 * A store-only read takes the whole `log` stream, so a reader that asks
 * once per preference (the dream pass's evidence collection) would re-read
 * it for every preference. A read pass ({@link withLogReadPass}) keeps the
 * grouped days of each store it read, and hands them back while the
 * store's `log` shards are unchanged (their sizes and mtimes), so an event
 * appended during the pass is seen. The cache lives only inside a pass and
 * holds a few stores at most; outside a pass every call reads.
 *
 * A pass that reads the whole log ({@link withWholeLogReadPass}, a session
 * start hook) keeps its one reading also while other processes append to
 * the log: only an append of the hook's own process ends it. The hook
 * reads everything before it writes anything, and a session's capture
 * appends beside it; chasing that append made its next reader read the
 * whole log a second time.
 */

import { activeStoreReadView } from "../store/read/read-view.ts";
import { legacyVaultOf } from "../brain/no-vault.ts";
import { statSync } from "node:fs";

import { STORE_PARTITIONS } from "../store-engine/index.ts";
import { ownAppendCount } from "../store/own-appends.ts";
import {
  logEventsSince,
  readStoreLogEvents,
  readStoreLogEventsReport,
  storeLogEvents,
  type LogMonths,
} from "../store/read/log-events.ts";
import { readSource } from "../store/read/read-context.ts";
import { listShards } from "../store/shard-list.ts";
import type { StoreInspection } from "../store-engine/index.ts";
import { partitionDir } from "../store-engine/index.ts";
import { flushVerifiedPrefixes } from "../store/verified-prefixes.ts";
import type { BrainLogEntry, BrainLogParseWarning } from "../brain/log.ts";
import {
  listLogDates,
  listLogShardFiles,
  readLogDay,
  type LogShardFile,
} from "../brain/log-jsonl.ts";

/** One day of the operational log. */
export interface LogDay {
  /** `YYYY-MM-DD`. */
  readonly date: string;
  readonly entries: ReadonlyArray<BrainLogEntry>;
}

/**
 * One reading of the store log for the readers of one piece of work (a
 * `brain_context` call): the first ask reads the log from its date on, a
 * later one is answered from that, and an ask for older days adds the
 * shards that were not read yet, so no shard is read twice.
 *
 * The caller that opens it hands it to its readers and drops it with the
 * work. A read pass is not that: it belongs to the whole process, and in a
 * server the requests beside this one would be answered from it.
 */
export interface LogReading {
  /**
   * The events from the date `from` (`YYYY-MM-DD`) on, of every type,
   * oldest first; `null` on an unswitched machine, whose readers keep the
   * day files.
   */
  since(
    from: string,
    context: { readonly vault: string | null; readonly configPath?: string },
  ): ReadonlyArray<BrainLogEntry> | null;
}

/** Where to read: the machine config of the store root and device id. */
export interface LogDaysContext {
  readonly configPath?: string;
  /**
   * Only the events of these types, on a store-only machine: a reader
   * that walks the log for a few types (the dream pass's evidence) has the
   * store read keep only those, so a long migrated log is not held whole
   * for the pass. The day files of an unswitched machine are read whole,
   * so a reader still filters by type itself. Absent, every event.
   */
  readonly eventTypes?: ReadonlySet<string>;
  /** The caller's own reading, which a store-only machine's days are taken from. */
  readonly reading?: LogReading;
}

/** Every date a store log can name; the facade reads only the shards of held months. */
export const WHOLE_LOG = Object.freeze({ from: "1970-01-01", to: "9998-12-31" });

/** Stores one read pass keeps the days of. */
const PASS_CACHE_LIMIT = 4;

interface CachedDays {
  readonly fingerprint: string;
  /** Appends this process had noted when the days were read (`own-appends.ts`). */
  readonly ownAppends: number;
  readonly days: LogDay[];
}

/**
 * Whether a pass may serve `cached` now that the log's fingerprint is
 * `fingerprint`: any pass while the log shards are unchanged; a pass that
 * reads the whole log also while this process appended nothing since the
 * days were read, whatever other processes appended.
 */
function servesDays(cached: CachedDays, fingerprint: string): boolean {
  return (
    cached.fingerprint === fingerprint || (passReadsWhole && cached.ownAppends === ownAppendCount())
  );
}

/** The open read pass's cache, by store root and vault; `null` outside a pass. */
let passCache: Map<string, CachedDays> | null = null;

/**
 * Whether the open pass serves a read of some event types from one read
 * of the whole log ({@link withWholeLogReadPass}); `false` keeps a typed
 * read apart, so a pass that only needs a few types never holds the rest.
 */
let passReadsWhole = false;

/**
 * The event types the open whole-log pass reads the log for, or `null` for
 * every type. A reader that asks for others gets a read of its own.
 */
let passTypes: ReadonlySet<string> | null = null;

/** How the store log was read, for diagnostics: whole-stream reads and cache hits. */
const stats = { storeReads: 0, cacheHits: 0 };

/**
 * Counters of store log reads since the process started: `storeReads`
 * whole-stream reads, `cacheHits` answers a read pass served from its
 * cache. They let an operator (and a test) see that a pass reads the log
 * once.
 */
export function logReadStats(): { readonly storeReads: number; readonly cacheHits: number } {
  return { ...stats };
}

/**
 * Run `fn` as one read pass: store log reads inside it are cached per
 * store and served again while the log shards are unchanged. Passes nest:
 * an inner pass shares the outer one's cache, and the cache is dropped
 * when the outermost pass ends, also when `fn` throws.
 */
export function withLogReadPass<T>(fn: () => T): T {
  if (passCache !== null) return fn();
  passCache = new Map();
  try {
    return fn();
  } finally {
    passCache = null;
  }
}

/**
 * {@link withLogReadPass} for asynchronous work, reading the log at most
 * once: every read in it, a read of some event types included, is served
 * from one read of the whole log. For a caller whose readers need the
 * whole log anyway (a session start hook: the digest notice reads the
 * dream events, the active and lessons digests the whole log), so holding
 * it costs nothing more. Inside an open pass it runs `fn` in that pass.
 *
 * What the pass read is what the pass keeps: an event another process
 * appends to the log while the pass runs is read by the next one, not
 * chased by every reader after it. An event this process appends is seen
 * by the readers after it, as in any pass.
 *
 * `eventTypes` names the types the readers of the pass ask for: its one
 * read keeps those alone and passes over the other lines of a verified
 * prefix without parsing them (`read/log-events.ts`). A reader inside the
 * pass that asks for another type, or for every event, gets the whole
 * answer from a read of its own.
 *
 * When the outermost pass ends, what the reads in it verified is written
 * to this machine's memory of verified prefixes (`verified-prefixes.ts`,
 * a hook that trusts it), not left to the process exit: a hook the host
 * kills after its pass keeps it.
 */
export async function withWholeLogReadPass<T>(
  fn: () => Promise<T>,
  eventTypes?: ReadonlySet<string>,
): Promise<T> {
  if (passCache !== null) return fn();
  passCache = new Map();
  passReadsWhole = true;
  passTypes = eventTypes ?? null;
  try {
    return await fn();
  } finally {
    passCache = null;
    passReadsWhole = false;
    passTypes = null;
    flushVerifiedPrefixes();
  }
}

/** The event types the open pass reads the log for when a reader asks for `asked`. */
function typesRead(asked: ReadonlySet<string> | undefined): ReadonlySet<string> | undefined {
  if (!passReadsWhole) return asked;
  if (passTypes === null) return undefined;
  const named = passTypes;
  return asked !== undefined && [...asked].every((type) => named.has(type)) ? named : asked;
}

/**
 * Whether a read of the events of `types` is served from the one read of the
 * whole log the open pass makes ({@link withWholeLogReadPass}). A reader with
 * a cheaper way of its own leaves it there: the pass reads the log anyway.
 */
export function wholeLogPassServes(types: ReadonlySet<string>): boolean {
  if (passCache === null || !passReadsWhole) return false;
  const named = passTypes;
  return named === null || [...types].every((type) => named.has(type));
}

function logFingerprint(store: StoreInspection): string {
  const parts: string[] = [store.storeId];
  for (const partition of STORE_PARTITIONS) {
    if (!store.partitions.has(partition)) continue;
    for (const shard of listShards(partitionDir(store.root, partition), { stream: "log" })) {
      let stamp = "missing";
      try {
        const stat = statSync(shard.path);
        stamp = `${stat.size}:${stat.mtimeMs}`;
      } catch {
        // a shard removed between the listing and the stat reads as changed
      }
      parts.push(`${partition}/${shard.rel}=${stamp}`);
    }
  }
  return parts.join("\n");
}

function readDays(
  store: StoreInspection | null,
  eventTypes: ReadonlySet<string> | undefined,
): LogDay[] {
  stats.storeReads += 1;
  // From the store the caller resolved: asking for the source again would read
  // the settings once more, and could answer otherwise by now.
  const { dated } = storeLogEvents(
    WHOLE_LOG,
    store,
    eventTypes !== undefined ? { eventTypes } : {},
  );
  // Frozen: a read pass hands the same days to every reader in it.
  return Object.freeze([...groupByDay(dated.map((e) => e.entry)).values()]) as LogDay[];
}

/**
 * The days of the store's whole log, with the parts of it that could not be
 * read: for a caller that decides by what is not there.
 */
export function storeLogDaysReport(
  vault: string | null,
  context: LogDaysContext,
): {
  readonly days: ReadonlyArray<LogDay>;
  readonly unreadable: ReadonlyArray<string>;
  readonly skippedPending: boolean;
} {
  const { configPath, eventTypes } = context;
  stats.storeReads += 1;
  const read = readStoreLogEventsReport(
    WHOLE_LOG,
    { vault, ...(configPath !== undefined ? { configPath } : {}) },
    eventTypes !== undefined ? { eventTypes } : {},
  );
  const days = [...groupByDay((read?.events ?? []).map(({ entry }) => entry)).values()];
  return {
    days,
    unreadable: read?.unreadable ?? [],
    skippedPending: read?.skippedPending ?? false,
  };
}

/**
 * The operational log as days, oldest first, read from the `log-event`
 * records on a store-only machine; `null` on an unswitched machine, where
 * the caller reads the day files (`listLogDates`, `readLogDay`).
 */
export function storeLogDays(vault: string | null, context: LogDaysContext = {}): LogDay[] | null {
  const readContext = {
    vault,
    ...(context.configPath !== undefined ? { configPath: context.configPath } : {}),
  };
  const source = readSource(readContext);
  if (source.kind === "legacy") return null;
  const asked = context.eventTypes;
  if (context.reading !== undefined) {
    return daysHeld(context.reading, WHOLE_LOG.from, readContext, asked);
  }
  if (passCache === null || source.store === null) return readDays(source.store, asked);
  // A pass that reads the whole log serves a typed read from its one read.
  const types = typesRead(asked);
  // A read of some types is cached apart from the whole read.
  const typesKey = types === undefined ? "*" : [...types].toSorted().join(",");
  // A dream window's view (`read-view.ts`) reads another log than the whole one.
  const viewKey = activeStoreReadView()?.token ?? "";
  // By store id as well as by root: a whole-log pass keeps its reading
  // whatever other processes append, and must not keep it across a store
  // put in place of the one it read.
  const key = `${source.store.storeId}\u0000${source.store.root}\u0000${vault}\u0000${typesKey}\u0000${viewKey}`;
  const fingerprint = logFingerprint(source.store);
  const cached = passCache.get(key);
  let days: LogDay[];
  if (cached !== undefined && servesDays(cached, fingerprint)) {
    stats.cacheHits += 1;
    days = cached.days;
  } else {
    days = readDays(source.store, types);
    if (!passCache.has(key) && passCache.size >= PASS_CACHE_LIMIT) {
      const oldest = passCache.keys().next().value;
      if (oldest !== undefined) passCache.delete(oldest);
    }
    passCache.set(key, { fingerprint, ownAppends: ownAppendCount(), days });
  }
  return types === asked ? days : daysOfTypes(days, asked!);
}

/** The days from `from` on out of a caller's own reading, cut to `types` when given. */
function daysHeld(
  reading: LogReading,
  from: string,
  context: Parameters<LogReading["since"]>[1],
  types: ReadonlySet<string> | undefined,
): LogDay[] {
  const days = groupLogDays(reading.since(from, context) ?? []);
  return types === undefined ? days : daysOfTypes(days, types);
}

/** The days of `days` cut to the events of `types`; a day left empty is dropped. */
function daysOfTypes(days: ReadonlyArray<LogDay>, types: ReadonlySet<string>): LogDay[] {
  const out: LogDay[] = [];
  for (const day of days) {
    const entries = day.entries.filter((entry) => types.has(entry.eventType));
    if (entries.length > 0)
      out.push(Object.freeze({ date: day.date, entries: Object.freeze(entries) }));
  }
  return Object.freeze(out) as LogDay[];
}

/**
 * Open a {@link LogReading}. As in a pass that reads the whole log, what
 * another process appends meanwhile is left to the next reading, and an
 * append of this process ends what is held: the next ask reads again.
 */
export function openLogReading(): LogReading {
  let held: { readonly key: string; readonly months: LogMonths } | null = null;
  return {
    since(from, context) {
      const source = readSource(context);
      if (source.kind === "legacy") return null;
      const { store } = source;
      if (store === null) return [];
      const range = { from, to: WHOLE_LOG.to };
      if (activeStoreReadView() !== null) {
        // A dream window reads another log than the one held here.
        stats.storeReads += 1;
        const seen = readStoreLogEvents(range, context) ?? [];
        return seen.map(({ entry }) => entry);
      }
      const key = `${store.storeId}\u0000${store.root}\u0000${ownAppendCount()}`;
      const before = held?.key === key ? held.months : null;
      const { entries, held: months } = logEventsSince(range, store, before);
      if (months === before) stats.cacheHits += 1;
      else stats.storeReads += 1;
      held = { key, months };
      return entries;
    },
  };
}

/** The operational log, read one day at a time. */
export interface LogDayReader {
  /** Whether the days come from the store (a store-only machine). */
  readonly stored: boolean;
  /** Every `YYYY-MM-DD` with an event, oldest first. */
  readonly dates: ReadonlyArray<string>;
  /** The events of one day, oldest first; none for a day with no event. */
  day(date: string): { readonly entries: ReadonlyArray<BrainLogEntry> };
}

/** A {@link logDayReader} limited to the days a reader can use. */
export interface LogDayReaderOptions extends LogDaysContext {
  /** First `YYYY-MM-DD` the reader asks for (inclusive); open when absent. */
  readonly from?: string;
  /** Last `YYYY-MM-DD` the reader asks for (inclusive); open when absent. */
  readonly to?: string;
}

function groupByDay(entries: ReadonlyArray<BrainLogEntry>): Map<string, LogDay> {
  const days = new Map<string, BrainLogEntry[]>();
  for (const entry of entries) {
    const date = entry.timestamp.slice(0, 10);
    const list = days.get(date);
    if (list === undefined) days.set(date, [entry]);
    else list.push(entry);
  }
  return new Map(
    [...days.keys()]
      .toSorted()
      .map((date) => [date, Object.freeze({ date, entries: Object.freeze(days.get(date) ?? []) })]),
  );
}

/**
 * The entries grouped by the date their timestamp names, oldest first:
 * the same frozen days `storeLogDays` returns, for a caller that has
 * already read the events itself (the OKF export's shared-only days).
 */
export function groupLogDays(entries: ReadonlyArray<BrainLogEntry>): LogDay[] {
  return [...groupByDay(entries).values()];
}

/**
 * The log of `vault` for a reader that walks it by day: the day files
 * (`listLogDates`, `readLogDay`) on an unswitched machine, the store's
 * `log-event` records on a store-only one (read once per read pass).
 *
 * The store log is read only when it is first needed. A reader with a
 * `from`/`to` window reads the shards that can hold those days, and so
 * does a single `day()` asked outside a read pass; walking the open
 * `dates` reads the whole log once.
 */
export function logDayReader(
  vault: string | null,
  options: LogDayReaderOptions = {},
): LogDayReader {
  const readContext = {
    vault,
    ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
  };
  const context: LogDaysContext = {
    ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
    ...(options.eventTypes !== undefined ? { eventTypes: options.eventTypes } : {}),
  };
  const typed = options.eventTypes !== undefined ? { eventTypes: options.eventTypes } : {};
  const inRange = (date: string): boolean =>
    (options.from === undefined || date >= options.from) &&
    (options.to === undefined || date <= options.to);
  if (readSource(readContext).kind === "legacy") {
    const root = legacyVaultOf(vault, "logDayReader");
    // The log folder is listed once, when the dates are asked for, and the
    // one listing serves every day read after it: a walk over the days of
    // years would otherwise list the folder once per day. A reader of one
    // day (`o2b://log/{date}`) never asks for the dates.
    let shards: ReadonlyArray<LogShardFile> | undefined;
    let dates: ReadonlyArray<string> | undefined;
    return {
      stored: false,
      get dates() {
        shards ??= listLogShardFiles(root);
        return (dates ??= [...new Set(shards.map((f) => f.date))].toSorted().filter(inRange));
      },
      day: (date) => readLogDay(root, date, shards),
    };
  }
  const windowed = options.from !== undefined || options.to !== undefined;
  let byDate: Map<string, LogDay> | null = null;
  const load = (): Map<string, LogDay> => {
    if (byDate !== null) return byDate;
    if (options.reading !== undefined) {
      const { reading, from = WHOLE_LOG.from, eventTypes } = options;
      const days = daysHeld(reading, from, readContext, eventTypes);
      byDate = new Map(days.map((d) => [d.date, d] as const));
    } else if (windowed && passCache === null) {
      stats.storeReads += 1;
      const range = { from: options.from ?? WHOLE_LOG.from, to: options.to ?? WHOLE_LOG.to };
      byDate = groupByDay(
        (readStoreLogEvents(range, readContext, typed) ?? []).map((e) => e.entry),
      );
    } else {
      byDate = new Map((storeLogDays(vault, context) ?? []).map((d) => [d.date, d] as const));
    }
    return byDate;
  };
  return {
    stored: true,
    get dates() {
      return [...load().keys()].filter(inRange);
    },
    day: (date) => {
      // A window bounds the dates listed, not the days answered: a day
      // outside it is read on its own, as the legacy reader reads any day.
      // (A read pass caches the whole log, which holds every day.)
      if (windowed && passCache === null && !inRange(date)) {
        const events = readStoreLogEvents({ from: date, to: date }, readContext, typed) ?? [];
        return { entries: events.map((e) => e.entry) };
      }
      if (byDate !== null || passCache !== null || windowed) {
        return load().get(date) ?? { entries: [] };
      }
      const events = readStoreLogEvents({ from: date, to: date }, readContext, typed) ?? [];
      return { entries: events.map((e) => e.entry) };
    },
  };
}

/** One day of the log with the device (a day file's shard id) of each entry. */
export interface LogDayWithDevices {
  readonly date: string;
  readonly entries: ReadonlyArray<BrainLogEntry>;
  /** Parallel to `entries`: the shard id of a day file, the device of a store record. */
  readonly entryShardIds: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<BrainLogParseWarning>;
  /**
   * Parallel to `entries`, store records only: each record's clock, which
   * orders one device's events by append whatever their timestamps say.
   */
  readonly entryHlcs?: ReadonlyArray<string>;
}

/**
 * The log by day with each entry's device, for readers that filter or
 * group by device: the day files and their shard ids on an unswitched
 * machine, the store's `log-event` records and their devices on a
 * store-only one. Days outside `[fromDate, toDate]` (inclusive
 * `YYYY-MM-DD`, either open) are not read.
 */
export function logDaysWithDevices(
  vault: string,
  fromDate: string | null,
  toDate: string | null,
  context: LogDaysContext = {},
): LogDayWithDevices[] {
  const inRange = (date: string): boolean =>
    (fromDate === null || date >= fromDate) && (toDate === null || date <= toDate);
  const stored = readStoreLogEvents(
    { from: fromDate ?? WHOLE_LOG.from, to: toDate ?? WHOLE_LOG.to },
    { vault, ...(context.configPath !== undefined ? { configPath: context.configPath } : {}) },
  );
  if (stored === null) {
    const shards = listLogShardFiles(vault);
    return listLogDates(vault)
      .filter(inRange)
      .map((date) => {
        const day = readLogDay(vault, date, shards);
        return {
          date,
          entries: day.entries,
          entryShardIds: day.entryShardIds,
          warnings: day.warnings,
        };
      });
  }
  const byDate = new Map<string, { entries: BrainLogEntry[]; devices: string[]; hlcs: string[] }>();
  for (const event of stored) {
    const date = event.entry.timestamp.slice(0, 10);
    const day = byDate.get(date) ?? { entries: [], devices: [], hlcs: [] };
    day.entries.push(event.entry);
    day.devices.push(event.device);
    day.hlcs.push(event.hlc);
    byDate.set(date, day);
  }
  return [...byDate.keys()].toSorted().map((date) => ({
    date,
    entries: byDate.get(date)!.entries,
    entryShardIds: byDate.get(date)!.devices,
    entryHlcs: byDate.get(date)!.hlcs,
    warnings: [],
  }));
}
