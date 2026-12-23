/**
 * Facts of the automatic Brain upgrade that the store migration reads
 * without loading the upgrade worker: the cooldown arithmetic of a failed
 * attempt, the worker lock record and its holder, and the outcome
 * vocabulary.
 *
 * This file lies in the planned module `core/store-migration`, which both
 * the migration and the upgrade state read downward; the maintenance
 * module re-exports every name here so its callers keep their path.
 */

import { existsSync, readFileSync, statSync } from "node:fs";

import { DERIVED_STORE_DIR } from "../brain/path-constants.ts";
import { requireMembers } from "../paths/index.ts";
import { machineStatePathIn } from "../state/machine-state.ts";
import type { MigrationPlace, ProcessFacts } from "./place.ts";

/** First cooldown after a failure. */
export const SELF_HEAL_UPGRADE_BASE_COOLDOWN_MS = 60 * 60_000;

/** Longest cooldown, however many attempts failed in a row. */
export const SELF_HEAL_UPGRADE_MAX_COOLDOWN_MS = 24 * 60 * 60_000;

/**
 * A worker lock older than this belongs to a worker that died (or hung in
 * a subprocess) and is taken over. It is the ceiling on how long one stuck
 * worker can keep every later start from trying.
 */
export const SELF_HEAL_UPGRADE_LOCK_STALE_MS = 60 * 60_000;

/** How one automatic upgrade attempt ended. */
export const SELF_HEAL_UPGRADE_OUTCOME = Object.freeze({
  /** Pending files were rewritten. */
  applied: "applied",
  /** Nothing was pending; any recorded failure was cleared. */
  current: "current",
  /** The plan or the apply failed; the failure marker was written. */
  failed: "failed",
  /** The plan has errors (a malformed `_brain.yaml`): left for the operator, as before. */
  planErrors: "plan_errors",
  /** A recorded failure's cooldown has not run out. */
  backoff: "backoff",
  /**
   * Another worker holds this vault's lock, or a migration of this vault
   * whose holder may still run holds the gate.
   */
  running: "running",
  /**
   * A migration of this vault that stopped without finishing still holds
   * the gate: nothing was claimed, written or recorded (the run's `error`
   * is the refusal, naming what continues the migration).
   */
  migrationStopped: "migration_stopped",
  /**
   * The vault is not (or no longer) initialised, or the machine writes to
   * the brain store only (no managed files to upgrade); nothing was
   * touched and no failure recorded.
   */
  notInitialized: "not_initialized",
} as const);

export type SelfHealUpgradeOutcome =
  (typeof SELF_HEAL_UPGRADE_OUTCOME)[keyof typeof SELF_HEAL_UPGRADE_OUTCOME];

/** Cooldown after `consecutiveFailures` failures in a row. */
export function selfHealUpgradeCooldownMs(consecutiveFailures: number): number {
  const exponent = Math.max(0, Math.min(consecutiveFailures - 1, 16));
  return Math.min(
    SELF_HEAL_UPGRADE_BASE_COOLDOWN_MS * 2 ** exponent,
    SELF_HEAL_UPGRADE_MAX_COOLDOWN_MS,
  );
}

/** Control characters are replaced before text reaches a terminal or a log. */
export function printable(text: string): string {
  // oxlint-disable-next-line no-control-regex -- matching control characters is the point
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
}

/** Marker file name inside the per-device `.open-second-brain/` directory. */
export const SELF_HEAL_UPGRADE_MARKER_FILE = "self-heal-upgrade.json";

/** The command that shows the pending item and this record. */
export const SELF_HEAL_UPGRADE_NEXT_COMMAND = "o2b brain upgrade --dry-run";

