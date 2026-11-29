/**
 * The quiet notice's day state (change task-board, lead ruling on the
 * report of WP12, item 3b, and on the hook fix report of WP20; design
 * D10.1, L4.3): a notice only the board's quiet questions make pending is
 * shown once a UTC day per device, and on a day this state says, the
 * session start does not read the board for its notice.
 *
 * `<device state>/board/quiet-notice-day` of the store holds the UTC date
 * (`YYYY-MM-DD`) and nothing else: no title, identity or count. Device-local,
 * never synced (the per-store device state, never the vault or the store).
 * One form for two days, both meaning "no read of the board for the notice
 * again today":
 *
 *  - the day the local session start hook delivered a notice holding the
 *    quiet questions (`hooks/lib/board-session.ts`);
 *  - the day a read for the notice found this device's board whole with no
 *    quiet question to ask (`pendingDreamDigest` given the hook's source of
 *    the board).
 *
 * It is removed ({@link clearQuietNoticeDay}) wherever a quiet question can
 * open on this device, so one opened later the same day is shown at the
 * next session start: by the board's only writer when it appends a `quiet`
 * proposal or an undo (`write.ts`), and by the leave of the private
 * partition (`partition-leave.ts`). A removal that fails changes nothing
 * else: the question is shown the next day, and the digest and the morning
 * brief carry it meanwhile. A file that cannot be read, or holds anything
 * but today's date, counts as no state, so the board is read (fail open).
 */

import { mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";

import { atomicWriteText } from "../fs-atomic.ts";
import { deviceStateDirFor } from "../store/store-paths.ts";
import { narrowToOwner } from "./scan-ledger.ts";

/** `<device state>/board/quiet-notice-day` of the store `storeId`. */
export function quietNoticeDayPath(storeId: string): string {
  return join(deviceStateDirFor(storeId), "board", "quiet-notice-day");
}

/** The UTC date of `now`, `YYYY-MM-DD`. */
export function utcDayOf(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Whether the day state of the store says the UTC day of `now`; `false` on any failure. */
export function quietNoticeShownToday(storeId: string, now: Date): boolean {
  try {
    return readFileSync(quietNoticeDayPath(storeId), "utf8") === utcDayOf(now);
  } catch {
    return false;
  }
}

/**
 * Keep the UTC day of `now` as the day state of the store `storeId`: the
 * date and nothing else. Whether it was written; never throws.
 */
export function recordQuietNoticeDay(storeId: string, now: Date = new Date()): boolean {
  try {
    const path = quietNoticeDayPath(storeId);
    // 0600 in a `board/` folder of 0700 on POSIX (review of WP14, ruling 10.1).
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") narrowToOwner(dirname(path));
    atomicWriteText(path, utcDayOf(now));
    return true;
  } catch {
    return false;
  }
}

/** Remove the day state of the store `storeId`. Whether none is left; never throws. */
export function clearQuietNoticeDay(storeId: string): boolean {
  try {
    unlinkSync(quietNoticeDayPath(storeId));
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException | null)?.code === "ENOENT";
  }
}
