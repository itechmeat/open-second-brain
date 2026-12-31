/**
 * The newest event of the log that a caller accepts, found without parsing
 * the log's history (`../prefix-yield.ts`, design D6.4 of the change
 * lighter-faster-context).
 *
 * The memory holds, per shard, where the {@link KEPT} newest events of one
 * question lie, each with the name the caller judges it by: never what the
 * event says. The caller judges the names live, newest first, and the event
 * it accepts is read from its line and verified like any other.
 */

import type { BrainLogEntry } from "../../brain/log.ts";
import { compareRecords, type StorePartition, type StoreRecord } from "../../store-engine/index.ts";
import { LOG_EVENT_KIND } from "../constants.ts";
import { readPrefixYields, type YieldQuestion } from "../prefix-yield.ts";
import { scanShard } from "../reader.ts";
import { logEntryOf, unaskedLogLine, type LogDateRange } from "./log-events.ts";
import { readSource, type ReadContext } from "./read-context.ts";
import { activeStoreReadView } from "./read-view.ts";

/** The events one shard keeps of a question. */
const KEPT = 20;

/** Where one event lies: its record id and clock, its instant and name, the place and length of its line. */
type EventPlace = readonly [
  id: string,
  hlc: string,
  at: string,
  name: string,
  offset: number,
  length: number,
];

interface NewestEvents {
  /** Newest first, {@link KEPT} at the most. */
  readonly events: ReadonlyArray<EventPlace>;
  /** Whether the shard held older ones that are not kept. */
  readonly more: boolean;
}

/** Which events of the log a caller is after. */
export interface NewestEventQuestion {
  /** Names the memory: lower-case words joined by hyphens. */
  readonly name: string;
  /** Raised with every change of {@link nameOf} or of the range. */
  readonly version: number;
  /** The days an event may be dated in, as a reading of the log is asked for them. */
  readonly range: LogDateRange;
  readonly eventTypes: ReadonlySet<string>;
  /** The name the event is judged by, or `null` for an event the caller is not after. */
  readonly nameOf: (entry: BrainLogEntry) => string | null;
}

/** An event with what orders it: its instant, then the fold order of its record. */
interface Placed {
  readonly event: EventPlace;
  readonly record: StoreRecord;
}

function placed(event: EventPlace, device: string): Placed {
  // What the fold order compares of a record, and nothing else of it.
  return { event, record: { id: event[0], hlc: event[1], device } as StoreRecord };
}

/** Newest first: the order of the log's days, turned round. */
function newestFirst(a: Placed, b: Placed): number {
  if (a.event[2] !== b.event[2]) return a.event[2] < b.event[2] ? 1 : -1;
  return compareRecords(b.record, a.record);
}

function isEventPlace(raw: unknown): raw is EventPlace {
  return (
    Array.isArray(raw) &&
    raw.length === 6 &&
    raw.slice(0, 4).every((part) => typeof part === "string") &&
    raw.slice(4).every((part) => Number.isSafeInteger(part) && part >= 0)
  );
}