/** One recorded failure of the automatic upgrade. */
export interface SelfHealUpgradeFailure {
  /** ISO-8601 instant of the last failed attempt. */
  readonly failedAt: string;
  /** The failure, as the upgrade reported it. */
  readonly error: string;
  /** Attempts in a row that failed, this one included. At least 1. */
  readonly consecutiveFailures: number;
  /** Vault-relative paths the failed attempt was going to rewrite. */
  readonly pending: ReadonlyArray<string>;
  /** ISO-8601 instant from which an automatic attempt is due again. */
  readonly retryAfter: string;
}

/** Marker path for `vault`'s automatic upgrade failure. */
function markerPathOf(vault: string, at: Pick<MigrationPlace, "stateRoot">): string {
  requireMembers(at, ["stateRoot"], "the state of the managed-file upgrade");
  return machineStatePathIn(at.stateRoot(vault), DERIVED_STORE_DIR, SELF_HEAL_UPGRADE_MARKER_FILE);
}

/**
 * The recorded failure, or null when none is recorded.
 *
 * A marker that exists and cannot be read or parsed is reported as a
 * failure of its own rather than as "none": it was written because an
 * upgrade failed, and reading it back as healthy is the silence this
 * module exists to end. Its `retryAfter` is the epoch, so it never blocks
 * a retry either.
 */
export function readSelfHealUpgradeFailure(
  vault: string,
  at: Pick<MigrationPlace, "stateRoot">,
): SelfHealUpgradeFailure | null {
  const path = markerPathOf(vault, at);
  if (!existsSync(path)) return null;
  try {
    const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (typeof raw !== "object" || raw === null) throw new Error("not a JSON object");
    const r = raw as Record<string, unknown>;
    if (typeof r["failed_at"] !== "string" || typeof r["error"] !== "string") {
      throw new Error("missing failed_at or error");
    }
    const consecutive =
      typeof r["consecutive_failures"] === "number" && r["consecutive_failures"] >= 1
        ? Math.floor(r["consecutive_failures"])
        : 1;
    const pending = Array.isArray(r["pending"])
      ? r["pending"].filter((p): p is string => typeof p === "string")
      : [];
    const retryAfter =
      typeof r["retry_after"] === "string" ? r["retry_after"] : new Date(0).toISOString();
    return Object.freeze({
      failedAt: r["failed_at"],
      error: r["error"],
      consecutiveFailures: consecutive,
      pending: Object.freeze(pending),
      retryAfter,
    });
  } catch (err) {
    return Object.freeze({
      failedAt: new Date(0).toISOString(),
      error: `unreadable failure marker (${(err as Error).message ?? String(err)})`,
      consecutiveFailures: 1,
      pending: Object.freeze([]),
      retryAfter: new Date(0).toISOString(),
    });
  }
}

/** One-line operator description of a recorded failure. */
export function describeSelfHealUpgradeFailure(failure: SelfHealUpgradeFailure): string {
  const pending =
    failure.pending.length > 0 ? ` (pending: ${printable(failure.pending.join(", "))})` : "";
  return (
    `the automatic Brain upgrade failed at ${printable(failure.failedAt)}${pending}: ` +
    `${printable(failure.error)}; ` +
    `${failure.consecutiveFailures} consecutive failure(s), next automatic attempt after ` +
    `${printable(failure.retryAfter)}`
  );
}

function isMissing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/** Lock file name inside the per-device `.open-second-brain/` directory. */
export const SELF_HEAL_UPGRADE_LOCK_FILE = "self-heal-upgrade.lock";

/**
 * How long a claim made for a worker (`handed`) is held while the process
 * that made it is gone and the worker has not stamped it yet: the start
 * that claims exits right after the spawn, and the worker stamps its own
 * pid when it begins.
 */
export const SELF_HEAL_UPGRADE_HANDOVER_GRACE_MS = 60_000;

