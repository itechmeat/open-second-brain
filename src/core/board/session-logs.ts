/**
 * The session logs the dream may read for this store, and the device-local
 * ledger of what was offered of each (change task-board, WP12 12.1; design
 * D8 item 1 `board-candidates`, D8.1, L1, L7; spec board-dream "The dream
 * finds candidates in this store's sessions").
 *
 *  - **Enumeration** ({@link enumerateSessionLogs}). Every log under the
 *    host roots and adapters `discoverSessions` uses
 *    (`SessionHost.sessionRoots`), imported or not, with its path, runtime,
 *    size, content hash, session id and the working directory the log
 *    records. `discoverSessions` is not changed: it reports coverage, this
 *    walk admits logs to one store. Beside the roots' files, the
 *    device-local index of transcript paths a hook was handed
 *    (`session-paths.ts`, change session-log-profiles, design D5) adds
 *    every indexed path that passes its checks and that no root found, as
 *    a file of a synthetic root, with `runtime: claude-code`: a session of
 *    a profile no root names is then found like a log under a declared
 *    one. A log the roots also yield is taken once, under the root's
 *    spelling.
 *    **The index is a hint, never an authority** (review round 1, finding
 *    1): a hook-supplied path is offered only when it is absolute, its
 *    final name is no link and its real path a regular file, its file
 *    name is `<session id>.jsonl` for the id of its entry, its head is
 *    Claude's and names that same id, and its real path lies outside the
 *    vault, the store and the view folder. Nothing of a file that fails a
 *    check is read beyond the bounded head the check needs. Apart from the
 *    file, this store must hold a session lifecycle record of the entry's
 *    session (review round 2, finding 11): the hook appends that record
 *    before it writes the entry, and the records are read once a pass, the
 *    same read the admission below makes. The file is offered at the real
 *    path its checks judged, and the dream-session check, the hash and the
 *    turns all read that path, never the entry's spelling again (finding
 *    12); a path replaced after the checks by a process of the same user
 *    is the residual the design's threat model names. An indexed
 *    path that passes none of these (a profile folder that moved, a log
 *    deleted) offers nothing and is named nowhere; its entry stays until
 *    it ages out or the session's next event names the new path.
 *  - **Admission.** A log is admitted only when its working directory
 *    resolves through `resolveProjectScope` to a project of the vault this
 *    store serves (a linked folder), when that vault recorded the
 *    session: its session import ledger (`sessionLedgerPath`) holds the
 *    log's path, or its session lifecycle names the log's session id. With
 *    no vault a log is admitted only through its working directory. A
 *    file the index names is admitted because the index names it (this
 *    machine's hook was handed the path for this store's board, and this
 *    store recorded the session): the membership is carried by the file's
 *    real path, independently of which root supplied it, so a log a
 *    declared root also finds is admitted by the index where its folder
 *    alone would withhold it (findings 6 and 7). Logs of other workspaces
 *    are never offered: they are counted as withheld.
 *    The import ledger and the scan ledger's entries name a log by the
 *    spelling they were written with. A log a root now spells otherwise (a
 *    sibling profile folder found before the root an older release found
 *    it under) still matches its key by real path: the key itself first,
 *    and after a first miss every key resolved once a pass (review round
 *    2, finding 16). Nothing is rewritten.
 *    The project of an admitted log is the board resolver's
 *    (`resolveBoardProject`, D27), its link step included: a linked
 *    folder gives the link's project (the pointer's `project` field, else
 *    the folder's name), a pointer in the home folder or another refused
 *    folder gives none, a worktree of an unlinked repository `app` gives
 *    `app`, a working directory gone before the pass gives none.
 *  - **What is read** (review of WP12, rulings 5 and 7). Regular files
 *    only (`regular-file.ts`): a FIFO, a socket, a device or a directory
 *    under a root is skipped, a symlink is followed only to a regular file.
 *    The working directory and the session id come from the lines the
 *    runtime's own format defines, the adapter decided from the log's head
 *    ({@link recorded} and `detectAdapterFromHead`); a log whose head no
 *    shipped adapter decides is no session log and is neither admitted nor
 *    withheld.
 *  - **Bounds.** Dream sessions are skipped. At most twenty logs a call:
 *    fifteen the scan ledger never named, oldest first (by modification
 *    time, then path), and five it names that may hold turns after their
 *    `completed` turn, the most recently written first, a kind that does
 *    not fill its share leaving it to the other; a log with an open offer
 *    takes no slot (review of WP14, ruling 5). Only the admitted logs
 *    returned are hashed, in chunks, and a log past
 *    {@link SESSION_LOG_HASH_MAX_BYTES} gets no hash and is not admitted.
 *    A root that exists and cannot be read, and such a log, are reported
 *    in `unreadable`, never fatal.
 *  - **The ledger** of what was offered of each log lives in
 *    `scan-ledger.ts`, a module that writes only under the per-store
 *    device state and names no vault path; its fixed names are exported
 *    here too, with the two pure functions the production reads it with
 *    (WP14 14.1a, design D8.1): `reconcileOffers` (each open offer
 *    against the queue's fold) and `offerRange` (the turns a log's next
 *    offer covers). They live beside the ledger, so the dream step's
 *    production reaches them without this module. This module writes
 *    nothing.
 */

