/**
 * The shard scan of the engine (FORMAT.md, "Reading"): one shard from a
 * byte offset, every line parsed and verified, each record handed on in
 * file order as its line is read, and the diagnostics a doctor reports.
 *
 *  - An incomplete last line, or a last line that fails verification, is
 *    not consumed: `nextOffset` stops before it, so the next read retries
 *    it once the sync tool has delivered the rest.
 *  - A middle line that fails verification is skipped and reported; one
 *    that is a record cut short by a crash is marked torn.
 *  - A record of an unknown format version is skipped and reported.
 *  - A `compacted` record is returned like any other and its shard lists
 *    are collected, so a caller can tell a replaced shard from a lost one.
 *  - A blob body is read when the partition is known and the blob verifies;
 *    otherwise the record is returned with its body pending.
 *  - A record whose device is not the device folder of its shard is
 *    skipped and reported as a corrupt line.
 *
 * The scan reads in bounded chunks and keeps no record. It raises no clock
 * floor, records nothing and writes nothing but what the chosen prefix
 * trust may remember; the callers decide that.
 */

import { closeSync, fstatSync, readSync } from "node:fs";
import { basename, dirname, relative } from "node:path";

import {
  BLOB_REF_BYTES_KEY,
  BLOB_REF_KEY,
  COMPACTED_KIND,
  STORE_LINE_CAP_BYTES,
} from "./layout.ts";
import { readBlobBody } from "./blob-read.ts";
import { isBlobRef, verifyEnvelope, type RecordBody, type StoreRecord } from "./envelope.ts";
import { isValidDeviceId } from "./ids.ts";
import { isShardFileName } from "./layout.ts";
import { VERIFIED_PREFIXES_BLOCK_BYTES } from "./prefix-format.ts";
import { prefixTrustFor, type TrustRequest } from "./prefix-trust.ts";
import { lineSha256AtFd, quarantinedLines, type QuarantineKind } from "./quarantine-read.ts";
import { openRegularFileForRead } from "./safe-fs.ts";
import { isTornObjectPrefix } from "./torn-line.ts";
import type { PassOverLine } from "./types.ts";

/** Where a returned record's body came from. */
export type BodyState = "inline" | "blob" | "pending";

export interface ReadRecord {
  /** The record; for a pending blob its body is still the blob reference. */
  readonly record: StoreRecord;
  readonly bodyState: BodyState;
  /** Byte offset of the line in the shard. */
  readonly offset: number;
  /** Byte length of the line, newline included. */
  readonly length: number;
  /**
   * A pending record whose line this machine quarantined (offset and line
   * hash both match, `shard-quarantine.ts`): still left out of every read,
   * but no gap.
   */
  readonly quarantined?: true;
}

export type ShardDiagnosticKind =
  | "corrupt-line"
  | "unknown-version"
  | "offset-past-end"
  | "not-a-file";

export interface ShardDiagnostic {
  readonly kind: ShardDiagnosticKind;
  /** Byte offset of the line concerned (or the requested offset). */
  readonly offset: number;
  readonly reason: string;
  /**
   * A `corrupt-line` that is a record line cut short by a crash and closed
   * by the device's next append (`torn-line.ts`): never a record any
   * machine read, so it hides nothing.
   */
  readonly torn?: true;
  /**
   * A non-torn `corrupt-line` whose line this machine quarantined (offset
   * and line hash both match, `shard-quarantine.ts`): no gap.
   */
  readonly quarantined?: true;
}

/** One compaction a shard announced: partition-relative shard paths. */
export interface Compaction {
  readonly id: string;
  readonly replaces: ReadonlyArray<string>;
  readonly into: ReadonlyArray<string>;
}

export interface ShardRead {
  readonly records: ReadonlyArray<ReadRecord>;
  readonly diagnostics: ReadonlyArray<ShardDiagnostic>;
  readonly compactions: ReadonlyArray<Compaction>;
  /** First byte not consumed: where the next read of this shard resumes. */
  readonly nextOffset: number;
  /** Bytes after `nextOffset` held back for a retry (an incomplete or unverified last line). */
  readonly pendingTailBytes: number;
  /** Size of the shard when it was read. */
  readonly size: number;
}

const NEWLINE = 0x0a;

