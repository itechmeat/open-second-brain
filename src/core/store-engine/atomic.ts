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
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

/** Publish `text` at `target` by an atomic rename; throws when it cannot. */
export function publishText(target: string, text: string): void {
  const dir = dirname(target);
  mkdirSync(dir, { recursive: true });
  const temp = join(
    dir,
    `.${basename(target)}.0.${Date.now()}.${randomBytes(6).toString("hex")}.tmp`,
  );
  let fd: number | null = null;
  let renamed = false;
  try {
    fd = openSync(temp, "wx", 0o600);
    const bytes = Buffer.from(text, "utf8");
    let written = 0;
    while (written < bytes.byteLength) {
      written += writeSync(fd, bytes, written, bytes.byteLength - written);
    }
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(temp, target);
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
