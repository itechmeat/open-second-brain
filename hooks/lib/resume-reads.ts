/**
 * What the session-resume hook reads of earlier sessions (change
 * session-start-context, design D5): the handoffs and digests of the last
 * month and this device's own log events, from the newest part of each
 * alone, so a start costs the same on a small brain and a large one.
 *
 * On a store the last bytes of each shard of the present and the previous
 * month are read, of the shared partition only: a record that names a
 * private page lives in the private one and is not opened. On a vault
 * without one, the pages and ledger files the store replaces are read,
 * bounded the same way. A page marked private is handed on as such, without
 * its text being shown: that its session left it still counts.
 *
 * Every part may be cut short by the deadline or an unreadable file. What
 * was not read is then unknown, and `recordsSince` says from when on the
 * handoffs and digests are whole.
 */

import { closeSync, constants, fstatSync, openSync, readdirSync, readSync } from "node:fs";
import { join } from "node:path";

import { continuityLogDir } from "../../src/core/audit/continuity/store.ts";
import { listLogShardFiles, readLogDay } from "../../src/core/brain/log-jsonl.ts";
import { isOwnRegularFile, readOwnRegularFile } from "../../src/core/fs/index.ts";
import {
  BRAIN_LOG_EVENT_KIND,
  isTombstoned,
  REMOTE_DENY_VISIBILITY_TOKEN,
  remoteDenyVisibilityTokens,
} from "../../src/core/paths/index.ts";
import type {
  ProjectHistoryResumeGroup,
  ResumeEvent,
  ResumeRecord,
} from "../../src/core/project-history/index.ts";
import { LEDGER_ROW_KIND, LOG_EVENT_KIND } from "../../src/core/store/constants.ts";
import { recordAuthority, RegisterSet, TOMBSTONE } from "../../src/core/store/fold.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { resolveConfiguredStoreRoot } from "../../src/core/store/store-paths.ts";
import {
  parseHlc,
  partitionDir,
  prepareRecords,
  shardRelPath,
  type StoreRecord,
  type StreamRef,
} from "../../src/core/store-engine/index.ts";
import { sessionKey } from "../../src/core/text/index.ts";
import type { FrontmatterMap } from "../../src/core/text/index.ts";
import { parseFrontmatterTextWithNotices } from "../../src/core/vault.ts";

const MIB = 1024 * 1024;
/** The newest part read of one shard of the log and of the stream that holds handoffs. */
export const RESUME_EVENTS_TAIL_BYTES = 4 * MIB;
/** The newest part read of one shard of the ledger that holds the digests. */
export const RESUME_LEDGER_TAIL_BYTES = 8 * MIB;

/** How many days of the log a vault without a store is read back. */
const VAULT_LOG_DAYS = 7;
/** How many handoff pages of a vault are read at most, the newest first. */
const VAULT_HANDOFF_PAGES = 40;
const PAGE_MAX_BYTES = 256 * 1024;

const DAY_MS = 24 * 60 * 60_000;
const DIGEST_KIND = "session_summary_digest";

/** What was read. */
export interface ResumeReads {
  readonly records: ReadonlyArray<ResumeRecord>;
  readonly recordsSince: string | null;
  readonly events: ReadonlyArray<ResumeEvent>;
}

/** Where to read, and until when. */
export interface ResumeReadInput {
  /** The brain store, or the vault of a machine that has none in use. */
  readonly from: { readonly kind: "store" } | { readonly kind: "vault"; readonly vault: string };
  readonly device: string;
  readonly now: Date;
  /** Epoch milliseconds after which no read is started or continued. */
  readonly deadline: number;
  readonly parse: Pick<ProjectHistoryResumeGroup, "digestRecord" | "handoffRecord">;
}

/** Thrown by the checkpoint of a read whose time ran out. */
class OutOfTime extends Error {}

/** One part of the read: its values and from when on it is whole. */
interface Part<T> {
  readonly values: ReadonlyArray<T>;
  readonly since: string | null;
}

