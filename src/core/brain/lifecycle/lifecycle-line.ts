/**
 * What the lifecycle log says of one session event, asked by the capture at
 * every attempt before it writes: does the line of the event stand, is this
 * end the second firing of one that is recorded, did the session go on.
 *
 * Read from the newest line back. A store shard is in the order it was
 * written, and a line is never written before its event, so the read stops
 * at the first record older than the event (and the ten minutes two firings
 * are compared over). Every partition and every month in between is read. A
 * day file of a vault carries the event's time and not the time of the
 * write, so its days are read whole, from that of the event to the last.
 *
 * The later of two firings may be captured first, so the look for an end
 * goes both ways. A doubled line is preferred to a lost end: whatever is
 * unclear makes two.
 *
 * A log that cannot be read (busy, unreachable, not permitted) gives no
 * answer but its error: the line may stand there, and the place may take a
 * second one a moment later. Damaged lines are passed over, since no repeat
 * would read them.
 */

import { closeSync, readSync, statSync } from "node:fs";

import { BRAIN_LOG_EVENT_KIND, isoDate } from "../../paths/index.ts";
import { LOG_EVENT_KIND } from "../../store/constants.ts";
import { readSource, type ReadContext } from "../../store/read/read-context.ts";
import { readStreamRecords } from "../../store/read/stream-read.ts";
import { openRegularFileForRead } from "../../store/safe-fs.ts";
import { listShards } from "../../store/shard-list.ts";
import { resolveConfiguredStoreRoot } from "../../store/store-paths.ts";
import {
  NoStoreError,
  parseHlc,
  partitionDir,
  STORE_PARTITIONS,
  type StorePartition,
} from "../../store-engine/index.ts";
import { scanLinesFromEnd } from "../log-append-io.ts";
import { listLogShardFiles } from "../log-jsonl.ts";
import { brainDirs } from "../paths.ts";

/** How far apart two firings of one end may be. */
export const REPEATED_END_MS = 10 * 60_000;

/** The field of a lifecycle line that names the captured event. */
export const LIFECYCLE_EVENT_ID_FIELD = "event_id";

/** The field of an end's line that holds the size of the transcript, in bytes. */
export const LIFECYCLE_TRANSCRIPT_BYTES_FIELD = "transcript_bytes";

/** The event that closes a session. */
export const SESSION_END_EVENT = "SessionEnd";

const SECOND_MS = 1000;

const LOG = Object.freeze({ stream: "log" as const });

/** Bytes read from the end of a shard at first; a read that falls short takes four times as much. */
const FIRST_TAIL_BYTES = 256 * 1024;
const TAIL_GROWTH = 4;

/** The event a line is looked for. */
export interface LifecycleLineQuery {
  /** The id its line carries. */
  readonly eventId: string;
  /** Its session, when the host named one. */
  readonly sessionId?: string | undefined;
  /** The stamp its lines carry when a launcher named the session (`writer_session`). */
  readonly writerSession?: string | undefined;
  /** The time of the event. */
  readonly at: Date;
  /** For an end: the size of the transcript when it fired, when it had one. */
  readonly transcriptBytes?: number | undefined;
  /**
   * The times (ms) of the session's events that are no end and have no line
   * yet, because they wait in the outbox or are parked there.
   */
  readonly othersAt?: ReadonlyArray<number> | undefined;
}

/** What the log says of an event. */
export interface LifecycleLineFound {
  /** A line carries the event's id: all of the event is stored. */
  readonly byEventId: boolean;
  /**
   * Said of an end: another end of the session stands at most
   * {@link REPEATED_END_MS} away, before it or after it, with the same size
   * of the transcript, and nothing else of the session lies between them. The
   * event is then the second firing of that end.
   */
  readonly endedWithin: boolean;
  /** The session has a later line that is no end: it runs again. */
  readonly resumedAfter: boolean;
  /**
   * Another session under the launcher's name of this one has a later line
   * that is no end: what is kept under that name is its own by now.
   */
  readonly relaunchedAfter: boolean;
}

/** One lifecycle line as far as the question reads it. */
interface LifecycleLine {
  /** Its time, to the second. */
  readonly atMs: number;
  /** Orders the lines of one second; of two with one order the later read is the newer. */
  readonly order: number;
  readonly event: unknown;
  readonly eventId: unknown;
  readonly ofSession: boolean;
  /** Of another session with the same `writer_session`. */
  readonly ofLauncher: boolean;
  readonly transcriptBytes: number | undefined;
}

/** Look for the lifecycle line of an event in the log of `place`; throws when it cannot be read. */
export function findLifecycleLine(
  place: ReadContext,
  query: LifecycleLineQuery,
): LifecycleLineFound {
  const source = readSource(place);
  if (source.kind === "legacy") return answerOf(vaultLines(source.vault, query), query);
  if (source.store === null)
    throw new NoStoreError(resolveConfiguredStoreRoot(place.configPath).root);
  // A clock that was set back after the event writes lines that look older.
  const since = Math.min(query.at.getTime(), Date.now()) - REPEATED_END_MS;
  const { root, partitions } = source.store;
  const lines = STORE_PARTITIONS.filter((partition) => partitions.has(partition)).flatMap(
    (partition) => storeLines(root, partition, query, since),
  );
  return answerOf(lines, query);
}

