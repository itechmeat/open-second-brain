/**
 * Reading the body a blob reference points at (FORMAT.md, "Blobs"). A
 * blob is named by the sha256 of its bytes, so one that is absent or does
 * not hash to its name may still be delivered and stays pending, while one
 * that hashes to its name and still is no record body can never change.
 */

import { closeSync, fstatSync, readSync } from "node:fs";

import { sha256Hex } from "../integrity/index.ts";
import { BLOB_REF_KEY, STORE_BLOB_MAX_BYTES } from "../store/constants.ts";
import { BODY_TOO_DEEP_REASON, bodyChecksum, bodyTooDeep, type RecordBody } from "./envelope.ts";
import { blobPath } from "./layout.ts";
import { openRegularFileForRead } from "./safe-fs.ts";

type BlobRead =
  | { readonly status: "ok"; readonly text: string }
  | { readonly status: "missing" }
  | { readonly status: "mismatch" };

function readBlob(partitionRoot: string, sha: string, bytes?: number): BlobRead {
  const path = blobPath(partitionRoot, sha);
  let fd: number;
  try {
    // Only a regular file is opened; a blob folder that is a link is refused too.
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

/** Outcome of {@link readBlobBody}. */
export type BlobBodyRead =
  | { readonly status: "ok"; readonly body: RecordBody }
  | { readonly status: "pending" }
  | { readonly status: "invalid"; readonly reason: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The body a blob reference points at: blob `sum` in the partition at
 * `partitionRoot`, parsed and checked to be the canonical JSON of a plain
 * object whose checksum is `sum`. Never throws for what the blob holds.
 */
export function readBlobBody(partitionRoot: string, sum: string, bytes?: number): BlobBodyRead {
  const blob = readBlob(partitionRoot, sum, bytes);
  if (blob.status !== "ok") return { status: "pending" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(blob.text);
  } catch {
    return { status: "invalid", reason: `blob ${sum} is not valid JSON` };
  }
  if (!isPlainObject(parsed) || BLOB_REF_KEY in parsed) {
    return { status: "invalid", reason: `blob ${sum} does not hold a record body (a JSON object)` };
  }
  // Before the checksum: its canonical JSON walks the body recursively.
  if (bodyTooDeep(parsed))
    return { status: "invalid", reason: `blob ${sum}: ${BODY_TOO_DEEP_REASON}` };
  if (bodyChecksum(parsed) !== sum) {
    return { status: "invalid", reason: `blob ${sum} does not hold the canonical JSON of a body` };
  }
  return { status: "ok", body: parsed };
}
