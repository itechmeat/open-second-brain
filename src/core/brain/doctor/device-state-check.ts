/**
 * Doctor findings on this machine's device-local state directory: a saved
 * clock that is damaged or cannot be read, another device's entries (design
 * D1, task 2.12), and captured session events that are not in the brain
 * (change capture-own-words, design 2.6).
 *
 * Every store write needs this device's saved clock. One that does not
 * read as a clock refuses them all until it is set again, so the finding
 * is an error and names the command.
 *
 * The directory `o2b store path` reports as `device_state_dir` belongs to
 * one machine and is never synced: it holds this device's persisted clock
 * and its shard append locks. When it holds a clock or locks keyed by
 * another device id, the directory (or the whole state base) was put in a
 * sync folder, and two machines now share clocks and locks that must stay
 * apart. The finding names the foreign ids (`store/device-state-scan.ts`)
 * and the remedy; this device's own entries and the store-wide ones are
 * never reported as foreign.
 *
 * Silent when no store is known on this machine, when its state directory
 * does not exist, and when this machine has no device id (nothing then
 * tells its own entries from another's). Read-only.
 *
 * The captured events lie beside the directories of the stores and belong
 * to none of them, so they are looked at with no store too. A finding names
 * how many there are and how old the oldest is, never what one holds, and a
 * caller below local reach gets none. Events that wait are named only once
 * the oldest waits longer than a worker takes: a few that wait are the
 * usual state of a machine in use. A folder that cannot be listed is told in
 * the uncertain stream.
 */

import { foreignDeviceEntries } from "../../store/device-state-scan.ts";
import { clockFilePath } from "../../store/clock-store.ts";
import { configuredStoreLocationFacts } from "../../store/store-location.ts";
import { readSavedClock, StoreClockDamagedError } from "../../store-engine/index.ts";
import type { DoctorFindings, StoreSideCheckContext, StoreSideDoctorCheck } from "./check.ts";
import { withholdsPrivate } from "./store-check.ts";

/** The device-local state directory holds entries keyed by another device id. */
export const STORE_DEVICE_STATE_FOREIGN_CODE = "store-device-state-foreign";

/** The saved clock of this device does not read as a clock. */
export const STORE_CLOCK_DAMAGED_CODE = "store-clock-damaged";

/** The saved clock of this device is there and cannot be read. */
export const STORE_CLOCK_UNREADABLE_CODE = "store-clock-unreadable";

/** Captured session events were given up after their last attempt. */
export const CAPTURE_EVENTS_PARKED_CODE = "capture-events-parked";

/** Captured session events wait longer than a worker needs. */
export const CAPTURE_EVENTS_WAITING_CODE = "capture-events-waiting";

/** The folder of the captured session events is there and cannot be listed. */
export const CAPTURE_EVENTS_UNREADABLE_CODE = "capture-events-unreadable";

/** Entries named per device before the rest are only counted. */
const SAMPLE = 3;

function located(ctx: StoreSideCheckContext): { stateDir: string; device: string } | null {
  try {
    const { deviceStateDir } = configuredStoreLocationFacts(ctx.configPath);
    if (deviceStateDir.scope !== "store" || !deviceStateDir.exists) return null;
    const device = ctx.host.readDeviceId(ctx.configPath);
    return device === null ? null : { stateDir: deviceStateDir.path, device };
  } catch {
    // An unreadable config or store root is the store section's finding.
    return null;
  }
}

/** The finding on this device's own saved clock, or nothing when it reads or is missing. */
function checkClock(where: { stateDir: string; device: string }, out: DoctorFindings): void {
  try {
    readSavedClock(where.stateDir, where.device);
  } catch (err) {
    if (err instanceof StoreClockDamagedError) {
      out.issues.push({
        severity: "error",
        code: STORE_CLOCK_DAMAGED_CODE,
        path: err.path,
        message:
          `the saved clock of this device (${where.device}) is damaged: the file does not read as ` +
          "a clock. Every store write on this machine is refused until it is set again, because a " +
          "new record could order before an earlier one. Run `o2b store clock restore`; it keeps " +
          "the damaged file beside the new one",
      });
      return;
    }
    out.issues.push({
      severity: "error",
      code: STORE_CLOCK_UNREADABLE_CODE,
      path: clockFilePath(where.stateDir, where.device),
      message:
        `the saved clock of this device (${where.device}) cannot be read ` +
        `(${(err as Error).message}). Every store write on this machine is refused until it can. ` +
        "Make the file readable for this account; when that is not possible, put it aside and run " +
        "`o2b store clock restore`",
    });
  }
}

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

