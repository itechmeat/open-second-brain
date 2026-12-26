/**
 * Portable publication of one device-local file: the text goes to a
 * fresh temporary file beside the target, is flushed, and is renamed over
 * the target, so a reader sees the old file or the new one, never a part.
 * The temporary name has the form other walkers of this product already
 * skip (`.<target>.<n>.<ms>.<hex>.tmp`). Used for the verified-prefix
 * memory, whose writes are best effort: a caller that cannot publish only
 * loses time.
 */

import { randomBytes } from "node:crypto";
import { closeSync, fsyncSync, openSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { ensureFolderForOwner, giveNewFile } from "../fs/index.ts";

/** Block the thread for about `ms` (a bounded wait between retries, never a busy spin). */
export function sleepSyncMs(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    return;
  } catch {
    // SharedArrayBuffer unavailable: fall through to the timed spin.
  }
  const until = performance.now() + ms;
  while (performance.now() < until) {
    // Bounded by the deadline above.
  }
}

/** Error codes of a rename refused because a reader still holds the target (Windows). */
const RENAME_RETRY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);

/** How long a Windows rename keeps retrying a sharing refusal. */
const RENAME_RETRY_BUDGET_MS = 2_000;

/**
 * Rename `from` over `to`, retrying a sharing refusal for up to two
 * seconds on Windows only, as the legacy `renameWithRetry` did: POSIX
 * `rename(2)` does not care who holds the target open, so a refusal
 * there is permanent and must not wait.
 */
export function renameOver(from: string, to: string): void {
  if (process.platform !== "win32") {
    renameSync(from, to);
    return;
  }
  // A monotonic clock: a wall clock set back must not stretch the budget.
  const deadline = performance.now() + RENAME_RETRY_BUDGET_MS;
  for (;;) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === undefined || !RENAME_RETRY_CODES.has(code) || performance.now() >= deadline) {
        throw err;
      }
      sleepSyncMs(10);
    }
  }
}

/** Publish `text` at `target` by an atomic rename; throws when it cannot. */
export function publishText(target: string, text: string): void {
  publishTextMode(target, text, 0o600);
}

/** {@link publishText} with the mode of the published file. */
export function publishTextMode(target: string, text: string, mode: number): void {
  const dir = dirname(target);
  ensureFolderForOwner(dir);
  const temp = join(
    dir,
    `.${basename(target)}.0.${Date.now()}.${randomBytes(6).toString("hex")}.tmp`,
  );
  let fd: number | null = null;
  let renamed = false;
  try {
    fd = openSync(temp, "wx", mode);
    giveNewFile(fd, temp, dir);
    const bytes = Buffer.from(text, "utf8");
    let written = 0;
    while (written < bytes.byteLength) {
      written += writeSync(fd, bytes, written, bytes.byteLength - written);
    }
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameOver(temp, target);
    renamed = true;
  } finally {
    if (fd !== null) closeSync(fd);
    if (!renamed) {
      try {
        unlinkSync(temp);
      } catch {
        // The temporary file was never made, or is gone already.
      }
    }
  }
}
