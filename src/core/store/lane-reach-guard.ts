/**
 * The lane write rule below local reach: private-partition lane entries
 * are withheld below local reach, and a write such a caller makes never
 * touches one.
 *
 * Below local reach (`privateWithheld()`) every lane read sees the
 * caller's fold, which holds `shared` only (`lane-fold-cache.ts`), so an
 * update, a transition or a removal of a private entry finds nothing and
 * answers as for an absent one. What remains is a write that lands on a
 * key the caller cannot see: a create-style write onto a key the
 * `private` partition holds, a removal or move that would tombstone a
 * stale `shared` value over a `private` entry, and any lane write while
 * the fold of every partition may miss a record. Each is refused here
 * with one fixed answer, before any record is written, reading the fold
 * of every partition once. Outside that scope (the command line, hooks,
 * a local transport, work run inside `withPrivateShown`) nothing here
 * applies.
 *
 * The write primitives of `lane-pages.ts` call it, and so do the writers
 * that build their records around those primitives (the lifecycle store
 * writer, the decision record, the entity registry).
 *
 * A key whose winning record is a removal held in `private` is refused
 * like a live private entry: the entry was private when it went, and a
 * write there would supersede that removal (change `lane-reach-residuals`,
 * design R5). The record builders judge reach and privacy again from the
 * one fold they build from, and refuse the whole operation for an entry
 * raised to `private` since the first check; {@link storeWriteAtReach}
 * hands such a refusal to the caller as itself.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { PrivatePartsHeldError } from "../paths/index.ts";
import {
  PRIVATE_REGION_PLACEHOLDER,
  maskPrivateRegions,
  privateRegionSpans,
  privateRegionTexts,
  stripPrivateRegions,
} from "../redactor.ts";
import type { FrontmatterMap } from "../text/index.ts";
import { privateWithheld, withPrivateShown } from "./caller-reach.ts";
import { StoreWriteError } from "./store-write.ts";
import type { DualWriteRecord } from "./dual-write.ts";
import { foldedAt, laneRemovalRecords } from "./lane-dual-moves.ts";
import {
  brainRelOf,
  entryReservedInFold,
  heldInStore,
  isLaneEntryPath,
  isPrivateEntry,
  laneEntryInPrivate,
  lanePagesInStore,
  laneSkillJudge,
  storedEntryPrivate,
} from "./lane-entry-store.ts";
import { laneFoldIncomplete, wholeLaneStoreFold, type LaneFolded } from "./lane-fold-cache.ts";
import { lanePlaceOf } from "./lane-paths.ts";
import { laneEntryKey } from "./lane-records.ts";

/** The fixed answer of a lane write refused below local reach. */
export const LANE_ENTRY_WITHHELD_MESSAGE = "this entry cannot be written at this reach";

/**
 * A lane write refused below local reach. It carries no path and no key:
 * the same answer for every refusal, so it says nothing of the entry.
 */
export class LaneEntryWithheldError extends Error {
  constructor() {
    super(LANE_ENTRY_WITHHELD_MESSAGE);
    this.name = "LaneEntryWithheldError";
  }
}

/** The fold key of the store-held lane entry at `path`, or null when `path` names none. */
function storeKeyOf(vault: string, path: string, configPath?: string): string | null {
  if (!heldInStore(vault, path, configPath)) return null;
  const place = lanePlaceOf(brainRelOf(vault, path));
  return place === null ? null : laneEntryKey(place.lane, place.entry);
}

/** Whether the key is live and private in `fold`. */
function liveInPrivate(fold: LaneFolded, key: string): boolean {
  return fold.entries.has(key) && fold.privateKeys.has(key);
}

/**
 * Whether the winning record of the key in `fold` is held in `private`: a
 * live entry there, or a removal held there (design R5).
 */
function winnerInPrivate(fold: LaneFolded, key: string): boolean {
  return liveInPrivate(fold, key) || fold.privateRemovals.has(key);
}