/** Bytes read from a shard per call: the block the verified-prefix trust is hashed by. */
const READ_CHUNK_BYTES = VERIFIED_PREFIXES_BLOCK_BYTES;

function isPaths(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0);
}

function asCompaction(record: StoreRecord): Compaction | null {
  const { replaces, into } = record.body as { replaces?: unknown; into?: unknown };
  if (!isPaths(replaces) || !isPaths(into)) return null;
  return { id: record.id, replaces, into };
}

/** What one scan is asked: the range, the partition and state for marks and trust. */
export interface ScanOptions {
  readonly offset?: number;
  readonly until?: number;
  readonly partitionRoot?: string;
  readonly storesStateDir?: string;
  /** The memory and mode a whole read may trust; none trusts nothing. */
  readonly trust?: Pick<TrustRequest, "state" | "mode" | "keeps">;
  /** The trusted lines the caller drops unseen; without trust it is never asked. */
  readonly passOver?: PassOverLine;
}

function resolveBody(
  record: StoreRecord,
  partitionRoot: string | undefined,
): "inline" | "pending" | { readonly body: RecordBody } | { readonly invalid: string } {
  if (!isBlobRef(record.body)) return "inline";
  if (partitionRoot === undefined) return "pending";
  const read = readBlobBody(
    partitionRoot,
    record.body[BLOB_REF_KEY] as string,
    record.body[BLOB_REF_BYTES_KEY] as number,
  );
  if (read.status === "ok") return { body: read.body };
  if (read.status === "invalid") return { invalid: read.reason };
  return "pending";
}

/**
 * The device a shard path belongs to: its parent directory, when the path
 * has the shard shape (`<device>/<YYYY-MM>[.<suffix>].jsonl`). `null` for
 * any other path, which is then not checked.
 */
function shardDeviceOf(path: string): string | null {
  if (!isShardFileName(basename(path))) return null;
  const device = basename(dirname(path));
  return isValidDeviceId(device) ? device : null;
}

/** What one complete line turned out to be. */
type LineOutcome =
  | { readonly kind: "record"; readonly record: ReadRecord; readonly compaction: Compaction | null }
  | { readonly kind: "skip" }
  | { readonly kind: "diagnostic"; readonly diagnostic: ShardDiagnostic }
  | { readonly kind: "hold" };

function readLine(
  text: string,
  lineOffset: number,
  length: number,
  isLast: boolean,
  shardDevice: string | null,
  partitionRoot: string | undefined,
  trusted: boolean,
): LineOutcome {
  if (text.trim() === "") return { kind: "skip" };
  let check: ReturnType<typeof verifyEnvelope>;
  let notJson = false;
  try {
    // A line of a prefix this machine verified before and that is unchanged
    // since (`verified-prefixes.ts`) skips only the envelope check.
    const value: unknown = JSON.parse(text);
    check = trusted ? { ok: true, record: value as StoreRecord } : verifyEnvelope(value);
  } catch {
    notJson = true;
    check = { ok: false, reason: "line is not valid JSON" };
  }
  const corrupt = (reason: string): LineOutcome => ({
    kind: "diagnostic",
    diagnostic: { kind: "corrupt-line", offset: lineOffset, reason },
  });
  if (notJson && !isLast && isTornObjectPrefix(text)) {
    return {
      kind: "diagnostic",
      diagnostic: {
        kind: "corrupt-line",
        offset: lineOffset,
        reason: "line is a record cut short by a crash (a torn write)",
        torn: true,
      },
    };
  }
  if (!check.ok) {
    if (check.unknownVersion !== undefined) {
      return {
        kind: "diagnostic",
        diagnostic: { kind: "unknown-version", offset: lineOffset, reason: check.reason },
      };
    }
    // An unverified last line may still be arriving: retry it later.
    return isLast ? { kind: "hold" } : corrupt(check.reason);
  }
  let record = check.record;
  if (shardDevice !== null && record.device !== shardDevice) {
    return corrupt(
      `record device "${record.device}" is not the device "${shardDevice}" whose shard it is in`,
    );
  }
  const body = resolveBody(record, partitionRoot);
  let bodyState: BodyState;
  if (typeof body === "string") bodyState = body;
  else if ("invalid" in body) return corrupt(body.invalid);
  else {
    record = { ...record, body: body.body };
    bodyState = "blob";
  }
  const compaction =
    record.kind === COMPACTED_KIND && bodyState !== "pending" ? asCompaction(record) : null;
  return { kind: "record", record: { record, bodyState, offset: lineOffset, length }, compaction };
}

