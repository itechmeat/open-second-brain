/**
 * Opening, healing and closing the index file: crash recovery from a
 * reindex `.bak`, the connection pragmas, the schema gate a read open
 * refuses on, and the WAL consolidation an orderly close owes the next
 * opener.
 *
 * Everything here is about the FILE, not about any one table.
 */

import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname } from "node:path";

import {
  applyMigrations,
  findSchemaGaps,
  formatSchemaGaps,
  LATEST_SCHEMA_VERSION,
  readSchemaVersion,
  REINDEX_COMMAND,
  type SchemaGap,
} from "../schema.ts";
import { SearchError } from "../search-error.ts";
import type { ResolvedSearchConfig } from "../types.ts";
import { ensureFts5 } from "./keyword.ts";
import { nowIso } from "./sql.ts";
import {
  deleteState,
  getState,
  INTEGRITY_CHECKED_AT_STATE_KEY,
  INTEGRITY_FAULT_STATE_KEY,
  setState,
} from "./state.ts";
import { loadVecExtension } from "./vectors.ts";
import {
  acquireWriterLease,
  acquireWriterLeaseSync,
  keepWriterLeasesFresh,
  WRITER_LEASE_BLOCKING_BUDGET_MS,
  type WriterLease,
} from "./writer-lock.ts";
import { synchronousWaitLimitMs } from "../../lock-wait-allowance.ts";
import { closeDatabase } from "../../sqlite-close.ts";
import {
  atomicWriteFileSync,
  unlinkWithRetry,
  WINDOWS_RENAME_RETRY_BUDGET_MS,
} from "../../fs-atomic.ts";
import { SQLITE_SIBLING_SUFFIXES, unparkSqliteFileSet } from "../../sqlite-file-set.ts";
import { STORE_PARK_MARKER_SUFFIX } from "../../sqlite-file-set.ts";
import {
  probeVaultBacking,
  VAULT_BACKING_REMOTENESS,
  type StatfsProbe,
  type VaultBackingVerdict,
} from "../../vault-backing.ts";

/** A connection on the index, plus the vec ABI it opened under. */
export interface OpenedDatabase {
  readonly db: Database;
  /** sqlite-vec version this connection loaded, or null when unavailable. */
  readonly vecVersion: string | null;
}

/** {@link OpenedDatabase} plus the writer lock the caller now owns. */
export interface OpenedWriteDatabase extends OpenedDatabase {
  readonly release: () => Promise<void>;
}

/** The journal modes an index open can set. */
type JournalMode = "wal" | "delete";

/** The journal-mode decision the backing verdict calls for. */
export interface JournalModeDecision {
  readonly journalMode: JournalMode;
  /**
   * One stderr line naming the filesystem and the reason WAL is skipped,
   * or `null` when the default mode stands.
   */
  readonly warning: string | null;
}

/**
 * The journal mode an index open sets, decided by the backing probe -
 * pure, so the whole decision is checkable without a real mount.
 *
 * WAL is the default everywhere EXCEPT a backing the probe classifies
 * remote (a named network filesystem): WAL's shared-memory index needs
 * advisory-lock semantics nfs/cifs do not provide, and a WAL file left on
 * such a mount is the corruption story, not a performance tradeoff. On
 * those the open keeps the DELETE mode a fresh sqlite file already has.
 * This is a skip, never a refusal: the index on someone's NFS server was
 * a deliberate deployment, and it must keep opening - slower, honest.
 * Every non-remote answer, including the silent undetermined ones
 * (unknown type, unreadable path, non-Linux), keeps WAL: the absence of a
 * network finding is not evidence for changing the default.
 */
export function journalModeForBacking(
  backing: VaultBackingVerdict,
  dbPath: string,
): JournalModeDecision {
  if (backing.remoteness !== VAULT_BACKING_REMOTENESS.remote) {
    return { journalMode: "wal", warning: null };
  }
  return {
    journalMode: "delete",
    warning:
      `search index at ${dbPath} is backed by ${backing.filesystem}, a network filesystem: ` +
      `WAL journaling is unreliable across hosts, so the index opens with journal mode DELETE ` +
      `(slower writes; no -wal sibling)`,
  };
}

/** Whether the journal-mode switch took, or another connection blocked it. */
type JournalModeSwitch = "set" | "busy";

/**
 * True for SQLite's "another connection holds the file" refusal. Leaving
 * WAL needs exclusive access, so `PRAGMA journal_mode = delete` on an
 * index in WAL fails at once while any other connection has it open -
 * the busy timeout does not apply to that switch.
 */
