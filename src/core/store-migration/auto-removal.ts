/**
 * The legacy tree leaves the vault on its own (release 2.0.1): once every
 * device of the migration cohort has switched to the brain store or been
 * retired (by hand or by silence), the switched machine moves `Brain/` and
 * `.open-second-brain/` out of the vault exactly as
 * `o2b brain migrate-store --remove-legacy` does, with its archive and
 * every one of its refusals (`removal.ts`). Nothing here judges the cohort,
 * the shards or the tree: the removal does, and this module only decides
 * when to ask it and remembers its answer.
 *
 *  - **Who asks.** A session start or an MCP server start on a switched
 *    machine (`ensureVaultCurrent`) starts a detached worker
 *    (`o2b brain migrate-store --auto-remove-legacy`) when a legacy root is
 *    still in the vault and the last attempt is old enough; the automatic
 *    migration's own worker asks right after it switched the machine, so a
 *    machine that is the whole cohort loses the tree in the same update.
 *  - **The setting.** `auto_legacy_removal` in the machine config (default
 *    on, fail closed, `config.ts`), and off whenever
 *    `auto_store_migration` is off.
 *  - **The cadence.** A start asks at most once an hour while the cohort
 *    waits for a device, and once a day after a refusal; the worker lock
 *    keeps one removal at a time per vault.
 *  - **What the person sees.** At most one line a day at session start
 *    while the tree stays (which device to update, or why the removal
 *    refuses), and one line once after the tree left.
 *
 * The record, the check a start makes and the lines are in
 * `auto-removal-notice.ts`; this file is the worker's run. Every function here
 * fails open: a session start never fails because of it.
 */

import { mkdirSync, rmSync } from "node:fs";

import { errorMessage } from "../strings.ts";
import { atomicCreateFileSyncExclusive, FileAlreadyExistsError } from "../fs-atomic.ts";
import { sameVaultPath } from "../state/layout.ts";
import {
  carried,
  carriedFolder,
  keptIn,
  lockHeld,
  lockPath,
  readAutoRemovalState,
  readLock,
  writeOwnCutCheck,
  writeState,
  type AutoRemovalState,
} from "./auto-removal-notice.ts";
import { legacyRootPresent } from "./auto-probe.ts";
import { autoMigrationStateDir } from "./auto-state.ts";
import { cohortRecordsInFlight } from "./cohort-in-flight.ts";
import {
  removalOperationsOf,
  requireMigrationSite,
  requireRemovalOperations,
  type RemovalOperations,
} from "./migration-host.ts";
import { recordOwnSwitchCut } from "./migrate.ts";
import { openMigrationStore } from "./open-store.ts";
import { removeLegacy } from "./removal-outcome.ts";
import {
  readRemovalInProgress,
  RemovalJournalError,
  removeEmptyLegacyRoots,
  RemovalStoppedError,
  replacedByUnfinishedRemoval,
  type RemovalResult,
} from "./removal.ts";
import { MissingOperationError } from "../paths/index.ts";
import type { MigrationSite } from "./place.ts";
import { describeBytes } from "./sizes.ts";

/**
 * Take the removal lock: an exclusive create, over a holder that is gone.
 * False when held. The claim is published whole (a temp file linked into
 * place), so the lock is never seen without its body: one that cannot be
 * read is abandoned (a process that died before its claim was whole, an
 * older build's empty claim), never one a live worker is still writing,
 * and it is taken over as a dead holder's is.
 */
function takeLock(vault: string, at: MigrationSite, nowMs: number): boolean {
  mkdirSync(autoMigrationStateDir(vault, at), { recursive: true });
  const path = lockPath(vault, at);
  for (let tries = 0; tries < 2; tries++) {
    try {
      atomicCreateFileSyncExclusive(path, JSON.stringify({ pid: at.pid, at: nowMs }), {
        mode: 0o600,
      });
      return true;
    } catch (err) {
      if (!(err instanceof FileAlreadyExistsError)) throw err;
      if (lockHeld(vault, at, nowMs)) return false;
      rmSync(path, { force: true });
    }
  }
  return false;
}