/**
 * The quarantine marks of one shard read (`shard-quarantine.ts`): only on
 * a match of both the offset and the hash of the line's bytes with one
 * ledger entry of the matching kind, never on the shard or the offset
 * alone. A `corrupt-line` entry marks only a corrupt line, a
 * `blob-pending` entry only a pending record, and a pending record of a
 * `settings` shard is never marked. The hash is taken from `fd`, the
 * descriptor the read parsed, so the bytes hashed are the bytes judged. A
 * torn line needs no mark and a newer-format line is never marked.
 */
function quarantineMarks(
  fd: number,
  path: string,
  partitionRoot: string | undefined,
  storesStateDir: string | undefined,
): {
  readonly record: (r: ReadRecord) => ReadRecord;
  readonly diagnostics: (all: ShardDiagnostic[]) => ShardDiagnostic[];
} {
  const none = { record: (r: ReadRecord) => r, diagnostics: (all: ShardDiagnostic[]) => all };
  if (partitionRoot === undefined || storesStateDir === undefined) return none;
  const rel = relative(partitionRoot, path).split("\\").join("/");
  const ledger = quarantinedLines(storesStateDir, partitionRoot, rel);
  if (ledger.size === 0) return none;
  const settings = rel.split("/")[0] === "settings";
  const matches = (offset: number, kind: QuarantineKind): boolean => {
    const entry = ledger.get(offset);
    return (
      entry !== undefined && entry.kind === kind && lineSha256AtFd(fd, offset) === entry.sha256
    );
  };
  return {
    record: (r) =>
      r.bodyState === "pending" && !settings && matches(r.offset, "blob-pending")
        ? { ...r, quarantined: true }
        : r,
    diagnostics: (all) =>
      all.map((d) =>
        d.kind === "corrupt-line" && d.torn !== true && matches(d.offset, "corrupt-line")
          ? { ...d, quarantined: true }
          : d,
      ),
  };
}

/** What a streamed read of one shard ({@link scanShard}) saw, without its records. */
export interface ShardScan {
  readonly diagnostics: ReadonlyArray<ShardDiagnostic>;
  readonly compactions: ReadonlyArray<Compaction>;
  /** First byte not consumed: where the next read of this shard resumes. */
  readonly nextOffset: number;
  /** Bytes after `nextOffset` held back for a retry (an incomplete or unverified last line). */
  readonly pendingTailBytes: number;
  /** Size of the shard when it was read. */
  readonly size: number;
  /** Records handed on, pending ones included. */
  readonly records: number;
  /** Records handed on whose body is a blob not arrived, and whose line is not quarantined. */
  readonly pending: number;
}

