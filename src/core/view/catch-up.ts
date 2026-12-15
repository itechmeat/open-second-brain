/**
 * Catch-up for the human view: read every partition this machine holds,
 * once per pass, and raise the local clock past everything read (the
 * receive rule, design D3), so a record the writer writes in answer (a
 * release, a render, an ingested edit) folds after what it answers.
 *
 * The view renders from the `shared` partition only (see `pages.ts`); the
 * `private` records are read so the merge base, the replaced versions of a
 * page and the edits already ingested are found wherever their write put
 * them. The shared reads live in `core/store/catch-up.ts`; this module
 * keeps its exports by name and the whole-pass read.
 */

import type { StorePartition } from "../store/constants.ts";
import { compareRecords, type StoreRecord } from "../store/envelope.ts";
import { prepareRecords } from "../store/fold.ts";
import { observeClock } from "../store/clock-store.ts";
import { parseHlc } from "../store/hlc.ts";
import {
  forEachPartitionRecord,
  readPartition,
  type UnreadableShard,
} from "../store/state-digest.ts";
import type { StoreHandle } from "../store/store-open.ts";
import { partitionDir } from "../store/store-paths.ts";
import type { ViewCatchUp } from "../store/catch-up.ts";

export {
  catchUpSettings,
  catchUpWhere,
  catchUpWhereKept,
  partitionRecords,
  withoutQuarantinedRead,
} from "../store/catch-up.ts";
export type { CatchUpTails, ViewCatchUp } from "../store/catch-up.ts";

/** Read the held partitions and observe their newest clock. */
export function catchUp(store: StoreHandle, now?: () => number): ViewCatchUp {
  const records = new Map<StorePartition, ReadonlyArray<StoreRecord>>();
  const unreadable: Array<UnreadableShard & { partition: StorePartition }> = [];
  let newest: StoreRecord | undefined;
  for (const partition of store.partitions) {
    const shards = readPartition(partitionDir(store.root, partition), {
      onUnreadable: (shard) => unreadable.push({ ...shard, partition }),
    });
    const prepared = prepareRecords(shards.flatMap((shard) => shard.records)).records;
    records.set(partition, prepared);
    const last = prepared.at(-1);
    if (last !== undefined && (newest === undefined || compareRecords(last, newest) > 0)) {
      newest = last;
    }
  }
  if (newest !== undefined) {
    observeClock(store.deviceStateDir, store.device, parseHlc(newest.hlc)!, now);
  }
  return { records, unreadable };
}

/** Every record read, all partitions together, in fold order. */
export function allRecords(read: ViewCatchUp): StoreRecord[] {
  return [...read.records.values()].flat().toSorted(compareRecords);
}

/**
 * `read` with one record this device just wrote added, so a pass need not
 * read the whole store again to see its own render record.
 */
export function withOwnRecord(
  read: ViewCatchUp,
  partition: StorePartition,
  record: StoreRecord,
): ViewCatchUp {
  const records = new Map(read.records);
  records.set(partition, [...(records.get(partition) ?? []), record]);
  return {
    records,
    unreadable: read.unreadable,
    ...(read.pendingKinds !== undefined ? { pendingKinds: read.pendingKinds } : {}),
  };
}
