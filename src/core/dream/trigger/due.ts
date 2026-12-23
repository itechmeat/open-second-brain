/**
 * The due path of the dream day check (change `dream-session-trigger`,
 * design D2 items 3 to 6): reached only when the day record does not
 * close the question by itself, so at most once a day per machine, plus
 * once per retry. Loaded on demand by the callers of the
 * look (`check.ts`): a session on a closed day never loads the store, the owner fold or the spawn helper.
 *
 *  1. Open the store, read the shared setting `dream.auto` and fold the
 *     dream owner; write what was learned into the record. No store, no
 *     owner, another owner, or automatic dream off: return (another
 *     owner's machine may get its one line, `line.ts`).
 *  2. A pass running here (the pass lock held by a live process): return.
 *  3. Claim, as the last step before the spawn: create the claim file
 *     exclusively. A claim already there whose worker (the pid it wrote
 *     into the claim) lives, or younger than the pass deadline plus two
 *     minutes, means a worker was started: return. One no worker ever
 *     proved, two minutes old, whose maker is gone, was abandoned before
 *     its spawn: it is removed without a failure. An older one whose
 *     worker does not hold the pass lock is a lost worker: it is removed,
 *     a failed attempt is recorded, and nothing starts in this check.
 *  4. Under the claim, read the record again: a day another pass closed,
 *     or a retry time that has not come, gives the claim back.
 *  5. Start the worker, `o2b dream run --claim <token>`, detached; its
 *     error output goes to a capped device-local log, one header per
 *     attempt. A spawn that throws, or an attempt that cannot be
 *     recorded before it, gives the claim back and records a failed
 *     attempt.
 *
 * Unknown is never read as an answer: a settings stream or an owner fold
 * that cannot be read completely starts nothing and caches nothing.
 */

import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { isLockContention } from "../../store/local-lock.ts";
import { processLockHeld } from "../../store/process-lock.ts";
import type { StoreHandle } from "../../store/store-open.ts";
import type { ConfigDiscovery } from "../../types.ts";
import { dreamStopped, openDreamOwnerStore } from "../owner/gate.ts";
import type { DreamPlace, DreamProcess } from "../place.ts";
import type { DreamOwner } from "../owner/fold.ts";
import { dreamPassLockTarget, readDreamOwner } from "../owner/owner.ts";
import {
  OPERATION,
  resolveSafeguardTimeoutMs,
  SAFEGUARD_DEFAULT_TIMEOUT_SECONDS,
} from "../../brain/policy/index.ts";
import { isoDateAt, MissingOperationError, requirePolicyOperations } from "../../paths/index.ts";
import { readDreamAuto } from "./auto.ts";
import { claimMadeAt, createClaim, releaseClaim, removeClaimIf, type ClaimSeen } from "./claim.ts";
import {
  DREAM_RUN_CLAIM_FLAG,
  DREAM_RUN_NO_VAULT_FLAG,
  DREAM_TRIGGER_CLAIM_GRACE_MS,
} from "./constants.ts";
import { dreamAgentUnset, noOwnerLine, silentOwnerLineFor } from "./line.ts";
import { retryDelayMs } from "./outcome.ts";
import type {
  DetachedCommandLauncher,
  StoreMigrationWorkerLogGroup,
} from "../../store-migration/index.ts";
import {
  dreamDayRecordWaits,
  dreamTriggerClaimPath,
  readDreamTriggerRecord,
  requireDreamProcess,
  requireTriggerPlace,
  unshowLine,
  updateDreamTriggerRecord,
  type DreamTriggerRecord,
} from "./record.ts";

/** What a check did. */
export interface DreamDayCheckResult {
  /** A worker was started. */
  readonly started: boolean;
  /** One line for the session (shown at most once a day), when one is due. */
  readonly note?: string;
  /**
   * With a note: mark it not shown again, for a caller that could not
   * deliver it, so a later session of the day shows it. Never throws.
   */
  readonly unshow?: () => void;
}

