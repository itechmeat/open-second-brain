/**
 * The capture outbox of this device: every event the session capture hook
 * receives, until it is captured.
 *
 * The hook writes one entry (`capture-entry.ts`) and returns; a worker
 * takes the entries oldest first and captures each. The capture itself is
 * a function the worker passes in, so this file knows files, locks and
 * attempts and nothing of what an event becomes.
 *
 *   <outbox>/<time>-<kind>-<session>-<id>.json        waits, no attempt counted
 *   <outbox>/<time>-<kind>-<session>-<id>-a<N>.json   N attempts counted
 *   <outbox>/parked/<key>.json, <key>.note            set aside, and why
 *   <outbox>/locks/                                   the worker's lock, one lock per session
 *
 * `kind` is `end` for a session end and `event` otherwise, `session` a hash
 * of the session's id: what a reader needs is in the listing, so no reader
 * opens an entry. Names hold digits, small letters and `-` only, so a file
 * system that ignores case tells them apart.
 *
 * One entry goes through these steps (`takeEntry`); a crash is possible
 * between any two of them:
 *
 *   lock      take the lock of the entry's session; whoever captures holds it
 *   read      read and close the file; set aside what is no entry
 *   claim     rename it to its next attempt
 *   capture   in this process, or in a child when its settings differ
 *   endParts  of a session end: its two other parts, in the same process
 *   remove    captured: the file goes
 *   takeBack  refused by the store: rename it to the attempt before
 *   park      the third failure, or the third crash: set it aside
 *   afterwards  what no entry waits for, with the session's lock free
 *
 * An attempt counts from the claim, so a worker that dies during a capture
 * has spent one. The count does not say whether an earlier attempt wrote
 * the event's lifecycle line (a refusal behind the line takes its attempt
 * back), so a capture looks for that line every time.
 *
 * The lock is the session's and not the entry's: an end and its second
 * firing captured at the same time would each miss the line of the other.
 *
 * Whoever writes an entry looks at the worker's lock afterwards, and the
 * worker looks at the entries once more after it released the lock. So no
 * entry is left behind by a worker that was about to leave.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, posix, win32 } from "node:path";

import { type PlatformDirsEnv, stateRootDir } from "../paths/index.ts";
import { processAlive, processDirsEnv, processStartIdentity } from "../runtime/index.ts";
import { CAPTURE_OUTBOX_DIR, CAPTURE_PARKED_DIR, STORE_STATE_DIR } from "../store/constants.ts";
import {
  gateHolderLiveness,
  type HolderProbes,
  processLockHolderSeen,
} from "../store/holder-liveness.ts";
import { sessionKey } from "../text/index.ts";
import type {
  CaptureEntry,
  CaptureEntryOptions,
  CaptureSettings,
  ReadCaptureEntry,
  RecordEntryOptions,
} from "./capture-entry.ts";

/** The two looks at a running process the liveness rule of storage judges a holder with. */
const HOLDER_PROBES: HolderProbes = {
  alive: (pid) => processAlive(pid),
  identity: (pid, timeoutMs) => processStartIdentity(pid, timeoutMs),
};

/** Entries that may wait at once. A full outbox makes the hook capture inline. */
export const CAPTURE_OUTBOX_MAX_ENTRIES = 256;

/** The largest entry, in bytes. A larger event is captured inline. */
export const CAPTURE_ENTRY_MAX_BYTES = 1024 * 1024;

/** How long an entry may wait, and how long one that was set aside is kept. */
export const CAPTURE_ENTRY_MAX_AGE_MS = 14 * 24 * 60 * 60_000;

/** Attempts an entry gets before it is set aside. */
export const CAPTURE_MAX_ATTEMPTS = 3;

/** The time one worker has. */
export const CAPTURE_WORKER_CEILING_MS = 10 * 60_000;

/**
 * How far in front of its ceiling a worker stops taking entries: a capture
 * cannot be interrupted everywhere, and the last one must still fit.
 */
const DEADLINE_MARGIN_MS = 10_000;

/**
 * A live worker older than this is not waited for by a hook, which starts
 * one of its own. That one checks the holder exactly and leaves at once
 * when it still runs: starting is no takeover.
 */
const CAPTURE_WORKER_STALE_MS = CAPTURE_WORKER_CEILING_MS + 60_000;

/** How long a worker waits for another one: its entries are the other's to take. */
const WORKER_LOCK_BUDGET_MS = 1_000;

/** How long a worker waits for the lock of a session: its holder captures and will finish. */
const SESSION_LOCK_BUDGET_MS = 250;

/** A temporary file whose writer was killed before the rename is removed after this. */
const TMP_STALE_MS = 10 * 60_000;