/**
 * Lock path for `vault`'s worker: beside the marker in the per-device
 * `.open-second-brain/`, where the search writer lock also lives. Derived
 * from the vault alone, never from the environment: the MCP server, a hook
 * and the worker each run with their own `TMPDIR`, and a lock whose path
 * depended on it would be a different lock in each of them.
 *
 * On a machine that has not switched to the brain store this folder is
 * inside the vault, and a file sync that does not ignore it carries the
 * lock to every other machine of the vault. So the claim names its
 * machine and process ({@link SelfHealUpgradeLockRecord}), and only a
 * live process of this machine holds it ({@link readSelfHealUpgradeLock}).
 */
export function selfHealUpgradeLockPath(
  vault: string,
  at: Pick<MigrationPlace, "stateRoot">,
): string {
  requireMembers(at, ["stateRoot"], "the state of the managed-file upgrade");
  return machineStatePathIn(at.stateRoot(vault), DERIVED_STORE_DIR, SELF_HEAL_UPGRADE_LOCK_FILE);
}

/** What a claim records. Older releases wrote the bare token only. */
export interface SelfHealUpgradeLockRecord {
  readonly token: string;
  /** The process holding the claim: the claimer, or the worker once it stamped it. */
  readonly pid: number;
  /** The machine that claimed it (`os.hostname()`). */
  readonly host: string;
  /** ISO-8601 instant of the claim. */
  readonly since: string;
  /** True once `pid` is the process that does the work (an in-process claim, or a worker's stamp). */
  readonly worker: boolean;
}

/**
 * Who holds the lock, as one look at it found it:
 *
 *  - `none`: no lock file;
 *  - `here`: a live process of this machine (or a claim being handed to a
 *    worker, within {@link SELF_HEAL_UPGRADE_HANDOVER_GRACE_MS});
 *  - `other-device`: a claim another machine made, which only reached this
 *    one through the file sync of the vault;
 *  - `gone`: a claim of this machine whose process is gone;
 *  - `stale`: a live claim older than {@link SELF_HEAL_UPGRADE_LOCK_STALE_MS};
 *  - `unknown`: a bare token (an older release) or a file that does not
 *    read as a claim: its machine and process cannot be told.
 *
 * `held` is the one judgement: `here` always, `unknown` while younger
 * than the staleness ceiling (the rule older releases apply), nothing else.
 */
export interface SelfHealUpgradeLockHolder {
  readonly kind: "none" | "here" | "other-device" | "gone" | "stale" | "unknown";
  readonly held: boolean;
  readonly path: string;
  readonly pid: number | null;
  readonly host: string | null;
  readonly since: string | null;
  /** Milliseconds since the file's mtime; null without a file. */
  readonly ageMs: number | null;
}

/** Where the lock lies, and the look at the process it names. */
export type UpgradeLockPlace = Pick<MigrationPlace, "stateRoot"> &
  Pick<ProcessFacts, "hostName" | "processAlive">;

function lockRecordText(
  at: Pick<ProcessFacts, "pid" | "hostName">,
  token: string,
  worker: boolean,
  now: Date,
): string {
  const record: SelfHealUpgradeLockRecord = {
    token,
    pid: at.pid,
    host: at.hostName(),
    since: now.toISOString(),
    worker,
  };
  return `${JSON.stringify(record)}\n`;
}

/** A claim's text as a record, or null for a bare token or anything else. */
function parseLockRecord(text: string): SelfHealUpgradeLockRecord | null {
  try {
    const raw: unknown = JSON.parse(text);
    if (typeof raw !== "object" || raw === null) return null;
    const r = raw as Record<string, unknown>;
    if (typeof r["token"] !== "string" || typeof r["pid"] !== "number") return null;
    return {
      token: r["token"],
      pid: r["pid"],
      host: typeof r["host"] === "string" ? r["host"] : "",
      since: typeof r["since"] === "string" ? r["since"] : "",
      worker: r["worker"] === true,
    };
  } catch {
    return null;
  }
}

/**
 * Who holds `vault`'s lock at `now` ({@link SelfHealUpgradeLockHolder}).
 * Cheap: one stat, one small read and a signal probe, never a process
 * identity query, so a session start may ask it.
 */