/**
 * Below local reach, refuse a write of the lane entries at `paths` when
 * the fold of every partition may miss a record or the winning record of
 * any of them is held in `private` (a live entry, or a removal). Paths
 * that name no store-held lane entry are not judged, and with none left
 * nothing is read. Call it before the first record.
 */
export function assertLaneWriteAtReach(
  vault: string,
  paths: ReadonlyArray<string>,
  configPath?: string,
): void {
  if (!privateWithheld()) return;
  const keys = paths.flatMap((path) => storeKeyOf(vault, path, configPath) ?? []);
  if (keys.length === 0) return;
  const fold = wholeLaneStoreFold(configPath);
  if (laneFoldIncomplete(fold) || keys.some((key) => winnerInPrivate(fold, key))) {
    throw new LaneEntryWithheldError();
  }
}

/**
 * Below local reach, refuse a lane removal (or a move, which removes its
 * source) while the fold of every partition may miss a record: a stale
 * `shared` value the caller's fold still shows could then be tombstoned
 * over a `private` entry the fold cannot see.
 */
export function assertLaneRemovalAtReach(vault: string, configPath?: string): void {
  if (!privateWithheld() || !lanePagesInStore(vault, configPath)) return;
  if (laneFoldIncomplete(wholeLaneStoreFold(configPath))) throw new LaneEntryWithheldError();
}

/**
 * Below local reach, whether the lane entry at `path` is live in
 * `private` in the fold of every partition (false outside that scope and
 * for a path that names no store-held lane entry). A removal or a move
 * leaves such an entry out, as one that is not there.
 */
export function withheldPrivateKey(vault: string, path: string, configPath?: string): boolean {
  if (!privateWithheld()) return false;
  const key = storeKeyOf(vault, path, configPath);
  return key !== null && liveInPrivate(wholeLaneStoreFold(configPath), key);
}

/**
 * Below local reach, refuse a write of the lane page at `path` whose
 * record would land in `private`: the entry there lives in `private` or
 * reserves it, or the judge every lane write applies (`isPrivateEntry`)
 * finds the page private. For a writer that reads its write back through
 * the caller's fold, which cannot show a `private` entry: refused before
 * the first record, nothing lands.
 */
export function assertEntryShareableAtReach(
  vault: string,
  path: string,
  fields: FrontmatterMap,
  body: string,
  configPath?: string,
): void {
  if (!privateWithheld() || !heldInStore(vault, path, configPath)) return;
  if (
    storedEntryPrivate(vault, path, configPath) ||
    laneSkillJudge(vault, wholeLaneStoreFold(configPath), configPath)(path) ||
    isPrivateEntry(vault, fields, body, undefined, configPath)
  ) {
    throw new LaneEntryWithheldError();
  }
}

/**
 * The paths of `paths` a lane write may act on, judged by `fold` (the
 * fold of every partition the write builds its records from): below local
 * reach a fold that may miss a record, or a path whose entry is live in
 * `private` in `fold` (raised since the caller's first check), refuses the
 * whole write, so a folder is never split and a removal or a move is never
 * dropped in silence (design R5). Outside that scope every path is kept.
 */
export function pathsAtReach(
  vault: string,
  fold: LaneFolded,
  paths: ReadonlyArray<string>,
  configPath?: string,
): ReadonlyArray<string> {
  if (!privateWithheld()) return paths;
  if (laneFoldIncomplete(fold)) throw new LaneEntryWithheldError();
  for (const path of paths) {
    const key = storeKeyOf(vault, path, configPath);
    if (key !== null && liveInPrivate(fold, key)) throw new LaneEntryWithheldError();
  }
  return paths;
}