const ENTRY_SUFFIX = ".json";
const TMP_SUFFIX = ".tmp";
const LOCKS_DIR = "locks";
const OUTBOX_WORKER_LOCK = "worker";
const NOTE_SUFFIX = ".note";
const NO_SESSION = "none";
const ENTRY_KEY_RE = /^(\d{13})-(end|event)-([0-9a-f]{16}|none)-[0-9a-f]{32}/;
const ENTRY_NAME_RE = new RegExp(`${ENTRY_KEY_RE.source}(?:-a([1-9]))?\\.json$`);

const SESSION_LOCK_RE = /^([0-9a-f]{16}|none)\./;

/**
 * The outbox of this device. One folder for every store and vault: an event
 * is written before anything is opened, and carries the settings that say
 * where it belongs.
 */
export function captureOutboxDir(source: PlatformDirsEnv = processDirsEnv()): string {
  const paths = source.platform === "win32" ? win32 : posix;
  return paths.join(stateRootDir(source), STORE_STATE_DIR, CAPTURE_OUTBOX_DIR);
}

/** Remove a file that may already be gone. */
function removeQuietly(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    // already gone
  }
}

/** Remove `.tmp` files older than {@link TMP_STALE_MS}. Never throws. */
function sweepStaleTmp(dir: string): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.endsWith(TMP_SUFFIX)) continue;
    const path = join(dir, name);
    try {
      if (Date.now() - statSync(path).mtimeMs > TMP_STALE_MS) unlinkSync(path);
    } catch {
      // already gone
    }
  }
}

/** One file of the outbox, as its name describes it. */
interface Slot {
  readonly name: string;
  /** The name without attempt and suffix: the same for the entry's whole life. */
  readonly key: string;
  readonly at: number;
  readonly kind: "end" | "event";
  /** {@link captureSessionKey} of its session, or `null`. */
  readonly session: string | null;
  /** Attempts counted so far. */
  readonly attempts: number;
}

function slotOf(name: string): Slot | null {
  const match = ENTRY_NAME_RE.exec(name);
  if (match === null) return null;
  return {
    name,
    key: ENTRY_KEY_RE.exec(name)![0],
    at: Number(match[1]),
    kind: match[2] as "end" | "event",
    session: match[3] === NO_SESSION ? null : match[3]!,
    attempts: Number(match[4] ?? 0),
  };
}

function nameAt(key: string, attempts: number): string {
  return `${key}${attempts === 0 ? "" : `-a${attempts}`}${ENTRY_SUFFIX}`;
}

/** The names in `dir`; none when it does not exist. Any other failure is the caller's to see. */
function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

