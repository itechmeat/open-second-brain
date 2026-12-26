/**
 * The device-local ledger of what the dream offered of each session log
 * (change task-board, WP12 12.1; design D8 item 1, D8.1, L1, L7):
 * `<device state>/board/scanned.json`, per log path `completed` (the last
 * turn covered by an applied or rejected offer, `null` before the first),
 * `outstanding` (the one open offer: its item id, its first and last turn
 * and its item's input hash, or `null`) and `unread` (the consecutive
 * passes that could not read the open offer's log, review of WP14,
 * ruling 4); and beside the entries, `offered`: per log path the byte
 * count through which every turn was offered, kept while that offer is
 * open or completed (the enumerator's window, ruling 5).
 *
 * Paths, turn numbers and hashes only, never the text of a session or a
 * card. Device-local, never synced (the per-store device state, never the
 * vault or the store). Written atomically, with mode 0600 in a `board/`
 * folder of mode 0700 on POSIX (review of WP14, ruling 10.1). A file that is present and
 * cannot be read or parsed (told from an absent one by its `stat`, review
 * of WP12, ruling 8) is read as empty with a warning, never fatal, and is
 * not touched until a pass writes: then it is kept beside the new one as
 * `scanned.unreadable.json` (replacing an older kept copy), so a person can
 * look at it and nothing that was in it is destroyed silently. A folder
 * that cannot be made, or a kept copy that cannot be made, skips the write
 * with a warning: it never throws into the pass.
 */

