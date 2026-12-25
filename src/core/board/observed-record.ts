/**
 * The device record of a session's observed work (change board-observed-work,
 * decision 3): `<device state>/board/observed-work/<hash of the session>.json`
 * of the store. It holds identities, times, positions and paths, and no text
 * of a request, a title or a quote. Device-local, never synchronised, 0600 in
 * a folder of 0700 on POSIX, replaced by rename.
 *
 * A record this version cannot read is no record: the session is seen anew at
 * its next event. A write that fails throws, and the caller writes nothing to
 * the board then: the same lines are read again next time.
 */

import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";

import { atomicWriteText } from "../fs-atomic.ts";
import type { TranscriptPlace } from "../paths/index.ts";
import { deviceStateDirFor } from "../store/store-paths.ts";
import type { CommitSpan, RequestPlace, TurnsState } from "./observed-turns.ts";
import { narrowToOwner } from "./scan-ledger.ts";

const RECORD_VERSION = 1;
const RECORD_EXTENSION = ".json";

/** The checkout the work lies in. */
export interface ObservedCheckout {
  /** The real path of its top folder. */
  readonly topLevel: string;
  /** The folder all working trees of its repository share: it is asked when this one is gone. */
  readonly commonDir: string;
  /** Whether git compares names there without case (`core.ignorecase`). */
  readonly ignoreCase: boolean;
}

/** One piece of work: the working turns one card stands for. */
export interface WorkPiece {
  /** The identity of its card: the session and the first working turn. */
  readonly key: string;
  /** The number and the time of the first working turn, and the number of the last one. */
  readonly first: number;
  readonly at: number;
  readonly last: number;
  readonly request: RequestPlace;
  readonly checkout: ObservedCheckout;
  /** The changed files relative to the checkout, in the form of git. */
  readonly paths: ReadonlyArray<string>;
  /** More files were changed than a record names. */
  readonly more: boolean;
  readonly commits: ReadonlyArray<CommitSpan>;
  /** The time of the last work. */
  readonly worked: number;
  /** The time of the last work when the card was taken to To do, 0 for never. */
  readonly parked: number;
  /** Whether the card was seen closed. */
  readonly closed: boolean;
}

export interface WorkRecord {
  readonly version: typeof RECORD_VERSION;
  readonly session: string;
  readonly transcript: string;
  /** The folder the session works in. */
  readonly cwd: string;
  /** Requests typed before this time belong to no observed work. */
  readonly since: number;
  readonly place: TranscriptPlace | null;
  readonly turns: TurnsState;
  /** When the host last reported the end of a turn, and of the session; 0 for never. */
  readonly over: number;
  readonly ended: number;
  readonly piece: WorkPiece | null;
  /** When the last look began. */
  readonly looked: number;
  /** Counts events and looks: a look that finds another number at its end keeps nothing. */
  readonly step: number;
  /** The session had ended when its transcript was last read to the end: only an event of it brings more. */
  readonly idle: boolean;
  readonly changed: number;
}

/** `<device state>/board/observed-work` of the store `storeId`. */
export function workRecordsDir(storeId: string): string {
  return join(deviceStateDirFor(storeId), "board", "observed-work");
}

/** The file of `session`: the name says nothing of it, and holds on every file system. */
export function workRecordPath(storeId: string, session: string): string {
  const name = createHash("sha256").update(session).digest("hex").slice(0, 40);
  return join(workRecordsDir(storeId), `${name}${RECORD_EXTENSION}`);
}

/** A new record of `session`, first seen at `at`. */
export function newWorkRecord(
  session: string,
  transcript: string,
  cwd: string,
  since: number,
  turns: TurnsState,
): WorkRecord {
  return {
    version: RECORD_VERSION,
    session,
    transcript,
    cwd,
    since,
    place: null,
    turns,
    over: 0,
    ended: 0,
    piece: null,
    looked: 0,
    step: 0,
    idle: false,
    changed: since,
  };
}

function parsed(path: string): WorkRecord | null {
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as Partial<WorkRecord> | null;
    return value?.version === RECORD_VERSION && typeof value.session === "string"
      ? (value as WorkRecord)
      : null;
  } catch {
    return null;
  }
}

/** The record of `session`, or `null`. */
export function readWorkRecord(storeId: string, session: string): WorkRecord | null {
  const record = parsed(workRecordPath(storeId, session));
  return record?.session === session ? record : null;
}

/** Every record of this device, in the order of their file names. */
export function readWorkRecords(storeId: string): WorkRecord[] {
  let names: string[];
  try {
    names = readdirSync(workRecordsDir(storeId));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  return names
    .filter((name) => name.endsWith(RECORD_EXTENSION))
    .toSorted()
    .map((name) => parsed(join(workRecordsDir(storeId), name)))
    .filter((record) => record !== null);
}

/** Replace the record of its session. */
export function writeWorkRecord(storeId: string, record: WorkRecord): void {
  const path = workRecordPath(storeId, record.session);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") narrowToOwner(dirname(path));
  atomicWriteText(path, `${JSON.stringify(record)}\n`);
}

/** Begin a look at the record of `session` as it stands; `null` when it has none any more. */
export function beginLook(storeId: string, session: string, now: number): WorkRecord | null {
  const standing = readWorkRecord(storeId, session);
  if (standing === null) return null;
  // Kept before anything is read: a look that fails or is killed goes behind the others.
  const begun = { ...standing, looked: now, step: standing.step + 1 };
  writeWorkRecord(storeId, begun);
  return begun;
}

/**
 * Keep what the look `next` came from read. `false` when the host reported an
 * event of the session or another worker began a look meanwhile, or the record
 * went: the next look reads the same lines.
 */
export function keepLook(storeId: string, next: WorkRecord): boolean {
  if (readWorkRecord(storeId, next.session)?.step !== next.step) return false;
  writeWorkRecord(storeId, next);
  return true;
}

/** Change the piece of work `key` in the record as it stands now: another worker may have read on. */
export function keepPiece(
  storeId: string,
  session: string,
  key: string,
  change: Partial<Pick<WorkPiece, "parked" | "closed">>,
  at?: number,
): void {
  const standing = readWorkRecord(storeId, session);
  if (standing?.piece?.key !== key) return;
  const piece = { ...standing.piece, ...change };
  writeWorkRecord(storeId, { ...standing, piece, ...(at === undefined ? {} : { changed: at }) });
}

/** Remove the record of `session`; one that is not there is removed already. */
export function dropWorkRecord(storeId: string, session: string): void {
  try {
    unlinkSync(workRecordPath(storeId, session));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}
