/**
 * What the session-resume hook reads of earlier sessions (change
 * session-start-context, design D5): the handoffs and digests of the last
 * month and this device's own log events, from the newest part of each
 * alone, so a start costs the same on a small brain and a large one.
 *
 * On a store the last bytes of each shard of the present and the previous
 * month are read. What is shown comes from the shared partition alone, and
 * is judged again: a page of the vault or a decision may have been marked
 * private since the record that names it was written. Of the private
 * partition the names of its pages are taken, to judge a text by, and the
 * session and time of its handoffs and digests, those only when there is
 * something of this project to show: that a session left a private record
 * still counts, and where that cannot be known no handoff and no digest is
 * shown. On a vault without a store, the pages and ledger files the store
 * replaces are read, bounded the same way. What a store would keep in its
 * private partition is judged by the same rule: a handoff or a digest is
 * handed on as private, an event is not told.
 *
 * Every part may be cut short by the deadline or an unreadable file. What
 * was not read is then unknown, and `recordsSince` says from when on the
 * handoffs and digests are whole.
 */

import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  openSync,
  readdirSync,
  readSync,
} from "node:fs";
import { join } from "node:path";

import { continuityLogDir, vaultContentJudge } from "../../src/core/audit/continuity/store.ts";
import { listLogShardFiles, readLogDay } from "../../src/core/brain/log-jsonl.ts";
import { BRAIN_ROOT_REL, readOwnRegularFile } from "../../src/core/fs/index.ts";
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
  prepareRecords,
  type StorePartition,
  type StoreRecord,
  type StreamRef,
} from "../../src/core/store-engine/index.ts";
import { sessionKey } from "../../src/core/text/index.ts";
import type { FrontmatterMap } from "../../src/core/text/index.ts";
import {
  brainPathsIn,
  linkTargetsIn,
  parseFrontmatterTextWithNotices,
  pathInVault,
  vaultNoteNames,
  vaultPagesNamedIn,
} from "../../src/core/vault.ts";

const MIB = 1024 * 1024;
/** The newest part read of one shard of the log and of the stream that holds handoffs. */
export const RESUME_EVENTS_TAIL_BYTES = 4 * MIB;
/** The newest part read of one shard of the ledger that holds the digests. */
export const RESUME_LEDGER_TAIL_BYTES = 8 * MIB;

/** How many days of the log a vault without a store is read back. */
const VAULT_LOG_DAYS = 7;
/** How many handoff pages of a vault are read at most, the newest first. */
const VAULT_HANDOFF_PAGES = 400;
const PAGE_MAX_BYTES = 256 * 1024;

const DAY_MS = 24 * 60 * 60_000;
const DIGEST_KIND = "session_summary_digest";

/** What was read. */
export interface ResumeReads {
  readonly records: ReadonlyArray<ResumeRecord>;
  readonly recordsSince: string | null;
  readonly events: ReadonlyArray<ResumeEvent>;
  /** Whether what an event says may be told; past the deadline nothing is. */
  readonly tells: (event: ResumeEvent) => boolean;
}

