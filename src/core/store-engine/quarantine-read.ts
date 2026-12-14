/**
 * The reading half of the device-local shard quarantine: which lines of
 * one shard this machine recorded as skipped, and the hash of a line's
 * bytes to match them by. The ledger lies under the explicit stores state
 * directory, one file per store root, and is read as the legacy writer
 * (`src/core/store/shard-quarantine-write.ts`) writes it. A ledger of
 * another version, or one that cannot be read, quarantines nothing, so a
 * line it names stays a gap (fail closed).
 */

import { createHash } from "node:crypto";
import { readFileSync, readSync } from "node:fs";
import { resolve } from "node:path";

import { STORE_LINE_CAP_BYTES } from "../store/constants.ts";
import { isPartition, quarantineLedgerPath } from "./layout.ts";

/** The ledger `version` this engine reads. */
const QUARANTINE_LEDGER_VERSION = 1;

/** The kind of a quarantined line. */
export type QuarantineKind = "corrupt-line" | "blob-pending";

/** What the reader matches a line against: the entry's line hash and kind. */
export interface QuarantinedLine {
  readonly sha256: string;
  readonly kind: QuarantineKind;
}

interface LedgerLine {
  readonly partition: string;
  readonly shard: string;
  readonly offset: number;
  readonly sha256: string;
  readonly kind: QuarantineKind;
}

function isLine(value: unknown): value is LedgerLine {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    isPartition(v["partition"]) &&
    typeof v["shard"] === "string" &&
    typeof v["offset"] === "number" &&
    Number.isSafeInteger(v["offset"]) &&
    typeof v["sha256"] === "string" &&
    (v["kind"] === "corrupt-line" || v["kind"] === "blob-pending") &&
    typeof v["reason"] === "string" &&
    typeof v["quarantined_at"] === "string"
  );
}

function ledgerLines(path: string): LedgerLine[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return [];
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return [];
  const { version, lines } = parsed as { version?: unknown; lines?: unknown };
  if (version !== QUARANTINE_LEDGER_VERSION || !Array.isArray(lines)) return [];
  return lines.filter(isLine);
}

/**
 * The quarantined lines of one shard, offset to line hash and kind.
 * `partitionRoot` is `<store root>/<partition>`; `rel` the shard's
 * partition-relative key. Empty when the ledger names none.
 */
export function quarantinedLines(
  storesStateDir: string,
  partitionRoot: string,
  rel: string,
): ReadonlyMap<number, QuarantinedLine> {
  const partition = resolve(partitionRoot).split(/[\\/]/).pop();
  if (!isPartition(partition)) return new Map();
  const out = new Map<number, QuarantinedLine>();
  const path = quarantineLedgerPath(storesStateDir, resolve(partitionRoot, ".."));
  for (const line of ledgerLines(path)) {
    if (line.partition === partition && line.shard === rel) {
      out.set(line.offset, { sha256: line.sha256, kind: line.kind });
    }
  }
  return out;
}

const HASH_CHUNK_BYTES = 64 * 1024;

/** The longest line a quarantine entry can name: sixty-four times the line cap. */
const QUARANTINE_HASH_CAP_BYTES = 64 * STORE_LINE_CAP_BYTES;

/**
 * The hash of the bytes of the open file `fd` from `offset` through the
 * next newline (or the end of the file), newline included; `null` when the
 * file holds nothing there, cannot be read, or the line runs past the cap.
 */
export function lineSha256AtFd(fd: number, offset: number): string | null {
  try {
    const hash = createHash("sha256");
    const chunk = Buffer.alloc(HASH_CHUNK_BYTES);
    let position = offset;
    let read = 0;
    for (;;) {
      const want = Math.min(chunk.length, QUARANTINE_HASH_CAP_BYTES - read + 1);
      const n = readSync(fd, chunk, 0, want, position);
      if (n === 0) break;
      const end = chunk.subarray(0, n).indexOf(0x0a);
      const take = end === -1 ? n : end + 1;
      if (read + take > QUARANTINE_HASH_CAP_BYTES) return null;
      hash.update(chunk.subarray(0, take));
      read += take;
      if (end !== -1) break;
      position += n;
    }
    return read === 0 ? null : hash.digest("hex");
  } catch {
    return null;
  }
}
