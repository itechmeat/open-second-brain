/**
 * What a start of a session reads of the automatic removal of the legacy
 * tree (`auto-removal.ts`): the record of the last attempt, the check that
 * starts the detached worker, and the line a person is shown. It is a file
 * of its own so that a start, a status and a doctor load none of the run:
 * nothing here opens the store or asks the removal anything.
 *
 * The state is device-local, beside the automatic migration's
 * (`auto-state.ts`), never in the vault or the store. Every function here
 * fails open: a session start never fails because of it.
 */

import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { atomicWriteFileSync } from "../fs-atomic.ts";
import { MissingOperationError, requireMembers } from "../paths/index.ts";
import { STORE_VAULT_DIR } from "../fs/index.ts";
import { legacyRootPresent } from "./auto-probe.ts";
import { autoMigrationStateDir, printable, reportableText } from "./auto-state.ts";
import { requireDetachedLauncher, type DetachedCommandLauncher } from "./detached-launcher.ts";
import type { ProcessFacts, StatePlace } from "./place.ts";

/** The worker's entry flag on `o2b brain migrate-store`. Not an operator flag. */
export const AUTO_LEGACY_REMOVAL_FLAG = "--auto-remove-legacy";

/** The command a person runs to remove the tree by hand. */
export const REMOVE_LEGACY_COMMAND = "o2b brain migrate-store --remove-legacy";

const STATE_FILE = "legacy-removal.json";
const LOCK_FILE = "legacy-removal.lock";
const LOG_FILE = "legacy-removal.log";
/** Whether this device's own migration cut was published, beside the removal state. */
const CUT_FILE = "own-switch-cut.json";

const HOUR_MS = 60 * 60 * 1000;

/** How long a start waits after an attempt before it asks again (the cohort may move any time). */
export const AUTO_REMOVAL_RETRY_MS = HOUR_MS;

/** How long a start waits after a refusal, which a person has to act on. */
export const AUTO_REMOVAL_REFUSED_RETRY_MS = 24 * HOUR_MS;

/** A worker lock older than this is taken over even when its pid runs (a reused pid). */
const LOCK_STALE_MS = 24 * HOUR_MS;

/** How the last automatic removal attempt ended. */
export type AutoRemovalOutcome =
  /** An attempt started and has not recorded its end (running, or killed). */
  | "attempt"
  /** The tree left the vault. */
  | "removed"
  /** Nothing of the legacy tree was left in the vault. */
  | "nothing"
  /** A cohort device is still on the legacy layout. */
  | "pending"
  /** The removal refused or failed; `reason` says why. */
  | "refused";

/** A cohort device the removal waits for, with its last evidence of life. */
export interface AutoRemovalPendingDevice {
  readonly device: string;
  readonly last_evidence: string | null;
}

/** The device-local record of the last automatic removal attempt of a vault. */
export interface AutoRemovalState {
  /** ISO instant the attempt started. */
  readonly at: string;
  readonly outcome: AutoRemovalOutcome;
  readonly pending?: ReadonlyArray<AutoRemovalPendingDevice>;
  /**
   * The wait is for records still on their way, not for a device on the
   * legacy layout (`cohort-in-flight.ts`): `pending` names the devices
   * whose records have not arrived, `reason` says why when none is named.
   */
  readonly in_flight?: boolean;
  readonly reason?: string;
  readonly archive?: string;
  /**
   * How many files and folders that can be built again a finished removal
   * deleted instead of archiving them, and their size as a person reads
   * it ("12.5 MB"), written by the worker so that a start loads nothing
   * to say it. A record 2.7.0 or earlier wrote has neither.
   */
  readonly deleted?: number;
  readonly deleted_size?: string;
  /** Where a removal keeps the versions of files its move replaced; carried until the tree left. */
  readonly replaced?: string;
  /** Local day (YYYY-MM-DD) the waiting line was last shown at a session start. */
  readonly shown_day?: string;
  /** The line about a finished removal was shown. */
  readonly shown_removed?: boolean;
}