export const NOTHING: DreamDayCheckResult = Object.freeze({ started: false });

export interface DueCheckInput {
  /** The host operations that build and start the detached dream worker. */
  readonly launcher: DetachedCommandLauncher;
  readonly config: ConfigDiscovery;
  /** This machine under `config`. */
  readonly place: DreamPlace;
  readonly process: DreamProcess;
  readonly storeRoot: string;
  readonly recordPath: string;
  readonly now: () => number;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Whether a note may be shown (and so counted as shown) by this check. */
  readonly notes: boolean;
  /** The vault the caller serves; absent: the one the machine config resolves to. */
  readonly vault?: string | null;
}

/** The device-local log of the dream worker of `store`. */
export function dreamWorkerLogPath(store: StoreHandle): string {
  return join(store.deviceStateDir, "dream", "worker.log");
}

/** How long a claim may stand before its worker counts as lost. */
export function claimGraceMs(
  configPath: string,
  env: Readonly<Record<string, string | undefined>>,
): number {
  const deadline =
    resolveSafeguardTimeoutMs(OPERATION.dream, configPath, env) ??
    SAFEGUARD_DEFAULT_TIMEOUT_SECONDS * 1000;
  return deadline + DREAM_TRIGGER_CLAIM_GRACE_MS;
}

function failedAttempt(
  r: DreamTriggerRecord,
  now: number,
  reason: string,
  lost: boolean,
): DreamTriggerRecord {
  const failures = r.failures + 1;
  // The attempt's own day is the one left open: the day the attempt
  // started on (the day of the check that judges it, when none was
  // recorded), never an earlier day another pass closed. A day ahead of
  // the clock stays the record's day.
  const startedMs = Date.parse(r.last_run?.started_at ?? "");
  const attemptDay = isoDateAt({ nowMs: Number.isFinite(startedMs) ? startedMs : now });
  return {
    ...r,
    day: r.day !== null && r.day > attemptDay ? r.day : attemptDay,
    closed: false,
    reason,
    failures,
    retry_at: new Date(now + retryDelayMs(failures)).toISOString(),
    open_since: r.open_since ?? new Date(now).toISOString(),
    last_run: {
      started_at: r.last_run?.started_at ?? null,
      ended_at: new Date(now).toISOString(),
      outcome: lost ? "lost" : "failed",
      by: "worker",
    },
    ...(lost ? { lost_worker_at: new Date(now).toISOString() } : {}),
  };
}

function ownerOf(owner: DreamOwner | null, mine: boolean): DreamTriggerRecord["owner"] {
  return {
    device: owner?.device ?? null,
    agent: owner?.agent ?? null,
    revision: owner?.revision ?? null,
    mine,
  };
}

/**
 * What a claim already there means: `standing`, a worker was started and
 * may still run; `lost`, its worker ended without recording an outcome
 * (a failed attempt); `abandoned`, no worker was ever started (the check
 * that made it was cut before its spawn), removed without a failure.
 */
export type ClaimVerdict = "standing" | "lost" | "abandoned";

export function judgeClaim(
  seen: ClaimSeen,
  nowMs: number,
  grace: number,
  passLockHeld: () => boolean,
  processAlive: DreamProcess["processAlive"],
): ClaimVerdict {
  // No claim, or one that cannot be read now: nothing says its worker ended.
  if (seen.kind === "absent" || seen.kind === "inconclusive") return "standing";
  const age = nowMs - claimMadeAt(seen);
  if (seen.kind === "claim") {
    const worker = seen.claim.worker_pid;
    // A worker that proved the token and still lives is never lost.
    if (worker !== null && processAlive(worker)) return "standing";
    // No worker proved the token within the start window and the process
    // that made the claim is gone: nothing was started.
    if (worker === null && age >= DREAM_TRIGGER_CLAIM_GRACE_MS && !processAlive(seen.claim.pid)) {
      return "abandoned";
    }
  }
  return age >= grace && !passLockHeld() ? "lost" : "standing";
}