import { chmodSync, copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import type { DreamWorkItem } from "../dream/index.ts";
import { atomicWriteText } from "../fs-atomic.ts";
import { BOARD_OBSERVED_WORK_REL, deviceStateDirFor } from "../store/store-paths.ts";
import type { SourceTurn } from "./provenance.ts";

/** The one open offer of a log (D8.1). */
export interface ScanOutstanding {
  /** The queue item id of the offer. */
  readonly item: string;
  /** Its first and last turn. */
  readonly from: number;
  readonly to: number;
  /**
   * The input hash of the offer's queue item (`dreamWorkInputHash` of its
   * pointer), recorded for a person who reads the ledger; nothing reads it
   * back (review of WP14, ruling 9).
   */
  readonly hash: string;
}

/** What the ledger keeps of one log (D8.1). */
export interface ScanEntry {
  /** The last turn covered by an applied or rejected offer; `null` before the first. */
  readonly completed: number | null;
  readonly outstanding: ScanOutstanding | null;
  /**
   * The consecutive passes that could not read the open offer's log
   * (review of WP14, ruling 4); absent for none. At
   * {@link OFFER_UNREAD_PASSES} the offer is closed as stale.
   */
  readonly unread?: number;
}

/**
 * The consecutive passes that cannot read an open offer's log before the
 * offer is closed as stale (review of WP14, ruling 4).
 */
export const OFFER_UNREAD_PASSES = 3;

/**
 * A place in the order the enumerator judges logs in: modification time,
 * then path; `before` marks the place before the log at `path` instead of
 * after it.
 */
export interface ScanPlace {
  readonly mtimeMs: number;
  readonly path: string;
  readonly before?: true;
}

export interface ScanLedger {
  /** Per log path. */
  readonly entries: Readonly<Record<string, ScanEntry>>;
  /**
   * Per log path, the log's byte count when an offer whose range reached
   * its last turn was made, kept while that offer is open or completed and
   * dropped when it is returned: a log no larger holds no turn after
   * `completed` (the enumerator's window, review of WP14, ruling 5).
   * Absent for none.
   */
  readonly offered?: Readonly<Record<string, number>>;
  /**
   * The last `board-same` pair a bounded pass examined (two card ids), where
   * the next pass goes on (review of WP14, ruling 9); absent while the board
   * holds no more similar pairs than a pass examines.
   */
  readonly sameAfter?: string;
  /**
   * The last log a scan cut by its time judged, where the next pass goes
   * on, or the place behind which the next pass takes a long log that this
   * one reached no new turn of; absent after any other scan.
   */
  readonly scanAfter?: ScanPlace;
  /** Set when the file could not be read or parsed and is read as empty. */
  readonly warning?: string;
}

/** What {@link writeScanLedger} did: written, or skipped with a warning of fixed words. */
export type ScanLedgerWrite =
  | { readonly written: true }
  | { readonly written: false; readonly warning: string };

const LEDGER_SCHEMA = 1;
const UNREADABLE_WARNING = "the board's scan ledger cannot be read; it is treated as empty";
const FOLDER_WARNING = "the board's scan ledger folder could not be made; nothing was written";
const KEEP_WARNING =
  "the board's scan ledger could not be kept beside the new one; nothing was written";

/** Whether nothing is at `path`: only a `stat` that answers "no such file" says so. */
function absent(path: string): boolean {
  try {
    statSync(path);
    return false;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/**
 * Take the group's and others' bits off the mode of `dir`, keeping the
 * owner's as they are (POSIX): a folder made wider by an earlier write
 * becomes 0700, one its owner narrowed stays as it is.
 */
export function narrowToOwner(dir: string): void {
  const mode = statSync(dir).mode & 0o777;
  if ((mode & 0o077) !== 0) chmodSync(dir, mode & 0o700);
}

/** `<device state>/board/scanned.json` of the store `storeId`. */
export function scanLedgerPath(storeId: string): string {
  return join(deviceStateDirFor(storeId), "board", "scanned.json");
}

/**
 * `<device state>/board/observed-work` of the store `storeId`: the records of
 * `observed-record.ts`. It stands here, where the leave of a partition loads
 * the board's device files, so that the leave loads no file more to remove it.
 */
export function workRecordsDir(storeId: string): string {
  return join(deviceStateDirFor(storeId), BOARD_OBSERVED_WORK_REL);
}

const turn = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

/** The optional count `key` of `value`: absent, or a whole number (else `false`). */
function optionalCount(value: Record<string, unknown>, key: string): number | undefined | false {
  const v = value[key];
  if (v === undefined) return undefined;
  return turn(v) ? v : false;
}

function entryOf(value: unknown): ScanEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  const { completed, outstanding } = raw as { completed?: unknown; outstanding?: unknown };
  if (completed !== null && !turn(completed)) return null;
  const unread = optionalCount(raw, "unread");
  if (unread === false) return null;
  const extra = unread !== undefined && unread > 0 ? { unread } : {};
  if (outstanding === null) return { completed, outstanding: null, ...extra };
  if (typeof outstanding !== "object" || outstanding === undefined) return null;
  const o = outstanding as Record<string, unknown>;
  if (typeof o["item"] !== "string" || typeof o["hash"] !== "string") return null;
  if (!turn(o["from"]) || !turn(o["to"])) return null;
  return {
    completed,
    outstanding: { item: o["item"], from: o["from"], to: o["to"], hash: o["hash"] },
    ...extra,
  };
}

/** The scan's place as the file holds it; `undefined` for none or one of another shape. */
function placeOf(value: unknown): ScanPlace | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const {
    mtime_ms: mtimeMs,
    path,
    before,
  } = value as {
    mtime_ms?: unknown;
    path?: unknown;
    before?: unknown;
  };
  if (typeof mtimeMs !== "number" || typeof path !== "string") return undefined;
  if (before !== undefined && before !== true) return undefined;
  return { mtimeMs, path, ...(before === true ? { before } : {}) };
}

/** The parsed ledger file at `path`; `null` when it cannot be read or parsed. */
function parseLedger(path: string): Omit<ScanLedger, "warning"> | null {
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as {
      schema?: unknown;
      entries?: unknown;
      offered?: unknown;
      same_after?: unknown;
      scan_after?: unknown;
    };
    if (value.schema !== LEDGER_SCHEMA || typeof value.entries !== "object") return null;
    if (value.entries === null) return null;
    const out: Record<string, ScanEntry> = {};
    for (const [key, raw] of Object.entries(value.entries)) {
      const entry = entryOf(raw);
      if (entry === null) return null;
      out[key] = entry;
    }
    const sameAfter = value.same_after;
    if (sameAfter !== undefined && typeof sameAfter !== "string") return null;
    const scanAfter = placeOf(value.scan_after);
    const place = {
      ...(sameAfter !== undefined ? { sameAfter } : {}),
      ...(scanAfter !== undefined ? { scanAfter } : {}),
    };
    if (value.offered === undefined) return { entries: out, ...place };
    if (typeof value.offered !== "object" || value.offered === null) return null;
    const offered: Record<string, number> = {};
    for (const [key, size] of Object.entries(value.offered)) {
      if (!turn(size)) return null;
      offered[key] = size;
    }
    return { entries: out, ...(Object.keys(offered).length > 0 ? { offered } : {}), ...place };
  } catch {
    return null;
  }
}

