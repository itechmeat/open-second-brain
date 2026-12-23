/**
 * Content-addressed blobs of the brain store (design D1, D2).
 *
 * A blob is the canonical JSON of a record body that was too large for a
 * shard line, stored at `<partition>/blobs/<sha[0:2]>/<sha>`, where the
 * name is the sha256 of the content. Blobs are immutable: a blob is
 * created once and never changed. Two processes spilling the same body
 * race for one name, and the loser simply finds the blob already there.
 *
 * Publication lives in the store engine (`src/core/store-engine/`): the
 * content goes to a temp file first (in the device-local state directory
 * when it is on the same filesystem, otherwise beside the blob under a
 * dot-prefixed name), is hard-linked to the final name so the create is
 * exclusive (or created directly where there are no hard links), and a
 * taken name that does not verify is replaced with the one content its
 * name promises. This file keeps the legacy signatures as thin adapters
 * over that one implementation, and the blob reader below.
 *
 * A blob that a record references but that is absent, or whose bytes do
 * not hash to its name, is pending: the reader marks the record's body
 * pending and tries again later.
 */

import { closeSync, fstatSync, readSync } from "node:fs";

import {
  createFileOnce as createFileOnceEngine,
  writeBlob as writeBlobEngine,
} from "../store-engine/index.ts";
import { sha256Hex } from "../integrity/index.ts";
import { STORE_BLOB_MAX_BYTES } from "../store-engine/index.ts";
import { openRegularFileForRead } from "./safe-fs.ts";
import { blobPath } from "./store-paths.ts";

/** Errors of `link(2)` that mean the filesystem cannot hard-link here. */
export const NO_LINK_CODES = new Set([
  "EPERM",
  "ENOTSUP",
  "EOPNOTSUPP",
  "ENOSYS",
  "EXDEV",
  "EMLINK",
]);

export interface WrittenBlob {
  readonly sha: string;
  readonly path: string;
  /** False when the blob was already present (written earlier, or by another process). */
  readonly created: boolean;
}

export interface WriteBlobOptions {
  /**
   * Device-local directory for the temp file. Used when it is on the same
   * filesystem as the store; otherwise the temp file is a dot-prefixed
   * file beside the blob.
   */
  readonly tempDir?: string;
  /**
   * The hard-link call. A seam only so tests can reproduce a filesystem
   * without hard links (FAT, exFAT), which no test host can mount
   * unprivileged; production always uses `fs.linkSync`.
   */
  readonly link?: (existingPath: string, newPath: string) => void;
  /**
   * The rename a repair uses. A seam only so tests can reproduce a Windows
   * sharing violation (a rename over a file another process still holds
   * open), which no POSIX test host can produce; production always uses
   * the engine's `renameOver` (`store-engine/atomic.ts`).
   */
  readonly rename?: (from: string, to: string) => void;
}

/**
 * Create `path` with `bytes` exactly once: a complete temp file hard-linked
 * to the name, or, where the filesystem has no hard links, an exclusive
 * create of the name itself. Returns `false` when the name is already
 * taken; every other error propagates. Shared with the store identity
 * file, which needs the same exclusive create on the same filesystems.
 */
export function createFileOnce(
  path: string,
  bytes: Buffer,
  options: WriteBlobOptions = {},
): boolean {
  return createFileOnceEngine(path, bytes, {
    tempDir: options.tempDir,
    processId: process.pid,
    link: options.link,
    rename: options.rename,
  });
}

/** Store `text` as a blob in the partition at `partitionRoot`. */
export function writeBlob(
  partitionRoot: string,
  text: string,
  options: WriteBlobOptions = {},
): WrittenBlob {
  return writeBlobEngine(partitionRoot, text, {
    tempDir: options.tempDir,
    processId: process.pid,
    link: options.link,
    rename: options.rename,
  });
}

/** Outcome of {@link readBlob}. */
export type BlobRead =
  | { readonly status: "ok"; readonly text: string }
  | { readonly status: "missing" }
  | { readonly status: "mismatch" };

/**
 * Read and verify blob `sha`: its bytes must hash to its name. The file is
 * sized before it is read: one that is not a regular file, is larger than
 * {@link STORE_BLOB_MAX_BYTES}, or is not the `bytes` long the reference
 * promises is a mismatch and is never read into memory.
 */
export function readBlob(partitionRoot: string, sha: string, bytes?: number): BlobRead {
  const path = blobPath(partitionRoot, sha);
  let fd: number;
  try {
    // Only a regular file is opened: a symlink or a FIFO a peer planted
    // under a blob name is never followed or blocked on.
    // A blob folder that is a link is refused too.
    const opened = openRegularFileForRead(path, partitionRoot);
    if (opened === null) return { status: "mismatch" };
    fd = opened;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { status: "missing" };
    throw err;
  }
  try {
    const stat = fstatSync(fd);
    if (stat.size > STORE_BLOB_MAX_BYTES) return { status: "mismatch" };
    if (bytes !== undefined && stat.size !== bytes) return { status: "mismatch" };
    const content = Buffer.alloc(stat.size);
    let read = 0;
    while (read < content.length) {
      const n = readSync(fd, content, read, content.length - read, read);
      if (n === 0) break;
      read += n;
    }
    const got = content.subarray(0, read);
    if (sha256Hex(got) !== sha) return { status: "mismatch" };
    return { status: "ok", text: got.toString("utf8") };
  } finally {
    closeSync(fd);
  }
}