export function readResumeFacts(input: ResumeReadInput): ResumeReads {
  const read =
    input.from.kind === "store"
      ? storeParts(input, resolveConfiguredStoreRoot().root)
      : vaultParts(input, input.from.vault);
  const handoffs = part(read.handoffs);
  const events = part(read.events);
  const digests = part(read.digests);
  return {
    records: [...handoffs.values, ...digests.values],
    recordsSince:
      handoffs.since === null || digests.since === null
        ? null
        : later(handoffs.since, digests.since),
    // Without the whole tail a session's end may be missing from it.
    events: events.since === null ? [] : events.values,
  };
}

function part<T>(read: () => Part<T>): Part<T> {
  try {
    return read();
  } catch {
    return { values: [], since: null };
  }
}

function later(a: string, b: string): string {
  return Date.parse(a) > Date.parse(b) ? a : b;
}

interface Parts {
  readonly handoffs: () => Part<ResumeRecord>;
  readonly events: () => Part<ResumeEvent>;
  readonly digests: () => Part<ResumeRecord>;
}

function checkpointOf(input: ResumeReadInput): () => void {
  return () => {
    if (Date.now() > input.deadline) throw new OutOfTime();
  };
}

/** `YYYY-MM` of the present month and the one before. */
function months(now: Date): ReadonlyArray<string> {
  const month = (by: number): string =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + by, 1)).toISOString().slice(0, 7);
  return [month(-1), month(0)];
}

const LANE_KINDS: ReadonlySet<string> = new Set(["lane-entry", "lane-entry-remove"]);
const HANDOFF_LANE = "handoffs";

function storeParts(input: ResumeReadInput, root: string): Parts {
  const { device, now, parse } = input;
  const read = (
    ref: StreamRef,
    tailBytes: number,
    keep: (record: StoreRecord) => boolean,
    only?: string,
  ): Part<StoreRecord> => {
    const wanted = months(now);
    // When each shard's tail begins: a shard read in part is whole from there.
    const begins = new Map<string, string>();
    const found = readStreamRecords(root, "shared", ref, {
      tailBytes,
      month: (month) => wanted.includes(month),
      checkpoint: checkpointOf(input),
      keep: (record) => {
        const at = new Date(parseHlc(record.hlc)!.physical).toISOString();
        const rel = shardRelPath(ref, record.device, at.slice(0, 7));
        if (!begins.has(rel)) begins.set(rel, at);
        return keep(record);
      },
      ...(only !== undefined ? { device: only } : {}),
    });
    let since: string | null = `${wanted[0]!}-01T00:00:00.000Z`;
    if (found.unreadable.length > 0) since = null;
    for (const rel of found.cut ?? []) {
      const begin = begins.get(rel);
      since = since === null || begin === undefined ? null : later(since, begin);
    }
    return { values: found.records, since };
  };
  return {
    handoffs: () => {
      const entries = read(
        { stream: "events" },
        RESUME_EVENTS_TAIL_BYTES,
        (record) => LANE_KINDS.has(record.kind) && record.body["lane"] === HANDOFF_LANE,
      );
      return { values: foldHandoffs(entries.values, parse), since: entries.since };
    },
    events: () => {
      const events = read(
        { stream: "log" },
        RESUME_EVENTS_TAIL_BYTES,
        (record) =>
          record.kind === LOG_EVENT_KIND && SHOWN[String(record.body["event_type"])] !== undefined,
        device,
      );
      return {
        values: events.values.flatMap((record) => {
          const { timestamp, event_type: type, body } = record.body;
          return eventOf(timestamp, type, body) ?? [];
        }),
        since: events.since,
      };
    },
    digests: () => {
      const rows = read(
        { stream: "ledgers", ledger: "continuity" },
        RESUME_LEDGER_TAIL_BYTES,
        (record) =>
          record.kind === LEDGER_ROW_KIND &&
          (record.body["row"] as { kind?: unknown } | undefined)?.kind === DIGEST_KIND,
      );
      return {
        values: rows.values.flatMap((record) => parse.digestRecord(record.body["row"]) ?? []),
        since: rows.since,
      };
    },
  };
}

