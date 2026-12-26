/**
 * What earlier versions of the session capture hook left on this machine:
 * the spool files and locks they kept in the temporary folder, and the
 * queue of context cache requests beside the outbox. Nothing reads them any
 * more. A file is removed by the exact form of its name only, because the
 * temporary folder is shared.
 */

import { lstatSync, readdirSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/** An older version may still run beside this one: what is younger may be in use. */
const LEFTOVER_MIN_AGE_MS = 24 * 60 * 60_000;

/** The outbox file whose time says when this device was looked over last. */
const SWEPT_STAMP = "leftovers.stamp";

/** `o2b-capture-<pid>-<id>.json`, a spooled event, and `o2b-capture-<vault>.lock`. */
const SPOOL_RE = /^o2b-capture-(?:\d+-[0-9a-f]{12}\.json|[0-9a-f]{16}\.lock)$/;

/** The queue of the context cache: one folder a vault, beside the outbox. */
const OLD_QUEUE_DIR = "anticipatory-queue";
const OLD_QUEUE_VAULT_RE = /^[0-9a-f]{16}$/;
const OLD_QUEUE_FILE_RE =
  /^(?:\d{13}-\d+-[0-9a-f]{12}(?:\.a\d+)?\.json(?:\.tmp)?|refresh-worker\.(?:holder|lock|lock-holder))$/;

/** The names in `dir`; none when it cannot be listed. */
function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Remove the folder `dir` when nothing is left in it. */
function removeEmpty(dir: string): void {
  try {
    rmdirSync(dir);
  } catch {
    // Not empty, or not there.
  }
}

/** Remove the files of `dir` that `form` names, are this user's and are old enough. */
function removeOld(dir: string, form: RegExp, now: number): void {
  // Windows names no owner by number.
  const uid = process.getuid?.();
  for (const name of namesIn(dir)) {
    if (!form.test(name)) continue;
    const path = join(dir, name);
    try {
      const file = lstatSync(path);
      if (uid !== undefined && file.uid !== uid) continue;
      if (now - file.mtimeMs <= LEFTOVER_MIN_AGE_MS) continue;
      if (file.isFile()) unlinkSync(path);
      // The lock of that queue was a folder.
      else if (file.isDirectory()) removeEmpty(path);
    } catch {
      // Gone, or held open by the version that wrote it: the next day's look takes it.
    }
  }
}

/** Look this device over, once a day by the stamp in `outbox`. Never throws. */
export function sweepLeftovers(outbox: string, now: number = Date.now()): void {
  const stamp = join(outbox, SWEPT_STAMP);
  try {
    // A stamp from the future (the clock was moved back) holds nothing up.
    if (Math.abs(now - statSync(stamp).mtimeMs) < LEFTOVER_MIN_AGE_MS) return;
  } catch {
    // Never looked over.
  }
  try {
    writeFileSync(stamp, "", { mode: 0o600 });
  } catch {
    // Not marked: the next run looks again.
  }
  removeOld(tmpdir(), SPOOL_RE, now);
  const queue = join(dirname(outbox), OLD_QUEUE_DIR);
  for (const vault of namesIn(queue)) {
    if (!OLD_QUEUE_VAULT_RE.test(vault)) continue;
    removeOld(join(queue, vault), OLD_QUEUE_FILE_RE, now);
    removeEmpty(join(queue, vault));
  }
  removeEmpty(queue);
}