function isBusyError(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  if (
    typeof code === "string" &&
    (code.startsWith("SQLITE_BUSY") || code.startsWith("SQLITE_LOCKED"))
  ) {
    return true;
  }
  const msg = e instanceof Error ? e.message : String(e);
  return /database is locked|database table is locked/i.test(msg);
}

/**
 * Set the journal mode, keeping the current one when another connection
 * blocks the switch. A blocked switch is a mode the open could not change,
 * not a broken index: every other error still throws.
 */
function applyPragmas(db: Database, journalMode: JournalMode): JournalModeSwitch {
  // The busy timeout first: every statement after it waits for a lock
  // instead of failing at once. A connection that opens a WAL file while
  // another one holds it (a search reading a rebuild's staging file while
  // the rebuild reopens it) can meet SQLITE_BUSY_RECOVERY on its first
  // statement, and the rebuild used to die of that.
  db.exec(`PRAGMA busy_timeout = ${synchronousWaitLimitMs(5_000)}`);
  let switched: JournalModeSwitch = "set";
  try {
    db.exec(`PRAGMA journal_mode = ${journalMode}`);
  } catch (e) {
    if (!isBusyError(e)) throw e;
    switched = "busy";
  }
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA synchronous = NORMAL");
  // The busy timeout above also lets a concurrent writer (e.g. an indexer
  // holding the WAL write lock) be waited for instead of failing at once
  // with SQLITE_BUSY. Matters for the opportunistic query-cache writes a
  // read-mode connection makes during search (v0.20.0); search itself also
  // degrades gracefully.
  return switched;
}

/** Index paths whose blocked journal-mode switch this process already announced. */
const busySwitchWarned = new Set<string>();

function busySwitchWarning(dbPath: string, journalMode: JournalMode): string {
  const current = journalMode === "delete" ? "WAL" : "DELETE";
  return (
    `search index at ${dbPath}: journal mode stays ${current} until other connections close ` +
    `(the switch to ${journalMode.toUpperCase()} needs exclusive access; it is retried on the next write open)`
  );
}

/** The parked previous index, newest first: `.old` is parked over an older, embedding-richer `.bak`. */
const PARKED_INDEX_SUFFIXES: ReadonlyArray<string> = Object.freeze([".old", ".bak"]);

/**
 * Put a parked previous index back at the live path when there is no live
 * index: what a rebuild leaves when it dies between the renames of its
 * swap (`sqlite-file-set.ts` moves a set one file at a time, so the parked
 * main file and its journals may be split between the two names). The
 * newest parked set (`.old`) is preferred, and its siblings come back
 * before its main file. The caller holds the writer lock. Returns the
 * parked path restored from, or null when there was nothing to restore.
 *
 * Nothing parked is ever deleted here, also beside a live index: a parked
 * set is the previous index until a rebuild has verified one that
 * supersedes it, and only that rebuild removes it (`reindexVault`).
 *
 * `lease` is the writer lock the caller holds. On Windows each rename may
 * retry for seconds, so the lease is kept fresh through the moves, and
 * ownership is proven before every rename, every undo and the marker
 * clear: once another writer has taken the lock over, this recovery
 * renames nothing more and leaves the marker for that holder, whose own
 * restore finishes the job by it. Throws then: `INDEX_LOCKED`, or the
 * move's error naming what stayed where when the loss came mid-move.
 */
export function restoreParkedIndexUnderLock(dbPath: string, lease: WriterLease): string | null {
  return keepWriterLeasesFresh(PARKED_RESTORE_LEASE_BUDGET_MS, () => {
    lease.assertHeld();
    if (existsSync(dbPath)) {
      // A live index is in place: whatever swap wrote the marker finished
      // or never moved the main file, and the marker names nothing.
      clearParkMarker(dbPath);
      return null;
    }
    const marked = readParkMarker(dbPath);
    const order =
      marked === null
        ? PARKED_INDEX_SUFFIXES
        : [marked, ...PARKED_INDEX_SUFFIXES.filter((s) => s !== marked)];
    for (const suffix of order) {
      const source = dbPath + suffix;
      if (!existsSync(source)) continue;
      unparkSqliteFileSet(source, dbPath, undefined, () => lease.assertHeld());
      lease.assertHeld();
      clearParkMarker(dbPath);
      return source;
    }
    return null;
  });
}

/**
 * How long a parked-index restore keeps the lease fresh: every rename of
 * the set and every undo of it, each at its full Windows retry budget, and
 * a margin.
 */
const PARKED_RESTORE_LEASE_BUDGET_MS =
  2 * (SQLITE_SIBLING_SUFFIXES.length + 1) * WINDOWS_RENAME_RETRY_BUDGET_MS + 10_000;