/**
 * The tombstones of removing the lane entries at `paths`, built inside the
 * store write: the reach check, the winning value of each entry and the
 * partition each tombstone goes to are read from ONE fold of every
 * partition, read when the write builds its records. A winner that changed
 * after the caller's own read (an entry raised to `private` meanwhile) is
 * judged again here, and below local reach refuses the whole removal
 * ({@link pathsAtReach}): no tombstone is ever built over a `private`
 * entry, and none lands in `private`. Empty when nothing is left to
 * remove.
 */
export function removalRecordsAtReach(
  vault: string,
  paths: ReadonlyArray<string>,
  configPath?: string,
): DualWriteRecord[] {
  const fold = wholeLaneStoreFold(configPath);
  return laneRemovalRecords(vault, fold, pathsAtReach(vault, fold, paths, configPath));
}

/**
 * Below local reach, refuse a write of the lane entries at `paths` judged
 * by `fold` (the fold of every partition the write builds its records
 * from): a fold that may miss a record, or a key whose winning record is
 * held in `private` there (a live entry, or a removal). For a write that
 * already passed {@link assertLaneWriteAtReach} on an earlier read and
 * must judge again at build time. As there, paths that name no store-held
 * lane entry are not judged (the dual write of an unswitched machine).
 */
export function assertWritableInFold(
  vault: string,
  fold: LaneFolded,
  paths: ReadonlyArray<string>,
  configPath?: string,
): void {
  if (!privateWithheld()) return;
  const keys = paths.flatMap((path) => storeKeyOf(vault, path, configPath) ?? []);
  if (keys.length === 0) return;
  if (laneFoldIncomplete(fold) || keys.some((key) => winnerInPrivate(fold, key))) {
    throw new LaneEntryWithheldError();
  }
}

/**
 * The source entry of a single-page move from `from` to `to`, judged inside
 * the store write from `fold` (the fold the write builds its records
 * from): the destination is judged again ({@link assertWritableInFold}),
 * and below local reach a source live in `private` there (raised since the
 * caller's read) refuses the move ({@link pathsAtReach}) instead of being
 * left out in silence. `null` for a source the fold no longer holds. The
 * tombstone's partition is the one `fold` names.
 */
export function moveSourceAtReach(
  vault: string,
  fold: LaneFolded,
  from: string,
  to: string,
  configPath?: string,
): ReturnType<typeof foldedAt> {
  assertWritableInFold(vault, fold, [to], configPath);
  pathsAtReach(vault, fold, [from], configPath);
  return foldedAt(fold, vault, from);
}

/**
 * Whether the record a lane write builds at `path` goes to `private`,
 * judged from `fold` (the fold the write builds its records from): the
 * entry there is private or reserves it by its fields, or the fold may miss
 * a record (fail closed); a page of a private skill that is not there yet is
 * judged by `entryRecord`. The rule of `storedEntryPrivate`, read from one
 * fold (design R5). A key whose winning record is a removal held
 * in `private` holds no entry, so it follows the ordinary rule at local
 * reach (the operator's way to make a private entry shared: remove it,
 * then write it anew); below local reach the write was refused before
 * ({@link assertWritableInFold}). False for a path that names no lane
 * entry.
 */
export function entryPrivateInFold(vault: string, fold: LaneFolded, path: string): boolean {
  if (!isLaneEntryPath(vault, path)) return false;
  return laneFoldIncomplete(fold) || entryReservedInFold(vault, fold, path);
}

/**
 * Run a store write whose record builder judges reach (`write` calls
 * `storeWrite` or `routeWrite`): a {@link LaneEntryWithheldError} the
 * builder raised reaches the caller as itself, the fixed answer, never
 * wrapped in a `StoreWriteError` with a store-error reason and the doctor
 * remedy. Anything else passes through unchanged.
 */
export function storeWriteAtReach<T>(write: () => T): T {
  try {
    return write();
  } catch (err) {
    if (err instanceof StoreWriteError && err.cause instanceof LaneEntryWithheldError) {
      throw err.cause;
    }
    throw err;
  }
}