import { existsSync, lstatSync, readFileSync, realpathSync, statSync, type Stats } from "node:fs";
import { basename, isAbsolute, join, relative, sep } from "node:path";

import { SESSION_LIFECYCLE_AUDIT_DIR } from "../brain/audit-dirs.ts";
import { brainDirs } from "../brain/paths.ts";
import { resolveProjectScope } from "../brain/scope-identity.ts";
import {
  type BoardHost,
  destinationRefusal,
  readSessionDetectHead,
  requireBoardHost,
  SESSION_ADAPTER_ID,
  type SessionHost,
  type SessionRootsContext,
  type SessionRootView,
} from "../paths/index.ts";
import { linkConfigPaths, TRANSPORT_REACH } from "../paths/index.ts";
import { DUAL_WRITE_LEDGERS } from "../store/dual-write-records.ts";
import { laneVaultRoot } from "../store/lane-pages.ts";
import { readLedgerRows } from "../store/read/ledger-rows.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { resolveBoardProject } from "./project-resolver.ts";
import type { BoardTopicFold } from "./fold-types.ts";
import { readBoardFold } from "./read.ts";
import {
  hashRegularFile,
  readRegularHead,
  realPathKeyLookup,
  realPathResolver,
} from "../fs/index.ts";
import { readSessionPaths } from "./session-paths.ts";

export {
  OFFER_PAYLOAD_MAX_CHARS,
  offerRange,
  readScanLedger,
  reconcileOffers,
  scanLedgerPath,
  writeScanLedger,
  type OfferLog,
  type OfferQueueFold,
  type ScanEntry,
  type ScanLedger,
  type ScanLedgerWrite,
  type ScanOutstanding,
} from "./scan-ledger.ts";
import type { ScanPlace } from "./scan-ledger.ts";

/** At most this many logs a call (design D8 item 1). */
export const SESSION_LOGS_PER_PASS = 20;

/** Most of a log read for its recorded session id and working directory. */
const HEAD_BYTES = 16 * 1024;
/** Most of a log's first line read for the same scan. */
const FIRST_LINE_MAX_BYTES = 1024 * 1024;

/**
 * The synthetic root of a log the device-local index names and no declared
 * root covers (change session-log-profiles, design D5): its files are
 * offered as Claude Code logs because the index was written from a hook
 * payload and passed the index's checks.
 */
const LIFECYCLE_ROOT: SessionRootView = Object.freeze({
  runtime: "claude-code",
  id: "claude-code-projects-lifecycle",
  path: "",
  glob: "*/*.jsonl",
  adapter: SESSION_ADAPTER_ID.claude,
  format: "claude-code-transcript-jsonl",
});

/**
 * A log larger than this gets no content hash and is not admitted: it is
 * reported in `unreadable` (review of WP12, ruling 5). A hash of its head
 * would not change when turns are appended past the head, so it could not
 * tell the log's content apart, and the session adapters read a whole log
 * into memory; no admission is the fail-safe side (nothing of it is
 * offered, nothing of it counts as scanned).
 */