/** The ledger of the store `storeId` (see the module docblock). */
export function readScanLedger(storeId: string): ScanLedger {
  const path = scanLedgerPath(storeId);
  if (absent(path)) return { entries: {} };
  const parsed = parseLedger(path);
  return parsed === null ? { entries: {}, warning: UNREADABLE_WARNING } : parsed;
}

/** Write `ledger` for the store `storeId`, atomically (see the module docblock). */
export function writeScanLedger(storeId: string, ledger: ScanLedger): ScanLedgerWrite {
  const path = scanLedgerPath(storeId);
  const posix = process.platform !== "win32";
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    if (posix) narrowToOwner(dirname(path));
  } catch {
    return { written: false, warning: FOLDER_WARNING };
  }
  if (!absent(path) && parseLedger(path) === null) {
    try {
      const kept = join(dirname(path), "scanned.unreadable.json");
      copyFileSync(path, kept);
      if (posix) chmodSync(kept, 0o600);
    } catch {
      return { written: false, warning: KEEP_WARNING };
    }
  }
  const entries: Record<string, ScanEntry> = {};
  for (const key of Object.keys(ledger.entries).toSorted()) entries[key] = ledger.entries[key]!;
  const offered: Record<string, number> = {};
  for (const key of Object.keys(ledger.offered ?? {}).toSorted())
    offered[key] = ledger.offered![key]!;
  const file = {
    schema: LEDGER_SCHEMA,
    entries,
    ...(Object.keys(offered).length > 0 ? { offered } : {}),
    ...(ledger.sameAfter !== undefined ? { same_after: ledger.sameAfter } : {}),
    ...(ledger.scanAfter !== undefined
      ? {
          scan_after: {
            mtime_ms: ledger.scanAfter.mtimeMs,
            path: ledger.scanAfter.path,
            ...(ledger.scanAfter.before === true ? { before: true } : {}),
          },
        }
      : {}),
  };
  atomicWriteText(path, `${JSON.stringify(file, null, 2)}\n`);
  return { written: true };
}

/**
 * The most characters of user and assistant turns one offer of a log
 * holds (design D8.1 "cut at the payload bound"; tool output is left out
 * of the payload, so it counts for nothing). A longer log is offered in
 * consecutive ranges.
 */
export const OFFER_PAYLOAD_MAX_CHARS = 60_000;

/**
 * The effects that end a `board-candidates` item without its turns
 * counting as scanned (design D8 item 1, L7; lead ruling on the report of
 * WP14's second part, part B): its log was gone or changed at the apply,
 * or the item met another device's pass. The reconciliation treats such
 * an item as a cancelled offer, the producer as a closed one.
 */
export const OFFER_RETURNED_EFFECTS: ReadonlySet<string> = new Set([
  "rejected:log-changed",
  "rejected:other-device",
]);

/** One item of the queue's fold, as the reconciliation and the producer read it. */
export type OfferQueueItem = Pick<DreamWorkItem, "state"> & {
  readonly applied?: DreamWorkItem["applied"];
  /** What the producer reads of an item it looks up by its log (review of WP14, rulings 2 and 3). */
  readonly body?: Pick<DreamWorkItem["body"], "operation" | "subject" | "payload" | "input_hash">;
};

/** The states of an offer no longer open: parked, applied or closed (every other state is open). */
const ENDED_OFFER_STATES: ReadonlySet<string> = new Set(["parked", "finished", "closed"]);

/**
 * Whether `item` is an open offer (review of WP14, rulings 1 and 2): a
 * parked item is not, so its log is offered again, and neither is a
 * finished or closed one.
 */
export function offerOpen(item: OfferQueueItem | undefined): boolean {
  return item !== undefined && !ENDED_OFFER_STATES.has(item.state);
}