/**
 * Below local reach, whether a device-local journal (a recovery marker)
 * that names the lane entries at `paths` must be left for a local caller:
 * the fold of every partition may miss a record, or one of the entries
 * is held in `private` there (live, or removed by a record held in
 * `private`). Such a caller's own fold cannot tell a private entry from
 * an absent one, so it never reads, clears or answers from that journal.
 * False outside that scope and when the lane pages are files.
 */
export function journalWithheldAtReach(
  vault: string,
  paths: ReadonlyArray<string>,
  configPath?: string,
): boolean {
  if (!privateWithheld() || !lanePagesInStore(vault, configPath)) return false;
  const fold = wholeLaneStoreFold(configPath);
  if (laneFoldIncomplete(fold)) return true;
  return paths.some((path) => {
    const key = storeKeyOf(vault, path, configPath);
    return key !== null && (fold.privateKeys.has(key) || fold.privateRemovals.has(key));
  });
}

/**
 * Whether the winning record of the lane entry `lane`/`entry` in the fold
 * of every partition is held in `private` (a live entry, or a removal):
 * the holder a refusal must not name below local reach. An earlier record
 * of the key in `private` that no longer wins does not count, so two keys
 * with the same winner get the same answer.
 */
export function winnerHeldInPrivate(lane: string, entry: string, configPath?: string): boolean {
  const fold = wholeLaneStoreFold(configPath);
  const key = laneEntryKey(lane, entry);
  return fold.privateKeys.has(key) || fold.privateRemovals.has(key);
}

/**
 * Below local reach, refuse a write that a record held in `private`
 * outranks (a human removal of the entry, for one) with the fixed answer,
 * instead of an explanation that names the holder: `privateHolder` is
 * whether such a record holds the entry.
 */
export function assertHolderReadableAtReach(privateHolder: boolean): void {
  if (privateHolder && privateWithheld()) throw new LaneEntryWithheldError();
}

/** A reach predicate over vault-relative POSIX paths, as the lane readers take it. */
type ReadableRel = (rel: string) => boolean;

/**
 * The caller's own reach predicate `readable` widened to every lane entry
 * held in `private`: the identity rule a local caller with the same store
 * applies, for a decision read on the fold of every partition (change
 * `lane-reach-residuals`, design R8). Undefined stays undefined (every
 * path readable).
 */
export function wideReadableAtReach(
  vault: string,
  readable: ReadableRel | undefined,
  configPath?: string,
): ReadableRel | undefined {
  return readable === undefined
    ? undefined
    : (rel) => laneEntryInPrivate(vault, join(vault, rel), configPath) || readable(rel);
}

/**
 * The identity decision of a create the caller addresses (a deduplication,
 * a title or identity reservation, the entry a create would update in
 * place), taken on the fold of every partition (the write rule). `matches`
 * answers the lane entries (absolute paths) a local caller with the same
 * store would be answered with or would update, given `readable` widened to
 * every entry held in `private`. Below local reach a match held in
 * `private` (or any match while that fold may miss a record) refuses the
 * call with the fixed answer before any durable step, and the answer names
 * nothing of it; a match held in `shared` leaves the caller's own decision
 * to run as at local reach. Outside that scope nothing is read.
 */