/**
 * The marker a swap writes beside the index at `dbPath` before it parks
 * the live set. Suffix order alone cannot tell which parked main a split
 * set's journals at the live path belong to: once a verified rebuild has
 * kept `.old` and removed `.bak`, the next swap parks the newer index at
 * `.bak`, and a stop between its renames leaves that main beside the
 * older `.old`. The marker names the parked name the interrupted swap
 * used, so the crash restore reunites that set first. It is read only
 * while the live main file is absent, and cleared under the writer lock
 * once a live index is in place.
 */
export function parkMarkerPath(dbPath: string): string {
  return dbPath + STORE_PARK_MARKER_SUFFIX;
}

/**
 * Record, durably, that the set at `dbPath` is about to be parked at
 * `parkedPath` (one of the parked names). The caller holds the writer lock.
 */
export function writeParkMarker(dbPath: string, parkedPath: string): void {
  const suffix = parkedPath.slice(dbPath.length);
  if (!parkedPath.startsWith(dbPath) || !PARKED_INDEX_SUFFIXES.includes(suffix)) {
    throw new Error(`${parkedPath} is not a parked name of ${dbPath}`);
  }
  // Written to a synced temporary file and renamed in, so a stop leaves
  // either no marker or a whole one.
  atomicWriteFileSync(parkMarkerPath(dbPath), `${suffix}\n`);
}

/** Remove the park marker of `dbPath`. The caller holds the writer lock. */
export function clearParkMarker(dbPath: string): void {
  try {
    unlinkWithRetry(parkMarkerPath(dbPath));
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code !== "ENOENT") throw err;
  }
}

/**
 * The parked suffix the marker names, or null when there is none or it is
 * not one. A record that cannot be read (an I/O error, a format from a
 * newer release) also reads as null, so the restore falls back to suffix
 * order, the behaviour before the record existed: the product writes the
 * record atomically and never leaves a torn one, and the fallback deletes
 * nothing parked.
 */
export function readParkMarker(dbPath: string): string | null {
  let text: string;
  try {
    text = readFileSync(parkMarkerPath(dbPath), "utf8").trim();
  } catch {
    return null;
  }
  return PARKED_INDEX_SUFFIXES.includes(text) ? text : null;
}

/**
 * Crash-recovery preamble shared by every `Store.open` (and the self-heal
 * inspection): if the live index file is absent but a parked previous
 * index is present, restore it ({@link restoreParkedIndexUnderLock}).
 * Guarded by the SAME writer lock `reindexVault` holds across its swap,
 * so a read that opens during the swap's brief db-absent window cannot
 * mistake it for a crashed reindex and clobber the freshly built index
 * with the stale `.bak` (the silent-data-loss race, A.2).
 *
 * Lock semantics distinguish the two cases without a heuristic:
 *   - a live reindex mid-swap holds a heartbeated (non-stale) lock, so we
 *     block briefly, then find `dbPath` present and skip the restore;
 *   - a genuine crash leaves a stale lock (no heartbeat) that is taken over
 *     within the stale window, after which we restore.
 * If the lock cannot be taken at all we skip the restore rather than risk a
 * clobber; the caller's open path then re-evaluates existence and reports
 * honestly (INDEX_MISSING).
 *
 * A parked set beside a present live index is left alone: the live index
 * may be one a rebuild swapped in and died before verifying, so the
 * parked set is still the last index known to be good.
 */
export function restoreFromBakIfMissing(dbPath: string): void {
  if (!parkedWithoutLive(dbPath)) return;
  let lease: WriterLease;
  try {
    lease = acquireWriterLeaseSync(dbPath);
  } catch {
    // A live writer holds the lock (mid-swap). Do not restore — the swap
    // will place the fresh index; the open path re-checks existence.
    return;
  }
  try {
    // Re-checked under the lock: the swap may have completed while we
    // waited, or another opener may have already restored.
    restoreAnnounced(dbPath, lease);
  } catch {
    /* fall through — open path below will report INDEX_MISSING */
  } finally {
    lease.release();
  }
}

/** Whether there is no live index at `dbPath` and a parked one beside it. */
function parkedWithoutLive(dbPath: string): boolean {
  return !existsSync(dbPath) && PARKED_INDEX_SUFFIXES.some((suffix) => existsSync(dbPath + suffix));
}

/** {@link restoreParkedIndexUnderLock}, saying so on standard error. */
function restoreAnnounced(dbPath: string, lease: WriterLease): void {
  const source = restoreParkedIndexUnderLock(dbPath, lease);
  if (source === null) return;
  // eslint-disable-next-line no-console
  console.error(`restored search index from ${source} (previous reindex crash)`);
}

