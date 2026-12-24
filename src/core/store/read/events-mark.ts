/**
 * Where the `events` stream of a store stood at a moment, and whether a
 * record about a preference arrived since: what proves that an entry a
 * caller read earlier is still current for that preference, at the cost
 * of what arrived, not of the stream.
 *
 * The mark is taken before the read it vouches for, so a record that lands
 * between the two is seen as arrived since, and checked rather than missed.
 * Only a `false` is a proof. Anything the check cannot see through answers
 * `null`, never `false`: a partition held now that the mark did not hold
 * (or one held then and gone now), a shard listed now that the mark did not
 * list, a shard replaced or shorter, one that cannot be read, a gap in
 * what was appended, and a record appended since whose body has not
 * arrived (its body may name the preference, quarantined or not).
 */

import { lstatSync } from "node:fs";

import { sameDevIno } from "../../fs/index.ts";
import type { StorePartition } from "../../store-engine/index.ts";
import { readShard, shardReadGap } from "../reader.ts";
import { listShards } from "../shard-list.ts";
import { inspectStore } from "../store-open.ts";
import { partitionDir } from "../../store-engine/index.ts";

const EVENTS = { stream: "events" } as const;

/** Each `events` shard of a store as it was at a moment: its identity and the bytes it held. */
export interface EventsMark {
  readonly root: string;
  /** The partitions the store held then, sorted. */
  readonly partitions: ReadonlyArray<StorePartition>;
  readonly shards: ReadonlyArray<{
    readonly path: string;
    readonly partitionRoot: string;
    /** Device and inode as `bigint` (`fs-identity.ts`), and the size the mark saw; null: not statable then. */
    readonly stamp: { readonly ino: bigint; readonly dev: bigint; readonly size: bigint } | null;
  }>;
}

/** Where the `events` stream of the store at `store.root`, with the partitions it holds, stands now. */
export function markEvents(store: {
  readonly root: string;
  readonly partitions: ReadonlySet<StorePartition> | ReadonlyArray<StorePartition>;
}): EventsMark {
  const partitions = [...store.partitions].toSorted();
  const shards: Array<EventsMark["shards"][number]> = [];
  for (const partition of partitions) {
    const partitionRoot = partitionDir(store.root, partition);
    let listed: ReturnType<typeof listShards>;
    try {
      listed = listShards(partitionRoot, EVENTS);
    } catch {
      // Unlistable then: a shard path no listing matches, so the check
      // can never prove anything against this mark.
      shards.push({ path: `${partitionRoot}\0unlisted`, partitionRoot, stamp: null });
      continue;
    }
    for (const shard of listed) {
      try {
        const st = lstatSync(shard.path, { bigint: true });
        shards.push({
          path: shard.path,
          partitionRoot,
          stamp: { ino: st.ino, dev: st.dev, size: st.size },
        });
      } catch {
        shards.push({ path: shard.path, partitionRoot, stamp: null });
      }
    }
  }
  return { root: store.root, partitions, shards };
}

/**
 * Whether a record about any preference of `ids` (a set, a removal, a
 * state, evidence) was appended to the `events` stream since `mark`.
 * `false` only when proven; `null` when it cannot tell (see the module
 * comment): the caller then reads the store afresh.
 */
export function preferencesTouchedSince(
  mark: EventsMark,
  ids: ReadonlySet<string>,
): boolean | null {
  // The partitions the store holds now: one that arrived since (a sync
  // delivering `private`) holds records the mark never covered.
  let partitions: ReadonlyArray<StorePartition>;
  try {
    const now = inspectStore(mark.root);
    if (now === null || now.root !== mark.root) return null;
    partitions = [...now.partitions].toSorted();
  } catch {
    return null;
  }
  if (partitions.join(",") !== mark.partitions.join(",")) return null;
  const known = new Set(mark.shards.map((s) => s.path));
  for (const partition of partitions) {
    try {
      for (const shard of listShards(partitionDir(mark.root, partition), EVENTS)) {
        if (!known.has(shard.path)) return null;
      }
    } catch {
      return null;
    }
  }
  for (const shard of mark.shards) {
    if (shard.stamp === null) return null;
    let read: ReturnType<typeof readShard>;
    try {
      const st = lstatSync(shard.path, { bigint: true });
      if (!sameDevIno(st, shard.stamp) || st.size < shard.stamp.size) return null;
      if (st.size === shard.stamp.size) continue;
      read = readShard(shard.path, {
        partitionRoot: shard.partitionRoot,
        offset: Number(shard.stamp.size),
      });
    } catch {
      return null;
    }
    if (shardReadGap(read) !== null) return null;
    // A body still a pending blob, quarantined or not, may name the
    // preference: its envelope alone cannot say.
    if (read.records.some((r) => r.bodyState === "pending")) return null;
    if (read.records.some((r) => ids.has(r.record.body["preference"] as string))) return true;
  }
  return false;
}

/** {@link preferencesTouchedSince} for one preference `id`. */
export function preferenceTouchedSince(mark: EventsMark, id: string): boolean | null {
  return preferencesTouchedSince(mark, new Set([id]));
}