function answerOf(
  lines: ReadonlyArray<LifecycleLine>,
  query: LifecycleLineQuery,
): LifecycleLineFound {
  const others = lines
    .filter((line) => line.ofSession && line.eventId !== query.eventId)
    .toSorted((a, b) => a.atMs - b.atMs || a.order - b.order);
  // A line knows its second only: one of the event's own second counts as before it.
  const second = Math.floor(query.at.getTime() / SECOND_MS) * SECOND_MS;
  const after = others.filter((line) => line.atMs > second);
  const neighbours = [others.findLast((line) => line.atMs <= second), after[0]];
  return {
    byEventId: lines.some((line) => line.eventId === query.eventId),
    endedWithin: neighbours.some((line) => line !== undefined && isSameEnd(line, query, second)),
    resumedAfter: after.some((line) => line.event !== SESSION_END_EVENT),
    // Another session's start in the second of this end lies behind it: `/clear` does both at once.
    relaunchedAfter: lines.some(
      (line) => line.ofLauncher && line.atMs >= second && line.event !== SESSION_END_EVENT,
    ),
  };
}

/** Whether the neighbouring `line` records the end that `query` asks for. */
function isSameEnd(line: LifecycleLine, query: LifecycleLineQuery, second: number): boolean {
  if (line.event !== SESSION_END_EVENT) return false;
  if (Math.abs(line.atMs - second) > REPEATED_END_MS) return false;
  if (line.transcriptBytes !== query.transcriptBytes) return false;
  // The line may stand for any moment of its second.
  const from = Math.min(line.atMs, query.at.getTime());
  const to = Math.max(line.atMs + SECOND_MS, query.at.getTime());
  return !(query.othersAt ?? []).some((other) => other >= from && other <= to);
}

/** The line of a log event, or `null` for one of another kind, event and session. */
function lineOf(
  at: unknown,
  type: unknown,
  body: unknown,
  order: number,
  query: LifecycleLineQuery,
): LifecycleLine | null {
  if (type !== BRAIN_LOG_EVENT_KIND.sessionLifecycle || typeof at !== "string") return null;
  if (typeof body !== "object" || body === null) return null;
  const atMs = Date.parse(at);
  if (Number.isNaN(atMs)) return null;
  const fields = body as Readonly<Record<string, unknown>>;
  const eventId = fields[LIFECYCLE_EVENT_ID_FIELD];
  const ofSession = query.sessionId !== undefined && fields["session_id"] === query.sessionId;
  const ofLauncher =
    !ofSession &&
    query.writerSession !== undefined &&
    fields["writer_session"] === query.writerSession;
  if (eventId !== query.eventId && !ofSession && !ofLauncher) return null;
  const bytes = fields[LIFECYCLE_TRANSCRIPT_BYTES_FIELD];
  return {
    atMs,
    order,
    event: fields["event"],
    eventId,
    ofSession,
    ofLauncher,
    transcriptBytes: bytes === undefined ? undefined : Number(bytes),
  };
}

/** The lines of one partition, from the end of each shard back to `since`. */
function storeLines(
  root: string,
  partition: StorePartition,
  query: LifecycleLineQuery,
  since: number,
): LifecycleLine[] {
  const firstMonth = new Date(since).toISOString().slice(0, "YYYY-MM".length);
  for (let tailBytes = FIRST_TAIL_BYTES; ; tailBytes *= TAIL_GROWTH) {
    const lines: LifecycleLine[] = [];
    const read = readStreamRecords(root, partition, LOG, {
      tailBytes,
      month: (month) => month >= firstMonth,
      keep: ({ kind, hlc, body }) => {
        if (kind !== LOG_EVENT_KIND) return false;
        const order = parseHlc(hlc)?.physical ?? 0;
        const line = lineOf(body["timestamp"], body["event_type"], body["body"], order, query);
        if (line !== null) lines.push(line);
        return false;
      },
    });
    requireReadable(partitionDir(root, partition), read.unreadable);
    const short = (read.cut ?? []).some(({ begins }) => {
      const first = begins === null ? null : parseHlc(begins);
      return first === null || first.physical >= since;
    });
    if (!short) return lines;
  }
}

/**
 * Throw why the log shards a read left out, or read in part, cannot be
 * opened. One that opens is damaged, and what could be read of it stands.
 */
function requireReadable(partitionRoot: string, unreadable: ReadonlyArray<string>): void {
  if (unreadable.length === 0) return;
  const named = new Set(unreadable);
  for (const shard of listShards(partitionRoot, LOG)) {
    if (!named.has(shard.rel)) continue;
    const fd = openRegularFileForRead(shard.path, partitionRoot);
    if (fd === null) continue;
    try {
      readSync(fd, Buffer.alloc(1), 0, 1, 0);
    } finally {
      closeSync(fd);
    }
  }
}

/** The lines of the vault's day files that can hold the event, its neighbours or a resume. */
function vaultLines(vault: string, query: LifecycleLineQuery): LifecycleLine[] {
  const firstDay = isoDate(new Date(query.at.getTime() - REPEATED_END_MS));
  const lines: LifecycleLine[] = [];
  requireListable(brainDirs(vault).log);
  for (const shard of listLogShardFiles(vault)) {
    if (shard.ext !== "jsonl" || shard.date < firstDay) continue;
    let order = 0;
    scanLinesFromEnd(shard.path, (text) => {
      order -= 1;
      const line = vaultLine(text, order, query);
      if (line !== null) lines.push(line);
      return null;
    });
  }
  return lines;
}

/** A folder that is not there holds no line; any other failure of the look at it is thrown. */
function requireListable(dir: string): void {
  try {
    statSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

function vaultLine(text: string, order: number, query: LifecycleLineQuery): LifecycleLine | null {
  // Most rows of a day are of other events: only a row that can match is parsed.
  if (!text.includes(BRAIN_LOG_EVENT_KIND.sessionLifecycle)) return null;
  let row: unknown;
  try {
    row = JSON.parse(text);
  } catch {
    // A torn row; the readers of the day file name it.
    return null;
  }
  if (typeof row !== "object" || row === null) return null;
  const { ts, kind, payload } = row as Readonly<Record<string, unknown>>;
  return lineOf(ts, kind, payload, order, query);
}
