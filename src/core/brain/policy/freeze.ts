/**
 * The fleet freeze, write side: the two operator actions that set and
 * lift it (who-wrote-what, Task C).
 *
 * `freeze-marker.ts` is the leaf every guarded write reads. This module
 * is the pair of verbs behind `o2b brain freeze` / `o2b brain unfreeze`,
 * and it is deliberately separate: the reader must import nothing from
 * the log (which imports the paths module, which imports the guard), and
 * these two writers must import the log, because the events they emit
 * are the only durable record either action leaves.
 *
 * ## Why the marker's removal is not a data-loss event
 *
 * The marker carries no memory. Its whole content is its existence plus
 * the five fields that say who stopped the vault and why, and the
 * `unfreeze` event copies all five before the file goes. So the
 * `unlinkSync` here is declared in `destructive-sites.ts` with exactly
 * that story rather than routed through the snapshot gate: archiving a
 * file whose replacement costs one command would be ceremony, and the
 * fact worth keeping is kept in the log.
 *
 * ## Both verbs take the audit lane
 *
 * The vault-identity assertion still runs - a marker landing in the
 * wrong store is as wrong as a note landing there - but the freeze check
 * does not, because `unfreeze` must work on a vault that is frozen. That
 * is the whole point of it. `freeze` takes the same lane for symmetry
 * and because its own idempotence check, not the guard, is what makes a
 * second freeze a no-op.
 *
 * ## The marker first, then the entry
 *
 * A stop must take hold even where the log cannot be written (a full
 * disk, a store that refuses writes), so the marker is changed first and
 * an entry that fails afterwards undoes nothing. The result says so in
 * `logError`: the freeze stands or is lifted, and the entry is missing.
 */

