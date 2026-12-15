/**
 * Content-addressed blob publication of the engine (FORMAT.md, "Blobs"):
 * a blob is created once, complete before any line names it, through a
 * temporary file hard-linked to its final name (an exclusive create where
 * the filesystem has no hard links). A taken name that does not verify is
 * replaced with the one content its name promises. The legacy
 * `src/core/store/blobs.ts` adapters delegate here, so every caller
 * writes the same names under the same shard locks through this one
 * implementation.
 */

import {
  closeSync,
  fstatSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import { sha256Hex } from "../integrity/index.ts";
import { BLOB_TEMP_PREFIX } from "../store/constants.ts";
import { renameOver, sleepSyncMs } from "./atomic.ts";
import { blobPath } from "./layout.ts";
import { openRegularFileForRead } from "./safe-fs.ts";
import { ensureStoreDir, STORE_DIR_MODE, STORE_FILE_MODE } from "./write-fs.ts";

/** Errors of `link(2)` that mean the filesystem cannot hard-link here. */
const NO_LINK_CODES = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EXDEV", "EMLINK"]);

/** Errors of a rename over a file that another process still holds open (Windows). */
const STILL_OPEN_CODES = new Set(["EPERM", "EBUSY"]);

/** How long a taken name that does not verify may still be in the middle of a write. */
const VERIFY_ATTEMPTS = 5;
const VERIFY_SLEEP_MS = 20;

function errnoCode(err: unknown): string | undefined {
  return (err as NodeJS.ErrnoException | null)?.code;
}

function sameFilesystem(a: string, b: string): boolean {
  try {
    return statSync(a).dev === statSync(b).dev;
  } catch {
    return false;
  }
}

function writeAll(fd: number, bytes: Buffer): void {
  let written = 0;
  while (written < bytes.length) written += writeSync(fd, bytes, written, bytes.length - written);
  fsyncSync(fd);
}

/** Create `path` with `bytes`, failing with EEXIST when the name is taken. */
function createExclusive(path: string, bytes: Buffer): void {
  const fd = openSync(path, "wx", STORE_FILE_MODE);
  try {
    writeAll(fd, bytes);
  } finally {
    closeSync(fd);
  }
}

function tempPathFor(target: string, tempDir: string | undefined, processId: number): string {
  const unique = `${processId}.${Date.now()}.${Math.random().toString(16).slice(2)}`;
  const blobDir = dirname(target);
  if (tempDir !== undefined) {
    try {
      mkdirSync(tempDir, { recursive: true });
      if (sameFilesystem(tempDir, blobDir)) return join(tempDir, `${basename(target)}.${unique}`);
    } catch {
      // An unusable device-local directory falls back to the blob directory.
    }
  }
  return join(blobDir, `${BLOB_TEMP_PREFIX}${basename(target)}.${unique}`);
}

/** Whether `path` hashes to `sha` within `attempts` reads, sleeping between them. */
function verifies(
  path: string,
  sha: string,
  size: number,
  attempts: number,
  sleepMs: number,
): boolean {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const fd = openRegularFileForRead(path);
      if (fd !== null) {
        try {
          if (fstatSync(fd).size === size && sha256Hex(readFileSync(fd)) === sha) return true;
        } finally {
          closeSync(fd);
        }
      }
    } catch (err) {
      if (errnoCode(err) !== "ENOENT") throw err;
    }
    if (attempt < attempts - 1) sleepSyncMs(sleepMs);
  }
  return false;
}

function settleExisting(
  path: string,
  sha: string,
  bytes: Buffer,
  tempDir: string | undefined,
  processId: number,
  rename: (from: string, to: string) => void,
): void {
  if (verifies(path, sha, bytes.length, VERIFY_ATTEMPTS, VERIFY_SLEEP_MS)) return;
  const repair = tempPathFor(path, tempDir, processId);
  try {
    createExclusive(repair, bytes);
    try {
      rename(repair, path);
    } catch (err) {
      const code = errnoCode(err);
      if (code === undefined || !STILL_OPEN_CODES.has(code)) throw err;
      if (!verifies(path, sha, bytes.length, VERIFY_ATTEMPTS, VERIFY_SLEEP_MS * 10)) throw err;
    }
  } finally {
    try {
      unlinkSync(repair);
    } catch {
      // renamed into place, or never created
    }
  }
  if (!verifies(path, sha, bytes.length, 1, 0)) {
    throw new Error(
      `blob ${path} does not hold the content its name promises, even after a rewrite`,
    );
  }
}

/** Options of the one blob publication: where temps go, whose name they carry, and the test seams. */
export interface WriteBlobOptions {
  readonly tempDir?: string;
  readonly processId: number;
  /** The hard-link call; a seam only so tests can stand for a filesystem without hard links. */
  readonly link?: (existingPath: string, newPath: string) => void;
  /** The repair rename; a seam only so tests can stand for a Windows sharing refusal. */
  readonly rename?: (from: string, to: string) => void;
}

/** What a blob publication left behind. */
export interface WrittenBlob {
  readonly sha: string;
  readonly path: string;
  /** False when the blob was already present (written earlier, or by another process). */
  readonly created: boolean;
}

/**
 * Create `path` with `bytes` exactly once. Returns `false` when the name
 * is already taken; every other error propagates. Shared with the store
 * identity file.
 */
export function createFileOnce(path: string, bytes: Buffer, options: WriteBlobOptions): boolean {
  const link = options.link ?? linkSync;
  mkdirSync(dirname(path), { recursive: true, mode: STORE_DIR_MODE });
  const temp = tempPathFor(path, options.tempDir, options.processId);
  try {
    createExclusive(temp, bytes);
    try {
      link(temp, path);
      return true;
    } catch (err) {
      const code = errnoCode(err);
      if (code === "EEXIST") return false;
      if (code === undefined || !NO_LINK_CODES.has(code)) throw err;
    }
  } finally {
    try {
      unlinkSync(temp);
    } catch {
      // never created, or already gone
    }
  }
  try {
    createExclusive(path, bytes);
    return true;
  } catch (err) {
    if (errnoCode(err) !== "EEXIST") throw err;
    return false;
  }
}

/** Store `text` as a blob in the partition at `partitionRoot`. */
export function writeBlob(
  partitionRoot: string,
  text: string,
  options: WriteBlobOptions,
): WrittenBlob {
  const sha = sha256Hex(text);
  const path = blobPath(partitionRoot, sha);
  const bytes = Buffer.from(text, "utf8");
  ensureStoreDir(partitionRoot, dirname(path));
  if (createFileOnce(path, bytes, options)) return { sha, path, created: true };
  settleExisting(
    path,
    sha,
    bytes,
    options.tempDir,
    options.processId,
    options.rename ?? renameOver,
  );
  return { sha, path, created: false };
}