export function assertCreateMatchAtReach(
  vault: string,
  matches: (readable: ReadableRel | undefined) => ReadonlyArray<string>,
  readable?: ReadableRel,
  configPath?: string,
): void {
  if (!privateWithheld()) return;
  const wide = wideReadableAtReach(vault, readable, configPath);
  let found: ReadonlyArray<string>;
  try {
    found = withPrivateShown(() => matches(wide));
  } catch (err) {
    // An error raised while `private` was shown was composed from a view
    // the caller may not read (an unreadable entry it met, a slot it
    // found held). While an entry it could have read may be held in
    // `private`, the caller gets that class of error only from its own
    // view: `matches` runs once more with the caller's own predicate,
    // outside that scope, and an error of the same class from that run is
    // the caller's own (a validation error of a slot its own entries
    // fill); anything else is the fixed answer (change
    // `lane-reach-residuals`, design R12).
    if (err instanceof LaneEntryWithheldError) throw new LaneEntryWithheldError();
    if (!privateLaneEntryMayExist(vault, configPath)) throw err;
    throw ownErrorOfClass(err, () => matches(readable)) ?? new LaneEntryWithheldError();
  }
  if (found.some((path) => laneEntryInPrivate(vault, path, configPath))) {
    throw new LaneEntryWithheldError();
  }
}

/**
 * The error `run` raises on the caller's own view when it is of the class
 * of `err` (the same constructor), else undefined. A fixed refusal is
 * never the caller's own error here.
 */
function ownErrorOfClass(err: unknown, run: () => unknown): unknown {
  try {
    run();
  } catch (own) {
    if (
      !(own instanceof LaneEntryWithheldError) &&
      typeof own === "object" &&
      own !== null &&
      typeof err === "object" &&
      err !== null &&
      Object.getPrototypeOf(own) === Object.getPrototypeOf(err)
    ) {
      return own;
    }
  }
  return undefined;
}

/**
 * Whether a lane may hold an entry in `private`: a store whose fold of
 * every partition holds a live one or may miss a record, or a machine
 * whose lane pages are files, where privacy is a page's own marker and
 * cannot be ruled out without the read that failed.
 */
function privateLaneEntryMayExist(vault: string, configPath?: string): boolean {
  if (!lanePagesInStore(vault, configPath)) return true;
  const fold = wholeLaneStoreFold(configPath);
  return (
    privateRecordMayBeMissed(fold) || [...fold.privateKeys].some((key) => fold.entries.has(key))
  );
}

/**
 * Whether the fold of every partition may miss a record held in `private`:
 * an unread shard of that partition, a store it could not open (its reason
 * names no partition), or a pending blob of that partition. An unread
 * `shared` shard hides no `private` record.
 */
function privateRecordMayBeMissed(fold: LaneFolded): boolean {
  return (
    fold.unreadable.some((entry) => !entry.startsWith("shared/")) ||
    fold.pendingBlobs.some((blob) => blob.startsWith("private/"))
  );
}

/**
 * Whether the lane entry at `path` is taken for a ladder that picks a free
 * key (an id, an archive slot, a dated stem): read on the fold of every
 * partition, whatever the caller's reach, so the ladder lands on the key a
 * local caller with the same store would get and never on one a `private`
 * entry holds. `taken` is the ladder's own existence check.
 */
export function takenOnWholeFold(taken: () => boolean): boolean {
  return withPrivateShown(taken);
}

/**
 * The members of a folder a move or a removal acts on, listed by `list` on
 * the fold of every partition whatever the caller's reach (the write rule):
 * below local reach a member held in `private` refuses the whole call with
 * the fixed answer before the first move or removal, so a folder is never
 * split between what the caller may see and what it may not.
 */
export function treeMembersAtReach(
  vault: string,
  list: () => ReadonlyArray<string>,
  configPath?: string,
): ReadonlyArray<string> {
  const paths = withPrivateShown(list);
  // A fold that may miss a `private` record cannot show that no member is
  // private; an unread `shared` shard is the operation's own report.
  if (
    privateWithheld() &&
    lanePagesInStore(vault, configPath) &&
    privateRecordMayBeMissed(wholeLaneStoreFold(configPath))
  ) {
    throw new LaneEntryWithheldError();
  }
  if (paths.some((path) => withheldPrivateKey(vault, path, configPath))) {
    throw new LaneEntryWithheldError();
  }
  return paths;
}

/**
 * A page's text as the caller of the work running now may read it: below local
 * reach without its private regions, for a report that takes names, links or
 * tags out of a page and not its text. Every line keeps its number.
 */