/** This machine, and the look at the process a removal lock names. */
export type RemovalNoticePlace = StatePlace & Pick<ProcessFacts, "processAlive">;

const CONSUMER = "the automatic removal of the legacy tree";

/** Refuse by name a caller that left out its folders or its look at a process, before a catch can hide it. */
function requirePlace(at: RemovalNoticePlace): void {
  requireMembers(at, ["dirs", "processAlive"], CONSUMER);
}

function statePath(vault: string, at: StatePlace): string {
  return join(autoMigrationStateDir(vault, at), STATE_FILE);
}

export function lockPath(vault: string, at: StatePlace): string {
  return join(autoMigrationStateDir(vault, at), LOCK_FILE);
}

/** The worker's error output, beside its state. */
export function autoLegacyRemovalLogPath(vault: string, at: StatePlace): string {
  return join(autoMigrationStateDir(vault, at), LOG_FILE);
}

function cutPath(vault: string, at: StatePlace): string {
  return join(autoMigrationStateDir(vault, at), CUT_FILE);
}

/** The last check of this device's own migration cut: when, and whether it ended. */
interface OwnCutCheck {
  readonly at: string;
  readonly done: boolean;
}

function readOwnCutCheck(vault: string, at: StatePlace): OwnCutCheck | null {
  try {
    const parsed = JSON.parse(readFileSync(cutPath(vault, at), "utf8")) as Partial<OwnCutCheck>;
    if (typeof parsed.at !== "string" || typeof parsed.done !== "boolean") return null;
    return { at: parsed.at, done: parsed.done };
  } catch {
    return null;
  }
}

export function writeOwnCutCheck(vault: string, at: StatePlace, check: OwnCutCheck): void {
  requireMembers(at, ["dirs"], CONSUMER);
  try {
    mkdirSync(autoMigrationStateDir(vault, at), { recursive: true });
    atomicWriteFileSync(cutPath(vault, at), `${JSON.stringify(check)}\n`);
  } catch {
    // asked again at a later start
  }
}

/**
 * Whether a start owes this device's own migration cut a worker though
 * the removal itself is off: the cut is what the other devices' removals
 * wait for (`recordOwnSwitchCut`), so turning the removal off here must
 * not hold theirs. Asked until one check ended, at most once an hour.
 */
function ownCutCheckOwed(vault: string, at: StatePlace, nowMs: number): boolean {
  const last = readOwnCutCheck(vault, at);
  if (last === null) return true;
  if (last.done) return false;
  const age = nowMs - Date.parse(last.at);
  return !(Number.isFinite(age) && age >= 0 && age < AUTO_REMOVAL_RETRY_MS);
}

/** The last attempt's record, or null when there is none or it cannot be read. */
export function readAutoRemovalState(vault: string, at: StatePlace): AutoRemovalState | null {
  requireMembers(at, ["dirs"], CONSUMER);
  try {
    const parsed = JSON.parse(
      readFileSync(statePath(vault, at), "utf8"),
    ) as Partial<AutoRemovalState>;
    if (typeof parsed.at !== "string" || typeof parsed.outcome !== "string") return null;
    return parsed as AutoRemovalState;
  } catch {
    return null;
  }
}

export function writeState(vault: string, at: StatePlace, state: AutoRemovalState): void {
  mkdirSync(autoMigrationStateDir(vault, at), { recursive: true });
  atomicWriteFileSync(statePath(vault, at), `${JSON.stringify(state)}\n`);
}

interface LockBody {
  readonly pid: number;
  readonly at: number;
}

export function readLock(vault: string, at: StatePlace): LockBody | null {
  requireMembers(at, ["dirs"], CONSUMER);
  try {
    const parsed = JSON.parse(readFileSync(lockPath(vault, at), "utf8")) as Partial<LockBody>;
    if (typeof parsed.pid === "number" && typeof parsed.at === "number") {
      return { pid: parsed.pid, at: parsed.at };
    }
  } catch {
    // none, or not a whole claim (never one being written: `takeLock`)
  }
  return null;
}