/** An age in the largest unit it fills. */
function age(ms: number): string {
  if (ms >= DAY_MS) return `${Math.floor(ms / DAY_MS)} day(s)`;
  if (ms >= HOUR_MS) return `${Math.floor(ms / HOUR_MS)} hour(s)`;
  return `${Math.max(0, Math.floor(ms / 60_000))} minute(s)`;
}

function checkCaptureOutbox(ctx: StoreSideCheckContext, out: DoctorFindings): void {
  if (withholdsPrivate(ctx)) return;
  const outbox = ctx.host.captureOutbox();
  if (outbox === null) return;
  const now = ctx.now.getTime();
  const kept = `${Math.round(outbox.keptMs / DAY_MS)} days`;
  if (outbox.oldestParkedAt !== null) {
    out.issues.push({
      severity: "warning",
      code: CAPTURE_EVENTS_PARKED_CODE,
      path: outbox.parkedDir,
      message:
        `${outbox.parked} session event(s) could not be captured and were set aside, the oldest ` +
        `${age(now - outbox.oldestParkedAt)} ago: what they held may be missing from the brain. The note ` +
        `beside each names the kind of error. They are deleted ${kept} after they were recorded`,
    });
  }
  if (outbox.oldestWaitingAt !== null && now - outbox.oldestWaitingAt > outbox.workerMs) {
    out.issues.push({
      severity: "warning",
      code: CAPTURE_EVENTS_WAITING_CODE,
      path: outbox.dir,
      message:
        `${outbox.waiting} session event(s) wait to be captured, the oldest for ` +
        `${age(now - outbox.oldestWaitingAt)}. They are tried again at each event of a session; ` +
        "when they stay, the store refuses their writes, which its own findings explain, or their " +
        `capture keeps failing. An event that waits longer than ${kept} is dropped and counted as a skipped write`,
    });
  }
}

export const deviceStateCheck: StoreSideDoctorCheck = {
  failSoft: true,
  run(ctx: StoreSideCheckContext, out: DoctorFindings): void {
    try {
      checkCaptureOutbox(ctx, out);
    } catch (err) {
      // A folder that cannot be listed hides no finding on the clock.
      out.uncertain.push({
        code: CAPTURE_EVENTS_UNREADABLE_CODE,
        message:
          `the captured session events of this machine cannot be listed (${(err as Error).message}), ` +
          "so whether any wait or were set aside is not known. Make the folder readable for this account",
      });
    }
    const where = located(ctx);
    if (where === null) return;
    checkClock(where, out);
    const foreign = foreignDeviceEntries(where.stateDir, where.device);
    if (foreign.length === 0) return;
    const listed = foreign
      .map(({ device, entries }) => {
        const more = entries.length > SAMPLE ? ` and ${entries.length - SAMPLE} more` : "";
        return `${device} (${entries.slice(0, SAMPLE).join(", ")}${more})`;
      })
      .join("; ");
    out.issues.push({
      severity: "warning",
      code: STORE_DEVICE_STATE_FOREIGN_CODE,
      path: where.stateDir,
      message:
        `the device-local state directory of this machine (device ${where.device}) holds ` +
        `entries of ${foreign.length} other device(s): ${listed}. This directory must never ` +
        "be synced: it was put in a sync folder, so machines share clocks and locks that must " +
        "stay apart. Remove it (or the state directory above it) from the sync tool's folders, " +
        "sync only the store's partition folders, then delete the other devices' entries here",
    });
  },
};