function yieldQuestion(question: NewestEventQuestion): YieldQuestion<NewestEvents> {
  const { eventTypes, range } = question;
  return {
    name: question.name,
    version: question.version,
    passOver: (text, device) => unaskedLogLine(text, device, eventTypes),
    collect: (kept) => {
      let events: Placed[] = [];
      let more = kept?.more ?? false;
      let early = kept?.events ?? [];
      /** Keep the newest; what a shard holds of one device's records orders by that device. */
      const trim = (): void => {
        events.sort(newestFirst);
        if (events.length > KEPT) more = true;
        events = events.slice(0, KEPT);
      };
      return {
        add: ({ record, bodyState, offset, length }) => {
          if (early.length > 0) {
            events.push(...early.map((event) => placed(event, record.device)));
            early = [];
          }
          if (record.kind !== LOG_EVENT_KIND || bodyState === "pending") return;
          // Before an entry is made of it: hardly a line of a long log is asked for.
          const type = record.body["event_type"];
          if (typeof type !== "string" || !eventTypes.has(type)) return;
          const entry = logEntryOf(record);
          if (entry === null) return;
          const date = entry.timestamp.slice(0, 10);
          if (date < range.from || date > range.to) return;
          const name = question.nameOf(entry);
          if (name === null) return;
          events.push(
            placed([record.id, record.hlc, entry.timestamp, name, offset, length], record.device),
          );
          if (events.length > 10 * KEPT) trim();
        },
        done: () => {
          if (early.length > 0) return { events: early, more };
          trim();
          return { events: events.map(({ event }) => event), more };
        },
      };
    },
    parse: (raw) => {
      const { events, more } = (raw ?? {}) as { events?: unknown; more?: unknown };
      return Array.isArray(events) &&
        events.length <= KEPT &&
        events.every(isEventPlace) &&
        typeof more === "boolean"
        ? { events, more }
        : null;
    },
  };
}

/** What {@link findNewestEvent} found. */
export interface NewestEvent {
  /** The newest accepted event, or `null` when the log holds none. */
  readonly entry: BrainLogEntry | null;
}

/**
 * The newest event of `question` whose name `accepts` takes, as a walk over
 * the whole log finds it. `null` when this cannot tell and the caller reads
 * the log: on a machine that is not on the store, inside the view of a dream
 * window, or when none of the kept events is accepted and one that a shard
 * did not keep could be.
 */
export function findNewestEvent(
  question: NewestEventQuestion,
  accepts: (name: string) => boolean,
  context: ReadContext = {},
): NewestEvent | null {
  if (activeStoreReadView() !== null) return null;
  const source = readSource(context);
  if (source.kind === "legacy") return null;
  if (source.store === null) return { entry: null };
  const { shards } = readPrefixYields(source.store, { stream: "log" }, yieldQuestion(question));
  interface Candidate extends Placed {
    readonly partition: StorePartition;
    readonly read: () => BrainLogEntry | null;
  }
  // A record in both partitions counts once, as the private one.
  const byId = new Map<string, Candidate>();
  let horizon: Placed | null = null;
  for (const { partition, shard, partitionRoot, yielded } of shards) {
    const events = yielded.events.map((event) => placed(event, shard.device));
    for (const at of events) {
      const [id, , , , offset, length] = at.event;
      const prior = byId.get(id);
      if (prior !== undefined && (prior.partition === "private" || partition !== "private")) {
        continue;
      }
      byId.set(id, {
        ...at,
        partition,
        read: () => eventAt(shard.path, partitionRoot, id, offset, length),
      });
    }
    const oldest = events.at(-1);
    if (!yielded.more || oldest === undefined) continue;
    if (horizon === null || newestFirst(oldest, horizon) < 0) horizon = oldest;
  }
  for (const candidate of [...byId.values()].toSorted(newestFirst)) {
    // Past the oldest event a shard kept, one it did not keep could be newer.
    if (horizon !== null && newestFirst(candidate, horizon) > 0) return null;
    if (!accepts(candidate.event[3])) continue;
    const entry = candidate.read();
    if (entry === null) return null;
    const own = candidate.partition === "private";
    return { entry: own ? { ...entry, fromPrivatePartition: true } : entry };
  }
  return horizon === null ? { entry: null } : null;
}

/** The event whose line of `length` bytes begins at `offset`, verified; `null` when it is not there. */
function eventAt(
  path: string,
  partitionRoot: string,
  id: string,
  offset: number,
  length: number,
): BrainLogEntry | null {
  let entry: BrainLogEntry | null = null;
  try {
    scanShard(path, { partitionRoot, offset, until: offset + length }, ({ record, bodyState }) => {
      if (record.id === id && bodyState !== "pending") entry = logEntryOf(record);
    });
  } catch {
    return null;
  }
  return entry;
}