/** The present version of each handoff page the records tell of, a removed one left out. */
function foldHandoffs(
  records: ReadonlyArray<StoreRecord>,
  parse: ResumeReadInput["parse"],
): ResumeRecord[] {
  const pages = new RegisterSet<StoreRecord>();
  for (const record of prepareRecords(records).records) {
    const authority = recordAuthority(record);
    const entry = record.body["entry"];
    if (authority === null || typeof entry !== "string") continue;
    pages.offer(entry, {
      record,
      authority,
      value: record.kind === "lane-entry" ? record : TOMBSTONE,
    });
  }
  return pages.keys().flatMap((entry) => {
    const page = pages.get(entry)?.value;
    if (page === null || page === undefined) return [];
    const { fields, text } = page.body;
    if (typeof fields !== "object" || fields === null || typeof text !== "string") return [];
    return handoffOf(fields as FrontmatterMap, text, parse) ?? [];
  });
}

/** Text a page marks private inside itself. */
const PRIVATE_REGION = /<private\b/i;

function handoffOf(
  fields: FrontmatterMap,
  text: string,
  parse: ResumeReadInput["parse"],
): ResumeRecord | null {
  if (isTombstoned(fields)) return null;
  const hidden =
    remoteDenyVisibilityTokens(fields).includes(REMOTE_DENY_VISIBILITY_TOKEN) ||
    PRIVATE_REGION.test(text);
  return parse.handoffRecord({ fields, text, private: hidden });
}

/** The events a start reads, with the word each is shown under. */
const SHOWN: Readonly<Record<string, string>> = {
  [BRAIN_LOG_EVENT_KIND.note]: "note",
  [BRAIN_LOG_EVENT_KIND.decisionRecord]: "decision",
  [BRAIN_LOG_EVENT_KIND.decisionResolved]: "decision",
  [BRAIN_LOG_EVENT_KIND.sessionLifecycle]: "session",
};

const SESSION_END = "SessionEnd";

function eventOf(timestamp: unknown, type: unknown, body: unknown): ResumeEvent | null {
  const kind = typeof type === "string" ? SHOWN[type] : undefined;
  if (kind === undefined || typeof timestamp !== "string") return null;
  if (typeof body !== "object" || body === null) return null;
  const value = (key: string): string | null => {
    const found = (body as Record<string, unknown>)[key];
    return typeof found === "string" && found.trim() !== "" ? found : null;
  };
  const lifecycle = type === BRAIN_LOG_EVENT_KIND.sessionLifecycle;
  const host = lifecycle ? value("session_id") : null;
  const text = lifecycle
    ? null
    : kind === "note"
      ? value("text")
      : [value("title"), value("chosen") ?? value("choice")].filter((v) => v !== null).join(": ");
  return {
    at: timestamp,
    kind,
    sessions: [value("writer_session"), host === null ? null : sessionKey(host)].filter(
      (stamp) => stamp !== null,
    ),
    agent: value("agent"),
    project: value("project"),
    text: text === null || text === "" ? null : text,
    ends: lifecycle && value("event") === SESSION_END,
  };
}

