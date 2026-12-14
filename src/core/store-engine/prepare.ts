/**
 * Record preparation (FORMAT.md, "Order and folds"): any delivered set of
 * verified records becomes one canonical sequence. Exact duplicates
 * collapse by record id, conflicting versions of one id keep one version
 * deterministically, records whose body is a pending blob reference are
 * held out, and the rest sort in fold order (hlc, device, id). The same
 * set gives the same sequence in any delivery order. Pure: no I/O, no
 * clock, no feature fold.
 */

import { canonicalJson } from "../integrity/index.ts";
import { compareRecords, isBlobRef, type StoreRecord } from "./envelope.ts";

/** Native code-unit order, as every engine key sorts. */
function compareKeys(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Two deliveries that share an id but not their content. */
export interface IdConflict {
  readonly id: string;
  /** Number of distinct versions delivered. */
  readonly versions: number;
}

export interface PreparedRecords {
  /** Unique records in fold order. */
  readonly records: ReadonlyArray<StoreRecord>;
  /** Deliveries dropped as exact duplicates of a record already seen. */
  readonly duplicates: number;
  /** Ids delivered with different content; one version was kept deterministically. */
  readonly conflicts: ReadonlyArray<IdConflict>;
  /** Records whose body is a blob that has not arrived (or not verified) yet. */
  readonly pending: ReadonlyArray<StoreRecord>;
}

/**
 * Pick the version of a conflicting id to keep: the smallest in fold
 * order, then by canonical text, so every machine keeps the same one.
 */
function preferVersion(a: StoreRecord, b: StoreRecord): StoreRecord {
  const order = compareRecords(a, b);
  if (order !== 0) return order < 0 ? a : b;
  return canonicalJson(a) <= canonicalJson(b) ? a : b;
}

/** Deduplicate by id, hold out pending bodies, and sort in fold order. */
export function prepareRecords(input: Iterable<StoreRecord>): PreparedRecords {
  const byId = new Map<string, StoreRecord>();
  // Canonical texts of every version delivered, kept only for repeated ids.
  const delivered = new Map<string, Set<string>>();
  let duplicates = 0;
  for (const record of input) {
    const seen = byId.get(record.id);
    if (seen === undefined) {
      byId.set(record.id, record);
      continue;
    }
    let texts = delivered.get(record.id);
    if (texts === undefined) {
      texts = new Set([canonicalJson(seen)]);
      delivered.set(record.id, texts);
    }
    const text = canonicalJson(record);
    if (texts.has(text)) {
      duplicates += 1; // an exact copy of a version already delivered
      continue;
    }
    texts.add(text);
    byId.set(record.id, preferVersion(seen, record));
  }
  const records: StoreRecord[] = [];
  const pending: StoreRecord[] = [];
  for (const record of byId.values()) (isBlobRef(record.body) ? pending : records).push(record);
  records.sort(compareRecords);
  pending.sort(compareRecords);
  const conflicts = [...delivered.entries()]
    .filter(([, texts]) => texts.size > 1)
    .map(([id, texts]) => ({ id, versions: texts.size }))
    .toSorted((a, b) => compareKeys(a.id, b.id));
  return { records, duplicates, conflicts, pending };
}