/** Whether a live worker holds the removal lock of `vault` (judged by pid, as a start judges). */
export function lockHeld(vault: string, at: RemovalNoticePlace, nowMs: number): boolean {
  requirePlace(at);
  const lock = readLock(vault, at);
  return lock !== null && nowMs - lock.at < LOCK_STALE_MS && at.processAlive(lock.pid);
}

/** Whether an automatic removal worker of `vault` runs now (its lock judged by pid). */
export function autoLegacyRemovalRunning(
  vault: string,
  at: RemovalNoticePlace,
  now: Date = new Date(),
): boolean {
  requirePlace(at);
  try {
    return lockHeld(vault, at, now.getTime());
  } catch {
    return false;
  }
}

/**
 * Whether a start should ask for the removal now: the setting is on, a
 * legacy root is in the vault, no worker runs and the last attempt is old
 * enough. Cheap: two `stat`s and two small device-local files. The caller has
 * established that this machine switched, and passes the setting
 * (`autoLegacyRemovalSetting`) as `enabled`.
 */
export function shouldStartAutoLegacyRemoval(
  vault: string,
  at: RemovalNoticePlace,
  enabled: boolean,
  now: Date,
): boolean {
  requirePlace(at);
  if (!legacyRootPresent(vault)) return false;
  const nowMs = now.getTime();
  if (lockHeld(vault, at, nowMs)) return false;
  // Off: a worker only for this device's own cut, which the other
  // devices' removals need whatever this machine's setting says.
  if (!enabled) return ownCutCheckOwed(vault, at, nowMs);
  const last = readAutoRemovalState(vault, at);
  if (last !== null) {
    const age = nowMs - Date.parse(last.at);
    const wait = last.outcome === "refused" ? AUTO_REMOVAL_REFUSED_RETRY_MS : AUTO_REMOVAL_RETRY_MS;
    if (Number.isFinite(age) && age >= 0 && age < wait) return false;
  }
  return true;
}

/** What a start hands the removal: this machine's setting, and what starts the worker. */
export interface AutoLegacyRemovalStart {
  /** `autoLegacyRemovalSetting` of this machine: off starts a worker for the own cut only. */
  readonly enabled: boolean;
  readonly configPath?: string | undefined;
  readonly now: Date;
  readonly launcher: DetachedCommandLauncher;
  /** The environment the worker is started in. */
  readonly env: Readonly<Record<string, string | undefined>>;
}

/**
 * Start the detached removal worker when {@link shouldStartAutoLegacyRemoval}
 * says so. The attempt is recorded before the spawn, so starts that come
 * at the same moment start one worker, and a worker that dies is asked
 * again only after the retry interval. Returns whether a worker started.
 */
export function startAutoLegacyRemoval(
  vault: string,
  at: RemovalNoticePlace,
  start: AutoLegacyRemovalStart,
): boolean {
  requirePlace(at);
  const launcher = requireDetachedLauncher(start.launcher, "automatic legacy removal");
  const { enabled, configPath, now, env } = start;
  if (typeof enabled !== "boolean" || env === undefined) {
    throw new MissingOperationError(
      "the automatic legacy removal requires its setting and the environment of its worker",
    );
  }
  if (!shouldStartAutoLegacyRemoval(vault, at, enabled, now)) return false;
  if (enabled) {
    const last = readAutoRemovalState(vault, at);
    writeState(vault, at, { ...carried(last), at: now.toISOString(), outcome: "attempt" });
  } else {
    // Held off for an hour, as an attempt is, while the worker runs.
    writeOwnCutCheck(vault, at, { at: now.toISOString(), done: false });
  }
  launcher.spawn(
    [...launcher.command(), "brain", "migrate-store", "--vault", vault, AUTO_LEGACY_REMOVAL_FLAG],
    {
      env: {
        ...env,
        ...(configPath !== undefined ? { OPEN_SECOND_BRAIN_CONFIG: configPath } : {}),
      },
      stderrLog: autoLegacyRemovalLogPath(vault, at),
    },
  );
  return true;
}