function vaultParts(input: ResumeReadInput, vault: string): Parts {
  const { device, now, parse } = input;
  const checkpoint = checkpointOf(input);
  return {
    handoffs: () => {
      const dir = join(vault, "Brain", HANDOFF_LANE);
      const names = namesIn(dir)
        .filter((name) => /^\d{4}-\d{2}-\d{2}-.+\.md$/.test(name))
        .toSorted()
        .toReversed();
      const read = names.slice(0, VAULT_HANDOFF_PAGES);
      const values = read.flatMap((name) => {
        checkpoint();
        const text = readOwnRegularFile(join(dir, name), PAGE_MAX_BYTES, { whole: true });
        // A page that cannot be read may be the one its session left.
        if (text === null) throw new Error(`${name} cannot be read`);
        const [fields, body] = parseFrontmatterTextWithNotices(text);
        return handoffOf(fields, body, parse) ?? [];
      });
      // A page is named by its day: those of the last day read may be cut.
      const last = names.length > read.length ? read.at(-1)!.slice(0, 10) : null;
      const since = last === null ? 0 : Date.parse(last) + DAY_MS;
      return { values, since: new Date(since).toISOString() };
    },
    events: () => {
      const from = new Date(now.getTime() - (VAULT_LOG_DAYS - 1) * DAY_MS).toISOString();
      const shards = listLogShardFiles(vault).filter(
        (file) =>
          file.date >= from.slice(0, 10) && (file.shardId === device || file.shardId === ""),
      );
      const values = [...new Set(shards.map((file) => file.date))].toSorted().flatMap((date) => {
        checkpoint();
        return readLogDay(vault, date, shards).entries.flatMap((entry) => {
          if (namesPrivateDecision(vault, entry.body)) return [];
          return (
            eventOf(entry.timestamp, entry.eventType, { agent: entry.agent, ...entry.body }) ?? []
          );
        });
      });
      return { values, since: from };
    },
    digests: () => {
      const dir = continuityLogDir(vault);
      const wanted = months(now);
      let since = `${wanted[0]!}-01T00:00:00.000Z`;
      const values: ResumeRecord[] = [];
      for (const name of namesIn(dir)) {
        if (!/^\d{4}-\d{2}(?:\.[a-z0-9-]+)?\.jsonl$/.test(name)) continue;
        if (!wanted.includes(name.slice(0, 7))) continue;
        checkpoint();
        const tail = readLines(join(dir, name), RESUME_LEDGER_TAIL_BYTES);
        let first: string | null = null;
        for (const line of tail.lines) {
          first ??= /"createdAt":"([^"]+)"/.exec(line)?.[1] ?? null;
          if (!line.includes(DIGEST_KIND)) continue;
          const record = parse.digestRecord(parsed(line));
          if (record !== null) values.push(record);
        }
        if (tail.cut) {
          if (first === null) throw new Error(`${name} has no line in its newest part`);
          since = later(since, first);
        }
      }
      return { values, since };
    },
  };
}

/** Whether an event is of a decision whose page is marked private. */
function namesPrivateDecision(vault: string, body: Readonly<Record<string, unknown>>): boolean {
  const link = body["decision"];
  const id = typeof link === "string" ? /^\[\[([^\]/\\|]+)\]\]$/.exec(link)?.[1] : undefined;
  if (id === undefined) return false;
  const path = join(vault, "Brain", "decisions", `${id}.md`);
  const text = readOwnRegularFile(path, PAGE_MAX_BYTES, { whole: true });
  if (text === null) return isOwnRegularFile(path);
  return remoteDenyVisibilityTokens(parseFrontmatterTextWithNotices(text)[0]).includes(
    REMOTE_DENY_VISIBILITY_TOKEN,
  );
}

/** The files of a folder, none when it is not there; any other failure is the caller's. */
function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function parsed(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/** The whole lines in the last `bytes` bytes of a file, and whether more stands before them. */
function readLines(path: string, bytes: number): { lines: string[]; cut: boolean } {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const { size } = fstatSync(fd);
    const start = Math.max(0, size - bytes);
    const buffer = Buffer.alloc(size - start);
    let filled = 0;
    while (filled < buffer.length) {
      const count = readSync(fd, buffer, filled, buffer.length - filled, start + filled);
      if (count === 0) break;
      filled += count;
    }
    const text = buffer.toString("utf8", 0, filled);
    const from = start === 0 ? 0 : text.indexOf("\n") + 1;
    const cut = start > 0;
    return { lines: cut && from === 0 ? [] : text.slice(from).split("\n"), cut };
  } finally {
    closeSync(fd);
  }
}
