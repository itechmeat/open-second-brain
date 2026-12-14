/**
 * The marks of servers that cannot write the pulse board (change
 * stale-session-after-update, design D7.5; spec `pulse-owner-asks` "The
 * pages count the servers that cannot write the board", "A mark counts
 * only while its server lives").
 *
 * A tool server started by `o2b mcp` whose outdated-server guard refuses
 * (`src/mcp/stale-server.ts`) keeps one mark of the store it serves,
 * `pulse/outdated-servers/<pid>.json` in the store's device-local state,
 * written atomically at a refused call while the file is missing: `format`
 * 1, `pid`, `started` (its process start identity, `null` when it could not
 * be read), `running`, `installed` and `at`. The unit is the server, never
 * the session: one session's two servers are two marks.
 *
 * A mark counts while a process of its id lives with the start identity it
 * recorded; while its process lives but its identity is unknown (the mark
 * recorded none, or the identity cannot be read now) it counts only while
 * the mark is less than a day old. A mark that does not parse, names
 * another pid than its file, is no regular file of at most
 * {@link OUTDATED_MARK_MAX_BYTES}, belongs to an ended process or to a
 * process of another start identity counts nothing, and the check that
 * finds it removes it. The checks are the watch service's and each
 * Markdown page build's; with neither running, marks wait. Files of any
 * other name (a writer's temporary file) are left alone.
 *
 * A check is limited, since it runs in the watch loop and in each page
 * build: its deadline, about {@link OUTDATED_MARK_CHECK_DEADLINE_MS} in
 * all, starts before any file system work; it reads the folder through a
 * directory iterator, one entry at a time, judges no more than
 * {@link OUTDATED_MARK_ENTRIES_PER_CHECK} of them, in the order the
 * folder gives them, and sorts nothing; it reads only
 * entries named as a mark is (`<pid>.json`), each only as a regular file
 * of at most {@link OUTDATED_MARK_MAX_BYTES} that is no link, opened
 * without waiting (a FIFO would hold the read); and it asks a process
 * start identity (an external query on Windows and macOS), each within
 * {@link OUTDATED_MARK_IDENTITY_TIMEOUT_MS}, only while the deadline
 * leaves room for one more. A live mark whose identity was not asked is
 * left unjudged: it counts as a mark whose identity is unknown counts
 * (for a day from its time) and is never removed. The count is exact only
 * when the check read the whole folder within the entry cap, judged every
 * mark and met no deadline, and zero is exact only for a folder confirmed
 * absent (`ENOENT`) within the deadline; in every other case (another
 * error opening or reading the folder, a read that ends past the
 * deadline) it is "at least" its number, zero included. Nothing is kept
 * from one check to the next.
 *
 * A known limitation, not a resource bound: Bun's directory iterator
 * (`opendirSync`, Bun 1.4.5) lists every name of the folder in one pass
 * at its first read, so a folder of very many entries costs memory and
 * time in proportion before the entry cap applies; the cap limits what a
 * check reads and judges, nothing more. It is accepted because the folder
 * is this machine's own state, which only this product writes.
 *
 * Beside the count a check names the servers it counted, at most
 * {@link OUTDATED_SERVERS_NAMED_MAX}, for the web page: what a mark holds
 * of its server's host, project, folder and start (written since these
 * facts were added; optional, so a mark of an earlier release still
 * parses), and for a mark that holds none of them what the process table
 * tells (`outdated-facts.ts`, Linux only), only of a server whose start
 * identity the check confirmed as the recorded one: a mark with none
 * recorded, or one whose server's identity could not be read or was not
 * asked, is named by what it holds and the facts stay unknown.
 *
 * The count trusts whoever can write the store's device-local state
 * folder: a process of the same user can write a mark that names any live
 * process, and the count shows it while that process lives. Device-local
 * and never synced: the count is this machine's. Never throws.
 */