export const SESSION_LOG_HASH_MAX_BYTES = 64 * 1024 * 1024;

/** One admitted session log. */
export interface SessionLog {
  readonly path: string;
  /**
   * Where the log's bytes were read, when not at `path`: the real path the
   * index's checks judged, for an indexed log a root also finds and offers
   * under its own spelling (spec board-dream "The judged file is the file
   * read"). Its turns and the item made of them are read there too;
   * absent, everything is read at `path`.
   */
  readonly readPath?: string;
  readonly runtime: string;
  readonly size: number;
  /** SHA-256 hex of the log's bytes. */
  readonly hash: string;
  /** The session id the log records, else its file name without the extension. */
  readonly session: string;
  /** The working directory the log records; `null` when it records none. */
  readonly cwd: string | null;
  readonly mtimeMs: number;
  /** The project key its cards get; `null` for none. */
  readonly project: string | null;
  /** How the project was found: the linked folder's, or the repository's; `null` for none. */
  readonly projectVia: "linked" | "repository" | null;
}

export interface EnumerateSessionLogsOptions extends BoardTopicFold {
  /** The vault this store serves; `null` on a machine with none. */
  readonly vault: string | null;
  readonly store: StoreHandle;
  /** The machine config file, whose view folder an indexed log must lie outside; omitted, the default one. */
  readonly configPath?: string;
  /** The machine to ask, named by the caller (its home folder and environment). */
  readonly host: SessionRootsContext;
  /** The session facts and view target resolution the caller supplies. */
  readonly boardHost: BoardHost;
  /** At most this many logs; {@link SESSION_LOGS_PER_PASS} when absent. */
  readonly limit?: number;
  /**
   * Session ids whose logs are wanted by id, admitted or not (the
   * relayed-quote check of the dream step); answered in `named`.
   */
  readonly sessions?: ReadonlySet<string>;
  /**
   * Paths the scan ledger already names (WP14; review of WP14, ruling 5).
   * Of the limit, a quarter ({@link SEEN_SHARE}: five of twenty) is kept for
   * these that may hold turns after their `completed` turn, the most
   * recently written first, and the rest for logs the ledger never named,
   * the oldest first; a kind that does not fill its share leaves it to the
   * other. A seen log no larger than its {@link offeredSizes} entry holds
   * no such turn and takes no slot.
   */
  readonly seen?: ReadonlySet<string>;
  /** Paths with an open offer: never returned, and no slot of the limit (ruling 5). */
  readonly open?: ReadonlySet<string>;
  /** Per seen path, the byte count through which every turn was offered (the ledger's `size`). */
  readonly offeredSizes?: ReadonlyMap<string, number>;
  /** Judge the logs after this place first, those up to it last (a scan cut by its time goes on). */
  readonly after?: ScanPlace;
  /**
   * Asked between two logs: `true` ends that part of the scan. At least one
   * log is judged and one is hashed, so every call gets somewhere.
   */
  readonly stop?: (part: "judge" | "hash") => boolean;
  /** Handed each admitted log once it is hashed, before the next one is. */
  readonly each?: (log: SessionLog) => Promise<void>;
}

/** The share of the limit kept for seen logs with turns after `completed` (ruling 5). */
export const SEEN_SHARE = 1 / 4;

export interface SessionLogEnumeration {
  /** The admitted logs, at most the limit: the never named oldest first, then the seen newest first. */
  readonly logs: ReadonlyArray<SessionLog>;
  /** How many logs of this machine were found and not admitted (another workspace's). */
  readonly withheld: number;
  /** Roots and files that exist and could not be read. */
  readonly unreadable: ReadonlyArray<string>;
  /**
   * Every log of this machine that names each id of `options.sessions`,
   * oldest first (a Claude sub-agent's log names its parent's id inside
   * it; a resumed Codex session writes a second rollout; review of WP12,
   * ruling 6), each at the path its bytes are read at (a log's
   * {@link SessionLog.readPath} when it has one).
   */
  readonly named: ReadonlyMap<string, ReadonlyArray<string>>;
  /** The last log judged when `stop` ended the judging; absent when every log was. `named` is then empty. */
  readonly cutAt?: ScanPlace;
  /** Set when `stop` ended the hashing with admitted logs left that the limit had room for. */
  readonly hashCut?: true;
}