/** What a new record keeps of the last one: when the waiting line was shown, and a kept folder. */
export function carried(
  last: AutoRemovalState | null,
): Pick<AutoRemovalState, "shown_day" | "replaced"> {
  return {
    ...(last?.shown_day !== undefined ? { shown_day: last.shown_day } : {}),
    ...carriedFolder(last),
  };
}

/** The kept folder of removals that did not finish: a finished one named its own. */
export function carriedFolder(last: AutoRemovalState | null): Pick<AutoRemovalState, "replaced"> {
  return last?.outcome === "removed" ? {} : keptIn(last?.replaced);
}

export function keptIn(replaced: string | undefined): Pick<AutoRemovalState, "replaced"> {
  return replaced === undefined ? {} : { replaced };
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** The local calendar day of `now`, `YYYY-MM-DD`. */
function localDay(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function describeDevice(d: AutoRemovalPendingDevice): string {
  const seen = d.last_evidence === null ? "" : ` (last seen ${d.last_evidence.slice(0, 10)})`;
  return `${printable(d.device)}${seen}`;
}

/**
 * What a finished removal did, as a clause that follows "moved": the
 * session line says it alone, or after the migration's own news.
 */
export function removedClause(state: AutoRemovalState, at: StatePlace): string {
  return (
    "the legacy Brain/ tree out of the vault, since every device that wrote it has switched " +
    `or is retired (its archive is ${printable(reportableText(state.archive ?? "", at))}` +
    `${deletedClause(state)}${replacedClause(state, at)})`
  );
}

/** What the removal deleted instead of archiving it, as a clause, or nothing. */
function deletedClause({ deleted, deleted_size: size }: AutoRemovalState): string {
  if (typeof deleted !== "number" || typeof size !== "string" || deleted < 1) return "";
  const what = deleted === 1 ? "file or folder" : "files or folders";
  return `; it deleted ${deleted} ${what} that can be built again, ${printable(size)}`;
}

/** Where the versions of files a move replaced are kept, as a clause, or nothing. */
function replacedClause(state: AutoRemovalState, at: StatePlace): string {
  if (state.replaced === undefined) return "";
  const folder = printable(reportableText(state.replaced, at));
  return `; versions of files the move replaced are kept in ${folder}`;
}

/** One session-start line about the legacy tree, and whether it was a waiting line. */
export interface AutoRemovalNotice {
  readonly code: "legacy_tree_removed" | "legacy_tree_waiting" | "legacy_tree_refused";
  readonly severity: "info" | "warning";
  readonly message: string;
  /** For a finished removal, {@link removedClause}; empty otherwise. */
  readonly clause: string;
}

/** The line for `state`, or null when there is nothing to say today. Pure. */
export function autoRemovalNoticeFor(
  state: AutoRemovalState,
  at: StatePlace,
  now: Date,
  treePresent: boolean,
): AutoRemovalNotice | null {
  if (state.outcome === "removed") {
    if (state.shown_removed === true) return null;
    return {
      code: "legacy_tree_removed",
      severity: "info",
      message: `Open Second Brain moved ${removedClause(state, at)}.`,
      clause: removedClause(state, at),
    };
  }
  if (!treePresent || state.shown_day === localDay(now)) return null;
  if (state.outcome === "pending" && state.in_flight === true) {
    const pending = state.pending ?? [];
    const one = pending.length === 1;
    const whose =
      pending.length === 0
        ? "every other machine's records have arrived on this machine"
        : `the records of ${one ? "device" : "devices"} ${pending.map(describeDevice).join(", ")} ` +
          "have arrived on this machine";
    // What holds it, bounded: a device that must update or move its store,
    // or a log that cannot be read, which more sync time never settles.
    const reason = reportableText(state.reason ?? "", at);
    const why =
      reason === ""
        ? ""
        : ` What holds it: ${reason.length <= 400 ? reason : `${reason.slice(0, 397)}...`}.`;
    return {
      code: "legacy_tree_waiting",
      severity: "info",
      message:
        `The legacy Brain/ tree stays in the vault until ${whose}. They travel with the ` +
        `vault's sync, in the hidden ${STORE_VAULT_DIR}/ folder; the tree leaves by itself ` +
        `once they are here${replacedClause(state, at)}.${why}`,
      clause: "",
    };
  }
  if (state.outcome === "pending" && (state.pending?.length ?? 0) > 0) {
    const pending = state.pending ?? [];
    const one = pending.length === 1;
    const devices = pending.map(describeDevice).join(", ");
    return {
      code: "legacy_tree_waiting",
      severity: "info",
      message:
        `The legacy Brain/ tree stays in the vault until ${one ? "device" : "devices"} ` +
        `${devices} ${one ? "runs" : "run"} Open Second Brain 2.0 or later: update ` +
        `${one ? "that machine" : "each of those machines"} and the tree leaves by itself (or, ` +
        "for a machine that is gone for good, run o2b store device retire <device>)" +
        `${replacedClause(state, at)}.`,
      clause: "",
    };
  }
  if (state.outcome === "refused") {
    const reason = reportableText(state.reason ?? "", at);
    const clipped = reason.length <= 200 ? reason : `${reason.slice(0, 197)}...`;
    return {
      code: "legacy_tree_refused",
      severity: "warning",
      message:
        `The legacy Brain/ tree stays in the vault: ${clipped}${replacedClause(state, at)}. After that is fixed it leaves ` +
        `by itself, or run ${REMOVE_LEGACY_COMMAND}.`,
      clause: "",
    };
  }
  return null;
}

/** A session-start line and what showing it records. */
export interface PendingAutoRemovalNotice {
  readonly line: AutoRemovalNotice;
  /** Record the line as shown (today, or once for a finished removal). */
  readonly commit: () => void;
}

/**
 * The session-start line about the legacy tree, without recording it as
 * shown: the caller shows at most one line of the update a day and
 * commits only the line it shows. Null when there is nothing to say, the
 * setting is off, or anything fails.
 */
export function peekAutoRemovalNotice(
  vault: string,
  at: StatePlace,
  enabled: boolean,
  now: Date = new Date(),
): PendingAutoRemovalNotice | null {
  requireMembers(at, ["dirs"], CONSUMER);
  try {
    if (!enabled) return null;
    const state = readAutoRemovalState(vault, at);
    if (state === null) return null;
    const line = autoRemovalNoticeFor(state, at, now, legacyRootPresent(vault));
    if (line === null) return null;
    const commit = (): void => {
      try {
        writeState(
          vault,
          at,
          line.code === "legacy_tree_removed"
            ? { ...state, shown_removed: true }
            : { ...state, shown_day: localDay(now) },
        );
      } catch {
        // shown again next time rather than never
      }
    };
    return { line, commit };
  } catch {
    return null;
  }
}

/**
 * The session-start line about the legacy tree, at most one a day while it
 * stays and one after it left; reading it marks it shown. Null when there
 * is nothing to say, the setting is off, or anything fails.
 */
export function takeAutoRemovalNotice(
  vault: string,
  at: StatePlace,
  enabled: boolean,
  now: Date = new Date(),
): AutoRemovalNotice | null {
  const pending = peekAutoRemovalNotice(vault, at, enabled, now);
  if (pending === null) return null;
  pending.commit();
  return pending.line;
}

/** Forget the automatic removal's record of `vault` (tests and a manual removal). */
export function clearAutoRemovalState(vault: string, at: StatePlace): void {
  rmSync(statePath(vault, at), { force: true });
}