import { mkdirSync, opendirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

import { readOwnRegularFile } from "../board/regular-file.ts";
import { atomicWriteText } from "../fs-atomic.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { processAlive } from "../runtime/process-alive.ts";
import { processStartIdentity } from "../runtime/process-identity.ts";
import { holderLivenessOf, type HolderLiveness } from "../store/holder-liveness.ts";
import { PULSE_OUTDATED_SERVERS_DIR, PULSE_STATE_DIR } from "./constants.ts";
import {
  NO_SERVER_FACTS,
  processServerFacts,
  serverHostName,
  type OutdatedServerFacts,
} from "./outdated-facts.ts";

/** The format of a mark. */
export const OUTDATED_MARK_FORMAT = 1;

/** How long a mark whose server's start identity is unknown counts while its process lives. */
export const OUTDATED_MARK_UNCONFIRMED_MS = 24 * 60 * 60 * 1000;

/** The largest mark a check reads; a mark is about two hundred bytes. */
export const OUTDATED_MARK_MAX_BYTES = 4096;

/** How many entries of the folder one check judges, at most: a folder of more is never counted exactly (no bound on the listing, see the module docblock). */
export const OUTDATED_MARK_ENTRIES_PER_CHECK = 1024;

/** How long one process start identity query may take: well below the check's deadline. */
export const OUTDATED_MARK_IDENTITY_TIMEOUT_MS = 500;

/** About how long one check takes in all, identity queries included. */
export const OUTDATED_MARK_CHECK_DEADLINE_MS = 2_000;

/** The most servers a check names, of those it counts: the page lists them. */
export const OUTDATED_SERVERS_NAMED_MAX = 50;

/**
 * One server a check counted, as the page names it: what its mark holds,
 * and for a mark of an earlier release, which holds none of the facts,
 * what the process table tells (`outdated-facts.ts`).
 */
export interface OutdatedServerRow extends OutdatedServerFacts {
  readonly pid: number;
  /** The version the server runs. */
  readonly running: string;
  /** The version installed when it was refused. */
  readonly installed: string;
  /** When it was first refused, an ISO instant: the mark's time. */
  readonly refused_at: string;
}

/** What a check found: the live refused servers, and whether the count is exact. */
export interface OutdatedServerCount {
  /** The marks that count, the unjudged live ones by their time. */
  readonly count: number;
  /**
   * The servers counted, at most {@link OUTDATED_SERVERS_NAMED_MAX}, by
   * project, folder and process id; fewer than {@link count} past that.
   */
  readonly servers: ReadonlyArray<OutdatedServerRow>;
  /**
   * True unless the check read the whole folder within its entry cap,
   * judged every mark and met no deadline: the servers are then at least
   * {@link count}, and unknown at zero.
   */
  readonly atLeast: boolean;
}

/** No folder, or nothing in it that counts. */
export const NO_OUTDATED_SERVERS: OutdatedServerCount = Object.freeze({
  count: 0,
  servers: Object.freeze([]),
  atLeast: false,
});

/** What a check may take besides the store: the identity query, for a test. */
export interface OutdatedCountOptions {
  /**
   * Reads the start identity of process `pid` within `timeoutMs`, `null`
   * when it cannot be read (default `processStartIdentity` with that bound).
   */
  readonly identity?: (pid: number, timeoutMs: number) => string | null;
  /** The clock the deadline is measured on (default `Date.now`). */
  readonly clock?: () => number;
  /** Opens the folder of the marks for reading, entry by entry (default `opendirSync`). */
  readonly openDir?: (path: string) => OutdatedFolderReader;
  /**
   * Reads the mark at `path` as text, at most `maxBytes` and only as a
   * regular file that is no link, `null` otherwise (default
   * `readOwnRegularFile` of the whole file).
   */
  readonly readMark?: (path: string, maxBytes: number) => string | null;
  /**
   * What the process table tells of live server `pid` whose mark holds
   * none of the facts and whose start identity was confirmed as the
   * recorded `identity`, which it proves again (default
   * {@link processServerFacts}).
   */
  readonly processFacts?: (pid: number, identity: string) => OutdatedServerFacts;
}

/** The folder of the marks, read entry by entry: what `opendirSync` gives. */
export interface OutdatedFolderReader {
  /** The next entry, `null` at the end; throws when it cannot be read. */
  readSync(): { readonly name: string } | null;
  closeSync(): void;
}

const openFolder = (path: string): OutdatedFolderReader => opendirSync(path, { bufferSize: 32 });

const readMarkText = (path: string, maxBytes: number): string | null =>
  readOwnRegularFile(path, maxBytes, { whole: true });

/** One mark: a server whose guard refuses. */
export interface OutdatedServerMark {
  readonly format: typeof OUTDATED_MARK_FORMAT;
  readonly pid: number;
  /** The process start identity, `null` when it could not be read. */
  readonly started: string | null;
  /** The version the server runs. */
  readonly running: string;
  /** The version installed when it was refused. */
  readonly installed: string;
  /** ISO 8601 instant of the write. */
  readonly at: string;
  /*
   * The facts the page names (`outdated-facts.ts`), written since they were
   * added; a mark of an earlier release holds none, and one that does not
   * parse is taken as absent, never as a reason to drop the mark.
   */
  /** The name the server's client gave in its handshake, `null` when none. */
  readonly client?: string | null;
  /** The project of the server's working folder as the board names it, `null` outside projects. */
  readonly project?: string | null;
  /** The last part of the server's working folder, `~` for the home folder. */
  readonly folder?: string | null;
  /** When the server's process started, an ISO instant. */
  readonly server_started?: string | null;
}

/** The store's folder of marks. */
export function outdatedServersDir(store: Pick<StoreHandle, "deviceStateDir">): string {
  return join(store.deviceStateDir, PULSE_STATE_DIR, PULSE_OUTDATED_SERVERS_DIR);
}

const MARK_NAME_RE = /^([1-9]\d*)\.json$/;

const markPath = (store: Pick<StoreHandle, "deviceStateDir">, pid: number): string =>
  join(outdatedServersDir(store), `${pid}.json`);

/** Whether the mark of process `pid` is there. Never throws. */
export function outdatedServerMarkExists(
  store: Pick<StoreHandle, "deviceStateDir">,
  pid: number,
): boolean {
  try {
    return statSync(markPath(store, pid)).isFile();
  } catch {
    return false;
  }
}

/** Write `mark` atomically; whether it was written. Never throws. */
export function writeOutdatedServerMark(
  store: Pick<StoreHandle, "deviceStateDir">,
  mark: OutdatedServerMark,
): boolean {
  try {
    const dir = outdatedServersDir(store);
    // `recursive` makes the folder's parents too and throws when a file holds its place.
    mkdirSync(dir, { recursive: true });
    atomicWriteText(markPath(store, mark.pid), `${JSON.stringify(mark)}\n`);
    return true;
  } catch {
    return false;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The mark in `text` for the file of `pid`, `null` when it does not parse or names another pid. */
function parseMark(text: string, pid: number): OutdatedServerMark | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    !isRecord(parsed) ||
    parsed["format"] !== OUTDATED_MARK_FORMAT ||
    parsed["pid"] !== pid ||
    !(parsed["started"] === null || typeof parsed["started"] === "string") ||
    typeof parsed["running"] !== "string" ||
    typeof parsed["installed"] !== "string" ||
    typeof parsed["at"] !== "string" ||
    !Number.isFinite(Date.parse(parsed["at"]))
  ) {
    return null;
  }
  return parsed as unknown as OutdatedServerMark;
}

const textOr = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.trim() !== "" && value.length <= max ? value : null;

const instantOr = (value: unknown): string | null =>
  typeof value === "string" && Number.isFinite(Date.parse(value))
    ? new Date(Date.parse(value)).toISOString()
    : null;

/**
 * The longest project or folder name a row keeps: the longest folder name
 * of every system the product runs on (255 bytes on Linux, 255 UTF-16
 * units on macOS and Windows), so a real name is never dropped.
 */
const NAME_MAX = 255;

/**
 * The row of counted `mark`: the facts it holds, and when it holds none
 * (a mark of an earlier release) what `processFacts` tells of its server,
 * asked only when `proven` (its start identity was confirmed as the one
 * the mark recorded), else none. Pure but for `processFacts`.
 */
export function outdatedServerRow(
  mark: OutdatedServerMark,
  proven: boolean,
  processFacts: (pid: number, identity: string) => OutdatedServerFacts,
): OutdatedServerRow {
  const own: OutdatedServerFacts = {
    host: serverHostName(mark.client),
    project: textOr(mark.project, NAME_MAX),
    folder: textOr(mark.folder, NAME_MAX),
    started: instantOr(mark.server_started),
  };
  const holdsFacts = ["client", "project", "folder", "server_started"].some((key) => key in mark);
  const facts = holdsFacts
    ? own
    : proven && mark.started !== null
      ? processFacts(mark.pid, mark.started)
      : NO_SERVER_FACTS;
  return {
    pid: mark.pid,
    host: facts.host,
    project: facts.project,
    folder: facts.folder,
    started: facts.started,
    running: mark.running,
    installed: mark.installed,
    refused_at: new Date(Date.parse(mark.at)).toISOString(),
  };
}

const rowKey = (row: OutdatedServerRow): string =>
  `${(row.project ?? row.folder ?? "").toLowerCase()}\u0000${(row.folder ?? "").toLowerCase()}`;

/** Rows by project, folder and process id. Pure. */
function byPlace(a: OutdatedServerRow, b: OutdatedServerRow): number {
  const ka = rowKey(a);
  const kb = rowKey(b);
  return ka < kb ? -1 : ka > kb ? 1 : a.pid - b.pid;
}

/**
 * Whether `mark` counts at `now`, its server's process judged `liveness`
 * (see the module docblock): a live server of the recorded identity
 * counts, an ended one or one of another identity never, and one whose
 * identity is unknown (none recorded, or none readable now) for a day
 * from the mark's time. Pure.
 */
export function outdatedMarkCounts(
  mark: OutdatedServerMark,
  liveness: HolderLiveness,
  now: number,
): boolean {
  if (liveness === "dead") return false;
  if (liveness === "alive") return true;
  return now - Date.parse(mark.at) < OUTDATED_MARK_UNCONFIRMED_MS;
}

/** Remove the entry at `path`; a folder or a failure stays for the next check. */
function removeEntry(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch {
    // the next check tries again
  }
}

/** The next entry of `dir`, `null` at its end; `undefined` when it cannot be read. */
function nextEntry(dir: OutdatedFolderReader): { readonly name: string } | null | undefined {
  try {
    return dir.readSync();
  } catch {
    return undefined;
  }
}

/**
 * The check: how many servers of this machine whose guard refuses still
 * live, every judged mark that does not count removed on the way, within
 * the bounds of the module docblock. Never throws.
 */
export function countOutdatedServers(
  store: Pick<StoreHandle, "deviceStateDir">,
  now: number = Date.now(),
  options: OutdatedCountOptions = {},
): OutdatedServerCount {
  const clock = options.clock ?? Date.now;
  // The deadline starts before any file system work.
  const started = clock();
  const identity = options.identity ?? processStartIdentity;
  const readMark = options.readMark ?? readMarkText;
  const processFacts =
    options.processFacts ?? ((pid: number, recorded: string) => processServerFacts(pid, recorded));
  const servers: OutdatedServerRow[] = [];
  const name = (mark: OutdatedServerMark, proven: boolean): void => {
    if (servers.length < OUTDATED_SERVERS_NAMED_MAX)
      servers.push(outdatedServerRow(mark, proven, processFacts));
  };
  const folder = outdatedServersDir(store);
  let dir: OutdatedFolderReader;
  try {
    dir = (options.openDir ?? openFolder)(folder);
  } catch (err) {
    // Only a folder confirmed absent within the deadline is an exact zero.
    const absent = (err as NodeJS.ErrnoException | null)?.code === "ENOENT";
    return absent && clock() - started < OUTDATED_MARK_CHECK_DEADLINE_MS
      ? NO_OUTDATED_SERVERS
      : { count: 0, servers: [], atLeast: true };
  }
  let count = 0;
  let complete = true;
  try {
    for (let looked = 0; ; looked += 1) {
      if (clock() - started >= OUTDATED_MARK_CHECK_DEADLINE_MS) {
        complete = false;
        break;
      }
      const entry = nextEntry(dir);
      if (entry === null) break;
      // An entry past the cap, or one that cannot be read: the folder was not read whole.
      if (entry === undefined || looked === OUTDATED_MARK_ENTRIES_PER_CHECK) {
        complete = false;
        break;
      }
      const match = MARK_NAME_RE.exec(entry.name);
      if (match === null) continue;
      const path = join(folder, entry.name);
      // Only a regular file under the cap is read: a FIFO, a link or a flood is no mark.
      const text = readMark(path, OUTDATED_MARK_MAX_BYTES);
      const mark = text === null ? null : parseMark(text, Number(match[1]));
      if (mark === null) {
        removeEntry(path);
        continue;
      }
      let liveness: HolderLiveness;
      if (!processAlive(mark.pid)) liveness = "dead";
      else if (mark.started === null) liveness = "unknown";
      else if (
        clock() - started + OUTDATED_MARK_IDENTITY_TIMEOUT_MS <=
        OUTDATED_MARK_CHECK_DEADLINE_MS
      ) {
        // The rule of `holderLiveness`, with the query bounded by the check's deadline.
        const current = identity(mark.pid, OUTDATED_MARK_IDENTITY_TIMEOUT_MS);
        liveness = holderLivenessOf(mark.started, current);
      } else {
        // Out of time for a query: a live mark left unjudged counts by its time and stays.
        complete = false;
        if (outdatedMarkCounts(mark, "unknown", now)) {
          count += 1;
          name(mark, false);
        }
        continue;
      }
      if (outdatedMarkCounts(mark, liveness, now)) {
        count += 1;
        name(mark, liveness === "alive");
      } else removeEntry(path);
    }
  } finally {
    try {
      dir.closeSync();
    } catch {
      // closed already
    }
  }
  // A read that reached the end past the deadline is no exact count.
  if (complete && clock() - started >= OUTDATED_MARK_CHECK_DEADLINE_MS) complete = false;
  return { count, servers: servers.toSorted(byPlace), atLeast: !complete };
}