/** Where to read, and until when. */
export interface ResumeReadInput {
  /** The brain store, or the vault of a machine that has none in use. */
  readonly from:
    | { readonly kind: "store"; readonly vault: string | null }
    | { readonly kind: "vault"; readonly vault: string };
  readonly device: string;
  /** The key of the project whose records and events may be shown. */
  readonly project: string;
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

/** Whether `path` lies in `vault`, by its own path or behind a link. */
export function isInVault(vault: string, path: string): boolean {
  return pathInVault(vault, path) !== null;
}

export function readResumeFacts(input: ResumeReadInput): ResumeReads {
  const read =
    input.from.kind === "store"
      ? storeParts(input, resolveConfiguredStoreRoot().root, input.from.vault)
      : vaultParts(input, input.from.vault);
  const handoffs = part(read.handoffs);
  const events = part(read.events);
  const digests = part(read.digests);
  // Without the whole tail a session's end may be missing from it.
  const told = events.since === null ? [] : events.values;
  const shown = [...handoffs.values, ...digests.values];
  const ofProject = shown.some((record) => record.project === input.project);
  const hidden = told.length === 0 && !ofProject ? NOTHING_HIDDEN : part(read.hidden);
  return {
    // A handoff its owner made private holds back what its session wrote
    // later: not known, none may be shown.
    records: hidden.since === null ? [] : [...shown, ...hidden.values],
    recordsSince: [handoffs.since, digests.since, hidden.since].reduce((a, b) =>
      a === null || b === null ? null : later(a, b),
    ),
    events: told,
    tells: (event) => {
      try {
        checkpointOf(input)();
        return read.tells(event);
      } catch {
        return false;
      }
    },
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
  readonly tells: (event: ResumeEvent) => boolean;
  readonly digests: () => Part<ResumeRecord>;
  /** The private records the other parts do not read, by their session and time alone. */
  readonly hidden: () => Part<ResumeRecord>;
}

const NOTHING_HIDDEN: Part<ResumeRecord> = { values: [], since: new Date(0).toISOString() };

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

const LANE_ENTRY = "lane-entry";
const LANE_KINDS: ReadonlySet<string> = new Set([LANE_ENTRY, "lane-entry-remove"]);
const HANDOFF_LANE = "handoffs";

function storeParts(input: ResumeReadInput, root: string, vault: string | null): Parts {
  const { device, now, parse } = input;
  const bodies = new Map<ResumeEvent, EventBody>();
  let found: Places | undefined;
  const places = (): Places => (found ??= placesOf(sharedPages(), privatePages()));
  const marked = privatePagesOf(vault, (path, at, inVault) => {
    const { place, inLane } = places().of(path);
    if (place !== "unknown") return place === "closed";
    if (inVault) return false;
    // What is named by its place in a lane is a page of it, older than the
    // part that was read, unless it is a pattern or the rest of a sentence.
    if (inLane) return !/[\s*<>{}]/.test(path);
    if (path.startsWith(`${BRAIN_ROOT_REL}/`)) return false;
    // It may have left the shared partition in a part that was not read.
    const { since } = sharedPages();
    return since === null || !(Date.parse(at) >= Date.parse(since));
  });
  /** A record with what its pages say of it now. */
  const judged = (record: ResumeRecord): ResumeRecord => {
    if (record.private) return record;
    // A handoff for another project holds back what its session left in this one.
    if (record.kind === "digest" && record.project !== input.project) return record;
    checkpointOf(input)();
    return marked.namedBy(record) ? markOf(record) : record;
  };
  const read = (
    partition: StorePartition,
    ref: StreamRef,
    tailBytes: number | undefined,
    keep: (record: StoreRecord) => boolean,
    only?: string,
  ): Part<StoreRecord> => {
    const wanted = months(now);
    const found = readStreamRecords(root, partition, ref, {
      ...(tailBytes !== undefined ? { tailBytes } : {}),
      month: (month) => wanted.includes(month),
      checkpoint: checkpointOf(input),
      keep,
      ...(only !== undefined ? { device: only } : {}),
    });
    let since: string | null = `${wanted[0]!}-01T00:00:00.000Z`;
    if (found.unreadable.length > 0) since = null;
    // A shard read in part is whole from its first record read.
    for (const { begins } of found.cut ?? []) {
      since = since === null || begins === null ? null : later(since, timeOf(begins));
    }
    return { values: found.records, since };
  };
  const lanePages = (partition: StorePartition): Part<StoreRecord> =>
    read(partition, { stream: "events" }, RESUME_EVENTS_TAIL_BYTES, ({ kind }) =>
      LANE_KINDS.has(kind),
    );
  let shared: Part<StoreRecord> | undefined;
  const sharedPages = (): Part<StoreRecord> => (shared ??= lanePages("shared"));
  let held: Part<StoreRecord> | undefined;
  const privatePages = (): Part<StoreRecord> => (held ??= lanePages("private"));
  const handoffPages = ({ values, since }: Part<StoreRecord>): Part<StoreRecord> => ({
    values: values.filter((record) => record.body["lane"] === HANDOFF_LANE),
    since,
  });
  const handoffsOf = ({ values, since }: Part<StoreRecord>): Part<ResumeRecord> => {
    // A newer version of a page, or its removal, may stand in what was not
    // read. It is newer than the version found, so one found where every
    // shard is whole is the present one.
    return { values: since === null ? [] : foldHandoffs(values, since, parse), since };
  };
  const digestsOf = (partition: StorePartition): Part<ResumeRecord> => {
    const rows = read(
      partition,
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
  };
  /**
   * The handoffs that left the shared partition and whose text stands before
   * the part that was read, the private one not knowing them either: whose
   * they were is then sought in the whole of both months.
   */
  const leftUnread = (): Part<ResumeRecord> => {
    const left = handoffPages(sharedPages()).values;
    const known = new Set(
      [...left, ...handoffPages(privatePages()).values]
        .filter((record) => record.kind === LANE_ENTRY)
        .map((record) => record.body["entry"]),
    );
    const sought = new Set(
      left.map((record) => record.body["entry"]).filter((entry) => !known.has(entry)),
    );
    if (sought.size === 0) return NOTHING_HIDDEN;
    const { values, since } = read(
      "shared",
      { stream: "events" },
      undefined,
      ({ kind, body }) =>
        kind === LANE_ENTRY && body["lane"] === HANDOFF_LANE && sought.has(body["entry"]),
    );
    return { values: values.flatMap((page) => handoffIn(page, parse) ?? []), since };
  };
  return {
    handoffs: () => {
      const { values, since } = handoffsOf(handoffPages(sharedPages()));
      return { values: values.map(judged), since };
    },
    events: () => {
      const events = read(
        "shared",
        { stream: "log" },
        RESUME_EVENTS_TAIL_BYTES,
        (record) =>
          record.kind === LOG_EVENT_KIND && SHOWN[String(record.body["event_type"])] !== undefined,
        device,
      );
      return {
        values: events.values.flatMap((record) => {
          const { timestamp, event_type: type, body } = record.body;
          const event = eventOf(timestamp, type, body);
          if (event === null) return [];
          bodies.set(event, body as EventBody);
          return [event];
        }),
        since: events.since,
      };
    },
    tells: (event) => {
      const decision = decisionOf(bodies.get(event)!);
      // Its page is written with the event: not among the pages that were
      // read, it was removed, made private or cannot be judged.
      if (decision !== null && places().of(decision).place !== "open") return false;
      return !marked.namedIn(event.text ?? "", event.at);
    },
    digests: () => {
      const { values, since } = digestsOf("shared");
      return { values: values.map(judged), since };
    },
    hidden: () => {
      const parts = [
        handoffsOf(handoffPages(privatePages())),
        digestsOf("private"),
        leftUnread(),
      ] as const;
      return {
        values: parts.flatMap(({ values }) => values).map(markOf),
        since: parts
          .map(({ since }) => since)
          .reduce((a, b) => (a === null || b === null ? null : later(a, b))),
      };
    },
  };
}

/** The time of a record's clock, ISO-8601. */
function timeOf(hlc: string): string {
  return new Date(parseHlc(hlc)!.physical).toISOString();
}

/** What is told of a private record: that its session left one, and when. */
function markOf({ kind, at, session, project }: ResumeRecord): ResumeRecord {
  return {
    kind,
    at,
    session,
    project,
    private: true,
    agent: null,
    workspace: null,
    request: null,
    nextSteps: [],
    files: [],
  };
}

/** The present version of each page of a lane, a tombstone for a removed one. */
function foldPages(records: ReadonlyArray<StoreRecord>): RegisterSet<StoreRecord> {
  const pages = new RegisterSet<StoreRecord>();
  for (const record of prepareRecords(records).records) {
    const authority = recordAuthority(record);
    const entry = record.body["entry"];
    if (authority === null || typeof entry !== "string") continue;
    pages.offer(entry, {
      record,
      authority,
      value: record.kind === LANE_ENTRY ? record : TOMBSTONE,
    });
  }
  return pages;
}

/**
 * The present version of each handoff page written since `since`. A page made
 * private leaves the shared partition as a removed one does, and a device may
 * hold no other part: a removed page is told as a private one is.
 */
function foldHandoffs(
  records: ReadonlyArray<StoreRecord>,
  since: string,
  parse: ResumeReadInput["parse"],
): ResumeRecord[] {
  const pages = foldPages(records);
  return pages.keys().flatMap((entry) => {
    const page = pages.get(entry)?.value;
    if (page === null || page === undefined) {
      const before = records.findLast(
        (record) => record.kind === LANE_ENTRY && record.body["entry"] === entry,
      );
      const removed = before === undefined ? null : handoffIn(before, parse);
      return removed === null ? [] : [markOf(removed)];
    }
    if (timeOf(page.hlc) < since) return [];
    const handoff = handoffIn(page, parse);
    if (handoff === null) return [];
    return [isEarlierVersion(page) ? markOf(handoff) : handoff];
  });
}

/**
 * Whether a record is a text an import kept as an earlier version of its page
 * (`keptAsEarlier` in `import-batch.ts`): newer by its clock than the present version
 * or the removal, and weaker. Where it is the best that was read, the page as
 * it stands lies in what was not.
 */
function isEarlierVersion(record: StoreRecord): boolean {
  return recordAuthority(record) === "model" && "acted_by" in record.body;
}

/** The handoff a page of the store holds. */
function handoffIn(page: StoreRecord, parse: ResumeReadInput["parse"]): ResumeRecord | null {
  const { fields, text } = page.body;
  if (typeof fields !== "object" || fields === null || typeof text !== "string") return null;
  return handoffOf(fields as FrontmatterMap, text, parse);
}

/**
 * What is known of a page of the store: shared and open; private or gone from
 * the shared partition; or neither in the part that was read.
 */
type Place = "open" | "closed" | "unknown";

/** The places of the pages the lanes of the store hold. */
interface Places {
  /**
   * The place of a page by its path, from the root of the brain or from its
   * lane, or by its name alone, and whether the path is one in a lane.
   */
  readonly of: (path: string) => { readonly place: Place; readonly inLane: boolean };
}

function placesOf(shared: Part<StoreRecord>, held: Part<StoreRecord>): Places {
  const lanes = new Map<string, Map<string, Place | "gone">>();
  const pagesOf = ({ values }: Part<StoreRecord>) =>
    [...new Set(values.map((record) => String(record.body["lane"])))].flatMap((lane) => {
      const known = lanes.get(lane) ?? new Map<string, Place | "gone">();
      lanes.set(lane, known);
      const pages = foldPages(values.filter((record) => record.body["lane"] === lane));
      return pages.keys().map((entry) => ({ known, entry, page: pages.get(entry)?.value ?? null }));
    });
  for (const { known, entry, page } of pagesOf(shared)) {
    known.set(entry, page === null ? "gone" : isOpenPage(page, shared.since) ? "open" : "closed");
  }
  for (const { known, entry, page } of pagesOf(held)) {
    if (page !== null && known.get(entry) !== "open") known.set(entry, "closed");
  }
  // One that moved to another lane is judged where it stands now, and of two
  // with one name the stricter holds. A page may lie in a folder of its lane.
  const byName = new Map<string, Place | "gone">();
  const strict = ["gone", "open", "closed"];
  for (const [entry, place] of [...lanes.values()].flatMap((pages) => [...pages])) {
    const other = byName.get(nameOf(entry));
    if (other === undefined || strict.indexOf(place) > strict.indexOf(other)) {
      byName.set(nameOf(entry), place);
    }
  }
  const placeOf = (found: Place | "gone" | undefined): Place =>
    found === "gone" ? "closed" : (found ?? "unknown");
  return {
    of: (path) => {
      const below = path.replace(BRAIN_ROOT, "").replace(/\.md$/i, "");
      const at = below.indexOf("/");
      const folder = below.slice(0, Math.max(at, 0));
      // A path from the root says itself that its folder is one of the brain.
      const inLane =
        below === path ? lanes.has(folder) : /^[^.]/.test(folder) && !NO_LANES.has(folder);
      return inLane
        ? { place: placeOf(lanes.get(folder)?.get(below.slice(at + 1))), inLane }
        : { place: placeOf(byName.get(nameOf(path))), inLane };
    },
  };
}

const BRAIN_ROOT = new RegExp(`^${BRAIN_ROOT_REL}/`);
/**
 * The folders below the root whose files the lanes do not hold, or hold under
 * another name: a path into one is told unless its page is known as private.
 */
const NO_LANES: ReadonlySet<string> = new Set([
  "inbox",
  "log",
  "metrics",
  "preferences",
  "retired",
  "rules",
  "search",
  "standing-rules",
  "state",
]);

function isOpenPage(page: StoreRecord, since: string | null): boolean {
  if (since === null || timeOf(page.hlc) < since || isEarlierVersion(page)) return false;
  const { fields } = page.body;
  return (
    typeof fields === "object" && fields !== null && !isMarkedPrivate(fields as FrontmatterMap)
  );
}

function isMarkedPrivate(fields: FrontmatterMap): boolean {
  return remoteDenyVisibilityTokens(fields).includes(REMOTE_DENY_VISIBILITY_TOKEN);
}

/** What of the texts and files of a record is a private page. */
interface PrivatePages {
  readonly namedIn: (text: string, at: string) => boolean;
  readonly namedBy: (record: ResumeRecord) => boolean;
}

/**
 * The private pages that a text names by path or a link by path, name or
 * alias, or that a session changed: those of `vault`, and those `closed` says
 * a store keeps from a record of the time `at`, told whether the vault has a
 * page of that name. The vault is walked for the first link alone.
 */
function privatePagesOf(
  vault: string | null,
  closed: (path: string, at: string, inVault: boolean) => boolean,
): PrivatePages {
  const names = vault === null ? null : vaultNoteNames(vault);
  const known = new Map<string, boolean>();
  const isPrivate = (page: string): boolean => {
    let found = known.get(page);
    if (found === undefined) {
      const path = join(vault!, page);
      const text = readOwnRegularFile(path, PAGE_MAX_BYTES);
      // One that is there and cannot be read cannot be judged.
      found =
        text === null
          ? existsSync(path)
          : isMarkedPrivate(parseFrontmatterTextWithNotices(text)[0]);
      known.set(page, found);
    }
    return found;
  };
  const isPrivateFile = (file: string): boolean => {
    const page = vault === null ? null : pathInVault(vault, file);
    return page !== null && isPrivate(page);
  };
  const linkIsPrivate = (link: string, at: string): boolean => {
    const target = link.replace(/\.md$/i, "");
    const pages = names?.named(target) ?? [];
    return pages.some(isPrivateFile) || closed(target, at, pages.length > 0);
  };
  const namedIn = (text: string, at: string): boolean =>
    linkTargetsIn(text).some((link) => linkIsPrivate(link, at)) ||
    brainPathsIn(text).some((path) => isPrivateFile(path) || closed(path, at, false)) ||
    (vault !== null && vaultPagesNamedIn(vault, text).some(isPrivate));
  return {
    namedIn,
    namedBy: ({ at, request, nextSteps, files }) =>
      files.some(isPrivateFile) || [request ?? "", ...nextSteps].some((text) => namedIn(text, at)),
  };
}

/** The name of the page a link or a path leads to. */
function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
}

/** Text a page marks private inside itself. */
const PRIVATE_REGION = /<private\b/i;

function handoffOf(
  fields: FrontmatterMap,
  text: string,
  parse: ResumeReadInput["parse"],
): ResumeRecord | null {
  if (isTombstoned(fields)) return null;
  const hidden = isMarkedPrivate(fields) || PRIVATE_REGION.test(text);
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

/** The fields of an event of the log. */
type EventBody = Readonly<Record<string, unknown>>;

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
  // Only what the block may show is judged: a link that is no path walks the
  // vault once for the names of its notes.
  const belongsInPrivate = vaultContentJudge(vault);
  const bodies = new Map<ResumeEvent, EventBody>();
  const marked = privatePagesOf(vault, () => false);
  const judged = (record: ResumeRecord | null, content: unknown): ResumeRecord[] => {
    if (record === null) return [];
    if (record.private) return [record];
    // One of another project holds back what its session left in this one.
    if (record.kind === "digest" && record.project !== input.project) return [record];
    checkpoint();
    return [{ ...record, private: belongsInPrivate(content) || marked.namedBy(record) }];
  };
  return {
    handoffs: () => {
      const dir = join(vault, "Brain", HANDOFF_LANE);
      const names = namesIn(dir)
        .filter((name) => /^\d{4}-\d{2}-\d{2}-.+\.md$/.test(name))
        .toSorted()
        .toReversed();
      const read = names.slice(0, VAULT_HANDOFF_PAGES);
      let whole = true;
      const values = read.flatMap((name) => {
        checkpoint();
        const path = join(dir, name);
        const text = readOwnRegularFile(path, PAGE_MAX_BYTES, { whole: true });
        // A page that cannot be read may be the one its session left. The
        // head of a long one still names the session.
        whole &&= text !== null;
        if (text === null) {
          const head = readOwnRegularFile(path, PAGE_MAX_BYTES);
          if (head === null) return [];
          const [fields, body] = parseFrontmatterTextWithNotices(head);
          const long = handoffOf(fields, body, parse);
          return long === null ? [] : [markOf(long)];
        }
        const [fields, body] = parseFrontmatterTextWithNotices(text);
        return judged(handoffOf(fields, body, parse), { fields, body });
      });
      // A page is named by its day: those of the last day read may be cut.
      const last = names.length > read.length ? read.at(-1)!.slice(0, 10) : null;
      const since = last === null ? 0 : Date.parse(last) + DAY_MS;
      return { values, since: whole ? new Date(since).toISOString() : null };
    },
    events: () => {
      const from = new Date(now.getTime() - (VAULT_LOG_DAYS - 1) * DAY_MS).toISOString();
      const shards = listLogShardFiles(vault).filter(
        (file) =>
          file.date >= from.slice(0, 10) && (file.shardId === device || file.shardId === ""),
      );
      const values = [...new Set(shards.map((file) => file.date))].toSorted().flatMap((date) => {
        checkpoint();
        const day = readLogDay(vault, date, shards);
        // Line 0 stands for a file that could not be read at all.
        const unread = day.warnings.find(({ lineNumber }) => lineNumber === 0);
        if (unread !== undefined) throw new Error(unread.message);
        return day.entries.flatMap((entry) => {
          const body = { agent: entry.agent, ...entry.body };
          const event = eventOf(entry.timestamp, entry.eventType, body);
          if (event === null) return [];
          bodies.set(event, body);
          return [event];
        });
      });
      return { values, since: from };
    },
    tells: (event) => {
      const body = bodies.get(event)!;
      return !(
        namesPrivateDecision(vault, body) ||
        belongsInPrivate(body) ||
        marked.namedIn(event.text ?? "", event.at)
      );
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
          const row = parsed(line);
          values.push(...judged(parse.digestRecord(row), row));
        }
        if (tail.cut) {
          if (first === null) throw new Error(`${name} has no line in its newest part`);
          since = later(since, first);
        }
      }
      return { values, since };
    },
    // The pages and ledger files read above hold the private ones as well.
    hidden: () => NOTHING_HIDDEN,
  };
}

/** Whether an event is of a decision whose page is marked private, or not there to tell. */
function namesPrivateDecision(vault: string, body: EventBody): boolean {
  const id = decisionOf(body);
  if (id === null) return false;
  const path = join(vault, "Brain", "decisions", `${id}.md`);
  const text = readOwnRegularFile(path, PAGE_MAX_BYTES, { whole: true });
  return text === null || isMarkedPrivate(parseFrontmatterTextWithNotices(text)[0]);
}

/** The id of the decision an event is of, `null` for any other event. */
function decisionOf(body: EventBody): string | null {
  const link = body["decision"];
  return typeof link === "string" ? (/^\[\[([^\]/\\|]+)\]\]$/.exec(link)?.[1] ?? null) : null;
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