/** Read and verify the shard at `path` from `options.offset`, handing each record on. */
export function scanFile(
  path: string,
  options: ScanOptions,
  onRecord: (record: ReadRecord) => void,
): ShardScan {
  const start = options.offset ?? 0;
  const diagnostics: ShardDiagnostic[] = [];
  const compactions: Compaction[] = [];
  let handed = 0;
  let pending = 0;
  const shardDevice = shardDeviceOf(path);
  // The same guard as a blob read: a symlink or a FIFO a sync peer swaps
  // in under the name after the listing is never followed or blocked on.
  // With the partition known, a shard reached through a linked folder
  // below it is refused the same way.
  const fd = openRegularFileForRead(path, options.partitionRoot);
  if (fd === null) {
    diagnostics.push({
      kind: "not-a-file",
      offset: start,
      reason:
        "the shard is not a regular file (a symbolic link or a special file) or is reached " +
        "through a linked folder inside the partition; it is not read",
    });
    // Nothing was read past `start`, so the size says the same as the offset.
    return {
      diagnostics,
      compactions,
      nextOffset: start,
      pendingTailBytes: 0,
      size: start,
      records: 0,
      pending: 0,
    };
  }
  try {
    const fileSize = fstatSync(fd).size;
    const size = options.until === undefined ? fileSize : Math.min(fileSize, options.until);
    if (start > size) {
      diagnostics.push({
        kind: "offset-past-end",
        offset: start,
        reason: `offset ${start} is past the end of the shard (${size} bytes); the shard was truncated or replaced`,
      });
      return {
        diagnostics,
        compactions,
        nextOffset: start,
        pendingTailBytes: 0,
        size,
        records: 0,
        pending: 0,
      };
    }
    const marks = quarantineMarks(fd, path, options.partitionRoot, options.storesStateDir);
    // A whole read of a store shard may trust what this machine verified
    // before, when the caller chose a trust mode for it.
    const trust =
      start === 0 &&
      options.until === undefined &&
      options.partitionRoot !== undefined &&
      options.trust !== undefined
        ? prefixTrustFor({
            ...options.trust,
            fd,
            path,
            partitionRoot: options.partitionRoot,
            storesStateDir: options.storesStateDir,
          })
        : null;
    const chunk = Buffer.alloc(Math.min(READ_CHUNK_BYTES, Math.max(size - start, 1)));
    /** First byte not consumed. */
    let consumed = start;
    /** File offset just past the bytes read so far. */
    let position = start;
    /** Bytes of the current line read so far (its start is `consumed`). */
    let carry: Buffer[] = [];
    let carried = 0;
    /** Inside a run longer than the cap: discard up to the next newline. */
    let oversized = false;
    const overlong = (): void => {
      diagnostics.push({
        kind: "corrupt-line",
        offset: consumed,
        reason: `line is longer than the ${STORE_LINE_CAP_BYTES}-byte line-size cap`,
      });
    };
    let held = false;
    while (!held && position < size) {
      const n = readSync(fd, chunk, 0, Math.min(chunk.length, size - position), position);
      if (n === 0) break;
      const base = position;
      // The proof of the prefix is taken over these very bytes, before any
      // line of them is parsed (`verified-prefixes.ts`).
      trust?.feed(base, chunk.subarray(0, n));
      position += n;
      let cursor = 0;
      while (cursor < n) {
        const end = chunk.subarray(0, n).indexOf(NEWLINE, cursor);
        if (end === -1) {
          if (!oversized) {
            carry.push(Buffer.from(chunk.subarray(cursor, n)));
            carried += n - cursor;
            if (carried >= STORE_LINE_CAP_BYTES) {
              oversized = true;
              carry = [];
              carried = 0;
            }
          }
          break;
        }
        const lineEnd = base + end + 1;
        if (oversized) {
          overlong();
          oversized = false;
        } else if (carried + (end - cursor) + 1 > STORE_LINE_CAP_BYTES) {
          overlong();
        } else {
          carry.push(chunk.subarray(cursor, end));
          const text = Buffer.concat(carry).toString("utf8");
          const trusted = trust !== null && lineEnd <= trust.confirmedUntil();
          trust?.count(trusted);
          if (trusted && options.passOver?.(text, shardDevice) === true) {
            carry = [];
            carried = 0;
            consumed = lineEnd;
            cursor = end + 1;
            continue;
          }
          const outcome = readLine(
            text,
            consumed,
            lineEnd - consumed,
            lineEnd === size,
            shardDevice,
            options.partitionRoot,
            trusted,
          );
          if (outcome.kind === "hold") {
            held = true;
            break;
          }
          if (outcome.kind === "diagnostic") diagnostics.push(outcome.diagnostic);
          if (outcome.kind === "record") {
            if (outcome.compaction !== null) compactions.push(outcome.compaction);
            const record = marks.record(outcome.record);
            handed += 1;
            if (record.bodyState === "pending" && record.quarantined !== true) pending += 1;
            onRecord(record);
          }
        }
        carry = [];
        carried = 0;
        consumed = lineEnd;
        cursor = end + 1;
      }
    }
    // A run past the cap that reaches the end of the shard is no record
    // either; holding it back would re-read it on every pass.
    if (!held && oversized) {
      overlong();
      consumed = position;
    }
    trust?.finish({ clean: diagnostics.length === 0, nextOffset: consumed, size });
    return {
      diagnostics: marks.diagnostics(diagnostics),
      compactions,
      nextOffset: consumed,
      pendingTailBytes: size - consumed,
      size,
      records: handed,
      pending,
    };
  } finally {
    closeSync(fd);
  }
}
