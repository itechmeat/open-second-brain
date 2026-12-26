/**
 * The members of a cleanup by source below local reach (change
 * `lane-reach-residuals`, package 11, design R9): a cleanup with a member
 * held in `private` is refused whole, with the fixed answer, before its
 * first removal, and its dry run gives the same answer.
 *
 * A cleanup's derived set holds lane entries (the summary, the entity
 * pages) and memory records (signals, preferences, retired pages), which
 * are store records of their own and are judged by the partition that
 * holds them, not as lane keys. The lane entries are judged again when
 * they are removed: the record builder of that store write reads one fold
 * of every partition, so below local reach an entry raised to `private`
 * between the first check and the write refuses the whole removal instead
 * of being left out (design R5).
 */

import { join } from "node:path";

import type { AppendResult } from "../store/appender.ts";
import { privateWithheld, withPrivateShown } from "../store/caller-reach.ts";
import type { DualWriteRecord } from "../store/dual-write.ts";
import { LaneWriteNotAppliedError } from "../store/lane-authority.ts";
import { brainRelOf } from "../store/lane-entry-store.ts";
import { brainRelOfEntry, lanePlaceOf } from "../store/lane-paths.ts";
import {
  assertDeletableAtReach,
  LaneEntryWithheldError,
  removalRecordsAtReach,
  treeMembersAtReach,
} from "../store/lane-reach-guard.ts";
import { readBackAppended } from "../store/lane-standing.ts";
import { storeMemoryPageAt } from "../rules/memory-pages.ts";

/**
 * Below local reach, refuse a cleanup whose derived members, listed by
 * `list` (vault-relative paths) on the fold of every partition, hold one
 * in `private`: a lane entry (or any lane entry while that fold may miss a
 * `private` record), or a memory record the store holds in `private`.
 * Outside that scope nothing is read.
 */
export function assertCleanupMembersAtReach(
  vault: string,
  list: () => ReadonlyArray<string>,
): void {
  if (!privateWithheld()) return;
  const members = withPrivateShown(list);
  treeMembersAtReach(vault, () => members.map((rel) => join(vault, rel)));
  const heldPrivately = withPrivateShown(() =>
    members.some((rel) => storeMemoryPageAt(vault, rel)?.private === true),
  );
  if (heldPrivately) throw new LaneEntryWithheldError();
}

/**
 * Refuse the removal of the files at `rels` when one of them holds a private
 * part this caller is not shown. A file the caller may not read at all is
 * left out by the cleanup before, so it reads as a missing one.
 */
export function assertCleanupFilesShown(vault: string, rels: ReadonlyArray<string>): void {
  for (const rel of rels) {
    assertDeletableAtReach(join(vault, rel));
  }
}

/** One record of a cleanup's append, and the page (vault-relative) it removes. */
export interface CleanupRecord {
  readonly rel: string;
  readonly record: DualWriteRecord;
}

/**
 * The tombstones of the lane entries at `rels`, built inside the store write
 * from the fold it reads (`removalRecordsAtReach`): below local reach one
 * raised to `private` since the first check refuses the whole write before
 * any record. A path without an entry gives none.
 */
export function laneRemovals(vault: string, rels: ReadonlyArray<string>): CleanupRecord[] {
  if (rels.length === 0) return [];
  const byEntry = new Map(rels.map((rel) => [entryPathOf(vault, rel), rel]));
  const paths = rels.map((rel) => join(vault, rel));
  return removalRecordsAtReach(vault, paths).map((record) => {
    const { lane, entry } = record.body;
    return { rel: byEntry.get(brainRelOfEntry(String(lane), String(entry)))!, record };
  });
}

/** What {@link readBackLaneRemovals} found. */
export interface LaneReadBack {
  /** The pages whose removal does not hold or could not be read back, each with the reason. */
  readonly failed: ReadonlyMap<string, Error>;
  /** Below local reach the error that ends the whole cleanup, once what was removed is named. */
  readonly ends?: unknown;
}

/**
 * Read back the appended removals of lane entries (`readBackAppended`), all in
 * one read, and entry by entry only when that read does not confirm them all.
 *
 * Below local reach the first such error ends the cleanup. A read that could
 * not be made (`LaneWriteUnverifiedError`) leaves every entry named as removed,
 * for its record was appended; one that another record still holds
 * (`LaneWriteNotAppliedError`) is not named.
 */
export function readBackLaneRemovals(
  vault: string,
  appended: ReadonlyArray<{ readonly rel: string; readonly result: AppendResult }>,
): LaneReadBack {
  const failed = new Map<string, Error>();
  try {
    readBackAppended(
      vault,
      appended.map(({ result }) => result),
    );
    return { failed };
  } catch (error) {
    if (privateWithheld()) {
      if (error instanceof LaneWriteNotAppliedError) {
        const held = appended.find(({ rel }) => entryPathOf(vault, rel) === error.path);
        if (held !== undefined) failed.set(held.rel, error);
      }
      return { failed, ends: error };
    }
  }
  for (const { rel, result } of appended) {
    try {
      readBackAppended(vault, [result]);
    } catch (error) {
      failed.set(rel, error as Error);
    }
  }
  return { failed };
}

/** The `Brain/`-relative path of the lane entry at `rel`, as the read-back names it. */
function entryPathOf(vault: string, rel: string): string | null {
  const place = lanePlaceOf(brainRelOf(vault, join(vault, rel)));
  return place === null ? null : brainRelOfEntry(place.lane, place.entry);
}