/** Whether `item` was applied with one effect that returns its turns ({@link OFFER_RETURNED_EFFECTS}). */
export function offerReturned(item: OfferQueueItem | undefined): boolean {
  const effects = item?.state === "finished" ? (item.applied?.effects ?? []) : [];
  return effects.length === 1 && OFFER_RETURNED_EFFECTS.has(effects[0]!);
}

/** The queue's fold of its items, as `readDreamWork` gives it: what the reconciliation reads. */
export interface OfferQueueFold {
  readonly items: ReadonlyMap<string, OfferQueueItem>;
  /** Shards of the queue that could not be read: the fold is not whole while any is named. */
  readonly unreadable: ReadonlyArray<string>;
}

/**
 * `ledger` with each outstanding offer reconciled with the queue's fold of
 * its item (design D8.1): applied (`finished`, a `rejected:<reason>`
 * effect included) sets `completed` to the offer's last turn and clears
 * it; closed (cancelled or superseded), parked (a returned offer, review
 * of WP14, ruling 1: the parked item stays as it is, for a person to retry
 * or cancel), applied with an effect that returns its turns
 * ({@link offerReturned}) or absent from the fold clears it and leaves
 * `completed`; still open (waiting, leased, accepted, held for review)
 * leaves the entry. A cleared offer drops its `unread` count, and one
 * cleared without completing drops the log's `offered` size, so its turns
 * get a slot again. While the fold is not whole nothing is cleared: an
 * unread shard may hold the open item. The ledger's warning is kept. Pure:
 * it reads and writes nothing.
 */
export function reconcileOffers(ledger: ScanLedger, queueFold: OfferQueueFold): ScanLedger {
  if (queueFold.unreadable.length > 0) return ledger;
  const entries: Record<string, ScanEntry> = {};
  const offered: Record<string, number> = { ...ledger.offered };
  for (const [path, entry] of Object.entries(ledger.entries)) {
    const offer = entry.outstanding;
    if (offer === null) {
      entries[path] = entry;
      continue;
    }
    const item = queueFold.items.get(offer.item);
    const state = offerReturned(item) ? "closed" : item?.state;
    if (state === "finished") {
      entries[path] = { completed: offer.to, outstanding: null };
    } else if (!offerOpen(item)) {
      entries[path] = { completed: entry.completed, outstanding: null };
      delete offered[path];
    } else {
      entries[path] = entry;
    }
  }
  return {
    entries,
    ...(Object.keys(offered).length > 0 ? { offered } : {}),
    ...(ledger.sameAfter !== undefined ? { sameAfter: ledger.sameAfter } : {}),
    ...(ledger.scanAfter !== undefined ? { scanAfter: ledger.scanAfter } : {}),
    ...(ledger.warning !== undefined ? { warning: ledger.warning } : {}),
  };
}

/** The turns of a log, as the session adapters read them (`readSessionTurns`). */
export interface OfferLog {
  readonly turns: ReadonlyArray<Pick<SourceTurn, "index" | "role" | "text">>;
}

/**
 * The range of `log` its next offer covers (design D8.1): from the first
 * turn after `entry.completed` (the log's first turn when it was never
 * offered) to the log's last turn, cut where the user and assistant turns
 * would pass {@link OFFER_PAYLOAD_MAX_CHARS}; the first turn is offered
 * even when it alone passes the bound. `null` when no turn lies after
 * `completed`. An entry's open offer is the producer's to respect: this
 * gives the range only.
 */
export function offerRange(
  log: OfferLog,
  entry: ScanEntry | undefined,
): { readonly from: number; readonly to: number } | null {
  const completed = entry?.completed ?? null;
  const left = log.turns.filter((t) => completed === null || t.index > completed);
  if (left.length === 0) return null;
  let size = 0;
  let to = left[0]!.index;
  for (const [i, t] of left.entries()) {
    const weight = t.role === "user" || t.role === "assistant" ? t.text.length : 0;
    if (i > 0 && size + weight > OFFER_PAYLOAD_MAX_CHARS) break;
    size += weight;
    to = t.index;
  }
  return { from: left[0]!.index, to };
}