import { existsSync, statSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";

import { atomicWriteFileSync, type FileOwner } from "../../fs-atomic.ts";
import {
  FREEZE_MARKER_SCHEMA_VERSION,
  VaultFrozenError,
  WRITE_LANE,
  freezeMarkerBrokenLink,
  freezeMarkerExists,
  freezeMarkerUnexamined,
  frozenMarkerPath,
  readFreezeMarker,
  vaultFrozenNotice,
  type FreezeMarker,
} from "../freeze-marker.ts";
import { appendLogEvent, type BrainLogEntry } from "../log.ts";
import { isoSecondAt } from "../../paths/index.ts";
import { isMachineStateRelocated, machineStateRoot } from "../../state/machine-state.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../paths/index.ts";
import { assertVaultIdentityForWrite } from "../vault-identity.ts";

export interface FreezeVaultOptions {
  /**
   * Agent recorded as having set the freeze. Required: this module
   * resolves no identity itself, so the caller (host or entry code)
   * hands over the name it already resolved.
   */
  readonly agent: string;
  /**
   * Resolves the device id recorded as the freeze's origin, or the empty
   * string when none can be resolved. Required: the provider is called
   * once, only when a new marker is written, after the identity check and
   * the check for an existing marker.
   */
  readonly deviceProvider: () => string;
  /** Operator's reason. Absent is recorded as the empty string, never guessed. */
  readonly reason?: string;
  /** Wall clock for `frozen_at`; injected so a test can pin the stamp. */
  readonly now?: Date;
}

export interface FreezeVaultResult {
  /**
   * `true` when this call wrote the marker. `false` when the vault was
   * already frozen - in which case {@link marker} is the EXISTING
   * freeze, not the one this call would have written.
   */
  readonly changed: boolean;
  readonly marker: FreezeMarker;
  readonly path: string;
  /** Why the `freeze` entry is missing in the log; `null` when it was written or none was due. */
  readonly logError: string | null;
}

export interface UnfreezeVaultOptions {
  /** Agent recorded as having lifted the freeze. Required, as on the freeze. */
  readonly agent: string;
  /** Wall clock for the log event's timestamp. */
  readonly now?: Date;
}

export interface UnfreezeVaultResult {
  /** `true` when this call removed a marker; `false` when there was none. */
  readonly changed: boolean;
  /** What the marker said before it went, or `null` when there was none. */
  readonly marker: FreezeMarker | null;
  /** Why the `unfreeze` entry is missing in the log; `null` when it was written or none was due. */
  readonly logError: string | null;
}

/** Append the entry of a change that has already taken hold; the reason when it failed. */
function logAfterChange(vault: string, entry: BrainLogEntry): string | null {
  try {
    appendLogEvent(vault, entry);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * Whose the marker is when the administrator sets it (run from the owner's
 * home): the owner of the machine's state folder, or of the nearest folder
 * above it that is there. Not of a folder below it, which an earlier freeze by
 * the administrator may have made. The folders made for the marker stay the
 * administrator's: they could be given only by their path, and the owner may
 * have put a link to somebody else's folder there meanwhile.
 */
function ownerOfState(vault: string): FileOwner {
  let folder = machineStateRoot(vault);
  while (!existsSync(folder) && dirname(folder) !== folder) folder = dirname(folder);
  return statSync(folder);
}

/**
 * Stop every content writer on every device that syncs this vault.
 *
 * Idempotent: a vault that is already frozen keeps the freeze it has and
 * this call reports `changed: false` without rewriting the marker. That
 * direction is the safe one - re-freezing would overwrite the record of
 * who stopped the vault first, and a second operator's reason is not
 * more true than the first's.
 */
export function freezeVault(vault: string, opts: FreezeVaultOptions): FreezeVaultResult {
  if (typeof opts?.deviceProvider !== "function") {
    throw new TypeError("freezeVault requires opts.deviceProvider from the caller");
  }
  assertVaultIdentityForWrite(vault, undefined, WRITE_LANE.audit);
  const path = frozenMarkerPath(vault);
  const existing = readFreezeMarker(vault);
  // Nobody knows whether a freeze is there, so none is reported as set.
  if (existing !== null && freezeMarkerUnexamined(existing)) {
    throw new VaultFrozenError(vaultFrozenNotice(vault, existing), existing);
  }
  if (existing !== null) return { changed: false, marker: existing, path, logError: null };

  const agent = opts.agent;
  if (typeof agent !== "string" || agent.trim() === "") {
    throw new TypeError("freezeVault requires a non-empty opts.agent from the caller");
  }
  const deviceId = opts.deviceProvider();
  if (typeof deviceId !== "string") {
    throw new TypeError("freezeVault deviceProvider must return a string");
  }
  const marker: FreezeMarker = Object.freeze({
    schema: FREEZE_MARKER_SCHEMA_VERSION,
    frozen_at: isoSecondAt({ nowMs: (opts.now ?? new Date()).getTime() }),
    by: agent,
    device_id: deviceId,
    reason: opts.reason ?? "",
  });
  // The vault's marker is for everyone the vault is for, a switched machine's for its owner.
  const closed = isMachineStateRelocated(vault) ? { mode: 0o600 } : {};
  atomicWriteFileSync(path, `${JSON.stringify(marker, null, 2)}\n`, {
    ...closed,
    ownerForAdministrator: ownerOfState(vault),
  });

  const entry: BrainLogEntry = {
    timestamp: marker.frozen_at,
    eventType: BRAIN_LOG_EVENT_KIND.freeze,
    body: {
      reason: marker.reason,
      device_id: marker.device_id,
      agent,
    },
  };
  return { changed: true, marker, path, logError: logAfterChange(vault, entry) };
}

/**
 * Lift the freeze.
 *
 * Removes the marker whatever state it is in - including a marker nobody
 * could parse, which freezes the vault exactly as a well-formed one does
 * and would otherwise be unliftable by any command. The event carries
 * what the marker said, so the record of the freeze outlives the file.
 */
export function unfreezeVault(vault: string, opts: UnfreezeVaultOptions): UnfreezeVaultResult {
  assertVaultIdentityForWrite(vault, undefined, WRITE_LANE.audit);
  // `readFreezeMarker` collapses an unreadable marker onto a freeze, so
  // presence is asked of the filesystem rather than of the parse: the
  // two answers agree everywhere except on a file this call must still
  // be able to remove.
  if (!freezeMarkerExists(vault)) return { changed: false, marker: null, logError: null };
  const marker = readFreezeMarker(vault);
  const agent = opts.agent;
  if (typeof agent !== "string" || agent.trim() === "") {
    throw new TypeError("unfreezeVault requires a non-empty opts.agent from the caller");
  }
  try {
    unlinkSync(frozenMarkerPath(vault));
  } catch (err) {
    // The refusal that names what to make readable, not the bare errno. A
    // link has no such refusal: its own way out is this command.
    if (marker !== null && freezeMarkerUnexamined(marker) && !freezeMarkerBrokenLink(marker)) {
      throw new VaultFrozenError(vaultFrozenNotice(vault, marker), marker, { cause: err });
    }
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EACCES" || code === "EPERM") {
      throw new Error(
        `this user may not remove ${frozenMarkerPath(vault)}: its folder belongs to another ` +
          "user, as after a freeze set by the administrator. Ask that user to lift the freeze " +
          "with `o2b brain unfreeze`",
        { cause: err },
      );
    }
    throw err;
  }

  const entry: BrainLogEntry = {
    timestamp: isoSecondAt({ nowMs: (opts.now ?? new Date()).getTime() }),
    eventType: BRAIN_LOG_EVENT_KIND.unfreeze,
    body: {
      frozen_at: marker?.frozen_at ?? "",
      by: marker?.by ?? "",
      reason: marker?.reason ?? "",
      agent,
    },
  };
  return { changed: true, marker, logError: logAfterChange(vault, entry) };
}
