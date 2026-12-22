/**
 * The fleet freeze, read side: one marker file, honoured by every writer
 * on every device (who-wrote-what, Task C).
 *
 * An operator running several agents on several machines has no single
 * stop. Killing one process stops one process; a Syncthing peer that was
 * mid-pass keeps writing, and the vault the operator is trying to hold
 * still moves under them. The stop this module supplies is a FILE -
 * `Brain/.state/frozen.json` - because a file is the only thing every
 * device already agrees about: it rides the same sync channel the vault
 * does, so freezing on the laptop freezes the desktop as soon as the two
 * have talked, with nothing to install and no daemon to reach.
 *
 * ## Where the check lives
 *
 * The mandatory check itself - the marker, its read and cache, the
 * refusal and the two write lanes - is storage's
 * (`../store/freeze-gate.ts`, design Decision 2 of the change
 * `decouple-storage-and-diagnostics`), so a storage gate refuses a direct
 * write without importing policy. This module is its policy face: it
 * takes those names from storage by name and adds the writer's helpers.
 *
 * ## Why this module imports almost nothing
 *
 * The freeze check runs inside `assertVaultIdentityForWrite`, which is
 * imported by `paths.ts`, which is imported by `log.ts`. So this module
 * must not reach any of the three: an edge back would close a cycle whose
 * cost is paid at module-initialisation time by every consumer in the
 * tree (`tests/core/architecture/import-cycles.test.ts` is the ratchet).
 * It therefore builds its own path from the leaf constants through the
 * machine-state resolver (`state/machine-state.ts`, which reaches none of
 * the three), and the `paths.ts` re-export is a convenience for callers
 * rather than the definition.
 *
 * Once this machine is switched to the store (design D14 item 13) the
 * marker is device-local: it lives in the device-local state, freezes
 * this machine only, and no longer rides the vault's sync channel.
 *
 * ## An unreadable marker is a freeze
 *
 * The asymmetry with {@link readVaultIdentity} is deliberate and is the
 * one judgement in this module. An absent identity marker collapses to
 * "unknown" because a fresh vault and a wrong root look identical. A
 * marker that is PRESENT and does not parse carries no such ambiguity of
 * intent: somebody put a file called `frozen.json` in the state directory,
 * and the only reading under which a parse error should reopen the vault
 * is one where a truncated sync is allowed to cancel an operator's stop.
 * So a marker that cannot be read freezes, and the refusal names
 * {@link FREEZE_MARKER_UNREADABLE_REASON} rather than inventing a reason
 * it did not read.
 *
 * ## The two lanes
 *
 * The freeze cannot cover literally every write, because the events that
 * record the freeze - `freeze`, `unfreeze`, `write-refused` - are
 * themselves writes into `Brain/log/`. A freeze that silenced its own
 * audit trail would make the one state an operator most needs to
 * reconstruct the least recorded. {@link WRITE_LANE} names that split
 * once: `content` is everything the freeze holds, `audit` is the log
 * appender and this feature's own marker writer. A source-scan test pins
 * that `audit` is requested from those modules and nowhere else, so the
 * exemption cannot spread by being convenient.
 */

import { lstatSync } from "node:fs";

import { machineStateRoot } from "../state/machine-state.ts";
import { markerPathIn } from "../store/freeze-gate.ts";

export {
  AUDIT_LANE_STORE_WRITES,
  FREEZE_MARKER_SCHEMA_VERSION,
  FREEZE_MARKER_UNREADABLE_REASON,
  FREEZE_NEXT_COMMAND,
  FROZEN_MARKER_FILE,
  VaultFrozenError,
  WRITE_LANE,
  assertVaultNotFrozen,
  assertVaultNotFrozenPeeked,
  freezeMarkerReloadCount,
  freezeMarkerUnexamined,
  isAuditLaneStoreWrite,
  readFreezeMarker,
  readFreezeMarkerPeeked,
  resetFreezeMarkerCache,
  vaultFrozenNotice,
} from "../store/freeze-gate.ts";
export type { FreezeMarker, WriteLane } from "../store/freeze-gate.ts";

/**
 * Path of the freeze marker: `<vault>/Brain/.state/frozen.json`, or the
 * same path under the device-local state once this machine is switched
 * (design D14 item 13: the freeze marker is device-local and no longer
 * rides the vault's sync channel).
 */
export function frozenMarkerPath(vault: string): string {
  return markerPathIn(machineStateRoot(vault));
}

/**
 * Whether anything stands, or may stand, at the marker's place, uncached:
 * false only when the look proves nothing is there. For the writer only,
 * which removes a link there and not what the link names.
 */
export function freezeMarkerExists(vault: string): boolean {
  try {
    return lstatSync(frozenMarkerPath(vault), { throwIfNoEntry: false }) !== undefined;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ENOTDIR";
  }
}