export function readSelfHealUpgradeLock(
  vault: string,
  at: UpgradeLockPlace,
  now: Date,
): SelfHealUpgradeLockHolder {
  requireMembers(at, ["hostName", "processAlive"], "the lock of the managed-file upgrade");
  const path = selfHealUpgradeLockPath(vault, at);
  const blank = { path, pid: null, host: null, since: null };
  let ageMs: number;
  let text: string;
  try {
    ageMs = now.getTime() - statSync(path).mtimeMs;
  } catch (err) {
    // Only a confirmed absence is no claim. A lock that cannot even be
    // stat'ed has no age to judge by and is held: the takeover would have
    // to unlink it through the same failing directory entry, so treating
    // it as free would only turn the refusal into a failed claim.
    if (isMissing(err)) return { kind: "none", held: false, ...blank, ageMs: null };
    return { kind: "unknown", held: true, ...blank, ageMs: null };
  }
  try {
    text = readFileSync(path, "utf8");
  } catch (err) {
    // Released between the stat and the read: no claim. Any other read
    // failure (a permission, a directory in its place, an I/O error) is a
    // claim whose holder cannot be told, judged exactly as one that reads
    // but is no record (an older release's bare token, below): held while
    // younger than SELF_HEAL_UPGRADE_LOCK_STALE_MS, stale and replaced
    // after. The rule is deliberate in both branches: an hour-old claim
    // nobody can attribute must not block the upgrade forever, and a live
    // worker of this release is protected by its stamped process record,
    // which reads.
    if (isMissing(err)) return { kind: "none", held: false, ...blank, ageMs: null };
    return { kind: "unknown", held: ageMs <= SELF_HEAL_UPGRADE_LOCK_STALE_MS, ...blank, ageMs };
  }
  const record = parseLockRecord(text);
  if (record === null) {
    return { kind: "unknown", held: ageMs <= SELF_HEAL_UPGRADE_LOCK_STALE_MS, ...blank, ageMs };
  }
  const seen = { path, pid: record.pid, host: record.host, since: record.since, ageMs };
  if (record.host !== at.hostName()) return { kind: "other-device", held: false, ...seen };
  if (!at.processAlive(record.pid)) {
    // A claim made for a worker that has not stamped it yet: its claimer
    // exits right after the spawn, so a gone claimer is no gone holder yet.
    const handing = !record.worker && ageMs <= SELF_HEAL_UPGRADE_HANDOVER_GRACE_MS;
    return handing ? { kind: "here", held: true, ...seen } : { kind: "gone", held: false, ...seen };
  }
  if (ageMs > SELF_HEAL_UPGRADE_LOCK_STALE_MS) return { kind: "stale", held: false, ...seen };
  return { kind: "here", held: true, ...seen };
}

/** One sentence naming a lock's holder, for a log or a report. */
export function describeSelfHealUpgradeLock(holder: SelfHealUpgradeLockHolder): string {
  const since = holder.since !== null && holder.since !== "" ? `, since ${holder.since}` : "";
  switch (holder.kind) {
    case "none":
      return `no claim on ${holder.path}`;
    case "here":
      return `process ${holder.pid} of this machine holds ${holder.path}${since}`;
    case "other-device":
      return (
        `${holder.path} is a claim of another machine (${printable(holder.host ?? "")}, process ` +
        `${holder.pid}${since}) that the vault's file sync brought here; it does not hold this machine`
      );
    case "gone":
      return `${holder.path} names process ${holder.pid} of this machine, which is gone`;
    case "stale":
      return `${holder.path} is older than the staleness ceiling (process ${holder.pid}${since})`;
    case "unknown":
      return (
        `${holder.path} holds a claim whose machine and process cannot be told (an older ` +
        "release writes only a token)"
      );
  }
}

/**
 * The record text a claim writes and its reader: the maintenance worker's
 * claim step writes the format this module reads.
 */
export { lockRecordText, parseLockRecord };