function releaseLock(vault: string, at: MigrationSite): void {
  const lock = readLock(vault, at);
  if (lock !== null && lock.pid === at.pid) rmSync(lockPath(vault, at), { force: true });
}

/** The record of one removal answer. */
function stateOf(result: RemovalResult, at: string): AutoRemovalState {
  if (result.removed) {
    return {
      at,
      outcome: "removed",
      archive: result.archive,
      deleted: result.skipped.length,
      deleted_size: describeBytes(result.skipped_bytes),
      ...keptIn(result.replaced),
    };
  }
  switch (result.reason) {
    case "no-legacy-tree":
      return { at, outcome: "nothing" };
    case "cohort-pending":
      return {
        at,
        outcome: "pending",
        pending: result.pending_evidence.map((d) => ({
          device: d.device,
          last_evidence: d.last_evidence,
        })),
      };
    case "not-switched":
      return {
        at,
        outcome: "refused",
        reason: "this machine is not on the brain store layout",
      };
    case "held-back":
      return {
        at,
        outcome: "refused",
        ...keptIn(result.replaced),
        reason:
          `${result.held_back} legacy item(s) belong to the ${result.missing.join(", ")} ` +
          "partition of the brain store, which this machine does not hold",
      };
  }
}

/**
 * The waiting record while another device's records are in flight
 * (`cohortRecordsInFlight`), or null when nothing holds the removal off.
 * A store that cannot be opened is left to the removal, which says why.
 */
function recordsInFlight(vault: string, at: MigrationSite): Omit<AutoRemovalState, "at"> | null {
  let store;
  try {
    store = openMigrationStore(vault, at);
  } catch {
    return null;
  }
  const found = cohortRecordsInFlight(vault, store, store.device);
  if (found.reasons.length === 0) return null;
  return {
    outcome: "pending",
    in_flight: true,
    pending: found.devices.map((device) => ({ device, last_evidence: null })),
    ...keptIn(replacedByUnfinishedRemoval(vault, store)),
    reason: found.reasons.join("; "),
  };
}

/**
 * A device that switched on a release that recorded no cut records one now
 * (`recordOwnSwitchCut`), so the other machines' removals can tell when the
 * records its migration wrote have arrived. Best effort: a store that
 * cannot be opened or written is left to the removal, which says why. The
 * check ends only on a store that holds `shared`, where the switch records
 * and the cut live: without it nothing could be read or written, and the
 * check stays open for the hourly retry until the partition arrives.
 */
function publishOwnSwitchCut(vault: string, options: RunAutoLegacyRemovalOptions, now: Date): void {
  try {
    const store = openMigrationStore(vault, options.at);
    if (!store.partitions.has("shared")) {
      writeOwnCutCheck(vault, options.at, { at: now.toISOString(), done: false });
      options.progress?.(
        "could not record this device's migration cut: this machine does not hold the shared " +
          "partition of the brain store yet",
      );
      return;
    }
    if (recordOwnSwitchCut(store, options.at.agent())) {
      options.progress?.("recorded which records this device's migration wrote");
    }
    writeOwnCutCheck(vault, options.at, { at: now.toISOString(), done: true });
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    writeOwnCutCheck(vault, options.at, { at: now.toISOString(), done: false });
    options.progress?.(`could not record this device's migration cut: ${errorMessage(err)}`);
  }
}

export interface RunAutoLegacyRemovalOptions extends RemovalOperations {
  readonly at: MigrationSite;
  readonly now?: Date;
  /** One-line progress for the worker log. */
  readonly progress?: (line: string) => void;
}

/**
 * Whether a removal this machine began is unfinished: its journal names an
 * archive that still holds what it moved out of the vault. The removal is
 * then resumed, even though the vault holds no legacy root any more: the
 * final import and the completion steps are what is left of it. A journal
 * that cannot be read throws, so the attempt records it as refused.
 */