/**
 * Run the due step with the input the look gave. It never fails its caller:
 * a throw is swallowed and named on the standard error stream, but for an
 * operation the caller left out, which is refused by name before the store
 * is opened.
 */
export function runDueDreamDay(
  input: DueCheckInput,
  workerLog: StoreMigrationWorkerLogGroup,
): DreamDayCheckResult {
  requireTriggerPlace(input?.place, "runDueDreamDay");
  requirePolicyOperations(input.place, ["writeWarning"], "runDueDreamDay");
  requireDreamProcess(input.process, "runDueDreamDay");
  requirePolicyOperations(input.launcher, ["command", "spawn"], "runDueDreamDay");
  requirePolicyOperations(
    workerLog,
    ["beginWorkerLogAttempt", "workerLogAttemptHeader"],
    "runDueDreamDay",
  );
  try {
    return startDueDay(input, workerLog);
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    try {
      const message = err instanceof Error ? err.message : String(err);
      input.place.writeWarning(`open-second-brain: the dream day check failed: ${message}\n`);
    } catch {
      // a closed stream: nothing more to say
    }
    return NOTHING;
  }
}

/** The due path itself; never waits for a lock holder. */
function startDueDay(
  input: DueCheckInput,
  workerLog: StoreMigrationWorkerLogGroup,
): DreamDayCheckResult {
  const { launcher, config, place, storeRoot, recordPath } = input;
  const nowMs = input.now();
  const today = isoDateAt({ nowMs: nowMs });
  const update = (change: (r: DreamTriggerRecord) => DreamTriggerRecord | null) =>
    updateDreamTriggerRecord(recordPath, storeRoot, change);

  const vault = input.vault !== undefined ? input.vault : place.vault();
  // A stopped brain starts no worker and records nothing: the next check looks again.
  if (dreamStopped(vault)) return NOTHING;
  const opened = openDreamOwnerStore(vault, place);
  if (opened.store === null || !opened.store.partitions.has("shared")) {
    // A legacy tree is the served vault's own: the record is the store
    // root's, shared by every vault served on this machine, so it is not
    // cached as this device's answer.
    if (opened.store === null && opened.reason === "legacy-tree") return NOTHING;
    // Nothing here can be started today: no store, no device id, or no
    // shared partition. Cached for the day.
    update((r) => ({ ...r, owner: ownerOf(null, false), owner_checked_day: today }));
    return NOTHING;
  }
  const store = opened.store;
  const auto = readDreamAuto(store.root);
  if (auto === null) return NOTHING;
  let owner: DreamOwner | null;
  try {
    owner = readDreamOwner(store).owner;
  } catch {
    return NOTHING;
  }
  const mine = owner !== null && owner.device === store.device;
  if (!mine) {
    // A brain no device owns (migrated before the migration bound one)
    // says so once a day, with the command, and names an unset dream agent.
    const text =
      owner === null
        ? noOwnerLine(dreamAgentUnset(config.data, input.env))
        : silentOwnerLineFor(vault, config.path, owner, nowMs);
    let note: string | undefined;
    let unshow: (() => void) | undefined;
    update((r) => {
      const show = input.notes && text !== null && r.line.shown_day !== today;
      if (show) {
        note = text;
        unshow = unshowLine(recordPath, storeRoot, today, { text, shown_day: r.line.shown_day });
      }
      return {
        ...r,
        auto,
        owner: ownerOf(owner, false),
        owner_checked_day: today,
        line: { text, shown_day: show ? today : r.line.shown_day },
      };
    });
    return note === undefined || unshow === undefined ? NOTHING : { started: false, note, unshow };
  }
  update((r) => ({ ...r, auto, owner: ownerOf(owner, true), owner_checked_day: today }));
  if (!auto) return NOTHING;

  // A pass is running here (started by a person, a scheduler or a worker).
  const passLock = dreamPassLockTarget(store);
  if (processLockHeld(passLock, input.now)) return NOTHING;

  // Everything the spawn needs is ready before the claim is taken, so a
  // check cut between the claim and the spawn leaves as little as can be.
  const claimPath = dreamTriggerClaimPath(recordPath);
  mkdirSync(dirname(claimPath), { recursive: true });
  const log = dreamWorkerLogPath(store);
  mkdirSync(dirname(log), { recursive: true });
  const command = launcher.command();
  const token = createClaim(claimPath, nowMs, input.process.pid);
  if (token === null) {
    const grace = claimGraceMs(config.path, input.env);
    // Judged again under the claim's lock: a claim replaced since, or a
    // worker that took the pass lock since, is not lost.
    let verdict = "standing" as ClaimVerdict;
    let unreadable = false;
    let judged = false;
    try {
      removeClaimIf(claimPath, (seen) => {
        judged = true;
        unreadable = seen.kind === "unreadable";
        verdict = judgeClaim(
          seen,
          nowMs,
          grace,
          () => processLockHeld(passLock, input.now),
          input.process.processAlive,
        );
        return verdict !== "standing";
      });
    } catch (err) {
      // The claim's lock stayed held past the wait before the claim was
      // judged: that says nothing about its worker. Nothing is recorded,
      // and the next check looks again.
      if (!judged && isLockContention(err)) return NOTHING;
      // A claim judged lost that cannot be removed would block every day
      // in silence: it is a failed attempt, named, with its retry time.
      const message = err instanceof Error ? err.message : String(err);
      update((r) =>
        failedAttempt(
          r,
          nowMs,
          `the dream trigger's claim ${claimPath} cannot be removed: ${message}`,
          false,
        ),
      );
      return NOTHING;
    }
    if (verdict === "lost") {
      update((r) =>
        unreadable
          ? failedAttempt(
              r,
              nowMs,
              `the dream trigger's claim ${claimPath} could not be read; it was removed`,
              false,
            )
          : failedAttempt(r, nowMs, "the dream worker ended without recording an outcome", true),
      );
    }
    return NOTHING;
  }

  // Under the claim: a day another pass closed, or a retry time that has
  // not come (written since the fast path read the record), starts nothing.
  const current = readDreamTriggerRecord(recordPath, storeRoot);
  if (current !== null && dreamDayRecordWaits(current, nowMs)) {
    releaseClaim(claimPath, token);
    return NOTHING;
  }

  try {
    // The attempt is recorded before its worker starts, so the worker's
    // outcome, written when its pass ends, is the last word on it; a
    // record that cannot be written gives the claim back like a spawn
    // that throws.
    update((r) => ({
      ...r,
      last_run: {
        started_at: new Date(nowMs).toISOString(),
        ended_at: null,
        outcome: null,
        by: "worker",
      },
    }));
    workerLog.beginWorkerLogAttempt(
      log,
      workerLog.workerLogAttemptHeader(new Date(nowMs), `started by process ${input.process.pid}`),
    );
    // The worker runs on the vault the check served, not the one its own
    // config would resolve to; a check that served none starts a worker
    // that serves none.
    const vaultArgs =
      input.vault === undefined
        ? []
        : input.vault === null
          ? [DREAM_RUN_NO_VAULT_FLAG]
          : ["--vault", input.vault];
    launcher.spawn([...command, "dream", "run", ...vaultArgs, DREAM_RUN_CLAIM_FLAG, token], {
      env: { ...input.env, OPEN_SECOND_BRAIN_CONFIG: config.path },
      stderrLog: log,
      appendStderrLog: true,
    });
  } catch (err) {
    releaseClaim(claimPath, token);
    const message = err instanceof Error ? err.message : String(err);
    update((r) =>
      failedAttempt(r, nowMs, `the dream worker could not be started: ${message}`, false),
    );
    return NOTHING;
  }
  return { started: true };
}