export function textAtReach(text: string): string {
  return privateWithheld() ? maskPrivateRegions(text) : text;
}

const HELD_BELOW_REACH =
  "this page holds a part marked private, which this caller is not shown, so its text cannot be " +
  "replaced from here; nothing was written. Text can still be added to a note with " +
  "brain_append_note; to change the text itself, edit it on the machine that keeps it";
const HELD_BEHIND_PLACEHOLDER =
  `the new text holds "${PRIVATE_REGION_PLACEHOLDER}" where the page has a part marked private, ` +
  "so writing it would delete that part; nothing was written";

const KEPT_FROM_DELETION =
  "this page holds a part marked private, which this caller is not shown, so it cannot be " +
  "deleted from here; nothing was removed. Delete it on the machine that keeps it";

/**
 * Throw a {@link PrivatePartsHeldError} when the file at `path` is to be
 * deleted below local reach and holds a private region: the caller was shown a
 * placeholder there and would delete what it does not know of. At local reach
 * the file is not read, so one that cannot be read can go.
 */
export function assertDeletableAtReach(path: string): void {
  if (fileHoldsUnshownPart(path)) throw new PrivatePartsHeldError(KEPT_FROM_DELETION);
}

/** Whether `text` holds a private region the caller of the work running now is not shown. */
function holdsUnshownPart(text: string): boolean {
  return privateWithheld() && privateRegionSpans(text).length > 0;
}

/**
 * Whether the file at `path` holds a private part the caller is not shown. A
 * page the brain store holds is no file; with such a part it lies in the
 * private partition and was withheld whole. A file that cannot be read counts
 * as one: nobody knows what would be deleted.
 */
export function fileHoldsUnshownPart(path: string): boolean {
  if (!privateWithheld() || !existsSync(path)) return false;
  try {
    return holdsUnshownPart(readFileSync(path, "utf8"));
  } catch {
    return true;
  }
}

/** How a local caller keeps the part, by what the refusing tool can do with one. */
export const KEEP_PRIVATE_PART = Object.freeze({
  /** The tool stores a text as it is given, a private part included. */
  write: "write the part itself there",
  /** The tool puts the placeholder in place of every private part it is given. */
  edit: "edit the page itself",
  pinned: "change the text around it with a `replace` operation or add to it with `append`",
});

/** How many placeholders stand in `text`. */
function placeholdersIn(text: string): number {
  return text.split(PRIVATE_REGION_PLACEHOLDER).length - 1;
}

/**
 * Why `next` may not replace `held`, or null when it may. Below local reach no
 * new text replaces one that holds a private region: the caller was shown a
 * placeholder there. The answer is the same whatever `next` holds, so nobody
 * can try out what the region says. At local reach only a text that puts the
 * placeholder where the region stood is refused.
 */
export function privatePartsRefusal(
  held: string,
  next: string,
  keep: string = KEEP_PRIVATE_PART.edit,
): string | null {
  const below = privateWithheld();
  if (!below && !next.includes(PRIVATE_REGION_PLACEHOLDER)) return null;
  const regions = privateRegionTexts(held);
  if (regions.length === 0) return null;
  if (below) return HELD_BELOW_REACH;
  const open = placeholdersIn(stripPrivateRegions(held)) - regions.length;
  return placeholdersIn(next) > open && regions.some((region) => !next.includes(region))
    ? `${HELD_BEHIND_PLACEHOLDER}. To keep the part, ${keep}; to remove it, leave out the part and the placeholder`
    : null;
}

/** Throw a {@link PrivatePartsHeldError} where {@link privatePartsRefusal} gives a reason. */
export function assertKeepsPrivateParts(held: string, next: string, keep?: string): void {
  const reason = privatePartsRefusal(held, next, keep);
  if (reason !== null) throw new PrivatePartsHeldError(reason);
}