function unfinishedRemoval(vault: string, at: MigrationSite): boolean {
  try {
    const store = openMigrationStore(vault, at);
    const resumed = readRemovalInProgress(store);
    return resumed !== null && sameVaultPath(resumed.vault, vault);
  } catch (error) {
    if (error instanceof RemovalJournalError) throw error;
    return false;
  }
}

/**
 * One automatic removal attempt in this process: under the removal lock,
 * through the same removal as `--remove-legacy` (never `--force`). This
 * device's own migration cut is published first, whatever the setting
 * says: the other devices' removals wait for it. Returns the recorded
 * state, or null when the setting is off or another worker holds the
 * lock. Throws only when the caller left out an operation.
 */
export function runAutoLegacyRemoval(
  vault: string,
  options: RunAutoLegacyRemovalOptions,
): AutoRemovalState | null {
  requireRemovalOperations(options);
  requireMigrationSite(options.at, "the automatic removal of the legacy tree");
  const now = options.now ?? new Date();
  let enabled: boolean;
  try {
    enabled = options.at.autoLegacyRemoval();
    if (!takeLock(vault, options.at, now.getTime())) {
      options.progress?.("another automatic removal of the legacy tree runs; nothing to do");
      return null;
    }
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    options.progress?.(`the automatic removal could not take its lock: ${errorMessage(err)}`);
    return null;
  }
  try {
    publishOwnSwitchCut(vault, options, now);
    if (!enabled) return null;
    const last = readAutoRemovalState(vault, options.at);
    const at = now.toISOString();
    writeState(vault, options.at, { ...carried(last), at, outcome: "attempt" });
    options.progress?.("removing the legacy tree from the vault, if every device has switched");
    let state: AutoRemovalState;
    // A legacy root that holds no file is what sync left when another
    // machine's removal took the files: it holds nothing to wait for or
    // archive, whatever the cohort says, and sync would carry it on.
    const emptied = removeEmptyLegacyRoots(vault);
    if (emptied.length > 0) {
      options.progress?.(`removed the empty legacy folder(s) ${emptied.join(", ")}`);
    }
    try {
      // Records another device wrote to the store that have not arrived
      // here: the tree is the only place both machines' records still
      // meet, so the removal waits, as for a device still on the legacy
      // layout (asked again at the hourly retry, never forced).
      const left = !legacyRootPresent(vault);
      const held = left ? null : recordsInFlight(vault, options.at);
      if (left && !unfinishedRemoval(vault, options.at)) {
        state = { at, outcome: "nothing" };
      } else if (held !== null) {
        state = { at, ...held };
        options.progress?.(
          `the legacy tree waits for records still in flight: ${held.reason ?? ""}`,
        );
      } else {
        const result = removeLegacy(vault, {
          at: options.at,
          now,
          ...removalOperationsOf(options),
        });
        state = stateOf(result, at);
      }
    } catch (err) {
      if (err instanceof MissingOperationError) throw err;
      const stopped = err instanceof RemovalStoppedError ? err : null;
      state = {
        at,
        outcome: "refused",
        ...keptIn(stopped?.replaced),
        reason: stopped?.summary ?? errorMessage(err),
      };
    }
    // The waiting line keeps its day; a new removal is announced anew.
    const recorded: AutoRemovalState =
      state.outcome === "removed"
        ? { ...carriedFolder(last), ...state }
        : { ...carried(last), ...state };
    writeState(vault, options.at, recorded);
    options.progress?.(`the automatic removal of the legacy tree: ${recorded.outcome}`);
    return recorded;
  } catch (err) {
    if (err instanceof MissingOperationError) throw err;
    options.progress?.(`the automatic removal failed: ${errorMessage(err)}`);
    return null;
  } finally {
    try {
      releaseLock(vault, options.at);
    } catch {
      // a lock left behind is taken over once its process is gone
    }
  }
}