/** The entries of `dir`, oldest first; a file with another name is not the outbox's. */
function slotsIn(dir: string): Slot[] {
  return namesIn(dir)
    .map(slotOf)
    .filter((slot): slot is Slot => slot !== null)
    .toSorted((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * The short name of a session in the outbox: the first half of the stamp its
 * records carry, so that a reader of both can join them.
 */
export function captureSessionKey(sessionId: string): string {
  return sessionKey(sessionId.trim()).slice(0, 16);
}

/** An entry that only records a check names no session: it is no sign that one went on. */
function entryKey({ at, id, kind, payload, record }: CaptureEntry): string {
  const session = record === undefined ? payload?.["session_id"] : undefined;
  const time = String(Math.max(0, Date.parse(at))).padStart(13, "0");
  const known = typeof session === "string" && session.trim() !== "";
  return `${time}-${kind}-${known ? captureSessionKey(session) : NO_SESSION}-${id}`;
}

export type CaptureEntryWrite =
  | { readonly written: true; readonly name: string }
  | {
      readonly written: false;
      readonly reason: "full" | "too-large" | "failed";
      readonly error?: unknown;
    };

/**
 * Put `entry` into the outbox `dir`. Nothing is written when it says so:
 * the hook then captures the event itself. Never throws, and removes no
 * waiting entry.
 */
export function writeCaptureEntry(dir: string, entry: CaptureEntry): CaptureEntryWrite {
  const body = JSON.stringify(entry);
  if (Buffer.byteLength(body) > CAPTURE_ENTRY_MAX_BYTES) {
    return { written: false, reason: "too-large" };
  }
  const name = `${entryKey(entry)}${ENTRY_SUFFIX}`;
  const tmp = join(dir, `${name}${TMP_SUFFIX}`);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (slotsIn(dir).length >= CAPTURE_OUTBOX_MAX_ENTRIES)
      return { written: false, reason: "full" };
    writeFileSync(tmp, body, { mode: 0o600, flag: "wx", flush: true });
    renameSync(tmp, join(dir, name));
    return { written: true, name };
  } catch (error) {
    removeQuietly(tmp);
    return { written: false, reason: "failed", error };
  }
}

/**
 * Put an event into the outbox `dir`; `null` for one of a dream session. The
 * entry's form is loaded here: a hook that only counts what waits needs none.
 */
export async function handOverEvent(
  dir: string,
  payload: unknown,
  options: CaptureEntryOptions,
): Promise<CaptureEntryWrite | null> {
  const { placedEntryOf } = await import("./capture-entry.ts");
  const entry = await placedEntryOf(payload, options, processDirsEnv());
  return entry === null ? null : writeCaptureEntry(dir, entry);
}

/** Put a finished record into the outbox `dir`, for the worker to write as it is. */
export async function handOverRecord(
  dir: string,
  turn: RecordEntryOptions,
): Promise<CaptureEntryWrite> {
  const { recordEntryOf } = await import("./capture-entry.ts");
  return writeCaptureEntry(dir, recordEntryOf(turn));
}

/** The place a process in `cwd` with the environment `env` captures: `own` of its drain. */
export async function capturingPlace(
  cwd: string,
  env: CaptureEntryOptions["env"],
): Promise<DrainCaptureOutboxOptions["own"]> {
  const { captureSettingsOf, recordedPlaceOf, sendingOf } = await import("./capture-entry.ts");
  const { vault } = recordedPlaceOf(cwd, { ...processDirsEnv(), env });
  const sending = sendingOf(env);
  return {
    settings: captureSettingsOf(env),
    ...(sending === undefined ? {} : { sending }),
    cwd,
    ...(vault === undefined ? {} : { vault }),
  };
}

/**
 * The environment of a process that captures `entry`, or runs a part of its end,
 * for a worker with `env`. The recorded vault is in it: nothing resolves it again.
 */
export async function environmentOf(
  entry: CapturableEntry,
  env: CaptureEntryOptions["env"],
): Promise<Record<string, string>> {
  const { captureEnvironment } = await import("./capture-entry.ts");
  const { settings, vault } = entry;
  const placed = vault === undefined ? settings : { ...settings, VAULT_DIR: vault };
  return captureEnvironment(placed, env, process.platform, entry.sending);
}

/**
 * Whether a hook should start a worker for the outbox `dir`: true when no worker
 * holds the lock, when its record cannot be read, when the holder is gone or its
 * pid names another process by now, and when it is older than
 * {@link CAPTURE_WORKER_STALE_MS}. True on any error: a worker too many leaves
 * at once, and an event must not wait on a lock nobody can read. On Windows the
 * pid alone decides: the start identity costs the hook the system library, or a
 * PowerShell where that cannot be loaded.
 */
export function captureWorkerWanted(dir: string): boolean {
  try {
    const lock = join(dir, LOCKS_DIR, OUTBOX_WORKER_LOCK);
    const seen = processLockHolderSeen(lock, (path) => readFileSync(path, "utf8"));
    if (seen.kind !== "record") return true;
    const judge = process.platform === "win32" ? "cheap" : "exact";
    if (gateHolderLiveness(seen.holder, judge, HOLDER_PROBES) === "dead") return true;
    return Date.now() - seen.holder.at > CAPTURE_WORKER_STALE_MS;
  } catch {
    return true;
  }
}

/** What the outbox holds, read from its listings alone. */
export interface CaptureOutboxState {
  readonly waiting: number;
  readonly parked: number;
  /** Epoch milliseconds of the oldest waiting event, or `null`. */
  readonly oldestWaitingAt: number | null;
  readonly oldestParkedAt: number | null;
  /**
   * The session ends that wait or are being captured, oldest first. An end
   * with a later event of its session behind it is none: it was resumed.
   */
  readonly ends: ReadonlyArray<{ readonly session: string | null; readonly at: number }>;
}

function resumedAfter(end: Slot, slots: ReadonlyArray<Slot>): boolean {
  return (
    end.session !== null &&
    slots.some(
      ({ kind, session, at }) => kind === "event" && session === end.session && at > end.at,
    )
  );
}

/** Look at the outbox `dir`. Throws when a folder is there and cannot be listed. */
export function inspectCaptureOutbox(dir: string): CaptureOutboxState {
  const waiting = slotsIn(dir);
  const parked = slotsIn(join(dir, CAPTURE_PARKED_DIR));
  return {
    waiting: waiting.length,
    parked: parked.length,
    oldestWaitingAt: waiting[0]?.at ?? null,
    oldestParkedAt: parked[0]?.at ?? null,
    ends: waiting
      .filter((slot) => slot.kind === "end" && !resumedAfter(slot, [...waiting, ...parked]))
      .map(({ session, at }) => ({ session, at })),
  };
}

/**
 * How a capture ended, when it did not throw. `refused`: the store refused
 * a write for a cause that passes, so the entry waits and no attempt is
 * spent; an error of such a cause that a step throws means the same.
 * `unfinished`: the event is stored and only a part of its end was refused,
 * so it waits too, but its place takes events. Everything else that keeps
 * an event from being captured is thrown.
 */
export type CaptureOutcome = "done" | "refused" | "unfinished";

/** An entry a capture receives: its payload is an object. */
export type CapturableEntry = Extract<ReadCaptureEntry, { readonly kind: "entry" }>["entry"];

export interface CaptureContext {
  /** The file as it is named during this attempt. */
  readonly name: string;
  /**
   * The times (epoch milliseconds) of the session's other entries that are
   * no end, waiting or set aside, oldest first; read anew at each call. An
   * end with one of them between it and the nearest other end is no second
   * firing of it.
   */
  readonly othersAt: () => ReadonlyArray<number>;
  /**
   * Whether one of {@link othersAt} is later than this entry: the session
   * was resumed. A later end proves nothing, it may be a second firing.
   * The entries that already left the outbox are the log's to know.
   */
  readonly resumed: () => boolean;
  /**
   * Whether a later entry that is no end was recorded under the launcher's
   * name of this one: the lines on the pulse board are that session's now.
   */
  readonly relaunched: () => boolean;
  /**
   * Whether half of the outbox or more is taken. An event of a vault that is
   * not the bound one then waits no longer: its capture fails, so that three
   * attempts set it aside. The outbox is one for every vault of this device,
   * and the other half stays free for events that only a busy store holds up.
   */
  readonly crowded: () => boolean;
}

/** What the outbox reads of the result of a capture (`captureSessionLifecycleEvent`). */
export interface CaptureResult {
  /** The store refused a part of the event for a cause that passes. */
  readonly refused: boolean;
  /** The session runs again, by the outbox or by the log. */
  readonly resumed: boolean;
}

/** The two steps of one attempt, in the process that holds the session's lock. */
export interface CaptureSteps {
  /** Looks for the event's line first: an earlier attempt may have written it. */
  readonly capture: (entry: CapturableEntry, context: CaptureContext) => Promise<CaptureResult>;
  /**
   * The two other parts of a session end, also of a second firing and of
   * one whose line stands. `resumed` is asked again right before them.
   */
  readonly endParts: (
    entry: CapturableEntry,
    result: CaptureResult,
    context: CaptureContext,
  ) => Promise<"done" | "refused">;
  /**
   * What an attempt left to do that no entry waits for: called once the
   * attempt is settled and the lock of its session free, whatever came of it.
   */
  readonly afterwards?: () => Promise<void>;
}

/** The steps an entry recorded under this process's own settings and folder goes through, and the rest. */
export interface DrainCaptureOutboxOptions extends CaptureSteps {
  /**
   * Captures an entry of other settings or another folder, in a child
   * process started with them. The child calls {@link captureClaimedEntry}
   * with the `name` of the context, and this returns its answer: `gone`
   * when the entry was not there for it.
   */
  readonly captureApart: (
    entry: CapturableEntry,
    context: CaptureContext,
  ) => Promise<CaptureOutcome | "gone">;
  /** This process's settings and folder, the vault that folder is linked to, and the brain a record of it names. */
  readonly own: {
    readonly settings: CaptureSettings;
    readonly sending?: string;
    readonly cwd: string;
    readonly vault?: string;
    readonly serves?: Pick<CaptureEntry, "vault" | "store">;
  };
  /**
   * Epoch milliseconds after which no further entry is taken (default: now
   * plus {@link CAPTURE_WORKER_CEILING_MS}, less a margin for the last one).
   */
  readonly deadline?: number;
  readonly now?: () => number;
}

/** What one run of the worker came to, in entries. */
export interface CaptureDrainResult {
  readonly captured: number;
  readonly refused: number;
  /** Failed and still waiting for a further attempt. */
  readonly failed: number;
  readonly parked: number;
  readonly expired: number;
  /** Failures of the outbox itself: a file that could not be read, renamed or removed. */
  readonly faults: ReadonlyArray<unknown>;
}

/**
 * What taking an entry needs and writing or counting one does not: how an
 * entry is read and compared, and the lock. Loaded by whoever takes entries.
 */
interface Tools {
  readonly form: typeof import("./capture-entry.ts");
  readonly acquire: typeof import("../store/process-lock.ts").acquireProcessLock;
}

async function loadTools(): Promise<Tools> {
  const form = await import("./capture-entry.ts");
  const { acquireProcessLock } = await import("../store/process-lock.ts");
  return { form, acquire: acquireProcessLock };
}

/**
 * Take the lock `name` of the outbox `dir`; its release, or `null` when another
 * process keeps it. Any other failure is thrown. A holder is judged by its
 * process: one that is gone, or whose pid was reused, is taken over, and one
 * that runs keeps the lock however old. Only a record that cannot be read goes
 * by age, because its writer died while writing it.
 */
function takeLock(
  { acquire }: Tools,
  dir: string,
  name: string,
  label: string,
  budgetMs: number,
): (() => void) | null {
  try {
    const release = acquire(join(dir, LOCKS_DIR, name), {
      label,
      remedy: "leave the outbox as it is; the next session capture hook starts a worker",
      budgetMs,
      unknownHolderIsLive: true,
    });
    return () => {
      try {
        release();
      } catch {
        // The mutex stayed busy. The record names this process, which is
        // on its way out; the next worker takes the lock over once it is gone.
      }
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ELOCKED") return null;
    throw error;
  }
}

interface Run {
  readonly dir: string;
  readonly tools: Tools;
  readonly steps: CaptureSteps;
  /** The places this process captures itself, and how the others are captured; `null`: all here. */
  readonly elsewhere: {
    readonly ownPlaces: ReadonlySet<string>;
    readonly captureApart: DrainCaptureOutboxOptions["captureApart"];
  } | null;
  readonly now: () => number;
  /** Keys this run is through with. */
  readonly met: Set<string>;
  /** Keys left for the next pass: refused, behind a refusal, or of a session captured elsewhere. */
  readonly held: Set<string>;
  /** The settings and folders whose store refused a write in this pass. */
  readonly closedPlaces: Set<string>;
  /** Sessions another process captured an entry of in this pass. */
  readonly busySessions: Set<string | null>;
  readonly count: { captured: number; refused: number; failed: number; parked: number };
  readonly faults: unknown[];
}

/** Why an entry was set aside when no error says it. */
const PARKED_MALFORMED = "MalformedEntry";
const PARKED_CRASHED = "CaptureCrashed";

/** What an entry that waited past {@link CAPTURE_ENTRY_MAX_AGE_MS} is counted as. */
class CaptureEntryExpired extends Error {
  override readonly name = "CaptureEntryExpired";
}

/** The lock of a session's entries; those without a session share one. */
function lockSession(tools: Tools, dir: string, session: string | null): (() => void) | null {
  return takeLock(
    tools,
    dir,
    session ?? NO_SESSION,
    "session capture lock",
    SESSION_LOCK_BUDGET_MS,
  );
}

const ERROR_CODE_RE = /^[A-Z][A-Z0-9_]{1,63}$/;
const ERROR_NAME_RE = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

/** The class of an error: its system code, else its name; never a part of its message. */
function errorClass(error: unknown): string {
  if (!(error instanceof Error)) return "Error";
  const { code } = error as { readonly code?: unknown };
  if (typeof code === "string" && ERROR_CODE_RE.test(code)) return code;
  return ERROR_NAME_RE.test(error.name) ? error.name : "Error";
}

/** Set an entry aside. The note is written first: an entry is never parked without its reason. */
function parkEntry(run: Run, slot: Slot, reason: string): void {
  const parked = join(run.dir, CAPTURE_PARKED_DIR);
  mkdirSync(parked, { recursive: true, mode: 0o700 });
  const note = JSON.stringify({ error: reason, at: new Date(run.now()).toISOString() });
  writeFileSync(join(parked, `${slot.key}${NOTE_SUFFIX}`), note, { mode: 0o600 });
  renameSync(join(run.dir, slot.name), join(parked, `${slot.key}${ENTRY_SUFFIX}`));
  run.count.parked += 1;
}

/** The entry of the file `path`; `null` when the file is gone. The file is closed on return. */
function readSlot({ form }: Tools, path: string): ReadCaptureEntry | null {
  try {
    if (statSync(path).size > CAPTURE_ENTRY_MAX_BYTES) return { kind: "malformed" };
    return form.readCaptureEntry(readFileSync(path, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** The launcher's name of the main session `entry` was recorded in; a record of a check has none. */
function launcherOf(entry: ReadCaptureEntry | null): string | undefined {
  if (entry?.kind !== "entry" || entry.entry.record !== undefined) return undefined;
  const { settings } = entry.entry;
  if (settings["OPEN_SECOND_BRAIN_SESSION_ROLE"] === "child") return undefined;
  return settings["OPEN_SECOND_BRAIN_SESSION_ID"] ?? undefined;
}

/** Whether half of the outbox `dir` or more is taken ({@link CaptureContext.crowded}). */
function slotsCrowd(dir: string): boolean {
  return slotsIn(dir).length >= CAPTURE_OUTBOX_MAX_ENTRIES / 2;
}

function contextOf(tools: Tools, dir: string, slot: Slot, entry: CapturableEntry): CaptureContext {
  const othersAt = (): number[] => {
    if (slot.session === null) return [];
    return [...slotsIn(dir), ...slotsIn(join(dir, CAPTURE_PARKED_DIR))]
      .filter((other) => other.session === slot.session && other.kind === "event")
      .filter((other) => other.key !== slot.key)
      .map((other) => other.at)
      .toSorted((a, b) => a - b);
  };
  const relaunched = (): boolean => {
    const launcher = launcherOf({ kind: "entry", entry });
    if (launcher === undefined) return false;
    return [dir, join(dir, CAPTURE_PARKED_DIR)].some((folder) =>
      slotsIn(folder).some(
        ({ kind, at, name }) =>
          kind === "event" &&
          at > slot.at &&
          launcherOf(readSlot(tools, join(folder, name))) === launcher,
      ),
    );
  };
  return {
    name: slot.name,
    othersAt,
    resumed: () => othersAt().some((at) => at > slot.at),
    relaunched,
    crowded: () => slotsCrowd(dir),
  };
}

/** An entry claimed for one attempt; `release` gives up its lock. */
interface Claim {
  readonly entry: CapturableEntry;
  readonly place: string;
  /** The file under its attempt name. */
  readonly slot: Slot;
  /** Attempts counted before this one. */
  readonly before: number;
  readonly release: () => void;
}

/**
 * The steps lock, read and claim. `null` when there is nothing to capture
 * now: another process captures an entry of its session, a later version
 * wrote it, its store refused a write in this pass, or it was set aside
 * here.
 */
function claimEntry(run: Run, listed: Slot): Claim | null {
  const release = run.busySessions.has(listed.session)
    ? null
    : lockSession(run.tools, run.dir, listed.session);
  if (release === null) {
    // The later entries of the session wait too, so its order holds.
    run.busySessions.add(listed.session);
    run.held.add(listed.key);
    return null;
  }
  let claim: Claim | null = null;
  try {
    const path = join(run.dir, listed.name);
    const read = readSlot(run.tools, path);
    if (read === null || read.kind === "newer") return null;
    const before = listed.attempts;
    if (read.kind === "malformed" || before >= CAPTURE_MAX_ATTEMPTS) {
      parkEntry(run, listed, read.kind === "malformed" ? PARKED_MALFORMED : PARKED_CRASHED);
      return null;
    }
    const place = run.tools.form.capturePlaceOf(read.entry);
    if (run.closedPlaces.has(place)) {
      run.held.add(listed.key);
      return null;
    }
    const name = nameAt(listed.key, before + 1);
    renameSync(path, join(run.dir, name));
    claim = {
      entry: read.entry,
      place,
      slot: { ...listed, name, attempts: before + 1 },
      before,
      release,
    };
    return claim;
  } finally {
    if (claim === null) release();
  }
}

/**
 * The steps remove, takeBack and park, of a worker that captures here or
 * whose child has answered. `gone`: the child found another process at the
 * session, or no entry, or could not be started for now; its capture did not
 * begin and spends no attempt.
 */
function settleEntry(
  run: Run,
  claim: Claim,
  outcome: CaptureOutcome | "gone" | { readonly failure: unknown },
): void {
  const { slot, place, before } = claim;
  const path = join(run.dir, slot.name);
  if (outcome === "done") {
    run.count.captured += 1;
    removeEntry(path);
  } else if (outcome === "gone") {
    run.busySessions.add(slot.session);
    run.held.add(slot.key);
    if (existsSync(path)) renameSync(path, join(run.dir, nameAt(slot.key, before)));
  } else if (outcome === "refused" || outcome === "unfinished") {
    if (outcome === "refused") run.closedPlaces.add(place);
    run.held.add(slot.key);
    run.count.refused += 1;
    renameSync(path, join(run.dir, nameAt(slot.key, before)));
  } else if (before + 1 >= CAPTURE_MAX_ATTEMPTS) {
    parkEntry(run, slot, errorClass(outcome.failure));
  } else {
    run.count.failed += 1;
  }
}

/** The step capture, and for a session end the step endParts. The session's lock is held. */
async function captureEntry(
  steps: CaptureSteps,
  entry: CapturableEntry,
  slot: Slot,
  context: CaptureContext,
): Promise<CaptureOutcome> {
  let refusal: CaptureOutcome = "refused";
  try {
    const result = await steps.capture(entry, context);
    if (result.refused) return "refused";
    if (slot.kind !== "end") return "done";
    refusal = "unfinished";
    // Asked again: the session may have been resumed since the capture looked.
    const resumed = result.resumed || context.resumed();
    const parts = { ...result, resumed: resumed || context.relaunched() };
    return (await steps.endParts(entry, parts, context)) === "done" ? "done" : refusal;
  } catch (error) {
    if (await waitsForItsPlace(error, context.crowded)) return refusal;
    throw error;
  }
}

/**
 * Whether `error` says that the place of an event refuses it for a cause
 * that passes: the event waits then, and no attempt is spent. Asked for
 * what a step throws, such as settings that cannot be read, and by the
 * parts of a session end that run as processes of their own. `crowded` is
 * that of {@link CaptureContext}, which such a part is told by its worker.
 */
export async function waitsForItsPlace(error: unknown, crowded: () => boolean): Promise<boolean> {
  const { isTemporaryRefusal, isUnboundVaultRefusal } = await import("../store/write-refusal.ts");
  return isTemporaryRefusal(error) && !(isUnboundVaultRefusal(error) && crowded());
}

/**
 * Take one entry through its steps (see the head of this part). A failure
 * of the outbox itself leaves the entry where it is and is thrown.
 */
async function takeEntry(run: Run, listed: Slot): Promise<void> {
  const claim = claimEntry(run, listed);
  if (claim === null) return;
  const { entry, slot } = claim;
  const apart =
    run.elsewhere === null || run.elsewhere.ownPlaces.has(claim.place)
      ? null
      : run.elsewhere.captureApart;
  // A child holds the lock itself while it captures, so an entry whose
  // child outlives this worker is left alone by the next one.
  if (apart !== null) claim.release();
  let release: (() => void) | null = apart === null ? claim.release : null;
  try {
    const context = contextOf(run.tools, run.dir, slot, entry);
    let outcome: CaptureOutcome | "gone" | { readonly failure: unknown };
    let passing = false;
    try {
      outcome =
        apart === null
          ? await captureEntry(run.steps, entry, slot, context)
          : await apart(entry, context);
    } catch (failure) {
      outcome = { failure };
      // No child could be started for now, such as without a free file handle.
      passing = await waitsForItsPlace(failure, () => slotsCrowd(run.dir));
      if (passing) run.faults.push(failure);
    }
    if (apart !== null) {
      try {
        release = lockSession(run.tools, run.dir, slot.session);
      } catch (fault) {
        // The answer of the child counts all the same.
        run.faults.push(fault);
      }
    }
    if (release === null) run.busySessions.add(slot.session);
    // A child that did not answer and still holds the lock still captures.
    // One that answered is through with the entry, whoever has the lock now,
    // and one that could not be started has never had it.
    if (release === null && typeof outcome === "object" && !passing) return;
    settleEntry(run, claim, passing ? "gone" : outcome);
  } finally {
    release?.();
    await run.steps.afterwards?.();
  }
}

/** Remove the file `path`; whether it was there. */
function removeEntry(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}

/** {@link takeEntry}, its failure kept: one entry never ends a run. */
async function takeEntrySafely(run: Run, slot: Slot): Promise<void> {
  run.met.add(slot.key);
  try {
    await takeEntry(run, slot);
  } catch (fault) {
    run.faults.push(fault);
  }
}

function newRun(
  dir: string,
  tools: Tools,
  steps: CaptureSteps,
  elsewhere: Run["elsewhere"],
  now: () => number,
): Run {
  return {
    dir,
    tools,
    steps,
    elsewhere,
    now,
    met: new Set(),
    held: new Set(),
    closedPlaces: new Set(),
    busySessions: new Set(),
    count: { captured: 0, refused: 0, failed: 0, parked: 0 },
    faults: [],
  };
}

/**
 * The worker's loop over the outbox `dir`: take the worker's lock (return at
 * once when another worker holds it), take every entry oldest first, each once,
 * release the lock and look again. An entry that arrived meanwhile starts a
 * further pass, as the hook that wrote it saw a worker and started none. To the
 * entries that wait for a store that pass is the next hook run: they are asked
 * again. One that failed keeps its remaining attempts for the next worker.
 */
export async function drainCaptureOutbox(
  dir: string,
  options: DrainCaptureOutboxOptions,
): Promise<CaptureDrainResult> {
  const tools = await loadTools();
  const places = [options.own, { ...options.own, ...options.own.serves }];
  const ownPlaces = new Set(places.map(tools.form.capturePlaceOf));
  const run = newRun(
    dir,
    tools,
    options,
    { ownPlaces, captureApart: options.captureApart },
    options.now ?? Date.now,
  );
  const deadline = options.deadline ?? run.now() + CAPTURE_WORKER_CEILING_MS - DEADLINE_MARGIN_MS;
  const result = (expired: number): CaptureDrainResult => ({
    ...run.count,
    expired,
    faults: run.faults,
  });
  const pending = (): Slot[] => slotsIn(dir).filter((slot) => !run.met.has(slot.key));
  if (namesIn(dir).length === 0) return result(0);
  for (;;) {
    let release: (() => void) | null;
    try {
      const label = "capture outbox worker lock";
      release = takeLock(tools, dir, OUTBOX_WORKER_LOCK, label, WORKER_LOCK_BUDGET_MS);
    } catch (fault) {
      run.faults.push(fault);
      return result(0);
    }
    if (release === null) return result(0);
    try {
      for (const slot of pending()) {
        if (run.now() >= deadline) break;
        // oxlint-disable-next-line no-await-in-loop -- one entry at a time, oldest first
        await takeEntrySafely(run, slot);
      }
    } finally {
      // Released BEFORE the last look, so a hook that writes after the
      // release sees no lock and starts a worker of its own.
      release();
    }
    if (run.now() >= deadline || pending().length === 0) break;
    for (const key of run.held) run.met.delete(key);
    run.held.clear();
    run.closedPlaces.clear();
    run.busySessions.clear();
  }
  return result(await keepHouse(run));
}

/**
 * Capture the one entry `name` in this process, without the worker's lock:
 * for the hook that wrote it, whose worker could not be started.
 */
export async function captureWaitingEntry(
  dir: string,
  name: string,
  steps: CaptureSteps,
): Promise<CaptureDrainResult> {
  const slot = slotOf(name);
  if (slot === null) throw new Error("not the name of a captured event");
  const run = newRun(dir, await loadTools(), steps, null, Date.now);
  await takeEntrySafely(run, slot);
  return { ...run.count, expired: 0, faults: run.faults };
}

/**
 * The child's side of `captureApart`: capture the entry a worker claimed,
 * holding its lock. The worker counts, removes or sets aside. `gone` when
 * the entry is no longer there under that name, another process captures
 * it, or the outbox cannot be read or locked for a cause that passes.
 */
export async function captureClaimedEntry(
  dir: string,
  name: string,
  steps: CaptureSteps,
): Promise<CaptureOutcome | "gone"> {
  const slot = slotOf(name);
  if (slot === null || slot.attempts === 0) {
    throw new Error("not the name of a claimed event");
  }
  const tools = await loadTools();
  let release: (() => void) | null = null;
  try {
    release = lockSession(tools, dir, slot.session);
    if (release === null) return "gone";
    const read = readSlot(tools, join(dir, slot.name));
    if (read === null) return "gone";
    if (read.kind !== "entry") throw new Error("a claimed event is no longer readable");
    return await captureEntry(steps, read.entry, slot, contextOf(tools, dir, slot, read.entry));
  } catch (error) {
    // The capture answers for its own refusals: this one is the outbox's.
    if (await waitsForItsPlace(error, () => slotsCrowd(dir))) return "gone";
    throw error;
  } finally {
    release?.();
  }
}

/**
 * Remove what nobody will take: entries past their age that this run came to
 * (one the deadline kept it from is the next worker's), the oldest parked ones
 * past the limit, files and locks a killed process left. What expires is
 * counted where every skipped write is. Returns the expired entries.
 */
async function keepHouse(run: Run): Promise<number> {
  const { dir, tools } = run;
  const parkedDir = join(dir, CAPTURE_PARKED_DIR);
  // An event from the future (the clock was moved back) has not expired.
  const over = (slot: Slot): boolean => run.now() - slot.at > CAPTURE_ENTRY_MAX_AGE_MS;
  let expired = 0;
  try {
    for (const slot of slotsIn(dir)) {
      if (!over(slot) || !run.met.has(slot.key)) continue;
      const release = lockSession(tools, dir, slot.session);
      if (release === null) continue;
      try {
        if (removeEntry(join(dir, slot.name))) expired += 1;
      } finally {
        release();
      }
    }
    const parked = slotsIn(parkedDir);
    const kept = parked.filter((slot) => !over(slot)).slice(-CAPTURE_OUTBOX_MAX_ENTRIES);
    for (const slot of parked) {
      if (kept.includes(slot)) continue;
      if (removeEntry(join(parkedDir, slot.name))) expired += 1;
    }
    // The outbox first: an entry another worker parks meanwhile is in one of the two.
    const noted = new Set([...slotsIn(dir), ...slotsIn(parkedDir)].map((slot) => slot.key));
    for (const name of namesIn(parkedDir)) {
      if (name.endsWith(NOTE_SUFFIX) && !noted.has(name.slice(0, -NOTE_SUFFIX.length))) {
        removeEntry(join(parkedDir, name));
      }
    }
    // What a process left that died holding a lock no entry asks for any
    // more: taking the lock takes it over.
    const waiting = new Set(slotsIn(dir).map((slot) => slot.session));
    const locked = namesIn(join(dir, LOCKS_DIR)).flatMap((name) => {
      const session = SESSION_LOCK_RE.exec(name)?.[1];
      return session === undefined ? [] : [session === NO_SESSION ? null : session];
    });
    for (const session of new Set(locked)) {
      if (!waiting.has(session)) lockSession(tools, dir, session)?.();
    }
    sweepStaleTmp(dir);
  } catch (fault) {
    run.faults.push(fault);
  }
  if (expired > 0) {
    // Loaded here: the hook that only writes an entry never needs it.
    const { recordSkippedWrite } = await import("../store/store-write.ts");
    for (let i = 0; i < expired; i++) {
      recordSkippedWrite(new CaptureEntryExpired("a captured event waited too long and expired"));
    }
  }
  return expired;
}