/**
 * The read open's schema gate. A corrupt or non-O2B sqlite file at the
 * index path can make readSchemaVersion throw raw SQLITE errors (e.g.
 * "no such table: index_state"). Surface those as a typed
 * INDEX_UNREADABLE so callers see a code, not a stray Error.
 *
 * The version integer alone is not the schema. A file stamped with the
 * current version whose `chunk_entities` table or `documents.authored_at`
 * column has gone missing passes the integer comparison and then fails
 * deep inside a query with a raw `no such table` / `no such column`, which
 * names no exit. The presence check closes that: it compares the file
 * against the manifest DERIVED from the migrations (see
 * {@link findSchemaGaps}) and refuses through the SAME `SCHEMA_MISMATCH`
 * that already names the reindex command, because a structurally
 * incomplete index is a schema mismatch by any useful definition.
 *
 * It is metadata-only - a table listing plus one `table_info` per expected
 * table - and costs about a third of a millisecond on the query hot path.
 */
function assertSchemaIsCurrent(db: Database, dbPath: string): void {
  let version: number;
  try {
    version = readSchemaVersion(db);
  } catch (e) {
    if (e instanceof SearchError) throw e;
    const msg = e instanceof Error ? e.message : String(e);
    throw new SearchError("INDEX_UNREADABLE", `cannot read schema_version from ${dbPath}: ${msg}`, {
      cause: e,
    });
  }
  if (version !== LATEST_SCHEMA_VERSION) {
    throw new SearchError(
      "SCHEMA_MISMATCH",
      `index schema version ${version} != ${LATEST_SCHEMA_VERSION}. Run: ${REINDEX_COMMAND}`,
    );
  }
  let gaps: ReadonlyArray<SchemaGap>;
  try {
    gaps = findSchemaGaps(db);
  } catch (e) {
    if (e instanceof SearchError) throw e;
    const msg = e instanceof Error ? e.message : String(e);
    throw new SearchError("INDEX_UNREADABLE", `cannot read the schema of ${dbPath}: ${msg}`, {
      cause: e,
    });
  }
  if (gaps.length > 0) {
    throw new SearchError(
      "SCHEMA_MISMATCH",
      `index at ${dbPath} is stamped schema version ${version} but is missing ` +
        `${formatSchemaGaps(gaps)}. Run: ${REINDEX_COMMAND}`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// The structural integrity gate
// ─────────────────────────────────────────────────────────────────────────────

/** `PRAGMA quick_check`'s verdict text when the file is intact. */
const QUICK_CHECK_OK = "ok";

/**
 * Errors `PRAGMA quick_check` is asked to report before it stops. A
 * refusal needs a cause, not an inventory, and a bounded list keeps a
 * badly damaged file from producing a megabyte of verdict text.
 */
const QUICK_CHECK_MAX_ERRORS = 5;

/**
 * How long a completed full check stands for. The scan is linear in the
 * size of the index and I/O bound, so its rate is a property of the
 * machine, not of this code: between roughly 8 and 22 ms per megabyte on
 * the hosts it has been measured on, which is seconds to tens of seconds
 * for a gigabyte-scale index. That is why it can never run on the read
 * path (that is per query) and why even the write path runs it at most
 * once a day rather than on every open.
 *
 * This interval governs how often the SCAN runs. It says nothing about
 * whether an already-recorded fault is honoured - see
 * {@link runWriteOpenIntegrityGate}.
 */
const INTEGRITY_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * The outcome of a full structural scan. `inconclusive` marks a scan that
 * could not complete for an operational reason (an I/O error, a busy or
 * locked file, memory): it is not a pass, and it is not evidence of damage
 * either, so no caller condemns, records or discards anything on it.
 */
export type IntegrityVerdict =
  | { readonly ok: true }
  | { readonly ok: false; readonly fault: string; readonly inconclusive?: true };

/**
 * SQLite result codes that mean the file itself is damaged, as opposed to
 * a scan that could not run: corruption found mid-scan, or a file that is
 * not a database at all.
 */
const STRUCTURAL_ERROR_CODES: ReadonlyArray<string> = Object.freeze([
  "SQLITE_CORRUPT",
  "SQLITE_NOTADB",
]);

/** Whether a raised scan error reports damage to the file (by its SQLite code). */
function isStructuralScanError(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  if (typeof code !== "string") return false;
  return STRUCTURAL_ERROR_CODES.some((c) => code === c || code.startsWith(`${c}_`));
}

/**
 * SQLite result codes of a failure that says nothing about the file: a lock,
 * a read, a write or an open the system refused, a lack of memory.
 */
const PASSING_ERROR_CODES: ReadonlyArray<string> = Object.freeze([
  "SQLITE_BUSY",
  "SQLITE_LOCKED",
  "SQLITE_IOERR",
  "SQLITE_CANTOPEN",
  "SQLITE_READONLY",
  "SQLITE_NOMEM",
]);

/**
 * Whether `e`, or what it was raised for, may be gone at the next try, so
 * that an index it kept from being read is not to be taken for a lost one.
 */
export function mayPass(e: unknown): boolean {
  const { code, cause } = (e ?? {}) as { code?: unknown; cause?: unknown };
  if (typeof code === "string" && PASSING_ERROR_CODES.some((c) => code.startsWith(c))) return true;
  return cause !== undefined && mayPass(cause);
}

/**
 * Run `PRAGMA quick_check` and classify the result.
 *
 * Three outcomes collapse to "faulty", and deliberately so: a verdict
 * other than `ok`, a scan that raises SQLITE_CORRUPT (or SQLITE_NOTADB)
 * because the damage stops it completing, and a scan that returns no
 * verdict row at all. None of them is evidence of a healthy file, so none
 * of them may pass. Any other raised error (an I/O error, SQLITE_BUSY,
 * out of memory) is `inconclusive`: the scan did not run to a verdict,
 * which is no more evidence of damage than of health.
 */
export function runIntegrityCheck(db: Database): IntegrityVerdict {
  let rows: ReadonlyArray<{ quick_check: string }>;
  try {
    rows = db
      .query<{ quick_check: string }, []>(`PRAGMA quick_check(${QUICK_CHECK_MAX_ERRORS})`)
      .all();
  } catch (e) {
    const fault = e instanceof Error ? e.message : String(e);
    return isStructuralScanError(e)
      ? { ok: false, fault }
      : { ok: false, fault, inconclusive: true };
  }
  if (rows.length === 0) return { ok: false, fault: "quick_check returned no verdict" };
  const verdict = rows.map((r) => r.quick_check).join("; ");
  return verdict === QUICK_CHECK_OK ? { ok: true } : { ok: false, fault: verdict };
}

/** The message every refusal on a recorded fault carries. */
function integrityFaultMessage(dbPath: string, fault: string): string {
  return (
    `search index at ${dbPath} failed a structural integrity check: ${fault}. ` +
    `Run: ${REINDEX_COMMAND}`
  );
}

/**
 * The refusal every open owes a condemned file: consult the verdict a
 * previous FULL check recorded, and refuse while it stands.
 *
 * No open can afford to run the scan unconditionally - a read open happens
 * on every single query and the scan costs seconds - so what every open
 * can honestly do is refuse to touch a file that a completed check found
 * malformed. That costs one key lookup and is therefore affordable
 * everywhere, which is why it is applied everywhere rather than only on
 * the read path. The absence of a fault is NOT a pass and is never
 * reported as one: it means either that the last check passed or that no
 * check has run here yet, and `integrity_checked_at` is the only thing
 * that distinguishes those two.
 */
function assertNoRecordedIntegrityFault(db: Database, dbPath: string): void {
  const fault = getState(db, INTEGRITY_FAULT_STATE_KEY);
  if (fault === null) return;
  throw new SearchError("INDEX_UNREADABLE", integrityFaultMessage(dbPath, fault));
}

/**
 * Whether a fresh full scan is due: true unless a completed scan is
 * recorded within {@link INTEGRITY_CHECK_INTERVAL_MS}.
 *
 * A stamp that is absent, unparseable, or in the FUTURE (a clock that
 * moved backwards) all mean the same thing: nothing here can be relied on
 * to say when the last scan happened, so scan.
 */
function fullScanIsDue(db: Database): boolean {
  const stamp = getState(db, INTEGRITY_CHECKED_AT_STATE_KEY);
  const ageMs = stamp === null ? Number.NaN : Date.now() - Date.parse(stamp);
  return !(Number.isFinite(ageMs) && ageMs >= 0 && ageMs < INTEGRITY_CHECK_INTERVAL_MS);
}

/**
 * The write open's integrity gate: run the scan when one is due, and
 * otherwise honour the verdict the last one recorded - BOTH of its arms.
 *
 * That second clause is the whole point, and it used to be missing. The
 * recorded fault is a cached verdict and the interval is its lifetime; the
 * bug was applying that lifetime to the PASSING arm only. A completed scan
 * that condemns the file stamps `integrity_checked_at` exactly as a
 * passing one does, so an interval that short-circuited before anything
 * consulted `integrity_fault` skipped the gate entirely for the next 24
 * hours on precisely the files that had just been condemned - and
 * `o2b search check --integrity` produces that state on demand, so running
 * the diagnostic on a damaged index opened the window rather than closing
 * it. Within the interval the verdict now stands as a whole: a pass means
 * skip the scan, a fault means refuse, as it always has on the read path.
 *
 * A DUE scan still re-derives the verdict rather than trusting the cached
 * one, which is what lets a fault the operator has since repaired be
 * cleared instead of becoming permanent.
 *
 * The scan itself runs here and nowhere else. This is the one seam
 * where a multi-second scan is already noise - an index run reads, chunks
 * and often embeds the whole vault - and it is also the moment it matters
 * most, because everything after it WRITES into the file. The verdict is
 * recorded in `index_state`, which needs no migration, so the read path
 * can act on it for the price of one key lookup.
 *
 * The interval is the cost control for the scan alone: a burst of index
 * runs pays for one scan, not one per open. The price of that is stated
 * plainly - corruption arising inside the window is not noticed until the
 * window closes. Paying for a scan on every write open instead would put
 * tens of seconds in front of every `o2b brain tiers` invocation, and
 * paying it on the read path would put it in front of every query.
 *
 * The refusal leaves exactly one exit, and it is not blocked by this gate:
 * `reindexVault` builds into a `.new` staging file and swaps it in, so it
 * never opens the condemned file for writing. A condemned index therefore
 * stays repairable by `o2b search reindex` - and by the `openReadOrSelfHeal`
 * rebuild the query path performs for itself - which is what makes
 * refusing every other write open safe.
 *
 * Recording is best effort - a file damaged badly enough may refuse the
 * write - but the REFUSAL is not: the fault is thrown either way, naming
 * its cause and its exit.
 */
function runWriteOpenIntegrityGate(db: Database, dbPath: string): void {
  if (!fullScanIsDue(db)) {
    // No scan this open - so the last one's verdict is what stands, and a
    // condemning verdict must refuse here just as it does on a read open.
    assertNoRecordedIntegrityFault(db, dbPath);
    return;
  }

  // A full scan of a large index blocks for as long as it reads; the open
  // holds the writer lock, kept fresh off the blocked thread meanwhile.
  const verdict = keepWriterLeasesFresh(WRITER_LEASE_BLOCKING_BUDGET_MS, () =>
    runIntegrityCheck(db),
  );
  if (!verdict.ok && verdict.inconclusive === true) {
    // Neither stamped nor recorded: the next write open scans again, and
    // the file is not condemned (a rebuild would discard a sound index).
    throw new SearchError(
      "INDEX_LOCKED",
      `the integrity check of the search index at ${dbPath} could not complete ` +
        `(${verdict.fault}); nothing was recorded, and the next write open checks again`,
    );
  }
  try {
    setState(db, INTEGRITY_CHECKED_AT_STATE_KEY, nowIso());
    if (verdict.ok) deleteState(db, INTEGRITY_FAULT_STATE_KEY);
    else setState(db, INTEGRITY_FAULT_STATE_KEY, verdict.fault);
  } catch (e) {
    if (verdict.ok) throw e;
    // The file is malformed AND will not accept the record of it. The
    // refusal below still names the cause; only the memo is lost.
    const msg = e instanceof Error ? e.message : String(e);
    // eslint-disable-next-line no-console
    console.error(`search store: could not record the integrity fault in ${dbPath}: ${msg}`);
  }
  if (!verdict.ok) {
    throw new SearchError("INDEX_UNREADABLE", integrityFaultMessage(dbPath, verdict.fault));
  }
}

/**
 * How often a read open that met a rebuild's swap starts again. One swap
 * moves the live path once, so the second attempt answers; the third is
 * for a rebuild right behind it.
 */
const READ_OPEN_ATTEMPTS = 3;

/** Which file `path` names now (device and inode), or null when that cannot be told. */
function fileIdentity(path: string): string | null {
  try {
    const stat = statSync(path, { bigint: true });
    return `${stat.dev}:${stat.ino}`;
  } catch {
    return null;
  }
}

/**
 * Whether the filesystem gives a file the same number each time it is
 * asked. A few network and user-space filesystems make the numbers up, so
 * two different ones there do not mean two files. A swap is told apart by
 * looking again at once: it changes the file one time and needs a whole
 * build before the next, so after it two looks in a row agree.
 */
function numbersFilesSteadily(path: string): boolean {
  const looks = Array.from({ length: 4 }, () => fileIdentity(path));
  return looks.some((look, i) => i > 0 && look === looks[i - 1]);
}

/**
 * Open the index for reading: no lock, no migration. An index at an
 * older schema is refused rather than upgraded, because a reader holds
 * no writer lock and must not migrate under a concurrent writer.
 *
 * A rebuild may swap its index in at any moment of the open. SQLite opens
 * the main file first and finds its journals by name at the first
 * statement, so a connection caught in between holds the previous index
 * and would use the journals of the new one, where a write of its own
 * (a cached query) would damage the new index. So the open is only good
 * when the path still names the same file after the first reads; otherwise
 * the connection is dropped before anything is written through it, the
 * swap is waited for, and the open starts again. An open that every
 * attempt lost to a swap is refused, never answered from such a
 * connection; `INDEX_UNREADABLE` lets a search look at the index under the
 * writer lock, find it current and open it once more. Where file numbers
 * mean nothing ({@link numbersFilesSteadily}) the check cannot be made, and
 * the open stands as it is.
 *
 * A missing index with a parked one beside it is restored, or its swap
 * waited for, here and not in the caller, so a read waits for the lock once.
 */
export function openReadDatabase(
  config: ResolvedSearchConfig,
  loadVec: boolean,
  opts: OpenWriteDatabaseOptions = {},
): OpenedDatabase {
  for (let attempt = 1; ; attempt++) {
    const before = fileIdentity(config.dbPath);
    let opened: OpenedDatabase | null = null;
    let failure: unknown = null;
    try {
      opened = openReadDatabaseOnce(config, loadVec, opts);
    } catch (e) {
      failure = e;
    }
    // An absent file is asked for once more: the swap leaves none for a moment.
    const settled =
      fileIdentity(config.dbPath) === before
        ? before !== null || attempt > 1
        : !numbersFilesSteadily(config.dbPath);
    if (settled && opened !== null) return opened;
    closeDatabase(opened?.db);
    if (settled) throw failure;
    if (attempt === READ_OPEN_ATTEMPTS) {
      throw new SearchError(
        "INDEX_UNREADABLE",
        `the search index at ${config.dbPath} was replaced by a rebuild each time it was opened; try again`,
      );
    }
    restoreFromBakIfMissing(config.dbPath);
  }
}

function openReadDatabaseOnce(
  config: ResolvedSearchConfig,
  loadVec: boolean,
  opts: OpenWriteDatabaseOptions,
): OpenedDatabase {
  if (!existsSync(config.dbPath)) {
    throw new SearchError(
      "INDEX_MISSING",
      `search index not initialised at ${config.dbPath}. Run: o2b search index`,
    );
  }
  let db: Database;
  try {
    // Never created here: a read that meets the moment without a file in a
    // rebuild's swap would leave an empty database at the live path.
    db = new Database(config.dbPath, { readwrite: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new SearchError("INDEX_UNREADABLE", `cannot open ${config.dbPath}: ${msg}`, {
      cause: e,
    });
  }
  try {
    // The same decision the write open makes, and it MUST be the same:
    // journal_mode is persistent file state, so an unconditional WAL here
    // would flip a remote-backed index back to WAL behind the write
    // open's back. Silent by design: read opens happen per query, and the
    // skip was already announced by the write open that created or
    // upgraded the index. A switch another connection blocks keeps the
    // current mode: a read is correct in either, and the conversion is
    // the write open's to finish under the writer lock.
    const backing = probeVaultBacking(dirname(config.dbPath), { statfs: opts.statfs });
    applyPragmas(db, journalModeForBacking(backing, config.dbPath).journalMode);
    ensureFts5(db);
    assertSchemaIsCurrent(db, config.dbPath);
    assertNoRecordedIntegrityFault(db, config.dbPath);
    return { db, vecVersion: loadVec ? loadVecExtension(db) : null };
  } catch (e) {
    closeDatabase(db);
    if (e instanceof SearchError) throw e;
    // `new Database()` above is lazy: a file that is not a SQLite database
    // at all only raises on the FIRST statement, which is `applyPragmas`.
    // Untyped, that error escaped the self-heal path this module's callers
    // rely on, so the very case the read path documents itself as healing -
    // a non-O2B file at the index path - was the one it did not heal.
    const msg = e instanceof Error ? e.message : String(e);
    throw new SearchError("INDEX_UNREADABLE", `cannot open ${config.dbPath}: ${msg}`, {
      cause: e,
    });
  }
}

/** Options on the read and write opens, all defaulted; the seam tests need. */
export interface OpenWriteDatabaseOptions {
  /**
   * Injected statfs probe for the remoteness classification. Defaults to
   * `node:fs`'s `statfsSync`; simulating an NFS backing needs no mount.
   */
  readonly statfs?: StatfsProbe;
}

/**
 * Open the index for writing: create the file if absent, take the
 * exclusive writer lock, then migrate to the current schema. The
 * returned `release` is the caller's to hold until close.
 */
export async function openWriteDatabase(
  config: ResolvedSearchConfig,
  loadVec: boolean,
  opts: OpenWriteDatabaseOptions = {},
): Promise<OpenedWriteDatabase> {
  mkdirSync(dirname(config.dbPath), { recursive: true });
  // The backing decides the journal mode before any connection exists.
  // The probed path is the directory: the index file itself may not exist
  // yet, and the mode decision is about the FILESYSTEM under it.
  const backing = probeVaultBacking(dirname(config.dbPath), { statfs: opts.statfs });
  const decision = journalModeForBacking(backing, config.dbPath);

  // A write session has no single commit point to check its lease at, so
  // a lease lost to a takeover stops the session where the loss is seen:
  // the connection turns read-only (a write that slips past a caught
  // throw is refused by SQLite) and the loss is thrown as INDEX_LOCKED -
  // into the index walk from its check-in, or out of the heartbeat timer,
  // which ends the process as `proper-lockfile` did for a lost lock.
  let session: Database | null = null;
  const lease = await acquireWriterLease(config.dbPath, {
    onLost: (err) => {
      try {
        session?.exec("PRAGMA query_only = ON");
      } catch {
        /* the throw below still stops the session */
      }
      throw err;
    },
  });
  const release = async (): Promise<void> => lease.release();

  let db: Database;
  try {
    // The file is created only now, under the lock: one created before it
    // would stay behind when the lock is refused, and an empty index at the
    // live path keeps the parked one of a killed rebuild from coming back.
    if (parkedWithoutLive(config.dbPath)) restoreAnnounced(config.dbPath, lease);
    db = new Database(config.dbPath);
    session = db;
  } catch (e) {
    await release();
    if (e instanceof SearchError) throw e;
    const msg = e instanceof Error ? e.message : String(e);
    throw new SearchError("INDEX_UNREADABLE", `cannot open ${config.dbPath}: ${msg}`, {
      cause: e,
    });
  }

  try {
    const switched = applyPragmas(db, decision.journalMode);
    if (switched === "busy" && !busySwitchWarned.has(config.dbPath)) {
      busySwitchWarned.add(config.dbPath);
      // eslint-disable-next-line no-console
      console.error(busySwitchWarning(config.dbPath, decision.journalMode));
    }
    if (decision.warning !== null) {
      // eslint-disable-next-line no-console
      console.error(decision.warning);
    }
    applyMigrations(db, {
      ftsTokenize: config.ftsTokenize,
      trigram: config.recall.trigramPrefilterEnabled,
    });
    runWriteOpenIntegrityGate(db, config.dbPath);
    ensureFts5(db);
    return { db, vecVersion: loadVec ? loadVecExtension(db) : null, release };
  } catch (e) {
    await abandonWriteDatabase(db, release);
    throw e;
  }
}

/** Unwind a write open that failed after the lock was taken. */
export async function abandonWriteDatabase(
  db: Database,
  release: () => Promise<void>,
): Promise<void> {
  try {
    closeDatabase(db);
  } catch {
    /* ignore close errors */
  }
  await release();
}

/**
 * Writer mode: consolidate WAL into the main file and switch back to
 * DELETE journal mode so the `-wal`/`-shm` siblings are removed. This
 * matters for `reindexVault`: after the temp-file rename swap, any
 * orphan `*-wal` next to the new main would trigger
 * SQLITE_IOERR_SHORT_READ on the next open.
 *
 * A switch another open connection blocks (SQLITE_BUSY or SQLITE_LOCKED:
 * a search still reading, as on the first search after an in-place
 * upgrade) is not a failure: the index stays in WAL mode, which every
 * connection reads correctly, SQLite's automatic checkpoint keeps the log
 * bounded, the swap moves the log with its database
 * (`sqlite-file-set.ts`), and the next write close finishes the switch.
 * Any other failure does not fail the close either, but is reported.
 */
export function consolidateWal(db: Database): void {
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.exec("PRAGMA journal_mode = DELETE");
  } catch (e) {
    if (isBusyError(e)) return;
    const msg = e instanceof Error ? e.message : String(e);
    // eslint-disable-next-line no-console
    console.error(`search index: WAL consolidation failed on close: ${msg}`);
  }
}