/** Every file of `root`'s declared glob, or a read failure (as `discoverSessions` walks). */
function filesUnder(root: SessionRootView): { files: string[]; unreadable: string[] } {
  try {
    if (!statSync(root.path).isDirectory()) return { files: [], unreadable: [] };
  } catch {
    return { files: [], unreadable: [] };
  }
  try {
    const files = [
      ...new Bun.Glob(root.glob).scanSync({
        cwd: root.path,
        onlyFiles: true,
        followSymlinks: false,
        dot: true,
      }),
    ].map((rel) => join(root.path, rel));
    return { files, unreadable: [] };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { files: [], unreadable: [`${root.path}: ${detail}`] };
  }
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

const objectOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/** `line` parsed as one JSON object, or `null`. */
function parsed(line: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** A Claude Code message line: the shape its adapter detects (`parentUuid`, `sessionId`, `entrypoint`). */
const claudeShaped = (o: Record<string, unknown>): boolean =>
  "parentUuid" in o && "sessionId" in o && "entrypoint" in o;

/**
 * What a log records, read from the lines its runtime's own format
 * defines (review of WP12, ruling 7): the adapter decided from its head
 * (`detectAdapterFromHead`) decides, and a head no shipped adapter decides
 * records nothing (`adapter: null`, never admitted).
 *
 *  - Claude Code: the session id of the first line, the working directory
 *    of the first line of the Claude shape that names that session;
 *  - Codex: the `session_meta` first line's `payload.cwd` and `payload.id`;
 *  - Grok: the first update's `params.sessionId`, else the session folder,
 *    and the directory the path encodes
 *    (`<root>/<url-encoded-cwd>/<id>/updates.jsonl`);
 *  - any other adapter: the first line's `cwd` and `session_id` (or
 *    `sessionId`).
 */
function recorded(
  path: string,
  root: SessionRootView,
  sessions: SessionHost,
): { adapter: string | null; cwd: string | null; session: string | null } {
  // Detection decides from the bounded head, read first: a file no shipped
  // adapter reads records nothing and is read no further (review round 1,
  // finding 1). The scan for the session id and the working directory
  // keeps its former bounds - the 16 KiB head, a first line read up to
  // 1 MiB, no line cap - so a `cwd` below the twenty-line head still
  // records.
  const adapter = sessions.detectAdapterFromHead(readSessionDetectHead(path))?.id ?? null;
  if (adapter === null) return { adapter: null, cwd: null, session: null };
  const lines = (readRegularHead(path, HEAD_BYTES, FIRST_LINE_MAX_BYTES) ?? "").split("\n");
  // The first line the host wrote may open with a byte order mark, as the
  // detection head strips one: it is removed from `lines` itself before
  // any line is parsed, or the session id and working directory of that
  // line are lost.
  if ((lines[0] ?? "").startsWith("\uFEFF")) lines[0] = lines[0]!.slice(1);
  const trimmed = (lines[0] ?? "").replace(/\r$/u, "");
  const head = parsed(trimmed);
  if (head === null) return { adapter: null, cwd: null, session: null };
  if (adapter === "claude") {
    let session = text(head["sessionId"]);
    for (const line of lines) {
      const o = parsed(line.replace(/\r$/u, ""));
      if (o === null || !claudeShaped(o)) continue;
      session ??= text(o["sessionId"]);
      if (text(o["sessionId"]) !== session) continue;
      return { adapter, cwd: text(o["cwd"]), session };
    }
    return { adapter, cwd: null, session };
  }
  if (adapter === "codex") {
    const payload = objectOf(head["payload"]);
    return { adapter, cwd: text(payload["cwd"]), session: text(payload["id"]) };
  }
  if (adapter === "grok") {
    let session = text(objectOf(head["params"])["sessionId"]);
    let cwd: string | null = null;
    const parts = relative(root.path, path).split(sep);
    if (parts.length >= 3) {
      session ??= text(parts[1]!);
      try {
        cwd = text(decodeURIComponent(parts[0]!));
      } catch {
        cwd = null;
      }
    }
    return { adapter, cwd, session };
  }
  return {
    adapter,
    cwd: text(head["cwd"]),
    session: text(head["session_id"]) ?? text(head["sessionId"]),
  };
}

/** Every row of the legacy week files of the session lifecycle of `vault`, as store-shaped rows. */
function legacyLifecycleRows(vault: string): unknown[] {
  const dir = join(brainDirs(vault).log, SESSION_LIFECYCLE_AUDIT_DIR);
  if (!existsSync(dir)) return [];
  const rows: unknown[] = [];
  for (const name of new Bun.Glob("*.jsonl").scanSync({ cwd: dir, onlyFiles: true })) {
    let body: string;
    try {
      body = readFileSync(join(dir, name), "utf8");
    } catch {
      continue;
    }
    for (const line of body.split("\n")) {
      try {
        rows.push({ audit_dir: SESSION_LIFECYCLE_AUDIT_DIR, record: JSON.parse(line) });
      } catch {
        // A torn line names no session.
      }
    }
  }
  return rows;
}

/**
 * The session ids the session lifecycle of `vault` names (every device's
 * rows): one read of the store's session lifecycle records (the legacy
 * week files on a machine not switched to the store), whatever `vault` is,
 * `null` included.
 */
function lifecycleSessions(vault: string | null, configPath?: string): Set<string> {
  const out = new Set<string>();
  const rows = readLedgerRows<unknown>(DUAL_WRITE_LEDGERS.reliabilityAudit, legacyLifecycleRows, {
    vault,
    ...(configPath !== undefined ? { configPath } : {}),
  });
  for (const row of rows) {
    if (typeof row !== "object" || row === null) continue;
    const { audit_dir: dir, record } = row as { audit_dir?: unknown; record?: unknown };
    if (dir !== SESSION_LIFECYCLE_AUDIT_DIR || typeof record !== "object" || record === null) {
      continue;
    }
    const id = text((record as { details?: { session_id?: unknown } }).details?.session_id);
    if (id !== null) out.add(id);
  }
  return out;
}

/** The link's project key of `cwd` in the vault this store serves, or `null`. */
function linkedProject(
  cwd: string | null,
  vault: string | null,
  configPaths: ReadonlyArray<string>,
): string | null {
  if (cwd === null) return null;
  try {
    return resolveProjectScope(cwd, laneVaultRoot(vault), configPaths);
  } catch {
    return null;
  }
}

/**
 * What `indexedFile` answers: the file's real path and size, and what its
 * head recorded when it was checked.
 */
interface IndexedFile {
  readonly real: string;
  readonly stat: Stats;
  readonly recorded: ReturnType<typeof recorded>;
}

/**
 * The file an index entry names, when it passes every check of it (review
 * round 1, finding 1); `null` otherwise, and then nothing of it is read.
 * The entry's path must be absolute; its file name `<id>.jsonl` for the
 * entry's session id; its final name no link; its real path a regular
 * file outside the vault, the store and the view folder (`refused`, asked
 * of the real path); and its head Claude's, naming that same id. The
 * checks run in that order, each before anything the next one reads: the
 * name before any look at the disk, the `lstat`, `realpath` and `stat`
 * before any read, and the head, the one bounded read, last.
 */
function indexedFile(
  path: string,
  id: string,
  refused: (path: string) => boolean,
  sessions: SessionHost,
): IndexedFile | null {
  if (!isAbsolute(path) || basename(path) !== `${id}.jsonl`) return null;
  let real: string;
  try {
    if (lstatSync(path).isSymbolicLink()) return null;
    real = realpathSync(path);
    if (refused(real)) return null;
    const stat = statSync(real);
    if (!stat.isFile()) return null;
    // The head is read at the real path that was judged, not through the
    // entry's spelling again.
    const head = recorded(real, LIFECYCLE_ROOT, sessions);
    // A file of the lifecycle root is offered only when its head is
    // Claude's, naming the entry's session: the index was written from a
    // hook payload of a Claude Code session, and a rollout copied beside
    // one, or another session's log renamed, is no such log.
    if (head.adapter !== "claude" || head.session !== id) return null;
    return { real, stat, recorded: head };
  } catch {
    // A path that cannot be looked at is gone; nothing is offered from it.
    return null;
  }
}

/** What {@link enumerateSessionLogs} asks of the host. */
export const ENUMERATION_HOST = Object.freeze([
  "environment",
  "homeFolder",
  "repositoryLayout",
  "sessions.sessionRoots",
  "sessions.detectAdapterFromHead",
  "sessions.readSessionLedger",
  "sessions.isDreamSessionTranscript",
  "view.configuredViewTargetDir",
] as const);

/** See the module docblock. */
export async function enumerateSessionLogs(
  options: EnumerateSessionLogsOptions,
): Promise<SessionLogEnumeration> {
  const boardHost = requireBoardHost(options.boardHost, "enumerateSessionLogs", ENUMERATION_HOST);
  const sessions = boardHost.sessions;
  const links = linkConfigPaths({
    platform: process.platform,
    home: boardHost.homeFolder(),
    env: boardHost.environment(),
  });
  const host = options.host;
  const limit = options.limit ?? SESSION_LOGS_PER_PASS;
  const unreadable: string[] = [];
  const found: Array<{
    path: string;
    /** Where its bytes are read: `path`, or the real path the index's checks judged. */
    read: string;
    root: SessionRootView;
    mtimeMs: number;
    size: number;
    /** What an indexed file's head already recorded when it was checked; `null` until read. */
    recorded: ReturnType<typeof recorded> | null;
  }> = [];
  for (const root of sessions.sessionRoots(host)) {
    if (root.adapter === null) continue;
    const scan = filesUnder(root);
    unreadable.push(...scan.unreadable);
    for (const path of scan.files) {
      try {
        // A regular file only: a FIFO, a socket, a device or a directory is
        // skipped, a symlink followed only to a regular file (ruling 5).
        const link = lstatSync(path);
        const stat = link.isSymbolicLink() ? statSync(path) : link;
        if (!stat.isFile()) continue;
        found.push({
          path,
          read: path,
          root,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          recorded: null,
        });
      } catch (err) {
        unreadable.push(`${path}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  // Every real path this pass asks about is resolved once, and shared by
  // the lookups below.
  const realOf = realPathResolver();
  // This store's session lifecycle records: one read a pass, made when the
  // index or the admission first needs it.
  let lifecycle: Set<string> | null = null;
  const recordedSessions = (): Set<string> =>
    (lifecycle ??= lifecycleSessions(options.vault, options.configPath));
  // The logs the device-local index names (session-paths.ts, change
  // session-log-profiles, design D5). The index is a hint: an entry is
  // offered only when its file passes every check (`indexedFile`) and this
  // store holds a lifecycle record of its session (review round 2, finding
  // 11), and is skipped silently otherwise - ordinary, and not the roots'
  // to report. The file is offered at the real path its checks judged, and
  // every later read (the dream-session check, the hash, the turns) opens
  // that path, never the entry's spelling again (finding 12). Membership is
  // kept by real path, whichever root supplied the file: the set grows
  // after each accepted file, so two entries naming one file by two
  // spellings offer it once (review round 1, findings 6 and 7). A file a
  // root also finds keeps the root's spelling, the key its ledgers know it
  // by, and is read at the real path the checks judged: a link in the
  // root's spelling changed after the checks redirects no read.
  const byReal = new Map<string, number>();
  for (const [at, file] of found.entries()) {
    const real = realOf(file.path);
    if (!byReal.has(real)) byReal.set(real, at);
  }
  const indexedReals = new Set<string>();
  const indexed = Object.entries(
    readSessionPaths({
      storeId: options.store.storeId,
      storeRoot: options.store.root,
      vault: options.vault,
      ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
      view: boardHost.view,
    }).sessions,
  );
  // The machine config's view folder is read once for every entry; with a
  // config that cannot be read, where it lies is unknown and no entry is
  // offered.
  const refused =
    indexed.length === 0
      ? () => true
      : destinationRefusal(options.store.root, options.vault, options.configPath, boardHost.view, {
          failClosed: true,
        });
  for (const [id, entry] of indexed) {
    const checked = indexedFile(entry.path, id, refused, sessions);
    if (checked === null) continue;
    // A check apart from the file: the hook appends the session's lifecycle
    // record to this store before it writes the entry, so an entry of a
    // session this store never recorded (an index written for another
    // store's vault, by hand, or left by a hook whose record failed) offers
    // nothing.
    if (!recordedSessions().has(id)) continue;
    indexedReals.add(checked.real);
    const at = byReal.get(checked.real);
    if (at !== undefined) {
      const kept = found[at]!;
      if (kept.root !== LIFECYCLE_ROOT) {
        found[at] = {
          ...kept,
          read: checked.real,
          mtimeMs: checked.stat.mtimeMs,
          size: checked.stat.size,
        };
      }
      continue;
    }
    byReal.set(checked.real, found.length);
    found.push({
      path: checked.real,
      read: checked.real,
      root: LIFECYCLE_ROOT,
      mtimeMs: checked.stat.mtimeMs,
      size: checked.stat.size,
      recorded: checked.recorded,
    });
  }
  found.sort((a, b) => a.mtimeMs - b.mtimeMs || (a.path < b.path ? -1 : 1));
  // The import ledger and the scan ledger name a log by the spelling it was
  // recorded under; a log a root now spells otherwise (a sibling profile
  // folder found first) still matches its key by real path, each key
  // resolved once a pass after a first miss, and nothing is rewritten
  // (review round 2, finding 16).
  const imported = options.vault === null ? {} : sessions.readSessionLedger(options.vault).entries;
  let importedKey: ((path: string) => string | undefined) | null = null;
  // The projects the board holds cards of, read once a pass and only when a
  // log's folder has a key an earlier release gave otherwise (the resolver's step 5).
  let heldKeys: ReadonlySet<string> | null = null;
  const heldProject = (key: string): boolean => {
    if (heldKeys === null) {
      const read = readBoardFold(options.vault, {
        store: options.store,
        foldTopics: options.foldTopics,
      });
      heldKeys = new Set(
        "refused" in read
          ? []
          : [...read.fold.cards.values()].flatMap((c) => (c.project === null ? [] : [c.project])),
      );
    }
    return heldKeys.has(key);
  };
  const seenKey = realPathKeyLookup(options.seen ?? [], realOf);
  const openKey = realPathKeyLookup(options.open ?? [], realOf);
  const offeredKey = realPathKeyLookup(options.offeredSizes?.keys() ?? [], realOf);
  const named = new Map<string, string[]>();
  let withheld = 0;
  type Admitted = (typeof found)[number] & {
    readonly cwd: string | null;
    readonly session: string;
    readonly linked: string | null;
  };
  // The admitted logs of each kind, in the order the window takes them (ruling 5).
  const fresh: Admitted[] = [];
  const grown: Admitted[] = [];
  const { after, stop } = options;
  const later = (file: ScanPlace): boolean =>
    after === undefined ||
    file.mtimeMs > after.mtimeMs ||
    (file.mtimeMs === after.mtimeMs &&
      (after.before === true ? file.path >= after.path : file.path > after.path));
  const inOrder = [...found.filter(later), ...found.filter((file) => !later(file))];
  let cutAt: ScanPlace | undefined;
  for (const [at, file] of inOrder.entries()) {
    if (at > 0 && stop?.("judge") === true) {
      const last = inOrder[at - 1]!;
      cutAt = { mtimeMs: last.mtimeMs, path: last.path };
      named.clear();
      break;
    }
    const {
      adapter,
      cwd,
      session: recordedSession,
    } = file.recorded ?? recorded(file.read, file.root, sessions);
    // No shipped adapter reads it: no session log of a known format (ruling 7).
    if (adapter === null) continue;
    const stem = basename(file.path).replace(/\.[^.]+$/u, "");
    const session = recordedSession ?? stem;
    if (options.sessions?.has(session) === true) {
      named.set(session, [...(named.get(session) ?? []), file.read]);
    }
    const linked = linkedProject(cwd, options.vault, links);
    // A file the index names is admitted because the index names it: this
    // machine's hook was handed the path for this store's board.
    let admitted =
      linked !== null ||
      file.recorded !== null ||
      (indexedReals.size > 0 && indexedReals.has(realOf(file.path)));
    if (!admitted && options.vault !== null) {
      importedKey ??= realPathKeyLookup(Object.keys(imported), realOf);
      admitted = importedKey(file.path) !== undefined || recordedSessions().has(session);
    }
    if (!admitted) {
      withheld += 1;
      continue;
    }
    if (openKey(file.path) !== undefined) continue;
    const candidate = { ...file, recorded: null, cwd, session, linked };
    if (seenKey(file.path) === undefined) {
      fresh.push(candidate);
      continue;
    }
    const sizeKey = offeredKey(file.path);
    const offered = sizeKey === undefined ? -1 : (options.offeredSizes?.get(sizeKey) ?? -1);
    if (file.size > offered) grown.push(candidate);
  }
  grown.reverse();
  /** The log `file` gives, or `null` when it is not read (too large, a dream's, unreadable). */
  const accept = async (file: Admitted): Promise<SessionLog | null> => {
    const { cwd, session } = file;
    const tooLarge = `${file.path}: larger than ${SESSION_LOG_HASH_MAX_BYTES} bytes, not read`;
    if (file.size > SESSION_LOG_HASH_MAX_BYTES) {
      unreadable.push(tooLarge);
      return null;
    }
    if (await sessions.isDreamSessionTranscript(file.read, file.root.adapter ?? undefined)) {
      return null;
    }
    const hashed = hashRegularFile(file.read, SESSION_LOG_HASH_MAX_BYTES);
    if (hashed === null || "over" in hashed) {
      unreadable.push(hashed === null ? `${file.path}: not a regular file that reads` : tooLarge);
      return null;
    }
    const hash = hashed.hash;
    // The project is named by the board resolver alone, the link included,
    // so a log names the project a card written there names: a pointer's
    // `project` field counts, and a pointer in a refused folder (the home
    // folder) names none. The link above only admits the log.
    const resolution =
      cwd === null
        ? null
        : resolveBoardProject(cwd, options.vault, {
            reach: TRANSPORT_REACH.local,
            homeDir: host.home,
            boardHost,
            heldProject,
          });
    const project = resolution?.key ?? null;
    return {
      path: file.path,
      ...(file.read !== file.path ? { readPath: file.read } : {}),
      runtime: file.root.runtime,
      size: file.size,
      hash,
      session,
      cwd,
      mtimeMs: file.mtimeMs,
      project,
      projectVia: resolution?.via ?? null,
    };
  };
  const taken = { fresh: [] as SessionLog[], grown: [] as SessionLog[] };
  const queues = { fresh, grown };
  let hashed = false;
  let hashCut = false;
  /** Take logs of `kind` in its order until it holds `max` or has none left. */
  const fill = async (kind: "fresh" | "grown", max: number): Promise<void> => {
    while (taken[kind].length < max && queues[kind].length > 0) {
      if (hashed && stop?.("hash") === true) {
        hashCut = true;
        return;
      }
      hashed = true;
      // oxlint-disable-next-line no-await-in-loop -- one log at a time, in the window's order, bounded by the limit
      const log = await accept(queues[kind].shift()!);
      if (log === null) continue;
      taken[kind].push(log);
      // oxlint-disable-next-line no-await-in-loop -- the log's turns are read before the next log
      await options.each?.(log);
    }
  };
  const grownShare = Math.min(limit, Math.round(limit * SEEN_SHARE));
  await fill("fresh", limit - grownShare);
  await fill("grown", grownShare);
  // A kind that did not fill its share leaves the rest to the other.
  await fill("fresh", limit - taken.grown.length);
  await fill("grown", limit - taken.fresh.length);
  const logs = [...taken.fresh, ...taken.grown];
  return {
    logs,
    withheld,
    unreadable: unreadable.toSorted(),
    named,
    ...(cutAt !== undefined ? { cutAt } : {}),
    ...(hashCut ? { hashCut } : {}),
  };
}
